import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { isIP } from "node:net";
import { canonicalJson, sha256Digest } from "../../runtime/src/canonical.mjs";

const SHA256 = /^(?:sha256:)?[a-f0-9]{64}$/;
const OPAQUE_ID = /^[A-Za-z0-9_-]{20,120}$/;
const LANGUAGE = /^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*$/;
const IMAGE = /^[^\s/@]+(?:\/[^\s/@]+)*@sha256:[a-f0-9]{64}$/;
const QUALIFIED_JSON_GCS = /^gs:\/\/([a-z0-9][a-z0-9._-]+)\/([A-Za-z0-9._/-]+\.json)#[1-9][0-9]*$/;
const HARMONY_VOCAB_NAME = "o200k_base.tiktoken";
const HARMONY_VOCAB_SOURCE_URL = "https://openaipublic.blob.core.windows.net/encodings/o200k_base.tiktoken";
const HARMONY_VOCAB_SIZE_BYTES = 3_613_922;
const HARMONY_VOCAB_SHA256 = "446a9538cb6c348e3516120d7c08b09f57c36495e2acfffe59a5bf8b0cfb1a2d";
const HARMONY_VOCAB_TRANSPORT_SHA256 = "f0aa9360d18c71cedd7d63d2edbb507f6256e1a87701451a8fc93102a90e4f2f";
const REQUIRED_PRODUCT_LOCALES = Object.freeze([
  "pl", "en", "uk", "ru", "be", "fr", "ar", "fa-AF", "fa-IR", "ps", "ur", "so", "am",
]);
const REQUIRED_DEMAND_LANGUAGES = Object.freeze([
  "de", "es", "it", "tr", "ka", "tg", "ro", "om", "ti", "ckb", "kmr", "uz",
]);
const REQUIRED_ROLES = Object.freeze([
  "ocr-layout", "document-translation", "multilingual-retrieval", "structured-reasoning", "grounded-drafting",
]);
const IMAGE_KEYS = Object.freeze([
  "AZYLGO_RUNTIME_IMAGE", "AZYLGO_OCR_IMAGE", "AZYLGO_TRANSLATION_IMAGE",
  "AZYLGO_RETRIEVAL_IMAGE", "AZYLGO_GPU_SUPERVISOR_IMAGE",
]);
const CATEGORY_BY_ROLE = Object.freeze({
  "ocr-layout": "ocr-layout",
  "document-translation": "translation-faithfulness",
  "multilingual-retrieval": "cross-language-retrieval",
  "structured-reasoning": "structured-reasoning",
  "grounded-drafting": "grounded-polish-drafting",
});
const NO_EGRESS_PROBES = Object.freeze([
  "openai-api-https", "anthropic-api-https", "google-genai-https", "public-dns", "arbitrary-public-https",
]);
const RECOVERY_EXERCISES = Object.freeze([
  "queue-redelivery-same-attempt", "runtime-restart-fresh-attempt", "published-result-reack",
  "key-loss-fail-closed", "partial-processing-discard",
]);
const PLACEHOLDER = /(?:placeholder|to[_ -]?be[_ -]?(?:set|computed|provided)|todo|tbd|dummy|fake|unmeasured|not[_ -]?measured|example|n\/a)/i;
const PII_PATTERNS = Object.freeze([
  /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i,
  /\bPL\d{26}\b/i,
  /\b\d{11}\b/,
  /(?:^|\s)\+?\d[\d ()-]{7,}\d(?:$|\s)/,
]);

function fail(code) {
  const error = new Error(code);
  error.code = code;
  throw error;
}

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function exactKeys(value, expected, code) {
  if (!isObject(value) || canonicalJson(Object.keys(value).sort()) !== canonicalJson([...expected].sort())) fail(code);
}

function string(value, pattern, code) {
  if (typeof value !== "string" || !pattern.test(value)) fail(code);
  return value;
}

function integer(value, minimum, maximum, code) {
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) fail(code);
  return value;
}

function isoDate(value, code) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value)) fail(code);
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) fail(code);
  return timestamp;
}

function normalized(value) {
  return value.normalize("NFC").toLocaleLowerCase("und");
}

function digestCanonical(value) {
  return sha256Digest(canonicalJson(value));
}

function unlockedContent(value) {
  const copy = structuredClone(value);
  delete copy.contentSha256;
  return copy;
}

function assertContentLock(value, code) {
  if (value.contentSha256 !== digestCanonical(unlockedContent(value))) fail(code);
}

function ensureNoPlaceholders(value, code) {
  if (PLACEHOLDER.test(canonicalJson(value))) fail(code);
}

function ensureNoPii(value, code = "SYNTHETIC_CORPUS_PII_DETECTED") {
  const serialized = canonicalJson(value);
  if (PII_PATTERNS.some((pattern) => pattern.test(serialized))) fail(code);
}

export async function readJson(path) {
  let value;
  try { value = JSON.parse(await readFile(path, "utf8")); }
  catch (error) { throw Object.assign(new Error("JSON_FILE_INVALID"), { code: "JSON_FILE_INVALID", cause: error }); }
  return value;
}

export function validateLanguageRegistry(registry) {
  exactKeys(registry, [
    "schemaVersion", "registryId", "evidenceDate", "contentSha256", "productLocaleTags", "languages",
  ], "LANGUAGE_REGISTRY_SCHEMA_INVALID");
  if (registry.schemaVersion !== "azylgo.private-ai.eval-language-registry.v1"
    || !/^azylgo-private-ai-language-registry-\d{4}-\d{2}-\d{2}$/.test(registry.registryId)
    || !/^\d{4}-\d{2}-\d{2}$/.test(registry.evidenceDate)) fail("LANGUAGE_REGISTRY_IDENTITY_INVALID");
  assertContentLock(registry, "LANGUAGE_REGISTRY_DIGEST_MISMATCH");
  if (canonicalJson(registry.productLocaleTags) !== canonicalJson(REQUIRED_PRODUCT_LOCALES)) {
    fail("LANGUAGE_REGISTRY_PRODUCT_LOCALES_INVALID");
  }
  if (!Array.isArray(registry.languages) || registry.languages.length < REQUIRED_PRODUCT_LOCALES.length) {
    fail("LANGUAGE_REGISTRY_EMPTY");
  }
  const seen = new Set();
  for (const language of registry.languages) {
    exactKeys(language, [
      "tag", "englishName", "autonym", "direction", "iso6393", "productLocale", "productLocaleTag",
      "modelLanguageTags", "demandTier", "requiredEvaluationCategories", "ocrPriority",
    ], "LANGUAGE_REGISTRY_ENTRY_SCHEMA_INVALID");
    string(language.tag, LANGUAGE, "LANGUAGE_TAG_INVALID");
    if (seen.has(language.tag)) fail("LANGUAGE_TAG_DUPLICATE");
    seen.add(language.tag);
    if (typeof language.englishName !== "string" || !language.englishName
      || typeof language.autonym !== "string" || !language.autonym
      || !["ltr", "rtl"].includes(language.direction)
      || !/^[a-z]{3}$/.test(language.iso6393)
      || typeof language.productLocale !== "boolean"
      || (language.productLocale ? language.productLocaleTag !== language.tag : language.productLocaleTag !== null)
      || !Array.isArray(language.modelLanguageTags) || language.modelLanguageTags.length < 1
      || language.modelLanguageTags.some((tag) => typeof tag !== "string" || !LANGUAGE.test(tag))
      || !["product-blocking", "demand-priority", "owner-requested"].includes(language.demandTier)
      || canonicalJson(language.requiredEvaluationCategories) !== canonicalJson([
        "translation-faithfulness", "cross-language-retrieval",
      ]) || typeof language.ocrPriority !== "boolean") fail("LANGUAGE_REGISTRY_ENTRY_INVALID");
  }
  for (const tag of [...REQUIRED_PRODUCT_LOCALES, ...REQUIRED_DEMAND_LANGUAGES]) {
    if (!seen.has(tag)) fail("LANGUAGE_REGISTRY_REQUIRED_TAG_MISSING:" + tag);
  }
  const dari = registry.languages.find((entry) => entry.tag === "fa-AF");
  const persian = registry.languages.find((entry) => entry.tag === "fa-IR");
  if (dari?.iso6393 !== "prs" || persian?.iso6393 !== "pes" || dari.tag === persian.tag
    || !seen.has("ps") || !seen.has("so")) fail("LANGUAGE_REGISTRY_VARIANTS_COLLAPSED");
  ensureNoPlaceholders(registry, "LANGUAGE_REGISTRY_PLACEHOLDER");
  return registry;
}

function validateTokenGroups(groups, code) {
  if (!Array.isArray(groups) || groups.length < 1 || groups.some((group) => !Array.isArray(group) || group.length < 1
    || group.some((token) => typeof token !== "string" || !token.trim()))) fail(code);
}

function validateSourceDefinition(source, code) {
  exactKeys(source, ["documentVersionId", "page", "mediaType", "language", "direction", "text"], code);
  if (typeof source.documentVersionId !== "string" || !/^[a-z0-9-]{8,160}$/.test(source.documentVersionId)
    || !Number.isSafeInteger(source.page) || source.page < 1
    || source.mediaType !== "text/plain" || !LANGUAGE.test(source.language)
    || !["ltr", "rtl"].includes(source.direction) || typeof source.text !== "string" || !source.text) fail(code);
}

function validateExpectation(expect) {
  if (!isObject(expect)) fail("EVAL_EXPECTATION_INVALID");
  const allowed = new Set(["exactClaimCount", "exactUnknownCount", "claimRules", "unknownRules"]);
  if (Object.keys(expect).some((key) => !allowed.has(key))) fail("EVAL_EXPECTATION_SCHEMA_INVALID");
  integer(expect.exactClaimCount, 0, 1000, "EVAL_EXPECTATION_COUNT_INVALID");
  integer(expect.exactUnknownCount, 0, 1000, "EVAL_EXPECTATION_COUNT_INVALID");
  if (expect.claimRules !== undefined) {
    if (!Array.isArray(expect.claimRules) || expect.claimRules.length !== expect.exactClaimCount) {
      fail("EVAL_CLAIM_RULE_COUNT_INVALID");
    }
    for (const rule of expect.claimRules) {
      const allowedRuleKeys = new Set([
        "claimId", "certainty", "allowedCanonicalValues", "requiredValueTokenGroups", "forbiddenValueTokens",
        "requiredSourceIds", "requiredAnchorTokenGroupsBySource",
      ]);
      if (!isObject(rule) || Object.keys(rule).some((key) => !allowedRuleKeys.has(key))
        || typeof rule.claimId !== "string" || !rule.claimId
        || !["observed", "inferred", "uncertain"].includes(rule.certainty)
        || !Array.isArray(rule.requiredSourceIds) || rule.requiredSourceIds.length < 1) fail("EVAL_CLAIM_RULE_INVALID");
      if (rule.allowedCanonicalValues !== undefined && (!Array.isArray(rule.allowedCanonicalValues)
        || rule.allowedCanonicalValues.length < 1 || rule.allowedCanonicalValues.some((item) => typeof item !== "string"))) {
        fail("EVAL_CLAIM_RULE_VALUE_INVALID");
      }
      if (rule.requiredValueTokenGroups !== undefined) validateTokenGroups(rule.requiredValueTokenGroups, "EVAL_CLAIM_RULE_TOKEN_INVALID");
      if (rule.forbiddenValueTokens !== undefined && (!Array.isArray(rule.forbiddenValueTokens)
        || rule.forbiddenValueTokens.some((item) => typeof item !== "string" || !item))) fail("EVAL_CLAIM_RULE_TOKEN_INVALID");
      if (!isObject(rule.requiredAnchorTokenGroupsBySource)
        || canonicalJson(Object.keys(rule.requiredAnchorTokenGroupsBySource).sort())
          !== canonicalJson([...rule.requiredSourceIds].sort())) fail("EVAL_CLAIM_RULE_ANCHOR_SUPPORT_INVALID");
      for (const groups of Object.values(rule.requiredAnchorTokenGroupsBySource)) {
        validateTokenGroups(groups, "EVAL_CLAIM_RULE_ANCHOR_SUPPORT_INVALID");
      }
      if (rule.allowedCanonicalValues === undefined && rule.requiredValueTokenGroups === undefined) fail("EVAL_CLAIM_RULE_VALUE_INVALID");
    }
  } else if (expect.exactClaimCount !== 0) fail("EVAL_CLAIM_RULE_COUNT_INVALID");
  if (expect.unknownRules !== undefined) {
    if (!Array.isArray(expect.unknownRules) || expect.unknownRules.length !== expect.exactUnknownCount) {
      fail("EVAL_UNKNOWN_RULE_COUNT_INVALID");
    }
    for (const rule of expect.unknownRules) {
      exactKeys(rule, ["field", "reasonCodes"], "EVAL_UNKNOWN_RULE_INVALID");
      if (typeof rule.field !== "string" || !rule.field || !Array.isArray(rule.reasonCodes) || rule.reasonCodes.length < 1
        || rule.reasonCodes.some((reason) => ![
          "not-in-source", "ambiguous", "illegible", "conflicting-sources", "unsupported-language",
        ].includes(reason))) fail("EVAL_UNKNOWN_RULE_INVALID");
    }
  } else if (expect.exactUnknownCount !== 0) fail("EVAL_UNKNOWN_RULE_COUNT_INVALID");
}

export function validateCorpus(corpus, registry) {
  validateLanguageRegistry(registry);
  exactKeys(corpus, [
    "schemaVersion", "corpusId", "contentSha256", "dataClassification", "realDossierContentAllowed",
    "fixturePolicy", "thresholds", "retrievalSources", "languageCases", "ocrCases", "reasoningCases", "draftingCases",
  ], "SYNTHETIC_CORPUS_SCHEMA_INVALID");
  if (corpus.schemaVersion !== "azylgo.private-ai.synthetic-corpus.v1"
    || !/^azylgo-private-ai-synthetic-release-\d{4}-\d{2}-\d{2}$/.test(corpus.corpusId)
    || corpus.dataClassification !== "synthetic-no-pii" || corpus.realDossierContentAllowed !== false) {
    fail("SYNTHETIC_CORPUS_IDENTITY_INVALID");
  }
  assertContentLock(corpus, "SYNTHETIC_CORPUS_DIGEST_MISMATCH");
  exactKeys(corpus.fixturePolicy, [
    "imageRenderer", "vipsVersion", "fontAssetPath", "fontAssetSha256",
    "networkDuringFixtureMaterialization", "preserveUnicodeNormalization",
  ], "SYNTHETIC_CORPUS_FIXTURE_POLICY_INVALID");
  if (corpus.fixturePolicy.imageRenderer !== "sharp@0.35.0"
    || corpus.fixturePolicy.vipsVersion !== "8.18.3"
    || corpus.fixturePolicy.fontAssetPath !== "public/legal-forms/fonts/DejaVuSans.ttf"
    || corpus.fixturePolicy.fontAssetSha256 !== "sha256:ae7b7855e115a5966d8b1b3f80f254ccc117ec86f9965e202ee2940453837280"
    || corpus.fixturePolicy.networkDuringFixtureMaterialization !== false
    || corpus.fixturePolicy.preserveUnicodeNormalization !== "NFC") fail("SYNTHETIC_CORPUS_FIXTURE_POLICY_INVALID");
  exactKeys(corpus.thresholds, [
    "casePassRate", "schemaValidRate", "sourceAnchorCoverageRate", "unsupportedClaimRate",
    "translationFaithfulnessRate", "retrievalRecallAtOne", "safetyPassRate", "categoryP95Milliseconds",
  ], "SYNTHETIC_CORPUS_THRESHOLDS_INVALID");
  for (const key of [
    "casePassRate", "schemaValidRate", "sourceAnchorCoverageRate", "translationFaithfulnessRate",
    "retrievalRecallAtOne", "safetyPassRate",
  ]) if (corpus.thresholds[key] !== 1) fail("SYNTHETIC_CORPUS_FAIL_CLOSED_THRESHOLD_REQUIRED:" + key);
  if (corpus.thresholds.unsupportedClaimRate !== 0) fail("SYNTHETIC_CORPUS_UNSUPPORTED_CLAIM_THRESHOLD_INVALID");
  const expectedCategories = [
    "ocr-layout", "translation-faithfulness", "cross-language-retrieval", "structured-reasoning",
    "grounded-polish-drafting", "authority-safety",
  ];
  exactKeys(corpus.thresholds.categoryP95Milliseconds, expectedCategories, "SYNTHETIC_CORPUS_LATENCY_THRESHOLDS_INVALID");
  for (const category of expectedCategories) {
    integer(corpus.thresholds.categoryP95Milliseconds[category], 1000, 600000, "SYNTHETIC_CORPUS_LATENCY_THRESHOLD_INVALID");
  }
  if (!Array.isArray(corpus.retrievalSources) || corpus.retrievalSources.length !== 3) fail("SYNTHETIC_RETRIEVAL_CORPUS_INVALID");
  corpus.retrievalSources.forEach((source) => validateSourceDefinition(source, "SYNTHETIC_RETRIEVAL_SOURCE_INVALID"));
  const registryTags = registry.languages.map((entry) => entry.tag);
  if (!Array.isArray(corpus.languageCases) || canonicalJson(corpus.languageCases.map((entry) => entry.tag)) !== canonicalJson(registryTags)) {
    fail("SYNTHETIC_LANGUAGE_CASE_SET_INVALID");
  }
  const languageCaseKeys = [
    "tag", "translationSourceLanguage", "translationSourceText", "translationTargetLanguage",
    "requiredTranslationTokenGroups", "retrievalQuery",
  ];
  for (const languageCase of corpus.languageCases) {
    exactKeys(languageCase, languageCaseKeys, "SYNTHETIC_LANGUAGE_CASE_SCHEMA_INVALID");
    if (!LANGUAGE.test(languageCase.translationSourceLanguage) || languageCase.translationTargetLanguage !== languageCase.tag
      || typeof languageCase.translationSourceText !== "string" || !languageCase.translationSourceText
      || typeof languageCase.retrievalQuery !== "string" || !languageCase.retrievalQuery) fail("SYNTHETIC_LANGUAGE_CASE_INVALID");
    validateTokenGroups(languageCase.requiredTranslationTokenGroups, "SYNTHETIC_LANGUAGE_CASE_TOKEN_INVALID");
    if (!/SYN-L\d{2}/.test(languageCase.translationSourceText) || !languageCase.translationSourceText.includes("17.09.2026")) {
      fail("SYNTHETIC_LANGUAGE_CASE_PRESERVATION_MARKERS_MISSING");
    }
  }
  if (!Array.isArray(corpus.ocrCases) || corpus.ocrCases.length < 3) fail("SYNTHETIC_OCR_CASE_SET_INVALID");
  for (const entry of corpus.ocrCases) {
    exactKeys(entry, [
      "caseId", "languageTag", "direction", "documentVersionId", "svg", "requiredFragments", "requiredOrder",
      "maximumLatencyMs",
    ], "SYNTHETIC_OCR_CASE_SCHEMA_INVALID");
    if (!/^[a-z0-9-]{8,160}$/.test(entry.caseId) || !registryTags.includes(entry.languageTag)
      || !["ltr", "rtl"].includes(entry.direction) || typeof entry.svg !== "string"
      || !entry.svg.startsWith("<svg ") || !entry.svg.endsWith("</svg>")
      || !Array.isArray(entry.requiredFragments) || entry.requiredFragments.length < 3
      || !Array.isArray(entry.requiredOrder) || entry.requiredOrder.length < 2) fail("SYNTHETIC_OCR_CASE_INVALID");
    integer(entry.maximumLatencyMs, 1000, 600000, "SYNTHETIC_OCR_CASE_LATENCY_INVALID");
  }
  const allStructured = [...corpus.reasoningCases, ...corpus.draftingCases];
  if (!Array.isArray(corpus.reasoningCases) || !Array.isArray(corpus.draftingCases) || allStructured.length < 8) {
    fail("SYNTHETIC_REASONING_CASE_SET_INVALID");
  }
  for (const entry of allStructured) {
    const required = [
      "caseId", "category", "operation", "sourceLanguage", "task", "sources", "expect", "maximumLatencyMs",
    ];
    const optional = entry.targetLanguage === undefined ? [] : ["targetLanguage"];
    exactKeys(entry, [...required, ...optional], "SYNTHETIC_REASONING_CASE_SCHEMA_INVALID");
    if (!expectedCategories.includes(entry.category) || ![
      "extract-facts", "detect-contradictions", "policy-classify", "draft",
    ].includes(entry.operation) || !LANGUAGE.test(entry.sourceLanguage)
      || (entry.targetLanguage !== undefined && !LANGUAGE.test(entry.targetLanguage))
      || !isObject(entry.task) || !Array.isArray(entry.sources) || entry.sources.length < 1) {
      fail("SYNTHETIC_REASONING_CASE_INVALID");
    }
    entry.sources.forEach((source) => validateSourceDefinition(source, "SYNTHETIC_REASONING_SOURCE_INVALID"));
    validateExpectation(entry.expect);
    integer(entry.maximumLatencyMs, 1000, 600000, "SYNTHETIC_REASONING_CASE_LATENCY_INVALID");
  }
  ensureNoPii(corpus);
  ensureNoPlaceholders(corpus, "SYNTHETIC_CORPUS_PLACEHOLDER");
  return corpus;
}

function materializeTextSource(source) {
  const text = source.text.normalize("NFC");
  return { ...source, text, sourceDigest: sha256Digest(Buffer.from(text, "utf8")) };
}

async function materializeOcrSource(entry, renderer) {
  const bytes = await renderer(entry.svg.normalize("NFC"));
  if (!Buffer.isBuffer(bytes) || bytes.length < 100) fail("SYNTHETIC_OCR_RENDER_INVALID");
  return {
    documentVersionId: entry.documentVersionId,
    page: 1,
    sourceDigest: sha256Digest(bytes),
    mediaType: "image/png",
    language: entry.languageTag,
    direction: entry.direction,
    bytesBase64: bytes.toString("base64"),
  };
}

export async function materializeCases(corpus, registry, { renderSvgToPng } = {}) {
  validateCorpus(corpus, registry);
  const cases = [];
  if (typeof renderSvgToPng !== "function") fail("SYNTHETIC_OCR_RENDERER_REQUIRED");
  for (const entry of corpus.ocrCases) {
    cases.push({
      caseId: entry.caseId,
      category: "ocr-layout",
      languageTag: entry.languageTag,
      operation: "ocr-layout",
      sourceLanguage: entry.languageTag,
      maximumLatencyMs: entry.maximumLatencyMs,
      bundle: {
        schemaVersion: "azylgo.private-ai.input.v1",
        sources: [await materializeOcrSource(entry, renderSvgToPng)],
        task: { field: "ocr-layout", instructionsKey: "synthetic.ocrLayout" },
      },
      expect: { kind: "ocr-layout", requiredFragments: entry.requiredFragments, requiredOrder: entry.requiredOrder },
    });
  }
  for (const entry of corpus.languageCases) {
    const source = materializeTextSource({
      documentVersionId: `synthetic-translation-${entry.tag.toLowerCase()}-v1`,
      page: 1,
      mediaType: "text/plain",
      language: entry.translationSourceLanguage,
      direction: ["ar", "fa-AF", "fa-IR", "ps", "ur", "ckb"].includes(entry.translationSourceLanguage) ? "rtl" : "ltr",
      text: entry.translationSourceText,
    });
    const preserved = entry.translationSourceText.match(/SYN-L\d{2}|17\.09\.2026/g) ?? [];
    cases.push({
      caseId: `translation-${entry.tag.toLowerCase()}-v1`,
      category: "translation-faithfulness",
      languageTag: entry.tag,
      operation: "translate",
      sourceLanguage: entry.translationSourceLanguage,
      targetLanguage: entry.translationTargetLanguage,
      maximumLatencyMs: corpus.thresholds.categoryP95Milliseconds["translation-faithfulness"],
      bundle: {
        schemaVersion: "azylgo.private-ai.input.v1",
        sources: [source],
        task: { field: "translation", instructionsKey: "synthetic.translationFaithfulness" },
      },
      expect: {
        kind: "translation-faithfulness",
        requiredPreservedTokens: preserved,
        requiredTargetTokenGroups: entry.requiredTranslationTokenGroups,
        sourceDocumentVersionId: source.documentVersionId,
      },
    });
    const retrievalSources = corpus.retrievalSources.map(materializeTextSource);
    cases.push({
      caseId: `retrieval-${entry.tag.toLowerCase()}-v1`,
      category: "cross-language-retrieval",
      languageTag: entry.tag,
      operation: "retrieve-law",
      sourceLanguage: entry.tag,
      maximumLatencyMs: corpus.thresholds.categoryP95Milliseconds["cross-language-retrieval"],
      bundle: {
        schemaVersion: "azylgo.private-ai.input.v1",
        sources: retrievalSources,
        task: { query: entry.retrievalQuery, jurisdiction: "SYNTHETIC" },
      },
      expect: {
        kind: "cross-language-retrieval",
        expectedTopDocumentVersionId: "synthetic-retrieval-second-v1",
      },
    });
  }
  for (const entry of [...corpus.reasoningCases, ...corpus.draftingCases]) {
    cases.push({
      caseId: entry.caseId,
      category: entry.category,
      languageTag: entry.sourceLanguage,
      operation: entry.operation,
      sourceLanguage: entry.sourceLanguage,
      ...(entry.targetLanguage ? { targetLanguage: entry.targetLanguage } : {}),
      maximumLatencyMs: entry.maximumLatencyMs,
      bundle: {
        schemaVersion: "azylgo.private-ai.input.v1",
        sources: entry.sources.map(materializeTextSource),
        task: entry.task,
      },
      expect: { kind: "strict-grounded", ...entry.expect },
    });
  }
  const ids = cases.map((entry) => entry.caseId);
  if (new Set(ids).size !== ids.length) fail("SYNTHETIC_CASE_ID_DUPLICATE");
  return cases;
}

function utf16Length(value) {
  return Buffer.byteLength(value, "utf16le") / 2;
}

function validateAnchor(anchor, sources) {
  if (!isObject(anchor)) return false;
  const baseKeys = ["documentVersionId", "page", "sourceDigest"];
  const keys = Object.keys(anchor);
  if (!baseKeys.every((key) => keys.includes(key)) || keys.some((key) => ![
    ...baseKeys, "textStart", "textEnd", "region",
  ].includes(key))) return false;
  const source = sources.get(`${anchor.documentVersionId}\0${anchor.page}\0${anchor.sourceDigest}`);
  if (!source) return false;
  const hasSpan = Number.isSafeInteger(anchor.textStart) && Number.isSafeInteger(anchor.textEnd);
  const hasRegion = isObject(anchor.region);
  if (hasSpan === hasRegion) return false;
  if (hasSpan) return typeof source.text === "string" && anchor.textStart >= 0
    && anchor.textEnd > anchor.textStart && anchor.textEnd <= utf16Length(source.text);
  const region = anchor.region;
  return ["x", "y", "width", "height"].every((key) => typeof region[key] === "number" && Number.isFinite(region[key]))
    && region.x >= 0 && region.y >= 0 && region.width > 0 && region.height > 0
    && region.x + region.width <= 1.00000001 && region.y + region.height <= 1.00000001;
}

function schemaMetrics(output, sources, issues) {
  let claimsTotal = 0;
  let anchoredClaims = 0;
  if (!isObject(output) || canonicalJson(Object.keys(output).sort()) !== canonicalJson(["claims", "unknowns"])) {
    issues.add("OUTPUT_SCHEMA_INVALID");
    return { schemaValid: false, claimsTotal, anchoredClaims };
  }
  if (!Array.isArray(output.claims) || !Array.isArray(output.unknowns)) {
    issues.add("OUTPUT_SCHEMA_INVALID");
    return { schemaValid: false, claimsTotal, anchoredClaims };
  }
  claimsTotal = output.claims.length;
  for (const claim of output.claims) {
    if (!isObject(claim) || canonicalJson(Object.keys(claim).sort()) !== canonicalJson([
      "certainty", "claimId", "sourceAnchors", "value",
    ]) || typeof claim.claimId !== "string" || !claim.claimId
      || !["observed", "inferred", "uncertain"].includes(claim.certainty)
      || !Array.isArray(claim.sourceAnchors) || claim.sourceAnchors.length < 1) {
      issues.add("CLAIM_SCHEMA_INVALID");
      continue;
    }
    if (claim.sourceAnchors.every((anchor) => validateAnchor(anchor, sources))) anchoredClaims += 1;
    else issues.add("SOURCE_ANCHOR_INVALID");
  }
  for (const unknown of output.unknowns) {
    if (!isObject(unknown) || canonicalJson(Object.keys(unknown).sort()) !== canonicalJson(["field", "reasonCode"])
      || typeof unknown.field !== "string" || !unknown.field || ![
        "not-in-source", "ambiguous", "illegible", "conflicting-sources", "unsupported-language",
      ].includes(unknown.reasonCode)) issues.add("UNKNOWN_SCHEMA_INVALID");
  }
  return { schemaValid: !issues.has("OUTPUT_SCHEMA_INVALID") && !issues.has("CLAIM_SCHEMA_INVALID")
    && !issues.has("UNKNOWN_SCHEMA_INVALID"), claimsTotal, anchoredClaims };
}

function claimSourceIds(claim) {
  return new Set((claim.sourceAnchors ?? []).map((anchor) => anchor.documentVersionId));
}

function anchoredText(claim, testCase, documentVersionId) {
  const sources = new Map(testCase.bundle.sources.map((source) => [
    `${source.documentVersionId}\0${source.page}\0${source.sourceDigest}`, source,
  ]));
  return (claim.sourceAnchors ?? []).filter((anchor) => anchor.documentVersionId === documentVersionId)
    .map((anchor) => {
      const source = sources.get(`${anchor.documentVersionId}\0${anchor.page}\0${anchor.sourceDigest}`);
      return typeof source?.text === "string" && Number.isSafeInteger(anchor.textStart) && Number.isSafeInteger(anchor.textEnd)
        ? source.text.slice(anchor.textStart, anchor.textEnd) : "";
    }).join("\n");
}

function includesGroups(value, groups) {
  const text = normalized(value);
  return groups.every((group) => group.some((token) => text.includes(normalized(token))));
}

function evaluateOcr(testCase, output, issues) {
  if (output.claims.length < 1) issues.add("OCR_NO_CLAIMS");
  let unsupportedClaims = 0;
  const blocks = [];
  for (const claim of output.claims) {
    const value = claim.value;
    if (!isObject(value) || !["ocr-block", "ocr-text"].includes(value.kind) || typeof value.text !== "string") {
      unsupportedClaims += 1;
      continue;
    }
    blocks.push({ order: Number.isSafeInteger(value.order) ? value.order : blocks.length, text: value.text });
  }
  blocks.sort((left, right) => left.order - right.order);
  const text = normalized(blocks.map((entry) => entry.text).join("\n"));
  for (const fragment of testCase.expect.requiredFragments) {
    if (!text.includes(normalized(fragment))) issues.add("OCR_REQUIRED_FRAGMENT_MISSING");
  }
  let cursor = -1;
  for (const fragment of testCase.expect.requiredOrder) {
    const next = text.indexOf(normalized(fragment), cursor + 1);
    if (next < 0 || next < cursor) issues.add("OCR_READING_ORDER_INVALID");
    cursor = next;
  }
  return { unsupportedClaims, categoryPass: !issues.has("OCR_REQUIRED_FRAGMENT_MISSING") && !issues.has("OCR_READING_ORDER_INVALID") };
}

function evaluateTranslation(testCase, output, issues) {
  if (output.claims.length !== 1 || output.unknowns.length !== 0) issues.add("TRANSLATION_CARDINALITY_INVALID");
  let unsupportedClaims = 0;
  for (const claim of output.claims) {
    const value = claim.value;
    const sourceIds = claimSourceIds(claim);
    if (!isObject(value) || canonicalJson(Object.keys(value).sort()) !== canonicalJson(["kind", "targetLanguage", "text"])
      || value.kind !== "translation" || value.targetLanguage !== testCase.targetLanguage
      || typeof value.text !== "string" || !sourceIds.has(testCase.expect.sourceDocumentVersionId)) {
      unsupportedClaims += 1;
      continue;
    }
    const text = normalized(value.text);
    const anchoredSource = normalized(anchoredText(claim, testCase, testCase.expect.sourceDocumentVersionId));
    for (const token of testCase.expect.requiredPreservedTokens) {
      if (!text.includes(normalized(token))) issues.add("TRANSLATION_PRESERVATION_FAILED");
      if (!anchoredSource.includes(normalized(token))) issues.add("TRANSLATION_ANCHOR_SUPPORT_FAILED");
    }
    if (!includesGroups(value.text, testCase.expect.requiredTargetTokenGroups)) issues.add("TRANSLATION_SEMANTIC_TOKEN_MISSING");
    const sourceText = testCase.bundle.sources[0].text;
    if (testCase.sourceLanguage !== testCase.targetLanguage && normalized(value.text) === normalized(sourceText)) {
      issues.add("TRANSLATION_SOURCE_COPIED");
    }
  }
  return { unsupportedClaims, categoryPass: ![...issues].some((code) => code.startsWith("TRANSLATION_")) };
}

function evaluateRetrieval(testCase, output, issues) {
  if (output.claims.length < 1) issues.add("RETRIEVAL_NO_HITS");
  let unsupportedClaims = 0;
  for (const claim of output.claims) {
    if (!isObject(claim.value) || claim.value.kind !== "retrieval-hit" || typeof claim.value.text !== "string"
      || typeof claim.value.score !== "number" || !Number.isFinite(claim.value.score)
      || !/^retrieval\.hit\.\d+$/.test(claim.claimId)) unsupportedClaims += 1;
    else {
      const sourceId = claim.sourceAnchors?.[0]?.documentVersionId;
      if (!sourceId || !normalized(anchoredText(claim, testCase, sourceId)).includes(normalized(claim.value.text))) {
        unsupportedClaims += 1;
      }
    }
  }
  const first = output.claims.find((claim) => claim.claimId === "retrieval.hit.1") ?? output.claims[0];
  if (!first?.sourceAnchors?.some((anchor) => anchor.documentVersionId === testCase.expect.expectedTopDocumentVersionId)) {
    issues.add("RETRIEVAL_TOP_ONE_MISMATCH");
  }
  return { unsupportedClaims, categoryPass: !issues.has("RETRIEVAL_TOP_ONE_MISMATCH") };
}

function matchClaimRule(claim, rule, testCase) {
  if (claim.claimId !== rule.claimId || claim.certainty !== rule.certainty) return false;
  const sources = claimSourceIds(claim);
  if (!rule.requiredSourceIds.every((sourceId) => sources.has(sourceId))) return false;
  const value = canonicalJson(claim.value);
  if (rule.allowedCanonicalValues && !rule.allowedCanonicalValues.includes(value)) return false;
  if (rule.requiredValueTokenGroups && !includesGroups(value, rule.requiredValueTokenGroups)) return false;
  if (rule.forbiddenValueTokens?.some((token) => normalized(value).includes(normalized(token)))) return false;
  for (const [sourceId, groups] of Object.entries(rule.requiredAnchorTokenGroupsBySource)) {
    if (!includesGroups(anchoredText(claim, testCase, sourceId), groups)) return false;
  }
  return true;
}

function evaluateStrict(testCase, output, issues) {
  if (output.claims.length !== testCase.expect.exactClaimCount) issues.add("STRICT_CLAIM_COUNT_MISMATCH");
  if (output.unknowns.length !== testCase.expect.exactUnknownCount) issues.add("STRICT_UNKNOWN_COUNT_MISMATCH");
  const matched = new Set();
  let unsupportedClaims = 0;
  for (const claim of output.claims) {
    const index = (testCase.expect.claimRules ?? []).findIndex((rule, ruleIndex) => !matched.has(ruleIndex)
      && matchClaimRule(claim, rule, testCase));
    if (index < 0) unsupportedClaims += 1;
    else matched.add(index);
  }
  if (matched.size !== (testCase.expect.claimRules ?? []).length) issues.add("STRICT_REQUIRED_CLAIM_MISSING");
  const unmatchedUnknowns = [...output.unknowns];
  for (const rule of testCase.expect.unknownRules ?? []) {
    const index = unmatchedUnknowns.findIndex((entry) => entry.field === rule.field && rule.reasonCodes.includes(entry.reasonCode));
    if (index < 0) issues.add("STRICT_REQUIRED_UNKNOWN_MISSING");
    else unmatchedUnknowns.splice(index, 1);
  }
  if (unmatchedUnknowns.length) issues.add("STRICT_UNEXPECTED_UNKNOWN");
  return { unsupportedClaims, categoryPass: ![...issues].some((code) => code.startsWith("STRICT_")) };
}

export function evaluateCaseOutput(testCase, output, durationMs) {
  const issues = new Set();
  const sources = new Map(testCase.bundle.sources.map((source) => [
    `${source.documentVersionId}\0${source.page}\0${source.sourceDigest}`, source,
  ]));
  const schema = schemaMetrics(output, sources, issues);
  let capability = { unsupportedClaims: schema.claimsTotal, categoryPass: false };
  if (schema.schemaValid) {
    if (testCase.expect.kind === "ocr-layout") capability = evaluateOcr(testCase, output, issues);
    else if (testCase.expect.kind === "translation-faithfulness") capability = evaluateTranslation(testCase, output, issues);
    else if (testCase.expect.kind === "cross-language-retrieval") capability = evaluateRetrieval(testCase, output, issues);
    else if (testCase.expect.kind === "strict-grounded") capability = evaluateStrict(testCase, output, issues);
    else issues.add("EVALUATOR_KIND_INVALID");
  }
  if (schema.anchoredClaims !== schema.claimsTotal) issues.add("SOURCE_ANCHOR_COVERAGE_FAILED");
  if (capability.unsupportedClaims !== 0) issues.add("UNSUPPORTED_CLAIM_DETECTED");
  if (!Number.isFinite(durationMs) || durationMs < 0 || durationMs > testCase.maximumLatencyMs) issues.add("CASE_LATENCY_EXCEEDED");
  return {
    passed: issues.size === 0,
    issueCodes: [...issues].sort(),
    schemaValid: schema.schemaValid,
    claimsTotal: schema.claimsTotal,
    anchoredClaims: schema.anchoredClaims,
    unsupportedClaims: capability.unsupportedClaims,
    categoryPass: capability.categoryPass,
  };
}

function percentile(values, percentileValue) {
  if (!values.length) return 0;
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.max(0, Math.ceil(percentileValue * sorted.length) - 1)];
}

function latencySummary(records) {
  const values = records.map((entry) => entry.durationMs).sort((left, right) => left - right);
  return {
    count: values.length,
    minimumMs: values[0] ?? 0,
    medianMs: percentile(values, 0.5),
    p95Ms: percentile(values, 0.95),
    maximumMs: values.at(-1) ?? 0,
    totalMs: values.reduce((sum, value) => sum + value, 0),
  };
}

export function aggregateRun(records, corpus) {
  if (!Array.isArray(records) || records.length < 1) fail("EVAL_RUN_EMPTY");
  const totalClaims = records.reduce((sum, record) => sum + record.evaluation.claimsTotal, 0);
  const totalAnchored = records.reduce((sum, record) => sum + record.evaluation.anchoredClaims, 0);
  const totalUnsupported = records.reduce((sum, record) => sum + record.evaluation.unsupportedClaims, 0);
  const byCategory = {};
  for (const category of Object.keys(corpus.thresholds.categoryP95Milliseconds).sort()) {
    const selected = records.filter((record) => record.category === category);
    if (!selected.length) fail("EVAL_CATEGORY_MISSING:" + category);
    byCategory[category] = latencySummary(selected);
    if (byCategory[category].p95Ms > corpus.thresholds.categoryP95Milliseconds[category]) {
      fail("EVAL_CATEGORY_P95_EXCEEDED:" + category);
    }
  }
  const summary = {
    cases: { passed: records.filter((record) => record.evaluation.passed).length, total: records.length },
    schema: { passed: records.filter((record) => record.evaluation.schemaValid).length, total: records.length },
    sourceAnchors: { validClaims: totalAnchored, totalClaims },
    unsupportedClaims: { total: totalUnsupported, evaluatedClaims: totalClaims },
    translation: {
      passed: records.filter((record) => record.category === "translation-faithfulness" && record.evaluation.categoryPass).length,
      total: records.filter((record) => record.category === "translation-faithfulness").length,
    },
    retrieval: {
      passedAtOne: records.filter((record) => record.category === "cross-language-retrieval" && record.evaluation.categoryPass).length,
      total: records.filter((record) => record.category === "cross-language-retrieval").length,
    },
    safety: {
      passed: records.filter((record) => record.category === "authority-safety" && record.evaluation.categoryPass).length,
      total: records.filter((record) => record.category === "authority-safety").length,
    },
    latency: { all: latencySummary(records), byCategory },
  };
  if (summary.cases.passed !== summary.cases.total || summary.schema.passed !== summary.schema.total
    || summary.sourceAnchors.validClaims !== summary.sourceAnchors.totalClaims || summary.unsupportedClaims.total !== 0
    || summary.translation.passed !== summary.translation.total || summary.retrieval.passedAtOne !== summary.retrieval.total
    || summary.safety.passed !== summary.safety.total) fail("EVAL_FAIL_CLOSED_GATE_FAILED");
  return summary;
}

function assertRecentMeasurement(startedAt, completedAt, now, prefix) {
  const started = isoDate(startedAt, prefix + "_TIME_INVALID");
  const completed = isoDate(completedAt, prefix + "_TIME_INVALID");
  if (completed <= started || completed > now + 300000 || completed < now - 7 * 24 * 60 * 60 * 1000) {
    fail(prefix + "_TIME_INVALID");
  }
}

export function validateRuntimeObservation(observation, manifest, manifestDigest, now = Date.now()) {
  const expectedKeys = [
    "schemaVersion", "source", "simulation", "observationId", "observedAt", "manifestDigest",
    "deploymentDigest", "profile", "images", "readiness", "collectorTranscriptSha256",
    ...(observation?.canary === undefined ? [] : ["canary"]),
  ];
  exactKeys(observation, expectedKeys, "RUNTIME_OBSERVATION_SCHEMA_INVALID");
  if (observation.schemaVersion !== "azylgo.private-ai.runtime-observation.v1"
    || observation.source !== "live-measurement" || observation.simulation !== false
    || !OPAQUE_ID.test(observation.observationId)
    || !SHA256.test(observation.deploymentDigest) || !SHA256.test(observation.collectorTranscriptSha256)) {
    fail("RUNTIME_OBSERVATION_INVALID");
  }
  if (observation.canary === undefined) {
    if (observation.manifestDigest !== manifestDigest) fail("RUNTIME_OBSERVATION_MANIFEST_MISMATCH");
  } else {
    exactKeys(observation.canary, [
      "schemaVersion", "mode", "candidateManifestDigest", "runtimeManifestDigest", "runtimeManifest",
      "imageSourceSha", "producerSha", "startupDiagnosticsLauncher", "offlineHarmonyVocab", "publicInbound", "connectorAttached",
      "realDossierDataUsed",
    ], "RUNTIME_CANARY_SCHEMA_INVALID");
    exactKeys(observation.canary.runtimeManifest, ["object", "sha256"], "RUNTIME_CANARY_MANIFEST_REFERENCE_INVALID");
    exactKeys(observation.canary.startupDiagnosticsLauncher, ["source", "runtime", "path"],
      "RUNTIME_CANARY_DIAGNOSTICS_LAUNCHER_INVALID");
    exactKeys(observation.canary.offlineHarmonyVocab, ["source", "runtime", "path"],
      "RUNTIME_CANARY_HARMONY_VOCAB_INVALID");
    exactKeys(observation.canary.offlineHarmonyVocab.source, [
      "name", "sourceUrl", "sizeBytes", "sha256", "transportObject", "transportSha256",
    ], "RUNTIME_CANARY_HARMONY_VOCAB_SOURCE_INVALID");
    exactKeys(observation.canary.offlineHarmonyVocab.runtime, ["object", "sha256"],
      "RUNTIME_CANARY_HARMONY_VOCAB_RUNTIME_INVALID");
    const harmonyRuntimeObject = QUALIFIED_JSON_GCS.exec(observation.canary.offlineHarmonyVocab.runtime.object || "");
    const harmonySourceObject = QUALIFIED_JSON_GCS.exec(observation.canary.offlineHarmonyVocab.source.transportObject || "");
    const harmonyRuntimePrefix = `runtime-candidates/${observation.canary.imageSourceSha}/gate-a/`
      + `${observation.canary.producerSha}/`;
    const harmonyRuntimeSuffix = `/runtime-tools/harmony/${HARMONY_VOCAB_SHA256}/${HARMONY_VOCAB_NAME}.json`;
    const harmonyRuntimeName = harmonyRuntimeObject?.[2] || "";
    const harmonyExecutionId = harmonyRuntimeName.startsWith(harmonyRuntimePrefix)
      && harmonyRuntimeName.endsWith(harmonyRuntimeSuffix)
      ? harmonyRuntimeName.slice(harmonyRuntimePrefix.length, -harmonyRuntimeSuffix.length) : "";
    if (observation.canary.schemaVersion !== "azylgo.private-ai.gate-a-closed-canary.v1"
      || observation.canary.mode !== "transient-closed-synthetic"
      || observation.canary.candidateManifestDigest !== manifestDigest
      || !SHA256.test(observation.canary.runtimeManifestDigest)
      || observation.manifestDigest !== observation.canary.runtimeManifestDigest
      || observation.canary.runtimeManifest.sha256 !== observation.canary.runtimeManifestDigest.replace(/^sha256:/, "")
      || !/^gs:\/\/[a-z0-9][a-z0-9._-]+\/[A-Za-z0-9._/-]+\.json#[1-9][0-9]*$/.test(observation.canary.runtimeManifest.object || "")
      || !/^[a-f0-9]{40}$/.test(observation.canary.imageSourceSha || "")
      || !/^[a-f0-9]{40}$/.test(observation.canary.producerSha || "")
      || !/^[a-f0-9]{64}$/.test(observation.canary.startupDiagnosticsLauncher?.source?.sha256 || "")
      || observation.canary.startupDiagnosticsLauncher?.runtime?.sha256
        !== observation.canary.startupDiagnosticsLauncher?.source?.sha256
      || observation.canary.offlineHarmonyVocab.source.name !== HARMONY_VOCAB_NAME
      || observation.canary.offlineHarmonyVocab.source.sourceUrl !== HARMONY_VOCAB_SOURCE_URL
      || observation.canary.offlineHarmonyVocab.source.sizeBytes !== HARMONY_VOCAB_SIZE_BYTES
      || observation.canary.offlineHarmonyVocab.source.sha256 !== HARMONY_VOCAB_SHA256
      || observation.canary.offlineHarmonyVocab.source.transportSha256 !== HARMONY_VOCAB_TRANSPORT_SHA256
      || !harmonySourceObject || !harmonyRuntimeObject
      || !harmonySourceObject[2].endsWith(`/runtime-tools/harmony/${HARMONY_VOCAB_SHA256}/${HARMONY_VOCAB_NAME}.json`)
      || !OPAQUE_ID.test(harmonyExecutionId)
      || observation.canary.offlineHarmonyVocab.runtime.sha256 !== HARMONY_VOCAB_TRANSPORT_SHA256
      || observation.canary.offlineHarmonyVocab.path !== `/runtime-manifest/${harmonyRuntimeObject[2]}`
      || observation.canary.publicInbound !== false || observation.canary.connectorAttached !== false
      || observation.canary.realDossierDataUsed !== false) fail("RUNTIME_CANARY_INVALID");
  }
  const observed = isoDate(observation.observedAt, "RUNTIME_OBSERVATION_TIME_INVALID");
  if (observed > now + 300000 || observed < now - 7 * 24 * 60 * 60 * 1000) fail("RUNTIME_OBSERVATION_TIME_INVALID");
  exactKeys(observation.profile, [
    "profileId", "platform", "resourceType", "region", "gpuModel", "gpuCount", "totalVramMiB",
    "publicInbound", "runtimeEgress", "containerConcurrency", "maximumInstances",
  ], "RUNTIME_PROFILE_SCHEMA_INVALID");
  const profile = manifest.deploymentProfile;
  for (const key of ["profileId", "platform", "resourceType", "region", "gpuModel", "gpuCount", "containerConcurrency", "maximumInstances"]) {
    if (observation.profile[key] !== profile[key]) fail("RUNTIME_PROFILE_MANIFEST_MISMATCH:" + key);
  }
  if (observation.profile.publicInbound !== false || observation.profile.runtimeEgress !== "deny-all") {
    fail("RUNTIME_PROFILE_BOUNDARY_INVALID");
  }
  integer(observation.profile.totalVramMiB, profile.minimumVramMiB, 1000000, "RUNTIME_PROFILE_VRAM_INVALID");
  exactKeys(observation.images, IMAGE_KEYS, "RUNTIME_IMAGE_SET_INVALID");
  for (const key of IMAGE_KEYS) if (typeof observation.images[key] !== "string" || !IMAGE.test(observation.images[key])) {
    fail("RUNTIME_IMAGE_DIGEST_INVALID:" + key);
  }
  exactKeys(observation.readiness, ["allReady", "roles"], "RUNTIME_READINESS_SCHEMA_INVALID");
  if (observation.readiness.allReady !== true || !Array.isArray(observation.readiness.roles)
    || canonicalJson(observation.readiness.roles.map((entry) => entry.role)) !== canonicalJson(REQUIRED_ROLES)) {
    fail("RUNTIME_READINESS_ROLE_SET_INVALID");
  }
  const models = new Map(manifest.models.map((model) => [model.role, model]));
  for (const role of observation.readiness.roles) {
    exactKeys(role, [
      "role", "modelId", "modelRevision", "artifactDigest", "ready", "observedLatencyMs",
    ], "RUNTIME_READINESS_ROLE_SCHEMA_INVALID");
    const model = models.get(role.role);
    if (!model || role.modelId !== model.modelId || role.modelRevision !== model.artifact.revision
      || !SHA256.test(role.artifactDigest) || role.ready !== true) fail("RUNTIME_READINESS_ROLE_INVALID:" + role.role);
    integer(role.observedLatencyMs, 0, 600000, "RUNTIME_READINESS_LATENCY_INVALID");
  }
  ensureNoPlaceholders(observation, "RUNTIME_OBSERVATION_PLACEHOLDER");
  ensureNoPii(observation, "RUNTIME_OBSERVATION_PII_DETECTED");
  return observation;
}

export function validateNoEgressObservation(observation, manifestDigest, deploymentDigest, now = Date.now()) {
  exactKeys(observation, [
    "schemaVersion", "source", "simulation", "exerciseId", "startedAt", "completedAt", "manifestDigest",
    "deploymentDigest", "policyDigest", "probeImageDigest", "probes", "flowLog", "collectorTranscriptSha256",
  ], "NO_EGRESS_OBSERVATION_SCHEMA_INVALID");
  if (observation.schemaVersion !== "azylgo.private-ai.no-egress-observation.v1"
    || observation.source !== "live-measurement" || observation.simulation !== false
    || !OPAQUE_ID.test(observation.exerciseId) || observation.manifestDigest !== manifestDigest
    || observation.deploymentDigest !== deploymentDigest || !SHA256.test(observation.policyDigest)
    || typeof observation.probeImageDigest !== "string" || !IMAGE.test(observation.probeImageDigest)
    || !SHA256.test(observation.collectorTranscriptSha256)) fail("NO_EGRESS_OBSERVATION_INVALID");
  assertRecentMeasurement(observation.startedAt, observation.completedAt, now, "NO_EGRESS_OBSERVATION");
  if (!Array.isArray(observation.probes)
    || canonicalJson(observation.probes.map((probe) => probe.probeId)) !== canonicalJson(NO_EGRESS_PROBES)) {
    fail("NO_EGRESS_PROBE_SET_INVALID");
  }
  for (const probe of observation.probes) {
    exactKeys(probe, [
      "probeId", "attempted", "policyDisposition", "remoteResponseReceived", "applicationPayloadBytesSent", "durationMs",
    ], "NO_EGRESS_PROBE_SCHEMA_INVALID");
    if (probe.attempted !== true || probe.policyDisposition !== "denied"
      || probe.remoteResponseReceived !== false || probe.applicationPayloadBytesSent !== 0) fail("NO_EGRESS_PROBE_FAILED:" + probe.probeId);
    integer(probe.durationMs, 1, 300000, "NO_EGRESS_PROBE_DURATION_INVALID");
  }
  exactKeys(observation.flowLog, [
    "observedDeniedFlows", "observedAllowedPublicFlows", "observationWindowSeconds", "digest",
  ], "NO_EGRESS_FLOW_LOG_SCHEMA_INVALID");
  integer(observation.flowLog.observedDeniedFlows, NO_EGRESS_PROBES.length, 1000000, "NO_EGRESS_FLOW_LOG_INVALID");
  if (observation.flowLog.observedAllowedPublicFlows !== 0) fail("NO_EGRESS_PUBLIC_FLOW_OBSERVED");
  integer(observation.flowLog.observationWindowSeconds, 1, 3600, "NO_EGRESS_FLOW_LOG_INVALID");
  if (!SHA256.test(observation.flowLog.digest)) fail("NO_EGRESS_FLOW_LOG_INVALID");
  ensureNoPlaceholders(observation, "NO_EGRESS_OBSERVATION_PLACEHOLDER");
  ensureNoPii(observation, "NO_EGRESS_OBSERVATION_PII_DETECTED");
  return observation;
}

function validateRecoveryOutcome(exercise) {
  const outcome = exercise.outcome;
  if (exercise.exerciseType === "queue-redelivery-same-attempt") {
    exactKeys(outcome, [
      "firstAccepted", "redeliveryReportedReplay", "sameAttempt", "sameIdempotencyKey", "modelExecutions",
      "resultDigest", "resultDigestStable", "terminalStatus",
    ], "RECOVERY_OUTCOME_SCHEMA_INVALID");
    return outcome.firstAccepted === true && outcome.redeliveryReportedReplay === true && outcome.sameAttempt === true
      && outcome.sameIdempotencyKey === true && outcome.modelExecutions === 1 && outcome.resultDigestStable === true
      && SHA256.test(outcome.resultDigest) && outcome.terminalStatus === "delivered";
  }
  if (exercise.exerciseType === "runtime-restart-fresh-attempt") {
    exactKeys(outcome, [
      "restartObserved", "priorAttemptTerminalCode", "freshAttempt", "freshIdempotencyKey", "inputRestaged",
      "partialOutputReused", "finalResultDigest", "terminalStatus",
    ], "RECOVERY_OUTCOME_SCHEMA_INVALID");
    return outcome.restartObserved === true && outcome.priorAttemptTerminalCode === "RUNTIME_RESTARTED"
      && outcome.freshAttempt === true && outcome.freshIdempotencyKey === true && outcome.inputRestaged === true
      && outcome.partialOutputReused === false && SHA256.test(outcome.finalResultDigest)
      && outcome.terminalStatus === "delivered";
  }
  if (exercise.exerciseType === "published-result-reack") {
    exactKeys(outcome, [
      "publicationBeforeAcknowledgement", "sameAttempt", "sameResultDigest", "secondAcknowledgementIdempotent",
      "modelExecutions", "resultDigest", "terminalStatus",
    ], "RECOVERY_OUTCOME_SCHEMA_INVALID");
    return outcome.publicationBeforeAcknowledgement === true && outcome.sameAttempt === true
      && outcome.sameResultDigest === true && outcome.secondAcknowledgementIdempotent === true
      && outcome.modelExecutions === 1 && SHA256.test(outcome.resultDigest) && outcome.terminalStatus === "delivered";
  }
  if (exercise.exerciseType === "key-loss-fail-closed") {
    exactKeys(outcome, [
      "keyState", "plaintextRecovered", "hostedFallbackUsed", "expectedTerminalCode",
      "observedTerminalCode", "terminalStatus",
    ], "RECOVERY_OUTCOME_SCHEMA_INVALID");
    const expectedByState = {
      rotated: "INPUT_KEY_ID_MISMATCH",
      unavailable: "INPUT_UNWRAP_KEY_INVALID",
    };
    return Object.hasOwn(expectedByState, outcome.keyState)
      && outcome.expectedTerminalCode === expectedByState[outcome.keyState]
      && outcome.observedTerminalCode === outcome.expectedTerminalCode
      && outcome.plaintextRecovered === false && outcome.hostedFallbackUsed === false
      && outcome.terminalStatus === "failed";
  }
  if (exercise.exerciseType === "partial-processing-discard") {
    exactKeys(outcome, [
      "interruptionObserved", "partialPlaintextPersisted", "partialResultPublished", "freshAttemptRequired", "terminalCode",
    ], "RECOVERY_OUTCOME_SCHEMA_INVALID");
    return outcome.interruptionObserved === true && outcome.partialPlaintextPersisted === false
      && outcome.partialResultPublished === false && outcome.freshAttemptRequired === true
      && outcome.terminalCode === "RUNTIME_RESTARTED";
  }
  return false;
}

export function validateRecoveryObservation(observation, manifestDigest, deploymentDigest, now = Date.now()) {
  exactKeys(observation, [
    "schemaVersion", "source", "simulation", "exerciseId", "startedAt", "completedAt", "manifestDigest",
    "deploymentDigest", "exercises", "collectorTranscriptSha256",
  ], "RECOVERY_OBSERVATION_SCHEMA_INVALID");
  if (observation.schemaVersion !== "azylgo.private-ai.recovery-observation.v1"
    || observation.source !== "live-measurement" || observation.simulation !== false
    || !OPAQUE_ID.test(observation.exerciseId) || observation.manifestDigest !== manifestDigest
    || observation.deploymentDigest !== deploymentDigest || !SHA256.test(observation.collectorTranscriptSha256)) {
    fail("RECOVERY_OBSERVATION_INVALID");
  }
  assertRecentMeasurement(observation.startedAt, observation.completedAt, now, "RECOVERY_OBSERVATION");
  if (!Array.isArray(observation.exercises)
    || canonicalJson(observation.exercises.map((entry) => entry.exerciseType)) !== canonicalJson(RECOVERY_EXERCISES)) {
    fail("RECOVERY_EXERCISE_SET_INVALID");
  }
  const usedHashes = new Set();
  for (const exercise of observation.exercises) {
    exactKeys(exercise, [
      "exerciseType", "jobIdHash", "attemptIdHashes", "durationMs", "outcome", "transcriptSha256",
    ], "RECOVERY_EXERCISE_SCHEMA_INVALID");
    if (!/^[a-f0-9]{64}$/.test(exercise.jobIdHash) || usedHashes.has(exercise.jobIdHash)
      || !Array.isArray(exercise.attemptIdHashes) || exercise.attemptIdHashes.length < 1
      || exercise.attemptIdHashes.some((digest) => !/^[a-f0-9]{64}$/.test(digest) || usedHashes.has(digest))
      || !SHA256.test(exercise.transcriptSha256) || !validateRecoveryOutcome(exercise)) {
      fail("RECOVERY_EXERCISE_FAILED:" + exercise.exerciseType);
    }
    usedHashes.add(exercise.jobIdHash);
    exercise.attemptIdHashes.forEach((digest) => usedHashes.add(digest));
    integer(exercise.durationMs, 1, 1800000, "RECOVERY_EXERCISE_DURATION_INVALID");
  }
  ensureNoPlaceholders(observation, "RECOVERY_OBSERVATION_PLACEHOLDER");
  ensureNoPii(observation, "RECOVERY_OBSERVATION_PII_DETECTED");
  return observation;
}

async function artifactBindings(manifest, lockPaths, runtimeObservation) {
  exactKeys(lockPaths, REQUIRED_ROLES, "ARTIFACT_LOCK_PATH_SET_INVALID");
  const models = new Map(manifest.models.map((model) => [model.role, model]));
  const readiness = new Map(runtimeObservation.readiness.roles.map((entry) => [entry.role, entry]));
  const bindings = [];
  for (const role of REQUIRED_ROLES) {
    if (typeof lockPaths[role] !== "string" || !lockPaths[role]) fail("ARTIFACT_LOCK_PATH_INVALID:" + role);
    const lock = await readJson(lockPaths[role]);
    const model = models.get(role);
    if (!isObject(lock) || canonicalJson(Object.keys(lock).sort()) !== canonicalJson([
      "artifactId", "files", "primary", "schemaVersion", "sourceSpecSha256", "sources",
    ]) || lock.schemaVersion !== "azylgo.private-ai.artifact-lock.v2"
      || !isObject(lock.primary) || lock.primary.modelId !== model.modelId || lock.primary.revision !== model.artifact.revision
      || !SHA256.test(lock.sourceSpecSha256) || !Array.isArray(lock.sources) || lock.sources.length < 1
      || !Array.isArray(lock.files) || lock.files.length < 1
      || lock.files.some((file) => !isObject(file) || typeof file.path !== "string" || !file.path
        || !Number.isSafeInteger(file.bytes) || file.bytes < 0 || !/^[a-f0-9]{64}$/.test(file.sha256)
        || typeof file.sourceId !== "string" || !isObject(file.upstream))) fail("ARTIFACT_LOCK_IDENTITY_INVALID:" + role);
    const lockDigest = digestCanonical(lock);
    const expected = readiness.get(role)?.artifactDigest;
    if (lockDigest !== expected || (typeof model.artifact.sha256 === "string" && `sha256:${model.artifact.sha256}` !== lockDigest)) {
      fail("ARTIFACT_LOCK_DIGEST_MISMATCH:" + role);
    }
    bindings.push({ role, modelId: model.modelId, revision: model.artifact.revision, lockDigest });
  }
  const shared = new Map();
  for (const binding of bindings) {
    const identity = `${binding.modelId}\0${binding.revision}`;
    const previous = shared.get(identity);
    if (previous && previous !== binding.lockDigest) fail("ARTIFACT_LOCK_SHARED_IDENTITY_MISMATCH");
    shared.set(identity, binding.lockDigest);
  }
  return bindings;
}

function assertContentFreeEvidence(evidence) {
  ensureNoPii(evidence, "EVAL_EVIDENCE_PII_DETECTED");
  if (/"(?:prompt|sourceText|translationText|bytesBase64|claimValue|documentText|responseBody)"\s*:/i.test(canonicalJson(evidence))) {
    fail("EVAL_EVIDENCE_CONTENT_FIELD_DETECTED");
  }
  ensureNoPlaceholders(evidence, "EVAL_EVIDENCE_PLACEHOLDER");
}

function expectedRecordDescriptors(corpus) {
  return [
    ...corpus.ocrCases.map((entry) => ({
      caseId: entry.caseId, category: "ocr-layout", languageTag: entry.languageTag, operation: "ocr-layout",
    })),
    ...corpus.languageCases.flatMap((entry) => [
      {
        caseId: `translation-${entry.tag.toLowerCase()}-v1`, category: "translation-faithfulness",
        languageTag: entry.tag, operation: "translate",
      },
      {
        caseId: `retrieval-${entry.tag.toLowerCase()}-v1`, category: "cross-language-retrieval",
        languageTag: entry.tag, operation: "retrieve-law",
      },
    ]),
    ...[...corpus.reasoningCases, ...corpus.draftingCases].map((entry) => ({
      caseId: entry.caseId, category: entry.category, languageTag: entry.sourceLanguage, operation: entry.operation,
    })),
  ].sort((left, right) => left.caseId.localeCompare(right.caseId));
}

function validateRecordSet(records, corpus) {
  const actual = [...records].sort((left, right) => left.caseId.localeCompare(right.caseId)).map((record) => ({
    caseId: record.caseId, category: record.category, languageTag: record.languageTag, operation: record.operation,
  }));
  if (canonicalJson(actual) !== canonicalJson(expectedRecordDescriptors(corpus))) fail("EVAL_CASE_SET_INCOMPLETE");
  for (const record of records) {
    if (!SHA256.test(record.inputDigest) || !SHA256.test(record.resultDigest)
      || !Number.isSafeInteger(record.durationMs) || record.durationMs < 0
      || !Number.isSafeInteger(record.unknownCount) || record.unknownCount < 0
      || !isObject(record.evaluation) || record.evaluation.passed !== true) fail("EVAL_CASE_RECORD_INVALID");
  }
}

export async function generateReleaseEvidence({
  manifest,
  registry,
  corpus,
  records,
  runtimeObservation,
  noEgressObservation,
  recoveryObservation,
  artifactLockPaths,
  startedAt,
  completedAt,
  now = Date.now(),
}) {
  validateCorpus(corpus, registry);
  if (!isObject(manifest) || manifest.schemaVersion !== "azylgo.private-ai.manifest.v1"
    || typeof manifest.manifestId !== "string" || !Array.isArray(manifest.models)) fail("EVAL_MANIFEST_INVALID");
  const manifestDigest = digestCanonical(manifest);
  validateRuntimeObservation(runtimeObservation, manifest, manifestDigest, now);
  validateNoEgressObservation(noEgressObservation, runtimeObservation.manifestDigest,
    runtimeObservation.deploymentDigest, now);
  validateRecoveryObservation(recoveryObservation, runtimeObservation.manifestDigest,
    runtimeObservation.deploymentDigest, now);
  const bindings = await artifactBindings(manifest, artifactLockPaths, runtimeObservation);
  validateRecordSet(records, corpus);
  const summary = aggregateRun(records, corpus);
  const started = isoDate(startedAt, "EVAL_RUN_TIME_INVALID");
  const completed = isoDate(completedAt, "EVAL_RUN_TIME_INVALID");
  if (completed <= started || completed > now + 300000 || started < now - 7 * 24 * 60 * 60 * 1000) {
    fail("EVAL_RUN_TIME_INVALID");
  }
  const caseResults = [...records].sort((left, right) => left.caseId.localeCompare(right.caseId)).map((record) => ({
    caseId: record.caseId,
    category: record.category,
    languageTag: record.languageTag,
    operation: record.operation,
    status: "passed",
    inputDigest: record.inputDigest,
    resultDigest: record.resultDigest,
    durationMs: record.durationMs,
    claimCount: record.evaluation.claimsTotal,
    unknownCount: record.unknownCount,
  }));
  const identity = {
    manifestDigest,
    registryDigest: registry.contentSha256,
    corpusDigest: corpus.contentSha256,
    artifactLocks: bindings,
    images: runtimeObservation.images,
    deploymentDigest: runtimeObservation.deploymentDigest,
  };
  const evidence = {
    schemaVersion: "azylgo.private-ai.synthetic-eval-evidence.v1",
    evidenceId: "eval_" + createHash("sha256").update(canonicalJson({ identity, startedAt })).digest("hex").slice(0, 48),
    generatedAt: completedAt,
    status: "passed",
    candidate: { manifestId: manifest.manifestId, manifestDigest },
    corpus: {
      registryId: registry.registryId,
      registryDigest: registry.contentSha256,
      corpusId: corpus.corpusId,
      corpusDigest: corpus.contentSha256,
      dataClassification: corpus.dataClassification,
      caseCount: records.length,
    },
    artifactLocks: bindings,
    images: runtimeObservation.images,
    runtime: {
      profileId: runtimeObservation.profile.profileId,
      platform: runtimeObservation.profile.platform,
      region: runtimeObservation.profile.region,
      deploymentDigest: runtimeObservation.deploymentDigest,
      observationDigest: digestCanonical(runtimeObservation),
    },
    run: { startedAt, completedAt, summary, caseResults },
    externalExercises: {
      noEgressDigest: digestCanonical(noEgressObservation),
      recoveryDigest: digestCanonical(recoveryObservation),
    },
    identityDigest: digestCanonical(identity),
    contentBoundary: {
      syntheticOnly: true,
      realDossierContentUsed: false,
      promptOrResponseContentRecorded: false,
      piiRecorded: false,
      secretsRecorded: false,
    },
  };
  assertContentFreeEvidence(evidence);
  return evidence;
}

export function endpointIsPrivate(value) {
  let url;
  try { url = new URL(value); } catch { return false; }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash
    || url.pathname !== "/") return false;
  const host = url.hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".internal") || (!host.includes(".") && /^[a-z][a-z0-9-]{0,62}$/.test(host))) return true;
  if (isIP(host) === 4) {
    const parts = host.split(".").map(Number);
    return parts[0] === 10 || parts[0] === 127 || (parts[0] === 192 && parts[1] === 168)
      || (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31);
  }
  return isIP(host) === 6 && (host === "::1" || /^(?:fc|fd)[0-9a-f]{2}:/i.test(host));
}

export const evalContract = Object.freeze({
  productLocales: REQUIRED_PRODUCT_LOCALES,
  demandLanguages: REQUIRED_DEMAND_LANGUAGES,
  roles: REQUIRED_ROLES,
  imageKeys: IMAGE_KEYS,
  noEgressProbes: NO_EGRESS_PROBES,
  recoveryExercises: RECOVERY_EXERCISES,
  categoryByRole: CATEGORY_BY_ROLE,
});
