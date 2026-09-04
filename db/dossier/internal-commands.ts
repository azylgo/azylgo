import {
  canonicalJson,
  encryptDossierJson,
  encryptDossierText,
  opaqueId,
  sha256Hex,
} from "@/lib/server/crypto/dossier-envelope";
import { requirePositiveInteger, requireString } from "@/lib/server/http/private-api";
import { appendAudit } from "./audit";
import { DossierError } from "./errors";
import { runIdempotent } from "./idempotency";
import type { DossierRow, ServicePrincipal, StaffPrincipal } from "./types";
import { DOSSIER_CAPABILITIES } from "@/lib/server/authorization/dossier-authority";
import { requireCapability } from "@/lib/server/authorization/principal";
import { adminRead, executeAdminMutation } from "./admin-commands";

type InternalContext = {
  db: D1Database;
  principal: StaffPrincipal | ServicePrincipal;
  requestId: string;
  idempotencyKey: string;
  expectedRevision: number;
  path: readonly string[];
  body: Record<string, unknown>;
};

function opaque(value: unknown, field: string) {
  if (typeof value !== "string" || !/^[A-Za-z0-9:_-]{8,180}$/.test(value)) {
    throw new DossierError("BAD_REQUEST", `${field} is invalid.`);
  }
  return value;
}

function safeKey(value: unknown, field: string) {
  if (typeof value !== "string" || !/^[a-z][a-z0-9_.:-]{0,119}$/.test(value)) {
    throw new DossierError("BAD_REQUEST", `${field} is invalid.`);
  }
  return value;
}

function sha(value: unknown, field: string) {
  if (typeof value !== "string" || !/^[0-9a-f]{64}$/.test(value)) {
    throw new DossierError("BAD_REQUEST", `${field} must be a lowercase SHA-256 digest.`);
  }
  return value;
}

function storageKey(value: unknown, field: string) {
  if (typeof value !== "string" || value.length < 1 || value.length > 800
    || /[\u0000-\u001F\u007F]/.test(value) || value.split("/").includes("..")) {
    throw new DossierError("BAD_REQUEST", `${field} is invalid.`);
  }
  return value;
}

function integer(value: unknown, field: string, minimum: number, maximum: number) {
  if (!Number.isInteger(value) || Number(value) < minimum || Number(value) > maximum) {
    throw new DossierError("BAD_REQUEST", `${field} is invalid.`);
  }
  return Number(value);
}

async function dossier(db: D1Database, dossierId: string) {
  const row = await db.prepare(`SELECT id, owner_account_id, intake_id, status,
      revision, last_mutation_id, created_at, updated_at FROM dossiers WHERE id = ?`
  ).bind(dossierId).first<DossierRow>();
  if (!row || row.status === "deleted") throw new DossierError("NOT_FOUND", "The dossier was not found.", 404);
  if (row.status !== "active") throw new DossierError("DOSSIER_LOCKED", "The dossier is locked.", 423);
  return row;
}

function cas(db: D1Database, row: DossierRow, expected: number, mutation: string) {
  return db.prepare(`UPDATE dossiers SET revision = revision + 1,
      last_mutation_id = ?, updated_at = CURRENT_TIMESTAMP
    WHERE id = ? AND revision = ? AND status = 'active'`
  ).bind(mutation, row.id, expected);
}

async function assertCas(db: D1Database, dossierId: string, result: D1Result<unknown> | undefined) {
  if (Number(result?.meta.changes ?? 0)) return;
  const current = await db.prepare("SELECT revision, status FROM dossiers WHERE id = ?")
    .bind(dossierId).first<{ revision: number; status: string }>();
  if (!current) throw new DossierError("NOT_FOUND", "The dossier was not found.", 404);
  if (current.status !== "active") throw new DossierError("DOSSIER_LOCKED", "The dossier is locked.", 423);
  throw new DossierError("PRECONDITION_FAILED", "The dossier changed concurrently.", 412, {
    currentVersion: current.revision,
    retryable: true,
  });
}

async function verifiedInferenceRelease(input: {
  db: D1Database;
  modelReleaseId: string;
  promptReleaseId: string;
  schemaReleaseId?: string;
  evaluationRunId: string;
}) {
  const row = await input.db.prepare(`SELECT evaluation.id
    FROM ai_evaluation_runs evaluation
    JOIN ai_model_releases model ON model.id = evaluation.model_release_id
    JOIN ai_prompt_releases prompt ON prompt.id = evaluation.prompt_release_id
    LEFT JOIN extraction_schema_releases schema ON schema.id = evaluation.schema_release_id
    WHERE evaluation.id = ? AND evaluation.decision = 'pass'
      AND model.id = ? AND model.status IN ('approved','active') AND model.risk_tier <> 'prohibited'
      AND prompt.id = ? AND prompt.status IN ('approved','active')
      AND (? IS NULL OR (schema.id = ? AND schema.status IN ('approved','active')))`
  ).bind(
    input.evaluationRunId,
    input.modelReleaseId,
    input.promptReleaseId,
    input.schemaReleaseId ?? null,
    input.schemaReleaseId ?? null,
  ).first<{ id: string }>();
  if (!row) {
    throw new DossierError(
      "FORBIDDEN",
      "Only an approved inference release with a passing evaluation may publish proposals.",
      403,
    );
  }
}

async function publishPageVersion(context: InternalContext) {
  requireCapability(context.principal, DOSSIER_CAPABILITIES.ops);
  if (context.principal.kind !== "staff") {
    throw new DossierError("FORBIDDEN", "Page publication requires an assigned staff identity.", 403);
  }
  const dossierId = opaque(context.body.dossierId, "dossierId");
  const row = await dossier(context.db, dossierId);
  const jobId = opaque(context.body.jobId, "jobId");
  const pageId = opaque(context.body.pageId, "pageId");
  const processorRelease = requireString(context.body, "processorRelease", 160);
  const renderStorageKey = storageKey(context.body.renderStorageKey, "renderStorageKey");
  const renderSha256 = sha(context.body.renderSha256, "renderSha256");
  const widthPx = requirePositiveInteger(context.body.widthPx, "widthPx", 100_000);
  const heightPx = requirePositiveInteger(context.body.heightPx, "heightPx", 100_000);
  const transformManifest = context.body.transformManifest ?? {};
  const manifestJson = canonicalJson(transformManifest);
  const manifestSha = await sha256Hex(manifestJson);
  const job = await context.db.prepare(`SELECT job.id, job.source_asset_id, job.status,
      job.attempt_count, page.id AS page_id
    FROM dossier_processing_jobs job
    JOIN dossier_pages page ON page.source_asset_id = job.source_asset_id
    WHERE job.id = ? AND job.dossier_id = ? AND job.stage = 'render'
      AND job.status IN ('queued','processing','partial','manual_required')
      AND page.id = ? AND page.dossier_id = job.dossier_id`
  ).bind(jobId, dossierId, pageId).first<{
    id: string; source_asset_id: string; status: string; attempt_count: number; page_id: string;
  }>();
  if (!job) throw new DossierError("NOT_FOUND", "The render job and page were not found.", 404);
  const latest = await context.db.prepare(`SELECT id, version FROM dossier_page_versions
    WHERE page_id = ? ORDER BY version DESC LIMIT 1`
  ).bind(pageId).first<{ id: string; version: number }>();
  const version = Number(latest?.version ?? 0) + 1;
  const pageVersionId = opaqueId("pagev");
  const runId = opaqueId("run");
  const artifactId = opaqueId("artifact");
  const mutation = `internal.page_version:${context.principal.id}:${context.idempotencyKey}`;
  const results = await context.db.batch([
    cas(context.db, row, context.expectedRevision, mutation),
    context.db.prepare(`UPDATE dossier_processing_jobs SET status = 'completed',
        attempt_count = attempt_count + 1, revision = revision + 1,
        lease_owner = NULL, lease_expires_at = NULL,
        completed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND dossier_id = ?
        AND EXISTS (SELECT 1 FROM dossiers WHERE id = ? AND last_mutation_id = ?)`
    ).bind(jobId, dossierId, dossierId, mutation),
    context.db.prepare(`INSERT INTO dossier_processing_runs
        (id, job_id, attempt_number, processor_release, status, finished_at)
      SELECT ?, ?, ?, ?, 'completed', CURRENT_TIMESTAMP FROM dossiers
      WHERE id = ? AND last_mutation_id = ?`
    ).bind(runId, jobId, job.attempt_count + 1, processorRelease, dossierId, mutation),
    context.db.prepare(`INSERT INTO dossier_page_versions
        (id, page_id, version, parent_version_id, render_storage_key,
         render_sha256, width_px, height_px, transform_manifest_json,
         quality_status, created_by_account_id)
      SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, 'unknown', ? FROM dossiers
      WHERE id = ? AND last_mutation_id = ?`
    ).bind(
      pageVersionId, pageId, version, latest?.id ?? null, renderStorageKey,
      renderSha256, widthPx, heightPx, manifestJson, context.principal.accountId,
      dossierId, mutation,
    ),
    context.db.prepare(`INSERT INTO dossier_processing_artifacts
        (id, dossier_id, run_id, page_version_id, artifact_kind,
         storage_key, sha256, schema_version, manifest_json)
      SELECT ?, id, ?, ?, 'page_render', ?, ?, 'page-render-v1', ? FROM dossiers
      WHERE id = ? AND last_mutation_id = ?`
    ).bind(
      artifactId, runId, pageVersionId, renderStorageKey, renderSha256,
      canonicalJson({ transformManifest, manifestSha256: manifestSha, processorRelease }),
      dossierId, mutation,
    ),
    context.db.prepare(`INSERT INTO dossier_artifact_manifests
        (id, dossier_id, artifact_kind, artifact_id, manifest_json, manifest_sha256)
      SELECT ?, id, 'page_version', ?, ?, ? FROM dossiers
      WHERE id = ? AND last_mutation_id = ?`
    ).bind(opaqueId("manifest"), pageVersionId, manifestJson, manifestSha, dossierId, mutation),
  ]);
  await assertCas(context.db, dossierId, results[0]);
  await appendAudit({
    db: context.db,
    principal: context.principal,
    dossierId,
    capability: DOSSIER_CAPABILITIES.ops,
    purposeKey: "processing_recovery",
    action: "page_version.published",
    targetKind: "page_version",
    targetId: pageVersionId,
    targetVersion: version,
    outcome: "succeeded",
    requestId: context.requestId,
    idempotencyKey: context.idempotencyKey,
    metadata: { processor_release: processorRelease, manifest_sha256: manifestSha },
  });
  return {
    pageVersion: {
      id: pageVersionId,
      pageId,
      version,
      parentVersionId: latest?.id ?? null,
      renderSha256,
      widthPx,
      heightPx,
      manifestSha256: manifestSha,
      qualityStatus: "unknown",
    },
    processingRun: { id: runId, jobId, status: "completed", processorRelease },
    dossierRevision: context.expectedRevision + 1,
  };
}

type ExtractionAnchorInput = {
  pageVersionId: string;
  excerpt: string;
  startOffset: number | null;
  endOffset: number | null;
  boundingBox: Record<string, number>;
};

type ExtractionCandidateInput = {
  candidateKind: string;
  value: unknown;
  confidenceBps: number;
  anchors: ExtractionAnchorInput[];
};

function extractionAnchor(value: unknown, field: string): ExtractionAnchorInput {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new DossierError("BAD_REQUEST", `${field} is invalid.`);
  }
  const record = value as Record<string, unknown>;
  const startOffset = record.startOffset === undefined || record.startOffset === null
    ? null
    : integer(record.startOffset, `${field}.startOffset`, 0, 10_000_000);
  const endOffset = record.endOffset === undefined || record.endOffset === null
    ? null
    : integer(record.endOffset, `${field}.endOffset`, 1, 10_000_000);
  if ((startOffset === null) !== (endOffset === null)
    || (startOffset !== null && endOffset! <= startOffset)) {
    throw new DossierError("BAD_REQUEST", `${field} source span is invalid.`);
  }
  let boundingBox: Record<string, number> = {};
  if (record.boundingBox !== undefined && record.boundingBox !== null) {
    if (!record.boundingBox || typeof record.boundingBox !== "object" || Array.isArray(record.boundingBox)) {
      throw new DossierError("BAD_REQUEST", `${field}.boundingBox is invalid.`);
    }
    const box = record.boundingBox as Record<string, unknown>;
    if (Object.keys(box).length !== 4
      || !["x", "y", "width", "height"].every((key) => typeof box[key] === "number"
        && Number.isFinite(box[key]))) {
      throw new DossierError("BAD_REQUEST", `${field}.boundingBox is invalid.`);
    }
    const x = Number(box.x);
    const y = Number(box.y);
    const width = Number(box.width);
    const height = Number(box.height);
    if (x < 0 || y < 0 || width <= 0 || height <= 0 || x + width > 1 || y + height > 1) {
      throw new DossierError("BAD_REQUEST", `${field}.boundingBox is out of range.`);
    }
    boundingBox = { x, y, width, height };
  }
  const hasSpan = startOffset !== null;
  const hasRegion = Object.keys(boundingBox).length === 4;
  if (hasSpan === hasRegion) {
    throw new DossierError("BAD_REQUEST", `${field} must have exactly one text span or page region.`);
  }
  if (typeof record.excerpt !== "string" || record.excerpt.length > 4_000
    || (hasSpan && record.excerpt.length === 0)) {
    throw new DossierError("BAD_REQUEST", `${field}.excerpt is invalid.`);
  }
  return {
    pageVersionId: opaque(record.pageVersionId, `${field}.pageVersionId`),
    excerpt: record.excerpt,
    startOffset,
    endOffset,
    boundingBox,
  };
}

function extractionCandidates(value: unknown): ExtractionCandidateInput[] {
  if (!Array.isArray(value) || value.length > 500) {
    throw new DossierError("BAD_REQUEST", "candidates must be a bounded list.");
  }
  return value.map((item, position) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new DossierError("BAD_REQUEST", `candidates[${position}] is invalid.`);
    }
    const record = item as Record<string, unknown>;
    if (!("value" in record)) {
      throw new DossierError("BAD_REQUEST", `candidates[${position}].value is required; null means unknown.`);
    }
    const rawAnchors = record.anchors ?? [{
      pageVersionId: record.pageVersionId,
      excerpt: record.excerpt,
      startOffset: record.startOffset,
      endOffset: record.endOffset,
      boundingBox: record.boundingBox,
    }];
    if (!Array.isArray(rawAnchors) || rawAnchors.length < 1 || rawAnchors.length > 100) {
      throw new DossierError("BAD_REQUEST", `candidates[${position}].anchors is invalid.`);
    }
    return {
      candidateKind: safeKey(record.candidateKind, "candidateKind"),
      value: record.value,
      confidenceBps: integer(record.confidenceBps, "confidenceBps", 0, 10_000),
      anchors: rawAnchors.map((anchor, anchorPosition) => extractionAnchor(
        anchor,
        `candidates[${position}].anchors[${anchorPosition}]`,
      )),
    };
  });
}

type ExtractionUnknownInput = { field: string; reasonCode: string };

function extractionUnknowns(value: unknown): ExtractionUnknownInput[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 1_000) {
    throw new DossierError("BAD_REQUEST", "unknowns must be a bounded list.");
  }
  const reasons = new Set([
    "not-in-source", "ambiguous", "illegible", "conflicting-sources", "unsupported-language",
  ]);
  const seen = new Set<string>();
  return value.map((item, position) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new DossierError("BAD_REQUEST", `unknowns[${position}] is invalid.`);
    }
    const record = item as Record<string, unknown>;
    const field = safeKey(record.field, `unknowns[${position}].field`);
    if (typeof record.reasonCode !== "string" || !reasons.has(record.reasonCode) || seen.has(field)) {
      throw new DossierError("BAD_REQUEST", `unknowns[${position}] is invalid.`);
    }
    seen.add(field);
    return { field, reasonCode: record.reasonCode };
  });
}

async function publishExtraction(context: InternalContext) {
  requireCapability(context.principal, DOSSIER_CAPABILITIES.ops);
  const dossierId = opaque(context.body.dossierId, "dossierId");
  const row = await dossier(context.db, dossierId);
  const documentVersionId = opaque(context.body.documentVersionId, "documentVersionId");
  const schemaReleaseId = opaque(context.body.schemaReleaseId, "schemaReleaseId");
  const modelReleaseId = opaque(context.body.modelReleaseId, "modelReleaseId");
  const promptReleaseId = opaque(context.body.promptReleaseId, "promptReleaseId");
  const evaluationRunId = opaque(context.body.evaluationRunId, "evaluationRunId");
  const inputManifestSha256 = sha(context.body.inputManifestSha256, "inputManifestSha256");
  await verifiedInferenceRelease({
    db: context.db,
    modelReleaseId,
    promptReleaseId,
    schemaReleaseId,
    evaluationRunId,
  });
  const document = await context.db.prepare(`SELECT version.id
    FROM dossier_document_versions version
    JOIN dossier_documents document ON document.id = version.document_id
    WHERE version.id = ? AND document.dossier_id = ? AND document.status <> 'removed'`
  ).bind(documentVersionId, dossierId).first<{ id: string }>();
  if (!document) throw new DossierError("NOT_FOUND", "The document version was not found.", 404);
  const candidates = extractionCandidates(context.body.candidates);
  const unknowns = extractionUnknowns(context.body.unknowns);
  if (candidates.length === 0 && unknowns.length === 0) {
    throw new DossierError("BAD_REQUEST", "An extraction result must contain proposals or explicit unknowns.");
  }
  for (const candidate of candidates) {
    for (const anchor of candidate.anchors) {
      const page = await context.db.prepare(`SELECT page_version_id FROM dossier_document_version_pages
        WHERE document_version_id = ? AND page_version_id = ?`
      ).bind(documentVersionId, anchor.pageVersionId).first<{ page_version_id: string }>();
      if (!page) {
        throw new DossierError("BAD_REQUEST", "Every extracted proposal must cite page versions in the document manifest.");
      }
    }
  }
  const privateAiManifestId = context.body.privateAiManifestId === undefined
    ? null
    : requireString(context.body, "privateAiManifestId", 160);
  const privateAiManifestDigest = context.body.privateAiManifestDigest === undefined
    ? null
    : requireString(context.body, "privateAiManifestDigest", 80);
  const privateAiDeploymentDigest = context.body.privateAiDeploymentDigest === undefined
    ? null
    : requireString(context.body, "privateAiDeploymentDigest", 80);
  const privateAiResultDigest = context.body.privateAiResultDigest === undefined
    ? null
    : requireString(context.body, "privateAiResultDigest", 80);
  const privateAiAttemptId = context.body.privateAiAttemptId === undefined
    ? null
    : opaque(context.body.privateAiAttemptId, "privateAiAttemptId");
  const processingJobId = context.body.processingJobId === undefined
    ? null
    : opaque(context.body.processingJobId, "processingJobId");
  for (const [name, value] of [
    ["privateAiManifestDigest", privateAiManifestDigest],
    ["privateAiDeploymentDigest", privateAiDeploymentDigest],
    ["privateAiResultDigest", privateAiResultDigest],
  ] as const) {
    if (value !== null && !/^sha256:[0-9a-f]{64}$/.test(value)) {
      throw new DossierError("BAD_REQUEST", `${name} is invalid.`);
    }
  }
  if (processingJobId) {
    if (!privateAiAttemptId || !privateAiResultDigest) {
      throw new DossierError("BAD_REQUEST", "The private AI attempt binding is required.");
    }
    const processingJob = await context.db.prepare(`SELECT id FROM dossier_processing_jobs
      WHERE id = ? AND dossier_id = ? AND stage IN ('classification','extraction')
        AND status = 'processing' AND private_ai_attempt_id = ?`
    ).bind(processingJobId, dossierId, privateAiAttemptId).first<{ id: string }>();
    if (!processingJob) {
      throw new DossierError("CONFLICT", "The processing job is not actively leased.", 409);
    }
  }
  const modelManifest = canonicalJson({
    inferenceUse: "inference_only",
    modelReleaseId,
    promptReleaseId,
    schemaReleaseId,
    evaluationRunId,
    inputManifestSha256,
    privateAiManifestId,
    privateAiManifestDigest,
    privateAiDeploymentDigest,
    privateAiResultDigest,
    privateAiAttemptId,
    processingJobId,
  });
  const modelManifestSha = await sha256Hex(modelManifest);
  const extractionRunId = opaqueId("extractrun");
  const mutation = `internal.extraction:${context.principal.id}:${context.idempotencyKey}`;
  const statements: D1PreparedStatement[] = [
    cas(context.db, row, context.expectedRevision, mutation),
    context.db.prepare(`INSERT INTO dossier_extraction_runs
        (id, dossier_id, document_version_id, schema_release_id,
         model_release_id, prompt_release_id, input_manifest_sha256,
         evaluation_run_id, inference_use, model_manifest_json, model_manifest_sha256,
         processing_job_id, private_ai_result_digest, private_ai_attempt_id, private_ai_manifest_digest,
         private_ai_deployment_digest, status)
       SELECT ?, id, ?, ?, ?, ?, ?, ?, 'inference_only', ?, ?, ?, ?, ?, ?, ?, 'completed'
      FROM dossiers WHERE id = ? AND last_mutation_id = ?`
    ).bind(
      extractionRunId, documentVersionId, schemaReleaseId, modelReleaseId,
      promptReleaseId, inputManifestSha256, evaluationRunId, modelManifest,
      modelManifestSha, processingJobId, privateAiResultDigest,
      privateAiAttemptId, privateAiManifestDigest, privateAiDeploymentDigest, dossierId, mutation,
    ),
  ];
  const output: Array<Record<string, unknown>> = [];
  for (const candidate of candidates) {
    const candidateId = opaqueId("candidate");
    const observationId = opaqueId("obs");
    const candidateValue = await encryptDossierJson(candidate.value, {
      dossierId, kind: "extraction-candidate", id: candidateId, version: 1,
    });
    const observationValue = await encryptDossierJson(candidate.value, {
      dossierId, kind: "observation-value", id: observationId, version: 1,
    });
    statements.push(
      context.db.prepare(`INSERT INTO dossier_extraction_candidates
          (id, extraction_run_id, dossier_id, candidate_kind, value_encrypted,
           confidence_bps, status)
        SELECT ?, ?, id, ?, ?, ?, 'machine_candidate' FROM dossiers
        WHERE id = ? AND last_mutation_id = ?`
      ).bind(
        candidateId, extractionRunId, candidate.candidateKind, candidateValue,
        candidate.confidenceBps, dossierId, mutation,
      ),
      context.db.prepare(`INSERT INTO dossier_observations
          (id, dossier_id, extraction_candidate_id, observation_kind,
           value_encrypted, source_type, confidence_bps, verification_status)
        SELECT ?, id, ?, ?, ?, 'document', ?, 'machine_candidate' FROM dossiers
        WHERE id = ? AND last_mutation_id = ?`
      ).bind(
        observationId, candidateId, candidate.candidateKind, observationValue,
        candidate.confidenceBps, dossierId, mutation,
      ),
      context.db.prepare(`INSERT INTO dossier_review_items
          (id, dossier_id, review_kind, target_kind, target_id, target_version,
           required_review_level, priority)
        SELECT ?, id, 'observation', 'observation', ?, 1, 'R1', 100 FROM dossiers
        WHERE id = ? AND last_mutation_id = ?`
      ).bind(opaqueId("review"), observationId, dossierId, mutation),
    );
    const provenance: Array<Record<string, unknown>> = [];
    for (const anchor of candidate.anchors) {
      const candidateAnchorId = opaqueId("anchor");
      const observationAnchorId = opaqueId("anchor");
      const candidateExcerpt = await encryptDossierText(anchor.excerpt, {
        dossierId, kind: "source-excerpt", id: candidateAnchorId, version: 1,
      });
      const observationExcerpt = await encryptDossierText(anchor.excerpt, {
        dossierId, kind: "source-excerpt", id: observationAnchorId, version: 1,
      });
      const excerptSha = await sha256Hex(anchor.excerpt);
      const boundingBoxJson = canonicalJson(anchor.boundingBox);
      statements.push(
        context.db.prepare(`INSERT INTO dossier_source_anchors
            (id, dossier_id, target_kind, target_id, page_version_id,
             excerpt_encrypted, excerpt_sha256, bounding_box_json, start_offset, end_offset)
          SELECT ?, id, 'candidate', ?, ?, ?, ?, ?, ?, ? FROM dossiers
          WHERE id = ? AND last_mutation_id = ?`
        ).bind(
          candidateAnchorId, candidateId, anchor.pageVersionId, candidateExcerpt,
          excerptSha, boundingBoxJson, anchor.startOffset, anchor.endOffset,
          dossierId, mutation,
        ),
        context.db.prepare(`INSERT INTO dossier_source_anchors
            (id, dossier_id, target_kind, target_id, page_version_id,
             excerpt_encrypted, excerpt_sha256, bounding_box_json, start_offset, end_offset)
          SELECT ?, id, 'observation', ?, ?, ?, ?, ?, ?, ? FROM dossiers
          WHERE id = ? AND last_mutation_id = ?`
        ).bind(
          observationAnchorId, observationId, anchor.pageVersionId, observationExcerpt,
          excerptSha, boundingBoxJson, anchor.startOffset, anchor.endOffset,
          dossierId, mutation,
        ),
      );
      provenance.push({
        pageVersionId: anchor.pageVersionId,
        candidateAnchorId,
        observationAnchorId,
        excerptSha256: excerptSha,
        startOffset: anchor.startOffset,
        endOffset: anchor.endOffset,
        boundingBox: anchor.boundingBox,
      });
    }
    output.push({
      candidateId,
      observationId,
      candidateKind: candidate.candidateKind,
      confidenceBps: candidate.confidenceBps,
      verificationStatus: "machine_candidate",
      valueUnknown: candidate.value === null || candidate.value === "unknown",
      provenance,
    });
  }
  for (const unknown of unknowns) {
    statements.push(context.db.prepare(`INSERT INTO dossier_extraction_unknowns
        (id, extraction_run_id, dossier_id, field_key, reason_code)
      SELECT ?, ?, id, ?, ? FROM dossiers WHERE id = ? AND last_mutation_id = ?`
    ).bind(
      opaqueId("unknown"), extractionRunId, unknown.field, unknown.reasonCode,
      dossierId, mutation,
    ));
  }
  statements.push(context.db.prepare(`INSERT INTO dossier_artifact_manifests
      (id, dossier_id, artifact_kind, artifact_id, manifest_json, manifest_sha256)
    SELECT ?, id, 'extraction_run', ?, ?, ? FROM dossiers
    WHERE id = ? AND last_mutation_id = ?`
  ).bind(opaqueId("manifest"), extractionRunId, modelManifest, modelManifestSha, dossierId, mutation));
  const results = await context.db.batch(statements);
  await assertCas(context.db, dossierId, results[0]);
  await appendAudit({
    db: context.db,
    principal: context.principal,
    dossierId,
    capability: DOSSIER_CAPABILITIES.ops,
    purposeKey: "inference_publish",
    action: "extraction.proposals_published",
    targetKind: "extraction_run",
    targetId: extractionRunId,
    outcome: "succeeded",
    requestId: context.requestId,
    idempotencyKey: context.idempotencyKey,
    metadata: {
      candidate_count: candidates.length,
      unknown_count: unknowns.length,
      model_manifest_sha256: modelManifestSha,
      inference_use: "inference_only",
    },
  });
  return {
    extractionRun: {
      id: extractionRunId,
      documentVersionId,
      status: "completed",
      inferenceUse: "inference_only",
      modelManifestSha256: modelManifestSha,
      modelReleaseId,
      promptReleaseId,
      schemaReleaseId,
      evaluationRunId,
      inputManifestSha256,
      privateAiManifestId,
      privateAiManifestDigest,
      privateAiDeploymentDigest,
      privateAiResultDigest,
      privateAiAttemptId,
      processingJobId,
    },
    proposals: output,
    unknowns,
    dossierRevision: context.expectedRevision + 1,
  };
}

type DraftCitation = { observationId: string; sourceAnchorId: string; citationKey: string };

function draftCitations(value: unknown): DraftCitation[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > 250) {
    throw new DossierError("BAD_REQUEST", "citations must be a bounded non-empty list.");
  }
  return value.map((item) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) throw new DossierError("BAD_REQUEST", "A citation is invalid.");
    const record = item as Record<string, unknown>;
    return {
      observationId: opaque(record.observationId, "observationId"),
      sourceAnchorId: opaque(record.sourceAnchorId, "sourceAnchorId"),
      citationKey: safeKey(record.citationKey, "citationKey"),
    };
  });
}

async function publishAiDraft(context: InternalContext) {
  requireCapability(context.principal, DOSSIER_CAPABILITIES.ops);
  const dossierId = opaque(context.body.dossierId, "dossierId");
  const row = await dossier(context.db, dossierId);
  const modelReleaseId = opaque(context.body.modelReleaseId, "modelReleaseId");
  const promptReleaseId = opaque(context.body.promptReleaseId, "promptReleaseId");
  const evaluationRunId = opaque(context.body.evaluationRunId, "evaluationRunId");
  const inputManifestSha256 = sha(context.body.inputManifestSha256, "inputManifestSha256");
  await verifiedInferenceRelease({ db: context.db, modelReleaseId, promptReleaseId, evaluationRunId });
  const body = requireString(context.body, "body", 200_000);
  const languageTag = requireString(context.body, "languageTag", 35);
  if (!/^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(languageTag)) throw new DossierError("BAD_REQUEST", "languageTag is invalid.");
  const draftKind = safeKey(context.body.draftKind, "draftKind");
  const proceedingId = context.body.proceedingId ? opaque(context.body.proceedingId, "proceedingId") : null;
  const citations = draftCitations(context.body.citations);
  for (const citation of citations) {
    const source = await context.db.prepare(`SELECT observation.id
      FROM dossier_observations observation JOIN dossier_source_anchors anchor
        ON anchor.target_kind = 'observation' AND anchor.target_id = observation.id
      WHERE observation.id = ? AND observation.dossier_id = ?
        AND observation.verification_status IN ('user_confirmed','reviewer_confirmed')
        AND anchor.id = ?`
    ).bind(citation.observationId, dossierId, citation.sourceAnchorId).first<{ id: string }>();
    if (!source) {
      throw new DossierError("BAD_REQUEST", "AI drafts may cite only confirmed observations with immutable source anchors.");
    }
  }
  const modelManifest = canonicalJson({
    inferenceUse: "inference_only",
    modelReleaseId,
    promptReleaseId,
    evaluationRunId,
    inputManifestSha256,
    citations,
  });
  const modelManifestSha = await sha256Hex(modelManifest);
  const sourceManifestSha = await sha256Hex(canonicalJson(citations));
  const bodySha = await sha256Hex(body);
  const draftId = opaqueId("draft");
  const versionId = opaqueId("draftv");
  const encryptedBody = await encryptDossierText(body, {
    dossierId, kind: "draft-body", id: versionId, version: 1,
  });
  const reviewId = opaqueId("review");
  const mutation = `internal.ai_draft:${context.principal.id}:${context.idempotencyKey}`;
  const statements: D1PreparedStatement[] = [
    cas(context.db, row, context.expectedRevision, mutation),
    context.db.prepare(`INSERT INTO dossier_drafts
        (id, dossier_id, proceeding_id, draft_kind, status, created_by_kind, created_by_id)
      SELECT ?, id, ?, ?, 'draft', 'system', ? FROM dossiers
      WHERE id = ? AND last_mutation_id = ?`
    ).bind(draftId, proceedingId, draftKind, context.principal.id, dossierId, mutation),
    context.db.prepare(`INSERT INTO dossier_draft_versions
        (id, draft_id, version, language_tag, body_encrypted, body_sha256,
         generator_release, source_manifest_sha256, created_by_kind, created_by_id)
      SELECT ?, ?, 1, ?, ?, ?, ?, ?, 'system', ? FROM dossiers
      WHERE id = ? AND last_mutation_id = ?`
    ).bind(
      versionId, draftId, languageTag, encryptedBody, bodySha,
      modelReleaseId, sourceManifestSha, context.principal.id, dossierId, mutation,
    ),
  ];
  citations.forEach((citation, position) => {
    statements.push(context.db.prepare(`INSERT INTO dossier_draft_citations
        (id, draft_version_id, observation_id, source_anchor_id, citation_key, position)
      SELECT ?, ?, ?, ?, ?, ? FROM dossiers WHERE id = ? AND last_mutation_id = ?`
    ).bind(
      opaqueId("cite"), versionId, citation.observationId, citation.sourceAnchorId,
      citation.citationKey, position, dossierId, mutation,
    ));
  });
  statements.push(
    context.db.prepare(`INSERT INTO dossier_artifact_manifests
        (id, dossier_id, artifact_kind, artifact_id, manifest_json, manifest_sha256)
      SELECT ?, id, 'ai_draft_version', ?, ?, ? FROM dossiers
      WHERE id = ? AND last_mutation_id = ?`
    ).bind(opaqueId("manifest"), versionId, modelManifest, modelManifestSha, dossierId, mutation),
    context.db.prepare(`INSERT INTO dossier_review_items
        (id, dossier_id, review_kind, target_kind, target_id, target_version,
         required_review_level, priority)
      SELECT ?, id, 'draft', 'draft', ?, 1, 'R2', 75 FROM dossiers
      WHERE id = ? AND last_mutation_id = ?`
    ).bind(reviewId, draftId, dossierId, mutation),
  );
  const results = await context.db.batch(statements);
  await assertCas(context.db, dossierId, results[0]);
  await appendAudit({
    db: context.db,
    principal: context.principal,
    dossierId,
    capability: DOSSIER_CAPABILITIES.ops,
    purposeKey: "inference_publish",
    action: "draft.ai_proposal_published",
    targetKind: "draft_version",
    targetId: versionId,
    targetVersion: 1,
    outcome: "succeeded",
    requestId: context.requestId,
    idempotencyKey: context.idempotencyKey,
    metadata: {
      citation_count: citations.length,
      model_manifest_sha256: modelManifestSha,
      inference_use: "inference_only",
      review_required: true,
    },
  });
  return {
    draft: {
      id: draftId,
      status: "draft",
      revision: 1,
      latestVersion: {
        id: versionId,
        version: 1,
        languageTag,
        generatorRelease: modelReleaseId,
        bodySha256: bodySha,
        sourceManifestSha256: sourceManifestSha,
        modelManifestSha256: modelManifestSha,
      },
      review: { id: reviewId, status: "open", requiredReviewLevel: "R2" },
    },
    dossierRevision: context.expectedRevision + 1,
  };
}

export async function executeInternalCommand(context: InternalContext) {
  const operation = `internal:${context.path.join(":")}:${String(context.body.action ?? "")}`;
  const result = await runIdempotent<Record<string, unknown>>({
    db: context.db,
    principal: context.principal,
    operation,
    key: context.idempotencyKey,
    request: { path: context.path, expectedRevision: context.expectedRevision, body: context.body },
    execute: async () => {
      if (context.path.join("/") === "processing/page-versions"
        && context.body.action === "publish") {
        return { status: 201, data: await publishPageVersion(context) };
      }
      if (context.path.join("/") === "processing/extractions"
        && context.body.action === "publish-proposals") {
        return { status: 201, data: await publishExtraction(context) };
      }
      if (context.path.join("/") === "processing/drafts"
        && context.body.action === "publish-ai-proposal") {
        return { status: 201, data: await publishAiDraft(context) };
      }
      if (context.principal.kind === "staff") {
        const admin = await executeAdminMutation({ ...context, principal: context.principal });
        if (admin) return admin;
      }
      throw new DossierError("UNSUPPORTED_OPERATION", "The internal command is not supported.", 404);
    },
  });
  return { status: result.status, data: result.data };
}

export async function publishPrivateAiExtraction(input: {
  db: D1Database;
  requestId: string;
  idempotencyKey: string;
  expectedRevision: number;
  body: Record<string, unknown>;
}) {
  const principal: ServicePrincipal = {
    kind: "service",
    id: "dossier-processing-v1",
    capabilities: new Set([DOSSIER_CAPABILITIES.ops]),
  };
  return executeInternalCommand({
    db: input.db,
    principal,
    requestId: input.requestId,
    idempotencyKey: input.idempotencyKey,
    expectedRevision: input.expectedRevision,
    path: ["processing", "extractions"],
    body: { ...input.body, action: "publish-proposals" },
  });
}

export async function internalRead(input: {
  db: D1Database;
  principal: StaffPrincipal;
  path: readonly string[];
  requestId: string;
  dossierId?: string | null;
}) {
  const key = input.path.join("/");
  const admin = await adminRead({ db: input.db, principal: input.principal, path: input.path });
  if (admin) return admin;
  if (key === "health") {
    requireCapability(input.principal, DOSSIER_CAPABILITIES.ops);
    const row = await input.db.prepare(`SELECT
      (SELECT COUNT(*) FROM dossier_processing_jobs WHERE status IN ('queued','processing')) AS processing,
      (SELECT COUNT(*) FROM dossier_review_items WHERE status IN ('open','claimed')) AS reviews,
      (SELECT COUNT(*) FROM operational_incidents WHERE status <> 'closed') AS incidents`
    ).first<{ processing: number; reviews: number; incidents: number }>();
    return {
      capability: DOSSIER_CAPABILITIES.ops,
      data: {
        status: "ok",
        database: "available",
        queues: {
          processing: Number(row?.processing ?? 0),
          reviews: Number(row?.reviews ?? 0),
          incidents: Number(row?.incidents ?? 0),
        },
      },
    };
  }
  if (key === "queues") {
    requireCapability(input.principal, DOSSIER_CAPABILITIES.ops);
    const jobs = await input.db.prepare(`SELECT stage, status, COUNT(*) AS count,
        MIN(created_at) AS oldest_created_at FROM dossier_processing_jobs
      GROUP BY stage, status ORDER BY stage, status`
    ).all<Record<string, unknown>>();
    const reviews = await input.db.prepare(`SELECT review_kind, required_review_level,
        status, COUNT(*) AS count, MIN(created_at) AS oldest_created_at
      FROM dossier_review_items GROUP BY review_kind, required_review_level, status
      ORDER BY review_kind, required_review_level, status`
    ).all<Record<string, unknown>>();
    return {
      capability: DOSSIER_CAPABILITIES.ops,
      data: { processing: jobs.results, reviews: reviews.results },
    };
  }
  if (key === "audit") {
    requireCapability(input.principal, DOSSIER_CAPABILITIES.audit);
    const rows = input.dossierId
      ? await input.db.prepare(`SELECT id, dossier_id, actor_kind, actor_id, capability,
          purpose_key, action, target_kind, target_id, target_version, outcome,
          request_id, idempotency_key, approval_id, jit_access_id, metadata_json,
          previous_hash, event_hash, created_at
        FROM dossier_audit_events WHERE dossier_id = ?
        ORDER BY created_at DESC, id DESC LIMIT 500`
        ).bind(input.dossierId).all<Record<string, unknown>>()
      : await input.db.prepare(`SELECT id, dossier_id, actor_kind, actor_id, capability,
          purpose_key, action, target_kind, target_id, target_version, outcome,
          request_id, idempotency_key, approval_id, jit_access_id, metadata_json,
          previous_hash, event_hash, created_at
        FROM dossier_audit_events ORDER BY created_at DESC, id DESC LIMIT 500`
        ).all<Record<string, unknown>>();
    return {
      capability: DOSSIER_CAPABILITIES.audit,
      data: { items: rows.results.map((row) => ({ ...row, metadata_json: JSON.parse(String(row.metadata_json)) })) },
    };
  }
  if (key === "staff") {
    requireCapability(input.principal, DOSSIER_CAPABILITIES.staffAdmin);
    const rows = await input.db.prepare(`SELECT staff.id, staff.account_id, staff.status, staff.revision,
        staff.verified_at, staff.created_at, staff.updated_at,
        GROUP_CONCAT(DISTINCT capability.capability) AS capabilities,
        GROUP_CONCAT(DISTINCT qualification.review_level || ':' || qualification.status) AS qualifications
      FROM staff_identities staff
      LEFT JOIN staff_capability_assignments capability
        ON capability.staff_id = staff.id AND capability.status = 'active'
      LEFT JOIN professional_qualifications qualification ON qualification.staff_id = staff.id
      GROUP BY staff.id ORDER BY staff.created_at DESC LIMIT 500`
    ).all<Record<string, unknown>>();
    return { capability: DOSSIER_CAPABILITIES.staffAdmin, data: { items: rows.results } };
  }
  if (key === "organizations") {
    requireCapability(input.principal, DOSSIER_CAPABILITIES.staffAdmin);
    const rows = await input.db.prepare(`SELECT organization.id, organization.display_name,
        organization.registration_ref, organization.jurisdiction, organization.status, organization.revision,
        organization.verified_at, organization.created_at, organization.updated_at,
        COUNT(membership.id) AS member_count
      FROM dossier_professional_organizations organization
      LEFT JOIN dossier_professional_organization_memberships membership
        ON membership.organization_id = organization.id AND membership.status = 'active'
      GROUP BY organization.id ORDER BY organization.created_at DESC LIMIT 500`
    ).all<Record<string, unknown>>();
    return { capability: DOSSIER_CAPABILITIES.staffAdmin, data: { items: rows.results } };
  }
  if (key === "governance") {
    requireCapability(input.principal, DOSSIER_CAPABILITIES.governance);
    const [models, prompts, schemas, rules, locales, retentionPolicies] = await Promise.all([
      input.db.prepare(`SELECT id, provider_key, model_key, release_key, release_sha256,
          risk_tier, status, revision, created_at
        FROM ai_model_releases ORDER BY created_at DESC LIMIT 100`).all<Record<string, unknown>>(),
      input.db.prepare(`SELECT id, prompt_key, version, template_sha256, status, revision, created_at
        FROM ai_prompt_releases ORDER BY created_at DESC LIMIT 100`).all<Record<string, unknown>>(),
      input.db.prepare(`SELECT id, schema_key, version, schema_sha256, status, revision, created_at
        FROM extraction_schema_releases ORDER BY created_at DESC LIMIT 100`).all<Record<string, unknown>>(),
      input.db.prepare(`SELECT id, rule_key, version, jurisdiction, effective_from, effective_until,
        rule_sha256, review_level, status, revision, created_at FROM legal_rule_versions
        ORDER BY created_at DESC LIMIT 100`).all<Record<string, unknown>>(),
      input.db.prepare(`SELECT id, locale, namespace, version, messages_sha256, status, revision, created_at
        FROM localization_releases ORDER BY created_at DESC LIMIT 100`).all<Record<string, unknown>>(),
      input.db.prepare(`SELECT id, policy_key, version, resource_kind, retention_days,
          purge_mode, policy_sha256, status, effective_at, revision, created_at
        FROM dossier_retention_policies ORDER BY created_at DESC LIMIT 100`).all<Record<string, unknown>>(),
    ]);
    return {
      capability: DOSSIER_CAPABILITIES.governance,
      data: {
        modelReleases: models.results,
        promptReleases: prompts.results,
        schemaReleases: schemas.results,
        legalRules: rules.results,
        localizationReleases: locales.results,
        retentionPolicies: retentionPolicies.results,
      },
    };
  }
  throw new DossierError("NOT_FOUND", "The internal resource was not found.", 404);
}
