#!/usr/bin/env python3
"""One-shot, synthetic-only gpt-oss-20b compatibility proof for Cloud Run GPU Jobs."""

from __future__ import annotations

import hashlib
import json
import os
import signal
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from typing import Any


MODEL_ID = "openai/gpt-oss-20b"
MODEL_REVISION = "6cee5e81ee83917806bbde320786a8fb61efebee"
VLLM_BASE_IMAGE = (
    "vllm/vllm-openai@"
    "sha256:f2309d913a07da49ea20b2a694703f4cfcb5ad8e7437ec0f26145479ac01e002"
)
HOST = "127.0.0.1"
PORT = 8000
MAX_MODEL_LEN = 8192
GPU_MEMORY_UTILIZATION = "0.80"
GLOBAL_DEADLINE_SECONDS = 1_680
READINESS_POLL_SECONDS = 3
MAX_RESPONSE_BYTES = 1_048_576
PROOF_PREFIX = "AZYLGO_CLOUD_RUN_GPU_PROOF "
SYNTHETIC_EXPECTED = {"language": "pl", "ok": True}


class ProofFailure(Exception):
    def __init__(self, code: str) -> None:
        self.code = code
        super().__init__(code)


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def elapsed_ms(started: float) -> int:
    return round((time.monotonic() - started) * 1_000)


def run_checked(command: list[str], failure_code: str, timeout: float = 20) -> str:
    try:
        completed = subprocess.run(
            command,
            check=True,
            capture_output=True,
            text=True,
            timeout=timeout,
        )
    except (FileNotFoundError, subprocess.CalledProcessError, subprocess.TimeoutExpired) as error:
        raise ProofFailure(failure_code) from error
    return completed.stdout.strip()


def read_gpu_inventory() -> dict[str, Any]:
    raw = run_checked(
        [
            "nvidia-smi",
            "--query-gpu=name,memory.total,driver_version",
            "--format=csv,noheader,nounits",
        ],
        "GPU_INVENTORY_UNAVAILABLE",
    )
    rows = [row.strip() for row in raw.splitlines() if row.strip()]
    if len(rows) != 1:
        raise ProofFailure("GPU_COUNT_INVALID")
    columns = [column.strip() for column in rows[0].split(",")]
    if len(columns) != 3:
        raise ProofFailure("GPU_INVENTORY_INVALID")
    name, total_memory, driver_version = columns
    try:
        total_vram_mib = int(total_memory)
    except ValueError as error:
        raise ProofFailure("GPU_VRAM_INVALID") from error
    if "L4" not in name:
        raise ProofFailure("GPU_MODEL_INVALID")
    if total_vram_mib < 23_000:
        raise ProofFailure("GPU_VRAM_INVALID")
    try:
        import torch

        cuda_runtime = str(torch.version.cuda or "unknown")
        if not torch.cuda.is_available() or torch.cuda.device_count() != 1:
            raise ProofFailure("CUDA_VISIBILITY_INVALID")
    except ImportError as error:
        raise ProofFailure("TORCH_UNAVAILABLE") from error
    return {
        "gpuName": name,
        "totalVramMiB": total_vram_mib,
        "driverVersion": driver_version,
        "cudaRuntime": cuda_runtime,
    }


def current_gpu_used_mib() -> int | None:
    try:
        raw = subprocess.run(
            [
                "nvidia-smi",
                "--query-gpu=memory.used",
                "--format=csv,noheader,nounits",
            ],
            check=True,
            capture_output=True,
            text=True,
            timeout=5,
        ).stdout.strip()
        rows = [row.strip() for row in raw.splitlines() if row.strip()]
        return int(rows[0]) if len(rows) == 1 else None
    except (FileNotFoundError, ValueError, subprocess.CalledProcessError, subprocess.TimeoutExpired):
        return None


def sample_vram(stop: threading.Event, measurement: dict[str, int | None]) -> None:
    while not stop.wait(1):
        used = current_gpu_used_mib()
        if used is not None:
            previous = measurement.get("peakVramMiB")
            measurement["peakVramMiB"] = used if previous is None else max(previous, used)


def remaining_seconds(deadline: float, failure_code: str) -> float:
    remaining = deadline - time.monotonic()
    if remaining <= 0:
        raise ProofFailure(failure_code)
    return remaining


def start_vllm(log_path: Path) -> tuple[subprocess.Popen[bytes], Any]:
    log_file = log_path.open("wb")
    environment = dict(os.environ)
    environment.update(
        {
            "HF_HUB_DISABLE_TELEMETRY": "1",
            "VLLM_NO_USAGE_STATS": "1",
            "DO_NOT_TRACK": "1",
        }
    )
    command = [
        sys.executable,
        "-m",
        "vllm.entrypoints.openai.api_server",
        "--model",
        MODEL_ID,
        "--revision",
        MODEL_REVISION,
        "--served-model-name",
        MODEL_ID,
        "--host",
        HOST,
        "--port",
        str(PORT),
        "--tensor-parallel-size",
        "1",
        "--gpu-memory-utilization",
        GPU_MEMORY_UTILIZATION,
        "--max-model-len",
        str(MAX_MODEL_LEN),
        "--disable-log-requests",
    ]
    try:
        process = subprocess.Popen(
            command,
            env=environment,
            stdin=subprocess.DEVNULL,
            stdout=log_file,
            stderr=subprocess.STDOUT,
            close_fds=True,
        )
    except (OSError, subprocess.SubprocessError) as error:
        log_file.close()
        raise ProofFailure("VLLM_START_FAILED") from error
    return process, log_file


def wait_for_vllm(process: subprocess.Popen[bytes], deadline: float) -> None:
    url = f"http://{HOST}:{PORT}/v1/models"
    while time.monotonic() < deadline:
        if process.poll() is not None:
            raise ProofFailure("VLLM_PROCESS_EXITED")
        try:
            with urllib.request.urlopen(url, timeout=min(3, remaining_seconds(deadline, "VLLM_READINESS_TIMEOUT"))) as response:
                payload = response.read(MAX_RESPONSE_BYTES + 1)
                if response.status != 200 or len(payload) > MAX_RESPONSE_BYTES:
                    raise ProofFailure("VLLM_READINESS_INVALID")
                parsed = json.loads(payload)
                models = parsed.get("data") if isinstance(parsed, dict) else None
                if isinstance(models, list) and any(
                    isinstance(model, dict) and model.get("id") == MODEL_ID for model in models
                ):
                    return
        except (urllib.error.URLError, TimeoutError, json.JSONDecodeError):
            pass
        time.sleep(min(READINESS_POLL_SECONDS, max(0.0, deadline - time.monotonic())))
    raise ProofFailure("VLLM_READINESS_TIMEOUT")


def run_structured_generation(deadline: float) -> str:
    schema = {
        "type": "object",
        "additionalProperties": False,
        "required": ["ok", "language"],
        "properties": {
            "ok": {"const": True},
            "language": {"const": "pl"},
        },
    }
    request_body = {
        "model": MODEL_ID,
        "messages": [
            {
                "role": "system",
                "content": "Return only the required JSON object. This is synthetic test data.",
            },
            {
                "role": "user",
                "content": "Synthetic check: set ok to true and language to pl.",
            },
        ],
        "temperature": 0,
        "max_tokens": 128,
        "response_format": {
            "type": "json_schema",
            "json_schema": {
                "name": "azylgo_cloud_run_gpu_proof",
                "strict": True,
                "schema": schema,
            },
        },
    }
    encoded = json.dumps(request_body, separators=(",", ":")).encode("utf-8")
    request = urllib.request.Request(
        f"http://{HOST}:{PORT}/v1/chat/completions",
        data=encoded,
        headers={"content-type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(
            request,
            timeout=min(300, remaining_seconds(deadline, "STRUCTURED_GENERATION_TIMEOUT")),
        ) as response:
            payload = response.read(MAX_RESPONSE_BYTES + 1)
            if response.status != 200:
                raise ProofFailure(f"STRUCTURED_HTTP_{response.status}")
    except urllib.error.HTTPError as error:
        raise ProofFailure(f"STRUCTURED_HTTP_{error.code}") from error
    except (urllib.error.URLError, TimeoutError) as error:
        raise ProofFailure("STRUCTURED_GENERATION_TIMEOUT") from error
    if len(payload) > MAX_RESPONSE_BYTES:
        raise ProofFailure("STRUCTURED_RESPONSE_TOO_LARGE")
    try:
        body = json.loads(payload)
        if body.get("model") != MODEL_ID:
            raise ProofFailure("STRUCTURED_MODEL_MISMATCH")
        choices = body.get("choices")
        if not isinstance(choices, list) or len(choices) != 1:
            raise ProofFailure("STRUCTURED_CHOICE_INVALID")
        content = json.loads(choices[0]["message"]["content"])
    except (KeyError, TypeError, json.JSONDecodeError) as error:
        raise ProofFailure("STRUCTURED_RESPONSE_INVALID") from error
    if content != SYNTHETIC_EXPECTED:
        raise ProofFailure("STRUCTURED_SCHEMA_MISMATCH")
    return "sha256:" + hashlib.sha256(
        json.dumps(content, sort_keys=True, separators=(",", ":")).encode("utf-8")
    ).hexdigest()


def terminate(process: subprocess.Popen[bytes] | None) -> None:
    if process is None or process.poll() is not None:
        return
    process.send_signal(signal.SIGTERM)
    try:
        process.wait(timeout=30)
    except subprocess.TimeoutExpired:
        process.kill()
        process.wait(timeout=15)


def main() -> int:
    started_wall = utc_now()
    started_monotonic = time.monotonic()
    deadline = started_monotonic + GLOBAL_DEADLINE_SECONDS
    stage = "gpu-inventory"
    failure_code = "UNEXPECTED_PROOF_FAILURE"
    status = "failed"
    process: subprocess.Popen[bytes] | None = None
    log_file: Any = None
    gpu: dict[str, Any] = {}
    measurement: dict[str, int | None] = {"peakVramMiB": None}
    sampler_stop = threading.Event()
    sampler: threading.Thread | None = None
    readiness_duration_ms: int | None = None
    inference_duration_ms: int | None = None
    output_digest: str | None = None
    try:
        gpu = read_gpu_inventory()
        sampler = threading.Thread(target=sample_vram, args=(sampler_stop, measurement), daemon=True)
        sampler.start()
        with tempfile.TemporaryDirectory(prefix="azylgo-cloud-run-gpu-proof-") as directory:
            stage = "start-vllm"
            process, log_file = start_vllm(Path(directory) / "vllm.log")
            stage = "wait-vllm-readiness"
            readiness_started = time.monotonic()
            wait_for_vllm(process, deadline)
            readiness_duration_ms = elapsed_ms(readiness_started)
            stage = "structured-generation"
            inference_started = time.monotonic()
            output_digest = run_structured_generation(deadline)
            inference_duration_ms = elapsed_ms(inference_started)
        peak_vram_mib = measurement.get("peakVramMiB")
        if not isinstance(peak_vram_mib, int) or peak_vram_mib <= 0:
            raise ProofFailure("VRAM_MEASUREMENT_UNAVAILABLE")
        status = "passed"
        stage = "complete"
        failure_code = "NONE"
        return_code = 0
    except ProofFailure as error:
        failure_code = error.code
        return_code = 1
    except Exception:
        return_code = 1
    finally:
        sampler_stop.set()
        if sampler is not None:
            sampler.join(timeout=5)
        terminate(process)
        if log_file is not None:
            log_file.close()
        evidence = {
            "schemaVersion": "azylgo.private-ai.cloud-run-gpu-proof.v1",
            "status": status,
            "stage": stage,
            "failureCode": failure_code,
            "startedAt": started_wall,
            "finishedAt": utc_now(),
            "durationMs": elapsed_ms(started_monotonic),
            "jobName": os.environ.get("CLOUD_RUN_JOB", "unknown"),
            "executionName": os.environ.get("CLOUD_RUN_EXECUTION", "unknown"),
            "taskIndex": os.environ.get("CLOUD_RUN_TASK_INDEX", "unknown"),
            "modelId": MODEL_ID,
            "modelRevision": MODEL_REVISION,
            "vllmBaseImage": VLLM_BASE_IMAGE,
            "proofImageDigest": os.environ.get("AZYLGO_PROOF_IMAGE_DIGEST", "unknown"),
            "maxModelLen": MAX_MODEL_LEN,
            "gpuMemoryUtilization": GPU_MEMORY_UTILIZATION,
            "gpu": gpu,
            "peakVramMiB": measurement.get("peakVramMiB"),
            "readinessDurationMs": readiness_duration_ms,
            "inferenceDurationMs": inference_duration_ms,
            "structuredJsonValidated": status == "passed",
            "syntheticOutputDigest": output_digest,
        }
        print(PROOF_PREFIX + json.dumps(evidence, sort_keys=True, separators=(",", ":")), flush=True)
    return return_code


if __name__ == "__main__":
    raise SystemExit(main())
