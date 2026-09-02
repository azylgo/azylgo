import { canonicalJson, sha256Digest } from "./canonical.mjs";
import { RuntimeError } from "./errors.mjs";

const JOB_ID = /^[A-Za-z0-9_-]{20,120}$/;
const DIGEST = /^sha256:[a-f0-9]{64}$/;
const LANGUAGE = /^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*$/;
const OPERATIONS = new Set([
  "ocr-layout",
  "translate",
  "extract-facts",
  "detect-contradictions",
  "retrieve-law",
  "draft",
  "policy-classify",
]);
const CERTAINTY = new Set(["observed", "inferred", "uncertain"]);
const UNKNOWN_REASONS = new Set([
  "not-in-source",
  "ambiguous",
  "illegible",
  "conflicting-sources",
  "unsupported-language",
]);
const DOCUMENT_ANALYSIS_CLAIMS = new Set([
  "document.type", "document.title", "document.authority", "document.case_number", "document.date",
  "document.deadline_text", "document.summary", "document.missing_page_warnings",
  "document.important_dates", "document.warnings",
]);
const DOCUMENT_TYPES = new Set([
  "negative_decision", "positive_decision", "summons", "detention_order", "return_decision",
  "interview_protocol", "identity_document", "medical_document", "letter", "other", "unknown",
]);

function plainObject(value, code = "INVALID_REQUEST") {
  if (value === null || typeof value !== "object" || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype) {
    throw new RuntimeError(code, 422);
  }
  return value;
}

function exactKeys(value, allowed, code = "INVALID_REQUEST") {
  for (const key of Object.keys(value)) if (!allowed.has(key)) throw new RuntimeError(code, 422);
}

function stringValue(value, min, max, code = "INVALID_REQUEST") {
  if (typeof value !== "string" || value.length < min || value.length > max) throw new RuntimeError(code, 422);
  return value;
}

function exactTrimmedString(value, maximum) {
  if (typeof value !== "string" || value.length < 1 || value.length > maximum || value !== value.trim()) {
    throw new RuntimeError("INVALID_DOCUMENT_ANALYSIS_VALUE", 422);
  }
  return value;
}

function exactStringArray(value, maximumItems = 12, maximumLength = 500) {
  if (!Array.isArray(value) || value.length > maximumItems) {
    throw new RuntimeError("INVALID_DOCUMENT_ANALYSIS_VALUE", 422);
  }
  for (const item of value) exactTrimmedString(item, maximumLength);
}

function validateDocumentAnalysisValue(claimId, value) {
  if (!DOCUMENT_ANALYSIS_CLAIMS.has(claimId)) throw new RuntimeError("INVALID_DOCUMENT_ANALYSIS_CLAIM", 422);
  if (claimId === "document.type") {
    if (!DOCUMENT_TYPES.has(value)) throw new RuntimeError("INVALID_DOCUMENT_ANALYSIS_VALUE", 422);
    return;
  }
  if (claimId === "document.title" || claimId === "document.authority") return void exactTrimmedString(value, 300);
  if (claimId === "document.case_number") return void exactTrimmedString(value, 180);
  if (claimId === "document.deadline_text") return void exactTrimmedString(value, 1_000);
  if (claimId === "document.summary") return void exactTrimmedString(value, 4_000);
  if (claimId === "document.date") {
    const date = exactTrimmedString(value, 10);
    const timestamp = Date.parse(date + "T00:00:00Z");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(timestamp)
      || new Date(timestamp).toISOString().slice(0, 10) !== date) {
      throw new RuntimeError("INVALID_DOCUMENT_ANALYSIS_VALUE", 422);
    }
    return;
  }
  if (claimId === "document.missing_page_warnings" || claimId === "document.warnings") {
    exactStringArray(value);
    return;
  }
  if (!Array.isArray(value) || value.length > 20) throw new RuntimeError("INVALID_DOCUMENT_ANALYSIS_VALUE", 422);
  for (const item of value) {
    plainObject(item, "INVALID_DOCUMENT_ANALYSIS_VALUE");
    const keys = Object.keys(item).sort();
    if (keys.join("|") !== "date|label|sourceText") throw new RuntimeError("INVALID_DOCUMENT_ANALYSIS_VALUE", 422);
    exactTrimmedString(item.date, 40);
    exactTrimmedString(item.label, 180);
    exactTrimmedString(item.sourceText, 500);
  }
}

function digestValue(value, code = "INVALID_REQUEST") {
  if (typeof value !== "string" || !DIGEST.test(value)) throw new RuntimeError(code, 422);
  return value;
}

function languageValue(value) {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || !LANGUAGE.test(value)) throw new RuntimeError("INVALID_LANGUAGE", 422);
  return value;
}

export function validateJobRequest(input) {
  const value = plainObject(input);
  exactKeys(value, new Set([
    "schemaVersion", "jobId", "attemptId", "operation", "manifestId", "inputRef", "inputDigest",
    "idempotencyKey", "sourceLanguage", "targetLanguage",
  ]));
  if (value.schemaVersion !== "azylgo.private-ai.job.v1") throw new RuntimeError("UNSUPPORTED_JOB_SCHEMA", 422);
  if (typeof value.jobId !== "string" || !JOB_ID.test(value.jobId)) throw new RuntimeError("INVALID_JOB_ID", 422);
  if (typeof value.attemptId !== "string" || !JOB_ID.test(value.attemptId) || value.attemptId === value.jobId) {
    throw new RuntimeError("INVALID_ATTEMPT_ID", 422);
  }
  if (!OPERATIONS.has(value.operation)) throw new RuntimeError("INVALID_OPERATION", 422);
  stringValue(value.manifestId, 1, 160);
  if (value.inputRef !== "private://job-input/" + value.jobId) throw new RuntimeError("INVALID_INPUT_REFERENCE", 422);
  digestValue(value.inputDigest);
  stringValue(value.idempotencyKey, 20, 160, "IDEMPOTENCY_KEY_REQUIRED");
  languageValue(value.sourceLanguage);
  languageValue(value.targetLanguage);
  if (value.operation === "translate" && !value.targetLanguage) throw new RuntimeError("TARGET_LANGUAGE_REQUIRED", 422);
  return structuredClone(value);
}

function validateSource(source, seen) {
  plainObject(source, "INVALID_INPUT_BUNDLE");
  exactKeys(source, new Set([
    "documentVersionId", "page", "sourceDigest", "mediaType", "language", "direction", "text", "bytesBase64",
  ]), "INVALID_INPUT_BUNDLE");
  stringValue(source.documentVersionId, 1, 160, "INVALID_INPUT_BUNDLE");
  if (!Number.isSafeInteger(source.page) || source.page < 1 || source.page > 100000) {
    throw new RuntimeError("INVALID_INPUT_BUNDLE", 422);
  }
  digestValue(source.sourceDigest, "INVALID_INPUT_BUNDLE");
  stringValue(source.mediaType, 3, 160, "INVALID_INPUT_BUNDLE");
  languageValue(source.language);
  if (source.direction !== undefined && source.direction !== "ltr" && source.direction !== "rtl" && source.direction !== "auto") {
    throw new RuntimeError("INVALID_INPUT_BUNDLE", 422);
  }
  const hasText = typeof source.text === "string";
  const hasBytes = typeof source.bytesBase64 === "string";
  if (hasText === hasBytes) throw new RuntimeError("SOURCE_PAYLOAD_REQUIRED", 422);
  if (hasText) {
    if (source.text.length > 8_000_000) throw new RuntimeError("SOURCE_TOO_LARGE", 413);
    if (sha256Digest(Buffer.from(source.text, "utf8")) !== source.sourceDigest) {
      throw new RuntimeError("SOURCE_DIGEST_MISMATCH", 422);
    }
  }
  if (hasBytes) {
    if (source.bytesBase64.length > 128_000_000 || !/^[A-Za-z0-9+/]*={0,2}$/.test(source.bytesBase64)) {
      throw new RuntimeError("SOURCE_TOO_LARGE", 413);
    }
    const decoded = Buffer.from(source.bytesBase64, "base64");
    if (decoded.toString("base64") !== source.bytesBase64 || sha256Digest(decoded) !== source.sourceDigest) {
      throw new RuntimeError("SOURCE_DIGEST_MISMATCH", 422);
    }
  }
  const key = source.documentVersionId + "\u0000" + source.page + "\u0000" + source.sourceDigest;
  if (seen.has(key)) throw new RuntimeError("DUPLICATE_SOURCE", 422);
  seen.add(key);
  return key;
}

export function validateInputBundle(input) {
  const value = plainObject(input, "INVALID_INPUT_BUNDLE");
  exactKeys(value, new Set(["schemaVersion", "sources", "task"]), "INVALID_INPUT_BUNDLE");
  if (value.schemaVersion !== "azylgo.private-ai.input.v1") throw new RuntimeError("UNSUPPORTED_INPUT_SCHEMA", 422);
  if (!Array.isArray(value.sources) || value.sources.length < 1 || value.sources.length > 1000) {
    throw new RuntimeError("INVALID_INPUT_BUNDLE", 422);
  }
  const seen = new Set();
  for (const source of value.sources) validateSource(source, seen);
  if (value.task !== undefined) {
    plainObject(value.task, "INVALID_INPUT_BUNDLE");
    exactKeys(value.task, new Set(["field", "instructionsKey", "query", "jurisdiction", "asOf"]), "INVALID_INPUT_BUNDLE");
    for (const [key, item] of Object.entries(value.task)) stringValue(item, 1, key === "query" ? 20000 : 200, "INVALID_INPUT_BUNDLE");
  }
  if (Buffer.byteLength(canonicalJson(value)) > 192_000_000) throw new RuntimeError("INPUT_TOO_LARGE", 413);
  return structuredClone(value);
}

function sourceIndex(bundle) {
  const index = new Map();
  for (const source of bundle.sources) {
    index.set(source.documentVersionId + "\u0000" + source.page + "\u0000" + source.sourceDigest, source);
  }
  return index;
}

function validateAnchor(anchor, sources) {
  plainObject(anchor, "UNGROUNDED_MODEL_OUTPUT");
  exactKeys(anchor, new Set([
    "documentVersionId", "page", "sourceDigest", "textStart", "textEnd", "region",
  ]), "UNGROUNDED_MODEL_OUTPUT");
  stringValue(anchor.documentVersionId, 1, 160, "UNGROUNDED_MODEL_OUTPUT");
  if (!Number.isSafeInteger(anchor.page) || anchor.page < 1) throw new RuntimeError("UNGROUNDED_MODEL_OUTPUT", 422);
  digestValue(anchor.sourceDigest, "UNGROUNDED_MODEL_OUTPUT");
  const source = sources.get(anchor.documentVersionId + "\u0000" + anchor.page + "\u0000" + anchor.sourceDigest);
  if (!source) throw new RuntimeError("SOURCE_ANCHOR_NOT_IN_INPUT", 422);
  const hasText = anchor.textStart !== undefined || anchor.textEnd !== undefined;
  const hasRegion = anchor.region !== undefined;
  if (hasText === hasRegion) throw new RuntimeError("INVALID_SOURCE_ANCHOR", 422);
  if ((typeof source.text === "string" && !hasText) || (typeof source.bytesBase64 === "string" && !hasRegion)) {
    throw new RuntimeError("SOURCE_ANCHOR_MODALITY_MISMATCH", 422);
  }
  if (hasText) {
    if (!Number.isSafeInteger(anchor.textStart) || !Number.isSafeInteger(anchor.textEnd)
      || anchor.textStart < 0 || anchor.textEnd <= anchor.textStart) {
      throw new RuntimeError("INVALID_SOURCE_ANCHOR", 422);
    }
    if (typeof source.text !== "string" || anchor.textEnd > source.text.length) {
      throw new RuntimeError("SOURCE_ANCHOR_OUT_OF_RANGE", 422);
    }
  } else {
    plainObject(anchor.region, "INVALID_SOURCE_ANCHOR");
    exactKeys(anchor.region, new Set(["x", "y", "width", "height"]), "INVALID_SOURCE_ANCHOR");
    const { x, y, width, height } = anchor.region;
    for (const item of [x, y, width, height]) if (typeof item !== "number" || !Number.isFinite(item)) {
      throw new RuntimeError("INVALID_SOURCE_ANCHOR", 422);
    }
    if (x < 0 || y < 0 || width <= 0 || height <= 0 || x + width > 1 || y + height > 1) {
      throw new RuntimeError("SOURCE_ANCHOR_OUT_OF_RANGE", 422);
    }
  }
}

export function validateModelOutput(input, bundle) {
  const value = plainObject(input, "INVALID_MODEL_OUTPUT");
  exactKeys(value, new Set(["claims", "unknowns"]), "INVALID_MODEL_OUTPUT");
  if (!Array.isArray(value.claims) || value.claims.length > 5000) throw new RuntimeError("INVALID_MODEL_OUTPUT", 422);
  if (!Array.isArray(value.unknowns) || value.unknowns.length > 1000) throw new RuntimeError("INVALID_MODEL_OUTPUT", 422);
  const sources = sourceIndex(bundle);
  const documentAnalysis = bundle.task?.field === "document.analysis";
  const claimIds = new Set();
  for (const claim of value.claims) {
    plainObject(claim, "INVALID_MODEL_OUTPUT");
    exactKeys(claim, new Set(["claimId", "value", "certainty", "sourceAnchors"]), "INVALID_MODEL_OUTPUT");
    stringValue(claim.claimId, 1, 160, "INVALID_MODEL_OUTPUT");
    if (claimIds.has(claim.claimId)) throw new RuntimeError("DUPLICATE_CLAIM_ID", 422);
    claimIds.add(claim.claimId);
    if (documentAnalysis) validateDocumentAnalysisValue(claim.claimId, claim.value);
    if (!CERTAINTY.has(claim.certainty)) throw new RuntimeError("INVALID_MODEL_OUTPUT", 422);
    if (!Array.isArray(claim.sourceAnchors) || claim.sourceAnchors.length < 1 || claim.sourceAnchors.length > 100) {
      throw new RuntimeError("UNGROUNDED_MODEL_OUTPUT", 422);
    }
    if (Buffer.byteLength(canonicalJson(claim.value)) > 262_144) throw new RuntimeError("CLAIM_TOO_LARGE", 422);
    for (const anchor of claim.sourceAnchors) validateAnchor(anchor, sources);
  }
  const unknownFields = new Set();
  for (const unknown of value.unknowns) {
    plainObject(unknown, "INVALID_MODEL_OUTPUT");
    exactKeys(unknown, new Set(["field", "reasonCode"]), "INVALID_MODEL_OUTPUT");
    stringValue(unknown.field, 1, 160, "INVALID_MODEL_OUTPUT");
    if (documentAnalysis && (!DOCUMENT_ANALYSIS_CLAIMS.has(unknown.field) || claimIds.has(unknown.field))) {
      throw new RuntimeError("INVALID_DOCUMENT_ANALYSIS_UNKNOWN", 422);
    }
    if (!UNKNOWN_REASONS.has(unknown.reasonCode)) throw new RuntimeError("INVALID_MODEL_OUTPUT", 422);
    if (unknownFields.has(unknown.field)) throw new RuntimeError("DUPLICATE_UNKNOWN_FIELD", 422);
    unknownFields.add(unknown.field);
  }
  if (Buffer.byteLength(canonicalJson(value)) > 16_000_000) throw new RuntimeError("RESULT_TOO_LARGE", 422);
  return structuredClone(value);
}

export function buildGroundedResult(request, bundle, modelOutput) {
  const validated = validateModelOutput(modelOutput, bundle);
  const body = {
    schemaVersion: "azylgo.private-ai.result.v1",
    jobId: request.jobId,
    attemptId: request.attemptId,
    manifestId: request.manifestId,
    inputDigest: request.inputDigest,
    claims: validated.claims,
    unknowns: validated.unknowns,
  };
  return { ...body, resultDigest: sha256Digest(body) };
}

export function validateGroundedResultEnvelope(result, request, bundle) {
  const value = plainObject(result, "INVALID_RESULT_ENVELOPE");
  exactKeys(value, new Set([
    "schemaVersion", "jobId", "attemptId", "manifestId", "inputDigest", "claims", "unknowns", "resultDigest",
  ]), "INVALID_RESULT_ENVELOPE");
  if (value.schemaVersion !== "azylgo.private-ai.result.v1" || value.jobId !== request.jobId
    || value.attemptId !== request.attemptId || value.manifestId !== request.manifestId
    || value.inputDigest !== request.inputDigest) {
    throw new RuntimeError("RESULT_BINDING_MISMATCH", 422);
  }
  const modelOutput = validateModelOutput({ claims: value.claims, unknowns: value.unknowns }, bundle);
  const expected = buildGroundedResult(request, bundle, modelOutput);
  if (value.resultDigest !== expected.resultDigest) throw new RuntimeError("RESULT_DIGEST_MISMATCH", 422);
  return structuredClone(value);
}

export const runtimeContract = Object.freeze({
  operations: Object.freeze([...OPERATIONS]),
  digestPattern: DIGEST,
  jobIdPattern: JOB_ID,
});
