#!/usr/bin/env python3
"""Single-GPU vLLM lifecycle supervisor. It never logs request or response bodies."""

from __future__ import annotations

import hmac
import hashlib
import http.client
import json
import os
import re
import signal
import subprocess
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Mapping

from azylgo_specialists.artifact import canonical_json, verify_artifact_lock
from azylgo_specialists.errors import AdapterError
from harmony_vocab import verified_harmony_encoding_base


def positive_integer(name: str, fallback: int, minimum: int, maximum: int) -> int:
    raw = os.environ.get(name, str(fallback))
    if not raw.isdecimal():
        raise RuntimeError("CONFIG_INVALID:" + name)
    value = int(raw)
    if value < minimum or value > maximum:
        raise RuntimeError("CONFIG_INVALID:" + name)
    return value


HOST = "0.0.0.0"
PORT = positive_integer("AZYLGO_GPU_SUPERVISOR_PORT", 8000, 1, 65_535)
CHILD_PORT = positive_integer("AZYLGO_VLLM_CHILD_PORT", 8100, 1, 65_535)
MAX_REQUEST_BYTES = positive_integer("AZYLGO_GPU_MAX_REQUEST_BYTES", 201_326_592, 1_024, 268_435_456)
MAX_RESPONSE_BYTES = positive_integer("AZYLGO_GPU_MAX_RESPONSE_BYTES", 33_554_432, 1_024, 67_108_864)
STARTUP_TIMEOUT_SECONDS = positive_integer("AZYLGO_VLLM_STARTUP_TIMEOUT_SECONDS", 900, 30, 3_600)
JOB_DEADLINE_MILLISECONDS = positive_integer("AZYLGO_JOB_DEADLINE_MS", 1_200_000, 1_000, 1_800_000)
GPU_MEMORY_UTILIZATION = os.environ.get("AZYLGO_GPU_MEMORY_UTILIZATION", "0.90")
PROTOCOL_HEADER = "private-ai-runtime-v1"
REVISION = re.compile(r"^[a-f0-9]{40,64}$")
SHA256 = re.compile(r"^[a-f0-9]{64}$")
GIT_OID = re.compile(r"^[a-f0-9]{40}$")
GCS_GENERATION_OBJECT = re.compile(
    r"^gs://[a-z0-9][a-z0-9._-]{1,220}[a-z0-9]/[A-Za-z0-9][A-Za-z0-9._/-]{0,900}#[1-9][0-9]*$"
)
ISOLATED_EVIDENCE_STAGE = "isolated-evidence"
ISOLATED_EVIDENCE_ENTRYPOINT = "isolated-evidence-probe"
ISOLATED_EVIDENCE_PATH = "/v1/evidence-probe"
ISOLATED_EVIDENCE_REQUEST = {
    "schemaVersion": "azylgo.private-ai.isolated-evidence-probe.v1",
    "operation": "synthetic-readiness",
}
ISOLATED_EVIDENCE_MAX_REQUEST_BYTES = 256

MODELS = {
    "openai/gpt-oss-20b": {
        "path": os.environ.get("AZYLGO_GPU_MODEL_PATH", "/models/gpt-oss-20b"),
        "max_model_len": os.environ.get("AZYLGO_GPU_MAX_MODEL_LEN", "8192"),
        "role": "shared-reasoning-drafting",
        "roles": ["structured-reasoning", "grounded-drafting"],
    },
}


def content_free_log(event: str, **fields: Any) -> None:
    allowed = {"role", "result", "durationMs", "errorCode"}
    if any(key not in allowed for key in fields):
        raise RuntimeError("UNSAFE_LOG_FIELD")
    record = {"event": event, **fields}
    sys.stdout.write(json.dumps(record, separators=(",", ":")) + "\n")
    sys.stdout.flush()


def read_internal_token() -> str:
    path = Path(os.environ["AZYLGO_INTERNAL_TOKEN_PATH"])
    token = path.read_text(encoding="utf-8").strip()
    if len(token) < 32:
        raise RuntimeError("INTERNAL_TOKEN_INVALID")
    return token


def required(environment: Mapping[str, str], name: str) -> str:
    value = environment.get(name)
    if not isinstance(value, str) or not value or len(value) > 1_024 or any(character in value for character in "\r\n\0"):
        raise RuntimeError("CONFIG_REQUIRED:" + name)
    return value


def exact_keys(value: object, keys: set[str]) -> bool:
    return isinstance(value, dict) and set(value) == keys


def generation_qualified_object(value: object) -> bool:
    if not isinstance(value, str) or not GCS_GENERATION_OBJECT.fullmatch(value):
        return False
    object_name = value[value.index("/", len("gs://")) + 1:value.rindex("#")]
    return "//" not in object_name and all(part not in {".", ".."} for part in object_name.split("/"))


def load_manifest(environment: Mapping[str, str]) -> dict[str, object]:
    manifest_path = Path(required(environment, "AZYLGO_MANIFEST_PATH"))
    try:
        if manifest_path.is_symlink() or not manifest_path.is_file():
            raise ValueError("manifest must be a regular file")
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    except (OSError, UnicodeError, ValueError, json.JSONDecodeError) as error:
        raise RuntimeError("MANIFEST_INVALID") from error
    if not isinstance(manifest, dict):
        raise RuntimeError("MANIFEST_INVALID")
    return manifest


def validate_runtime_manifest(
    manifest: dict[str, object],
    environment: Mapping[str, str],
) -> dict[str, object]:
    activation = manifest.get("activation")
    training = manifest.get("trainingPolicy")
    if manifest.get("schemaVersion") != "azylgo.private-ai.manifest.v1" \
            or not isinstance(training, dict) \
            or training.get("currentMode") != "inference-only" \
            or training.get("runtimeTrainingAllowed") is not False \
            or training.get("dossierContentMayBecomeTrainingData") is not False:
        raise RuntimeError("MANIFEST_NOT_ACTIVE")

    stage = environment.get("AZYLGO_RUNTIME_STAGE", "production")
    entrypoint = environment.get("AZYLGO_RUNTIME_ENTRYPOINT")
    manifest_digest = hashlib.sha256(canonical_json(manifest).encode("utf-8")).hexdigest()
    if stage == "production":
        if entrypoint not in {None, "application-serving"} \
                or manifest.get("status") != "production-active" \
                or not isinstance(activation, dict) or activation.get("allowed") is not True \
                or activation.get("blockers") != [] \
                or manifest.get("isolatedEvidence") is not None:
            raise RuntimeError("MANIFEST_NOT_ACTIVE")
        return {
            "stage": "production",
            "entrypoint": "application-serving",
            "servingAllowed": True,
            "realDossierDataAllowed": True,
            "manifest": manifest,
            "manifestDigest": manifest_digest,
        }

    if stage != ISOLATED_EVIDENCE_STAGE:
        raise RuntimeError("RUNTIME_STAGE_INVALID")
    if entrypoint != ISOLATED_EVIDENCE_ENTRYPOINT:
        raise RuntimeError("ISOLATED_EVIDENCE_ENTRYPOINT_REQUIRED")

    isolated = manifest.get("isolatedEvidence")
    blockers = activation.get("blockers") if isinstance(activation, dict) else None
    if manifest.get("status") != "candidate-disabled" \
            or not exact_keys(activation, {"allowed", "blockers"}) \
            or activation.get("allowed") is not False \
            or not isinstance(blockers, list) or not blockers \
            or any(not isinstance(code, str) or not re.fullmatch(
                r"[A-Za-z0-9][A-Za-z0-9._:-]{0,158}[A-Za-z0-9]", code
            ) for code in blockers) \
            or len(set(blockers)) != len(blockers) \
            or not exact_keys(isolated, {
                "schemaVersion", "mode", "allowed", "servingAllowed", "realDossierDataAllowed",
                "imageSourceSha", "phaseBEvidence",
            }) \
            or isolated.get("schemaVersion") != "azylgo.private-ai.isolated-evidence-stage.v1" \
            or isolated.get("mode") != ISOLATED_EVIDENCE_STAGE \
            or isolated.get("allowed") is not True \
            or isolated.get("servingAllowed") is not False \
            or isolated.get("realDossierDataAllowed") is not False \
            or not isinstance(isolated.get("imageSourceSha"), str) \
            or not GIT_OID.fullmatch(isolated["imageSourceSha"]) \
            or not exact_keys(isolated.get("phaseBEvidence"), {"object", "sha256"}) \
            or not generation_qualified_object(isolated["phaseBEvidence"].get("object")) \
            or not isinstance(isolated["phaseBEvidence"].get("sha256"), str) \
            or not SHA256.fullmatch(isolated["phaseBEvidence"]["sha256"]):
        raise RuntimeError("ISOLATED_EVIDENCE_MANIFEST_INVALID")

    expected_source = required(environment, "AZYLGO_ISOLATED_EVIDENCE_IMAGE_SOURCE_SHA")
    expected_object = required(environment, "AZYLGO_ISOLATED_EVIDENCE_PHASE_B_OBJECT")
    expected_sha256 = required(environment, "AZYLGO_ISOLATED_EVIDENCE_PHASE_B_SHA256")
    if not GIT_OID.fullmatch(expected_source) \
            or not generation_qualified_object(expected_object) \
            or not SHA256.fullmatch(expected_sha256):
        raise RuntimeError("ISOLATED_EVIDENCE_BINDING_INVALID")
    if not hmac.compare_digest(isolated["imageSourceSha"], expected_source) \
            or not hmac.compare_digest(isolated["phaseBEvidence"]["object"], expected_object) \
            or not hmac.compare_digest(isolated["phaseBEvidence"]["sha256"], expected_sha256):
        raise RuntimeError("ISOLATED_EVIDENCE_BINDING_MISMATCH")
    return {
        "stage": ISOLATED_EVIDENCE_STAGE,
        "entrypoint": ISOLATED_EVIDENCE_ENTRYPOINT,
        "servingAllowed": False,
        "realDossierDataAllowed": False,
        "manifest": manifest,
        "manifestDigest": manifest_digest,
        "imageSourceSha": isolated["imageSourceSha"],
        "phaseBEvidence": dict(isolated["phaseBEvidence"]),
    }


def load_runtime_contract(environment: Mapping[str, str] | None = None) -> dict[str, object]:
    values = os.environ if environment is None else environment
    return validate_runtime_manifest(load_manifest(values), values)


def model_artifact_identity(
    model_id: str,
    runtime_contract: dict[str, object] | None = None,
) -> dict[str, str]:
    if model_id not in MODELS:
        raise ValueError("MODEL_NOT_ALLOWED")
    model_path = Path(MODELS[model_id]["path"])
    current_contract = load_runtime_contract()
    if runtime_contract is not None and (
        current_contract["stage"] != runtime_contract.get("stage")
        or current_contract["entrypoint"] != runtime_contract.get("entrypoint")
        or current_contract["manifestDigest"] != runtime_contract.get("manifestDigest")
    ):
        raise RuntimeError("RUNTIME_CONTRACT_CHANGED")
    manifest = current_contract["manifest"]
    if not isinstance(manifest, dict):
        raise RuntimeError("MANIFEST_INVALID")
    models = manifest.get("models")
    if not isinstance(models, list):
        raise RuntimeError("MODEL_ROLE_IDENTITY_INVALID")
    by_role = {
        role: [item for item in models if isinstance(item, dict) and item.get("role") == role]
        for role in MODELS[model_id]["roles"]
    }
    if any(len(matches) != 1 for matches in by_role.values()):
        raise RuntimeError("MODEL_ROLE_IDENTITY_INVALID")
    primary_model = by_role["structured-reasoning"][0]
    drafting_model = by_role["grounded-drafting"][0]
    artifact = primary_model.get("artifact")
    runtime = primary_model.get("runtime")
    if primary_model.get("modelId") != model_id or drafting_model.get("modelId") != model_id \
            or drafting_model.get("artifact") != artifact or drafting_model.get("runtime") != runtime \
            or not isinstance(artifact, dict) or not isinstance(runtime, dict) \
            or not isinstance(artifact.get("revision"), str) or not REVISION.fullmatch(artifact["revision"]) \
            or not isinstance(artifact.get("sha256"), str) or not SHA256.fullmatch(artifact["sha256"]) \
            or runtime.get("engine") != "vllm" or not isinstance(runtime.get("version"), str) \
            or not runtime["version"] or runtime.get("quantization") != "MXFP4" \
            or runtime.get("executionDevice") != "serial-gpu" \
            or not isinstance(runtime.get("gpuResidentMiB"), int) or runtime["gpuResidentMiB"] < 1:
        raise RuntimeError("MODEL_ROLE_IDENTITY_INVALID")
    try:
        root_digest = verify_artifact_lock(model_path, primary_model)
    except AdapterError as error:
        raise RuntimeError(error.code) from error
    return {
        "revision": artifact["revision"],
        "artifactDigest": root_digest,
        "runtimeVersion": runtime["version"],
        "manifestDigest": str(current_contract["manifestDigest"]),
    }


def monotonic_deadline(raw: str | None) -> float:
    if raw is None or not raw.isdecimal() or len(raw) > 16:
        raise ValueError("JOB_DEADLINE_REQUIRED")
    deadline_unix_ms = int(raw)
    now_unix_ms = time.time_ns() // 1_000_000
    remaining_ms = deadline_unix_ms - now_unix_ms
    if remaining_ms <= 0:
        raise TimeoutError("JOB_DEADLINE_EXCEEDED")
    if remaining_ms > JOB_DEADLINE_MILLISECONDS + 5_000:
        raise ValueError("JOB_DEADLINE_INVALID")
    return time.monotonic() + remaining_ms / 1_000


def remaining_seconds(deadline: float) -> float:
    remaining = deadline - time.monotonic()
    if remaining <= 0:
        raise TimeoutError("JOB_DEADLINE_EXCEEDED")
    return remaining


def validate_isolated_evidence_request(value: object) -> None:
    if not exact_keys(value, set(ISOLATED_EVIDENCE_REQUEST)) \
            or value.get("schemaVersion") != ISOLATED_EVIDENCE_REQUEST["schemaVersion"] \
            or value.get("operation") != ISOLATED_EVIDENCE_REQUEST["operation"]:
        raise ValueError("ISOLATED_EVIDENCE_PROBE_INVALID")


def validate_isolated_runtime_route(
    runtime_contract: Mapping[str, object],
    method: str,
    path: str,
) -> None:
    if runtime_contract.get("stage") != ISOLATED_EVIDENCE_STAGE \
            or runtime_contract.get("servingAllowed") is not False \
            or runtime_contract.get("realDossierDataAllowed") is not False:
        raise RuntimeError("ISOLATED_EVIDENCE_RUNTIME_REQUIRED")
    if method != "POST" or path != ISOLATED_EVIDENCE_PATH:
        raise RuntimeError("ISOLATED_EVIDENCE_SERVING_DISABLED")


class ModelSupervisor:
    def __init__(self) -> None:
        self.execution_lock = threading.Lock()
        self.state_lock = threading.Lock()
        self.process: subprocess.Popen[bytes] | None = None
        self.model_id: str | None = None
        self.validated_models: dict[str, dict[str, str]] = {}
        self.runtime_contract: dict[str, object] | None = None
        self.isolated_evidence_result: dict[str, object] | None = None

    def configure_runtime(self, runtime_contract: dict[str, object]) -> None:
        if self.runtime_contract is not None:
            raise RuntimeError("RUNTIME_ALREADY_CONFIGURED")
        self.runtime_contract = dict(runtime_contract)

    def snapshot(self) -> tuple[subprocess.Popen[bytes] | None, str | None, dict[str, dict[str, str]]]:
        with self.state_lock:
            return self.process, self.model_id, dict(self.validated_models)

    def readiness(self) -> dict[str, object]:
        process, model_id, validated = self.snapshot()
        process_ready = process is not None and process.poll() is None and model_id in validated
        isolated = self.runtime_contract is not None \
            and self.runtime_contract.get("stage") == ISOLATED_EVIDENCE_STAGE
        with self.state_lock:
            isolated_evidence_ready = self.isolated_evidence_result is not None
        ready = process_ready and set(validated) == set(MODELS) \
            and (not isolated or isolated_evidence_ready)
        return {
            "schemaVersion": "azylgo.private-ai.gpu-ready.v1",
            "ready": ready,
            "mode": ISOLATED_EVIDENCE_STAGE if isolated else "inference-only",
            "trainingAllowed": False,
            "servingAllowed": False if isolated else True,
            "realDossierDataAllowed": False if isolated else True,
            "scheduler": "single-resident-shared-roles",
            "activeModel": model_id if process_ready else None,
            "validatedModels": [
                {
                    "modelId": item,
                    "modelRevision": validated[item]["revision"],
                    "artifactDigest": validated[item]["artifactDigest"],
                    "runtimeVersion": validated[item]["runtimeVersion"],
                    "manifestDigest": validated[item]["manifestDigest"],
                    "roles": MODELS[item]["roles"],
                }
                for item in MODELS if item in validated
            ],
        }

    def mark_validated(self, model_id: str, identity: dict[str, str]) -> None:
        with self.state_lock:
            self.validated_models[model_id] = dict(identity)

    def invalidate(self, model_id: str) -> None:
        with self.state_lock:
            self.validated_models.pop(model_id, None)
            self.isolated_evidence_result = None

    def ensure_model(self, model_id: str, deadline: float, timeout_code: str) -> None:
        if model_id not in MODELS:
            raise ValueError("MODEL_NOT_ALLOWED")
        process, active_model, _validated = self.snapshot()
        if active_model == model_id and process is not None and process.poll() is None:
            return
        started = time.monotonic()
        self.stop_model(deadline=deadline)
        identity = model_artifact_identity(model_id, self.runtime_contract)
        tiktoken_encodings_base = verified_harmony_encoding_base()
        model_path = Path(MODELS[model_id]["path"])
        environment = dict(os.environ)
        for name in list(environment):
            if name.upper().endswith("_PROXY") or name.upper() == "ALL_PROXY":
                environment.pop(name, None)
        environment.update({
            "HF_HUB_OFFLINE": "1",
            "TRANSFORMERS_OFFLINE": "1",
            "VLLM_NO_USAGE_STATS": "1",
            "VLLM_LOGGING_LEVEL": "WARNING",
            "DO_NOT_TRACK": "1",
            "TIKTOKEN_ENCODINGS_BASE": str(tiktoken_encodings_base),
        })
        config = MODELS[model_id]
        command = [
            sys.executable,
            "-m",
            "vllm.entrypoints.openai.api_server",
            "--model",
            str(model_path),
            "--served-model-name",
            model_id,
            "--host",
            "127.0.0.1",
            "--port",
            str(CHILD_PORT),
            "--tensor-parallel-size",
            "1",
            "--gpu-memory-utilization",
            GPU_MEMORY_UTILIZATION,
            "--max-model-len",
            str(config["max_model_len"]),
            "--disable-log-requests",
        ]
        process = subprocess.Popen(command, env=environment, stdin=subprocess.DEVNULL, close_fds=True)
        with self.state_lock:
            self.process = process
            self.model_id = model_id
        try:
            self.wait_until_ready(model_id, deadline, timeout_code)
        except Exception:
            self.stop_model(force=True)
            raise
        self.mark_validated(model_id, identity)
        content_free_log(
            "gpu.model_loaded",
            role=config["role"],
            result="ok",
            durationMs=round((time.monotonic() - started) * 1_000),
        )

    def wait_until_ready(self, model_id: str, deadline: float, timeout_code: str) -> None:
        while time.monotonic() < deadline:
            process, active_model, _validated = self.snapshot()
            if process is None or process.poll() is not None or active_model != model_id:
                raise RuntimeError("MODEL_PROCESS_EXITED")
            try:
                connection = http.client.HTTPConnection("127.0.0.1", CHILD_PORT, timeout=min(2, remaining_seconds(deadline)))
                connection.request("GET", "/v1/models")
                response = connection.getresponse()
                payload = response.read(1_048_577)
                status = response.status
                connection.close()
                if status == 200 and len(payload) <= 1_048_576:
                    parsed = json.loads(payload)
                    models = parsed.get("data") if isinstance(parsed, dict) else None
                    if isinstance(models, list) and any(item.get("id") == model_id for item in models if isinstance(item, dict)):
                        return
            except (OSError, TimeoutError, ValueError, json.JSONDecodeError):
                pass
            time.sleep(min(2, max(0, deadline - time.monotonic())))
        raise TimeoutError(timeout_code)

    def stop_model(self, deadline: float | None = None, force: bool = False) -> None:
        with self.state_lock:
            process = self.process
            role = MODELS.get(self.model_id or "", {}).get("role")
            self.process = None
            self.model_id = None
            self.isolated_evidence_result = None
        if process is None or process.poll() is not None:
            return
        if force:
            process.kill()
            process.wait(timeout=15)
        else:
            process.terminate()
            maximum_wait = 60.0 if deadline is None else max(0.1, min(60.0, deadline - time.monotonic()))
            try:
                process.wait(timeout=maximum_wait)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait(timeout=15)
        if role:
            content_free_log("gpu.model_unloaded", role=role, result="ok")

    def bootstrap_validate_models(self) -> None:
        for model_id in MODELS:
            deadline = time.monotonic() + STARTUP_TIMEOUT_SECONDS
            with self.execution_lock:
                self.ensure_model(model_id, deadline, "MODEL_STARTUP_TIMEOUT")

    def run_isolated_synthetic_inference(self, model_id: str, deadline: float) -> str:
        expected = {"language": "pl", "ok": True}
        schema = {
            "type": "object",
            "additionalProperties": False,
            "required": ["language", "ok"],
            "properties": {"language": {"const": "pl"}, "ok": {"const": True}},
        }
        body = canonical_json({
            "model": model_id,
            "messages": [
                {"role": "system", "content": "Return only the required synthetic JSON object."},
                {"role": "user", "content": "Set ok to true and language to pl."},
            ],
            "temperature": 0,
            "max_tokens": 128,
            "response_format": {
                "type": "json_schema",
                "json_schema": {
                    "name": "azylgo_gpu_isolated_evidence",
                    "strict": True,
                    "schema": schema,
                },
            },
        }).encode("utf-8")
        try:
            connection = http.client.HTTPConnection(
                "127.0.0.1",
                CHILD_PORT,
                timeout=min(300, remaining_seconds(deadline)),
            )
            connection.request("POST", "/v1/chat/completions", body=body, headers={"content-type": "application/json"})
            response = connection.getresponse()
            payload = response.read(MAX_RESPONSE_BYTES + 1)
            status = response.status
            connection.close()
        except (OSError, TimeoutError, http.client.HTTPException) as error:
            raise RuntimeError("ISOLATED_EVIDENCE_SYNTHETIC_INFERENCE_FAILED") from error
        if status != 200 or len(payload) > MAX_RESPONSE_BYTES:
            raise RuntimeError("ISOLATED_EVIDENCE_SYNTHETIC_INFERENCE_FAILED")
        try:
            parsed = json.loads(payload)
            choices = parsed.get("choices") if isinstance(parsed, dict) else None
            content = json.loads(choices[0]["message"]["content"]) \
                if isinstance(choices, list) and len(choices) == 1 else None
        except (KeyError, TypeError, json.JSONDecodeError) as error:
            raise RuntimeError("ISOLATED_EVIDENCE_SYNTHETIC_RESPONSE_INVALID") from error
        if parsed.get("model") != model_id or content != expected:
            raise RuntimeError("ISOLATED_EVIDENCE_SYNTHETIC_RESPONSE_INVALID")
        return "sha256:" + hashlib.sha256(canonical_json(content).encode("utf-8")).hexdigest()

    def isolated_evidence_probe(self, deadline: float) -> dict[str, object]:
        contract = self.runtime_contract
        if contract is None:
            raise RuntimeError("ISOLATED_EVIDENCE_RUNTIME_REQUIRED")
        validate_isolated_runtime_route(contract, "POST", ISOLATED_EVIDENCE_PATH)
        with self.state_lock:
            cached = self.isolated_evidence_result
            process = self.process
            model_id = self.model_id
            validated = dict(self.validated_models)
        if cached is not None and process is not None and process.poll() is None \
                and model_id in validated and set(validated) == set(MODELS):
            return json.loads(canonical_json(cached))
        try:
            acquired = self.execution_lock.acquire(timeout=remaining_seconds(deadline))
        except TimeoutError:
            acquired = False
        if not acquired:
            raise TimeoutError("JOB_DEADLINE_EXCEEDED")
        target_model = next(iter(MODELS))
        try:
            with self.state_lock:
                cached = self.isolated_evidence_result
                process = self.process
                model_id = self.model_id
                validated = dict(self.validated_models)
            if cached is not None and process is not None and process.poll() is None \
                    and model_id in validated and set(validated) == set(MODELS):
                return json.loads(canonical_json(cached))
            self.ensure_model(target_model, deadline, "ISOLATED_EVIDENCE_MODEL_STARTUP_TIMEOUT")
            synthetic_result_digest = self.run_isolated_synthetic_inference(target_model, deadline)
            _process, _model_id, validated = self.snapshot()
            identity = validated.get(target_model)
            if identity is None:
                raise RuntimeError("MODEL_NOT_VALIDATED")
            result: dict[str, object] = {
                "schemaVersion": "azylgo.private-ai.gpu-isolated-evidence-result.v1",
                "status": "ok",
                "operation": ISOLATED_EVIDENCE_REQUEST["operation"],
                "stage": ISOLATED_EVIDENCE_STAGE,
                "servingAllowed": False,
                "realDossierDataAllowed": False,
                "manifestDigest": contract["manifestDigest"],
                "imageSourceSha": contract["imageSourceSha"],
                "phaseBEvidence": dict(contract["phaseBEvidence"]),
                "model": {
                    "modelId": target_model,
                    "modelRevision": identity["revision"],
                    "artifactDigest": identity["artifactDigest"],
                    "runtimeVersion": identity["runtimeVersion"],
                },
                "syntheticResultDigest": synthetic_result_digest,
            }
            with self.state_lock:
                self.isolated_evidence_result = result
            return json.loads(canonical_json(result))
        except Exception:
            self.invalidate(target_model)
            self.stop_model(force=True)
            raise
        finally:
            self.execution_lock.release()

    def proxy(self, body: bytes, model_id: str, deadline: float) -> tuple[int, bytes, str]:
        _process, _active_model, validated = self.snapshot()
        if model_id not in validated:
            return 503, b'{"error":{"code":"MODEL_NOT_VALIDATED"}}', "application/json"
        try:
            acquired = self.execution_lock.acquire(timeout=remaining_seconds(deadline))
        except TimeoutError:
            acquired = False
        if not acquired:
            return 504, b'{"error":{"code":"JOB_DEADLINE_EXCEEDED"}}', "application/json"
        try:
            self.ensure_model(model_id, deadline, "JOB_DEADLINE_EXCEEDED")
            connection = http.client.HTTPConnection("127.0.0.1", CHILD_PORT, timeout=remaining_seconds(deadline))
            connection.request("POST", "/v1/chat/completions", body=body, headers={"content-type": "application/json"})
            response = connection.getresponse()
            payload = response.read(MAX_RESPONSE_BYTES + 1)
            content_type = response.getheader("content-type") or "application/json"
            status = response.status
            connection.close()
            remaining_seconds(deadline)
            if len(payload) > MAX_RESPONSE_BYTES:
                return 502, b'{"error":{"code":"MODEL_RESPONSE_TOO_LARGE"}}', "application/json"
            return status, payload, content_type
        except TimeoutError:
            self.invalidate(model_id)
            self.stop_model(force=True)
            return 504, b'{"error":{"code":"JOB_DEADLINE_EXCEEDED"}}', "application/json"
        except (OSError, http.client.HTTPException, subprocess.SubprocessError, RuntimeError):
            self.invalidate(model_id)
            self.stop_model(force=True)
            return 503, b'{"error":{"code":"GPU_EXECUTOR_UNAVAILABLE"}}', "application/json"
        finally:
            self.execution_lock.release()


SUPERVISOR = ModelSupervisor()
INTERNAL_TOKEN = ""


class Server(ThreadingHTTPServer):
    request_queue_size = 8
    daemon_threads = True


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, _format: str, *_args: Any) -> None:
        return

    def send_json(self, status: int, value: object) -> None:
        body = json.dumps(value, separators=(",", ":")).encode("utf-8")
        self.send_response(status)
        self.send_header("content-type", "application/json")
        self.send_header("cache-control", "no-store")
        self.send_header("x-azylgo-runtime-protocol", PROTOCOL_HEADER)
        self.send_header("content-length", str(len(body)))
        self.send_header("connection", "close")
        self.end_headers()
        try:
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            pass
        self.close_connection = True

    def authorized(self) -> bool:
        authorization = self.headers.get("authorization", "")
        protocol = self.headers.get("x-azylgo-runtime-protocol", "")
        return protocol == PROTOCOL_HEADER and authorization.startswith("Bearer ") \
            and hmac.compare_digest(authorization[7:], INTERNAL_TOKEN)

    def isolated_mode(self) -> bool:
        return SUPERVISOR.runtime_contract is not None \
            and SUPERVISOR.runtime_contract.get("stage") == ISOLATED_EVIDENCE_STAGE

    def do_GET(self) -> None:
        if self.path == "/health/live":
            self.send_json(200, {
                "status": "ok",
                "mode": ISOLATED_EVIDENCE_STAGE if self.isolated_mode() else "inference-only",
            })
            return
        if self.path != "/health/ready":
            if self.isolated_mode():
                self.send_json(503, {"error": {"code": "ISOLATED_EVIDENCE_SERVING_DISABLED"}})
            else:
                self.send_json(404, {"status": "not-found"})
            return
        if not self.authorized():
            self.send_json(401, {"error": {"code": "UNAUTHORIZED"}})
            return
        readiness = SUPERVISOR.readiness()
        self.send_json(200 if readiness["ready"] else 503, readiness)

    def do_POST(self) -> None:
        if self.isolated_mode():
            try:
                validate_isolated_runtime_route(SUPERVISOR.runtime_contract or {}, "POST", self.path)
            except RuntimeError as error:
                self.send_json(503, {"error": {"code": str(error)}})
                return
            if not self.authorized():
                self.send_json(401, {"error": {"code": "UNAUTHORIZED"}})
                return
            try:
                deadline = monotonic_deadline(self.headers.get("x-azylgo-deadline-unix-ms"))
            except ValueError as error:
                self.send_json(422, {"error": {"code": str(error)}})
                return
            except TimeoutError:
                self.send_json(504, {"error": {"code": "JOB_DEADLINE_EXCEEDED"}})
                return
            if (self.headers.get("content-type") or "").lower() not in {
                "application/json", "application/json; charset=utf-8",
            }:
                self.send_json(415, {"error": {"code": "CONTENT_TYPE_REQUIRED"}})
                return
            if self.headers.get("transfer-encoding") is not None:
                self.send_json(400, {"error": {"code": "CHUNKED_REQUEST_NOT_ALLOWED"}})
                return
            try:
                length = int(self.headers.get("content-length", "0"))
            except ValueError:
                length = 0
            if length < 2 or length > ISOLATED_EVIDENCE_MAX_REQUEST_BYTES:
                self.send_json(413, {"error": {"code": "REQUEST_TOO_LARGE"}})
                return
            body = self.rfile.read(length)
            if len(body) != length:
                self.send_json(400, {"error": {"code": "REQUEST_BODY_INCOMPLETE"}})
                return
            try:
                request = json.loads(body)
                validate_isolated_evidence_request(request)
                self.send_json(200, SUPERVISOR.isolated_evidence_probe(deadline))
            except (UnicodeError, json.JSONDecodeError, ValueError):
                self.send_json(422, {"error": {"code": "ISOLATED_EVIDENCE_PROBE_INVALID"}})
            except TimeoutError:
                self.send_json(504, {"error": {"code": "JOB_DEADLINE_EXCEEDED"}})
            except Exception:
                self.send_json(503, {"error": {"code": "ISOLATED_EVIDENCE_PROBE_FAILED"}})
            return
        if self.path != "/v1/chat/completions":
            self.send_json(404, {"error": {"code": "NOT_FOUND"}})
            return
        if not self.authorized():
            self.send_json(401, {"error": {"code": "UNAUTHORIZED"}})
            return
        try:
            deadline = monotonic_deadline(self.headers.get("x-azylgo-deadline-unix-ms"))
        except ValueError as error:
            self.send_json(422, {"error": {"code": str(error)}})
            return
        except TimeoutError:
            self.send_json(504, {"error": {"code": "JOB_DEADLINE_EXCEEDED"}})
            return
        if (self.headers.get("content-type") or "").lower() not in {"application/json", "application/json; charset=utf-8"}:
            self.send_json(415, {"error": {"code": "CONTENT_TYPE_REQUIRED"}})
            return
        if self.headers.get("transfer-encoding") is not None:
            self.send_json(400, {"error": {"code": "CHUNKED_REQUEST_NOT_ALLOWED"}})
            return
        try:
            length = int(self.headers.get("content-length", "0"))
        except ValueError:
            length = 0
        if length < 2 or length > MAX_REQUEST_BYTES:
            self.send_json(413, {"error": {"code": "REQUEST_TOO_LARGE"}})
            return
        body = self.rfile.read(length)
        if len(body) != length:
            self.send_json(400, {"error": {"code": "REQUEST_BODY_INCOMPLETE"}})
            return
        try:
            request = json.loads(body)
            model_id = request.get("model") if isinstance(request, dict) else None
            if model_id not in MODELS:
                raise ValueError("MODEL_NOT_ALLOWED")
            status, payload, content_type = SUPERVISOR.proxy(body, model_id, deadline)
            self.send_response(status)
            self.send_header("content-type", content_type)
            self.send_header("cache-control", "no-store")
            self.send_header("x-azylgo-runtime-protocol", PROTOCOL_HEADER)
            self.send_header("content-length", str(len(payload)))
            self.send_header("connection", "close")
            self.end_headers()
            try:
                self.wfile.write(payload)
            except (BrokenPipeError, ConnectionResetError):
                if time.monotonic() >= deadline:
                    SUPERVISOR.invalidate(model_id)
                    SUPERVISOR.stop_model(force=True)
            self.close_connection = True
        except (UnicodeError, json.JSONDecodeError, ValueError):
            self.send_json(422, {"error": {"code": "MODEL_NOT_ALLOWED"}})
        except Exception:
            self.send_json(503, {"error": {"code": "GPU_EXECUTOR_UNAVAILABLE"}})

    def do_PUT(self) -> None:
        if self.isolated_mode():
            self.send_json(503, {"error": {"code": "ISOLATED_EVIDENCE_SERVING_DISABLED"}})
            return
        self.send_json(404, {"error": {"code": "NOT_FOUND"}})

    do_PATCH = do_PUT
    do_DELETE = do_PUT


def shutdown(_signum: int, _frame: Any) -> None:
    SUPERVISOR.stop_model(force=True)
    raise SystemExit(0)


def run_serving_mode() -> int:
    global INTERNAL_TOKEN
    try:
        runtime_contract = load_runtime_contract()
        SUPERVISOR.configure_runtime(runtime_contract)
        INTERNAL_TOKEN = read_internal_token()
        signal.signal(signal.SIGTERM, shutdown)
        signal.signal(signal.SIGINT, shutdown)
        if runtime_contract["stage"] == "production":
            SUPERVISOR.bootstrap_validate_models()
    except Exception:
        content_free_log("gpu.supervisor_start_failed", result="failed", errorCode="MODEL_BOOTSTRAP_FAILED")
        return 1
    content_free_log("gpu.supervisor_started", result="ok")
    Server((HOST, PORT), Handler).serve_forever()
    return 0


def main(arguments: list[str]) -> int:
    if arguments == ["--one-shot-proof"]:
        from gpu_one_shot_proof import proof_cli

        return proof_cli()
    if arguments:
        content_free_log("gpu.supervisor_start_failed", result="failed", errorCode="ARGUMENT_NOT_ALLOWED")
        return 2
    return run_serving_mode()


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
