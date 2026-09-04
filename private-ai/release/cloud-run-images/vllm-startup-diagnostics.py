#!/usr/bin/env python3
"""Expose content-free vLLM startup errors from the signed S0 GPU supervisor.

The immutable one-shot supervisor deliberately discards its child process'
stdout and stderr. This content-addressed launcher keeps the signed supervisor
and exact vLLM command unchanged, but lets startup diagnostics reach Cloud
Logging. Request logging remains explicitly disabled by the signed command.
"""

from __future__ import annotations

import base64
import binascii
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import subprocess
import sys
from typing import Any


HARMONY_VOCAB_TRANSPORT_SCHEMA = "azylgo.private-ai.harmony-vocab-transport.v1"
HARMONY_VOCAB_NAME = "o200k_base.tiktoken"
HARMONY_VOCAB_SOURCE_URL = "https://openaipublic.blob.core.windows.net/encodings/o200k_base.tiktoken"
HARMONY_VOCAB_SIZE_BYTES = 3_613_922
HARMONY_VOCAB_SHA256 = "446a9538cb6c348e3516120d7c08b09f57c36495e2acfffe59a5bf8b0cfb1a2d"
HARMONY_VOCAB_TRANSPORT_SHA256 = "f0aa9360d18c71cedd7d63d2edbb507f6256e1a87701451a8fc93102a90e4f2f"
TIKTOKEN_ENCODINGS_DIRECTORY = Path("/tmp/azylgo-tiktoken-encodings")
SIGNED_TIKTOKEN_ENCODINGS_DIRECTORY = Path("/opt/azylgo/tiktoken-encodings")
SUPERVISOR_PATH = Path("/opt/azylgo/gpu-supervisor.py")
REQUEST_LOGGING_DISABLED_FLAG = "--disable-log-requests"
VLLM_MODULE = "vllm.entrypoints.openai.api_server"
SHA256 = re.compile(r"^[a-f0-9]{64}$")
_ORIGINAL_POPEN = subprocess.Popen


def fail(code: str) -> None:
    raise RuntimeError(code)


def verify_self() -> None:
    path = Path(__file__)
    expected = path.parent.name
    if not SHA256.fullmatch(expected) or path.is_symlink() or not path.is_file():
        fail("VLLM_STARTUP_DIAGNOSTICS_IDENTITY_INVALID")
    actual = hashlib.sha256(path.read_bytes()).hexdigest()
    if actual != expected:
        fail("VLLM_STARTUP_DIAGNOSTICS_DIGEST_MISMATCH")


def harmony_transport_path() -> Path:
    candidates = []
    for environment_name, expected_names in (
        ("AZYLGO_GPU_PROOF_MANIFEST_PATH", {"model-manifest.candidate.json"}),
        ("AZYLGO_MANIFEST_PATH", {"model-manifest.json", "canary-manifest.json"}),
    ):
        value = os.environ.get(environment_name, "")
        if value:
            path = Path(value)
            if not path.is_absolute() or path.name not in expected_names or ".." in path.parts:
                fail("HARMONY_VOCAB_MANIFEST_PATH_INVALID")
            candidates.append(path)
    if len(candidates) != 1:
        fail("HARMONY_VOCAB_MANIFEST_PATH_AMBIGUOUS")
    return candidates[0].parent / "runtime-tools" / "harmony" \
        / HARMONY_VOCAB_SHA256 / f"{HARMONY_VOCAB_NAME}.json"


def prepare_harmony_vocab() -> Path:
    """Materialize the one exact Harmony vocabulary into private tmpfs."""

    transport_path = harmony_transport_path()
    if (
        transport_path.is_symlink()
        or not transport_path.is_file()
    ):
        fail("HARMONY_VOCAB_TRANSPORT_IDENTITY_INVALID")
    transport_bytes = transport_path.read_bytes()
    if hashlib.sha256(transport_bytes).hexdigest() != HARMONY_VOCAB_TRANSPORT_SHA256:
        fail("HARMONY_VOCAB_TRANSPORT_DIGEST_MISMATCH")
    try:
        record = json.loads(transport_bytes.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError):
        fail("HARMONY_VOCAB_TRANSPORT_JSON_INVALID")
    expected_keys = {
        "schemaVersion", "name", "sourceUrl", "sizeBytes", "sha256", "bytesBase64"
    }
    if (
        not isinstance(record, dict)
        or set(record) != expected_keys
        or record.get("schemaVersion") != HARMONY_VOCAB_TRANSPORT_SCHEMA
        or record.get("name") != HARMONY_VOCAB_NAME
        or record.get("sourceUrl") != HARMONY_VOCAB_SOURCE_URL
        or record.get("sizeBytes") != HARMONY_VOCAB_SIZE_BYTES
        or record.get("sha256") != HARMONY_VOCAB_SHA256
        or not isinstance(record.get("bytesBase64"), str)
    ):
        fail("HARMONY_VOCAB_TRANSPORT_SCHEMA_INVALID")
    try:
        vocab_bytes = base64.b64decode(record["bytesBase64"], validate=True)
    except (binascii.Error, ValueError):
        fail("HARMONY_VOCAB_BASE64_INVALID")
    if len(vocab_bytes) != HARMONY_VOCAB_SIZE_BYTES:
        fail("HARMONY_VOCAB_SIZE_MISMATCH")
    if hashlib.sha256(vocab_bytes).hexdigest() != HARMONY_VOCAB_SHA256:
        fail("HARMONY_VOCAB_DIGEST_MISMATCH")
    if TIKTOKEN_ENCODINGS_DIRECTORY.exists() or TIKTOKEN_ENCODINGS_DIRECTORY.is_symlink():
        fail("HARMONY_VOCAB_DESTINATION_NOT_PRIVATE")
    TIKTOKEN_ENCODINGS_DIRECTORY.mkdir(mode=0o700, parents=False, exist_ok=False)
    destination = TIKTOKEN_ENCODINGS_DIRECTORY / HARMONY_VOCAB_NAME
    with destination.open("xb") as output:
        output.write(vocab_bytes)
        output.flush()
        os.fsync(output.fileno())
    destination.chmod(0o600)
    if destination.is_symlink() or not destination.is_file() \
            or hashlib.sha256(destination.read_bytes()).hexdigest() != HARMONY_VOCAB_SHA256:
        fail("HARMONY_VOCAB_MATERIALIZATION_INVALID")
    return TIKTOKEN_ENCODINGS_DIRECTORY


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
        if environment.get("TIKTOKEN_ENCODINGS_BASE") != str(SIGNED_TIKTOKEN_ENCODINGS_DIRECTORY):
            fail("VLLM_STARTUP_DIAGNOSTICS_TIKTOKEN_BASE_UNEXPECTED")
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
    prepare_harmony_vocab()
    subprocess.Popen = diagnostic_popen
    supervisor = load_supervisor()
    return int(supervisor.main(arguments))


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
