from __future__ import annotations

import hashlib
import importlib.util
import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from azylgo_specialists.artifact import canonical_json


REVISION = "6cee5e81ee83917806bbde320786a8fb61efebee"


class GpuSupervisorArtifactTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        self.model_path = self.root / "gpt-oss-20b"
        self.model_path.mkdir()
        self.weights = self.model_path / "weights.safetensors"
        self.weights.write_bytes(b"synthetic-gpt-oss-weights")
        self.lock = self._write_lock()
        self.manifest_path = self.root / "manifest.json"
        self.manifest = self._write_manifest()
        self.token_path = self.root / "internal-token"
        self.token_path.write_text("a" * 43, encoding="utf-8")
        self.token_path.chmod(0o600)

    def _write_lock(self) -> dict[str, object]:
        contents = self.weights.read_bytes()
        digest = hashlib.sha256(contents).hexdigest()
        lock = {
            "schemaVersion": "azylgo.private-ai.artifact-lock.v2",
            "artifactId": "synthetic-gpt-oss-20b",
            "primary": {
                "sourceId": "model",
                "modelId": "openai/gpt-oss-20b",
                "revision": REVISION,
            },
            "sourceSpecSha256": "b" * 64,
            "sources": [{
                "sourceId": "model",
                "modelId": "openai/gpt-oss-20b",
                "revision": REVISION,
                "license": "apache-2.0",
                "root": "",
                "repositoryUrl": f"https://huggingface.co/openai/gpt-oss-20b/tree/{REVISION}",
                "repositoryFileCount": 1,
                "repositoryBytes": len(contents),
                "requiresSafetensors": True,
                "selectedFileCount": 1,
                "selectedBytes": len(contents),
                "reviewedUnsafeFiles": [],
            }],
            "files": [{
                "path": "weights.safetensors",
                "bytes": len(contents),
                "sha256": digest,
                "sourceId": "model",
                "upstream": {"gitOid": "c" * 40, "lfsSha256": digest},
            }],
        }
        (self.model_path / "artifact-lock.json").write_text(canonical_json(lock), encoding="utf-8")
        return lock

    def _write_manifest(self) -> dict[str, object]:
        artifact = {
            "revision": REVISION,
            "sha256": hashlib.sha256(canonical_json(self.lock).encode("utf-8")).hexdigest(),
        }
        runtime = {
            "engine": "vllm",
            "version": "synthetic-vllm-runtime-v1",
            "quantization": "MXFP4",
            "executionDevice": "serial-gpu",
            "gpuResidentMiB": 16000,
        }
        manifest = {
            "schemaVersion": "azylgo.private-ai.manifest.v1",
            "manifestId": "private-ai-production-synthetic-test",
            "status": "production-active",
            "activation": {"allowed": True, "blockers": []},
            "trainingPolicy": {
                "currentMode": "inference-only",
                "runtimeTrainingAllowed": False,
                "dossierContentMayBecomeTrainingData": False,
            },
            "models": [
                {
                    "role": role,
                    "modelId": "openai/gpt-oss-20b",
                    "artifact": artifact,
                    "runtime": runtime,
                }
                for role in ("structured-reasoning", "grounded-drafting")
            ],
        }
        self.manifest_path.write_text(canonical_json(manifest), encoding="utf-8")
        return manifest

    def _load_supervisor(self):
        path = Path(__file__).parents[2] / "gpu-supervisor" / "supervisor.py"
        specification = importlib.util.spec_from_file_location("azylgo_gpu_supervisor_test", path)
        self.assertIsNotNone(specification)
        self.assertIsNotNone(specification.loader)
        module = importlib.util.module_from_spec(specification)
        environment = {
            "AZYLGO_INTERNAL_TOKEN_PATH": str(self.token_path),
            "AZYLGO_GPU_MODEL_PATH": str(self.model_path),
            "AZYLGO_MANIFEST_PATH": str(self.manifest_path),
        }
        with mock.patch.dict(os.environ, environment, clear=False):
            specification.loader.exec_module(module)
        module.MODELS["openai/gpt-oss-20b"]["path"] = str(self.model_path)
        return module

    def test_identity_hashes_every_file_and_binds_both_manifest_roles(self) -> None:
        supervisor = self._load_supervisor()
        with mock.patch.dict(os.environ, {"AZYLGO_MANIFEST_PATH": str(self.manifest_path)}):
            identity = supervisor.model_artifact_identity("openai/gpt-oss-20b")
        self.assertEqual(identity["revision"], REVISION)
        self.assertEqual(identity["artifactDigest"], self.manifest["models"][0]["artifact"]["sha256"])
        self.assertEqual(identity["runtimeVersion"], "synthetic-vllm-runtime-v1")
        self.assertRegex(identity["manifestDigest"], r"^[a-f0-9]{64}$")

        self.weights.write_bytes(b"changed-after-lock")
        with mock.patch.dict(os.environ, {"AZYLGO_MANIFEST_PATH": str(self.manifest_path)}):
            with self.assertRaisesRegex(RuntimeError, "MODEL_ARTIFACT_DIGEST_MISMATCH"):
                supervisor.model_artifact_identity("openai/gpt-oss-20b")

    def test_shared_role_identity_drift_is_rejected_before_vllm_starts(self) -> None:
        supervisor = self._load_supervisor()
        changed = json.loads(json.dumps(self.manifest))
        changed["models"][1]["runtime"]["version"] = "different-runtime"
        self.manifest_path.write_text(canonical_json(changed), encoding="utf-8")
        with mock.patch.dict(os.environ, {"AZYLGO_MANIFEST_PATH": str(self.manifest_path)}):
            with self.assertRaisesRegex(RuntimeError, "MODEL_ROLE_IDENTITY_INVALID"):
                supervisor.model_artifact_identity("openai/gpt-oss-20b")


if __name__ == "__main__":
    unittest.main()
