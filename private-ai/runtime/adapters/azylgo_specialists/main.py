"""Entrypoint for a single CPU specialist service."""

from __future__ import annotations

import argparse
import os
import signal
import threading

from .artifact import load_adapter_identity
from .engines import build_engine
from .errors import AdapterError
from .service import AdapterApplication, AdapterServer, content_free_log


def _integer(name: str, fallback: int, minimum: int, maximum: int) -> int:
    raw = os.environ.get(name, str(fallback))
    if not raw.isdecimal():
        raise AdapterError("CONFIG_INVALID:" + name, 503)
    value = int(raw)
    if value < minimum or value > maximum:
        raise AdapterError("CONFIG_INVALID:" + name, 503)
    return value


def main() -> None:
    parser = argparse.ArgumentParser(add_help=False)
    parser.add_argument("--role", required=True)
    arguments = parser.parse_args()
    if os.environ.get("AZYLGO_MODEL_ROLE") != arguments.role:
        raise AdapterError("MODEL_ROLE_ARGUMENT_MISMATCH", 503)
    identity = load_adapter_identity()
    engine = build_engine(identity)
    application = AdapterApplication(
        identity,
        engine,
        _integer("AZYLGO_ADAPTER_MAX_REQUEST_BYTES", 201_326_592, 1024, 268_435_456),
        _integer("AZYLGO_JOB_DEADLINE_MS", 1_200_000, 1_000, 1_800_000),
    )
    server = AdapterServer((os.environ.get("AZYLGO_ADAPTER_BIND_HOST", "0.0.0.0"),
                            _integer("AZYLGO_ADAPTER_PORT", 8080, 1, 65535)), application)

    def stop(_signum: int, _frame: object) -> None:
        threading.Thread(target=server.shutdown, daemon=True).start()

    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)
    content_free_log("adapter.started", role=identity.role, result="ok")
    try:
        server.serve_forever(poll_interval=0.5)
    finally:
        server.server_close()
        content_free_log("adapter.stopped", role=identity.role, result="ok")


if __name__ == "__main__":
    main()
