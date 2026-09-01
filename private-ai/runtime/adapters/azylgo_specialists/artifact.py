"""Offline model identity and artifact verification.

The adapter does not trust its environment variables or a model directory by
themselves.  It binds all three to the reviewed active manifest and then hashes
every regular file listed by that manifest's artifact lock before loading an
inference engine.
"""

from __future__ import annotations

import hashlib
import hmac
import json
import os
import re
import stat
from dataclasses import dataclass
from pathlib import Path
from typing import Mapping

from .errors import AdapterError


REVISION = re.compile(r"^[a-f0-9]{40,64}$")
SHA256 = re.compile(r"^[a-f0-9]{64}$")
GIT_OID = re.compile(r"^[a-f0-9]{40}$")
SOURCE_ID = re.compile(r"^[a-z][a-z0-9_-]{1,63}$")
ARTIFACT_ID = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{2,159}$")
TOKEN = re.compile(r"^[A-Za-z0-9_-]{43,128}$")
GCS_GENERATION_OBJECT = re.compile(
    r"^gs://[a-z0-9][a-z0-9._-]{1,220}[a-z0-9]/[A-Za-z0-9][A-Za-z0-9._/-]{0,900}#[1-9][0-9]*$"
)
UNSAFE_MODEL_SUFFIXES = (".bin", ".pt", ".pth", ".ckpt", ".pickle", ".pkl")
ISOLATED_EVIDENCE_SCHEMA = "azylgo.private-ai.isolated-evidence-stage.v1"
ISOLATED_EVIDENCE_MODE = "isolated-evidence"

ROLE_CONFIGURATION = {
    "ocr-layout": {
        "model_id": "PaddlePaddle/PaddleOCR-VL-1.6",
        "operation": "ocr-layout",
        "engine": "paddle-inference",
    },
    "document-translation": {
        "model_id": "google/madlad400-3b-mt",
        "operation": "translate",
        "engine": "transformers",
    },
    "multilingual-retrieval": {
        "model_id": "BAAI/bge-m3",
        "operation": "retrieve-law",
        "engine": "sentence-transformers",
    },
}


@dataclass(frozen=True)
class AdapterIdentity:
    role: str
    operation: str
    model_id: str
    revision: str
    artifact_digest: str
    runtime_engine: str
    runtime_version: str
    model_path: Path
    internal_token: str


def canonical_json(value: object) -> str:
    return json.dumps(value, ensure_ascii=False, allow_nan=False, sort_keys=True, separators=(",", ":"))


def _required(environment: Mapping[str, str], name: str) -> str:
    value = environment.get(name)
    if not isinstance(value, str) or not value:
        raise AdapterError("CONFIG_REQUIRED:" + name, 503)
    return value


def _load_json(path: Path, code: str) -> object:
    try:
        if path.is_symlink() or not path.is_file():
            raise ValueError("not a regular file")
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, UnicodeError, ValueError, json.JSONDecodeError) as error:
        raise AdapterError(code, 503) from error


def _exact_keys(value: object, keys: set[str]) -> bool:
    return isinstance(value, dict) and set(value) == keys


def _generation_qualified_object(value: object) -> bool:
    if not isinstance(value, str) or not GCS_GENERATION_OBJECT.fullmatch(value):
        return False
    object_name = value[value.index("/", len("gs://")) + 1:value.rindex("#")]
    return "//" not in object_name and all(part not in {".", ".."} for part in object_name.split("/"))


def _isolated_evidence_operation(manifest: dict[str, object], environment: Mapping[str, str]) -> str:
    activation = manifest.get("activation")
    stage = manifest.get("isolatedEvidence")
    if (
        manifest.get("status") != "candidate-disabled"
        or not _exact_keys(activation, {"allowed", "blockers"})
        or activation.get("allowed") is not False
        or not isinstance(activation.get("blockers"), list)
        or not activation["blockers"]
        or any(not isinstance(code, str) or not re.fullmatch(
            r"[A-Za-z0-9][A-Za-z0-9._:-]{0,158}[A-Za-z0-9]", code
        ) for code in activation["blockers"])
        or len(set(activation["blockers"])) != len(activation["blockers"])
        or not _exact_keys(stage, {
            "schemaVersion", "mode", "allowed", "servingAllowed", "realDossierDataAllowed",
            "imageSourceSha", "phaseBEvidence",
        })
        or stage.get("schemaVersion") != ISOLATED_EVIDENCE_SCHEMA
        or stage.get("mode") != ISOLATED_EVIDENCE_MODE
        or stage.get("allowed") is not True
        or stage.get("servingAllowed") is not False
        or stage.get("realDossierDataAllowed") is not False
        or not isinstance(stage.get("imageSourceSha"), str)
        or not GIT_OID.fullmatch(stage["imageSourceSha"])
        or not _exact_keys(stage.get("phaseBEvidence"), {"object", "sha256"})
        or not _generation_qualified_object(stage["phaseBEvidence"].get("object"))
        or not isinstance(stage["phaseBEvidence"].get("sha256"), str)
        or not SHA256.fullmatch(stage["phaseBEvidence"]["sha256"])
    ):
        raise AdapterError("ISOLATED_EVIDENCE_MANIFEST_INVALID", 503)
    expected_source = _required(environment, "AZYLGO_ISOLATED_EVIDENCE_IMAGE_SOURCE_SHA")
    expected_object = _required(environment, "AZYLGO_ISOLATED_EVIDENCE_PHASE_B_OBJECT")
    expected_sha256 = _required(environment, "AZYLGO_ISOLATED_EVIDENCE_PHASE_B_SHA256")
    if (
        not hmac.compare_digest(stage["imageSourceSha"], expected_source)
        or not hmac.compare_digest(stage["phaseBEvidence"]["object"], expected_object)
        or not hmac.compare_digest(stage["phaseBEvidence"]["sha256"], expected_sha256)
    ):
        raise AdapterError("ISOLATED_EVIDENCE_BINDING_MISMATCH", 503)
    return "synthetic-readiness"


def _regular_private_file(path: Path, code: str) -> str:
    try:
        details = path.stat(follow_symlinks=False)
        if path.is_symlink() or not stat.S_ISREG(details.st_mode):
            raise ValueError("not a regular file")
        if os.name != "nt" and details.st_mode & 0o077:
            raise ValueError("file is readable by group or other")
        value = path.read_text(encoding="utf-8").strip()
    except (OSError, UnicodeError, ValueError) as error:
        raise AdapterError(code, 503) from error
    return value


def _safe_artifact_file(root: Path, relative_path: object) -> Path:
    if (
        not isinstance(relative_path, str)
        or not relative_path
        or len(relative_path) > 500
        or "\\" in relative_path
        or relative_path.startswith("/")
        or ".." in relative_path.split("/")
    ):
        raise AdapterError("MODEL_ARTIFACT_PATH_INVALID", 503)
    parts = relative_path.split("/")
    target = root.joinpath(*parts)
    try:
        cursor = root
        for index, part in enumerate(parts):
            cursor /= part
            details = cursor.stat(follow_symlinks=False)
            if stat.S_ISLNK(details.st_mode):
                raise ValueError("symlink is not allowed")
            if index < len(parts) - 1 and not stat.S_ISDIR(details.st_mode):
                raise ValueError("artifact parent is not a directory")
        resolved = target.resolve(strict=True)
        resolved.relative_to(root)
        details = target.stat(follow_symlinks=False)
        if not stat.S_ISREG(details.st_mode):
            raise ValueError("not a regular file")
    except (OSError, ValueError) as error:
        raise AdapterError("MODEL_ARTIFACT_PATH_INVALID", 503) from error
    return resolved


def _file_digest(path: Path) -> str:
    digest = hashlib.sha256()
    try:
        with path.open("rb") as source:
            while block := source.read(1024 * 1024):
                digest.update(block)
    except OSError as error:
        raise AdapterError("MODEL_ARTIFACT_UNREADABLE", 503) from error
    return digest.hexdigest()


def _valid_lock_path(value: object, *, allow_empty: bool = False) -> bool:
    if allow_empty and value == "":
        return True
    return (
        isinstance(value, str)
        and 0 < len(value) <= 500
        and "\\" not in value
        and not value.startswith("/")
        and all(part not in {"", ".", ".."} for part in value.split("/"))
    )


def _positive_integer(value: object) -> bool:
    return isinstance(value, int) and not isinstance(value, bool) and value > 0


def verify_artifact_lock(model_path: Path, model: Mapping[str, object]) -> str:
    try:
        root = model_path.resolve(strict=True)
        if model_path.is_symlink() or not root.is_dir():
            raise ValueError("invalid model root")
    except (OSError, ValueError) as error:
        raise AdapterError("MODEL_DIRECTORY_INVALID", 503) from error
    lock = _load_json(root / "artifact-lock.json", "MODEL_ARTIFACT_LOCK_INVALID")
    if not isinstance(lock, dict) or set(lock) != {
        "schemaVersion", "artifactId", "primary", "sourceSpecSha256", "sources", "files",
    }:
        raise AdapterError("MODEL_ARTIFACT_LOCK_INVALID", 503)
    artifact = model.get("artifact")
    if not isinstance(artifact, dict):
        raise AdapterError("MODEL_ARTIFACT_LOCK_INVALID", 503)
    if (
        lock.get("schemaVersion") != "azylgo.private-ai.artifact-lock.v2"
        or not isinstance(lock.get("artifactId"), str)
        or not ARTIFACT_ID.fullmatch(lock["artifactId"])
        or not isinstance(lock.get("sourceSpecSha256"), str)
        or not SHA256.fullmatch(lock["sourceSpecSha256"])
        or not isinstance(lock.get("primary"), dict)
        or set(lock["primary"]) != {"sourceId", "modelId", "revision"}
        or lock["primary"].get("modelId") != model.get("modelId")
        or lock["primary"].get("revision") != artifact.get("revision")
        or not isinstance(lock["primary"].get("sourceId"), str)
        or not SOURCE_ID.fullmatch(lock["primary"]["sourceId"])
        or not isinstance(lock.get("sources"), list)
        or not lock["sources"]
        or not isinstance(lock.get("files"), list)
        or not lock["files"]
    ):
        raise AdapterError("MODEL_ARTIFACT_LOCK_INVALID", 503)
    source_keys = {
        "sourceId", "modelId", "revision", "license", "root", "repositoryUrl",
        "repositoryFileCount", "repositoryBytes", "requiresSafetensors",
        "selectedFileCount", "selectedBytes", "reviewedUnsafeFiles",
    }
    sources: dict[str, dict[str, object]] = {}
    previous_source = ""
    for source in lock["sources"]:
        if (
            not isinstance(source, dict)
            or set(source) != source_keys
            or not isinstance(source.get("sourceId"), str)
            or not SOURCE_ID.fullmatch(source["sourceId"])
            or source["sourceId"] <= previous_source
            or source["sourceId"] in sources
            or not isinstance(source.get("modelId"), str)
            or not isinstance(source.get("revision"), str)
            or not REVISION.fullmatch(source["revision"])
            or source.get("license") not in {"apache-2.0", "mit"}
            or not _valid_lock_path(source.get("root"), allow_empty=True)
            or source.get("repositoryUrl")
            != f"https://huggingface.co/{source['modelId']}/tree/{source['revision']}"
            or not _positive_integer(source.get("repositoryFileCount"))
            or not _positive_integer(source.get("repositoryBytes"))
            or not _positive_integer(source.get("selectedFileCount"))
            or not _positive_integer(source.get("selectedBytes"))
            or not isinstance(source.get("requiresSafetensors"), bool)
            or not isinstance(source.get("reviewedUnsafeFiles"), list)
        ):
            raise AdapterError("MODEL_ARTIFACT_LOCK_INVALID", 503)
        reviewed: set[str] = set()
        previous_reviewed = ""
        for exception in source["reviewedUnsafeFiles"]:
            if (
                not isinstance(exception, dict)
                or set(exception) != {"path", "reason"}
                or not _valid_lock_path(exception.get("path"))
                or exception["path"] <= previous_reviewed
                or exception["path"] in reviewed
                or not exception["path"].lower().endswith(UNSAFE_MODEL_SUFFIXES)
                or not isinstance(exception.get("reason"), str)
                or not re.fullmatch(r"[a-z0-9-]{20,160}", exception["reason"])
            ):
                raise AdapterError("MODEL_ARTIFACT_LOCK_INVALID", 503)
            reviewed.add(exception["path"])
            previous_reviewed = exception["path"]
        sources[source["sourceId"]] = {
            "source": source,
            "reviewed": reviewed,
            "unsafe_used": set(),
            "selected_files": 0,
            "selected_bytes": 0,
            "safetensors": 0,
        }
        previous_source = source["sourceId"]
    primary = sources.get(lock["primary"]["sourceId"], {}).get("source")
    if (
        not isinstance(primary, dict)
        or primary.get("modelId") != lock["primary"]["modelId"]
        or primary.get("revision") != lock["primary"]["revision"]
    ):
        raise AdapterError("MODEL_ARTIFACT_LOCK_INVALID", 503)
    previous = ""
    seen: set[str] = set()
    for entry in lock["files"]:
        if (
            not isinstance(entry, dict)
            or set(entry) != {"path", "bytes", "sha256", "sourceId", "upstream"}
            or not _valid_lock_path(entry.get("path"))
            or not isinstance(entry.get("bytes"), int)
            or isinstance(entry.get("bytes"), bool)
            or entry["bytes"] < 0
            or not isinstance(entry.get("sha256"), str)
            or not SHA256.fullmatch(entry["sha256"])
            or not isinstance(entry.get("sourceId"), str)
            or entry["sourceId"] not in sources
            or not isinstance(entry.get("upstream"), dict)
            or set(entry["upstream"]) != {"gitOid", "lfsSha256"}
            or not isinstance(entry["upstream"].get("gitOid"), str)
            or not GIT_OID.fullmatch(entry["upstream"]["gitOid"])
            or not (
                entry["upstream"].get("lfsSha256") is None
                or (
                    isinstance(entry["upstream"].get("lfsSha256"), str)
                    and SHA256.fullmatch(entry["upstream"]["lfsSha256"])
                )
            )
            or entry["path"] in seen
            or entry["path"] < previous
        ):
            raise AdapterError("MODEL_ARTIFACT_LOCK_INVALID", 503)
        state = sources[entry["sourceId"]]
        source = state["source"]
        source_root = source["root"]
        if source_root:
            prefix = source_root + "/"
            source_relative = entry["path"][len(prefix):] if entry["path"].startswith(prefix) else None
        else:
            source_relative = entry["path"]
        if not _valid_lock_path(source_relative):
            raise AdapterError("MODEL_ARTIFACT_LOCK_INVALID", 503)
        if source_relative.lower().endswith(UNSAFE_MODEL_SUFFIXES):
            if source_relative not in state["reviewed"]:
                raise AdapterError("MODEL_ARTIFACT_UNSAFE_FORMAT_NOT_REVIEWED", 503)
            state["unsafe_used"].add(source_relative)
        if source_relative.endswith(".safetensors"):
            state["safetensors"] += 1
        state["selected_files"] += 1
        state["selected_bytes"] += entry["bytes"]
        target = _safe_artifact_file(root, entry["path"])
        if target.stat().st_size != entry["bytes"] or not hmac.compare_digest(_file_digest(target), entry["sha256"]):
            raise AdapterError("MODEL_ARTIFACT_DIGEST_MISMATCH", 503)
        seen.add(entry["path"])
        previous = entry["path"]
    for state in sources.values():
        source = state["source"]
        if (
            source["selectedFileCount"] != state["selected_files"]
            or source["selectedBytes"] != state["selected_bytes"]
            or state["reviewed"] != state["unsafe_used"]
            or (source["requiresSafetensors"] and state["safetensors"] < 1)
        ):
            raise AdapterError("MODEL_ARTIFACT_LOCK_INVALID", 503)
    root_digest = hashlib.sha256(canonical_json(lock).encode("utf-8")).hexdigest()
    expected = artifact.get("sha256")
    if not isinstance(expected, str) or not SHA256.fullmatch(expected) or not hmac.compare_digest(root_digest, expected):
        raise AdapterError("MODEL_ARTIFACT_ROOT_DIGEST_MISMATCH", 503)
    return root_digest


def _assert_offline_policy(environment: Mapping[str, str]) -> None:
    if environment.get("AZYLGO_ADAPTER_MODE") != "inference-only" or environment.get("AZYLGO_TRAINING_ALLOWED") != "false":
        raise AdapterError("ADAPTER_TRAINING_POLICY_INVALID", 503)
    for name in (
        "HF_HUB_OFFLINE", "TRANSFORMERS_OFFLINE", "HF_DATASETS_OFFLINE",
        "HF_HUB_DISABLE_TELEMETRY", "PADDLE_PDX_DISABLE_MODEL_SOURCE_CHECK", "DO_NOT_TRACK",
    ):
        if environment.get(name) != "1":
            raise AdapterError("OFFLINE_POLICY_INVALID:" + name, 503)
    if environment.get("AZYLGO_EXECUTION_DEVICE") != "cpu" or environment.get("CUDA_VISIBLE_DEVICES", "") != "":
        raise AdapterError("EXECUTION_DEVICE_INVALID", 503)
    for name, value in environment.items():
        upper = name.upper()
        if value and upper != "NO_PROXY" and (upper == "ALL_PROXY" or upper.endswith("_PROXY")):
            raise AdapterError("OUTBOUND_PROXY_NOT_ALLOWED", 503)


def load_adapter_identity(environment: Mapping[str, str] | None = None) -> AdapterIdentity:
    values = os.environ if environment is None else environment
    _assert_offline_policy(values)
    role = _required(values, "AZYLGO_MODEL_ROLE")
    role_config = ROLE_CONFIGURATION.get(role)
    if role_config is None:
        raise AdapterError("MODEL_ROLE_NOT_ALLOWED", 503)
    configured_model_id = _required(values, "AZYLGO_MODEL_ID")
    if configured_model_id != role_config["model_id"]:
        raise AdapterError("MODEL_ID_NOT_ALLOWED", 503)
    manifest = _load_json(Path(_required(values, "AZYLGO_MANIFEST_PATH")), "MANIFEST_INVALID")
    if not isinstance(manifest, dict):
        raise AdapterError("MANIFEST_INVALID", 503)
    activation = manifest.get("activation")
    training = manifest.get("trainingPolicy")
    runtime_stage = values.get("AZYLGO_RUNTIME_STAGE", "production")
    runtime_entrypoint = values.get("AZYLGO_RUNTIME_ENTRYPOINT")
    operation = str(role_config["operation"])
    if (
        manifest.get("schemaVersion") != "azylgo.private-ai.manifest.v1"
        or not isinstance(training, dict)
        or training.get("currentMode") != "inference-only"
        or training.get("runtimeTrainingAllowed") is not False
        or training.get("dossierContentMayBecomeTrainingData") is not False
    ):
        raise AdapterError("MANIFEST_NOT_ACTIVE", 503)
    if runtime_stage == "production":
        if (
            runtime_entrypoint not in {None, "application-serving"}
            or manifest.get("status") != "production-active"
            or not isinstance(activation, dict)
            or activation.get("allowed") is not True
            or activation.get("blockers") != []
        ):
            raise AdapterError("MANIFEST_NOT_ACTIVE", 503)
    elif runtime_stage == ISOLATED_EVIDENCE_MODE:
        if runtime_entrypoint != "isolated-evidence-probe":
            raise AdapterError("ISOLATED_EVIDENCE_ENTRYPOINT_REQUIRED", 503)
        operation = _isolated_evidence_operation(manifest, values)
    else:
        raise AdapterError("RUNTIME_STAGE_INVALID", 503)
    models = manifest.get("models")
    matches = [model for model in models if isinstance(model, dict) and model.get("role") == role] if isinstance(models, list) else []
    if len(matches) != 1:
        raise AdapterError("MODEL_ROLE_IDENTITY_INVALID", 503)
    model = matches[0]
    artifact = model.get("artifact")
    runtime = model.get("runtime")
    if (
        model.get("modelId") != configured_model_id
        or not isinstance(artifact, dict)
        or not isinstance(artifact.get("revision"), str)
        or not REVISION.fullmatch(artifact["revision"])
        or not isinstance(artifact.get("sha256"), str)
        or not SHA256.fullmatch(artifact["sha256"])
        or not isinstance(runtime, dict)
        or runtime.get("engine") != role_config["engine"]
        or not isinstance(runtime.get("version"), str)
        or not runtime["version"]
        or runtime.get("executionDevice") != "cpu"
        or runtime.get("gpuResidentMiB") != 0
    ):
        raise AdapterError("MODEL_ROLE_IDENTITY_INVALID", 503)
    model_path = Path(_required(values, "AZYLGO_MODEL_PATH"))
    artifact_digest = verify_artifact_lock(model_path, model)
    token = _regular_private_file(Path(_required(values, "AZYLGO_INTERNAL_TOKEN_PATH")), "INTERNAL_TOKEN_INVALID")
    if not TOKEN.fullmatch(token):
        raise AdapterError("INTERNAL_TOKEN_INVALID", 503)
    return AdapterIdentity(
        role=role,
        operation=operation,
        model_id=configured_model_id,
        revision=artifact["revision"],
        artifact_digest=artifact_digest,
        runtime_engine=runtime["engine"],
        runtime_version=runtime["version"],
        model_path=model_path.resolve(strict=True),
        internal_token=token,
    )
