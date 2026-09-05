import {
  canonicalJson,
  decryptDossierText,
  dossierKeyring,
  encryptDossierJson,
  encryptDossierText,
  opaqueId,
  sha256Hex,
} from "@/lib/server/crypto/dossier-envelope";
import type {
  PrivateAiGroundedResult,
  PrivateAiInputBundle,
} from "@/lib/server/http/private-ai-service";
import type { DossierProcessingJob } from "./processing-jobs";

export const PACKAGE_OPERATION = "package-assembly";
export const PACKAGE_REVIEW_KIND = "document";
export const PACKAGE_REVIEW_TARGET_KIND = "document_package";

const MAX_PACKAGE_PAGES = 400;
const MAX_PAGE_TEXT_BYTES = 24_000;
const MAX_PACKAGE_TEXT_BYTES = 900_000;

export type PackageDisposition =
  | "included"
  | "excluded_duplicate"
  | "excluded_blank"
  | "excluded_unreadable";

export type PackageWarningKind =
  | "low_quality"
  | "probable_duplicate"
  | "blank_page"
  | "missing_page"
  | "missing_document"
  | "contradiction"
  | "unreadable"
  | "runtime_unavailable";

export type PackagePagePlan = {
  pageId: string;
  pageVersionId: string;
  sourceOrdinal: number;
  disposition: PackageDisposition;
  documentKey: string | null;
  position: number | null;
  rotationDegrees: 0 | 90 | 180 | 270;
  duplicateOfPageId: string | null;
  reasonKey: string | null;
};

export type PackageDocumentPlan = {
  documentKey: string;
  position: number;
  classificationKey: string;
  titlePl: string;
  titleApplicant: string | null;
  applicantLanguageTag: string | null;
  pageCount: number;
};

export type PackageWarningPlan = {
  kind: PackageWarningKind;
  severity: "info" | "attention" | "blocking";
  pageId: string | null;
  documentKey: string | null;
  detail: string;
};

export type DocumentPackagePlan = {
  documents: PackageDocumentPlan[];
  pages: PackagePagePlan[];
  warnings: PackageWarningPlan[];
};

export type DocumentPackageJobPlan = {
  packageRunId: string;
  processingJobId: string;
  inputVersion: string;
};

type PackageSourcePage = {
  page_id: string;
  page_version_id: string;
  asset_id: string;
  source_page_number: number;
  text_encrypted: string;
  ocr_id: string;
  language_tag: string | null;
  quality_status: string | null;
  rotation_degrees: number;
};

type GovernanceRelease = {
  evaluation_run_id: string;
  model_release_id: string;
  prompt_release_id: string;
  prompt_version: number;
  prompt_template_encrypted: string;
  prompt_template_sha256: string;
  schema_release_id: string;
  schema_key: string;
  schema_json: string;
  schema_sha256: string;
};

export type PreparedDocumentPackageAnalysis = {
  bundle: PrivateAiInputBundle;
  dossierId: string;
  uploadSessionId: string;
  packageRunId: string;
  governance: GovernanceRelease;
  sources: Array<{ ordinal: number; sourceKey: string; page: PackageSourcePage }>;
};

function stablePart(value: string) {
  return sha256Hex(value).then((digest) => digest.slice(0, 40));
}

export async function planDocumentPackageJob(input: {
  dossierId: string;
  uploadSessionId: string;
  attempt?: number;
}): Promise<DocumentPackageJobPlan> {
  const attempt = Math.max(1, Math.trunc(input.attempt ?? 1));
  const part = await stablePart(`${input.dossierId}:${input.uploadSessionId}:${attempt}`);
  return {
    packageRunId: `pkgrun_${part}`,
    processingJobId: `jobpackage_${part}`,
    inputVersion: canonicalJson({
      attempt,
      operation: PACKAGE_OPERATION,
      packageRunId: `pkgrun_${part}`,
      uploadSessionId: input.uploadSessionId,
    }),
  };
}

export function isDocumentPackageJob(
  job: Pick<DossierProcessingJob, "stage" | "input_version">,
) {
  if (job.stage !== "classification") return false;
  try {
    const value = JSON.parse(job.input_version) as { operation?: unknown };
    return value?.operation === PACKAGE_OPERATION;
  } catch {
    return false;
  }
}

export function parsePackageJobInput(job: Pick<DossierProcessingJob, "input_version">) {
  let value: unknown;
  try {
    value = JSON.parse(job.input_version);
  } catch {
    throw new Error("DOCUMENT_PACKAGE_INPUT_INVALID");
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("DOCUMENT_PACKAGE_INPUT_INVALID");
  }
  const record = value as Record<string, unknown>;
  const packageRunId = record.packageRunId;
  const uploadSessionId = record.uploadSessionId;
  if (record.operation !== PACKAGE_OPERATION
    || typeof packageRunId !== "string"
    || typeof uploadSessionId !== "string"
    || !/^[A-Za-z0-9:_-]{8,180}$/.test(packageRunId)
    || !/^[A-Za-z0-9:_-]{8,180}$/.test(uploadSessionId)
    || !Number.isInteger(record.attempt)) {
    throw new Error("DOCUMENT_PACKAGE_INPUT_INVALID");
  }
  return {
    packageRunId,
    uploadSessionId,
    attempt: Number(record.attempt),
  };
}

function direction(language: string | null): "ltr" | "rtl" | "auto" {
  if (!language) return "auto";
  return /^(?:ar|fa|ps|ur)(?:-|$)/i.test(language) ? "rtl" : "ltr";
}

function transformRotation(value: unknown) {
  if (typeof value !== "string" || value.length > 32_768) return 0;
  try {
    const parsed = JSON.parse(value) as Record<string, unknown> | null;
    const raw = parsed?.rotationDegrees ?? parsed?.rotation ?? 0;
    return Number.isInteger(raw) && Number(raw) % 90 === 0
      ? (((Number(raw) % 360) + 360) % 360)
      : 0;
  } catch {
    return 0;
  }
}

export async function readPackageSourcePages(db: D1Database, input: {
  dossierId: string;
  uploadSessionId: string;
}) {
  const rows = await db.prepare(`SELECT
      page.id AS page_id,
      version.id AS page_version_id,
      asset.id AS asset_id,
      page.source_page_number,
      version.transform_manifest_json,
      version.quality_status,
      ocr.id AS ocr_id,
      ocr.text_encrypted,
      ocr.language_tag
    FROM dossier_pages page
    JOIN source_assets asset ON asset.id = page.source_asset_id
    JOIN dossier_page_versions version ON version.page_id = page.id
      AND version.version = (SELECT MAX(candidate.version)
        FROM dossier_page_versions candidate WHERE candidate.page_id = page.id)
    LEFT JOIN dossier_processing_artifacts artifact ON artifact.id = (
      SELECT candidate.id FROM dossier_processing_artifacts candidate
      WHERE candidate.page_version_id = version.id
        AND candidate.artifact_kind = 'ocr' AND candidate.status = 'ready'
      ORDER BY candidate.created_at DESC, candidate.id DESC LIMIT 1
    )
    LEFT JOIN dossier_ocr_artifacts ocr ON ocr.processing_artifact_id = artifact.id
      AND ocr.page_version_id = version.id
    WHERE page.dossier_id = ? AND asset.upload_session_id = ?
      AND page.status = 'active' AND asset.status <> 'deleted'
    ORDER BY asset.created_at ASC, asset.id ASC, page.source_page_number ASC, page.id ASC
    LIMIT ?`
  ).bind(input.dossierId, input.uploadSessionId, MAX_PACKAGE_PAGES + 1).all<{
    page_id: string;
    page_version_id: string;
    asset_id: string;
    source_page_number: number;
    transform_manifest_json: string | null;
    quality_status: string | null;
    ocr_id: string | null;
    text_encrypted: string | null;
    language_tag: string | null;
  }>();
  if (rows.results.length > MAX_PACKAGE_PAGES) {
    throw new Error("DOCUMENT_PACKAGE_TOO_LARGE");
  }
  return rows.results.map((row): PackageSourcePage => ({
    page_id: row.page_id,
    page_version_id: row.page_version_id,
    asset_id: row.asset_id,
    source_page_number: Number(row.source_page_number),
    text_encrypted: row.text_encrypted ?? "",
    ocr_id: row.ocr_id ?? "",
    language_tag: row.language_tag,
    quality_status: row.quality_status,
    rotation_degrees: transformRotation(row.transform_manifest_json),
  }));
}

async function activeGovernance(db: D1Database) {
  const governance = await db.prepare(`SELECT
      evaluation.id AS evaluation_run_id,
      model.id AS model_release_id,
      prompt.id AS prompt_release_id,
      prompt.version AS prompt_version,
      prompt.template_encrypted AS prompt_template_encrypted,
      prompt.template_sha256 AS prompt_template_sha256,
      schema.id AS schema_release_id,
      schema.schema_key,
      schema.schema_json,
      schema.schema_sha256
    FROM ai_evaluation_runs evaluation
    JOIN ai_model_releases model ON model.id = evaluation.model_release_id
    JOIN ai_prompt_releases prompt ON prompt.id = evaluation.prompt_release_id
    JOIN extraction_schema_releases schema ON schema.id = evaluation.schema_release_id
    WHERE evaluation.decision = 'pass' AND evaluation.evaluation_kind = 'document_assembly'
      AND model.status = 'active' AND model.risk_tier <> 'prohibited'
      AND prompt.status = 'active' AND prompt.prompt_key = 'document_assembly'
      AND schema.status = 'active' AND schema.schema_key = 'document_assembly'
    ORDER BY evaluation.created_at DESC, evaluation.id DESC LIMIT 1`
  ).first<GovernanceRelease>();
  if (!governance) throw new Error("PRIVATE_AI_GOVERNANCE_NOT_ACTIVE");
  return governance;
}

export async function prepareDocumentPackageAnalysis(input: {
  db: D1Database;
  job: DossierProcessingJob;
  maximumCiphertextBytes: number;
}): Promise<PreparedDocumentPackageAnalysis> {
  const requested = parsePackageJobInput(input.job);
  const governance = await activeGovernance(input.db);
  const keyring = await dossierKeyring();
  const promptTemplate = await decryptDossierText(governance.prompt_template_encrypted, {
    dossierId: "governance",
    kind: "ai-prompt",
    id: governance.prompt_release_id,
    version: governance.prompt_version,
  }, keyring);
  if (await sha256Hex(promptTemplate) !== governance.prompt_template_sha256
    || await sha256Hex(governance.schema_json) !== governance.schema_sha256) {
    throw new Error("PRIVATE_AI_GOVERNANCE_DIGEST_MISMATCH");
  }
  let extractionSchema: unknown;
  try {
    extractionSchema = JSON.parse(governance.schema_json);
  } catch {
    throw new Error("PRIVATE_AI_GOVERNANCE_SCHEMA_INVALID");
  }
  const pages = await readPackageSourcePages(input.db, {
    dossierId: input.job.dossier_id,
    uploadSessionId: requested.uploadSessionId,
  });
  if (!pages.length || pages.some((page) => !page.text_encrypted)) {
    throw new Error("DOCUMENT_PACKAGE_SOURCE_UNAVAILABLE");
  }
  const documentVersionId = `package_${requested.packageRunId}`;
  const sources: PreparedDocumentPackageAnalysis["sources"] = [];
  const bundleSources: PrivateAiInputBundle["sources"] = [];
  let totalBytes = 0;
  for (const [index, page] of pages.entries()) {
    const ordinal = index + 1;
    const text = await decryptDossierText(page.text_encrypted, {
      dossierId: input.job.dossier_id,
      kind: "ocr-text",
      id: page.ocr_id,
      version: 1,
    }, keyring);
    const bounded = text.slice(0, MAX_PAGE_TEXT_BYTES);
    totalBytes += new TextEncoder().encode(bounded).byteLength;
    if (totalBytes > Math.min(input.maximumCiphertextBytes, MAX_PACKAGE_TEXT_BYTES)) {
      throw new Error("DOCUMENT_PACKAGE_TOO_LARGE");
    }
    const sourceDigest = `sha256:${await sha256Hex(bounded)}`;
    sources.push({
      ordinal,
      sourceKey: `${documentVersionId}\0${ordinal}\0${sourceDigest}`,
      page,
    });
    bundleSources.push({
      documentVersionId,
      page: ordinal,
      sourceDigest,
      mediaType: "text/plain; charset=utf-8",
      ...(page.language_tag ? { language: page.language_tag } : {}),
      direction: direction(page.language_tag),
      text: bounded,
    });
  }
  const query = canonicalJson({
    promptTemplate,
    extractionSchema,
    releases: {
      evaluationRunId: governance.evaluation_run_id,
      modelReleaseId: governance.model_release_id,
      promptReleaseId: governance.prompt_release_id,
      promptSha256: governance.prompt_template_sha256,
      schemaReleaseId: governance.schema_release_id,
      schemaSha256: governance.schema_sha256,
    },
    task: {
      purpose: "Analyse the whole uploaded package. Every supplied page must receive exactly one disposition. A qualified reviewer corrects and approves the result; the applicant never sorts pages.",
      privacy: "Use only the supplied OCR text. Never request an original image and never contact an external service.",
      pageCount: String(sources.length),
      claims: {
        "page.{n}.document_key": "Short lowercase key of the proposed document that contains source page {n}. Pages of one document may come from different uploaded files.",
        "page.{n}.disposition": "One of included, duplicate, blank, unreadable.",
        "page.{n}.order": "Position of page {n} inside its document, starting at 1.",
        "page.{n}.rotation": "Required rotation in degrees: 0, 90, 180 or 270.",
        "page.{n}.duplicate_of": "Source page number that page {n} repeats, when disposition is duplicate.",
        "document.{key}.title_pl": "Short Polish title grounded in the source. Never invent an authority, number or date.",
        "document.{key}.classification": "Stable lowercase classification key, or unknown.",
        "document.{key}.order": "Position of the document inside the package, starting at 1.",
        "warning.{n}.kind": "One of low_quality, probable_duplicate, blank_page, missing_page, missing_document, contradiction, unreadable.",
        "warning.{n}.detail": "One short sentence describing the problem, grounded in the source.",
        "warning.{n}.page": "Source page number the warning refers to, when applicable.",
        "warning.{n}.document": "Document key the warning refers to, when applicable.",
      },
    },
  });
  if (query.length > 32_000) throw new Error("PRIVATE_AI_GOVERNANCE_TOO_LARGE");
  return {
    bundle: {
      schemaVersion: "azylgo.private-ai.input.v1",
      sources: bundleSources,
      task: {
        instructionsKey: "document_assembly.package_analysis.v1",
        jurisdiction: "PL",
        query,
      },
    },
    dossierId: input.job.dossier_id,
    uploadSessionId: requested.uploadSessionId,
    packageRunId: requested.packageRunId,
    governance,
    sources,
  };
}

function safeKey(value: unknown, maximum = 64) {
  if (typeof value !== "string") return null;
  const normalized = value.normalize("NFKC").trim().toLowerCase()
    .replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  return normalized && normalized.length <= maximum ? normalized : null;
}

// Control characters and bidirectional overrides are removed before a
// model-proposed title or warning is stored or rendered.
const UNSAFE_TEXT_CHARACTERS = new RegExp(
  "[\\u0000-\\u001F\\u007F-\\u009F\\u200B-\\u200F\\u202A-\\u202E\\u2066-\\u2069]",
  "g",
);

function safeText(value: unknown, maximum: number) {
  if (typeof value !== "string") return null;
  const normalized = value.normalize("NFKC")
    .replace(UNSAFE_TEXT_CHARACTERS, " ")
    .replace(/\s+/g, " ").trim();
  return normalized && normalized.length <= maximum ? normalized : null;
}

function safeInteger(value: unknown, minimum: number, maximum: number) {
  return Number.isInteger(value) && Number(value) >= minimum && Number(value) <= maximum
    ? Number(value)
    : null;
}

const DISPOSITION_BY_CLAIM: Readonly<Record<string, PackageDisposition>> = Object.freeze({
  included: "included",
  duplicate: "excluded_duplicate",
  blank: "excluded_blank",
  unreadable: "excluded_unreadable",
});

const REASON_BY_DISPOSITION: Readonly<Record<PackageDisposition, string | null>> = Object.freeze({
  included: null,
  excluded_duplicate: "duplicate_of_another_page",
  excluded_blank: "blank_page",
  excluded_unreadable: "not_readable",
});

const WARNING_KINDS = new Set<PackageWarningKind>([
  "low_quality", "probable_duplicate", "blank_page", "missing_page",
  "missing_document", "contradiction", "unreadable",
]);

/**
 * Turns a grounded package result into a plan in which every supplied source
 * page has exactly one disposition. Anything the model did not ground on the
 * matching page falls back to "included in its own document", never to
 * deletion.
 */
export function documentPackagePlanFromResult(
  prepared: PreparedDocumentPackageAnalysis,
  result: PrivateAiGroundedResult,
): DocumentPackagePlan {
  const byOrdinal = new Map(prepared.sources.map((source) => [source.ordinal, source]));
  const anchoredOn = (claimId: string, ordinal: number) => {
    const claim = result.claims.find((candidate) => candidate.claimId === claimId);
    if (!claim) return null;
    const sourceKey = byOrdinal.get(ordinal)?.sourceKey;
    const grounded = claim.sourceAnchors.some((anchor) => (
      `${anchor.documentVersionId}\0${anchor.page}\0${anchor.sourceDigest}` === sourceKey
    ));
    return grounded ? claim : null;
  };
  const anyClaim = (claimId: string) => {
    const claim = result.claims.find((candidate) => candidate.claimId === claimId);
    if (!claim) return null;
    const known = new Set(prepared.sources.map((source) => source.sourceKey));
    return claim.sourceAnchors.every((anchor) => known.has(
      `${anchor.documentVersionId}\0${anchor.page}\0${anchor.sourceDigest}`,
    )) ? claim : null;
  };

  const assigned = new Map<string, PackagePagePlan[]>();
  const pages: PackagePagePlan[] = [];
  for (const source of prepared.sources) {
    const ordinal = source.ordinal;
    const dispositionClaim = anchoredOn(`page.${ordinal}.disposition`, ordinal);
    const disposition = dispositionClaim && dispositionClaim.certainty !== "uncertain"
      ? DISPOSITION_BY_CLAIM[safeKey(dispositionClaim.value) ?? ""] ?? "included"
      : "included";
    const documentClaim = anchoredOn(`page.${ordinal}.document_key`, ordinal);
    const documentKey = disposition === "included"
      ? safeKey(documentClaim?.value) ?? `page_${ordinal}`
      : null;
    const orderClaim = anchoredOn(`page.${ordinal}.order`, ordinal);
    const rotationClaim = anchoredOn(`page.${ordinal}.rotation`, ordinal);
    const rotation = safeInteger(rotationClaim?.value, 0, 270);
    const duplicateClaim = anchoredOn(`page.${ordinal}.duplicate_of`, ordinal);
    const duplicateOrdinal = disposition === "excluded_duplicate"
      ? safeInteger(duplicateClaim?.value, 1, prepared.sources.length)
      : null;
    const plan: PackagePagePlan = {
      pageId: source.page.page_id,
      pageVersionId: source.page.page_version_id,
      sourceOrdinal: ordinal,
      disposition,
      documentKey,
      position: null,
      rotationDegrees: rotation === 90 || rotation === 180 || rotation === 270
        ? rotation
        : (source.page.rotation_degrees === 90
          || source.page.rotation_degrees === 180
          || source.page.rotation_degrees === 270
            ? source.page.rotation_degrees
            : 0),
      duplicateOfPageId: duplicateOrdinal && duplicateOrdinal !== ordinal
        ? byOrdinal.get(duplicateOrdinal)?.page.page_id ?? null
        : null,
      reasonKey: REASON_BY_DISPOSITION[disposition],
    };
    if (documentKey) {
      const group = assigned.get(documentKey) ?? [];
      group.push(plan);
      assigned.set(documentKey, group);
      (plan as { orderHint?: number | null }).orderHint = safeInteger(orderClaim?.value, 1, 2_000);
    }
    pages.push(plan);
  }

  const documents: PackageDocumentPlan[] = [];
  const orderedKeys = [...assigned.keys()].sort((left, right) => {
    const leftOrder = safeInteger(anyClaim(`document.${left}.order`)?.value, 1, 500) ?? Number.MAX_SAFE_INTEGER;
    const rightOrder = safeInteger(anyClaim(`document.${right}.order`)?.value, 1, 500) ?? Number.MAX_SAFE_INTEGER;
    if (leftOrder !== rightOrder) return leftOrder - rightOrder;
    const leftFirst = Math.min(...assigned.get(left)!.map((page) => page.sourceOrdinal));
    const rightFirst = Math.min(...assigned.get(right)!.map((page) => page.sourceOrdinal));
    return leftFirst - rightFirst;
  });
  orderedKeys.forEach((documentKey, index) => {
    const group = assigned.get(documentKey)!;
    const hinted = group.every((page) => (page as { orderHint?: number | null }).orderHint != null)
      && new Set(group.map((page) => (page as { orderHint?: number | null }).orderHint)).size === group.length;
    const ordered = [...group].sort((left, right) => hinted
      ? Number((left as { orderHint?: number | null }).orderHint)
        - Number((right as { orderHint?: number | null }).orderHint)
      : left.sourceOrdinal - right.sourceOrdinal);
    ordered.forEach((page, position) => {
      page.position = position;
      delete (page as { orderHint?: number | null }).orderHint;
    });
    documents.push({
      documentKey,
      position: index,
      classificationKey: safeKey(anyClaim(`document.${documentKey}.classification`)?.value, 120)
        ?? "unknown",
      titlePl: safeText(anyClaim(`document.${documentKey}.title_pl`)?.value, 200)
        ?? `Dokument ${index + 1}`,
      titleApplicant: null,
      applicantLanguageTag: null,
      pageCount: ordered.length,
    });
  });

  const warnings: PackageWarningPlan[] = [];
  for (let index = 1; index <= 60; index += 1) {
    const kindClaim = anyClaim(`warning.${index}.kind`);
    if (!kindClaim) continue;
    const kind = safeKey(kindClaim.value) as PackageWarningKind | null;
    if (!kind || !WARNING_KINDS.has(kind)) continue;
    const detail = safeText(anyClaim(`warning.${index}.detail`)?.value, 400);
    const pageOrdinal = safeInteger(anyClaim(`warning.${index}.page`)?.value, 1, prepared.sources.length);
    const documentKey = safeKey(anyClaim(`warning.${index}.document`)?.value);
    warnings.push({
      kind,
      severity: kind === "missing_page" || kind === "missing_document" || kind === "contradiction"
        ? "blocking"
        : "attention",
      pageId: pageOrdinal ? byOrdinal.get(pageOrdinal)?.page.page_id ?? null : null,
      documentKey: documentKey && assigned.has(documentKey) ? documentKey : null,
      detail: detail ?? "",
    });
  }
  for (const page of pages) {
    if (page.disposition === "excluded_duplicate") {
      warnings.push({
        kind: "probable_duplicate",
        severity: "attention",
        pageId: page.pageId,
        documentKey: null,
        detail: "",
      });
    } else if (page.disposition === "excluded_blank") {
      warnings.push({
        kind: "blank_page",
        severity: "info",
        pageId: page.pageId,
        documentKey: null,
        detail: "",
      });
    } else if (page.disposition === "excluded_unreadable") {
      warnings.push({
        kind: "unreadable",
        severity: "blocking",
        pageId: page.pageId,
        documentKey: null,
        detail: "",
      });
    }
  }
  return { documents, pages, warnings };
}

/**
 * Fallback plan used when the private runtime is unavailable or rejects the
 * package. Nothing is excluded and nothing is deleted: every page stays in a
 * single per-source-file document and the review task goes to a staff member.
 */
export function manualDocumentPackagePlan(input: {
  pages: Array<{
    pageId: string;
    pageVersionId: string;
    assetId: string;
    rotationDegrees: number;
  }>;
  failureCode: string;
}): DocumentPackagePlan {
  const byAsset = new Map<string, string>();
  const counters = new Map<string, number>();
  const pages: PackagePagePlan[] = input.pages.map((page, index) => {
    if (!byAsset.has(page.assetId)) byAsset.set(page.assetId, `file_${byAsset.size + 1}`);
    const documentKey = byAsset.get(page.assetId)!;
    const position = counters.get(documentKey) ?? 0;
    counters.set(documentKey, position + 1);
    return {
      pageId: page.pageId,
      pageVersionId: page.pageVersionId,
      sourceOrdinal: index + 1,
      disposition: "included",
      documentKey,
      position,
      rotationDegrees: page.rotationDegrees === 90 || page.rotationDegrees === 180
        || page.rotationDegrees === 270 ? page.rotationDegrees : 0,
      duplicateOfPageId: null,
      reasonKey: null,
    };
  });
  const documents: PackageDocumentPlan[] = [...byAsset.values()].map((documentKey, index) => ({
    documentKey,
    position: index,
    classificationKey: "unknown",
    titlePl: `Dokument ${index + 1}`,
    titleApplicant: null,
    applicantLanguageTag: null,
    pageCount: counters.get(documentKey) ?? 0,
  }));
  return {
    documents,
    pages,
    warnings: [{
      kind: "runtime_unavailable",
      severity: "blocking",
      pageId: null,
      documentKey: null,
      detail: input.failureCode,
    }],
  };
}

export function assertCompletePlan(plan: DocumentPackagePlan, sourcePageCount: number) {
  if (plan.pages.length !== sourcePageCount) {
    throw new Error("DOCUMENT_PACKAGE_PAGES_UNACCOUNTED");
  }
  if (new Set(plan.pages.map((page) => page.pageId)).size !== plan.pages.length) {
    throw new Error("DOCUMENT_PACKAGE_PAGES_UNACCOUNTED");
  }
  const keys = new Set(plan.documents.map((document) => document.documentKey));
  if (keys.size !== plan.documents.length) throw new Error("DOCUMENT_PACKAGE_DOCUMENTS_INVALID");
  for (const page of plan.pages) {
    if (page.disposition === "included") {
      if (!page.documentKey || page.position === null || !keys.has(page.documentKey)) {
        throw new Error("DOCUMENT_PACKAGE_DOCUMENTS_INVALID");
      }
    } else if (!page.reasonKey || page.documentKey || page.position !== null) {
      throw new Error("DOCUMENT_PACKAGE_DOCUMENTS_INVALID");
    }
  }
  for (const document of plan.documents) {
    const count = plan.pages.filter((page) => page.documentKey === document.documentKey).length;
    if (count !== document.pageCount || count < 1) {
      throw new Error("DOCUMENT_PACKAGE_DOCUMENTS_INVALID");
    }
  }
}

export function packageManifest(input: {
  dossierId: string;
  uploadSessionId: string;
  version: number;
  origin: string;
  plan: DocumentPackagePlan;
}) {
  return canonicalJson({
    schemaVersion: "azylgo.document-package.manifest.v1",
    dossierId: input.dossierId,
    uploadSessionId: input.uploadSessionId,
    version: input.version,
    origin: input.origin,
    documents: input.plan.documents.map((document) => ({
      documentKey: document.documentKey,
      position: document.position,
      classificationKey: document.classificationKey,
      pageCount: document.pageCount,
    })),
    pages: input.plan.pages.map((page) => ({
      pageId: page.pageId,
      pageVersionId: page.pageVersionId,
      sourceOrdinal: page.sourceOrdinal,
      disposition: page.disposition,
      documentKey: page.documentKey,
      position: page.position,
      rotationDegrees: page.rotationDegrees,
      duplicateOfPageId: page.duplicateOfPageId,
      reasonKey: page.reasonKey,
    })),
    warnings: input.plan.warnings.map((warning) => ({
      kind: warning.kind,
      severity: warning.severity,
      pageId: warning.pageId,
      documentKey: warning.documentKey,
    })),
  });
}

/**
 * Writes one immutable package version plus its review task. Titles, warning
 * details and the manifest are encrypted; no document content is ever written
 * to a log, a URL or an idempotency response.
 */
export async function persistDocumentPackageVersion(input: {
  db: D1Database;
  dossierId: string;
  uploadSessionId: string;
  version: number;
  origin: "automatic" | "manual_fallback" | "staff_correction";
  createdByKind: "system" | "staff";
  createdById: string;
  plan: DocumentPackagePlan;
  supersedesPackageId: string | null;
  mutationId: string;
  extraStatements?: (packageId: string) => D1PreparedStatement[];
}) {
  assertCompletePlan(input.plan, input.plan.pages.length);
  const packageId = opaqueId("pkg");
  const manifest = packageManifest({
    dossierId: input.dossierId,
    uploadSessionId: input.uploadSessionId,
    version: input.version,
    origin: input.origin,
    plan: input.plan,
  });
  const keyring = await dossierKeyring();
  const manifestEncrypted = await encryptDossierJson(JSON.parse(manifest), {
    dossierId: input.dossierId,
    kind: "document-package-manifest",
    id: packageId,
    version: input.version,
  }, keyring);
  const manifestSha256 = await sha256Hex(manifest);
  const excludedCount = input.plan.pages.filter((page) => page.disposition !== "included").length;
  const reviewId = `pkgreview_${(await sha256Hex(`${packageId}:${input.version}`)).slice(0, 40)}`;
  const guard = "EXISTS (SELECT 1 FROM dossiers WHERE id = ? AND last_mutation_id = ?)";

  const statements: D1PreparedStatement[] = [
    input.db.prepare(`INSERT INTO dossier_document_packages
        (id, dossier_id, upload_session_id, version, status, origin,
         manifest_encrypted, manifest_sha256, source_page_count, accounted_page_count,
         document_count, excluded_page_count, warning_count, created_by_kind, created_by_id)
      SELECT ?, ?, ?, ?, 'proposed', ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE ${guard}`
    ).bind(
      packageId, input.dossierId, input.uploadSessionId, input.version, input.origin,
      manifestEncrypted, manifestSha256, input.plan.pages.length, input.plan.pages.length,
      input.plan.documents.length, excludedCount, input.plan.warnings.length,
      input.createdByKind, input.createdById, input.dossierId, input.mutationId,
    ),
  ];
  for (const document of input.plan.documents) {
    const documentRowId = opaqueId("pkgdoc");
    const titlePlEncrypted = await encryptDossierText(document.titlePl, {
      dossierId: input.dossierId,
      kind: "document-package-title",
      id: documentRowId,
      version: 1,
    }, keyring);
    const titleApplicantEncrypted = document.titleApplicant
      ? await encryptDossierText(document.titleApplicant, {
          dossierId: input.dossierId,
          kind: "document-package-title-applicant",
          id: documentRowId,
          version: 1,
        }, keyring)
      : null;
    statements.push(input.db.prepare(`INSERT INTO dossier_document_package_documents
        (id, package_id, dossier_id, document_key, position, classification_key,
         title_pl_encrypted, title_applicant_encrypted, applicant_language_tag, page_count)
      SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
      WHERE EXISTS (SELECT 1 FROM dossier_document_packages WHERE id = ?)`
    ).bind(
      documentRowId, packageId, input.dossierId, document.documentKey, document.position,
      document.classificationKey, titlePlEncrypted, titleApplicantEncrypted,
      document.applicantLanguageTag, document.pageCount, packageId,
    ));
  }
  for (const page of input.plan.pages) {
    statements.push(input.db.prepare(`INSERT INTO dossier_document_package_pages
        (id, package_id, dossier_id, page_id, page_version_id, disposition,
         document_key, position, rotation_degrees, duplicate_of_page_id,
         reason_key, source_ordinal)
      SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
      WHERE EXISTS (SELECT 1 FROM dossier_document_packages WHERE id = ?)`
    ).bind(
      opaqueId("pkgpage"), packageId, input.dossierId, page.pageId, page.pageVersionId,
      page.disposition, page.documentKey, page.position, page.rotationDegrees,
      page.duplicateOfPageId, page.reasonKey, page.sourceOrdinal, packageId,
    ));
  }
  for (const warning of input.plan.warnings) {
    const warningId = opaqueId("pkgwarn");
    const detailEncrypted = await encryptDossierJson({
      kind: warning.kind,
      detail: warning.detail,
    }, {
      dossierId: input.dossierId,
      kind: "document-package-warning",
      id: warningId,
      version: 1,
    }, keyring);
    statements.push(input.db.prepare(`INSERT INTO dossier_document_package_warnings
        (id, package_id, dossier_id, warning_kind, severity, page_id, document_key, detail_encrypted)
      SELECT ?, ?, ?, ?, ?, ?, ?, ?
      WHERE EXISTS (SELECT 1 FROM dossier_document_packages WHERE id = ?)`
    ).bind(
      warningId, packageId, input.dossierId, warning.kind, warning.severity,
      warning.pageId, warning.documentKey, detailEncrypted, packageId,
    ));
  }
  if (input.supersedesPackageId) {
    statements.push(input.db.prepare(`UPDATE dossier_document_packages
      SET status = 'superseded', superseded_by_package_id = ?, updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND dossier_id = ? AND status = 'proposed'`
    ).bind(packageId, input.supersedesPackageId, input.dossierId));
    statements.push(input.db.prepare(`UPDATE dossier_review_items
      SET status = 'superseded', revision = revision + 1, updated_at = CURRENT_TIMESTAMP
      WHERE dossier_id = ? AND review_kind = ? AND target_kind = ? AND target_id = ?
        AND status IN ('open','claimed')`
    ).bind(input.dossierId, PACKAGE_REVIEW_KIND, PACKAGE_REVIEW_TARGET_KIND, input.supersedesPackageId));
  }
  statements.push(input.db.prepare(`INSERT OR IGNORE INTO dossier_review_items
      (id, dossier_id, review_kind, target_kind, target_id, target_version,
       required_review_level, priority, status)
    SELECT ?, ?, ?, ?, ?, ?, 'R1', 40, 'open'
    WHERE EXISTS (SELECT 1 FROM dossier_document_packages WHERE id = ?)`
  ).bind(
    reviewId, input.dossierId, PACKAGE_REVIEW_KIND, PACKAGE_REVIEW_TARGET_KIND,
    packageId, input.version, packageId,
  ));
  statements.push(...(input.extraStatements?.(packageId) ?? []));

  const results = await input.db.batch(statements);
  if (Number(results[0]?.meta.changes ?? 0) !== 1) {
    throw new Error("DOCUMENT_PACKAGE_PERSISTENCE_CONFLICT");
  }
  return { packageId, reviewId, manifestSha256, version: input.version };
}

/**
 * Creates the package-level analysis job once every uploaded file of the
 * session has been isolated. The job is anchored on the first stored asset so
 * that it reuses the existing per-asset processing boundary and lease model.
 */
export async function ensureDocumentPackageJob(input: {
  db: D1Database;
  dossierId: string;
  uploadSessionId: string;
}): Promise<string[]> {
  const state = await input.db.prepare(`SELECT
      (SELECT COUNT(*) FROM dossier_processing_jobs job
        JOIN source_assets asset ON asset.id = job.source_asset_id
        WHERE asset.upload_session_id = ? AND job.stage = 'isolation'
          AND job.status IN ('queued','processing','partial')) AS pending_isolation,
      (SELECT COUNT(*) FROM dossier_document_packages
        WHERE upload_session_id = ?) AS package_versions,
      (SELECT id FROM source_assets WHERE dossier_id = ? AND upload_session_id = ?
        AND status <> 'deleted' ORDER BY created_at, id LIMIT 1) AS anchor_asset_id`
  ).bind(
    input.uploadSessionId, input.uploadSessionId, input.dossierId, input.uploadSessionId,
  ).first<{
    pending_isolation: number;
    package_versions: number;
    anchor_asset_id: string | null;
  }>();
  if (!state?.anchor_asset_id
    || Number(state.pending_isolation ?? 0) > 0
    || Number(state.package_versions ?? 0) > 0) {
    return [];
  }
  const plan = await planDocumentPackageJob({
    dossierId: input.dossierId,
    uploadSessionId: input.uploadSessionId,
    attempt: 1,
  });
  await input.db.batch([
    input.db.prepare(`INSERT OR IGNORE INTO dossier_processing_jobs
        (id, dossier_id, source_asset_id, stage, priority, input_version)
      VALUES (?, ?, ?, 'classification', 55, ?)`
    ).bind(plan.processingJobId, input.dossierId, state.anchor_asset_id, plan.inputVersion),
    input.db.prepare(`INSERT OR IGNORE INTO dossier_document_package_runs
        (id, dossier_id, upload_session_id, processing_job_id)
      SELECT ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM dossier_processing_jobs WHERE id = ?)`
    ).bind(
      plan.packageRunId, input.dossierId, input.uploadSessionId,
      plan.processingJobId, plan.processingJobId,
    ),
  ]);
  return [plan.processingJobId];
}

export async function persistedDocumentPackageRun(db: D1Database, jobId: string) {
  return db.prepare(`SELECT id, status, package_id, private_ai_result_digest AS result_digest,
      private_ai_attempt_id AS attempt_id
    FROM dossier_document_package_runs WHERE processing_job_id = ? AND status <> 'pending'`
  ).bind(jobId).first<{
    id: string;
    status: string;
    package_id: string | null;
    result_digest: string | null;
    attempt_id: string | null;
  }>();
}

async function bumpDossierRevision(db: D1Database, dossierId: string, mutationId: string) {
  const result = await db.prepare(`UPDATE dossiers SET revision = revision + 1,
      last_mutation_id = ?, updated_at = CURRENT_TIMESTAMP
    WHERE id = ? AND status = 'active'`
  ).bind(mutationId, dossierId).run();
  if (!Number(result.meta.changes ?? 0)) throw new Error("DOCUMENT_PACKAGE_DOSSIER_LOCKED");
}

export async function publishDocumentPackageProposal(input: {
  db: D1Database;
  job: DossierProcessingJob;
  prepared: PreparedDocumentPackageAnalysis;
  result: PrivateAiGroundedResult;
  privateAiManifestDigest: string;
  privateAiDeploymentDigest: string;
}) {
  const existing = await persistedDocumentPackageRun(input.db, input.job.id);
  if (existing?.status === "ready") {
    if (existing.result_digest !== input.result.resultDigest) {
      throw new Error("DOCUMENT_PACKAGE_RESULT_CONFLICT");
    }
    return { state: "persisted" as const, packageId: existing.package_id };
  }
  const plan = documentPackagePlanFromResult(input.prepared, input.result);
  assertCompletePlan(plan, input.prepared.sources.length);
  const mutation = `package:${input.job.id}:${input.result.resultDigest.slice(7, 31)}`;
  await bumpDossierRevision(input.db, input.job.dossier_id, mutation);
  const created = await persistDocumentPackageVersion({
    db: input.db,
    dossierId: input.job.dossier_id,
    uploadSessionId: input.prepared.uploadSessionId,
    version: await nextPackageVersion(input.db, input.prepared.uploadSessionId),
    origin: "automatic",
    createdByKind: "system",
    createdById: "dossier-processing",
    plan,
    supersedesPackageId: (await livePackage(input.db, {
      dossierId: input.job.dossier_id,
      uploadSessionId: input.prepared.uploadSessionId,
    }))?.id ?? null,
    mutationId: mutation,
    extraStatements: (packageId) => [
      input.db.prepare(`UPDATE dossier_document_package_runs
        SET status = 'ready', package_id = ?, evaluation_run_id = ?, model_release_id = ?,
            prompt_release_id = ?, schema_release_id = ?, private_ai_manifest_id = ?,
            private_ai_manifest_digest = ?, private_ai_deployment_digest = ?,
            private_ai_result_digest = ?, private_ai_attempt_id = ?,
            completed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
        WHERE processing_job_id = ? AND status = 'pending'`
      ).bind(
        packageId,
        input.prepared.governance.evaluation_run_id,
        input.prepared.governance.model_release_id,
        input.prepared.governance.prompt_release_id,
        input.prepared.governance.schema_release_id,
        input.result.manifestId,
        input.privateAiManifestDigest,
        input.privateAiDeploymentDigest,
        input.result.resultDigest,
        input.result.attemptId,
        input.job.id,
      ),
    ],
  });
  return { state: "published" as const, packageId: created.packageId };
}

/**
 * Used when the private runtime is unavailable or rejects the package. The
 * applicant never receives a page editor: the work moves to a staff member with
 * an explicit manual-processing warning and every page preserved.
 */
export async function fallbackDocumentPackage(input: {
  db: D1Database;
  job: DossierProcessingJob;
  failureCode: string;
}) {
  const existing = await persistedDocumentPackageRun(input.db, input.job.id);
  if (existing) return { state: "persisted" as const, packageId: existing.package_id };
  const requested = parsePackageJobInput(input.job);
  const live = await livePackage(input.db, {
    dossierId: input.job.dossier_id,
    uploadSessionId: requested.uploadSessionId,
  });
  const pages = await readPackageSourcePages(input.db, {
    dossierId: input.job.dossier_id,
    uploadSessionId: requested.uploadSessionId,
  });
  if (!pages.length) {
    await input.db.prepare(`UPDATE dossier_document_package_runs
      SET status = 'manual_required', failure_code = ?, completed_at = CURRENT_TIMESTAMP,
          updated_at = CURRENT_TIMESTAMP
      WHERE processing_job_id = ? AND status = 'pending'`
    ).bind(input.failureCode.slice(0, 80), input.job.id).run();
    return { state: "empty" as const, packageId: null };
  }
  const plan = manualDocumentPackagePlan({
    pages: pages.map((page) => ({
      pageId: page.page_id,
      pageVersionId: page.page_version_id,
      assetId: page.asset_id,
      rotationDegrees: page.rotation_degrees,
    })),
    failureCode: input.failureCode,
  });
  const mutation = `packagemanual:${input.job.id}:${input.failureCode.slice(0, 40)}`;
  await bumpDossierRevision(input.db, input.job.dossier_id, mutation);
  const created = await persistDocumentPackageVersion({
    db: input.db,
    dossierId: input.job.dossier_id,
    uploadSessionId: requested.uploadSessionId,
    version: await nextPackageVersion(input.db, requested.uploadSessionId),
    origin: "manual_fallback",
    createdByKind: "system",
    createdById: "dossier-processing",
    plan,
    supersedesPackageId: live?.id ?? null,
    mutationId: mutation,
    extraStatements: (packageId) => [
      input.db.prepare(`UPDATE dossier_document_package_runs
        SET status = 'manual_required', failure_code = ?, package_id = NULL,
            completed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
        WHERE processing_job_id = ? AND status = 'pending'
          AND EXISTS (SELECT 1 FROM dossier_document_packages WHERE id = ?)`
      ).bind(input.failureCode.slice(0, 80), input.job.id, packageId),
    ],
  });
  return { state: "manual_required" as const, packageId: created.packageId };
}

export async function nextPackageVersion(db: D1Database, uploadSessionId: string) {
  const row = await db.prepare(`SELECT MAX(version) AS version
    FROM dossier_document_packages WHERE upload_session_id = ?`
  ).bind(uploadSessionId).first<{ version: number | null }>();
  return Number(row?.version ?? 0) + 1;
}

export async function livePackage(db: D1Database, input: {
  dossierId: string;
  uploadSessionId: string;
}) {
  return db.prepare(`SELECT id, version, status, origin, source_page_count,
      document_count, excluded_page_count, warning_count, created_at, updated_at,
      approved_at
    FROM dossier_document_packages
    WHERE dossier_id = ? AND upload_session_id = ? AND status <> 'superseded'
    ORDER BY version DESC LIMIT 1`
  ).bind(input.dossierId, input.uploadSessionId).first<{
    id: string;
    version: number;
    status: string;
    origin: string;
    source_page_count: number;
    document_count: number;
    excluded_page_count: number;
    warning_count: number;
    created_at: string;
    updated_at: string;
    approved_at: string | null;
  }>();
}
