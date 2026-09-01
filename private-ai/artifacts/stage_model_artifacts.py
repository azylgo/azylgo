#!/usr/bin/env python3
"""Acquire exact public model revisions, lock their bytes, and optionally stage them to GCS.

The production runtime is deliberately offline.  This tool is the only networked
part of the model path: it resolves an allowlisted source specification, performs
one download attempt per selected file, verifies upstream identities, and writes
an immutable v2 artifact lock before any upload starts.
"""

from __future__ import annotations

import argparse
import hashlib
import http.client
import json
import os
import re
import shutil
import stat
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path, PurePosixPath
from typing import BinaryIO, Mapping


SPEC_SCHEMA = "azylgo.private-ai.artifact-source-spec.v1"
LOCK_SCHEMA = "azylgo.private-ai.artifact-lock.v2"
EVIDENCE_SCHEMA = "azylgo.private-ai.artifact-staging-evidence.v1"
REVISION = re.compile(r"^[a-f0-9]{40}$")
SHA256 = re.compile(r"^[a-f0-9]{64}$")
GIT_OID = re.compile(r"^[a-f0-9]{40}$")
SAFE_ID = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{2,159}$")
SOURCE_ID = re.compile(r"^[a-z][a-z0-9_-]{1,63}$")
MODEL_ID = re.compile(r"^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$")
UNSAFE_SUFFIXES = frozenset({".bin", ".pt", ".pth", ".ckpt", ".pickle", ".pkl"})
HUB_BASE = "https://huggingface.co"
METADATA_TOKEN_URL = (
    "http://metadata.google.internal/computeMetadata/v1/instance/"
    "service-accounts/default/token"
)
CHUNK_BYTES = 8 * 1024 * 1024


class ArtifactError(RuntimeError):
    """A stable, content-free staging failure."""


@dataclass(frozen=True)
class Deadline:
    end: float

    @classmethod
    def after(cls, seconds: int) -> "Deadline":
        return cls(time.monotonic() + seconds)

    def timeout(self, maximum: float = 120.0) -> float:
        remaining = self.end - time.monotonic()
        if remaining <= 0:
            raise ArtifactError("STAGING_DEADLINE_EXCEEDED")
        return max(1.0, min(maximum, remaining))


def canonical_json(value: object) -> str:
    return json.dumps(
        value,
        ensure_ascii=False,
        allow_nan=False,
        sort_keys=True,
        separators=(",", ":"),
    )


def sha256_json(value: object) -> str:
    return hashlib.sha256(canonical_json(value).encode("utf-8")).hexdigest()


def exact_keys(value: object, expected: set[str], code: str) -> Mapping[str, object]:
    if not isinstance(value, dict) or set(value) != expected:
        raise ArtifactError(code)
    return value


def safe_relative(value: object, code: str) -> str:
    if not isinstance(value, str) or not value or len(value) > 500 or "\\" in value:
        raise ArtifactError(code)
    path = PurePosixPath(value)
    if path.is_absolute() or any(part in {"", ".", ".."} for part in path.parts):
        raise ArtifactError(code)
    return value


def safe_optional_prefix(value: object) -> str:
    if value == "":
        return ""
    return safe_relative(value, "SOURCE_PATH_PREFIX_INVALID")


def load_source_spec(path: Path) -> dict[str, object]:
    try:
        if path.is_symlink() or not path.is_file():
            raise ValueError("not a regular file")
        parsed = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, UnicodeError, ValueError, json.JSONDecodeError) as error:
        raise ArtifactError("SOURCE_SPEC_INVALID") from error
    spec = exact_keys(
        parsed,
        {"schemaVersion", "sourceHost", "maximumSelectedBytes", "artifacts"},
        "SOURCE_SPEC_SCHEMA_INVALID",
    )
    if spec["schemaVersion"] != SPEC_SCHEMA or spec["sourceHost"] != "huggingface.co":
        raise ArtifactError("SOURCE_SPEC_SCHEMA_INVALID")
    maximum = spec["maximumSelectedBytes"]
    if not isinstance(maximum, int) or isinstance(maximum, bool) or maximum < 1:
        raise ArtifactError("SOURCE_SPEC_LIMIT_INVALID")
    artifacts = spec["artifacts"]
    if not isinstance(artifacts, list) or not artifacts:
        raise ArtifactError("SOURCE_SPEC_ARTIFACTS_INVALID")
    seen_artifacts: set[str] = set()
    seen_directories: set[str] = set()
    for artifact_value in artifacts:
        artifact = exact_keys(
            artifact_value,
            {"artifactId", "directory", "primarySourceId", "components"},
            "SOURCE_SPEC_ARTIFACT_INVALID",
        )
        artifact_id = artifact["artifactId"]
        directory = artifact["directory"]
        primary_source_id = artifact["primarySourceId"]
        if not isinstance(artifact_id, str) or not SAFE_ID.fullmatch(artifact_id) or artifact_id in seen_artifacts:
            raise ArtifactError("SOURCE_SPEC_ARTIFACT_ID_INVALID")
        if not isinstance(directory, str) or not SAFE_ID.fullmatch(directory) or directory in seen_directories:
            raise ArtifactError("SOURCE_SPEC_DIRECTORY_INVALID")
        if not isinstance(primary_source_id, str) or not SOURCE_ID.fullmatch(primary_source_id):
            raise ArtifactError("SOURCE_SPEC_PRIMARY_INVALID")
        seen_artifacts.add(artifact_id)
        seen_directories.add(directory)
        components = artifact["components"]
        if not isinstance(components, list) or not components:
            raise ArtifactError("SOURCE_SPEC_COMPONENTS_INVALID")
        source_ids: set[str] = set()
        prefixes: set[str] = set()
        for component_value in components:
            component = exact_keys(
                component_value,
                {
                    "sourceId", "modelId", "revision", "license", "pathPrefix",
                    "expectedRepositoryFileCount", "expectedRepositoryBytes",
                    "requiresSafetensors", "allowedUnsafeFiles", "files",
                },
                "SOURCE_SPEC_COMPONENT_INVALID",
            )
            source_id = component["sourceId"]
            model_id = component["modelId"]
            revision = component["revision"]
            license_name = component["license"]
            prefix = safe_optional_prefix(component["pathPrefix"])
            if not isinstance(source_id, str) or not SOURCE_ID.fullmatch(source_id) or source_id in source_ids:
                raise ArtifactError("SOURCE_SPEC_SOURCE_ID_INVALID")
            if not isinstance(model_id, str) or not MODEL_ID.fullmatch(model_id):
                raise ArtifactError("SOURCE_SPEC_MODEL_ID_INVALID")
            if not isinstance(revision, str) or not REVISION.fullmatch(revision):
                raise ArtifactError("SOURCE_SPEC_REVISION_INVALID")
            if license_name not in {"apache-2.0", "mit"}:
                raise ArtifactError("SOURCE_SPEC_LICENSE_INVALID")
            if prefix in prefixes or (len(components) > 1 and not prefix):
                raise ArtifactError("SOURCE_SPEC_PATH_PREFIX_INVALID")
            file_count = component["expectedRepositoryFileCount"]
            repository_bytes = component["expectedRepositoryBytes"]
            if not isinstance(file_count, int) or isinstance(file_count, bool) or file_count < 1:
                raise ArtifactError("SOURCE_SPEC_REPOSITORY_COUNT_INVALID")
            if not isinstance(repository_bytes, int) or isinstance(repository_bytes, bool) or repository_bytes < 1:
                raise ArtifactError("SOURCE_SPEC_REPOSITORY_SIZE_INVALID")
            if not isinstance(component["requiresSafetensors"], bool):
                raise ArtifactError("SOURCE_SPEC_SAFETENSORS_POLICY_INVALID")
            files = component["files"]
            if not isinstance(files, list) or not files:
                raise ArtifactError("SOURCE_SPEC_FILES_INVALID")
            selected = [safe_relative(item, "SOURCE_SPEC_FILE_PATH_INVALID") for item in files]
            if selected != sorted(selected) or len(selected) != len(set(selected)):
                raise ArtifactError("SOURCE_SPEC_FILES_NOT_CANONICAL")
            unsafe_values = component["allowedUnsafeFiles"]
            if not isinstance(unsafe_values, list):
                raise ArtifactError("SOURCE_SPEC_UNSAFE_ALLOWLIST_INVALID")
            unsafe_paths: list[str] = []
            for unsafe_value in unsafe_values:
                unsafe = exact_keys(unsafe_value, {"path", "reason"}, "SOURCE_SPEC_UNSAFE_ALLOWLIST_INVALID")
                unsafe_path = safe_relative(unsafe["path"], "SOURCE_SPEC_UNSAFE_ALLOWLIST_INVALID")
                reason = unsafe["reason"]
                if unsafe_path not in selected or PurePosixPath(unsafe_path).suffix.lower() not in UNSAFE_SUFFIXES:
                    raise ArtifactError("SOURCE_SPEC_UNSAFE_ALLOWLIST_INVALID")
                if not isinstance(reason, str) or not re.fullmatch(r"[a-z0-9-]{20,160}", reason):
                    raise ArtifactError("SOURCE_SPEC_UNSAFE_REASON_INVALID")
                unsafe_paths.append(unsafe_path)
            if unsafe_paths != sorted(unsafe_paths) or len(unsafe_paths) != len(set(unsafe_paths)):
                raise ArtifactError("SOURCE_SPEC_UNSAFE_ALLOWLIST_INVALID")
            source_ids.add(source_id)
            prefixes.add(prefix)
        if primary_source_id not in source_ids:
            raise ArtifactError("SOURCE_SPEC_PRIMARY_INVALID")
    return dict(spec)


class HuggingFaceClient:
    def __init__(self, deadline: Deadline, *, base_url: str = HUB_BASE) -> None:
        self.deadline = deadline
        self.base_url = base_url.rstrip("/")

    def _json(self, path: str) -> tuple[object, Mapping[str, str]]:
        request = urllib.request.Request(
            self.base_url + path,
            headers={"accept": "application/json", "user-agent": "azylgo-artifact-lock/1"},
        )
        try:
            with urllib.request.urlopen(request, timeout=self.deadline.timeout()) as response:
                if response.status != 200:
                    raise ArtifactError("UPSTREAM_HTTP_STATUS_INVALID")
                body = response.read(8 * 1024 * 1024 + 1)
                if len(body) > 8 * 1024 * 1024:
                    raise ArtifactError("UPSTREAM_METADATA_TOO_LARGE")
                return json.loads(body), dict(response.headers.items())
        except ArtifactError:
            raise
        except (OSError, UnicodeError, ValueError, json.JSONDecodeError, urllib.error.URLError) as error:
            raise ArtifactError("UPSTREAM_METADATA_UNAVAILABLE") from error

    def model_metadata(self, model_id: str, revision: str) -> Mapping[str, object]:
        encoded = urllib.parse.quote(model_id, safe="/")
        parsed, _headers = self._json(f"/api/models/{encoded}/revision/{revision}")
        if not isinstance(parsed, dict):
            raise ArtifactError("UPSTREAM_MODEL_METADATA_INVALID")
        return parsed

    def tree(self, model_id: str, revision: str) -> list[Mapping[str, object]]:
        encoded = urllib.parse.quote(model_id, safe="/")
        parsed, headers = self._json(
            f"/api/models/{encoded}/tree/{revision}?recursive=true&expand=true"
        )
        if "rel=\"next\"" in headers.get("Link", ""):
            raise ArtifactError("UPSTREAM_TREE_PAGINATION_NOT_ALLOWED")
        if not isinstance(parsed, list):
            raise ArtifactError("UPSTREAM_TREE_INVALID")
        return parsed

    def open_file(self, model_id: str, revision: str, path: str) -> BinaryIO:
        encoded_id = urllib.parse.quote(model_id, safe="/")
        encoded_path = urllib.parse.quote(path, safe="/")
        request = urllib.request.Request(
            f"{self.base_url}/{encoded_id}/resolve/{revision}/{encoded_path}?download=true",
            headers={"user-agent": "azylgo-artifact-lock/1"},
        )
        try:
            return urllib.request.urlopen(request, timeout=self.deadline.timeout())
        except (OSError, urllib.error.URLError) as error:
            raise ArtifactError("UPSTREAM_FILE_DOWNLOAD_FAILED") from error


def _tree_file(item: object) -> dict[str, object] | None:
    if not isinstance(item, dict) or item.get("type") not in {"file", "directory"}:
        raise ArtifactError("UPSTREAM_TREE_ENTRY_INVALID")
    path = safe_relative(item.get("path"), "UPSTREAM_TREE_PATH_INVALID")
    size = item.get("size")
    oid = item.get("oid")
    if item["type"] == "directory":
        if size != 0 or not isinstance(oid, str) or not GIT_OID.fullmatch(oid):
            raise ArtifactError("UPSTREAM_TREE_ENTRY_INVALID")
        return None
    if not isinstance(size, int) or isinstance(size, bool) or size < 0:
        raise ArtifactError("UPSTREAM_TREE_ENTRY_INVALID")
    if not isinstance(oid, str) or not GIT_OID.fullmatch(oid):
        raise ArtifactError("UPSTREAM_TREE_ENTRY_INVALID")
    lfs = item.get("lfs")
    lfs_sha256: str | None = None
    if lfs is not None:
        if not isinstance(lfs, dict) or lfs.get("size") != size:
            raise ArtifactError("UPSTREAM_LFS_METADATA_INVALID")
        lfs_sha256 = lfs.get("oid")
        if not isinstance(lfs_sha256, str) or not SHA256.fullmatch(lfs_sha256):
            raise ArtifactError("UPSTREAM_LFS_METADATA_INVALID")
    security = item.get("securityFileStatus")
    security_status = security.get("status") if isinstance(security, dict) else None
    return {
        "path": path,
        "bytes": size,
        "gitOid": oid,
        "lfsSha256": lfs_sha256,
        "securityStatus": security_status,
    }


def build_plan(spec: Mapping[str, object], client: HuggingFaceClient) -> dict[str, object]:
    spec_digest = sha256_json(spec)
    artifact_plans: list[dict[str, object]] = []
    total_selected_bytes = 0
    for artifact_value in spec["artifacts"]:  # type: ignore[index]
        artifact = artifact_value  # validated by load_source_spec
        component_plans: list[dict[str, object]] = []
        artifact_files: list[dict[str, object]] = []
        for component in artifact["components"]:
            model_id = component["modelId"]
            revision = component["revision"]
            metadata = client.model_metadata(model_id, revision)
            card_data = metadata.get("cardData")
            actual_license = card_data.get("license") if isinstance(card_data, dict) else None
            if metadata.get("id") != model_id or metadata.get("sha") != revision:
                raise ArtifactError("UPSTREAM_REVISION_IDENTITY_MISMATCH")
            if metadata.get("private") is not False or metadata.get("gated") not in {False, None}:
                raise ArtifactError("UPSTREAM_MODEL_NOT_PUBLIC")
            if metadata.get("disabled") not in {False, None}:
                raise ArtifactError("UPSTREAM_MODEL_DISABLED")
            if actual_license != component["license"]:
                raise ArtifactError("UPSTREAM_LICENSE_MISMATCH")
            tree_by_path: dict[str, dict[str, object]] = {}
            repository_bytes = 0
            for tree_item in client.tree(model_id, revision):
                file = _tree_file(tree_item)
                if file is None:
                    continue
                if file["path"] in tree_by_path:
                    raise ArtifactError("UPSTREAM_TREE_DUPLICATE_PATH")
                tree_by_path[file["path"]] = file
                repository_bytes += int(file["bytes"])
            if len(tree_by_path) != component["expectedRepositoryFileCount"]:
                raise ArtifactError("UPSTREAM_REPOSITORY_FILE_COUNT_MISMATCH")
            if repository_bytes != component["expectedRepositoryBytes"]:
                raise ArtifactError("UPSTREAM_REPOSITORY_SIZE_MISMATCH")
            unsafe_allowlist = {item["path"]: item["reason"] for item in component["allowedUnsafeFiles"]}
            selected_files: list[dict[str, object]] = []
            for repository_path in component["files"]:
                file = tree_by_path.get(repository_path)
                if file is None:
                    raise ArtifactError("UPSTREAM_SELECTED_FILE_MISSING")
                suffix = PurePosixPath(repository_path).suffix.lower()
                if suffix in UNSAFE_SUFFIXES:
                    if repository_path not in unsafe_allowlist:
                        raise ArtifactError("UNSAFE_MODEL_FILE_NOT_ALLOWED")
                    if file["securityStatus"] != "safe":
                        raise ArtifactError("REVIEWED_UNSAFE_MODEL_FILE_NOT_SAFE")
                prefix = component["pathPrefix"]
                target_path = f"{prefix}/{repository_path}" if prefix else repository_path
                selected = {
                    "sourceId": component["sourceId"],
                    "modelId": model_id,
                    "revision": revision,
                    "repositoryPath": repository_path,
                    "targetPath": target_path,
                    "bytes": file["bytes"],
                    "gitOid": file["gitOid"],
                    "lfsSha256": file["lfsSha256"],
                }
                selected_files.append(selected)
                artifact_files.append(selected)
            if component["requiresSafetensors"] and not any(
                item["repositoryPath"].endswith(".safetensors") for item in selected_files
            ):
                raise ArtifactError("REQUIRED_SAFETENSORS_MISSING")
            selected_bytes = sum(int(item["bytes"]) for item in selected_files)
            total_selected_bytes += selected_bytes
            component_plans.append({
                "sourceId": component["sourceId"],
                "modelId": model_id,
                "revision": revision,
                "license": component["license"],
                "root": component["pathPrefix"],
                "repositoryUrl": f"https://huggingface.co/{model_id}/tree/{revision}",
                "repositoryFileCount": len(tree_by_path),
                "repositoryBytes": repository_bytes,
                "requiresSafetensors": component["requiresSafetensors"],
                "selectedFileCount": len(selected_files),
                "selectedBytes": selected_bytes,
                "reviewedUnsafeFiles": list(component["allowedUnsafeFiles"]),
            })
        target_paths = [item["targetPath"] for item in artifact_files]
        if len(target_paths) != len(set(target_paths)):
            raise ArtifactError("ARTIFACT_TARGET_PATH_COLLISION")
        primary = next(
            item for item in component_plans if item["sourceId"] == artifact["primarySourceId"]
        )
        artifact_plans.append({
            "artifactId": artifact["artifactId"],
            "directory": artifact["directory"],
            "primary": {
                "sourceId": primary["sourceId"],
                "modelId": primary["modelId"],
                "revision": primary["revision"],
            },
            "sources": sorted(component_plans, key=lambda item: str(item["sourceId"])),
            "files": sorted(artifact_files, key=lambda item: str(item["targetPath"])),
        })
    maximum = int(spec["maximumSelectedBytes"])
    if total_selected_bytes > maximum:
        raise ArtifactError("SELECTED_BYTES_LIMIT_EXCEEDED")
    return {
        "schemaVersion": "azylgo.private-ai.artifact-download-plan.v1",
        "sourceSpecSha256": spec_digest,
        "artifactCount": len(artifact_plans),
        "totalSelectedBytes": total_selected_bytes,
        "artifacts": artifact_plans,
    }


def _target_path(root: Path, relative_path: str) -> Path:
    safe_relative(relative_path, "ARTIFACT_PATH_INVALID")
    target = root.joinpath(*PurePosixPath(relative_path).parts)
    resolved_root = root.resolve()
    resolved_target = target.resolve(strict=False)
    if resolved_root not in resolved_target.parents:
        raise ArtifactError("ARTIFACT_PATH_ESCAPE")
    return target


def _download_file(
    client: HuggingFaceClient,
    entry: Mapping[str, object],
    artifact_root: Path,
) -> dict[str, object]:
    target = _target_path(artifact_root, str(entry["targetPath"]))
    target.parent.mkdir(parents=True, exist_ok=True)
    cursor = artifact_root
    for part in PurePosixPath(str(entry["targetPath"])).parts[:-1]:
        cursor = cursor / part
        details = cursor.lstat()
        if not stat.S_ISDIR(details.st_mode) or cursor.is_symlink():
            raise ArtifactError("ARTIFACT_PARENT_INVALID")
    sha256 = hashlib.sha256()
    git_sha1 = hashlib.sha1()  # nosec B324 - Git blob identity, never a security digest
    git_sha1.update(f"blob {entry['bytes']}\0".encode("ascii"))
    received = 0
    response = client.open_file(
        str(entry["modelId"]), str(entry["revision"]), str(entry["repositoryPath"])
    )
    try:
        with target.open("xb") as output:
            while True:
                client.deadline.timeout()
                chunk = response.read(CHUNK_BYTES)
                if not chunk:
                    break
                received += len(chunk)
                if received > int(entry["bytes"]):
                    raise ArtifactError("UPSTREAM_FILE_SIZE_MISMATCH")
                sha256.update(chunk)
                git_sha1.update(chunk)
                output.write(chunk)
            output.flush()
            os.fsync(output.fileno())
    except Exception:
        target.unlink(missing_ok=True)
        raise
    finally:
        response.close()
    if received != entry["bytes"]:
        target.unlink(missing_ok=True)
        raise ArtifactError("UPSTREAM_FILE_SIZE_MISMATCH")
    digest = sha256.hexdigest()
    lfs_sha256 = entry["lfsSha256"]
    if lfs_sha256 is not None:
        if digest != lfs_sha256:
            target.unlink(missing_ok=True)
            raise ArtifactError("UPSTREAM_LFS_DIGEST_MISMATCH")
    elif git_sha1.hexdigest() != entry["gitOid"]:
        target.unlink(missing_ok=True)
        raise ArtifactError("UPSTREAM_GIT_BLOB_DIGEST_MISMATCH")
    target.chmod(0o444)
    return {
        "path": entry["targetPath"],
        "bytes": received,
        "sha256": digest,
        "sourceId": entry["sourceId"],
        "upstream": {
            "gitOid": entry["gitOid"],
            "lfsSha256": lfs_sha256,
        },
    }


def stage_plan(
    plan: Mapping[str, object],
    output_directory: Path,
    client: HuggingFaceClient,
) -> dict[str, object]:
    if output_directory.exists() or output_directory.is_symlink():
        raise ArtifactError("STAGING_DIRECTORY_ALREADY_EXISTS")
    output_directory.mkdir(parents=True, mode=0o700)
    staged: list[dict[str, object]] = []
    try:
        for artifact_index, artifact in enumerate(plan["artifacts"], 1):  # type: ignore[index]
            artifact_root = output_directory / artifact["directory"]
            artifact_root.mkdir(mode=0o700)
            locked_files: list[dict[str, object]] = []
            for file_index, entry in enumerate(artifact["files"], 1):
                sys.stderr.write(canonical_json({
                    "event": "artifact.file",
                    "artifact": artifact["artifactId"],
                    "artifactIndex": artifact_index,
                    "fileIndex": file_index,
                    "fileCount": len(artifact["files"]),
                    "bytes": entry["bytes"],
                }) + "\n")
                sys.stderr.flush()
                locked_files.append(_download_file(client, entry, artifact_root))
            lock = {
                "schemaVersion": LOCK_SCHEMA,
                "artifactId": artifact["artifactId"],
                "primary": artifact["primary"],
                "sourceSpecSha256": plan["sourceSpecSha256"],
                "sources": artifact["sources"],
                "files": sorted(locked_files, key=lambda item: str(item["path"])),
            }
            root_digest = sha256_json(lock)
            lock_path = artifact_root / "artifact-lock.json"
            with lock_path.open("x", encoding="utf-8", newline="\n") as output:
                output.write(json.dumps(lock, ensure_ascii=False, indent=2) + "\n")
                output.flush()
                os.fsync(output.fileno())
            lock_path.chmod(0o444)
            staged.append({
                "artifactId": artifact["artifactId"],
                "directory": artifact["directory"],
                "modelId": artifact["primary"]["modelId"],
                "revision": artifact["primary"]["revision"],
                "rootDigest": root_digest,
                "fileCount": len(locked_files),
                "bytes": sum(int(item["bytes"]) for item in locked_files),
                "lockPath": str(lock_path),
            })
        return {
            "schemaVersion": "azylgo.private-ai.artifact-stage.v1",
            "sourceSpecSha256": plan["sourceSpecSha256"],
            "artifactCount": len(staged),
            "totalBytes": sum(int(item["bytes"]) for item in staged),
            "artifacts": staged,
        }
    except Exception:
        shutil.rmtree(output_directory, ignore_errors=True)
        raise


class GcsClient:
    def __init__(self, bucket: str, deadline: Deadline) -> None:
        if not re.fullmatch(r"[a-z0-9][a-z0-9._-]{1,220}[a-z0-9]", bucket):
            raise ArtifactError("GCS_BUCKET_INVALID")
        self.bucket = bucket
        self.deadline = deadline

    def _token(self) -> str:
        request = urllib.request.Request(METADATA_TOKEN_URL, headers={"Metadata-Flavor": "Google"})
        try:
            with urllib.request.urlopen(request, timeout=self.deadline.timeout(10)) as response:
                parsed = json.loads(response.read(16_384))
        except (OSError, ValueError, json.JSONDecodeError, urllib.error.URLError) as error:
            raise ArtifactError("GCP_METADATA_TOKEN_UNAVAILABLE") from error
        token = parsed.get("access_token") if isinstance(parsed, dict) else None
        if not isinstance(token, str) or len(token) < 40 or "\n" in token:
            raise ArtifactError("GCP_METADATA_TOKEN_INVALID")
        return token

    def _initialize(self, object_name: str, size: int, metadata: Mapping[str, str]) -> str:
        body = canonical_json({"name": object_name, "metadata": dict(metadata)}).encode("utf-8")
        query = urllib.parse.urlencode({
            "uploadType": "resumable",
            "ifGenerationMatch": "0",
            "name": object_name,
        })
        url = (
            "https://storage.googleapis.com/upload/storage/v1/b/"
            + urllib.parse.quote(self.bucket, safe="") + "/o?" + query
        )
        request = urllib.request.Request(url, data=body, method="POST", headers={
            "authorization": "Bearer " + self._token(),
            "content-type": "application/json; charset=utf-8",
            "x-upload-content-type": "application/octet-stream",
            "x-upload-content-length": str(size),
        })
        try:
            with urllib.request.urlopen(request, timeout=self.deadline.timeout()) as response:
                location = response.headers.get("Location")
        except (OSError, urllib.error.URLError) as error:
            status = getattr(error, "code", None)
            if status == 412:
                raise ArtifactError("GCS_OBJECT_ALREADY_EXISTS") from error
            raise ArtifactError("GCS_UPLOAD_INITIALIZATION_FAILED") from error
        if not isinstance(location, str) or not location.startswith("https://storage.googleapis.com/"):
            raise ArtifactError("GCS_RESUMABLE_LOCATION_INVALID")
        return location

    def upload_file(
        self,
        path: Path,
        object_name: str,
        metadata: Mapping[str, str],
    ) -> dict[str, object]:
        safe_relative(object_name, "GCS_OBJECT_NAME_INVALID")
        if path.is_symlink() or not path.is_file():
            raise ArtifactError("GCS_UPLOAD_SOURCE_INVALID")
        size = path.stat().st_size
        location = self._initialize(object_name, size, metadata)
        parsed = urllib.parse.urlsplit(location)
        if parsed.scheme != "https" or parsed.hostname != "storage.googleapis.com":
            raise ArtifactError("GCS_RESUMABLE_LOCATION_INVALID")
        connection = http.client.HTTPSConnection(parsed.hostname, parsed.port, timeout=self.deadline.timeout(600))
        try:
            connection.putrequest("PUT", urllib.parse.urlunsplit(("", "", parsed.path, parsed.query, "")))
            connection.putheader("authorization", "Bearer " + self._token())
            connection.putheader("content-type", "application/octet-stream")
            connection.putheader("content-length", str(size))
            connection.endheaders()
            with path.open("rb") as source:
                while True:
                    self.deadline.timeout()
                    chunk = source.read(CHUNK_BYTES)
                    if not chunk:
                        break
                    connection.send(chunk)
            response = connection.getresponse()
            body = response.read(1_048_577)
            status = response.status
        except (OSError, http.client.HTTPException) as error:
            raise ArtifactError("GCS_UPLOAD_FAILED") from error
        finally:
            connection.close()
        if status not in {200, 201} or len(body) > 1_048_576:
            raise ArtifactError("GCS_UPLOAD_FAILED")
        try:
            uploaded = json.loads(body)
        except (UnicodeError, json.JSONDecodeError) as error:
            raise ArtifactError("GCS_UPLOAD_RESPONSE_INVALID") from error
        generation = uploaded.get("generation") if isinstance(uploaded, dict) else None
        if not isinstance(generation, str) or not generation.isdecimal() or uploaded.get("size") != str(size):
            raise ArtifactError("GCS_UPLOAD_RESPONSE_INVALID")
        returned_metadata = uploaded.get("metadata")
        if not isinstance(returned_metadata, dict) or any(returned_metadata.get(k) != v for k, v in metadata.items()):
            raise ArtifactError("GCS_UPLOAD_METADATA_MISMATCH")
        return {
            "name": object_name,
            "generation": generation,
            "metageneration": uploaded.get("metageneration"),
            "bytes": size,
            "md5Hash": uploaded.get("md5Hash"),
            "crc32c": uploaded.get("crc32c"),
        }


def upload_stage(
    stage: Mapping[str, object],
    stage_directory: Path,
    client: GcsClient,
    prefix: str,
) -> list[dict[str, object]]:
    safe_relative(prefix, "GCS_PREFIX_INVALID")
    uploaded: list[dict[str, object]] = []
    for artifact in stage["artifacts"]:  # type: ignore[index]
        root = stage_directory / artifact["directory"]
        lock = json.loads((root / "artifact-lock.json").read_text(encoding="utf-8"))
        file_entries = [*lock["files"], {
            "path": "artifact-lock.json",
            "sha256": hashlib.sha256((root / "artifact-lock.json").read_bytes()).hexdigest(),
            "bytes": (root / "artifact-lock.json").stat().st_size,
        }]
        for entry in file_entries:
            relative_path = str(entry["path"])
            source = _target_path(root, relative_path)
            object_name = f"{prefix}/{artifact['artifactId']}/{artifact['rootDigest']}/{relative_path}"
            uploaded.append(client.upload_file(source, object_name, {
                "sha256": str(entry["sha256"]),
                "artifact-root-sha256": str(artifact["rootDigest"]),
                "source-spec-sha256": str(stage["sourceSpecSha256"]),
            }))
    return uploaded


def write_json_exclusive(path: Path, value: object) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("x", encoding="utf-8", newline="\n") as output:
        output.write(json.dumps(value, ensure_ascii=False, indent=2) + "\n")
        output.flush()
        os.fsync(output.fileno())


def parse_args(values: list[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser()
    parser.add_argument("--spec", required=True, type=Path)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--plan-only", action="store_true")
    mode.add_argument("--stage-dir", type=Path)
    parser.add_argument("--deadline-seconds", type=int, default=14_400)
    parser.add_argument("--summary-file", type=Path)
    parser.add_argument("--gcs-bucket")
    parser.add_argument("--gcs-prefix", default="model-artifacts/v1")
    parser.add_argument("--gcs-evidence-object")
    args = parser.parse_args(values)
    if args.deadline_seconds < 300 or args.deadline_seconds > 21_600:
        parser.error("--deadline-seconds must be from 300 through 21600")
    if args.plan_only and any([args.gcs_bucket, args.gcs_evidence_object, args.summary_file]):
        parser.error("plan-only cannot write or upload")
    if bool(args.gcs_bucket) != bool(args.gcs_evidence_object):
        parser.error("--gcs-bucket and --gcs-evidence-object are required together")
    return args


def main(values: list[str] | None = None) -> int:
    args = parse_args(sys.argv[1:] if values is None else values)
    deadline = Deadline.after(args.deadline_seconds)
    spec = load_source_spec(args.spec)
    hub = HuggingFaceClient(deadline)
    plan = build_plan(spec, hub)
    if args.plan_only:
        print(canonical_json(plan))
        return 0
    assert args.stage_dir is not None
    stage = stage_plan(plan, args.stage_dir, hub)
    evidence: dict[str, object] = {
        "schemaVersion": EVIDENCE_SCHEMA,
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "sourceSpecSha256": stage["sourceSpecSha256"],
        "artifactCount": stage["artifactCount"],
        "totalBytes": stage["totalBytes"],
        "artifacts": stage["artifacts"],
        "gcs": None,
    }
    if args.gcs_bucket:
        gcs = GcsClient(args.gcs_bucket, deadline)
        objects = upload_stage(stage, args.stage_dir, gcs, args.gcs_prefix)
        evidence["gcs"] = {
            "bucket": args.gcs_bucket,
            "prefix": args.gcs_prefix,
            "objects": objects,
        }
        temporary_evidence = args.stage_dir / ".staging-evidence.json"
        write_json_exclusive(temporary_evidence, evidence)
        evidence_object = gcs.upload_file(temporary_evidence, args.gcs_evidence_object, {
            "source-spec-sha256": str(stage["sourceSpecSha256"]),
            "evidence-schema": EVIDENCE_SCHEMA,
        })
        evidence["gcs"]["evidenceObject"] = evidence_object
    if args.summary_file:
        write_json_exclusive(args.summary_file, evidence)
    print(canonical_json(evidence))
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except ArtifactError as error:
        sys.stderr.write(canonical_json({"status": "failed", "code": str(error)}) + "\n")
        raise SystemExit(1) from None
