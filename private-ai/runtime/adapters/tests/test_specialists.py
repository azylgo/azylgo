from __future__ import annotations

import base64
import hashlib
import http.client
import io
import json
import stat
import sys
import tempfile
import threading
import time
import types
import unittest
from dataclasses import replace
from pathlib import Path

from azylgo_specialists.artifact import AdapterIdentity, canonical_json, load_adapter_identity
from azylgo_specialists.contracts import utf16_length, validate_inference_request, validate_output
from azylgo_specialists.engines import (
    BgeRetrievalEngine,
    MadladTranslationEngine,
    PaddleOcrVlEngine,
    TransformersMadladBackend,
    text_chunks,
)
from azylgo_specialists.errors import AdapterError
from azylgo_specialists.service import AdapterApplication, AdapterServer, PROTOCOL_HEADER, content_free_log


TOKEN = "a" * 43
REVISION = "b" * 40


def identity(role: str, operation: str, model_id: str) -> AdapterIdentity:
    return AdapterIdentity(
        role=role,
        operation=operation,
        model_id=model_id,
        revision=REVISION,
        artifact_digest="c" * 64,
        runtime_engine="test",
        runtime_version="test",
        model_path=Path("."),
        internal_token=TOKEN,
    )


def text_request(adapter_identity: AdapterIdentity, text: str = "Źródło 😀 prawa") -> dict[str, object]:
    digest = "sha256:" + hashlib.sha256(text.encode("utf-8")).hexdigest()
    return {
        "schemaVersion": "azylgo.private-ai.internal-inference.v1",
        "operation": adapter_identity.operation,
        "modelId": adapter_identity.model_id,
        "modelRevision": adapter_identity.revision,
        "input": {
            "schemaVersion": "azylgo.private-ai.input.v1",
            "sources": [{
                "documentVersionId": "document-version-1",
                "page": 1,
                "sourceDigest": digest,
                "mediaType": "text/plain",
                "language": "pl",
                "text": text,
            }],
        },
    }


class ArtifactTests(unittest.TestCase):
    def test_active_manifest_and_every_locked_byte_are_bound(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            model_path = root / "model"
            model_path.mkdir()
            weights = b"synthetic-weights"
            (model_path / "weights.safetensors").write_bytes(weights)
            model_id = "BAAI/bge-m3"
            weight_digest = hashlib.sha256(weights).hexdigest()
            files = [{
                "path": "weights.safetensors",
                "bytes": len(weights),
                "sha256": weight_digest,
                "sourceId": "model",
                "upstream": {"gitOid": "a" * 40, "lfsSha256": weight_digest},
            }]
            lock = {
                "schemaVersion": "azylgo.private-ai.artifact-lock.v2",
                "artifactId": "synthetic-bge-m3",
                "primary": {"sourceId": "model", "modelId": model_id, "revision": REVISION},
                "sourceSpecSha256": "b" * 64,
                "sources": [{
                    "sourceId": "model",
                    "modelId": model_id,
                    "revision": REVISION,
                    "license": "mit",
                    "root": "",
                    "repositoryUrl": f"https://huggingface.co/{model_id}/tree/{REVISION}",
                    "repositoryFileCount": 1,
                    "repositoryBytes": len(weights),
                    "requiresSafetensors": True,
                    "selectedFileCount": 1,
                    "selectedBytes": len(weights),
                    "reviewedUnsafeFiles": [],
                }],
                "files": files,
            }
            root_digest = hashlib.sha256(canonical_json(lock).encode("utf-8")).hexdigest()
            (model_path / "artifact-lock.json").write_text(json.dumps(lock), encoding="utf-8")
            manifest = {
                "schemaVersion": "azylgo.private-ai.manifest.v1",
                "status": "production-active",
                "activation": {"allowed": True, "blockers": []},
                "trainingPolicy": {
                    "currentMode": "inference-only",
                    "runtimeTrainingAllowed": False,
                    "dossierContentMayBecomeTrainingData": False,
                },
                "models": [{
                    "role": "multilingual-retrieval",
                    "modelId": model_id,
                    "artifact": {"revision": REVISION, "sha256": root_digest},
                    "runtime": {
                        "engine": "sentence-transformers",
                        "version": "synthetic-test",
                        "executionDevice": "cpu",
                        "gpuResidentMiB": 0,
                    },
                }],
            }
            manifest_path = root / "manifest.json"
            manifest_path.write_text(json.dumps(manifest), encoding="utf-8")
            token_path = root / "token"
            token_path.write_text(TOKEN, encoding="utf-8")
            token_path.chmod(stat.S_IRUSR | stat.S_IWUSR)
            environment = {
                "AZYLGO_ADAPTER_MODE": "inference-only",
                "AZYLGO_TRAINING_ALLOWED": "false",
                "AZYLGO_MODEL_ROLE": "multilingual-retrieval",
                "AZYLGO_MODEL_ID": model_id,
                "AZYLGO_MODEL_PATH": str(model_path),
                "AZYLGO_MANIFEST_PATH": str(manifest_path),
                "AZYLGO_INTERNAL_TOKEN_PATH": str(token_path),
                "AZYLGO_EXECUTION_DEVICE": "cpu",
                "CUDA_VISIBLE_DEVICES": "",
                "HF_HUB_OFFLINE": "1",
                "TRANSFORMERS_OFFLINE": "1",
                "HF_DATASETS_OFFLINE": "1",
                "HF_HUB_DISABLE_TELEMETRY": "1",
                "PADDLE_PDX_DISABLE_MODEL_SOURCE_CHECK": "1",
                "DO_NOT_TRACK": "1",
                "NO_PROXY": "*",
            }
            loaded = load_adapter_identity(environment)
            self.assertEqual(loaded.artifact_digest, root_digest)

            source_sha = "d" * 40
            phase_b_object = f"gs://azylgo-release-evidence/phase-b/{source_sha}/release.json#19"
            phase_b_sha256 = "e" * 64
            isolated_manifest = json.loads(json.dumps(manifest))
            isolated_manifest["status"] = "candidate-disabled"
            isolated_manifest["activation"] = {
                "allowed": False,
                "blockers": ["synthetic-multilingual-eval-evidence"],
            }
            isolated_manifest["isolatedEvidence"] = {
                "schemaVersion": "azylgo.private-ai.isolated-evidence-stage.v1",
                "mode": "isolated-evidence",
                "allowed": True,
                "servingAllowed": False,
                "realDossierDataAllowed": False,
                "imageSourceSha": source_sha,
                "phaseBEvidence": {"object": phase_b_object, "sha256": phase_b_sha256},
            }
            manifest_path.write_text(json.dumps(isolated_manifest), encoding="utf-8")
            isolated_environment = {
                **environment,
                "AZYLGO_RUNTIME_STAGE": "isolated-evidence",
                "AZYLGO_RUNTIME_ENTRYPOINT": "isolated-evidence-probe",
                "AZYLGO_ISOLATED_EVIDENCE_IMAGE_SOURCE_SHA": source_sha,
                "AZYLGO_ISOLATED_EVIDENCE_PHASE_B_OBJECT": phase_b_object,
                "AZYLGO_ISOLATED_EVIDENCE_PHASE_B_SHA256": phase_b_sha256,
            }
            isolated = load_adapter_identity(isolated_environment)
            self.assertEqual(isolated.operation, "synthetic-readiness")
            self.assertEqual(isolated.artifact_digest, root_digest)
            mismatched = {**isolated_environment, "AZYLGO_ISOLATED_EVIDENCE_PHASE_B_SHA256": "f" * 64}
            with self.assertRaisesRegex(AdapterError, "ISOLATED_EVIDENCE_BINDING_MISMATCH"):
                load_adapter_identity(mismatched)
            missing = dict(isolated_environment)
            del missing["AZYLGO_ISOLATED_EVIDENCE_PHASE_B_OBJECT"]
            with self.assertRaisesRegex(AdapterError, "CONFIG_REQUIRED:AZYLGO_ISOLATED_EVIDENCE_PHASE_B_OBJECT"):
                load_adapter_identity(missing)

            manifest_path.write_text(json.dumps(manifest), encoding="utf-8")
            (model_path / "weights.safetensors").write_bytes(b"tampered")
            with self.assertRaisesRegex(AdapterError, "MODEL_ARTIFACT_DIGEST_MISMATCH"):
                load_adapter_identity(environment)


class GroundingTests(unittest.TestCase):
    def test_translation_generation_budget_is_proportional_and_bounded(self) -> None:
        class Tensor:
            def __init__(self, token_count: int) -> None:
                self.shape = (1, token_count)

            def to(self, device: str) -> Tensor:
                self.device = device
                return self

        class Tokenizer:
            token_count = 1
            eos_token_id = 2
            unk_token_id = 0

            def __call__(self, _text: str, **_kwargs: object) -> dict[str, Tensor]:
                return {"input_ids": Tensor(self.token_count)}

            def decode(self, _tokens: object, **_kwargs: object) -> str:
                return "Tłumaczenie"

            def convert_tokens_to_ids(self, _token: str) -> int:
                return 3

        class Model:
            max_new_tokens = 0
            emit_eos = True

            def generate(self, **kwargs: object) -> list[list[int]]:
                self.max_new_tokens = int(kwargs["max_new_tokens"])
                generated = [0] + [1] * self.max_new_tokens
                if self.emit_eos:
                    generated[-1] = 2
                return [generated]

        class InferenceMode:
            def __enter__(self) -> None:
                return None

            def __exit__(self, *_args: object) -> None:
                return None

        class Torch:
            @staticmethod
            def inference_mode() -> InferenceMode:
                return InferenceMode()

        tokenizer = Tokenizer()
        model = Model()
        backend = TransformersMadladBackend.__new__(TransformersMadladBackend)
        backend.tokenizer = tokenizer
        backend.model = model
        backend.torch = Torch()
        backend.maximum_input_tokens = 4096
        backend.maximum_output_tokens = 4096

        for input_tokens, expected_output_tokens in ((8, 128), (100, 232), (2032, 4096)):
            with self.subTest(input_tokens=input_tokens):
                tokenizer.token_count = input_tokens
                self.assertEqual(backend.translate("source", "pl"), "Tłumaczenie")
                self.assertEqual(model.max_new_tokens, expected_output_tokens)

        backend.maximum_output_tokens = 64
        tokenizer.token_count = 100
        backend.translate("source", "pl")
        self.assertEqual(model.max_new_tokens, 64)

        tokenizer.token_count = 4097
        with self.assertRaises(AdapterError) as raised:
            backend.translate("source", "pl")
        self.assertEqual(raised.exception.code, "TRANSLATION_SOURCE_TOO_LONG")

        adapter_identity = identity("document-translation", "translate", "google/madlad400-3b-mt")
        raw = text_request(adapter_identity)
        raw["targetLanguage"] = "pl"
        request = validate_inference_request(raw, adapter_identity)
        tokenizer.token_count = 8
        backend.maximum_output_tokens = 4096
        model.emit_eos = False
        truncated = MadladTranslationEngine(adapter_identity, backend).infer(request)
        self.assertEqual(truncated["claims"], [])
        self.assertEqual(truncated["unknowns"][0]["reasonCode"], "ambiguous")

        model.emit_eos = True
        completed = MadladTranslationEngine(adapter_identity, backend).infer(request)
        self.assertEqual(completed["unknowns"], [])
        self.assertEqual(completed["claims"][0]["value"]["text"], "Tłumaczenie")

    def test_translation_uses_full_utf16_span_and_never_hardcodes_locale_list(self) -> None:
        adapter_identity = identity("document-translation", "translate", "google/madlad400-3b-mt")
        raw = text_request(adapter_identity)
        raw["targetLanguage"] = "fa-IR"
        request = validate_inference_request(raw, adapter_identity)

        class Backend:
            def supports_target(self, language: str) -> bool:
                return language == "fa"

            def translate(self, text: str, target_language: str) -> str:
                return "ترجمه"

        output = MadladTranslationEngine(adapter_identity, Backend()).infer(request)
        validated = validate_output(output, request)
        anchor = validated["claims"][0]["sourceAnchors"][0]
        self.assertEqual(anchor["textEnd"], utf16_length(request.sources[0].text or ""))
        self.assertEqual(validated["claims"][0]["value"]["targetLanguage"], "fa-IR")

    def test_retrieval_preserves_offsets_and_deterministic_tie_order(self) -> None:
        adapter_identity = identity("multilingual-retrieval", "retrieve-law", "BAAI/bge-m3")
        raw = text_request(adapter_identity, "Pierwszy 😀 fragment. Drugi fragment prawa.")
        raw["input"]["task"] = {"query": "prawo"}
        request = validate_inference_request(raw, adapter_identity)

        class Backend:
            def similarities(self, query: str, texts: list[str]) -> list[float]:
                return [0.5 for _ in texts]

        engine = BgeRetrievalEngine(adapter_identity, Backend())
        engine.maximum_chunk_characters = 20
        engine.overlap_characters = 2
        output = validate_output(engine.infer(request), request)
        self.assertEqual(output["claims"][0]["claimId"], "retrieval.hit.1")
        first = output["claims"][0]
        anchor = first["sourceAnchors"][0]
        source = request.sources[0].text or ""
        encoded = source.encode("utf-16-le")
        extracted = encoded[anchor["textStart"] * 2:anchor["textEnd"] * 2].decode("utf-16-le")
        self.assertEqual(extracted, first["value"]["text"])

    def test_ocr_text_source_is_grounded_without_loading_external_packages(self) -> None:
        adapter_identity = identity("ocr-layout", "ocr-layout", "PaddlePaddle/PaddleOCR-VL-1.6")

        class Pipeline:
            def predict(self, image: object, **kwargs: object) -> list[object]:
                raise AssertionError("text input must not call image pipeline")

        request = validate_inference_request(text_request(adapter_identity), adapter_identity)
        output = validate_output(PaddleOcrVlEngine(adapter_identity, Pipeline()).infer(request), request)
        self.assertEqual(output["claims"][0]["certainty"], "observed")

    def test_ocr_loads_exact_local_v16_pipeline_and_maps_constructor_failure(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            model_path = Path(directory)
            (model_path / "layout").mkdir()
            (model_path / "vl").mkdir()
            adapter_identity = replace(
                identity("ocr-layout", "ocr-layout", "PaddlePaddle/PaddleOCR-VL-1.6"),
                model_path=model_path,
            )
            module = types.ModuleType("paddleocr")
            observed: dict[str, object] = {}

            class Pipeline:
                def __init__(self, **kwargs: object) -> None:
                    observed.update(kwargs)

                def predict(self, image: object, **kwargs: object) -> list[object]:
                    return []

            module.PaddleOCRVL = Pipeline  # type: ignore[attr-defined]
            previous = sys.modules.get("paddleocr")
            sys.modules["paddleocr"] = module
            try:
                engine = PaddleOcrVlEngine(adapter_identity)
            finally:
                if previous is None:
                    del sys.modules["paddleocr"]
                else:
                    sys.modules["paddleocr"] = previous
            self.assertTrue(engine.ready())
            self.assertEqual(observed, {
                "pipeline_version": "v1.6",
                "layout_detection_model_dir": str(model_path / "layout"),
                "vl_rec_model_dir": str(model_path / "vl"),
                "vl_rec_backend": "native",
                "use_doc_orientation_classify": False,
                "use_doc_unwarping": False,
                "use_chart_recognition": False,
                "use_seal_recognition": False,
                "use_queues": False,
                "device": "cpu",
                "enable_mkldnn": False,
            })

            class BrokenPipeline:
                def __init__(self, **_kwargs: object) -> None:
                    raise RuntimeError("synthetic constructor failure")

            module.PaddleOCRVL = BrokenPipeline  # type: ignore[attr-defined]
            sys.modules["paddleocr"] = module
            try:
                with self.assertRaises(AdapterError) as raised:
                    PaddleOcrVlEngine(adapter_identity)
            finally:
                if previous is None:
                    del sys.modules["paddleocr"]
                else:
                    sys.modules["paddleocr"] = previous
            self.assertEqual(raised.exception.code, "OCR_MODEL_LOAD_FAILED")
            self.assertEqual(raised.exception.status, 503)

    def test_ocr_image_blocks_are_normalized_to_source_regions(self) -> None:
        from PIL import Image

        output_bytes = io.BytesIO()
        Image.new("RGB", (10, 10), "white").save(output_bytes, format="PNG")
        image_bytes = output_bytes.getvalue()
        adapter_identity = identity("ocr-layout", "ocr-layout", "PaddlePaddle/PaddleOCR-VL-1.6")
        raw = text_request(adapter_identity)
        raw["input"]["sources"] = [{
            "documentVersionId": "document-version-1",
            "page": 1,
            "sourceDigest": "sha256:" + hashlib.sha256(image_bytes).hexdigest(),
            "mediaType": "image/png",
            "bytesBase64": base64.b64encode(image_bytes).decode("ascii"),
        }]

        class Pipeline:
            def predict(self, image: object, **kwargs: object) -> list[object]:
                self.kwargs = kwargs
                return [{"parsing_res_list": [{
                    "block_bbox": [1, 2, 9, 8],
                    "block_label": "text",
                    "block_content": "Treść",
                    "block_order": 0,
                }]}]

        pipeline = Pipeline()
        request = validate_inference_request(raw, adapter_identity)
        result = validate_output(PaddleOcrVlEngine(adapter_identity, pipeline).infer(request), request)
        region = result["claims"][0]["sourceAnchors"][0]["region"]
        self.assertEqual(region, {"x": 0.1, "y": 0.2, "width": 0.8, "height": 0.6})
        self.assertEqual(pipeline.kwargs["use_doc_orientation_classify"], False)
        self.assertEqual(pipeline.kwargs["use_ocr_for_image_block"], False)

    def test_ocr_preserves_the_absolute_deadline_error_after_native_inference(self) -> None:
        from PIL import Image

        output_bytes = io.BytesIO()
        Image.new("RGB", (2, 2), "white").save(output_bytes, format="PNG")
        image_bytes = output_bytes.getvalue()
        adapter_identity = identity("ocr-layout", "ocr-layout", "PaddlePaddle/PaddleOCR-VL-1.6")
        raw = text_request(adapter_identity)
        raw["input"]["sources"] = [{
            "documentVersionId": "document-version-1",
            "page": 1,
            "sourceDigest": "sha256:" + hashlib.sha256(image_bytes).hexdigest(),
            "mediaType": "image/png",
            "bytesBase64": base64.b64encode(image_bytes).decode("ascii"),
        }]

        class Pipeline:
            called = False

            def predict(self, image: object, **kwargs: object) -> list[object]:
                self.called = True
                time.sleep(0.08)
                return []

        pipeline = Pipeline()
        engine = PaddleOcrVlEngine(adapter_identity, pipeline)
        engine._decode_image = lambda _source: (object(), 2, 2)  # type: ignore[method-assign]
        request = replace(
            validate_inference_request(raw, adapter_identity),
            deadline_unix_ms=time.time_ns() // 1_000_000 + 50,
        )
        with self.assertRaises(AdapterError) as raised:
            engine.infer(request)
        self.assertTrue(pipeline.called)
        self.assertEqual(raised.exception.code, "JOB_DEADLINE_EXCEEDED")
        self.assertEqual(raised.exception.status, 504)

    def test_chunking_terminates_with_overlap(self) -> None:
        chunks = text_chunks("one two three four five six", 10, 2)
        self.assertGreater(len(chunks), 1)
        self.assertLessEqual(max(end - start for start, end, _ in chunks), 10)


class ServiceTests(unittest.TestCase):
    def test_health_and_inference_require_exact_auth_and_protocol(self) -> None:
        adapter_identity = identity("ocr-layout", "ocr-layout", "PaddlePaddle/PaddleOCR-VL-1.6")

        class Engine:
            def ready(self) -> bool:
                return True

            def infer(self, request: object) -> dict[str, object]:
                return {"claims": [], "unknowns": []}

        server = AdapterServer(("127.0.0.1", 0), AdapterApplication(adapter_identity, Engine(), 1_000_000))
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            connection = http.client.HTTPConnection("127.0.0.1", server.server_port, timeout=2)
            connection.request("GET", "/health/ready")
            self.assertEqual(connection.getresponse().status, 426)
            connection.close()

            connection = http.client.HTTPConnection("127.0.0.1", server.server_port, timeout=2)
            headers = {
                "authorization": "Bearer " + TOKEN,
                "x-azylgo-runtime-protocol": PROTOCOL_HEADER,
            }
            connection.request("GET", "/health/ready", headers=headers)
            response = connection.getresponse()
            self.assertEqual(response.status, 200)
            self.assertTrue(json.loads(response.read())["ready"])
            connection.close()

            request = text_request(adapter_identity)
            body = canonical_json(request).encode("utf-8")
            connection = http.client.HTTPConnection("127.0.0.1", server.server_port, timeout=2)
            connection.request("POST", "/v1/infer", body=body, headers={
                **headers,
                "content-type": "application/json; charset=utf-8",
                "x-azylgo-deadline-unix-ms": str(time.time_ns() // 1_000_000 + 2_000),
            })
            response = connection.getresponse()
            self.assertEqual(response.status, 200)
            self.assertEqual(json.loads(response.read())["modelRevision"], REVISION)
            connection.close()
        finally:
            server.shutdown()
            server.server_close()
            thread.join(timeout=2)

    def test_unloadable_engine_is_never_reported_ready(self) -> None:
        adapter_identity = identity("ocr-layout", "ocr-layout", "PaddlePaddle/PaddleOCR-VL-1.6")

        class BrokenEngine:
            def ready(self) -> bool:
                return False

            def infer(self, request: object) -> dict[str, object]:
                raise AssertionError("unready engine must not run")

        application = AdapterApplication(adapter_identity, BrokenEngine(), 1_000_000)
        self.assertFalse(application.readiness()["ready"])
        with self.assertRaisesRegex(AdapterError, "MODEL_NOT_READY"):
            application.infer(
                canonical_json(text_request(adapter_identity)).encode("utf-8"),
                time.time_ns() // 1_000_000 + 1_000,
            )

    def test_expired_deadline_never_enters_engine(self) -> None:
        adapter_identity = identity("ocr-layout", "ocr-layout", "PaddlePaddle/PaddleOCR-VL-1.6")
        calls = 0

        class Engine:
            def ready(self) -> bool:
                return True

            def infer(self, request: object) -> dict[str, object]:
                nonlocal calls
                calls += 1
                return {"claims": [], "unknowns": []}

        application = AdapterApplication(adapter_identity, Engine(), 1_000_000)
        with self.assertRaisesRegex(AdapterError, "JOB_DEADLINE_EXCEEDED"):
            application.deadline(str(time.time_ns() // 1_000_000 - 1))
        self.assertEqual(calls, 0)

    def test_logger_rejects_content_fields(self) -> None:
        with self.assertRaisesRegex(RuntimeError, "UNSAFE_LOG_FIELD"):
            content_free_log("bad", prompt="secret")

    def test_health_remains_responsive_during_serial_inference(self) -> None:
        adapter_identity = identity("ocr-layout", "ocr-layout", "PaddlePaddle/PaddleOCR-VL-1.6")
        started = threading.Event()
        release = threading.Event()

        class Engine:
            def ready(self) -> bool:
                return True

            def infer(self, request: object) -> dict[str, object]:
                started.set()
                if not release.wait(timeout=2):
                    raise RuntimeError("test timeout")
                return {"claims": [], "unknowns": []}

        server = AdapterServer(("127.0.0.1", 0), AdapterApplication(adapter_identity, Engine(), 1_000_000))
        server_thread = threading.Thread(target=server.serve_forever, daemon=True)
        server_thread.start()
        headers = {
            "authorization": "Bearer " + TOKEN,
            "x-azylgo-runtime-protocol": PROTOCOL_HEADER,
        }
        body = canonical_json(text_request(adapter_identity)).encode("utf-8")
        inference_status: list[int] = []

        def run_inference() -> None:
            connection = http.client.HTTPConnection("127.0.0.1", server.server_port, timeout=3)
            connection.request("POST", "/v1/infer", body=body, headers={
                **headers,
                "content-type": "application/json; charset=utf-8",
                "x-azylgo-deadline-unix-ms": str(time.time_ns() // 1_000_000 + 2_000),
            })
            response = connection.getresponse()
            response.read()
            inference_status.append(response.status)
            connection.close()

        inference_thread = threading.Thread(target=run_inference)
        inference_thread.start()
        try:
            self.assertTrue(started.wait(timeout=1))
            connection = http.client.HTTPConnection("127.0.0.1", server.server_port, timeout=1)
            connection.request("GET", "/health/ready", headers=headers)
            response = connection.getresponse()
            self.assertEqual(response.status, 200)
            response.read()
            connection.close()
        finally:
            release.set()
            inference_thread.join(timeout=3)
            self.assertEqual(inference_status, [200])
            server.shutdown()
            server.server_close()
            server_thread.join(timeout=2)


if __name__ == "__main__":
    unittest.main()
