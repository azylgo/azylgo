#!/usr/bin/env python3
"""One-shot, content-free Cloud Run L4 proof for the signed GPU supervisor image.

This module is deliberately separate from the long-running serving path.  It accepts
only the disabled release candidate, verifies the full mounted artifact lock, runs
one fixed synthetic inference, writes one create-only evidence object through the
Cloud Storage JSON API and exits.  It never opens a listening socket and never reads
an AzylGo application token.
"""

from __future__ import annotations

import hashlib
import http.client
import json
import os
import re
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Mapping

from azylgo_specialists.artifact import canonical_json, verify_artifact_lock
from azylgo_specialists.errors import AdapterError
from harmony_vocab import HarmonyVocabError, verified_harmony_encoding_base


MODEL_ID = "openai/gpt-oss-20b"
EXPECTED_ARTIFACT_ID = "openai-gpt-oss-20b-mxfp4"
EXPECTED_ROLES = ("structured-reasoning", "grounded-drafting")
EXPECTED_PROFILE_ID = "gcp-cloud-run-europe-west4-split-l4-v1"
EXPECTED_REGION = "europe-west4"
CHILD_HOST = "127.0.0.1"
CHILD_PORT = 8100
MAX_MODEL_LEN = 8192
GPU_MEMORY_UTILIZATION = "0.80"
PROOF_DEADLINE_SECONDS = 1_680
MAX_RESPONSE_BYTES = 1_048_576
RECEIPT_PREFIX = "AZYLGO_GPU_PROOF_RECEIPT "
FAILURE_PREFIX = "AZYLGO_GPU_PROOF_FAILED "
METADATA_TOKEN_URL = (
    "http://metadata.google.internal/computeMetadata/v1/instance/"
    "service-accounts/default/token"
)

SHA256 = re.compile(r"^[a-f0-9]{64}$")
GIT_SHA = re.compile(r"^[a-f0-9]{40}$")
REVISION = re.compile(r"^[a-f0-9]{40,64}$")
BUCKET = re.compile(r"^[a-z0-9][a-z0-9._-]{1,61}[a-z0-9]$")
IMAGE_REFERENCE = re.compile(
    r"^europe-west4-docker\.pkg\.dev/[a-z][a-z0-9-]{4,28}[a-z0-9]/"
    r"[a-z][a-z0-9._-]{1,254}/gpu-supervisor@sha256:[a-f0-9]{64}$"
)
GENERATION_OBJECT = re.compile(
    r"^gs://([a-z0-9][a-z0-9._-]{1,61}[a-z0-9])/"
    r"([A-Za-z0-9][A-Za-z0-9._/-]{1,500}\.json)#([1-9][0-9]*)$"
)


class ProofFailure(Exception):
    """A stable, content-free proof failure code."""

    def __init__(self, code: str) -> None:
        self.code = code
        super().__init__(code)


@dataclass(frozen=True)
class ProofConfiguration:
    source_sha: str
    spec_sha256: str
    phase_a_index_object: str
    phase_a_index_sha256: str
    build_set_sha256: str
    image_reference: str
    image_manifest_digest: str
    signature_bundle_sha256: str
    signer_public_key_sha256: str
    artifact_id: str
    artifact_root_digest: str
    artifact_path: Path
    manifest_path: Path
    manifest_sha256: str
    evidence_bucket: str
    evidence_object: str
    profile_id: str
    region: str


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def elapsed_ms(started: float) -> int:
    return round((time.monotonic() - started) * 1_000)


def required(environment: Mapping[str, str], name: str) -> str:
    value = environment.get(name)
    if not isinstance(value, str) or not value or "\n" in value or "\r" in value:
        raise ProofFailure("CONFIG_REQUIRED:" + name)
    return value


def safe_object_name(value: str) -> bool:
    return (
        2 < len(value) <= 500
        and value.endswith(".json")
        and not value.startswith("/")
        and "\\" not in value
        and all(part not in {"", ".", ".."} for part in value.split("/"))
        and re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._/-]+", value) is not None
    )


def private_regular_json(path: Path, code: str) -> dict[str, Any]:
    try:
        details = path.stat(follow_symlinks=False)
        if path.is_symlink() or not path.is_file() or details.st_size > 8_000_000:
            raise ValueError("not a bounded regular file")
        value = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, UnicodeError, ValueError, json.JSONDecodeError) as error:
        raise ProofFailure(code) from error
    if not isinstance(value, dict):
        raise ProofFailure(code)
    return value


def load_configuration(environment: Mapping[str, str]) -> ProofConfiguration:
    if environment.get("AZYLGO_INTERNAL_TOKEN_PATH"):
        raise ProofFailure("PROOF_MODE_TOKEN_FORBIDDEN")
    for name, value in environment.items():
        upper = name.upper()
        if value and upper != "NO_PROXY" and (upper == "ALL_PROXY" or upper.endswith("_PROXY")):
            raise ProofFailure("PROOF_MODE_PROXY_FORBIDDEN")
    for name in ("HF_HUB_OFFLINE", "TRANSFORMERS_OFFLINE", "VLLM_NO_USAGE_STATS", "DO_NOT_TRACK"):
        if environment.get(name) != "1":
            raise ProofFailure("OFFLINE_POLICY_INVALID:" + name)

    source_sha = required(environment, "AZYLGO_GPU_PROOF_SOURCE_SHA").lower()
    spec_sha256 = required(environment, "AZYLGO_GPU_PROOF_SPEC_SHA256").lower()
    phase_a_index_object = required(environment, "AZYLGO_GPU_PROOF_PHASE_A_INDEX_OBJECT")
    phase_a_index_sha256 = required(environment, "AZYLGO_GPU_PROOF_PHASE_A_INDEX_SHA256").lower()
    build_set_sha256 = required(environment, "AZYLGO_GPU_PROOF_BUILD_SET_SHA256").lower()
    image_reference = required(environment, "AZYLGO_GPU_PROOF_IMAGE_REFERENCE")
    signature_bundle_sha256 = required(environment, "AZYLGO_GPU_PROOF_SIGNATURE_BUNDLE_SHA256").lower()
    signer_public_key_sha256 = required(environment, "AZYLGO_GPU_PROOF_SIGNER_PUBLIC_KEY_SHA256").lower()
    artifact_id = required(environment, "AZYLGO_GPU_PROOF_ARTIFACT_ID")
    artifact_root_digest = required(environment, "AZYLGO_GPU_PROOF_ARTIFACT_ROOT_DIGEST").lower()
    artifact_path = Path(required(environment, "AZYLGO_GPU_PROOF_ARTIFACT_PATH"))
    manifest_path = Path(required(environment, "AZYLGO_GPU_PROOF_MANIFEST_PATH"))
    manifest_sha256 = required(environment, "AZYLGO_GPU_PROOF_MANIFEST_SHA256").lower()
    evidence_bucket = required(environment, "AZYLGO_GPU_PROOF_EVIDENCE_BUCKET")
    evidence_object = required(environment, "AZYLGO_GPU_PROOF_EVIDENCE_OBJECT")
    profile_id = required(environment, "AZYLGO_GPU_PROOF_PROFILE_ID")
    region = required(environment, "AZYLGO_GPU_PROOF_REGION")

    phase_a_match = GENERATION_OBJECT.fullmatch(phase_a_index_object)
    digest_values = (
        spec_sha256,
        phase_a_index_sha256,
        build_set_sha256,
        signature_bundle_sha256,
        signer_public_key_sha256,
        artifact_root_digest,
        manifest_sha256,
    )
    if not GIT_SHA.fullmatch(source_sha) or any(not SHA256.fullmatch(value) for value in digest_values):
        raise ProofFailure("PROOF_BINDING_DIGEST_INVALID")
    if phase_a_match is None or phase_a_match.group(1) != evidence_bucket:
        raise ProofFailure("PHASE_A_INDEX_OBJECT_INVALID")
    if not IMAGE_REFERENCE.fullmatch(image_reference):
        raise ProofFailure("GPU_SUPERVISOR_IMAGE_REFERENCE_INVALID")
    if artifact_id != EXPECTED_ARTIFACT_ID:
        raise ProofFailure("GPU_ARTIFACT_ID_INVALID")
    if not artifact_path.is_absolute() or not manifest_path.is_absolute():
        raise ProofFailure("PROOF_INPUT_PATH_INVALID")
    if not BUCKET.fullmatch(evidence_bucket) or not safe_object_name(evidence_object):
        raise ProofFailure("PROOF_EVIDENCE_OBJECT_INVALID")
    if profile_id != EXPECTED_PROFILE_ID or region != EXPECTED_REGION:
        raise ProofFailure("PROOF_PROFILE_INVALID")
    image_manifest_digest = image_reference.rsplit("@", 1)[1]
    return ProofConfiguration(
        source_sha=source_sha,
        spec_sha256=spec_sha256,
        phase_a_index_object=phase_a_index_object,
        phase_a_index_sha256=phase_a_index_sha256,
        build_set_sha256=build_set_sha256,
        image_reference=image_reference,
        image_manifest_digest=image_manifest_digest,
        signature_bundle_sha256=signature_bundle_sha256,
        signer_public_key_sha256=signer_public_key_sha256,
        artifact_id=artifact_id,
        artifact_root_digest=artifact_root_digest,
        artifact_path=artifact_path,
        manifest_path=manifest_path,
        manifest_sha256=manifest_sha256,
        evidence_bucket=evidence_bucket,
        evidence_object=evidence_object,
        profile_id=profile_id,
        region=region,
    )


def validate_disabled_candidate(configuration: ProofConfiguration) -> tuple[dict[str, Any], dict[str, Any]]:
    manifest = private_regular_json(configuration.manifest_path, "PROOF_MANIFEST_INVALID")
    actual_manifest_sha256 = hashlib.sha256(canonical_json(manifest).encode("utf-8")).hexdigest()
    activation = manifest.get("activation")
    training = manifest.get("trainingPolicy")
    if (
        actual_manifest_sha256 != configuration.manifest_sha256
        or manifest.get("schemaVersion") != "azylgo.private-ai.manifest.v1"
        or manifest.get("status") != "candidate-disabled"
        or not isinstance(activation, dict)
        or activation.get("allowed") is not False
        or not isinstance(activation.get("blockers"), list)
        or len(activation["blockers"]) < 1
        or not isinstance(training, dict)
        or training.get("currentMode") != "inference-only"
        or training.get("runtimeTrainingAllowed") is not False
        or training.get("dossierContentMayBecomeTrainingData") is not False
    ):
        raise ProofFailure("PROOF_CANDIDATE_NOT_DISABLED")
    deployment = manifest.get("deploymentProfile")
    if (
        not isinstance(deployment, dict)
        or deployment.get("profileId") != configuration.profile_id
        or deployment.get("region") != configuration.region
        or deployment.get("gpuModel") != "NVIDIA L4"
        or deployment.get("gpuCount") != 1
        or deployment.get("ingress") != "internal"
        or deployment.get("defaultUrlEnabled") is not False
    ):
        raise ProofFailure("PROOF_DEPLOYMENT_PROFILE_INVALID")
    models = manifest.get("models")
    if not isinstance(models, list):
        raise ProofFailure("PROOF_MODEL_BINDING_INVALID")
    role_models = {
        role: [item for item in models if isinstance(item, dict) and item.get("role") == role]
        for role in EXPECTED_ROLES
    }
    if any(len(matches) != 1 for matches in role_models.values()):
        raise ProofFailure("PROOF_MODEL_BINDING_INVALID")
    primary = role_models[EXPECTED_ROLES[0]][0]
    drafting = role_models[EXPECTED_ROLES[1]][0]
    artifact = primary.get("artifact")
    if (
        primary.get("modelId") != MODEL_ID
        or drafting.get("modelId") != MODEL_ID
        or drafting.get("artifact") != artifact
        or not isinstance(artifact, dict)
        or not isinstance(artifact.get("revision"), str)
        or not REVISION.fullmatch(artifact["revision"])
        or artifact.get("sha256") != configuration.artifact_root_digest
    ):
        raise ProofFailure("PROOF_MODEL_BINDING_INVALID")
    try:
        verified_root = verify_artifact_lock(configuration.artifact_path, primary)
    except AdapterError as error:
        raise ProofFailure(error.code) from error
    if verified_root != configuration.artifact_root_digest:
        raise ProofFailure("PROOF_ARTIFACT_ROOT_DIGEST_MISMATCH")
    lock = private_regular_json(configuration.artifact_path / "artifact-lock.json", "PROOF_ARTIFACT_LOCK_INVALID")
    if lock.get("artifactId") != configuration.artifact_id:
        raise ProofFailure("PROOF_ARTIFACT_ID_MISMATCH")
    return manifest, primary


def run_checked(command: list[str], code: str, timeout: float = 20) -> str:
    try:
        completed = subprocess.run(command, check=True, capture_output=True, text=True, timeout=timeout)
    except (FileNotFoundError, subprocess.CalledProcessError, subprocess.TimeoutExpired) as error:
        raise ProofFailure(code) from error
    return completed.stdout.strip()


def read_gpu_inventory() -> dict[str, Any]:
    raw = run_checked(
        ["nvidia-smi", "--query-gpu=name,memory.total,driver_version", "--format=csv,noheader,nounits"],
        "GPU_INVENTORY_UNAVAILABLE",
    )
    rows = [row.strip() for row in raw.splitlines() if row.strip()]
    columns = [column.strip() for column in rows[0].split(",")] if len(rows) == 1 else []
    if len(columns) != 3 or columns[0] != "NVIDIA L4":
        raise ProofFailure("GPU_MODEL_OR_COUNT_INVALID")
    try:
        total_vram_mib = int(columns[1])
        import torch

        cuda_runtime = str(torch.version.cuda or "unknown")
        if total_vram_mib < 23_000 or not torch.cuda.is_available() or torch.cuda.device_count() != 1:
            raise ProofFailure("GPU_CAPABILITY_INVALID")
    except (ImportError, ValueError) as error:
        raise ProofFailure("GPU_CAPABILITY_INVALID") from error
    return {
        "model": columns[0],
        "count": 1,
        "totalVramMiB": total_vram_mib,
        "driverVersion": columns[2],
        "cudaRuntime": cuda_runtime,
    }


def current_gpu_used_mib() -> int | None:
    try:
        raw = subprocess.run(
            ["nvidia-smi", "--query-gpu=memory.used", "--format=csv,noheader,nounits"],
            check=True,
            capture_output=True,
            text=True,
            timeout=5,
        ).stdout.strip()
        rows = [row.strip() for row in raw.splitlines() if row.strip()]
        return int(rows[0]) if len(rows) == 1 else None
    except (FileNotFoundError, ValueError, subprocess.CalledProcessError, subprocess.TimeoutExpired):
        return None


def sample_peak_vram(stop: threading.Event, measurement: dict[str, int | None]) -> None:
    while not stop.wait(1):
        used = current_gpu_used_mib()
        if used is not None:
            previous = measurement.get("peakVramMiB")
            measurement["peakVramMiB"] = used if previous is None else max(previous, used)


def remaining_seconds(deadline: float, code: str) -> float:
    remaining = deadline - time.monotonic()
    if remaining <= 0:
        raise ProofFailure(code)
    return remaining


def start_vllm(configuration: ProofConfiguration) -> subprocess.Popen[bytes]:
    try:
        tiktoken_encodings_base = verified_harmony_encoding_base()
    except HarmonyVocabError as error:
        raise ProofFailure(error.code) from error
    environment = dict(os.environ)
    for name in list(environment):
        upper = name.upper()
        if upper == "ALL_PROXY" or upper.endswith("_PROXY"):
            environment.pop(name, None)
    environment.update({
        "HF_HUB_OFFLINE": "1",
        "TRANSFORMERS_OFFLINE": "1",
        "VLLM_NO_USAGE_STATS": "1",
        "VLLM_LOGGING_LEVEL": "WARNING",
        "DO_NOT_TRACK": "1",
        "TIKTOKEN_ENCODINGS_BASE": str(tiktoken_encodings_base),
    })
    command = [
        sys.executable,
        "-m",
        "vllm.entrypoints.openai.api_server",
        "--model",
        str(configuration.artifact_path),
        "--served-model-name",
        MODEL_ID,
        "--host",
        CHILD_HOST,
        "--port",
        str(CHILD_PORT),
        "--tensor-parallel-size",
        "1",
        "--gpu-memory-utilization",
        GPU_MEMORY_UTILIZATION,
        "--max-model-len",
        str(MAX_MODEL_LEN),
        "--disable-log-requests",
    ]
    try:
        return subprocess.Popen(
            command,
            env=environment,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            close_fds=True,
        )
    except (OSError, subprocess.SubprocessError) as error:
        raise ProofFailure("VLLM_START_FAILED") from error


def wait_until_ready(process: subprocess.Popen[bytes], deadline: float) -> None:
    while time.monotonic() < deadline:
        if process.poll() is not None:
            raise ProofFailure("VLLM_PROCESS_EXITED")
        try:
            connection = http.client.HTTPConnection(
                CHILD_HOST,
                CHILD_PORT,
                timeout=min(3, remaining_seconds(deadline, "VLLM_READINESS_TIMEOUT")),
            )
            connection.request("GET", "/v1/models")
            response = connection.getresponse()
            payload = response.read(MAX_RESPONSE_BYTES + 1)
            status = response.status
            connection.close()
            parsed = json.loads(payload) if status == 200 and len(payload) <= MAX_RESPONSE_BYTES else None
            models = parsed.get("data") if isinstance(parsed, dict) else None
            if isinstance(models, list) and any(
                isinstance(item, dict) and item.get("id") == MODEL_ID for item in models
            ):
                return
        except (OSError, TimeoutError, ValueError, json.JSONDecodeError, ProofFailure):
            pass
        time.sleep(min(3, max(0, deadline - time.monotonic())))
    raise ProofFailure("VLLM_READINESS_TIMEOUT")


def run_synthetic_inference(deadline: float) -> str:
    expected = {"language": "pl", "ok": True}
    schema = {
        "type": "object",
        "additionalProperties": False,
        "required": ["language", "ok"],
        "properties": {"language": {"const": "pl"}, "ok": {"const": True}},
    }
    body = canonical_json({
        "model": MODEL_ID,
        "messages": [
            {"role": "system", "content": "Return only the required synthetic JSON object."},
            {"role": "user", "content": "Set ok to true and language to pl."},
        ],
        "temperature": 0,
        "max_tokens": 128,
        "response_format": {
            "type": "json_schema",
            "json_schema": {"name": "azylgo_gpu_release_proof", "strict": True, "schema": schema},
        },
    }).encode("utf-8")
    try:
        connection = http.client.HTTPConnection(
            CHILD_HOST,
            CHILD_PORT,
            timeout=min(300, remaining_seconds(deadline, "SYNTHETIC_INFERENCE_TIMEOUT")),
        )
        connection.request("POST", "/v1/chat/completions", body=body, headers={"content-type": "application/json"})
        response = connection.getresponse()
        payload = response.read(MAX_RESPONSE_BYTES + 1)
        status = response.status
        connection.close()
    except (OSError, TimeoutError, http.client.HTTPException) as error:
        raise ProofFailure("SYNTHETIC_INFERENCE_FAILED") from error
    if status != 200 or len(payload) > MAX_RESPONSE_BYTES:
        raise ProofFailure("SYNTHETIC_INFERENCE_FAILED")
    try:
        parsed = json.loads(payload)
        choices = parsed.get("choices") if isinstance(parsed, dict) else None
        content = json.loads(choices[0]["message"]["content"]) if isinstance(choices, list) and len(choices) == 1 else None
    except (KeyError, TypeError, json.JSONDecodeError) as error:
        raise ProofFailure("SYNTHETIC_RESPONSE_INVALID") from error
    if parsed.get("model") != MODEL_ID or content != expected:
        raise ProofFailure("SYNTHETIC_RESPONSE_INVALID")
    return "sha256:" + hashlib.sha256(canonical_json(content).encode("utf-8")).hexdigest()


def terminate(process: subprocess.Popen[bytes] | None) -> None:
    if process is None or process.poll() is not None:
        return
    process.terminate()
    try:
        process.wait(timeout=30)
    except subprocess.TimeoutExpired:
        process.kill()
        process.wait(timeout=15)


def metadata_access_token() -> str:
    request = urllib.request.Request(METADATA_TOKEN_URL, headers={"Metadata-Flavor": "Google"})
    try:
        with urllib.request.urlopen(request, timeout=5) as response:
            payload = response.read(16_385)
    except (OSError, TimeoutError, urllib.error.URLError) as error:
        raise ProofFailure("WORKLOAD_IDENTITY_TOKEN_UNAVAILABLE") from error
    if len(payload) > 16_384:
        raise ProofFailure("WORKLOAD_IDENTITY_TOKEN_INVALID")
    try:
        parsed = json.loads(payload)
        token = parsed.get("access_token") if isinstance(parsed, dict) else None
        expires_in = parsed.get("expires_in") if isinstance(parsed, dict) else None
    except json.JSONDecodeError as error:
        raise ProofFailure("WORKLOAD_IDENTITY_TOKEN_INVALID") from error
    if not isinstance(token, str) or len(token) < 32 or not isinstance(expires_in, int) or expires_in < 60:
        raise ProofFailure("WORKLOAD_IDENTITY_TOKEN_INVALID")
    return token


def upload_create_only(configuration: ProofConfiguration, evidence_bytes: bytes) -> str:
    query = urllib.parse.urlencode({
        "uploadType": "media",
        "name": configuration.evidence_object,
        "ifGenerationMatch": "0",
    })
    url = (
        "https://storage.googleapis.com/upload/storage/v1/b/"
        + urllib.parse.quote(configuration.evidence_bucket, safe="")
        + "/o?"
        + query
    )
    request = urllib.request.Request(
        url,
        data=evidence_bytes,
        headers={
            "authorization": "Bearer " + metadata_access_token(),
            "content-type": "application/json; charset=utf-8",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=60) as response:
            payload = response.read(65_537)
    except urllib.error.HTTPError as error:
        if error.code == 412:
            raise ProofFailure("EVIDENCE_OBJECT_ALREADY_EXISTS") from error
        raise ProofFailure("EVIDENCE_OBJECT_UPLOAD_FAILED") from error
    except (OSError, TimeoutError, urllib.error.URLError) as error:
        raise ProofFailure("EVIDENCE_OBJECT_UPLOAD_FAILED") from error
    if len(payload) > 65_536:
        raise ProofFailure("EVIDENCE_UPLOAD_RESPONSE_INVALID")
    try:
        uploaded = json.loads(payload)
    except json.JSONDecodeError as error:
        raise ProofFailure("EVIDENCE_UPLOAD_RESPONSE_INVALID") from error
    generation = uploaded.get("generation") if isinstance(uploaded, dict) else None
    if (
        uploaded.get("bucket") != configuration.evidence_bucket
        or uploaded.get("name") != configuration.evidence_object
        or not isinstance(generation, str)
        or re.fullmatch(r"[1-9][0-9]*", generation) is None
    ):
        raise ProofFailure("EVIDENCE_UPLOAD_RESPONSE_INVALID")
    return generation


def build_evidence(
    configuration: ProofConfiguration,
    manifest: dict[str, Any],
    primary_model: dict[str, Any],
    gpu: dict[str, Any],
    readiness_duration_ms: int,
    inference_duration_ms: int,
    peak_vram_mib: int,
    synthetic_output_digest: str,
    started_at: str,
    duration_ms: int,
) -> dict[str, Any]:
    execution_name = os.environ.get("CLOUD_RUN_EXECUTION", "")
    job_name = os.environ.get("CLOUD_RUN_JOB", "")
    task_index = os.environ.get("CLOUD_RUN_TASK_INDEX", "")
    if not job_name or not execution_name or task_index != "0":
        raise ProofFailure("CLOUD_RUN_EXECUTION_IDENTITY_INVALID")
    return {
        "schemaVersion": "azylgo.private-ai.cloud-run-production-gpu-evidence.v1",
        "status": "passed",
        "activation": {"allowed": False},
        "activationAllowedByThisRecordAlone": False,
        "servingAllowed": False,
        "profileId": configuration.profile_id,
        "region": configuration.region,
        "sourceSha": configuration.source_sha,
        "specSha256": configuration.spec_sha256,
        "phaseA": {
            "evidenceIndexObject": configuration.phase_a_index_object,
            "evidenceIndexSha256": configuration.phase_a_index_sha256,
            "buildSetSha256": configuration.build_set_sha256,
        },
        "candidate": {
            "manifestSha256": configuration.manifest_sha256,
            "status": manifest["status"],
            "activationAllowed": False,
        },
        "image": {
            "reference": configuration.image_reference,
            "manifestDigest": configuration.image_manifest_digest,
            "signatureBundleSha256": configuration.signature_bundle_sha256,
            "signerPublicKeySha256": configuration.signer_public_key_sha256,
        },
        "imageReference": configuration.image_reference,
        "artifactId": configuration.artifact_id,
        "artifactRootDigest": configuration.artifact_root_digest,
        "modelId": MODEL_ID,
        "modelRevision": primary_model["artifact"]["revision"],
        "gpu": {
            **gpu,
            "peakVramMiB": peak_vram_mib,
            "readinessDurationMs": readiness_duration_ms,
            "inferenceDurationMs": inference_duration_ms,
        },
        "syntheticOutputDigest": synthetic_output_digest,
        "execution": {
            "resourceType": "job",
            "jobName": job_name,
            "executionName": execution_name,
            "taskIndex": 0,
            "taskCount": 1,
            "parallelism": 1,
            "maxRetries": 0,
        },
        "startedAt": started_at,
        "finishedAt": utc_now(),
        "durationMs": duration_ms,
    }


def run_one_shot_proof(environment: Mapping[str, str] | None = None) -> dict[str, Any]:
    values = os.environ if environment is None else environment
    configuration = load_configuration(values)
    manifest, primary_model = validate_disabled_candidate(configuration)
    started_at = utc_now()
    started = time.monotonic()
    deadline = started + PROOF_DEADLINE_SECONDS
    gpu = read_gpu_inventory()
    process: subprocess.Popen[bytes] | None = None
    sampler_stop = threading.Event()
    measurement: dict[str, int | None] = {"peakVramMiB": None}
    sampler = threading.Thread(target=sample_peak_vram, args=(sampler_stop, measurement), daemon=True)
    sampler.start()
    try:
        readiness_started = time.monotonic()
        process = start_vllm(configuration)
        wait_until_ready(process, deadline)
        readiness_duration_ms = elapsed_ms(readiness_started)
        inference_started = time.monotonic()
        synthetic_output_digest = run_synthetic_inference(deadline)
        inference_duration_ms = elapsed_ms(inference_started)
    finally:
        terminate(process)
        sampler_stop.set()
        sampler.join(timeout=5)
    peak_vram_mib = measurement.get("peakVramMiB")
    if not isinstance(peak_vram_mib, int) or peak_vram_mib <= 0:
        raise ProofFailure("GPU_VRAM_MEASUREMENT_UNAVAILABLE")
    evidence = build_evidence(
        configuration,
        manifest,
        primary_model,
        gpu,
        readiness_duration_ms,
        inference_duration_ms,
        peak_vram_mib,
        synthetic_output_digest,
        started_at,
        elapsed_ms(started),
    )
    evidence_bytes = (canonical_json(evidence) + "\n").encode("utf-8")
    evidence_sha256 = hashlib.sha256(evidence_bytes).hexdigest()
    generation = upload_create_only(configuration, evidence_bytes)
    receipt = {
        "schemaVersion": "azylgo.private-ai.cloud-run-production-gpu-evidence-receipt.v1",
        "status": "uploaded",
        "activationAllowedByThisRecordAlone": False,
        "servingAllowed": False,
        "sourceSha": configuration.source_sha,
        "specSha256": configuration.spec_sha256,
        "evidenceObject": (
            f"gs://{configuration.evidence_bucket}/{configuration.evidence_object}#{generation}"
        ),
        "evidenceSha256": evidence_sha256,
    }
    sys.stdout.write(RECEIPT_PREFIX + canonical_json(receipt) + "\n")
    sys.stdout.flush()
    return receipt


def proof_cli() -> int:
    try:
        run_one_shot_proof()
        return 0
    except ProofFailure as error:
        failure = {
            "schemaVersion": "azylgo.private-ai.cloud-run-production-gpu-proof-failure.v1",
            "status": "failed",
            "activation": {"allowed": False},
            "servingAllowed": False,
            "failureCode": error.code,
        }
        sys.stdout.write(FAILURE_PREFIX + canonical_json(failure) + "\n")
        sys.stdout.flush()
        return 2
    except Exception:
        failure = {
            "schemaVersion": "azylgo.private-ai.cloud-run-production-gpu-proof-failure.v1",
            "status": "failed",
            "activation": {"allowed": False},
            "servingAllowed": False,
            "failureCode": "UNEXPECTED_PROOF_FAILURE",
        }
        sys.stdout.write(FAILURE_PREFIX + canonical_json(failure) + "\n")
        sys.stdout.flush()
        return 2
