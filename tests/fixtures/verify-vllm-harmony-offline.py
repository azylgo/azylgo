#!/usr/bin/env python3
"""Process-level fixture for the offline Harmony startup adapter."""

from __future__ import annotations

import base64
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
from typing import Any


def load_launcher(path: Path) -> Any:
    spec = importlib.util.spec_from_file_location("azylgo_vllm_startup_diagnostics_test", path)
    if spec is None or spec.loader is None:
        raise RuntimeError("FIXTURE_IMPORT_INVALID")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class FakeProcess:
    def poll(self) -> int:
        return 0


def main(arguments: list[str]) -> int:
    if len(arguments) != 1:
        raise RuntimeError("USAGE")
    launcher = load_launcher(Path(arguments[0]).resolve())
    raw = b"offline-harmony-fixture\n"
    raw_sha = hashlib.sha256(raw).hexdigest()
    with tempfile.TemporaryDirectory(prefix="azylgo-harmony-") as directory:
        root = Path(directory)
        destination = root / "encodings"
        release_input = root / "release-input"
        transport_path = release_input / "runtime-tools" / "harmony" / raw_sha / "fixture.tiktoken.json"
        launcher.HARMONY_VOCAB_NAME = "fixture.tiktoken"
        launcher.HARMONY_VOCAB_SOURCE_URL = (
            "https://openaipublic.blob.core.windows.net/encodings/fixture.tiktoken"
        )
        launcher.HARMONY_VOCAB_SIZE_BYTES = len(raw)
        launcher.HARMONY_VOCAB_SHA256 = raw_sha
        launcher.TIKTOKEN_ENCODINGS_DIRECTORY = destination
        signed_encoding_base = root / "signed-encodings"
        launcher.SIGNED_TIKTOKEN_ENCODINGS_DIRECTORY = signed_encoding_base
        transport = {
            "schemaVersion": launcher.HARMONY_VOCAB_TRANSPORT_SCHEMA,
            "name": launcher.HARMONY_VOCAB_NAME,
            "sourceUrl": launcher.HARMONY_VOCAB_SOURCE_URL,
            "sizeBytes": len(raw),
            "sha256": raw_sha,
            "bytesBase64": base64.b64encode(raw).decode("ascii"),
        }
        transport_bytes = (
            json.dumps(transport, ensure_ascii=False, separators=(",", ":"), sort_keys=True) + "\n"
        ).encode("utf-8")
        launcher.HARMONY_VOCAB_TRANSPORT_SHA256 = hashlib.sha256(transport_bytes).hexdigest()
        transport_path.parent.mkdir(parents=True)
        transport_path.write_bytes(transport_bytes)
        os.environ["AZYLGO_GPU_PROOF_MANIFEST_PATH"] = str(release_input / "model-manifest.candidate.json")
        os.environ.pop("AZYLGO_MANIFEST_PATH", None)
        materialized = launcher.prepare_harmony_vocab()
        assert materialized == destination
        assert (destination / launcher.HARMONY_VOCAB_NAME).read_bytes() == raw

        captured: dict[str, Any] = {}

        def fake_popen(command: Any, *args: Any, **kwargs: Any) -> FakeProcess:
            captured["command"] = command
            captured["environment"] = kwargs.get("env")
            captured["stdout"] = kwargs.get("stdout")
            captured["stderr"] = kwargs.get("stderr")
            return FakeProcess()

        launcher._ORIGINAL_POPEN = fake_popen
        result = launcher.diagnostic_popen(
            [sys.executable, "-m", launcher.VLLM_MODULE, launcher.REQUEST_LOGGING_DISABLED_FLAG],
            env={
                "EXISTING": "preserved",
                "TIKTOKEN_ENCODINGS_BASE": str(signed_encoding_base),
            },
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        assert isinstance(result, launcher.DiagnosedProcess)
        assert captured["environment"]["EXISTING"] == "preserved"
        assert captured["environment"]["TIKTOKEN_ENCODINGS_BASE"] == str(signed_encoding_base)
        assert captured["stdout"] is None and captured["stderr"] is None

        try:
            launcher.diagnostic_popen(
                [sys.executable, "-m", launcher.VLLM_MODULE, launcher.REQUEST_LOGGING_DISABLED_FLAG],
                env={"TIKTOKEN_ENCODINGS_BASE": str(destination)},
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
        except RuntimeError as error:
            assert str(error) == "VLLM_STARTUP_DIAGNOSTICS_TIKTOKEN_BASE_UNEXPECTED"
        else:
            raise AssertionError("unsigned tiktoken encoding base was accepted")

        gate_a_root = root / "gate-a"
        os.environ.pop("AZYLGO_GPU_PROOF_MANIFEST_PATH", None)
        os.environ["AZYLGO_MANIFEST_PATH"] = str(gate_a_root / "canary-manifest.json")
        assert launcher.harmony_transport_path() == (
            gate_a_root / "runtime-tools" / "harmony" / raw_sha / "fixture.tiktoken.json"
        )

        launcher.TIKTOKEN_ENCODINGS_DIRECTORY = root / "rejected-encodings"
        launcher.HARMONY_VOCAB_TRANSPORT_SHA256 = "0" * 64
        os.environ.pop("AZYLGO_MANIFEST_PATH", None)
        os.environ["AZYLGO_GPU_PROOF_MANIFEST_PATH"] = str(release_input / "model-manifest.candidate.json")
        try:
            launcher.prepare_harmony_vocab()
        except RuntimeError as error:
            assert str(error) == "HARMONY_VOCAB_TRANSPORT_DIGEST_MISMATCH"
        else:
            raise AssertionError("corrupt transport digest was accepted")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
