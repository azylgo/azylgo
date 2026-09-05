"""Bounded, no-external-AI preflight and OCR pipeline."""

from __future__ import annotations

import hashlib
import json
import math
import os
import re
import shutil
import subprocess
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

MAX_SOURCE_BYTES = 128_000_000
MAX_TEXT_BYTES = 256_000
MAX_COMMAND_OUTPUT = 4 * 1024 * 1024
LOW_CONFIDENCE_BPS = 7_000
ARCHIVE_MAGIC = (
    b"PK\x03\x04",
    b"PK\x05\x06",
    b"PK\x07\x08",
    b"Rar!\x1a\x07",
    b"7z\xbc\xaf\x27\x1c",
    b"\x1f\x8b",
)
ACTIVE_PDF_TOKENS = (
    b"/JavaScript",
    b"/JS",
    b"/OpenAction",
    b"/AA",
    b"/Launch",
    b"/EmbeddedFiles",
)


class PipelineOutcome(Exception):
    def __init__(self, outcome: str, failure_code: str) -> None:
        super().__init__(failure_code)
        self.outcome = outcome
        self.failure_code = failure_code


def _deadline(job: dict[str, Any]) -> float:
    return time.monotonic() + int(job["limits"]["jobTimeoutSeconds"])


def _remaining(deadline: float, requested: int) -> float:
    remaining = deadline - time.monotonic()
    if remaining <= 0:
        raise PipelineOutcome("MANUAL_REQUIRED", "JOB_TIMEOUT")
    return max(1.0, min(float(requested), remaining))


def _run(
    command: list[str],
    work: Path,
    deadline: float,
    timeout_seconds: int,
    max_output: int = MAX_COMMAND_OUTPUT,
) -> tuple[int, bytes]:
    output = work / ("command-" + os.urandom(8).hex() + ".out")
    try:
        with output.open("xb") as handle:
            completed = subprocess.run(
                command,
                cwd=work,
                stdin=subprocess.DEVNULL,
                stdout=handle,
                stderr=subprocess.DEVNULL,
                timeout=_remaining(deadline, timeout_seconds),
                check=False,
                env={
                    "HOME": "/nonexistent",
                    "LANG": "C.UTF-8",
                    "LC_ALL": "C.UTF-8",
                    "PATH": "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
                    "TMPDIR": str(work),
                },
            )
        if output.stat().st_size > max_output:
            raise PipelineOutcome("MANUAL_REQUIRED", "PROCESSOR_ERROR")
        return completed.returncode, output.read_bytes()
    except subprocess.TimeoutExpired as error:
        raise PipelineOutcome("MANUAL_REQUIRED", "PAGE_TIMEOUT") from error
    finally:
        output.unlink(missing_ok=True)


def _sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        while True:
            chunk = handle.read(1024 * 1024)
            if not chunk:
                return digest.hexdigest()
            digest.update(chunk)


def _request(url: str, method: str, token: str, run_id: str, body: bytes | None = None) -> urllib.response.addinfourl:
    headers = {
        "X-AzylGo-Callback-Token": token,
        "X-AzylGo-Run-Id": run_id,
        "Cache-Control": "no-store",
    }
    if body is not None:
        headers["Content-Type"] = "application/json; charset=utf-8"
    request = urllib.request.Request(url, data=body, headers=headers, method=method)
    return urllib.request.urlopen(request, timeout=60)


def _post_json(url: str, token: str, run_id: str, value: dict[str, Any]) -> None:
    body = json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    with _request(url, "POST", token, run_id, body) as response:
        if response.status not in (200, 202, 204):
            raise PipelineOutcome("MANUAL_REQUIRED", "PROCESSOR_ERROR")
        response.read(1)


def _download_source(job: dict[str, Any], target: Path, deadline: float) -> None:
    expected = int(job["sourceSizeBytes"])
    total = 0
    try:
        with _request(job["sourceUrl"], "GET", job["callbackToken"], job["runId"]) as response:
            declared = int(response.headers.get("Content-Length") or "0")
            if declared < 1 or declared > MAX_SOURCE_BYTES:
                raise PipelineOutcome("AUTO_FAILED", "SOURCE_UNAVAILABLE")
            if declared != expected:
                raise PipelineOutcome("MANUAL_REQUIRED", "SOURCE_UNAVAILABLE")
            with target.open("xb") as handle:
                while True:
                    _remaining(deadline, 60)
                    chunk = response.read(1024 * 1024)
                    if not chunk:
                        break
                    total += len(chunk)
                    if total > MAX_SOURCE_BYTES:
                        raise PipelineOutcome("AUTO_FAILED", "SOURCE_UNAVAILABLE")
                    handle.write(chunk)
    except (OSError, urllib.error.URLError, ValueError) as error:
        raise PipelineOutcome("MANUAL_REQUIRED", "SOURCE_UNAVAILABLE") from error
    if total != expected:
        raise PipelineOutcome("MANUAL_REQUIRED", "SOURCE_UNAVAILABLE")


def _magic(path: Path) -> str:
    with path.open("rb") as handle:
        prefix = handle.read(32)
    if any(prefix.startswith(signature) for signature in ARCHIVE_MAGIC):
        raise PipelineOutcome("AUTO_FAILED", "ARCHIVE_REJECTED")
    if prefix.startswith(b"%PDF-"):
        return "pdf"
    if prefix.startswith(b"\xff\xd8\xff"):
        return "jpeg"
    if prefix.startswith(b"\x89PNG\r\n\x1a\n"):
        return "png"
    if prefix.startswith(b"RIFF") and prefix[8:12] == b"WEBP":
        return "webp"
    if prefix[4:8] == b"ftyp" and prefix[8:12].lower() in {b"heic", b"heix", b"hevc", b"hevx", b"mif1", b"msf1"}:
        return "heif"
    raise PipelineOutcome("AUTO_FAILED", "UNSUPPORTED_CONTENT")


def _scan_malware(path: Path, work: Path, deadline: float) -> None:
    code, _ = _run([
        "clamscan", "--no-summary", "--infected", "--max-recursion=1",
        "--max-filesize=128M", "--max-scansize=128M", str(path),
    ], work, deadline, 300, 1024)
    if code == 1:
        raise PipelineOutcome("AUTO_FAILED", "MALWARE_DETECTED")
    if code != 0:
        raise PipelineOutcome("MANUAL_REQUIRED", "PROCESSOR_ERROR")


def _contains_active_pdf_content(path: Path) -> bool:
    overlap = b""
    with path.open("rb") as handle:
        while True:
            chunk = handle.read(1024 * 1024)
            if not chunk:
                break
            candidate = overlap + chunk
            if any(token in candidate for token in ACTIVE_PDF_TOKENS):
                return True
            overlap = candidate[-64:]
    return False


def _pdf_page_sizes(text: str, pages: int) -> list[tuple[float, float]]:
    matches = re.findall(
        r"^Page(?:\s+\d+)?\s+size:\s+([\d.]+)\s+x\s+([\d.]+)\s+pts",
        text,
        re.MULTILINE,
    )
    if len(matches) != pages:
        raise PipelineOutcome("MANUAL_REQUIRED", "PROCESSOR_ERROR")
    sizes = [(float(width), float(height)) for width, height in matches]
    if any(not math.isfinite(width) or not math.isfinite(height) or width <= 0 or height <= 0
           for width, height in sizes):
        raise PipelineOutcome("MANUAL_REQUIRED", "PROCESSOR_ERROR")
    return sizes

def _pdf_preflight(path: Path, work: Path, deadline: float, max_pages: int, dpi: int, max_pixels: int) -> int:
    password_code, _ = _run(["qpdf", "--requires-password", str(path)], work, deadline, 30, 1024)

    if password_code == 0:
        raise PipelineOutcome("MANUAL_REQUIRED", "PASSWORD_PROTECTED")
    if password_code not in (2, 3):
        raise PipelineOutcome("MANUAL_REQUIRED", "PROCESSOR_ERROR")
    check_code, _ = _run(
        ["qpdf", "--check", "--warning-exit-0", "--no-warn", str(path)],
        work,
        deadline,
        120,
        4096,
    )
    if check_code != 0:
        raise PipelineOutcome("MANUAL_REQUIRED", "PROCESSOR_ERROR")
    if _contains_active_pdf_content(path):
        raise PipelineOutcome("MANUAL_REQUIRED", "ACTIVE_PDF_CONTENT")
    info_code, output = _run(
        ["pdfinfo", "-box", "-f", "1", "-l", str(max_pages + 1), str(path)],
        work,
        deadline,
        120,
        2 * 1024 * 1024,
    )
    if info_code != 0:
        raise PipelineOutcome("MANUAL_REQUIRED", "PROCESSOR_ERROR")
    text = output.decode("utf-8", errors="replace")
    pages_match = re.search(r"^Pages:\s+(\d+)\s*$", text, re.MULTILINE)
    if not pages_match:
        raise PipelineOutcome("MANUAL_REQUIRED", "PROCESSOR_ERROR")
    pages = int(pages_match.group(1))
    if pages < 1 or pages > max_pages:
        raise PipelineOutcome("MANUAL_REQUIRED", "PDF_PAGE_LIMIT")
    if re.search(r"^JavaScript:\s+yes\s*$", text, re.MULTILINE | re.IGNORECASE):
        raise PipelineOutcome("MANUAL_REQUIRED", "ACTIVE_PDF_CONTENT")
    page_sizes = _pdf_page_sizes(text, pages)
    for width, height in page_sizes:
        pixels = math.ceil(float(width) * dpi / 72) * math.ceil(float(height) * dpi / 72)
        if pixels > max_pixels:
            raise PipelineOutcome("MANUAL_REQUIRED", "IMAGE_PIXEL_LIMIT")
    return pages


def _image_dimensions(path: Path, work: Path, deadline: float, max_pixels: int) -> None:
    code, output = _run([
        "exiftool", "-json", "-n", "-ImageWidth", "-ImageHeight", str(path),
    ], work, deadline, 30, 16 * 1024)
    if code != 0:
        raise PipelineOutcome("MANUAL_REQUIRED", "PROCESSOR_ERROR")
    try:
        metadata = json.loads(output.decode("utf-8"))[0]
        width = int(metadata["ImageWidth"])
        height = int(metadata["ImageHeight"])
    except (KeyError, IndexError, TypeError, ValueError, json.JSONDecodeError) as error:
        raise PipelineOutcome("MANUAL_REQUIRED", "PROCESSOR_ERROR") from error
    if width < 1 or height < 1 or width * height > max_pixels:
        raise PipelineOutcome("MANUAL_REQUIRED", "IMAGE_PIXEL_LIMIT")


def _embedded_text(path: Path, page: int, work: Path, deadline: float, timeout: int) -> str:
    code, output = _run([
        "pdftotext", "-f", str(page), "-l", str(page), "-layout", "-enc", "UTF-8", str(path), "-",
    ], work, deadline, timeout, MAX_TEXT_BYTES)
    if code != 0:
        return ""
    text = output.decode("utf-8", errors="replace").replace("\x00", "").strip()
    if len(text) < 40 or sum(character.isalnum() for character in text) < 20:
        return ""
    printable = sum(character.isprintable() or character in "\n\t" for character in text)
    if printable / max(1, len(text)) < 0.9 or "\ufffd" in text:
        return ""
    if len(text.encode("utf-8")) > MAX_TEXT_BYTES:
        return ""
    return text


def _render_pdf_page(path: Path, page: int, work: Path, deadline: float, timeout: int, dpi: int) -> Path:
    root = work / f"page-{page}"
    code, _ = _run([
        "pdftoppm", "-f", str(page), "-l", str(page), "-singlefile", "-r", str(dpi),
        "-png", str(path), str(root),
    ], work, deadline, timeout, 1024)
    image = root.with_suffix(".png")
    if code != 0 or not image.is_file():
        raise PipelineOutcome("MANUAL_REQUIRED", "PROCESSOR_ERROR")
    return image


def _normalized_image(path: Path, kind: str, work: Path, deadline: float) -> Path:
    if kind == "heif":
        target = work / "normalized.png"
        code, _ = _run(["heif-convert", str(path), str(target)], work, deadline, 120, 1024)
        if code != 0 or not target.is_file():
            raise PipelineOutcome("MANUAL_REQUIRED", "PROCESSOR_ERROR")
    else:
        target = work / ("normalized." + kind)
        shutil.copyfile(path, target)
    code, _ = _run(["exiftool", "-all=", "-overwrite_original", str(target)], work, deadline, 30, 4096)
    if code not in (0, 1):
        raise PipelineOutcome("MANUAL_REQUIRED", "PROCESSOR_ERROR")
    return target


def _utf16_units(value: str) -> int:
    return len(value.encode("utf-16-le")) // 2


def _parse_tsv(output: bytes) -> tuple[str, int | None, list[dict[str, int]]]:
    words: list[str] = []
    confidences: list[float] = []
    raw_boxes: list[tuple[int, int, int, int, int]] = []
    for line in output.decode("utf-8", errors="replace").splitlines()[1:]:
        fields = line.split("\t", 11)
        if len(fields) != 12:
            continue
        text = fields[11].replace("\x00", " ").strip()
        if not text:
            continue
        try:
            confidence = float(fields[10])
            left, top, width, height = map(int, fields[6:10])
        except ValueError:
            continue
        if confidence < 0:
            continue
        if len(words) >= 3_000:
            break
        words.append(text)
        confidences.append(confidence)
        raw_boxes.append((left, top, width, height, _utf16_units(text)))
    text_parts: list[str] = []
    boxes: list[dict[str, int]] = []
    offset = 0
    for index, (word, box) in enumerate(zip(words, raw_boxes, strict=True)):
        if index:
            text_parts.append(" ")
            offset += 1
        text_parts.append(word)
        left, top, width, height, length = box
        boxes.append({
            "x": max(0, left),
            "y": max(0, top),
            "width": max(0, width),
            "height": max(0, height),
            "textOffset": offset,
            "textLength": length,
        })
        offset += length
    text = "".join(text_parts)
    if len(text.encode("utf-8")) > 200_000:
        return "", None, []
    confidence_bps = round(sum(confidences) / len(confidences) * 100) if confidences else None
    return text, confidence_bps, boxes


def _ocr(image: Path, languages: list[str], work: Path, deadline: float, timeout: int) -> tuple[str, int | None, list[dict[str, int]]]:
    # Debian/Tesseract has no Somali model; the Latin script model is a
    # transcription fallback only. Its output must never auto-pass review.
    script_fallback = "som" in languages
    models = ["Latin" if language == "som" else language for language in languages]
    code, output = _run([
        "tesseract", str(image), "stdout", "-l", "+".join(models), "--psm", "6", "tsv",
    ], work, deadline, timeout, MAX_COMMAND_OUTPUT)
    if code != 0:
        return "", None, []
    text, confidence, boxes = _parse_tsv(output)
    if script_fallback and confidence is not None:
        confidence = min(confidence, LOW_CONFIDENCE_BPS - 1)
    return text, confidence, boxes


def _page_payload(
    job: dict[str, Any],
    page: int,
    status: str,
    text: str,
    confidence: int | None,
    language: str | None,
    engine: str,
    checksum: str,
    boxes: list[dict[str, int]],
) -> dict[str, Any]:
    return {
        "jobId": job["jobId"],
        "runId": job["runId"],
        "pageNumber": page,
        "status": status,
        "text": text,
        "confidenceBps": confidence,
        "language": language,
        "engine": engine,
        "checksumSha256": checksum,
        "boxes": boxes,
    }


def _ocr_page(job: dict[str, Any], image: Path, page: int, work: Path, deadline: float) -> dict[str, Any]:
    timeout = int(job["limits"]["pageTimeoutSeconds"])
    checksum = _sha256_file(image)
    primary = _ocr(image, job["primaryOcr"], work, deadline, timeout)
    selected = primary
    status = "OCR_PRIMARY"
    language = job["primaryOcr"][0]
    if primary[1] is None or primary[1] < LOW_CONFIDENCE_BPS:
        retry = _ocr(image, job["retryOcr"], work, deadline, timeout)
        if (retry[1] or -1) > (primary[1] or -1):
            selected = retry
            status = "OCR_LANGUAGE_RETRY"
            language = job["retryOcr"][-1]
    text, confidence, boxes = selected
    if not text:
        return _page_payload(job, page, "EMPTY", "", None, None, "tesseract-5", checksum, [])
    return _page_payload(job, page, status, text, confidence, language, "tesseract-5", checksum, boxes)


def _process_pdf(
    job: dict[str, Any], source: Path, work: Path, deadline: float,
) -> tuple[int, int, int]:
    limits = job["limits"]
    pages = _pdf_preflight(
        source,
        work,
        deadline,
        int(limits["maxPdfPages"]),
        int(limits["renderDpi"]),
        int(limits["maxImagePixels"]),
    )
    extracted = 0
    incomplete = 0
    low_confidence = 0
    for page in range(1, pages + 1):
        _remaining(deadline, 1)
        text = _embedded_text(source, page, work, deadline, int(limits["pageTimeoutSeconds"]))
        if text:
            checksum = hashlib.sha256(text.encode("utf-8")).hexdigest()
            payload = _page_payload(
                job, page, "EMBEDDED_TEXT", text, None, None, "pdftotext", checksum, [],
            )
        else:
            image = _render_pdf_page(
                source, page, work, deadline, int(limits["pageTimeoutSeconds"]), int(limits["renderDpi"]),
            )
            try:
                payload = _ocr_page(job, image, page, work, deadline)
            finally:
                image.unlink(missing_ok=True)
        _post_json(job["pageResultUrl"], job["callbackToken"], job["runId"], payload)
        if payload["text"]:
            extracted += 1
            confidence = payload["confidenceBps"]
            if confidence is not None and confidence < LOW_CONFIDENCE_BPS:
                low_confidence += 1
        else:
            incomplete += 1
    return extracted, incomplete, low_confidence


def _process_image(
    job: dict[str, Any], source: Path, kind: str, work: Path, deadline: float,
) -> tuple[int, int, int]:
    _image_dimensions(source, work, deadline, int(job["limits"]["maxImagePixels"]))
    image = _normalized_image(source, kind, work, deadline)
    payload = _ocr_page(job, image, 1, work, deadline)
    _post_json(job["pageResultUrl"], job["callbackToken"], job["runId"], payload)
    if not payload["text"]:
        return 0, 1, 0
    confidence = payload["confidenceBps"]
    low_confidence = int(confidence is not None and confidence < LOW_CONFIDENCE_BPS)
    return 1, 0, low_confidence


def _automatic_outcome(extracted: int, incomplete: int, low_confidence: int) -> tuple[str, str]:
    if extracted == 0:
        return "MANUAL_REQUIRED", "EMPTY_EXTRACTION"
    if low_confidence:
        return "MANUAL_REQUIRED", "LOW_CONFIDENCE"
    if incomplete:
        return "MANUAL_REQUIRED", "EMPTY_EXTRACTION"
    return "AUTO_COMPLETE", "NONE"


def _finish(job: dict[str, Any], outcome: str, failure_code: str) -> None:
    _post_json(job["finishUrl"], job["callbackToken"], job["runId"], {
        "jobId": job["jobId"],
        "runId": job["runId"],
        "outcome": outcome,
        "failureCode": failure_code,
    })


def process_job(job: dict[str, Any]) -> None:
    scratch_root = Path("/scratch")
    work = Path(tempfile.mkdtemp(prefix="job-", dir=scratch_root))
    deadline = _deadline(job)
    source = work / "source.bin"
    try:
        _download_source(job, source, deadline)
        kind = _magic(source)
        _scan_malware(source, work, deadline)
        if kind == "pdf":
            extracted, incomplete, low_confidence = _process_pdf(job, source, work, deadline)
        else:
            extracted, incomplete, low_confidence = _process_image(job, source, kind, work, deadline)
        _finish(job, *_automatic_outcome(extracted, incomplete, low_confidence))
    except PipelineOutcome as outcome:
        try:
            _finish(job, outcome.outcome, outcome.failure_code)
        except Exception:
            pass
    except Exception:
        try:
            _finish(job, "MANUAL_REQUIRED", "PROCESSOR_ERROR")
        except Exception:
            pass
    finally:
        shutil.rmtree(work, ignore_errors=True)
