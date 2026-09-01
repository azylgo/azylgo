"""Authenticated, content-free HTTP boundary for one specialist adapter."""

from __future__ import annotations

import hmac
import json
import os
import sys
import threading
import time
from dataclasses import replace
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any
from urllib.parse import urlsplit

from .artifact import AdapterIdentity, canonical_json
from .contracts import validate_inference_request, validate_output
from .engines import SpecialistEngine
from .errors import AdapterError


PROTOCOL_HEADER = "private-ai-runtime-v1"


def content_free_log(event: str, **fields: object) -> None:
    allowed = {"role", "result", "errorCode", "durationMs"}
    if any(key not in allowed for key in fields):
        raise RuntimeError("UNSAFE_LOG_FIELD")
    record = {"event": event, **fields}
    sys.stdout.write(json.dumps(record, sort_keys=True, separators=(",", ":")) + "\n")
    sys.stdout.flush()


class AdapterApplication:
    def __init__(
        self,
        identity: AdapterIdentity,
        engine: SpecialistEngine,
        maximum_request_bytes: int,
        maximum_job_deadline_ms: int = 1_200_000,
    ) -> None:
        self.identity = identity
        self.engine = engine
        self.maximum_request_bytes = maximum_request_bytes
        self.maximum_job_deadline_ms = maximum_job_deadline_ms
        self.inference_lock = threading.Lock()
        self.health_lock = threading.Lock()
        self.healthy = True

    def authorize(self, authorization: str | None, protocol: str | None) -> None:
        if protocol != PROTOCOL_HEADER:
            raise AdapterError("INTERNAL_PROTOCOL_REQUIRED", 426)
        supplied = authorization or ""
        if not supplied.startswith("Bearer ") or not hmac.compare_digest(supplied[7:], self.identity.internal_token):
            raise AdapterError("UNAUTHORIZED", 401)

    def deadline(self, raw: str | None) -> int:
        if raw is None or not raw.isdecimal() or len(raw) > 16:
            raise AdapterError("JOB_DEADLINE_REQUIRED", 400)
        deadline_unix_ms = int(raw)
        now = time.time_ns() // 1_000_000
        if deadline_unix_ms <= now:
            raise AdapterError("JOB_DEADLINE_EXCEEDED", 504)
        if deadline_unix_ms - now > self.maximum_job_deadline_ms + 5_000:
            raise AdapterError("JOB_DEADLINE_INVALID", 422)
        return deadline_unix_ms

    def engine_ready(self) -> bool:
        try:
            return bool(self.engine.ready())
        except Exception:
            return False

    def mark_unhealthy(self) -> None:
        with self.health_lock:
            self.healthy = False

    def terminate_at_deadline(self) -> None:
        content_free_log(
            "adapter.deadline_terminated",
            role=self.identity.role,
            result="failed",
            errorCode="JOB_DEADLINE_EXCEEDED",
        )
        os._exit(124)

    def infer(self, body: bytes, deadline_unix_ms: int) -> dict[str, object]:
        with self.health_lock:
            healthy = self.healthy
        if not healthy or not self.engine_ready():
            raise AdapterError("MODEL_NOT_READY", 503)
        remaining = max(0.0, (deadline_unix_ms - time.time_ns() // 1_000_000) / 1000)
        if not self.inference_lock.acquire(timeout=remaining):
            raise AdapterError("JOB_DEADLINE_EXCEEDED", 504)
        watchdog = threading.Timer(
            max(0.001, (deadline_unix_ms - time.time_ns() // 1_000_000) / 1000),
            self.terminate_at_deadline,
        )
        watchdog.daemon = True
        watchdog.start()
        try:
            try:
                request_json = json.loads(body.decode("utf-8"))
            except (UnicodeError, json.JSONDecodeError) as error:
                raise AdapterError("INVALID_JSON") from error
            request = replace(
                validate_inference_request(request_json, self.identity),
                deadline_unix_ms=deadline_unix_ms,
            )
            request.ensure_before_deadline()
            output = self.engine.infer(request)
            request.ensure_before_deadline()
            validated = validate_output(output, request)
            return {
                "schemaVersion": "azylgo.private-ai.internal-result.v1",
                "modelId": self.identity.model_id,
                "modelRevision": self.identity.revision,
                "output": validated,
            }
        except AdapterError as error:
            if error.status >= 500 and error.code != "JOB_DEADLINE_EXCEEDED":
                self.mark_unhealthy()
            raise
        except Exception as error:
            self.mark_unhealthy()
            raise AdapterError("INTERNAL_INFERENCE_FAILED", 503) from error
        finally:
            watchdog.cancel()
            self.inference_lock.release()

    def readiness(self) -> dict[str, object]:
        with self.health_lock:
            healthy = self.healthy
        return {
            "schemaVersion": "azylgo.private-ai.internal-ready.v1",
            "ready": healthy and self.engine_ready(),
            "mode": "inference-only",
            "trainingAllowed": False,
            "role": self.identity.role,
            "modelId": self.identity.model_id,
            "modelRevision": self.identity.revision,
            "artifactDigest": self.identity.artifact_digest,
        }


class AdapterServer(ThreadingHTTPServer):
    request_queue_size = 8
    allow_reuse_address = False
    daemon_threads = True

    def __init__(self, address: tuple[str, int], application: AdapterApplication) -> None:
        self.application = application
        super().__init__(address, AdapterHandler)


class AdapterHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "AzylGoPrivateAI"
    sys_version = ""

    @property
    def application(self) -> AdapterApplication:
        return self.server.application  # type: ignore[attr-defined,no-any-return]

    def log_message(self, _format: str, *_args: Any) -> None:
        return

    def _send(self, status: int, value: object, content_type: str = "application/json; charset=utf-8") -> None:
        body = canonical_json(value).encode("utf-8")
        self.send_response(status)
        self.send_header("content-type", content_type)
        self.send_header("cache-control", "private, no-store, max-age=0")
        self.send_header("x-content-type-options", "nosniff")
        self.send_header("x-azylgo-runtime-protocol", PROTOCOL_HEADER)
        self.send_header("content-length", str(len(body)))
        self.send_header("connection", "close")
        self.end_headers()
        try:
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            pass
        self.close_connection = True

    def _problem(self, error: AdapterError) -> None:
        self._send(
            error.status,
            {"schemaVersion": "azylgo.private-ai.internal-problem.v1", "code": error.code},
            "application/problem+json; charset=utf-8",
        )

    def _authorized(self) -> bool:
        try:
            self.application.authorize(
                self.headers.get("authorization"),
                self.headers.get("x-azylgo-runtime-protocol"),
            )
            return True
        except AdapterError as error:
            self._problem(error)
            return False

    def _path(self) -> str | None:
        parsed = urlsplit(self.path)
        if parsed.scheme or parsed.netloc or parsed.query or parsed.fragment:
            self._problem(AdapterError("INVALID_INTERNAL_ROUTE", 404))
            return None
        return parsed.path

    def do_GET(self) -> None:
        path = self._path()
        if path is None:
            return
        if path != "/health/ready":
            self._problem(AdapterError("NOT_FOUND", 404))
            return
        if not self._authorized():
            return
        readiness = self.application.readiness()
        self._send(200 if readiness["ready"] else 503, readiness)

    def do_POST(self) -> None:
        started = time.monotonic()
        path = self._path()
        if path is None:
            return
        if path != "/v1/infer":
            self._problem(AdapterError("NOT_FOUND", 404))
            return
        if not self._authorized():
            return
        try:
            deadline_unix_ms = self.application.deadline(self.headers.get("x-azylgo-deadline-unix-ms"))
        except AdapterError as error:
            self._problem(error)
            return
        content_type = (self.headers.get("content-type") or "").lower()
        if content_type not in {"application/json", "application/json; charset=utf-8"}:
            self._problem(AdapterError("CONTENT_TYPE_REQUIRED", 415))
            return
        if self.headers.get("transfer-encoding") is not None:
            self._problem(AdapterError("CHUNKED_REQUEST_NOT_ALLOWED", 400))
            return
        raw_length = self.headers.get("content-length")
        if raw_length is None or not raw_length.isdecimal():
            self._problem(AdapterError("CONTENT_LENGTH_REQUIRED", 411))
            return
        length = int(raw_length)
        if length < 2 or length > self.application.maximum_request_bytes:
            self._problem(AdapterError("REQUEST_TOO_LARGE", 413))
            return
        body = self.rfile.read(length)
        if len(body) != length:
            self._problem(AdapterError("REQUEST_BODY_INCOMPLETE", 400))
            return
        try:
            response = self.application.infer(body, deadline_unix_ms)
            self._send(200, response)
            content_free_log(
                "adapter.inference_completed",
                role=self.application.identity.role,
                result="ok",
                durationMs=round((time.monotonic() - started) * 1000),
            )
        except AdapterError as error:
            self._problem(error)
            content_free_log(
                "adapter.inference_failed",
                role=self.application.identity.role,
                result="failed",
                errorCode=error.code,
                durationMs=round((time.monotonic() - started) * 1000),
            )
        except Exception:
            error = AdapterError("INTERNAL_INFERENCE_FAILED", 503)
            self._problem(error)
            content_free_log(
                "adapter.inference_failed",
                role=self.application.identity.role,
                result="failed",
                errorCode=error.code,
                durationMs=round((time.monotonic() - started) * 1000),
            )

    def do_HEAD(self) -> None:
        self._problem(AdapterError("METHOD_NOT_ALLOWED", 405))

    def do_PUT(self) -> None:
        self._problem(AdapterError("METHOD_NOT_ALLOWED", 405))

    def do_DELETE(self) -> None:
        self._problem(AdapterError("METHOD_NOT_ALLOWED", 405))

    def do_PATCH(self) -> None:
        self._problem(AdapterError("METHOD_NOT_ALLOWED", 405))
