"""Bounded normalized-PDF assembly for the private EU processing container."""

from __future__ import annotations

import hashlib
import math
import os
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any, BinaryIO

from PIL import Image


MAX_SOURCE_BYTES = 32_000_000
MAX_IMAGE_PIXELS = 200_000_000
MAX_OUTPUT_BYTES = 512_000_000
A4_PORTRAIT = (595.28, 841.89)
A4_LANDSCAPE = (841.89, 595.28)


class NormalizedPdfOutcome(Exception):
    def __init__(self, code: str, retryable: bool) -> None:
        super().__init__(code)
        self.code = code
        self.retryable = retryable


def _remaining(deadline: float, maximum: int = 120) -> float:
    remaining = deadline - time.monotonic()
    if remaining <= 0:
        raise NormalizedPdfOutcome("JOB_TIMEOUT", True)
    return max(1.0, min(float(maximum), remaining))


def _sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        while True:
            chunk = handle.read(1024 * 1024)
            if not chunk:
                return digest.hexdigest()
            digest.update(chunk)


def _download_page(job: dict[str, Any], page: dict[str, Any], target: Path, deadline: float) -> None:
    request = urllib.request.Request(
        page["sourceUrl"],
        headers={
            "X-AzylGo-Callback-Token": job["callbackToken"],
            "X-AzylGo-Run-Id": job["runId"],
            "Cache-Control": "no-store",
        },
        method="GET",
    )
    expected_size = int(page["sourceSizeBytes"])
    expected_type = page["contentType"]
    received = 0
    try:
        with urllib.request.urlopen(request, timeout=_remaining(deadline, 120)) as response:
            declared = int(response.headers.get("Content-Length") or "0")
            content_type = (response.headers.get("Content-Type") or "").split(";", 1)[0].strip().lower()
            header_digest = (response.headers.get("X-AzylGo-Source-Sha256") or "").strip().lower()
            if response.status != 200 or declared != expected_size or content_type != expected_type:
                raise NormalizedPdfOutcome("SOURCE_UNAVAILABLE", True)
            if header_digest != page["sourceSha256"]:
                raise NormalizedPdfOutcome("SOURCE_INTEGRITY_FAILED", False)
            digest = hashlib.sha256()
            with target.open("xb") as handle:
                while True:
                    chunk = response.read(1024 * 1024)
                    if not chunk:
                        break
                    received += len(chunk)
                    if received > expected_size or received > MAX_SOURCE_BYTES:
                        raise NormalizedPdfOutcome("SOURCE_INTEGRITY_FAILED", False)
                    digest.update(chunk)
                    handle.write(chunk)
    except NormalizedPdfOutcome:
        raise
    except (OSError, urllib.error.URLError, ValueError) as error:
        raise NormalizedPdfOutcome("SOURCE_UNAVAILABLE", True) from error
    if received != expected_size or digest.hexdigest() != page["sourceSha256"]:
        raise NormalizedPdfOutcome("SOURCE_INTEGRITY_FAILED", False)


def _image_for_pdf(
    source: Path,
    target: Path,
    page: dict[str, Any],
    payload_budget: int,
) -> tuple[int, int, int]:
    try:
        Image.MAX_IMAGE_PIXELS = None
        with Image.open(source) as opened:
            if getattr(opened, "n_frames", 1) != 1:
                raise NormalizedPdfOutcome("SOURCE_INVALID", False)
            expected_format = "JPEG" if page["contentType"] == "image/jpeg" else "PNG"
            if opened.format != expected_format or opened.size != (page["widthPx"], page["heightPx"]):
                raise NormalizedPdfOutcome("SOURCE_INVALID", False)
            width, height = opened.size
            if width < 1 or height < 1 or width * height > MAX_IMAGE_PIXELS:
                raise NormalizedPdfOutcome("SOURCE_INVALID", False)
            orientation = opened.getexif().get(274)
            if orientation not in (None, 1):
                raise NormalizedPdfOutcome("SOURCE_INVALID", False)
            opened.load()
            if opened.mode == "RGBA" or "transparency" in opened.info:
                rgba = opened.convert("RGBA")
                image = Image.new("RGB", rgba.size, "white")
                image.paste(rgba, mask=rgba.getchannel("A"))
                rgba.close()
            else:
                image = opened.convert("RGB")
    except NormalizedPdfOutcome:
        raise
    except (OSError, ValueError) as error:
        raise NormalizedPdfOutcome("SOURCE_INVALID", False) from error

    qualities = (86, 74, 62, 50, 38, 28)
    try:
        for _iteration in range(10):
            for quality in qualities:
                target.unlink(missing_ok=True)
                image.save(
                    target,
                    format="JPEG",
                    quality=quality,
                    optimize=True,
                    progressive=False,
                    subsampling=2,
                    dpi=(300, 300),
                )
                size = target.stat().st_size
                if 0 < size <= payload_budget:
                    return image.width, image.height, size
            longest = max(image.size)
            if longest <= 1200:
                break
            scale = max(0.5, min(0.82, math.sqrt(payload_budget / max(1, size)) * 0.92))
            next_size = (
                max(1, int(image.width * scale)),
                max(1, int(image.height * scale)),
            )
            if max(next_size) < 1200:
                floor_scale = 1200 / longest
                next_size = (
                    max(1, int(image.width * floor_scale)),
                    max(1, int(image.height * floor_scale)),
                )
            resized = image.resize(next_size, Image.Resampling.LANCZOS)
            image.close()
            image = resized
        raise NormalizedPdfOutcome("OUTPUT_TOO_LARGE", False)
    finally:
        image.close()


def _number(value: float) -> str:
    return f"{value:.4f}".rstrip("0").rstrip(".")


def _geometry(width: int, height: int) -> tuple[float, float, float, float, float, float]:
    media_width, media_height = A4_LANDSCAPE if width > height else A4_PORTRAIT
    scale = min(media_width / width, media_height / height)
    image_width = width * scale
    image_height = height * scale
    return (
        media_width,
        media_height,
        image_width,
        image_height,
        (media_width - image_width) / 2,
        (media_height - image_height) / 2,
    )


def _write(output: BinaryIO, value: str | bytes, maximum: int) -> None:
    output.write(value.encode("ascii") if isinstance(value, str) else value)
    if output.tell() > maximum:
        raise NormalizedPdfOutcome("OUTPUT_TOO_LARGE", False)


def _copy_file(source: Path, output: BinaryIO, maximum: int) -> None:
    with source.open("rb") as handle:
        while True:
            chunk = handle.read(1024 * 1024)
            if not chunk:
                break
            _write(output, chunk, maximum)


def _multipart_identity(path: Path, part_size: int) -> tuple[str, str, int]:
    full = hashlib.sha256()
    part_digests: list[bytes] = []
    size = 0
    with path.open("rb") as handle:
        while True:
            chunk = handle.read(part_size)
            if not chunk:
                break
            size += len(chunk)
            full.update(chunk)
            part_digests.append(hashlib.md5(chunk, usedforsecurity=False).digest())
    if not part_digests:
        raise NormalizedPdfOutcome("OUTPUT_INVALID", False)
    multipart = hashlib.md5(b"".join(part_digests), usedforsecurity=False).hexdigest()
    return full.hexdigest(), f"{multipart}-{len(part_digests)}", size


def build_normalized_pdf(job: dict[str, Any], work: Path) -> dict[str, Any]:
    pages = job["pages"]
    maximum = int(job["maxOutputBytes"])
    deadline = time.monotonic() + int(job["jobTimeoutSeconds"])
    # Keep deterministic structural headroom for page dictionaries, xref, and trailer.
    structural_budget = 4_000_000 + (len(pages) * 4_096)
    payload_budget = (maximum - structural_budget) // len(pages)
    if payload_budget < 128_000:
        raise NormalizedPdfOutcome("OUTPUT_TOO_LARGE", False)
    output_path = work / "normalized.pdf"
    object_count = 2 + (len(pages) * 3)
    offsets = [0] * (object_count + 1)

    with output_path.open("xb") as output:
        def write_object(object_id: int, callback: Any) -> None:
            offsets[object_id] = output.tell()
            _write(output, f"{object_id} 0 obj\n", maximum)
            callback()
            _write(output, "endobj\n", maximum)

        _write(output, b"%PDF-1.7\n%AZYLGO\n", maximum)
        write_object(1, lambda: _write(output, "<< /Type /Catalog /Pages 2 0 R >>\n", maximum))
        kids = " ".join(f"{3 + (index * 3)} 0 R" for index in range(len(pages)))
        write_object(2, lambda: _write(
            output,
            f"<< /Type /Pages /Count {len(pages)} /Kids [{kids}] >>\n",
            maximum,
        ))

        for index, page in enumerate(pages):
            _remaining(deadline)
            source = work / f"source-{index}.bin"
            image = work / f"page-{index}.jpg"
            try:
                _download_page(job, page, source, deadline)
                width, height, image_size = _image_for_pdf(source, image, page, payload_budget)
                page_object = 3 + (index * 3)
                image_object = page_object + 1
                content_object = page_object + 2
                media_width, media_height, draw_width, draw_height, x, y = _geometry(width, height)
                write_object(page_object, lambda: _write(
                    output,
                    "<< /Type /Page /Parent 2 0 R "
                    f"/MediaBox [0 0 {_number(media_width)} {_number(media_height)}] "
                    f"/Resources << /XObject << /Im0 {image_object} 0 R >> >> "
                    f"/Contents {content_object} 0 R >>\n",
                    maximum,
                ))

                def write_image() -> None:
                    _write(
                        output,
                        "<< /Type /XObject /Subtype /Image "
                        f"/Width {width} /Height {height} /ColorSpace /DeviceRGB "
                        f"/BitsPerComponent 8 /Filter /DCTDecode /Length {image_size} >>\nstream\n",
                        maximum,
                    )
                    _copy_file(image, output, maximum)
                    _write(output, "\nendstream\n", maximum)

                write_object(image_object, write_image)
                content = (
                    f"q\n{_number(draw_width)} 0 0 {_number(draw_height)} "
                    f"{_number(x)} {_number(y)} cm\n/Im0 Do\nQ\n"
                ).encode("ascii")

                def write_content() -> None:
                    _write(
                        output,
                        f"<< /Length {len(content)} >>\nstream\n",
                        maximum,
                    )
                    _write(output, content, maximum)
                    _write(output, "endstream\n", maximum)

                write_object(content_object, write_content)
            finally:
                source.unlink(missing_ok=True)
                image.unlink(missing_ok=True)

        xref_offset = output.tell()
        _write(output, f"xref\n0 {object_count + 1}\n0000000000 65535 f \n", maximum)
        for object_id in range(1, object_count + 1):
            _write(output, f"{offsets[object_id]:010d} 00000 n \n", maximum)
        _write(
            output,
            f"trailer\n<< /Size {object_count + 1} /Root 1 0 R >>\n"
            f"startxref\n{xref_offset}\n%%EOF\n",
            maximum,
        )

    sha256, multipart_etag, size = _multipart_identity(output_path, int(job["partSizeBytes"]))
    if size < 1 or size > maximum:
        raise NormalizedPdfOutcome("OUTPUT_TOO_LARGE", False)
    return {
        "path": output_path,
        "sha256": sha256,
        "multipartEtag": multipart_etag,
        "sizeBytes": size,
    }
