"""Strict internal inference request and grounded-output contracts."""

from __future__ import annotations

import base64
import binascii
import hashlib
import json
import math
import re
import time
from dataclasses import dataclass
from typing import Any, Mapping

from .artifact import AdapterIdentity, canonical_json
from .errors import AdapterError


DIGEST = re.compile(r"^sha256:[a-f0-9]{64}$")
LANGUAGE = re.compile(r"^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*$")
CLAIM_ID = re.compile(r"^[a-z][a-z0-9_.:-]{0,119}$")
CERTAINTIES = {"observed", "inferred", "uncertain"}
UNKNOWN_REASONS = {"not-in-source", "ambiguous", "illegible", "conflicting-sources", "unsupported-language"}
SOURCE_KEYS = {"documentVersionId", "page", "sourceDigest", "mediaType", "language", "direction", "text", "bytesBase64"}
TASK_KEYS = {"field", "instructionsKey", "query", "jurisdiction", "asOf"}


@dataclass(frozen=True)
class Source:
    document_version_id: str
    page: int
    source_digest: str
    media_type: str
    language: str | None
    direction: str | None
    text: str | None
    bytes_value: bytes | None

    def region_anchor(self, *, x: float, y: float, width: float, height: float) -> dict[str, object]:
        return {
            "documentVersionId": self.document_version_id,
            "page": self.page,
            "sourceDigest": self.source_digest,
            "region": {"x": x, "y": y, "width": width, "height": height},
        }

    def text_anchor(self, *, start: int, end: int) -> dict[str, object]:
        return {
            "documentVersionId": self.document_version_id,
            "page": self.page,
            "sourceDigest": self.source_digest,
            "textStart": start,
            "textEnd": end,
        }


@dataclass(frozen=True)
class InferenceRequest:
    operation: str
    model_id: str
    model_revision: str
    source_language: str | None
    target_language: str | None
    sources: tuple[Source, ...]
    task: Mapping[str, str]
    deadline_unix_ms: int | None = None

    def ensure_before_deadline(self) -> None:
        if self.deadline_unix_ms is not None and time.time_ns() // 1_000_000 >= self.deadline_unix_ms:
            raise AdapterError("JOB_DEADLINE_EXCEEDED", 504)


def utf16_length(value: str) -> int:
    """Return the offset unit used by JavaScript String.length and the outer contract."""
    return len(value.encode("utf-16-le")) // 2


def utf16_offset(value: str, codepoint_offset: int) -> int:
    return utf16_length(value[:codepoint_offset])


def _object(value: object, code: str = "INVALID_INFERENCE_REQUEST") -> dict[str, Any]:
    if not isinstance(value, dict):
        raise AdapterError(code)
    return value


def _exact_keys(value: Mapping[str, object], required: set[str], optional: set[str], code: str) -> None:
    keys = set(value)
    if not required.issubset(keys) or not keys.issubset(required | optional):
        raise AdapterError(code)


def _string(value: object, minimum: int, maximum: int, code: str) -> str:
    if not isinstance(value, str) or len(value) < minimum or len(value) > maximum:
        raise AdapterError(code)
    return value


def _language(value: object, code: str = "INVALID_LANGUAGE") -> str:
    text = _string(value, 2, 80, code)
    if not LANGUAGE.fullmatch(text):
        raise AdapterError(code)
    return text


def _decode_source(value: object) -> Source:
    source = _object(value)
    if not set(source).issubset(SOURCE_KEYS):
        raise AdapterError("INVALID_INFERENCE_INPUT")
    required = {"documentVersionId", "page", "sourceDigest", "mediaType"}
    if not required.issubset(source):
        raise AdapterError("INVALID_INFERENCE_INPUT")
    document_version_id = _string(source["documentVersionId"], 1, 160, "INVALID_INFERENCE_INPUT")
    page = source["page"]
    if not isinstance(page, int) or isinstance(page, bool) or page < 1 or page > 100_000:
        raise AdapterError("INVALID_INFERENCE_INPUT")
    source_digest = _string(source["sourceDigest"], 71, 71, "INVALID_INFERENCE_INPUT")
    if not DIGEST.fullmatch(source_digest):
        raise AdapterError("INVALID_INFERENCE_INPUT")
    media_type = _string(source["mediaType"], 3, 160, "INVALID_INFERENCE_INPUT").lower()
    language = _language(source["language"]) if "language" in source else None
    direction = source.get("direction")
    if direction is not None and direction not in {"ltr", "rtl", "auto"}:
        raise AdapterError("INVALID_INFERENCE_INPUT")
    has_text = isinstance(source.get("text"), str)
    has_bytes = isinstance(source.get("bytesBase64"), str)
    if has_text == has_bytes:
        raise AdapterError("SOURCE_PAYLOAD_REQUIRED")
    text: str | None = None
    bytes_value: bytes | None = None
    if has_text:
        text = source["text"]
        if len(text) > 8_000_000:
            raise AdapterError("SOURCE_TOO_LARGE", 413)
        digest = hashlib.sha256(text.encode("utf-8")).hexdigest()
    else:
        encoded = source["bytesBase64"]
        if len(encoded) > 128_000_000:
            raise AdapterError("SOURCE_TOO_LARGE", 413)
        try:
            bytes_value = base64.b64decode(encoded, validate=True)
        except (ValueError, binascii.Error) as error:
            raise AdapterError("INVALID_INFERENCE_INPUT") from error
        if base64.b64encode(bytes_value).decode("ascii") != encoded:
            raise AdapterError("INVALID_INFERENCE_INPUT")
        digest = hashlib.sha256(bytes_value).hexdigest()
    if not source_digest.endswith(digest):
        raise AdapterError("SOURCE_DIGEST_MISMATCH")
    return Source(
        document_version_id=document_version_id,
        page=page,
        source_digest=source_digest,
        media_type=media_type,
        language=language,
        direction=direction if isinstance(direction, str) else None,
        text=text,
        bytes_value=bytes_value,
    )


def validate_inference_request(value: object, identity: AdapterIdentity) -> InferenceRequest:
    request = _object(value)
    _exact_keys(
        request,
        {"schemaVersion", "operation", "modelId", "modelRevision", "input"},
        {"sourceLanguage", "targetLanguage"},
        "INVALID_INFERENCE_REQUEST",
    )
    if request["schemaVersion"] != "azylgo.private-ai.internal-inference.v1":
        raise AdapterError("UNSUPPORTED_INFERENCE_SCHEMA")
    if request["operation"] != identity.operation:
        raise AdapterError("OPERATION_NOT_ALLOWED")
    if request["modelId"] != identity.model_id or request["modelRevision"] != identity.revision:
        raise AdapterError("MODEL_IDENTITY_MISMATCH", 409)
    source_language = _language(request["sourceLanguage"]) if "sourceLanguage" in request else None
    target_language = _language(request["targetLanguage"]) if "targetLanguage" in request else None
    if identity.operation == "translate" and target_language is None:
        raise AdapterError("TARGET_LANGUAGE_REQUIRED")
    bundle = _object(request["input"], "INVALID_INFERENCE_INPUT")
    _exact_keys(bundle, {"schemaVersion", "sources"}, {"task"}, "INVALID_INFERENCE_INPUT")
    if bundle["schemaVersion"] != "azylgo.private-ai.input.v1":
        raise AdapterError("UNSUPPORTED_INPUT_SCHEMA")
    raw_sources = bundle["sources"]
    if not isinstance(raw_sources, list) or not raw_sources or len(raw_sources) > 1000:
        raise AdapterError("INVALID_INFERENCE_INPUT")
    sources = tuple(_decode_source(source) for source in raw_sources)
    source_keys = {(source.document_version_id, source.page, source.source_digest) for source in sources}
    if len(source_keys) != len(sources):
        raise AdapterError("DUPLICATE_SOURCE")
    task: dict[str, str] = {}
    if "task" in bundle:
        raw_task = _object(bundle["task"], "INVALID_INFERENCE_INPUT")
        if not set(raw_task).issubset(TASK_KEYS):
            raise AdapterError("INVALID_INFERENCE_INPUT")
        for key, raw in raw_task.items():
            task[key] = _string(raw, 1, 20_000 if key == "query" else 200, "INVALID_INFERENCE_INPUT")
    if identity.operation == "retrieve-law" and "query" not in task:
        raise AdapterError("RETRIEVAL_QUERY_REQUIRED")
    return InferenceRequest(
        operation=identity.operation,
        model_id=identity.model_id,
        model_revision=identity.revision,
        source_language=source_language,
        target_language=target_language,
        sources=sources,
        task=task,
    )


def _validate_anchor(value: object, sources: Mapping[tuple[str, int, str], Source]) -> None:
    anchor = _object(value, "UNGROUNDED_MODEL_OUTPUT")
    base = {"documentVersionId", "page", "sourceDigest"}
    if not base.issubset(anchor) or not set(anchor).issubset(base | {"textStart", "textEnd", "region"}):
        raise AdapterError("UNGROUNDED_MODEL_OUTPUT")
    document_version_id = anchor["documentVersionId"]
    page = anchor["page"]
    source_digest = anchor["sourceDigest"]
    if (
        not isinstance(document_version_id, str)
        or not document_version_id
        or len(document_version_id) > 160
        or not isinstance(page, int)
        or isinstance(page, bool)
        or page < 1
        or not isinstance(source_digest, str)
        or not DIGEST.fullmatch(source_digest)
    ):
        raise AdapterError("UNGROUNDED_MODEL_OUTPUT")
    key = (document_version_id, page, source_digest)
    source = sources.get(key)
    if source is None:
        raise AdapterError("SOURCE_ANCHOR_NOT_IN_INPUT")
    has_text = "textStart" in anchor or "textEnd" in anchor
    has_region = "region" in anchor
    if has_text == has_region:
        raise AdapterError("INVALID_SOURCE_ANCHOR")
    if has_text:
        start = anchor.get("textStart")
        end = anchor.get("textEnd")
        if (
            source.text is None
            or not isinstance(start, int)
            or isinstance(start, bool)
            or not isinstance(end, int)
            or isinstance(end, bool)
            or start < 0
            or end <= start
            or end > utf16_length(source.text)
        ):
            raise AdapterError("SOURCE_ANCHOR_OUT_OF_RANGE")
        return
    region = _object(anchor["region"], "INVALID_SOURCE_ANCHOR")
    if set(region) != {"x", "y", "width", "height"}:
        raise AdapterError("INVALID_SOURCE_ANCHOR")
    coordinates = [region[key] for key in ("x", "y", "width", "height")]
    if any(isinstance(item, bool) or not isinstance(item, (int, float)) or not math.isfinite(item) for item in coordinates):
        raise AdapterError("INVALID_SOURCE_ANCHOR")
    x, y, width, height = (float(item) for item in coordinates)
    if x < 0 or y < 0 or width <= 0 or height <= 0 or x + width > 1.000000001 or y + height > 1.000000001:
        raise AdapterError("SOURCE_ANCHOR_OUT_OF_RANGE")


def validate_output(value: object, request: InferenceRequest) -> dict[str, object]:
    output = _object(value, "INVALID_MODEL_OUTPUT")
    if set(output) != {"claims", "unknowns"}:
        raise AdapterError("INVALID_MODEL_OUTPUT")
    claims = output["claims"]
    unknowns = output["unknowns"]
    if not isinstance(claims, list) or len(claims) > 5000 or not isinstance(unknowns, list) or len(unknowns) > 1000:
        raise AdapterError("INVALID_MODEL_OUTPUT")
    sources = {(source.document_version_id, source.page, source.source_digest): source for source in request.sources}
    claim_ids: set[str] = set()
    for raw_claim in claims:
        claim = _object(raw_claim, "INVALID_MODEL_OUTPUT")
        if set(claim) != {"claimId", "value", "certainty", "sourceAnchors"}:
            raise AdapterError("INVALID_MODEL_OUTPUT")
        claim_id = claim["claimId"]
        if not isinstance(claim_id, str) or not CLAIM_ID.fullmatch(claim_id) or claim_id in claim_ids:
            raise AdapterError("INVALID_MODEL_OUTPUT")
        claim_ids.add(claim_id)
        if claim["certainty"] not in CERTAINTIES:
            raise AdapterError("INVALID_MODEL_OUTPUT")
        anchors = claim["sourceAnchors"]
        if not isinstance(anchors, list) or not anchors or len(anchors) > 100:
            raise AdapterError("UNGROUNDED_MODEL_OUTPUT")
        for anchor in anchors:
            _validate_anchor(anchor, sources)
        try:
            value_bytes = canonical_json(claim["value"]).encode("utf-8")
        except (TypeError, ValueError) as error:
            raise AdapterError("INVALID_MODEL_OUTPUT") from error
        if len(value_bytes) > 262_144:
            raise AdapterError("CLAIM_TOO_LARGE")
    fields: set[str] = set()
    for raw_unknown in unknowns:
        unknown = _object(raw_unknown, "INVALID_MODEL_OUTPUT")
        if set(unknown) != {"field", "reasonCode"}:
            raise AdapterError("INVALID_MODEL_OUTPUT")
        field = unknown["field"]
        if (
            not isinstance(field, str)
            or not CLAIM_ID.fullmatch(field)
            or field in fields
            or unknown["reasonCode"] not in UNKNOWN_REASONS
        ):
            raise AdapterError("INVALID_MODEL_OUTPUT")
        fields.add(field)
    if len(canonical_json(output).encode("utf-8")) > 16_000_000:
        raise AdapterError("RESULT_TOO_LARGE")
    return json.loads(canonical_json(output))
