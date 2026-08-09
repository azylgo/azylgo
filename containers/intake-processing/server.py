"""Minimal private HTTP boundary for one-job-per-container processing."""

from __future__ import annotations

import json
import re
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

from pipeline import process_job

MAX_REQUEST_BYTES = 32 * 1024
SAFE_ID = re.compile(r"^[A-Za-z0-9_-]{8,96}$")
SAFE_URL_HOSTS = {"intake-source.internal", "intake-results.internal"}
ACTIVE: set[tuple[str, str]] = set()
ACTIVE_LOCK = threading.Lock()


def _exact_keys(value: dict[str, Any], allowed: set[str]) -> None:
    if set(value) != allowed:
        raise ValueError("invalid contract")


def _string(value: Any, maximum: int = 512) -> str:
    if not isinstance(value, str) or not value or len(value) > maximum:
        raise ValueError("invalid string")
    return value


def _safe_id(value: Any) -> str:
    text = _string(value, 96)
    if not SAFE_ID.fullmatch(text):
        raise ValueError("invalid id")
    return text


def _language_list(value: Any) -> list[str]:
    allowed = {"pol", "eng", "ukr", "rus", "bel", "fra", "ara", "fas", "pus", "urd", "som", "amh"}
    if not isinstance(value, list) or not 1 <= len(value) <= 2:
        raise ValueError("invalid languages")
    result = [_string(item, 3) for item in value]
    if any(item not in allowed for item in result):
        raise ValueError("invalid languages")
    return result


def _internal_url(value: Any, expected_host: str) -> str:
    from urllib.parse import urlparse

    text = _string(value, 512)
    parsed = urlparse(text)
    if parsed.scheme != "http" or parsed.hostname != expected_host or parsed.hostname not in SAFE_URL_HOSTS:
        raise ValueError("invalid internal url")
    if parsed.username or parsed.password or parsed.port or parsed.query or parsed.fragment:
        raise ValueError("invalid internal url")
    return text


def _limits(value: Any) -> dict[str, int]:
    if not isinstance(value, dict):
        raise ValueError("invalid limits")
    _exact_keys(value, {
        "maxImagePixels", "maxPdfPages", "renderDpi", "pageTimeoutSeconds", "jobTimeoutSeconds",
    })
    expected = {
        "maxImagePixels": 200_000_000,
        "maxPdfPages": 2_000,
        "renderDpi": 300,
        "pageTimeoutSeconds": 180,
        "jobTimeoutSeconds": 2_700,
    }
    if value != expected:
        raise ValueError("unsafe limits")
    return expected


def parse_job(value: Any) -> dict[str, Any]:
    if not isinstance(value, dict):
        raise ValueError("invalid contract")
    _exact_keys(value, {
        "protocolVersion", "jobId", "runId", "callbackToken", "sourceUrl", "pageResultUrl",
        "sourceSizeBytes", "finishUrl", "primaryOcr", "retryOcr", "limits",
    })
    if value["protocolVersion"] != 1:
        raise ValueError("invalid protocol")
    token = _string(value["callbackToken"], 96)
    if not re.fullmatch(r"[A-Za-z0-9_-]{40,96}", token):
        raise ValueError("invalid credential")
    source_size = value["sourceSizeBytes"]
    if not isinstance(source_size, int) or isinstance(source_size, bool) or not 1 <= source_size <= 128_000_000:
        raise ValueError("invalid source size")
    return {
        "protocolVersion": 1,
        "jobId": _safe_id(value["jobId"]),
        "runId": _safe_id(value["runId"]),
        "callbackToken": token,
        "sourceUrl": _internal_url(value["sourceUrl"], "intake-source.internal"),
        "sourceSizeBytes": source_size,
        "pageResultUrl": _internal_url(value["pageResultUrl"], "intake-results.internal"),
        "finishUrl": _internal_url(value["finishUrl"], "intake-results.internal"),
        "primaryOcr": _language_list(value["primaryOcr"]),
        "retryOcr": _language_list(value["retryOcr"]),
        "limits": _limits(value["limits"]),
    }


def run_job(job: dict[str, Any]) -> None:
    key = (job["jobId"], job["runId"])
    try:
        process_job(job)
    finally:
        with ACTIVE_LOCK:
            ACTIVE.discard(key)


class Handler(BaseHTTPRequestHandler):
    server_version = "AzylGoIntakeProcessor"
    sys_version = ""

    def log_message(self, _format: str, *_args: object) -> None:
        # Default access logs can contain internal identifiers and are disabled.
        return

    def _reply(self, status: int, code: str) -> None:
        body = json.dumps({"code": code}, separators=(",", ":")).encode("ascii")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "private, no-store, max-age=0")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self) -> None:  # noqa: N802
        if self.path == "/health":
            self._reply(200, "OK")
        else:
            self._reply(404, "NOT_FOUND")

    def do_POST(self) -> None:  # noqa: N802
        if self.path != "/v1/process":
            self._reply(404, "NOT_FOUND")
            return
        if not (self.headers.get("Content-Type") or "").lower().startswith("application/json"):
            self._reply(415, "UNSUPPORTED_MEDIA_TYPE")
            return
        try:
            length = int(self.headers.get("Content-Length") or "0")
        except ValueError:
            self._reply(400, "INVALID_REQUEST")
            return
        if length < 2 or length > MAX_REQUEST_BYTES:
            self._reply(413 if length > MAX_REQUEST_BYTES else 400, "INVALID_REQUEST")
            return
        try:
            raw = self.rfile.read(length)
            if len(raw) != length:
                raise ValueError("short request")
            job = parse_job(json.loads(raw.decode("utf-8", errors="strict")))
        except (UnicodeError, ValueError, json.JSONDecodeError):
            self._reply(400, "INVALID_REQUEST")
            return
        key = (job["jobId"], job["runId"])
        with ACTIVE_LOCK:
            if key in ACTIVE:
                self._reply(202, "ALREADY_ACCEPTED")
                return
            if ACTIVE:
                self._reply(409, "CONTAINER_BUSY")
                return
            ACTIVE.add(key)
        thread = threading.Thread(target=run_job, args=(job,), name="intake-job", daemon=False)
        thread.start()
        self._reply(202, "ACCEPTED")


if __name__ == "__main__":
    server = ThreadingHTTPServer(("0.0.0.0", 8080), Handler)
    server.daemon_threads = False
    server.serve_forever(poll_interval=0.25)
