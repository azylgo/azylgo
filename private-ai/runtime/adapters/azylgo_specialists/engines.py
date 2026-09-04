"""Offline inference engines for OCR, translation, and multilingual retrieval.

Imports of large third-party runtimes are intentionally lazy.  Contract tests
can exercise all grounding logic with small fakes, while production startup
still fails before readiness if the signed image or pinned local artifacts are
incomplete.
"""

from __future__ import annotations

import hashlib
import io
import math
import os
from pathlib import Path
from typing import Any, Iterable, Protocol

from .artifact import AdapterIdentity
from .contracts import InferenceRequest, Source, utf16_length, utf16_offset
from .errors import AdapterError


def _integer(name: str, fallback: int, minimum: int, maximum: int) -> int:
    raw = os.environ.get(name, str(fallback))
    if not raw.isdecimal():
        raise AdapterError("CONFIG_INVALID:" + name, 503)
    value = int(raw)
    if value < minimum or value > maximum:
        raise AdapterError("CONFIG_INVALID:" + name, 503)
    return value


def _source_key(source: Source) -> str:
    material = f"{source.document_version_id}\0{source.page}\0{source.source_digest}".encode("utf-8")
    return hashlib.sha256(material).hexdigest()[:24]


def _unknown(prefix: str, source: Source, reason: str) -> dict[str, str]:
    return {"field": f"{prefix}.{_source_key(source)}", "reasonCode": reason}


def _claim(
    claim_id: str,
    value: object,
    certainty: str,
    anchor: dict[str, object],
) -> dict[str, object]:
    return {
        "claimId": claim_id,
        "value": value,
        "certainty": certainty,
        "sourceAnchors": [anchor],
    }


class SpecialistEngine(Protocol):
    def ready(self) -> bool: ...
    def infer(self, request: InferenceRequest) -> dict[str, object]: ...


class OcrPipeline(Protocol):
    def predict(self, image: object, **kwargs: object) -> Iterable[object]: ...


def create_local_paddle_ocr_vl(model_path: Path) -> OcrPipeline:
    layout_path = model_path / "layout"
    vl_path = model_path / "vl"
    if not layout_path.is_dir() or not vl_path.is_dir():
        raise AdapterError("OCR_COMPONENT_ARTIFACTS_MISSING", 503)
    try:
        from paddleocr import PaddleOCRVL
    except ImportError as error:
        raise AdapterError("OCR_RUNTIME_UNAVAILABLE", 503) from error
    try:
        return PaddleOCRVL(
            pipeline_version="v1.6",
            layout_detection_model_dir=str(layout_path),
            vl_rec_model_dir=str(vl_path),
            vl_rec_backend="native",
            use_doc_orientation_classify=False,
            use_doc_unwarping=False,
            use_chart_recognition=False,
            use_seal_recognition=False,
            use_queues=False,
            device="cpu",
            enable_mkldnn=False,
        )
    except Exception as error:
        raise AdapterError("OCR_MODEL_LOAD_FAILED", 503) from error


def _json_result(value: object) -> dict[str, object]:
    result = getattr(value, "json", value)
    if callable(result):
        result = result()
    if not isinstance(result, dict):
        raise AdapterError("OCR_RESULT_INVALID", 502)
    nested = result.get("res")
    return nested if isinstance(nested, dict) else result


def _bbox(value: object, image_width: int, image_height: int) -> dict[str, float]:
    if hasattr(value, "tolist"):
        value = value.tolist()
    if not isinstance(value, (list, tuple)) or len(value) != 4:
        raise AdapterError("OCR_RESULT_INVALID", 502)
    try:
        x1, y1, x2, y2 = (float(item) for item in value)
    except (TypeError, ValueError) as error:
        raise AdapterError("OCR_RESULT_INVALID", 502) from error
    if not all(math.isfinite(item) for item in (x1, y1, x2, y2)) or x2 <= x1 or y2 <= y1:
        raise AdapterError("OCR_RESULT_INVALID", 502)
    x1 = max(0.0, min(float(image_width), x1))
    y1 = max(0.0, min(float(image_height), y1))
    x2 = max(0.0, min(float(image_width), x2))
    y2 = max(0.0, min(float(image_height), y2))
    if x2 <= x1 or y2 <= y1:
        raise AdapterError("OCR_RESULT_INVALID", 502)
    x = round(x1 / image_width, 8)
    y = round(y1 / image_height, 8)
    width = min(round((x2 - x1) / image_width, 8), round(1 - x, 8))
    height = min(round((y2 - y1) / image_height, 8), round(1 - y, 8))
    if width <= 0 or height <= 0:
        raise AdapterError("OCR_RESULT_INVALID", 502)
    return {"x": x, "y": y, "width": width, "height": height}


class PaddleOcrVlEngine:
    ALLOWED_MEDIA_TYPES = {"image/png", "image/jpeg", "image/webp", "image/tiff"}

    def __init__(self, identity: AdapterIdentity, pipeline: OcrPipeline | None = None) -> None:
        self.identity = identity
        self.maximum_pixels = _integer("AZYLGO_OCR_MAX_PIXELS", 80_000_000, 1_000_000, 200_000_000)
        if pipeline is None:
            pipeline = create_local_paddle_ocr_vl(identity.model_path)
        self.pipeline = pipeline

    def ready(self) -> bool:
        return self.pipeline is not None

    def _decode_image(self, source: Source) -> tuple[object, int, int]:
        if source.bytes_value is None or source.media_type not in self.ALLOWED_MEDIA_TYPES:
            raise AdapterError("OCR_SOURCE_TYPE_UNSUPPORTED")
        try:
            from PIL import Image
            import numpy
            Image.MAX_IMAGE_PIXELS = self.maximum_pixels
            with Image.open(io.BytesIO(source.bytes_value)) as opened:
                opened.verify()
            with Image.open(io.BytesIO(source.bytes_value)) as opened:
                width, height = opened.size
                if width < 1 or height < 1 or width * height > self.maximum_pixels:
                    raise AdapterError("OCR_SOURCE_TOO_LARGE", 413)
                image = numpy.asarray(opened.convert("RGB"))
        except AdapterError:
            raise
        except Exception as error:
            raise AdapterError("OCR_SOURCE_INVALID") from error
        return image, width, height

    def infer(self, request: InferenceRequest) -> dict[str, object]:
        claims: list[dict[str, object]] = []
        unknowns: list[dict[str, str]] = []
        for source in request.sources:
            request.ensure_before_deadline()
            key = _source_key(source)
            if source.text is not None:
                if source.text:
                    claims.append(_claim(
                        f"ocr.text.{key}",
                        {"kind": "ocr-text", "text": source.text},
                        "observed",
                        source.text_anchor(start=0, end=utf16_length(source.text)),
                    ))
                else:
                    unknowns.append(_unknown("ocr.page", source, "illegible"))
                continue
            image, width, height = self._decode_image(source)
            try:
                request.ensure_before_deadline()
                results = list(self.pipeline.predict(
                    image,
                    use_doc_orientation_classify=False,
                    use_doc_unwarping=False,
                    use_layout_detection=True,
                    use_chart_recognition=False,
                    use_seal_recognition=False,
                    # The optional nested-image OCR path has additional implicit
                    # model dependencies. Keep it disabled until those artifacts
                    # are explicitly pinned and represented in the active lock.
                    use_ocr_for_image_block=False,
                ))
                request.ensure_before_deadline()
            except AdapterError:
                raise
            except Exception as error:
                raise AdapterError("OCR_INFERENCE_FAILED", 503) from error
            page_claims = 0
            for result_index, result in enumerate(results):
                blocks = _json_result(result).get("parsing_res_list")
                if not isinstance(blocks, list):
                    raise AdapterError("OCR_RESULT_INVALID", 502)
                for index, block in enumerate(blocks):
                    if not isinstance(block, dict):
                        raise AdapterError("OCR_RESULT_INVALID", 502)
                    content = block.get("block_content")
                    label = block.get("block_label")
                    if not isinstance(content, str) or not content.strip():
                        continue
                    if not isinstance(label, str) or not label or len(label) > 80:
                        label = "unknown"
                    region = _bbox(block.get("block_bbox"), width, height)
                    # Keep every claim comfortably below the outer 256 KiB value limit.
                    for part_index, offset in enumerate(range(0, len(content), 180_000)):
                        part = content[offset:offset + 180_000]
                        claims.append(_claim(
                            f"ocr.block.{key}.{result_index}.{index}.{part_index}",
                            {
                                "kind": "ocr-block",
                                "label": label,
                                "text": part,
                                "order": block.get("block_order") if isinstance(block.get("block_order"), int) else index,
                            },
                            "observed",
                            source.region_anchor(**region),
                        ))
                        page_claims += 1
            if page_claims == 0:
                unknowns.append(_unknown("ocr.page", source, "illegible"))
        return {"claims": claims, "unknowns": unknowns}


class TranslationBackend(Protocol):
    def supports_target(self, language: str) -> bool: ...
    def translate(self, text: str, target_language: str) -> str: ...


class TransformersMadladBackend:
    def __init__(self, model_path: Path) -> None:
        try:
            import torch
            from transformers import AutoModelForSeq2SeqLM, AutoTokenizer
            self.torch = torch
            self.tokenizer = AutoTokenizer.from_pretrained(
                str(model_path), local_files_only=True, trust_remote_code=False,
            )
            self.model = AutoModelForSeq2SeqLM.from_pretrained(
                str(model_path), local_files_only=True, trust_remote_code=False, use_safetensors=True,
            )
            self.model.to("cpu")
            self.model.eval()
            for parameter in self.model.parameters():
                parameter.requires_grad_(False)
        except Exception as error:
            raise AdapterError("TRANSLATION_MODEL_LOAD_FAILED", 503) from error
        self.maximum_input_tokens = _integer("AZYLGO_TRANSLATION_MAX_INPUT_TOKENS", 4096, 128, 32768)
        self.maximum_output_tokens = _integer("AZYLGO_TRANSLATION_MAX_OUTPUT_TOKENS", 4096, 128, 32768)

    def ready(self) -> bool:
        return self.model is not None and self.tokenizer is not None

    def supports_target(self, language: str) -> bool:
        token = f"<2{language}>"
        token_id = self.tokenizer.convert_tokens_to_ids(token)
        return token_id is not None and token_id != self.tokenizer.unk_token_id

    def translate(self, text: str, target_language: str) -> str:
        tagged = f"<2{target_language}> {text}"
        encoded = self.tokenizer(tagged, return_tensors="pt", truncation=False)
        input_tokens = int(encoded["input_ids"].shape[-1])
        if input_tokens > self.maximum_input_tokens:
            raise AdapterError("TRANSLATION_SOURCE_TOO_LONG")
        # Keep malformed or low-confidence generations from consuming the full
        # document-sized ceiling for a short source. MADLAD normally emits EOS,
        # but the ceiling must remain proportional when it does not.
        output_tokens = min(self.maximum_output_tokens, max(128, input_tokens * 2 + 32))
        encoded = {key: value.to("cpu") for key, value in encoded.items()}
        try:
            with self.torch.inference_mode():
                output = self.model.generate(
                    **encoded,
                    do_sample=False,
                    num_beams=1,
                    max_new_tokens=output_tokens,
                )
            eos_token_id = self.tokenizer.eos_token_id
            accepted_eos = {eos_token_id} if isinstance(eos_token_id, int) else set(eos_token_id or [])
            if not accepted_eos or int(output[0][-1]) not in accepted_eos:
                raise AdapterError("TRANSLATION_OUTPUT_TRUNCATED")
            return self.tokenizer.decode(output[0], skip_special_tokens=True).strip()
        except AdapterError:
            raise
        except Exception as error:
            raise AdapterError("TRANSLATION_INFERENCE_FAILED", 503) from error


def _primary_language(language: str) -> str:
    return language.split("-", 1)[0].lower()


class MadladTranslationEngine:
    def __init__(self, identity: AdapterIdentity, backend: TranslationBackend | None = None) -> None:
        self.identity = identity
        self.backend = backend or TransformersMadladBackend(identity.model_path)
        self.maximum_source_characters = _integer("AZYLGO_TRANSLATION_MAX_SOURCE_CHARACTERS", 200_000, 1000, 1_000_000)

    def ready(self) -> bool:
        probe = getattr(self.backend, "ready", None)
        return bool(probe()) if callable(probe) else self.backend is not None

    def infer(self, request: InferenceRequest) -> dict[str, object]:
        assert request.target_language is not None
        target = _primary_language(request.target_language)
        if not self.backend.supports_target(target):
            return {
                "claims": [],
                "unknowns": [_unknown("translation", source, "unsupported-language") for source in request.sources],
            }
        claims: list[dict[str, object]] = []
        unknowns: list[dict[str, str]] = []
        for source in request.sources:
            request.ensure_before_deadline()
            if source.text is None or not source.text.strip():
                unknowns.append(_unknown("translation", source, "not-in-source"))
                continue
            if len(source.text) > self.maximum_source_characters:
                unknowns.append(_unknown("translation", source, "ambiguous"))
                continue
            try:
                request.ensure_before_deadline()
                translated = self.backend.translate(source.text, target)
                request.ensure_before_deadline()
            except AdapterError as error:
                if error.code in {"TRANSLATION_SOURCE_TOO_LONG", "TRANSLATION_OUTPUT_TRUNCATED"}:
                    unknowns.append(_unknown("translation", source, "ambiguous"))
                    continue
                raise
            if not translated:
                unknowns.append(_unknown("translation", source, "ambiguous"))
                continue
            key = _source_key(source)
            claims.append(_claim(
                f"translation.{key}",
                {
                    "kind": "translation",
                    "targetLanguage": request.target_language,
                    "text": translated,
                },
                "inferred",
                source.text_anchor(start=0, end=utf16_length(source.text)),
            ))
        return {"claims": claims, "unknowns": unknowns}


class EmbeddingBackend(Protocol):
    def similarities(self, query: str, texts: list[str]) -> list[float]: ...


class SentenceTransformersBackend:
    def __init__(self, model_path: Path) -> None:
        try:
            import numpy
            from sentence_transformers import SentenceTransformer
            self.numpy = numpy
            self.model = SentenceTransformer(
                str(model_path),
                device="cpu",
                trust_remote_code=False,
                local_files_only=True,
            )
        except Exception as error:
            raise AdapterError("RETRIEVAL_MODEL_LOAD_FAILED", 503) from error
        self.batch_size = _integer("AZYLGO_RETRIEVAL_BATCH_SIZE", 16, 1, 256)

    def ready(self) -> bool:
        return self.model is not None

    def similarities(self, query: str, texts: list[str]) -> list[float]:
        try:
            embeddings = self.model.encode(
                [query, *texts],
                batch_size=self.batch_size,
                show_progress_bar=False,
                convert_to_numpy=True,
                normalize_embeddings=True,
            )
            scores = self.numpy.asarray(embeddings[1:]) @ self.numpy.asarray(embeddings[0])
            return [float(value) for value in scores.tolist()]
        except Exception as error:
            raise AdapterError("RETRIEVAL_INFERENCE_FAILED", 503) from error


def text_chunks(text: str, maximum_characters: int, overlap_characters: int) -> list[tuple[int, int, str]]:
    if not text:
        return []
    chunks: list[tuple[int, int, str]] = []
    start = 0
    while start < len(text):
        hard_end = min(len(text), start + maximum_characters)
        end = hard_end
        if hard_end < len(text):
            boundary = max(text.rfind("\n", start + maximum_characters // 2, hard_end),
                           text.rfind(" ", start + maximum_characters // 2, hard_end))
            if boundary > start:
                end = boundary
        content_start = start
        content_end = end
        while content_start < content_end and text[content_start].isspace():
            content_start += 1
        while content_end > content_start and text[content_end - 1].isspace():
            content_end -= 1
        if content_end > content_start:
            chunks.append((content_start, content_end, text[content_start:content_end]))
        if end >= len(text):
            break
        next_start = max(start + 1, end - overlap_characters)
        start = next_start
    return chunks


class BgeRetrievalEngine:
    def __init__(self, identity: AdapterIdentity, backend: EmbeddingBackend | None = None) -> None:
        self.identity = identity
        self.backend = backend or SentenceTransformersBackend(identity.model_path)
        self.maximum_chunk_characters = _integer("AZYLGO_RETRIEVAL_CHUNK_CHARACTERS", 1600, 200, 8000)
        self.overlap_characters = _integer("AZYLGO_RETRIEVAL_CHUNK_OVERLAP", 200, 0, 2000)
        if self.overlap_characters >= self.maximum_chunk_characters:
            raise AdapterError("CONFIG_INVALID:AZYLGO_RETRIEVAL_CHUNK_OVERLAP", 503)
        self.maximum_chunks = _integer("AZYLGO_RETRIEVAL_MAX_CHUNKS", 5000, 1, 20_000)
        self.top_k = _integer("AZYLGO_RETRIEVAL_TOP_K", 10, 1, 100)

    def ready(self) -> bool:
        probe = getattr(self.backend, "ready", None)
        return bool(probe()) if callable(probe) else self.backend is not None

    def infer(self, request: InferenceRequest) -> dict[str, object]:
        query = request.task["query"]
        candidates: list[tuple[Source, int, int, str]] = []
        unknowns: list[dict[str, str]] = []
        for source in request.sources:
            request.ensure_before_deadline()
            if source.text is None or not source.text.strip():
                unknowns.append(_unknown("retrieval.source", source, "not-in-source"))
                continue
            for start, end, text in text_chunks(
                source.text, self.maximum_chunk_characters, self.overlap_characters,
            ):
                candidates.append((source, start, end, text))
                if len(candidates) > self.maximum_chunks:
                    raise AdapterError("RETRIEVAL_CORPUS_TOO_LARGE", 413)
        if not candidates:
            return {"claims": [], "unknowns": unknowns}
        request.ensure_before_deadline()
        scores = self.backend.similarities(query, [candidate[3] for candidate in candidates])
        request.ensure_before_deadline()
        if len(scores) != len(candidates) or any(not math.isfinite(score) for score in scores):
            raise AdapterError("RETRIEVAL_RESULT_INVALID", 502)
        ranked = sorted(range(len(candidates)), key=lambda index: (-scores[index], index))[:self.top_k]
        claims: list[dict[str, object]] = []
        for rank, index in enumerate(ranked, 1):
            source, start, end, text = candidates[index]
            claims.append(_claim(
                f"retrieval.hit.{rank}",
                {"kind": "retrieval-hit", "score": round(scores[index], 8), "text": text},
                "inferred",
                source.text_anchor(
                    start=utf16_offset(source.text or "", start),
                    end=utf16_offset(source.text or "", end),
                ),
            ))
        return {"claims": claims, "unknowns": unknowns}


def build_engine(identity: AdapterIdentity) -> SpecialistEngine:
    if identity.role == "ocr-layout":
        return PaddleOcrVlEngine(identity)
    if identity.role == "document-translation":
        return MadladTranslationEngine(identity)
    if identity.role == "multilingual-retrieval":
        return BgeRetrievalEngine(identity)
    raise AdapterError("MODEL_ROLE_NOT_ALLOWED", 503)
