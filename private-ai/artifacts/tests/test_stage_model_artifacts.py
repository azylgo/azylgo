from __future__ import annotations

import hashlib
import importlib.util
import io
import json
import re
import sys
import tempfile
import unittest
from pathlib import Path


MODULE_PATH = Path(__file__).resolve().parents[1] / "stage_model_artifacts.py"
SPEC = importlib.util.spec_from_file_location("stage_model_artifacts", MODULE_PATH)
assert SPEC is not None and SPEC.loader is not None
staging = importlib.util.module_from_spec(SPEC)
sys.modules[SPEC.name] = staging
SPEC.loader.exec_module(staging)


def git_blob_oid(content: bytes) -> str:
    return hashlib.sha1(f"blob {len(content)}\0".encode("ascii") + content).hexdigest()  # nosec B324


class FakeHub:
    def __init__(self, repositories: dict[tuple[str, str], dict[str, object]]) -> None:
        self.repositories = repositories
        self.deadline = staging.Deadline.after(300)

    def model_metadata(self, model_id: str, revision: str) -> dict[str, object]:
        repository = self.repositories[(model_id, revision)]
        return {
            "id": model_id,
            "sha": revision,
            "private": False,
            "gated": False,
            "disabled": False,
            "cardData": {"license": repository["license"]},
        }

    def tree(self, model_id: str, revision: str) -> list[dict[str, object]]:
        repository = self.repositories[(model_id, revision)]
        values: list[dict[str, object]] = []
        for path, content in repository["files"].items():
            sha256 = hashlib.sha256(content).hexdigest()
            is_lfs = path.endswith(".safetensors") or path.endswith(".bin")
            values.append({
                "type": "file",
                "path": path,
                "size": len(content),
                "oid": "a" * 40 if is_lfs else git_blob_oid(content),
                "lfs": {"oid": sha256, "size": len(content)} if is_lfs else None,
                "securityFileStatus": {"status": repository.get("security", {}).get(path, "safe")},
            })
        return values

    def open_file(self, model_id: str, revision: str, path: str) -> io.BytesIO:
        return io.BytesIO(self.repositories[(model_id, revision)]["files"][path])


class RecordingGcs:
    def __init__(self) -> None:
        self.calls: list[tuple[Path, str, dict[str, str]]] = []

    def upload_file(
        self, path: Path, object_name: str, metadata: dict[str, str],
    ) -> dict[str, object]:
        self.calls.append((path, object_name, dict(metadata)))
        return {
            "name": object_name,
            "generation": str(len(self.calls)),
            "metageneration": "1",
            "bytes": path.stat().st_size,
            "md5Hash": "test-md5",
            "crc32c": "test-crc32c",
        }


def source_component(
    *, source_id: str, model_id: str, revision: str, prefix: str,
    files: dict[str, bytes], license_name: str = "apache-2.0",
    safetensors: bool = False, unsafe: list[dict[str, str]] | None = None,
) -> dict[str, object]:
    return {
        "sourceId": source_id,
        "modelId": model_id,
        "revision": revision,
        "license": license_name,
        "pathPrefix": prefix,
        "expectedRepositoryFileCount": len(files),
        "expectedRepositoryBytes": sum(len(value) for value in files.values()),
        "requiresSafetensors": safetensors,
        "allowedUnsafeFiles": unsafe or [],
        "files": sorted(files),
    }


def write_spec(path: Path, artifacts: list[dict[str, object]]) -> dict[str, object]:
    value = {
        "schemaVersion": staging.SPEC_SCHEMA,
        "sourceHost": "huggingface.co",
        "maximumSelectedBytes": 1_000_000,
        "artifacts": artifacts,
    }
    path.write_text(json.dumps(value), encoding="utf-8")
    return value


class ModelArtifactStagingTests(unittest.TestCase):
    def test_combined_artifact_binds_both_exact_sources_in_v2_lock(self) -> None:
        vl_revision = "1" * 40
        layout_revision = "2" * 40
        vl_files = {"config.json": b"{}", "model.safetensors": b"safe-vl"}
        layout_files = {"inference.json": b"{}", "inference.pdiparams": b"layout"}
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            spec_path = root / "spec.json"
            write_spec(spec_path, [{
                "artifactId": "paddle-test-artifact",
                "directory": "paddle-test",
                "primarySourceId": "vl",
                "components": [
                    source_component(
                        source_id="layout", model_id="PaddlePaddle/PP-DocLayoutV3",
                        revision=layout_revision, prefix="layout", files=layout_files,
                    ),
                    source_component(
                        source_id="vl", model_id="PaddlePaddle/PaddleOCR-VL-1.6",
                        revision=vl_revision, prefix="vl", files=vl_files, safetensors=True,
                    ),
                ],
            }])
            repositories = {
                ("PaddlePaddle/PaddleOCR-VL-1.6", vl_revision): {
                    "license": "apache-2.0", "files": vl_files,
                },
                ("PaddlePaddle/PP-DocLayoutV3", layout_revision): {
                    "license": "apache-2.0", "files": layout_files,
                },
            }
            hub = FakeHub(repositories)
            spec = staging.load_source_spec(spec_path)
            plan = staging.build_plan(spec, hub)
            output = root / "output"
            result = staging.stage_plan(plan, output, hub)
            lock = json.loads((output / "paddle-test" / "artifact-lock.json").read_text())
            self.assertEqual(lock["schemaVersion"], staging.LOCK_SCHEMA)
            self.assertEqual(lock["primary"], {
                "sourceId": "vl",
                "modelId": "PaddlePaddle/PaddleOCR-VL-1.6",
                "revision": vl_revision,
            })
            self.assertEqual([source["sourceId"] for source in lock["sources"]], ["layout", "vl"])
            self.assertEqual(
                [entry["path"] for entry in lock["files"]],
                ["layout/inference.json", "layout/inference.pdiparams", "vl/config.json", "vl/model.safetensors"],
            )
            self.assertEqual(result["artifacts"][0]["rootDigest"], staging.sha256_json(lock))

    def test_unreviewed_pickle_is_rejected_and_reviewed_safe_exception_is_bound(self) -> None:
        revision = "3" * 40
        files = {"config.json": b"{}", "pytorch_model.bin": b"pickle-like-test"}
        repository = {("BAAI/bge-m3", revision): {"license": "mit", "files": files}}
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            spec_path = root / "spec.json"
            component = source_component(
                source_id="model", model_id="BAAI/bge-m3", revision=revision,
                prefix="", files=files, license_name="mit",
            )
            write_spec(spec_path, [{
                "artifactId": "bge-test-artifact",
                "directory": "bge-test",
                "primarySourceId": "model",
                "components": [component],
            }])
            spec = staging.load_source_spec(spec_path)
            with self.assertRaisesRegex(staging.ArtifactError, "UNSAFE_MODEL_FILE_NOT_ALLOWED"):
                staging.build_plan(spec, FakeHub(repository))

            component["allowedUnsafeFiles"] = [{
                "path": "pytorch_model.bin",
                "reason": "no-safetensors-at-pinned-revision-runtime-requires-transformers-checkpoint",
            }]
            write_spec(root / "allowed.json", [{
                "artifactId": "bge-test-artifact",
                "directory": "bge-test",
                "primarySourceId": "model",
                "components": [component],
            }])
            allowed = staging.load_source_spec(root / "allowed.json")
            plan = staging.build_plan(allowed, FakeHub(repository))
            reviewed = plan["artifacts"][0]["sources"][0]["reviewedUnsafeFiles"]
            self.assertEqual(reviewed[0]["path"], "pytorch_model.bin")

    def test_safe_weight_policy_rejects_missing_safetensors(self) -> None:
        revision = "4" * 40
        files = {"config.json": b"{}"}
        repository = {("google/madlad400-3b-mt", revision): {
            "license": "apache-2.0", "files": files,
        }}
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            spec_path = root / "spec.json"
            write_spec(spec_path, [{
                "artifactId": "madlad-test-artifact",
                "directory": "madlad-test",
                "primarySourceId": "model",
                "components": [source_component(
                    source_id="model", model_id="google/madlad400-3b-mt",
                    revision=revision, prefix="", files=files, safetensors=True,
                )],
            }])
            spec = staging.load_source_spec(spec_path)
            with self.assertRaisesRegex(staging.ArtifactError, "REQUIRED_SAFETENSORS_MISSING"):
                staging.build_plan(spec, FakeHub(repository))

    def test_repository_size_drift_and_existing_stage_fail_closed(self) -> None:
        revision = "5" * 40
        files = {"config.json": b"{}", "model.safetensors": b"weights"}
        repository = {("openai/gpt-oss-20b", revision): {
            "license": "apache-2.0", "files": files,
        }}
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            spec_path = root / "spec.json"
            component = source_component(
                source_id="model", model_id="openai/gpt-oss-20b", revision=revision,
                prefix="", files=files, safetensors=True,
            )
            component["expectedRepositoryBytes"] += 1
            write_spec(spec_path, [{
                "artifactId": "gpt-test-artifact",
                "directory": "gpt-test",
                "primarySourceId": "model",
                "components": [component],
            }])
            spec = staging.load_source_spec(spec_path)
            with self.assertRaisesRegex(staging.ArtifactError, "UPSTREAM_REPOSITORY_SIZE_MISMATCH"):
                staging.build_plan(spec, FakeHub(repository))

            component["expectedRepositoryBytes"] -= 1
            write_spec(root / "valid.json", [{
                "artifactId": "gpt-test-artifact",
                "directory": "gpt-test",
                "primarySourceId": "model",
                "components": [component],
            }])
            valid = staging.load_source_spec(root / "valid.json")
            plan = staging.build_plan(valid, FakeHub(repository))
            existing = root / "existing"
            existing.mkdir()
            with self.assertRaisesRegex(staging.ArtifactError, "STAGING_DIRECTORY_ALREADY_EXISTS"):
                staging.stage_plan(plan, existing, FakeHub(repository))

    def test_production_spec_keeps_exact_pins_and_combined_paddle_layout(self) -> None:
        source_spec = staging.load_source_spec(Path(__file__).resolve().parents[1] / "model-artifact-source-spec.json")
        by_artifact = {artifact["artifactId"]: artifact for artifact in source_spec["artifacts"]}
        paddle = by_artifact["paddleocr-vl-1-6-complete"]
        by_source = {component["sourceId"]: component for component in paddle["components"]}
        self.assertEqual(by_source["vl"]["revision"], "c5630abae1d940eafe0697512a0325494b02ab42")
        self.assertEqual(by_source["layout"]["modelId"], "PaddlePaddle/PP-DocLayoutV3")
        self.assertEqual(by_source["layout"]["revision"], "7b48a7566925fa464281f930c58eee04fe2c862a")
        self.assertEqual((by_source["layout"]["pathPrefix"], by_source["vl"]["pathPrefix"]), ("layout", "vl"))
        self.assertEqual(source_spec["maximumSelectedBytes"], 32_000_000_000)

    def test_upload_names_are_root_digest_scoped_and_bind_provenance(self) -> None:
        revision = "6" * 40
        files = {"config.json": b"{}", "model.safetensors": b"safe-weights"}
        repositories = {("openai/gpt-oss-20b", revision): {
            "license": "apache-2.0", "files": files,
        }}
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            spec_path = root / "spec.json"
            write_spec(spec_path, [{
                "artifactId": "gpt-test-artifact",
                "directory": "gpt-test",
                "primarySourceId": "model",
                "components": [source_component(
                    source_id="model", model_id="openai/gpt-oss-20b",
                    revision=revision, prefix="", files=files, safetensors=True,
                )],
            }])
            hub = FakeHub(repositories)
            plan = staging.build_plan(staging.load_source_spec(spec_path), hub)
            stage_dir = root / "stage"
            stage = staging.stage_plan(plan, stage_dir, hub)
            client = RecordingGcs()
            uploaded = staging.upload_stage(stage, stage_dir, client, "staging/attempt/models/v1")
            artifact = stage["artifacts"][0]
            expected_prefix = (
                f"staging/attempt/models/v1/{artifact['artifactId']}/{artifact['rootDigest']}/"
            )
            self.assertEqual(len(uploaded), 3)
            self.assertEqual(
                [name.removeprefix(expected_prefix) for _path, name, _metadata in client.calls],
                ["config.json", "model.safetensors", "artifact-lock.json"],
            )
            for _path, name, metadata in client.calls:
                self.assertTrue(name.startswith(expected_prefix))
                self.assertEqual(metadata["artifact-root-sha256"], artifact["rootDigest"])
                self.assertEqual(metadata["source-spec-sha256"], stage["sourceSpecSha256"])
                self.assertRegex(metadata["sha256"], r"^[a-f0-9]{64}$")

    def test_one_shot_orchestrator_is_pinned_cpu_only_and_fail_closed(self) -> None:
        artifact_root = Path(__file__).resolve().parents[1]
        script_path = artifact_root / "run-one-shot-gcp-staging.ps1"
        script = script_path.read_text(encoding="utf-8")
        source_path = artifact_root / "model-artifact-source-spec.json"
        source_spec = staging.load_source_spec(source_path)
        source_sha = hashlib.sha256(source_path.read_bytes()).hexdigest()
        tool_sha = hashlib.sha256(MODULE_PATH.read_bytes()).hexdigest()

        self.assertIn('[switch]$ExecuteSinglePaidStaging', script)
        self.assertIn('[ValidateSet("staging-20260901-2")]', script)
        self.assertIn('$AttemptId -ne "staging-20260901-2"', script)
        self.assertIn('throw "PAID_STAGING_ALREADY_EXECUTED"', script)
        self.assertIn('$ExpectedProjectNumber = "291639796625"', script)
        self.assertIn('$Region -ne "europe-west4"', script)
        self.assertIn('$Zone -ne "europe-west4-c"', script)
        self.assertIn('$BucketName = "azylgo-private-ai-models-eu-20260831"', script)
        self.assertIn('$ExpectedArtifactBytes = 29927727735', script)
        self.assertIn('$ExpectedObjectCount = 59', script)
        self.assertIn(f'$ExpectedSourceSpecSha256 = "{staging.sha256_json(source_spec)}"', script)
        self.assertIn(f'$ExpectedSourceSpecFileSha256 = "{source_sha}"', script)
        self.assertIn(f'$ExpectedStagingToolFileSha256 = "{tool_sha}"', script)

        self.assertIn('"--machine-type=e2-standard-8"', script)
        self.assertIn('"--max-run-duration=6h"', script)
        self.assertIn('"--instance-termination-action=DELETE"', script)
        self.assertNotRegex(script, r"--accelerator|\bgpu\b|cloudbuild|artifactregistry|cloud run")
        self.assertNotIn("model-manifest", script)
        self.assertNotIn("private-ai/runtime", script)

        self.assertIn('"--uniform-bucket-level-access"', script)
        self.assertIn('"--public-access-prevention"', script)
        self.assertIn('"--soft-delete-duration=0"', script)
        self.assertIn('"--soft-delete-duration=7d", "--versioning", "--retention-period=30d"', script)
        self.assertIn('"--role=roles/storage.objectCreator"', script)
        self.assertNotIn("roles/storage.objectViewer", script)
        self.assertIn('"storage", "objects", "describe", "gs://$BucketName/$name"', script)
        self.assertGreaterEqual(script.count('"--raw", "--format=json"'), 3)
        self.assertIn('2> $stderrPath', script)
        self.assertNotIn('2>&1', script)
        self.assertIn('"storage", "rm", "--all-versions", "gs://$BucketName/staging/$AttemptId/**"', script)
        self.assertIn('"compute", "instances", "delete", $VmName', script)
        self.assertIn('"iam", "service-accounts", "delete", $ServiceAccountEmail', script)
        self.assertIn('"ifGenerationMatch": "0"', MODULE_PATH.read_text(encoding="utf-8"))
        self.assertIsNotNone(re.search(r"timeout 21000 python3 .*--deadline-seconds 20700", script, re.S))

    def test_attempt_one_failure_regression_uses_raw_metadata_and_stdout_only(self) -> None:
        artifact_root = Path(__file__).resolve().parents[1]
        fixtures = Path(__file__).resolve().parent / "fixtures"
        raw_bucket = json.loads((fixtures / "gcloud-bucket-raw-staging.json").read_text(encoding="utf-8"))
        standardized_bucket = json.loads(
            (fixtures / "gcloud-bucket-standardized-staging.json").read_text(encoding="utf-8")
        )
        disk_listing = json.loads((fixtures / "gcloud-disk-list-zero.json").read_text(encoding="utf-8"))
        failure = json.loads(
            (artifact_root / "attempts" / "staging-20260901-1.failure.json").read_text(encoding="utf-8")
        )
        success = json.loads(
            (artifact_root / "attempts" / "staging-20260901-2.success.json").read_text(encoding="utf-8")
        )

        self.assertEqual(raw_bucket["projectNumber"], "291639796625")
        self.assertEqual(raw_bucket["location"], "EU")
        self.assertTrue(raw_bucket["iamConfiguration"]["uniformBucketLevelAccess"]["enabled"])
        self.assertEqual(raw_bucket["iamConfiguration"]["publicAccessPrevention"], "enforced")
        self.assertNotIn("projectNumber", standardized_bucket)
        self.assertIn("uniform_bucket_level_access", standardized_bucket)

        self.assertEqual(disk_listing["exitCode"], 0)
        self.assertEqual(disk_listing["stdout"], "")
        self.assertTrue(disk_listing["stderr"].startswith("WARNING:"))
        self.assertEqual(failure["terminalStatus"], "failed-before-download")
        self.assertEqual(failure["uploadedObjects"], 0)
        self.assertEqual(failure["rootDigests"], [])
        self.assertEqual(failure["finalInventory"], {
            "bucket": 0,
            "disk": 0,
            "querySucceeded": True,
            "serviceAccount": 0,
            "vm": 0,
        })
        self.assertFalse(failure["automaticRetryAllowed"])
        self.assertEqual(success["terminalCode"], "OK")
        self.assertEqual(success["artifactBytes"], 29_927_727_735)
        self.assertEqual(success["gcs"]["artifactAndLockObjectCount"], 59)
        self.assertRegex(success["gcs"]["evidenceSha256"], r"^[a-f0-9]{64}$")
        self.assertEqual(
            [artifact["rootDigest"] for artifact in success["artifacts"]],
            [
                "32395c5d84410744e0b8f0f94f2002050ae7aa9d385ca4a3af723532ce46d234",
                "d97d4e83377faf480c71eb38fcb31d40bebcafe6457efd8e9962942d49e04804",
                "78c1734730f94f99175a075bf0027aa7be7c09638095a502c6a509eb821dd685",
                "18d2cf089025fd5259c6172b05ce2875b4f091e1825b572568537210b49f0862",
            ],
        )
        self.assertEqual(success["finalInventory"], {
            "disk": 0,
            "querySucceeded": True,
            "serviceAccount": 0,
            "temporaryObjectCreatorBinding": 0,
            "vm": 0,
        })
        self.assertTrue(success["cleanupVerified"])
        self.assertFalse(success["automaticRetryAllowed"])


if __name__ == "__main__":
    unittest.main()
