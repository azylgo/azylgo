from __future__ import annotations

import hashlib
import importlib.util
import json
import os
import sys
import tempfile
import unittest
import urllib.parse
from pathlib import Path
from unittest import mock

from azylgo_specialists.artifact import canonical_json


REVISION = "6cee5e81ee83917806bbde320786a8fb61efebee"
SOURCE_SHA = "1" * 40


class _Response:
    def __init__(self, value: object) -> None:
        self.payload = json.dumps(value).encode("utf-8")

    def __enter__(self):
        return self

    def __exit__(self, *_args):
        return False

    def read(self, _maximum: int) -> bytes:
        return self.payload


class GpuSupervisorProofModeTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        path = Path(__file__).parents[2] / "gpu-supervisor" / "one_shot_proof.py"
        if str(path.parent) not in sys.path:
            sys.path.insert(0, str(path.parent))
        specification = importlib.util.spec_from_file_location("azylgo_gpu_one_shot_proof_test", path)
        assert specification is not None and specification.loader is not None
        module = importlib.util.module_from_spec(specification)
        sys.modules[specification.name] = module
        specification.loader.exec_module(module)
        cls.proof = module

    def setUp(self) -> None:
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        self.artifact_path = self.root / "artifact"
        self.artifact_path.mkdir()
        weights = self.artifact_path / "weights.safetensors"
        weights.write_bytes(b"content-free-synthetic-artifact")
        weights_digest = hashlib.sha256(weights.read_bytes()).hexdigest()
        self.lock = {
            "schemaVersion": "azylgo.private-ai.artifact-lock.v2",
            "artifactId": "openai-gpt-oss-20b-mxfp4",
            "primary": {"sourceId": "model", "modelId": "openai/gpt-oss-20b", "revision": REVISION},
            "sourceSpecSha256": "2" * 64,
            "sources": [{
                "sourceId": "model",
                "modelId": "openai/gpt-oss-20b",
                "revision": REVISION,
                "license": "apache-2.0",
                "root": "",
                "repositoryUrl": f"https://huggingface.co/openai/gpt-oss-20b/tree/{REVISION}",
                "repositoryFileCount": 1,
                "repositoryBytes": weights.stat().st_size,
                "requiresSafetensors": True,
                "selectedFileCount": 1,
                "selectedBytes": weights.stat().st_size,
                "reviewedUnsafeFiles": [],
            }],
            "files": [{
                "path": "weights.safetensors",
                "bytes": weights.stat().st_size,
                "sha256": weights_digest,
                "sourceId": "model",
                "upstream": {"gitOid": "3" * 40, "lfsSha256": weights_digest},
            }],
        }
        (self.artifact_path / "artifact-lock.json").write_text(canonical_json(self.lock), encoding="utf-8")
        self.root_digest = hashlib.sha256(canonical_json(self.lock).encode("utf-8")).hexdigest()
        artifact = {"revision": REVISION, "sha256": self.root_digest}
        self.manifest = {
            "schemaVersion": "azylgo.private-ai.manifest.v1",
            "manifestId": "disabled-proof-candidate",
            "status": "candidate-disabled",
            "activation": {"allowed": False, "blockers": ["signed-runtime-artifacts"]},
            "trainingPolicy": {
                "currentMode": "inference-only",
                "runtimeTrainingAllowed": False,
                "dossierContentMayBecomeTrainingData": False,
            },
            "deploymentProfile": {
                "profileId": "gcp-cloud-run-europe-west4-split-l4-v1",
                "region": "europe-west4",
                "gpuModel": "NVIDIA L4",
                "gpuCount": 1,
                "ingress": "internal",
                "defaultUrlEnabled": False,
            },
            "models": [
                {"role": role, "modelId": "openai/gpt-oss-20b", "artifact": artifact,
                 "runtime": {"engine": "vllm", "version": None}}
                for role in ("structured-reasoning", "grounded-drafting")
            ],
        }
        self.manifest_path = self.root / "candidate.json"
        self.manifest_path.write_text(canonical_json(self.manifest), encoding="utf-8")
        self.environment = {
            "HF_HUB_OFFLINE": "1",
            "TRANSFORMERS_OFFLINE": "1",
            "VLLM_NO_USAGE_STATS": "1",
            "DO_NOT_TRACK": "1",
            "AZYLGO_GPU_PROOF_SOURCE_SHA": SOURCE_SHA,
            "AZYLGO_GPU_PROOF_SPEC_SHA256": "4" * 64,
            "AZYLGO_GPU_PROOF_PHASE_A_INDEX_OBJECT": "gs://proof-evidence/phase-a/index.json#7",
            "AZYLGO_GPU_PROOF_PHASE_A_INDEX_SHA256": "5" * 64,
            "AZYLGO_GPU_PROOF_BUILD_SET_SHA256": "6" * 64,
            "AZYLGO_GPU_PROOF_IMAGE_REFERENCE": (
                "europe-west4-docker.pkg.dev/azylgo-private-ai-20260831/release/"
                "gpu-supervisor@sha256:" + "7" * 64
            ),
            "AZYLGO_GPU_PROOF_SIGNATURE_BUNDLE_SHA256": "8" * 64,
            "AZYLGO_GPU_PROOF_SIGNER_PUBLIC_KEY_SHA256": "9" * 64,
            "AZYLGO_GPU_PROOF_ARTIFACT_ID": "openai-gpt-oss-20b-mxfp4",
            "AZYLGO_GPU_PROOF_ARTIFACT_ROOT_DIGEST": self.root_digest,
            "AZYLGO_GPU_PROOF_ARTIFACT_PATH": str(self.artifact_path),
            "AZYLGO_GPU_PROOF_MANIFEST_PATH": str(self.manifest_path),
            "AZYLGO_GPU_PROOF_MANIFEST_SHA256": hashlib.sha256(
                canonical_json(self.manifest).encode("utf-8")
            ).hexdigest(),
            "AZYLGO_GPU_PROOF_EVIDENCE_BUCKET": "proof-evidence",
            "AZYLGO_GPU_PROOF_EVIDENCE_OBJECT": "phase-b/production-gpu-evidence.json",
            "AZYLGO_GPU_PROOF_PROFILE_ID": "gcp-cloud-run-europe-west4-split-l4-v1",
            "AZYLGO_GPU_PROOF_REGION": "europe-west4",
        }

    def test_disabled_candidate_and_full_artifact_root_are_bound_without_a_token(self) -> None:
        configuration = self.proof.load_configuration(self.environment)
        manifest, primary = self.proof.validate_disabled_candidate(configuration)
        self.assertEqual(manifest["status"], "candidate-disabled")
        self.assertFalse(manifest["activation"]["allowed"])
        self.assertEqual(primary["artifact"]["sha256"], self.root_digest)
        self.assertEqual(configuration.image_manifest_digest, "sha256:" + "7" * 64)

        with self.assertRaisesRegex(self.proof.ProofFailure, "PROOF_MODE_TOKEN_FORBIDDEN"):
            self.proof.load_configuration({**self.environment, "AZYLGO_INTERNAL_TOKEN_PATH": "/secret/token"})

    def test_promoted_candidate_or_artifact_drift_fails_before_gpu_start(self) -> None:
        configuration = self.proof.load_configuration(self.environment)
        promoted = json.loads(json.dumps(self.manifest))
        promoted["status"] = "production-active"
        promoted["activation"] = {"allowed": True, "blockers": []}
        self.manifest_path.write_text(canonical_json(promoted), encoding="utf-8")
        with self.assertRaisesRegex(self.proof.ProofFailure, "PROOF_CANDIDATE_NOT_DISABLED"):
            self.proof.validate_disabled_candidate(configuration)

        self.manifest_path.write_text(canonical_json(self.manifest), encoding="utf-8")
        (self.artifact_path / "weights.safetensors").write_bytes(b"tampered")
        with self.assertRaisesRegex(self.proof.ProofFailure, "MODEL_ARTIFACT_DIGEST_MISMATCH"):
            self.proof.validate_disabled_candidate(configuration)

    def test_vllm_child_uses_verified_offline_harmony_vocab_and_preserves_diagnostics_hook(self) -> None:
        configuration = self.proof.load_configuration(self.environment)
        encoding_base = Path("/opt/azylgo/tiktoken-encodings")
        process = mock.Mock()
        with mock.patch.dict(os.environ, {
            "TIKTOKEN_ENCODINGS_BASE": "https://untrusted.invalid/encodings",
            "HTTPS_PROXY": "http://untrusted.invalid:8080",
        }, clear=False), mock.patch.object(
            self.proof,
            "verified_harmony_encoding_base",
            return_value=encoding_base,
        ) as verify_vocab, mock.patch.object(
            self.proof.subprocess,
            "Popen",
            return_value=process,
        ) as popen:
            self.assertIs(self.proof.start_vllm(configuration), process)

        verify_vocab.assert_called_once_with()
        environment = popen.call_args.kwargs["env"]
        self.assertEqual(environment["TIKTOKEN_ENCODINGS_BASE"], str(encoding_base))
        self.assertFalse(any(
            name.upper() == "ALL_PROXY" or name.upper().endswith("_PROXY")
            for name in environment
        ))
        self.assertEqual(popen.call_args.kwargs["stdout"], self.proof.subprocess.DEVNULL)
        self.assertEqual(popen.call_args.kwargs["stderr"], self.proof.subprocess.DEVNULL)

        with mock.patch.object(
            self.proof,
            "verified_harmony_encoding_base",
            side_effect=self.proof.HarmonyVocabError("HARMONY_VOCAB_DIGEST_MISMATCH"),
        ), self.assertRaisesRegex(self.proof.ProofFailure, "HARMONY_VOCAB_DIGEST_MISMATCH"):
            self.proof.start_vllm(configuration)

    def test_evidence_is_non_serving_and_upload_uses_generation_zero_precondition(self) -> None:
        configuration = self.proof.load_configuration(self.environment)
        with mock.patch.dict(os.environ, {
            "CLOUD_RUN_JOB": "azylgo-private-ai-production-gpu-proof",
            "CLOUD_RUN_EXECUTION": "azylgo-private-ai-production-gpu-proof-abcde",
            "CLOUD_RUN_TASK_INDEX": "0",
        }, clear=False):
            evidence = self.proof.build_evidence(
                configuration,
                self.manifest,
                self.manifest["models"][0],
                {"model": "NVIDIA L4", "count": 1, "totalVramMiB": 23034,
                 "driverVersion": "synthetic", "cudaRuntime": "12.9"},
                100,
                10,
                19000,
                "sha256:" + "a" * 64,
                "2026-09-01T00:00:00Z",
                110,
            )
        self.assertEqual(evidence["activation"], {"allowed": False})
        self.assertFalse(evidence["servingAllowed"])
        self.assertEqual(evidence["phaseA"]["evidenceIndexObject"], self.environment["AZYLGO_GPU_PROOF_PHASE_A_INDEX_OBJECT"])
        self.assertEqual(evidence["image"]["reference"], self.environment["AZYLGO_GPU_PROOF_IMAGE_REFERENCE"])
        self.assertEqual(evidence["execution"]["maxRetries"], 0)

        calls: list[urllib.request.Request] = []

        def open_request(request, timeout):
            calls.append(request)
            if request.full_url.startswith("http://metadata.google.internal/"):
                return _Response({"access_token": "x" * 64, "expires_in": 300})
            return _Response({"bucket": "proof-evidence", "name": "phase-b/production-gpu-evidence.json", "generation": "11"})

        with mock.patch.object(self.proof.urllib.request, "urlopen", side_effect=open_request):
            generation = self.proof.upload_create_only(configuration, b"{}\n")
        self.assertEqual(generation, "11")
        query = urllib.parse.parse_qs(urllib.parse.urlparse(calls[1].full_url).query)
        self.assertEqual(query["ifGenerationMatch"], ["0"])
        self.assertEqual(query["uploadType"], ["media"])


if __name__ == "__main__":
    unittest.main()
