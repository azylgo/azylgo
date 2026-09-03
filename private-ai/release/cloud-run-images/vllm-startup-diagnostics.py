#!/usr/bin/env python3
"""Expose content-free vLLM startup errors from the signed S0 GPU supervisor.

The immutable one-shot supervisor deliberately discards its child process'
stdout and stderr. This content-addressed launcher keeps the signed supervisor
and exact vLLM command unchanged, but lets startup diagnostics reach Cloud
Logging. Request logging remains explicitly disabled by the signed command.
"""

from __future__ import annotations

import hashlib
import importlib.util
import os
from pathlib import Path
import re
import subprocess
import sys
from typing import Any


EXPECTED_SHA_ENV = "AZYLGO_VLLM_STARTUP_DIAGNOSTICS_SHA256"
SUPERVISOR_PATH = Path("/opt/azylgo/gpu-supervisor.py")
REQUEST_LOGGING_DISABLED_FLAG = "--disable-log-requests"
VLLM_MODULE = "vllm.entrypoints.openai.api_server"
SHA256 = re.compile(r"^[a-f0-9]{64}$")
_ORIGINAL_POPEN = subprocess.Popen


def fail(code: str) -> None:
    raise RuntimeError(code)


def verify_self() -> None:
    expected = os.environ.get(EXPECTED_SHA_ENV, "")
    path = Path(__file__)
    if not SHA256.fullmatch(expected) or path.is_symlink() or not path.is_file():
        fail("VLLM_STARTUP_DIAGNOSTICS_IDENTITY_INVALID")
    actual = hashlib.sha256(path.read_bytes()).hexdigest()
    if actual != expected:
        fail("VLLM_STARTUP_DIAGNOSTICS_DIGEST_MISMATCH")


class DiagnosedProcess:
    """Transparent Popen proxy that emits the otherwise hidden child code once."""

    def __init__(self, process: subprocess.Popen[Any]) -> None:
        self._process = process
        self._reported = False

    def poll(self) -> int | None:
        return_code = self._process.poll()
        if return_code is not None and not self._reported:
            self._reported = True
            print(f"AZYLGO_VLLM_CHILD_EXIT returnCode={return_code}", flush=True)
        return return_code

    def __getattr__(self, name: str) -> Any:
        return getattr(self._process, name)


def diagnostic_popen(command: Any, *args: Any, **kwargs: Any) -> Any:
    if isinstance(command, (list, tuple)):
        values = list(command)
        is_vllm_server = len(values) >= 3 \
            and values[0] == sys.executable \
            and values[1:3] == ["-m", VLLM_MODULE]
    else:
        values = []
        is_vllm_server = False
    if is_vllm_server:
        if values.count(REQUEST_LOGGING_DISABLED_FLAG) != 1:
            fail("VLLM_STARTUP_DIAGNOSTICS_COMMAND_UNEXPECTED")
        stdout = kwargs.get("stdout")
        stderr = kwargs.get("stderr")
        if (stdout, stderr) not in (
            (subprocess.DEVNULL, subprocess.DEVNULL),
            (None, None),
        ):
            fail("VLLM_STARTUP_DIAGNOSTICS_STREAMS_UNEXPECTED")
        environment = kwargs.get("env")
        if not isinstance(environment, dict):
            fail("VLLM_STARTUP_DIAGNOSTICS_ENVIRONMENT_UNEXPECTED")
        kwargs = dict(kwargs)
        kwargs["env"] = {
            **environment,
            # The immutable image runs as numeric uid 10001 without an
            # /etc/passwd entry. PyTorch's inductor import otherwise calls
            # getpass.getuser() and exits before CUDA or the model is loaded.
            "HOME": "/tmp",
            "LOGNAME": "azylgo-runtime",
            "USER": "azylgo-runtime",
            "XDG_CACHE_HOME": "/tmp/.cache",
            "TORCHINDUCTOR_CACHE_DIR": "/tmp/torchinductor",
            "TRITON_CACHE_DIR": "/tmp/triton",
            "PYTHONUNBUFFERED": "1",
            "VLLM_LOGGING_LEVEL": "INFO",
        }
        if (stdout, stderr) == (subprocess.DEVNULL, subprocess.DEVNULL):
            kwargs["stdout"] = None
            kwargs["stderr"] = None
        print("AZYLGO_VLLM_STARTUP_DIAGNOSTICS enabled", flush=True)
        return DiagnosedProcess(_ORIGINAL_POPEN(command, *args, **kwargs))
    return _ORIGINAL_POPEN(command, *args, **kwargs)


def load_supervisor() -> Any:
    if SUPERVISOR_PATH.is_symlink() or not SUPERVISOR_PATH.is_file():
        fail("SIGNED_GPU_SUPERVISOR_MISSING")
    spec = importlib.util.spec_from_file_location("azylgo_signed_gpu_supervisor", SUPERVISOR_PATH)
    if spec is None or spec.loader is None:
        fail("SIGNED_GPU_SUPERVISOR_IMPORT_INVALID")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    if not callable(getattr(module, "main", None)):
        fail("SIGNED_GPU_SUPERVISOR_ENTRYPOINT_INVALID")
    return module


def main(arguments: list[str]) -> int:
    verify_self()
    subprocess.Popen = diagnostic_popen
    supervisor = load_supervisor()
    return int(supervisor.main(arguments))


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
