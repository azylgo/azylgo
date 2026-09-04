import {
  canonicalJson,
  decryptDossierJson,
  decryptDossierText,
  dossierKeyring,
  encryptDossierJson,
  sha256Hex,
} from "@/lib/server/crypto/dossier-envelope";
import type {
  PrivateAiGroundedResult,
  PrivateAiInputBundle,
} from "@/lib/server/http/private-ai-service";
import type { DossierProcessingJob } from "./processing-jobs";

const ASSEMBLY_OPERATION = "assembly-classification";
const MAX_OCR_TEXT_BYTES = 256_000;
const MIN_GROUP_CONFIDENCE_BPS = 6_500;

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

type AssemblySource = {
  assembly_page_id: string;
  batch_id: string;
  upload_session_id: string;
  page_id: string;
  page_version_id: string;
  ocr_id: string;
  text_encrypted: string;
  language_tag: string | null;
};

type StoredSuggestion = {
  classificationKey: string;
  groupKey: string | null;
  title: string | null;
  pageNumber: number | null;
  isFirstPage: boolean | null;
};

type AssemblyReadRow = {
  page_id: string;
  page_version_id: string;
  source_page_number: number;
  asset_created_at: string;
  asset_id: string;
  assembly_page_id: string | null;
  suggestion_status: string | null;
  suggestion_encrypted: string | null;
  confidence_bps: number | null;
  job_status: string | null;
};

export type PreparedDocumentAssemblyClassification = {
  bundle: PrivateAiInputBundle;
  dossierId: string;
  assemblyPageId: string;
  batchId: string;
  pageId: string;
  pageVersionId: string;
  governance: GovernanceRelease;
  sourceKey: string;
};

export type DocumentAssemblyPlan = {
  batchId: string;
  assemblyPageId: string;
  processingJobId: string;
  inputVersion: string;
};

function stablePart(value: string) {
  return sha256Hex(value).then((digest) => digest.slice(0, 40));
}

export async function planDocumentAssemblyPage(input: {
  dossierId: string;
  uploadSessionId: string;
  pageId: string;
  pageVersionId: string;
}) : Promise<DocumentAssemblyPlan> {
  const [batchPart, pagePart] = await Promise.all([
    stablePart(`${input.dossierId}:${input.uploadSessionId}`),
    stablePart(`${input.dossierId}:${input.uploadSessionId}:${input.pageId}`),
  ]);
  const batchId = `assembly_${batchPart}`;
  const assemblyPageId = `assemblypage_${pagePart}`;
  const processingJobId = `jobassembly_${pagePart}`;
  return {
    batchId,
    assemblyPageId,
    processingJobId,
    inputVersion: canonicalJson({
      assemblyBatchId: batchId,
      operation: ASSEMBLY_OPERATION,
      pageId: input.pageId,
      pageVersionId: input.pageVersionId,
      uploadSessionId: input.uploadSessionId,
    }),
  };
}

function parseInputVersion(job: DossierProcessingJob) {
  let value: unknown;
  try {
    value = JSON.parse(job.input_version);
  } catch {
    throw new Error("DOCUMENT_ASSEMBLY_INPUT_INVALID");
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("DOCUMENT_ASSEMBLY_INPUT_INVALID");
  }
  const record = value as Record<string, unknown>;
  const exactKeys = [
    "assemblyBatchId", "operation", "pageId", "pageVersionId", "uploadSessionId",
  ];
  if (Object.keys(record).length !== exactKeys.length
    || exactKeys.some((key) => !(key in record))
    || record.operation !== ASSEMBLY_OPERATION
    || exactKeys.filter((key) => key !== "operation").some((key) => (
      typeof record[key] !== "string"
      || !/^[A-Za-z0-9:_-]{8,160}$/.test(String(record[key]))
    ))) {
    throw new Error("DOCUMENT_ASSEMBLY_INPUT_INVALID");
  }
  return {
    batchId: String(record.assemblyBatchId),
    pageId: String(record.pageId),
    pageVersionId: String(record.pageVersionId),
    uploadSessionId: String(record.uploadSessionId),
  };
}

export function isDocumentAssemblyJob(job: Pick<DossierProcessingJob, "stage" | "input_version">) {
  if (job.stage !== "classification") return false;
  try {
    const value = JSON.parse(job.input_version) as { operation?: unknown };
    return value?.operation === ASSEMBLY_OPERATION;
  } catch {
    return false;
  }
}

function direction(language: string | null): "ltr" | "rtl" | "auto" {
  if (!language) return "auto";
  return /^(?:ar|fa|ps|ur)(?:-|$)/i.test(language) ? "rtl" : "ltr";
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

export async function prepareDocumentAssemblyClassification(input: {
  db: D1Database;
  job: DossierProcessingJob;
  maximumCiphertextBytes: number;
}): Promise<PreparedDocumentAssemblyClassification> {
  if (!isDocumentAssemblyJob(input.job)) throw new Error("DOCUMENT_ASSEMBLY_JOB_REQUIRED");
  const requested = parseInputVersion(input.job);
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
  const source = await input.db.prepare(`SELECT
      assembly_page.id AS assembly_page_id,
      batch.id AS batch_id,
      batch.upload_session_id,
      page.id AS page_id,
      version.id AS page_version_id,
      ocr.id AS ocr_id,
      ocr.text_encrypted,
      ocr.language_tag
    FROM dossier_document_assembly_pages assembly_page
    JOIN dossier_document_assembly_batches batch ON batch.id = assembly_page.batch_id
    JOIN dossier_pages page ON page.id = assembly_page.page_id
    JOIN dossier_page_versions version ON version.id = assembly_page.source_page_version_id
      AND version.page_id = page.id
    JOIN dossier_processing_artifacts artifact ON artifact.id = (
      SELECT candidate.id FROM dossier_processing_artifacts candidate
      WHERE candidate.page_version_id = version.id
        AND candidate.artifact_kind = 'ocr' AND candidate.status = 'ready'
      ORDER BY candidate.created_at DESC, candidate.id DESC LIMIT 1
    )
    JOIN dossier_ocr_artifacts ocr ON ocr.processing_artifact_id = artifact.id
      AND ocr.page_version_id = version.id
    WHERE assembly_page.processing_job_id = ? AND assembly_page.status = 'pending'
      AND assembly_page.dossier_id = ? AND batch.dossier_id = ? AND batch.status = 'open'
      AND batch.id = ? AND batch.upload_session_id = ?
      AND page.id = ? AND version.id = ? AND page.source_asset_id = ?
      AND page.status = 'active'`
  ).bind(
    input.job.id,
    input.job.dossier_id,
    input.job.dossier_id,
    requested.batchId,
    requested.uploadSessionId,
    requested.pageId,
    requested.pageVersionId,
    input.job.source_asset_id,
  ).first<AssemblySource>();
  if (!source) throw new Error("DOCUMENT_ASSEMBLY_SOURCE_UNAVAILABLE");
  const text = await decryptDossierText(source.text_encrypted, {
    dossierId: input.job.dossier_id,
    kind: "ocr-text",
    id: source.ocr_id,
    version: 1,
  }, keyring);
  const textBytes = new TextEncoder().encode(text).byteLength;
  if (textBytes < 1
    || textBytes > MAX_OCR_TEXT_BYTES
    || textBytes > Math.min(input.maximumCiphertextBytes, MAX_OCR_TEXT_BYTES)) {
    throw new Error("DOCUMENT_ASSEMBLY_SOURCE_UNAVAILABLE");
  }
  const sourceDigest = `sha256:${await sha256Hex(text)}`;
  const sourceDocumentVersionId = `assembly_${source.batch_id}`;
  const sourceKey = `${sourceDocumentVersionId}\u00001\u0000${sourceDigest}`;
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
      purpose: "Suggest document boundaries and page order. The applicant must confirm or correct every suggestion.",
      privacy: "Use only the supplied OCR text. Never request or infer an original image.",
      claims: {
        "document.classification_key": "A stable semantic key, or unknown.",
        "document.group_key": "Only an identifier unique to this exact physical or logical document. Never use a person, case, proceeding, authority, or other reference that can be shared by separate documents. Omit when absent.",
        "document.title": "A short source-grounded document title without inventing facts.",
        "document.page_number": "The printed page number as an integer. Omit when absent.",
        "document.is_first_page": "True only when the source supports that this is the first page.",
      },
    },
  });
  if (query.length > 24_000) throw new Error("PRIVATE_AI_GOVERNANCE_TOO_LARGE");
  return {
    bundle: {
      schemaVersion: "azylgo.private-ai.input.v1",
      sources: [{
        documentVersionId: sourceDocumentVersionId,
        page: 1,
        sourceDigest,
        mediaType: "text/plain; charset=utf-8",
        ...(source.language_tag ? { language: source.language_tag } : {}),
        direction: direction(source.language_tag),
        text,
      }],
      task: {
        instructionsKey: "document_assembly.page_classification.v1",
        jurisdiction: "PL",
        query,
      },
    },
    dossierId: input.job.dossier_id,
    assemblyPageId: source.assembly_page_id,
    batchId: source.batch_id,
    pageId: source.page_id,
    pageVersionId: source.page_version_id,
    governance,
    sourceKey,
  };
}

function claimValue(result: PrivateAiGroundedResult, id: string) {
  return result.claims.find((claim) => claim.claimId === id);
}

function stringValue(value: unknown, maximum: number) {
  if (typeof value !== "string") return null;
  const normalized = value.normalize("NFKC").trim().replace(/\s+/g, " ");
  return normalized && normalized.length <= maximum ? normalized : null;
}

function safeClassification(value: unknown) {
  const normalized = stringValue(value, 120)?.toLowerCase().replace(/[^a-z0-9_.:-]+/g, "_");
  return normalized && /^[a-z][a-z0-9_.:-]{0,119}$/.test(normalized) ? normalized : "unknown";
}

function confidence(certainty: string | undefined) {
  return certainty === "observed" ? 9_000 : certainty === "inferred" ? 6_500 : 3_000;
}

function suggestionFromResult(
  prepared: PreparedDocumentAssemblyClassification,
  result: PrivateAiGroundedResult,
): { value: StoredSuggestion; confidenceBps: number } {
  for (const claim of result.claims) {
    if (claim.sourceAnchors.some((anchor) => (
      `${anchor.documentVersionId}\u0000${anchor.page}\u0000${anchor.sourceDigest}` !== prepared.sourceKey
    ))) {
      throw new Error("PRIVATE_AI_UNGROUNDED_RESULT");
    }
  }
  const classification = claimValue(result, "document.classification_key");
  const group = claimValue(result, "document.group_key");
  const title = claimValue(result, "document.title");
  const pageNumber = claimValue(result, "document.page_number");
  const isFirstPage = claimValue(result, "document.is_first_page");
  const groupKey = group?.certainty === "observed" ? stringValue(group.value, 160) : null;
  const numericPage = pageNumber?.certainty === "observed"
    && typeof pageNumber.value === "number"
    && Number.isInteger(pageNumber.value)
    && pageNumber.value >= 1
    && pageNumber.value <= 2_000
    ? pageNumber.value
    : null;
  return {
    value: {
      classificationKey: safeClassification(classification?.value),
      groupKey: groupKey && groupKey.length >= 4 ? groupKey : null,
      title: stringValue(title?.value, 200),
      pageNumber: numericPage,
      isFirstPage: isFirstPage?.certainty === "observed" && typeof isFirstPage.value === "boolean"
        ? isFirstPage.value
        : null,
    },
    confidenceBps: groupKey ? confidence(group?.certainty) : confidence(classification?.certainty),
  };
}

export async function persistedDocumentAssemblyResult(db: D1Database, jobId: string) {
  return db.prepare(`SELECT private_ai_result_digest AS result_digest,
      private_ai_attempt_id AS attempt_id
    FROM dossier_document_assembly_pages
    WHERE processing_job_id = ? AND status = 'ready'
      AND private_ai_result_digest IS NOT NULL AND private_ai_attempt_id IS NOT NULL`
  ).bind(jobId).first<{ result_digest: string; attempt_id: string }>();
}

export async function publishDocumentAssemblyClassification(input: {
  db: D1Database;
  job: DossierProcessingJob;
  runId: string;
  workerId: string;
  prepared: PreparedDocumentAssemblyClassification;
  result: PrivateAiGroundedResult;
  privateAiManifestDigest: string;
  privateAiDeploymentDigest: string;
}) {
  if (input.result.attemptId !== input.job.private_ai_attempt_id) {
    throw new Error("PRIVATE_AI_ATTEMPT_MISMATCH");
  }
  const existing = await persistedDocumentAssemblyResult(input.db, input.job.id);
  if (existing) {
    if (existing.result_digest !== input.result.resultDigest
      || existing.attempt_id !== input.result.attemptId) {
      throw new Error("DOCUMENT_ASSEMBLY_RESULT_CONFLICT");
    }
    return { state: "persisted" as const };
  }
  const suggestion = suggestionFromResult(input.prepared, input.result);
  const encrypted = await encryptDossierJson(suggestion.value, {
    dossierId: input.prepared.dossierId,
    kind: "assembly-suggestion",
    id: input.prepared.assemblyPageId,
    version: 1,
  });
  const mutation = `assembly:${input.job.id}:${input.result.resultDigest.slice(7, 31)}`;
  const results = await input.db.batch([
    input.db.prepare(`UPDATE dossiers SET revision = revision + 1,
        last_mutation_id = ?, updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND status = 'active'
        AND EXISTS (SELECT 1 FROM dossier_processing_jobs job
          JOIN dossier_processing_runs run ON run.job_id = job.id
          WHERE job.id = ? AND job.status = 'processing' AND job.lease_owner = ?
            AND run.id = ? AND run.status = 'started')
        AND EXISTS (SELECT 1 FROM dossier_document_assembly_pages page
          JOIN dossier_document_assembly_batches batch ON batch.id = page.batch_id
          WHERE page.id = ? AND page.status = 'pending'
            AND batch.id = ? AND batch.status = 'open')`
    ).bind(
      mutation,
      input.prepared.dossierId,
      input.job.id,
      input.workerId,
      input.runId,
      input.prepared.assemblyPageId,
      input.prepared.batchId,
    ),
    input.db.prepare(`UPDATE dossier_document_assembly_pages
      SET status = 'ready', suggestion_encrypted = ?, confidence_bps = ?,
          evaluation_run_id = ?, model_release_id = ?, prompt_release_id = ?,
          schema_release_id = ?, private_ai_manifest_id = ?,
          private_ai_manifest_digest = ?, private_ai_deployment_digest = ?,
          private_ai_result_digest = ?, private_ai_attempt_id = ?,
          completed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND processing_job_id = ? AND status = 'pending'
        AND EXISTS (SELECT 1 FROM dossiers WHERE id = ? AND last_mutation_id = ?)`
    ).bind(
      encrypted,
      suggestion.confidenceBps,
      input.prepared.governance.evaluation_run_id,
      input.prepared.governance.model_release_id,
      input.prepared.governance.prompt_release_id,
      input.prepared.governance.schema_release_id,
      input.result.manifestId,
      input.privateAiManifestDigest,
      input.privateAiDeploymentDigest,
      input.result.resultDigest,
      input.result.attemptId,
      input.prepared.assemblyPageId,
      input.job.id,
      input.prepared.dossierId,
      mutation,
    ),
    input.db.prepare(`UPDATE dossier_document_assembly_batches
      SET revision = revision + 1, updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND dossier_id = ? AND status = 'open'
        AND EXISTS (SELECT 1 FROM dossiers WHERE id = ? AND last_mutation_id = ?)`
    ).bind(
      input.prepared.batchId,
      input.prepared.dossierId,
      input.prepared.dossierId,
      mutation,
    ),
  ]);
  if (results.some((result) => Number(result?.meta.changes ?? 0) !== 1)) {
    throw new Error("DOCUMENT_ASSEMBLY_PERSISTENCE_CONFLICT");
  }
  return { state: "published" as const };
}

function normalizedGroupKey(value: string) {
  return value.normalize("NFKC").toLocaleLowerCase("und").replace(/\s+/g, " ").trim();
}

export async function readDocumentAssemblySuggestion(input: {
  db: D1Database;
  dossierId: string;
  uploadSessionId: string;
}) {
  if (!/^[A-Za-z0-9_-]{8,180}$/.test(input.uploadSessionId)) {
    throw new Error("DOCUMENT_ASSEMBLY_SESSION_INVALID");
  }
  const batch = await input.db.prepare(`SELECT id, status, revision, accepted_at,
      created_at, updated_at
    FROM dossier_document_assembly_batches
    WHERE dossier_id = ? AND upload_session_id = ?`
  ).bind(input.dossierId, input.uploadSessionId).first<{
    id: string;
    status: string;
    revision: number;
    accepted_at: string | null;
    created_at: string;
    updated_at: string;
  }>();
  if (!batch) return null;
  const pages = await input.db.prepare(`SELECT
      page.id AS page_id,
      latest.id AS page_version_id,
      page.source_page_number,
      asset.created_at AS asset_created_at,
      asset.id AS asset_id,
      assembly_page.id AS assembly_page_id,
      assembly_page.status AS suggestion_status,
      assembly_page.suggestion_encrypted,
      assembly_page.confidence_bps,
      job.status AS job_status
    FROM dossier_pages page
    JOIN source_assets asset ON asset.id = page.source_asset_id
    JOIN dossier_page_versions latest ON latest.page_id = page.id
      AND latest.version = (SELECT MAX(candidate.version)
        FROM dossier_page_versions candidate WHERE candidate.page_id = page.id)
    LEFT JOIN dossier_document_assembly_pages assembly_page
      ON assembly_page.batch_id = ? AND assembly_page.page_id = page.id
    LEFT JOIN dossier_processing_jobs job ON job.id = assembly_page.processing_job_id
    WHERE page.dossier_id = ? AND asset.upload_session_id = ?
      AND page.status = 'active' AND asset.status <> 'deleted'
    ORDER BY asset.created_at ASC, asset.id ASC, page.source_page_number ASC, page.id ASC`
  ).bind(batch.id, input.dossierId, input.uploadSessionId).all<AssemblyReadRow>();
  const keyring = await dossierKeyring();
  const decoded = await Promise.all(pages.results.map(async (row, ordinal) => {
    let suggestion: StoredSuggestion | null = null;
    if (row.suggestion_status === "ready" && row.suggestion_encrypted && row.assembly_page_id) {
      try {
        suggestion = await decryptDossierJson<StoredSuggestion>(row.suggestion_encrypted, {
          dossierId: input.dossierId,
          kind: "assembly-suggestion",
          id: row.assembly_page_id,
          version: 1,
        }, keyring);
      } catch {
        suggestion = null;
      }
    }
    const confidenceBps = Number(row.confidence_bps ?? 0);
    const assisted = Boolean(
      suggestion
      && suggestion.groupKey
      && suggestion.classificationKey !== "unknown"
      && confidenceBps >= MIN_GROUP_CONFIDENCE_BPS,
    );
    return { row, ordinal, suggestion, confidenceBps, assisted };
  }));
  const groups = new Map<string, typeof decoded>();
  for (const item of decoded) {
    const groupKey = item.assisted && item.suggestion?.groupKey
      ? `ai:${item.suggestion.classificationKey}:${normalizedGroupKey(item.suggestion.groupKey)}`
      : `page:${item.row.page_id}`;
    const group = groups.get(groupKey) ?? [];
    group.push(item);
    groups.set(groupKey, group);
  }
  const grouped = [...groups.values()]
    .sort((left, right) => Math.min(...left.map((item) => item.ordinal))
      - Math.min(...right.map((item) => item.ordinal)))
    .map((group, groupIndex) => {
      const numbered = group.every((item) => item.suggestion?.pageNumber != null)
        && new Set(group.map((item) => item.suggestion?.pageNumber)).size === group.length;
      const ordered = [...group].sort((left, right) => numbered
        ? Number(left.suggestion?.pageNumber) - Number(right.suggestion?.pageNumber)
        : left.ordinal - right.ordinal);
      const titleCandidate = [...group]
        .filter((item) => item.suggestion?.title)
        .sort((left, right) => right.confidenceBps - left.confidenceBps)[0];
      const classifications = new Set(group.map((item) => item.suggestion?.classificationKey ?? "unknown"));
      return {
        id: `suggested_group_${groupIndex + 1}`,
        title: titleCandidate?.suggestion?.title ?? null,
        classificationKey: classifications.size === 1 ? [...classifications][0] : "unknown",
        confidenceBps: Math.min(...group.map((item) => item.confidenceBps || 3_000)),
        assisted: group.length > 1 && group.every((item) => item.assisted),
        pages: ordered.map((item) => ({
          pageId: item.row.page_id,
          pageVersionId: item.row.page_version_id,
        })),
      };
    });
  const readyCount = decoded.filter((item) => item.suggestion !== null).length;
  const pendingCount = decoded.filter((item) => item.suggestion === null
    && ["queued", "processing", "partial"].includes(item.row.job_status ?? "")).length;
  const blockedCount = decoded.length - readyCount - pendingCount;
  const assistanceState = readyCount === decoded.length && decoded.length > 0
    ? "ready"
    : pendingCount > 0 && readyCount === 0
      ? "processing"
      : readyCount > 0
        ? "partial"
        : "manual_required";
  return {
    id: batch.id,
    status: batch.status,
    revision: batch.revision,
    assistance: {
      state: assistanceState,
      total: decoded.length,
      ready: readyCount,
      pending: pendingCount,
      blocked: blockedCount,
    },
    groups: grouped,
    acceptedAt: batch.accepted_at,
    createdAt: batch.created_at,
    updatedAt: batch.updated_at,
  };
}
