"""Authenticated container health probe; emits no model or dossier content."""

from __future__ import annotations

import json
import os
import urllib.request
from pathlib import Path

from .service import PROTOCOL_HEADER


def main() -> None:
    token = Path(os.environ["AZYLGO_INTERNAL_TOKEN_PATH"]).read_text(encoding="utf-8").strip()
    request = urllib.request.Request(
        "http://127.0.0.1:" + os.environ.get("AZYLGO_ADAPTER_PORT", "8080") + "/health/ready",
        headers={
            "authorization": "Bearer " + token,
            "x-azylgo-runtime-protocol": PROTOCOL_HEADER,
        },
    )
    with urllib.request.urlopen(request, timeout=5) as response:
        payload = json.loads(response.read(32_768).decode("utf-8"))
        if response.status != 200 or payload.get("ready") is not True:
            raise SystemExit(1)


if __name__ == "__main__":
    main()
