from __future__ import annotations

import copy
import importlib.util
import json
import os
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock


ADAPTERS_PATH = Path(__file__).resolve().parents[1]
if str(ADAPTERS_PATH) not in sys.path:
    sys.path.insert(0, str(ADAPTERS_PATH))
GPU_SUPERVISOR_PATH = ADAPTERS_PATH.parent / "gpu-supervisor"
if str(GPU_SUPERVISOR_PATH) not in sys.path:
    sys.path.insert(0, str(GPU_SUPERVISOR_PATH))
SUPERVISOR_PATH = GPU_SUPERVISOR_PATH / "supervisor.py"
SPEC = importlib.util.spec_from_file_location("azylgo_gpu_supervisor_under_test", SUPERVISOR_PATH)
if SPEC is None or SPEC.loader is None:
    raise RuntimeError("GPU_SUPERVISOR_TEST_IMPORT_FAILED")
supervisor = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(supervisor)

SOURCE_SHA = "a" * 40
PHASE_B_OBJECT = "gs://azylgo-private-ai-release/phase-b/source/release.json#17"
PHASE_B_SHA256 = "b" * 64
ARTIFACT_SHA256 = "c" * 64
REVISION = "d" * 40


def isolated_environment() -> dict[str, str]:
    return {
        "AZYLGO_RUNTIME_STAGE": "isolated-evidence",
        "AZYLGO_RUNTIME_ENTRYPOINT": "isolated-evidence-probe",
        "AZYLGO_ISOLATED_EVIDENCE_IMAGE_SOURCE_SHA": SOURCE_SHA,
        "AZYLGO_ISOLATED_EVIDENCE_PHASE_B_OBJECT": PHASE_B_OBJECT,
        "AZYLGO_ISOLATED_EVIDENCE_PHASE_B_SHA256": PHASE_B_SHA256,
    }


def gpu_models() -> list[dict[str, object]]:
    shared = {
        "modelId": "openai/gpt-oss-20b",
        "artifact": {"revision": REVISION, "sha256": ARTIFACT_SHA256},
        "runtime": {
            "engine": "vllm",
            "version": "0.10.1.1",
            "quantization": "MXFP4",
            "executionDevice": "serial-gpu",
            "gpuResidentMiB": 16000,
        },
    }
    return [
        {**copy.deepcopy(shared), "role": "structured-reasoning"},
        {**copy.deepcopy(shared), "role": "grounded-drafting"},
    ]


def isolated_manifest() -> dict[str, object]:
    return {
        "schemaVersion": "azylgo.private-ai.manifest.v1",
        "manifestId": "azylgo-private-ai-isolated-evidence-test",
        "status": "candidate-disabled",
        "activation": {"allowed": False, "blockers": ["LIVE_EVIDENCE_REQUIRED"]},
        "trainingPolicy": {
            "currentMode": "inference-only",
            "runtimeTrainingAllowed": False,
            "dossierContentMayBecomeTrainingData": False,
        },
        "models": gpu_models(),
        "isolatedEvidence": {
            "schemaVersion": "azylgo.private-ai.isolated-evidence-stage.v1",
            "mode": "isolated-evidence",
            "allowed": True,
            "servingAllowed": False,
            "realDossierDataAllowed": False,
            "imageSourceSha": SOURCE_SHA,
            "phaseBEvidence": {"object": PHASE_B_OBJECT, "sha256": PHASE_B_SHA256},
        },
    }


def production_manifest() -> dict[str, object]:
    value = isolated_manifest()
    value["status"] = "production-active"
    value["activation"] = {"allowed": True, "blockers": []}
    del value["isolatedEvidence"]
    return value


class FakeProcess:
    def __init__(self) -> None:
        self.running = True

    def poll(self) -> int | None:
        return None if self.running else 0

    def kill(self) -> None:
        self.running = False

    def terminate(self) -> None:
        self.running = False

    def wait(self, timeout: float | None = None) -> int:
        del timeout
        self.running = False
        return 0


class GpuSupervisorIsolatedEvidenceTests(unittest.TestCase):
    def test_candidate_contract_requires_exact_disabled_manifest_and_external_pins(self) -> None:
        manifest = isolated_manifest()
        contract = supervisor.validate_runtime_manifest(manifest, isolated_environment())
        self.assertEqual(contract["stage"], "isolated-evidence")
        self.assertIs(contract["servingAllowed"], False)
        self.assertIs(contract["realDossierDataAllowed"], False)
        self.assertEqual(contract["imageSourceSha"], SOURCE_SHA)
        self.assertEqual(contract["phaseBEvidence"], {"object": PHASE_B_OBJECT, "sha256": PHASE_B_SHA256})

        mutations = [
            lambda value: value.update(status="production-active"),
            lambda value: value["activation"].update(allowed=True),
            lambda value: value["activation"].update(blockers=[]),
            lambda value: value["isolatedEvidence"].update(servingAllowed=True),
            lambda value: value["isolatedEvidence"].update(realDossierDataAllowed=True),
            lambda value: value["isolatedEvidence"].update(unexpected=True),
            lambda value: value["isolatedEvidence"]["phaseBEvidence"].update(
                object=PHASE_B_OBJECT.rsplit("#", 1)[0]
            ),
        ]
        for mutate in mutations:
            invalid = copy.deepcopy(manifest)
            mutate(invalid)
            with self.subTest(mutation=mutate):
                with self.assertRaisesRegex(RuntimeError, "ISOLATED_EVIDENCE_MANIFEST_INVALID"):
                    supervisor.validate_runtime_manifest(invalid, isolated_environment())

        for name in (
            "AZYLGO_ISOLATED_EVIDENCE_IMAGE_SOURCE_SHA",
            "AZYLGO_ISOLATED_EVIDENCE_PHASE_B_OBJECT",
            "AZYLGO_ISOLATED_EVIDENCE_PHASE_B_SHA256",
        ):
            missing = isolated_environment()
            del missing[name]
            with self.subTest(missing=name):
                with self.assertRaisesRegex(RuntimeError, "CONFIG_REQUIRED:" + name):
                    supervisor.validate_runtime_manifest(manifest, missing)
            mismatch = isolated_environment()
            mismatch[name] = mismatch[name][:-1] + ("0" if mismatch[name][-1] != "0" else "1")
            with self.subTest(mismatch=name):
                with self.assertRaisesRegex(RuntimeError, "ISOLATED_EVIDENCE_BINDING_MISMATCH"):
                    supervisor.validate_runtime_manifest(manifest, mismatch)

    def test_production_remains_active_only_and_rejects_isolated_entrypoint(self) -> None:
        active = production_manifest()
        contract = supervisor.validate_runtime_manifest(active, {
            "AZYLGO_RUNTIME_STAGE": "production",
            "AZYLGO_RUNTIME_ENTRYPOINT": "application-serving",
        })
        self.assertEqual(contract["stage"], "production")
        self.assertIs(contract["servingAllowed"], True)

        with self.assertRaisesRegex(RuntimeError, "MANIFEST_NOT_ACTIVE"):
            supervisor.validate_runtime_manifest(isolated_manifest(), {
                "AZYLGO_RUNTIME_STAGE": "production",
                "AZYLGO_RUNTIME_ENTRYPOINT": "application-serving",
            })
        with self.assertRaisesRegex(RuntimeError, "MANIFEST_NOT_ACTIVE"):
            supervisor.validate_runtime_manifest(active, {
                "AZYLGO_RUNTIME_STAGE": "production",
                "AZYLGO_RUNTIME_ENTRYPOINT": "isolated-evidence-probe",
            })

    def test_only_exact_synthetic_probe_route_and_body_are_accepted(self) -> None:
        contract = supervisor.validate_runtime_manifest(isolated_manifest(), isolated_environment())
        supervisor.validate_isolated_runtime_route(contract, "POST", "/v1/evidence-probe")
        supervisor.validate_isolated_evidence_request({
            "schemaVersion": "azylgo.private-ai.isolated-evidence-probe.v1",
            "operation": "synthetic-readiness",
        })
        for method, path in (
            ("POST", "/v1/chat/completions"),
            ("POST", "/v1/completions"),
            ("POST", "/v1/dossier/infer"),
            ("PUT", "/v1/job-inputs/dossier"),
            ("GET", "/v1/capabilities"),
        ):
            with self.subTest(method=method, path=path):
                with self.assertRaisesRegex(RuntimeError, "ISOLATED_EVIDENCE_SERVING_DISABLED"):
                    supervisor.validate_isolated_runtime_route(contract, method, path)
        for body in (
            {},
            {"schemaVersion": "azylgo.private-ai.isolated-evidence-probe.v1", "operation": "draft"},
            {
                "schemaVersion": "azylgo.private-ai.isolated-evidence-probe.v1",
                "operation": "synthetic-readiness",
                "dossier": "forbidden",
            },
        ):
            with self.subTest(body=body):
                with self.assertRaisesRegex(ValueError, "ISOLATED_EVIDENCE_PROBE_INVALID"):
                    supervisor.validate_isolated_evidence_request(body)

    def test_first_probe_verifies_loads_warms_and_caches_content_free_evidence(self) -> None:
        contract = supervisor.validate_runtime_manifest(isolated_manifest(), isolated_environment())
        instance = supervisor.ModelSupervisor()
        instance.configure_runtime(contract)
        identity = {
            "revision": REVISION,
            "artifactDigest": ARTIFACT_SHA256,
            "runtimeVersion": "0.10.1.1",
            "manifestDigest": contract["manifestDigest"],
        }

        def load_model(model_id: str, _deadline: float, _timeout_code: str) -> None:
            with instance.state_lock:
                instance.process = FakeProcess()
                instance.model_id = model_id
                instance.validated_models[model_id] = dict(identity)

        with mock.patch.object(instance, "ensure_model", side_effect=load_model) as ensure_model, \
                mock.patch.object(
                    instance,
                    "run_isolated_synthetic_inference",
                    return_value="sha256:" + "e" * 64,
                ) as synthetic:
            first = instance.isolated_evidence_probe(time.monotonic() + 10)
            second = instance.isolated_evidence_probe(time.monotonic() + 10)

        ensure_model.assert_called_once()
        synthetic.assert_called_once()
        self.assertEqual(first, second)
        self.assertEqual(first["schemaVersion"], "azylgo.private-ai.gpu-isolated-evidence-result.v1")
        self.assertIs(first["servingAllowed"], False)
        self.assertIs(first["realDossierDataAllowed"], False)
        self.assertEqual(first["imageSourceSha"], SOURCE_SHA)
        self.assertEqual(first["model"]["artifactDigest"], ARTIFACT_SHA256)
        self.assertTrue(instance.readiness()["ready"])
        serialized = json.dumps(first, sort_keys=True).lower()
        for forbidden in ("messages", "prompttext", "documenttext", "responsetext", "api_key"):
            self.assertNotIn(forbidden, serialized)

    def test_artifact_identity_is_revalidated_under_isolated_contract(self) -> None:
        manifest = isolated_manifest()
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            manifest_path = root / "manifest.json"
            manifest_path.write_text(json.dumps(manifest), encoding="utf-8")
            environment = {
                **isolated_environment(),
                "AZYLGO_MANIFEST_PATH": str(manifest_path),
            }
            contract = supervisor.validate_runtime_manifest(manifest, environment)
            models = copy.deepcopy(supervisor.MODELS)
            models["openai/gpt-oss-20b"]["path"] = str(root)
            with mock.patch.dict(os.environ, environment, clear=False), \
                    mock.patch.object(supervisor, "MODELS", models), \
                    mock.patch.object(supervisor, "verify_artifact_lock", return_value=ARTIFACT_SHA256) as verify:
                identity = supervisor.model_artifact_identity("openai/gpt-oss-20b", contract)
            verify.assert_called_once()
            self.assertEqual(identity["artifactDigest"], ARTIFACT_SHA256)
            self.assertEqual(identity["manifestDigest"], contract["manifestDigest"])


if __name__ == "__main__":
    unittest.main()
