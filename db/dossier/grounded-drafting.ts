import {
  canonicalJson,
  decryptDossierJson,
  decryptDossierText,
  dossierKeyring,
  encryptDossierText,
  opaqueId,
  sha256Hex,
} from "@/lib/server/crypto/dossier-envelope";
import type {
  PrivateAiGroundedResult,
  PrivateAiInputBundle,
  PrivateAiSourceAnchor,
} from "@/lib/server/http/private-ai-service";
import { appendAudit } from "./audit";
import { DossierError } from "./errors";
import type { ApplicantPrincipal, DossierRow } from "./types";

const JOB_ID = /^[A-Za-z0-9_-]{20,120}$/;
const WORKER_ID = /^[A-Za-z0-9:_-]{8,180}$/;
const ATTEMPT_ID = /^[A-Za-z0-9_-]{20,120}$/;
const SAFE_KEY = /^[a-z][a-z0-9_.:-]{0,119}$/;
const SAFE_RUNTIME_ID = /^[A-Za-z0-9_.:@/-]{1,160}$/;
const LANGUAGE_TAG = /^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*$/;
const DIGEST = /^sha256:[0-9a-f]{64}$/;
const FAILURE_CODE = /^[A-Z][A-Z0-9_]{0,63}$/;

export const GROUNDED_DRAFT_MAX_ATTEMPTS = 5;
export const GROUNDED_DRAFT_LEASE_SECONDS = 300;
const GROUNDED_DRAFT_MAX_SOURCE_BYTES = 900_000;

export type GroundedDraftJob = {
  id: string;
  dossier_id: string;
  draft_id: string;
  stage: "grounded_draft";
  status: "queued" | "processing" | "completed" | "manual_required" | "failed" | "cancelled";
  priority: number;
  attempt_count: number;
  private_ai_attempt_id: string | null;
  private_ai_attempt_number: number;
  lease_owner: string | null;
  lease_expires_at: string | null;
  failure_code: string;
  requested_version: number;
  draft_kind: string;
  target_language_tag: string;
  jurisdiction: string;
  evaluation_run_id: string;
  model_release_id: string;
  prompt_release_id: string;
  schema_release_id: string;
  input_manifest_sha256: string;
  requested_by_kind: "account" | "staff";
  requested_by_id: string;
  request_id: string;
  request_idempotency_key: string;
  revision: number;
  created_at: string;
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

type GroundedSource = {
  kind: "observation" | "legal_rule";
  runtimeSourceId: string;
  sourceDigest: string;
  text: string;
  observationId: string | null;
  sourceAnchorId: string | null;
  legalRuleVersionId: string | null;
};

export type PreparedGroundedDraft = {
  bundle: PrivateAiInputBundle;
  job: GroundedDraftJob;
  governance: GovernanceRelease;
  sourceByRuntimeAnchor: ReadonlyMap<string, GroundedSource>;
};

export type GroundedDraftClaim =
  | { state: "claimed"; job: GroundedDraftJob; runId: string }
  | { state: "busy"; retryAfterSeconds: number }
  | { state: "terminal"; status: GroundedDraftJob["status"] }
  | { state: "missing" };

function iso(value: Date) {
  return value.toISOString();
}

function plusSeconds(value: Date, seconds: number) {
  return iso(new Date(value.getTime() + seconds * 1_000));
}

function requireJobId(value: string) {
  if (!JOB_ID.test(value)) throw new Error("INVALID_GROUNDED_DRAFT_JOB_ID");
}

function requireWorkerId(value: string) {
  if (!WORKER_ID.test(value)) throw new Error("INVALID_GROUNDED_DRAFT_WORKER_ID");
}

function requireFailureCode(value: string) {
  if (!FAILURE_CODE.test(value)) throw new Error("INVALID_GROUNDED_DRAFT_FAILURE_CODE");
}

function runtimeAnchorKey(sourceId: string, page: number, digest: string) {
  return `${sourceId}\u0000${page}\u0000${digest}`;
}

function observationSourceText(input: {
  observationKind: string;
  value: unknown;
  excerpt: string;
}) {
  return canonicalJson({
    schemaVersion: "azylgo.confirmed-observation-source.v1",
    observationKind: input.observationKind,
    confirmedValue: input.value,
    immutableSourceExcerpt: input.excerpt,
  });
}

function legalSourceText(input: {
  ruleKey: string;
  ruleVersion: number;
  jurisdiction: string;
  title: string;
  canonicalUrl: string;
  checkedAt: string;
  effectiveFrom: string;
  effectiveUntil: string | null;
  rule: unknown;
}) {
  return canonicalJson({
    schemaVersion: "azylgo.approved-public-legal-source.v1",
    ...input,
  });
}

function dossierCas(db: D1Database, dossier: DossierRow, expectedRevision: number, mutation: string) {
  return db.prepare(`UPDATE dossiers SET revision = revision + 1,
      last_mutation_id = ?, updated_at = CURRENT_TIMESTAMP
    WHERE id = ? AND revision = ? AND status = 'active'`
  ).bind(mutation, dossier.id, expectedRevision);
}

async function assertDossierCas(
  db: D1Database,
  dossierId: string,
  result: D1Result<unknown> | undefined,
) {
  if (Number(result?.meta.changes ?? 0) === 1) return;
  const current = await db.prepare("SELECT revision, status FROM dossiers WHERE id = ?")
    .bind(dossierId).first<{ revision: number; status: string }>();
  if (!current) throw new DossierError("NOT_FOUND", "The dossier was not found.", 404);
  if (current.status !== "active") {
    throw new DossierError("DOSSIER_LOCKED", "The dossier is locked.", 423);
  }
  throw new DossierError(
    "PRECONDITION_FAILED",
    "The dossier changed concurrently.",
    412,
    { currentVersion: Number(current.revision), retryable: true },
  );
}

function parseLegalRule(value: string) {
  if (new TextEncoder().encode(value).byteLength > 500_000) {
    throw new DossierError("LEGAL_SOURCE_TOO_LARGE", "An approved legal source is too large.", 409);
  }
  try {
    return JSON.parse(value) as unknown;
  } catch {
    throw new DossierError("LEGAL_SOURCE_INVALID", "An approved legal source is invalid.", 409);
  }
}

export async function createGroundedDraftRequest(input: {
  db: D1Database;
  dossier: DossierRow;
  principal: ApplicantPrincipal;
  requestId: string;
  idempotencyKey: string;
  expectedRevision: number;
  draftKind: string;
  languageTag: string;
  proceedingId?: string | null;
  jurisdiction?: string;
}) {
  if (input.dossier.status !== "active") {
    throw new DossierError("DOSSIER_LOCKED", "The dossier is locked.", 423);
  }
  if (!SAFE_KEY.test(input.draftKind)) {
    throw new DossierError("BAD_REQUEST", "draftKind is invalid.");
  }
  if (!LANGUAGE_TAG.test(input.languageTag)) {
    throw new DossierError("BAD_REQUEST", "languageTag is invalid.");
  }
  const jurisdiction = input.jurisdiction ?? "PL";
  if (!/^[A-Z]{2}$/.test(jurisdiction)) {
    throw new DossierError("BAD_REQUEST", "jurisdiction is invalid.");
  }
  if (input.proceedingId) {
    const proceeding = await input.db.prepare(`SELECT id FROM dossier_proceedings
      WHERE id = ? AND dossier_id = ? AND status NOT IN ('rejected','superseded')`
    ).bind(input.proceedingId, input.dossier.id).first<{ id: string }>();
    if (!proceeding) {
      throw new DossierError("BAD_REQUEST", "The draft proceeding is not active in this dossier.");
    }
  }

  const observations = await input.db.prepare(`SELECT
      observation.id AS observation_id, observation.revision AS observation_revision,
      observation.observation_kind, observation.value_encrypted,
      observation.verification_status, observation.confirmed_at,
      anchor.id AS source_anchor_id, anchor.excerpt_encrypted, anchor.excerpt_sha256
    FROM dossier_observations observation
    JOIN dossier_source_anchors anchor
      ON anchor.dossier_id = observation.dossier_id
     AND anchor.target_kind = 'observation' AND anchor.target_id = observation.id
    WHERE observation.dossier_id = ?
      AND observation.verification_status IN ('user_confirmed','reviewer_confirmed')
      AND observation.confirmed_at IS NOT NULL
    ORDER BY observation.created_at, observation.id, anchor.created_at, anchor.id
    LIMIT 251`
  ).bind(input.dossier.id).all<{
    observation_id: string;
    observation_revision: number;
    observation_kind: string;
    value_encrypted: string;
    verification_status: "user_confirmed" | "reviewer_confirmed";
    confirmed_at: string;
    source_anchor_id: string;
    excerpt_encrypted: string;
    excerpt_sha256: string;
  }>();
  if (observations.results.length < 1) {
    throw new DossierError(
      "CONFIRMED_SOURCES_REQUIRED",
      "A grounded draft requires at least one confirmed observation with an immutable source anchor.",
      409,
    );
  }
  if (observations.results.length > 250) {
    throw new DossierError("SOURCE_SET_TOO_LARGE", "The confirmed source set is too large.", 409);
  }

  const asOf = new Date().toISOString().slice(0, 10);
  const laws = await input.db.prepare(`SELECT rule.id AS legal_rule_version_id,
      rule.rule_key, rule.version AS rule_version, rule.jurisdiction,
      rule.effective_from, rule.effective_until, rule.rule_json, rule.rule_sha256,
      source.title AS source_title, source.canonical_url, source.checked_at
    FROM legal_rule_versions rule
    JOIN legal_sources source ON source.id = rule.source_id
    WHERE rule.jurisdiction = ? AND rule.status = 'active'
      AND rule.approved_by_staff_id IS NOT NULL AND rule.approved_at IS NOT NULL
      AND rule.effective_from <= ?
      AND (rule.effective_until IS NULL OR rule.effective_until >= ?)
      AND source.status = 'active' AND source.canonical_url LIKE 'https://%'
      AND NOT EXISTS (
        SELECT 1 FROM legal_rule_versions newer
        JOIN legal_sources newer_source ON newer_source.id = newer.source_id
        WHERE newer.rule_key = rule.rule_key AND newer.jurisdiction = rule.jurisdiction
          AND newer.version > rule.version AND newer.status = 'active'
          AND newer.approved_by_staff_id IS NOT NULL AND newer.approved_at IS NOT NULL
          AND newer.effective_from <= ?
          AND (newer.effective_until IS NULL OR newer.effective_until >= ?)
          AND newer_source.status = 'active'
          AND newer_source.canonical_url LIKE 'https://%'
      )
    ORDER BY rule.rule_key, rule.version DESC, rule.id
    LIMIT 101`
  ).bind(jurisdiction, asOf, asOf, asOf, asOf).all<{
    legal_rule_version_id: string;
    rule_key: string;
    rule_version: number;
    jurisdiction: string;
    effective_from: string;
    effective_until: string | null;
    rule_json: string;
    rule_sha256: string;
    source_title: string;
    canonical_url: string;
    checked_at: string;
  }>();
  if (laws.results.length < 1) {
    throw new DossierError(
      "APPROVED_LEGAL_SOURCES_REQUIRED",
      "A grounded draft requires an active approved public legal source.",
      409,
    );
  }
  if (laws.results.length > 100) {
    throw new DossierError("SOURCE_SET_TOO_LARGE", "The approved legal source set is too large.", 409);
  }

  const keyring = await dossierKeyring();
  let sourceBytes = 0;
  const observationSources: Array<{
    runtimeSourceId: string;
    sourceDigest: string;
    row: typeof observations.results[number];
  }> = [];
  for (const row of observations.results) {
    const [value, excerpt] = await Promise.all([
      decryptDossierJson(row.value_encrypted, {
        dossierId: input.dossier.id,
        kind: "observation-value",
        id: row.observation_id,
        version: 1,
      }, keyring),
      decryptDossierText(row.excerpt_encrypted, {
        dossierId: input.dossier.id,
        kind: "source-excerpt",
        id: row.source_anchor_id,
        version: 1,
      }, keyring),
    ]);
    if (await sha256Hex(excerpt) !== row.excerpt_sha256) {
      throw new DossierError("SOURCE_INTEGRITY_FAILED", "A confirmed source failed integrity verification.", 409);
    }
    const sourceText = observationSourceText({
      observationKind: row.observation_kind,
      value,
      excerpt,
    });
    sourceBytes += new TextEncoder().encode(sourceText).byteLength;
    const identity = await sha256Hex(`${row.observation_id}\u0000${row.source_anchor_id}`);
    observationSources.push({
      runtimeSourceId: `obs_${identity.slice(0, 40)}`,
      sourceDigest: `sha256:${await sha256Hex(sourceText)}`,
      row,
    });
  }

  const legalSources: Array<{
    runtimeSourceId: string;
    sourceDigest: string;
    row: typeof laws.results[number];
  }> = [];
  for (const row of laws.results) {
    if (await sha256Hex(row.rule_json) !== row.rule_sha256) {
      throw new DossierError("LEGAL_SOURCE_INTEGRITY_FAILED", "An approved legal source failed integrity verification.", 409);
    }
    const sourceText = legalSourceText({
      ruleKey: row.rule_key,
      ruleVersion: Number(row.rule_version),
      jurisdiction: row.jurisdiction,
      title: row.source_title,
      canonicalUrl: row.canonical_url,
      checkedAt: row.checked_at,
      effectiveFrom: row.effective_from,
      effectiveUntil: row.effective_until,
      rule: parseLegalRule(row.rule_json),
    });
    sourceBytes += new TextEncoder().encode(sourceText).byteLength;
    const identity = await sha256Hex(row.legal_rule_version_id);
    legalSources.push({
      runtimeSourceId: `law_${identity.slice(0, 40)}`,
      sourceDigest: `sha256:${await sha256Hex(sourceText)}`,
      row,
    });
  }
  if (sourceBytes > GROUNDED_DRAFT_MAX_SOURCE_BYTES) {
    throw new DossierError(
      "SOURCE_SET_TOO_LARGE",
      "The grounded source set is too large for one safe draft.",
      409,
    );
  }

  const { governance } = await activeDraftGovernance(input.db);

  const manifest = canonicalJson({
    schemaVersion: "azylgo.grounded-draft-input-manifest.v1",
    draftKind: input.draftKind,
    targetLanguageTag: input.languageTag,
    jurisdiction,
    proceedingId: input.proceedingId ?? null,
    releases: {
      evaluationRunId: governance.evaluation_run_id,
      modelReleaseId: governance.model_release_id,
      promptReleaseId: governance.prompt_release_id,
      promptSha256: governance.prompt_template_sha256,
      schemaReleaseId: governance.schema_release_id,
      schemaSha256: governance.schema_sha256,
    },
    observationSources: observationSources.map((source) => ({
      runtimeSourceId: source.runtimeSourceId,
      sourceDigest: source.sourceDigest,
      observationId: source.row.observation_id,
      observationRevision: Number(source.row.observation_revision),
      confirmedStatus: source.row.verification_status,
      confirmedAt: source.row.confirmed_at,
      sourceAnchorId: source.row.source_anchor_id,
    })),
    legalSources: legalSources.map((source) => ({
      runtimeSourceId: source.runtimeSourceId,
      sourceDigest: source.sourceDigest,
      legalRuleVersionId: source.row.legal_rule_version_id,
      ruleKey: source.row.rule_key,
      ruleVersion: Number(source.row.rule_version),
      canonicalUrl: source.row.canonical_url,
      checkedAt: source.row.checked_at,
      effectiveFrom: source.row.effective_from,
      effectiveUntil: source.row.effective_until,
    })),
  });
  const manifestSha = await sha256Hex(manifest);
  const draftId = opaqueId("draft");
  const jobId = opaqueId("draftjob");
  const mutation = `draft.generate:${input.principal.id}:${input.idempotencyKey}`;
  const statements: D1PreparedStatement[] = [
    dossierCas(input.db, input.dossier, input.expectedRevision, mutation),
    input.db.prepare(`INSERT INTO dossier_drafts
        (id, dossier_id, proceeding_id, draft_kind, status,
         created_by_kind, created_by_id)
      SELECT ?, id, ?, ?, 'draft', 'account', ? FROM dossiers
      WHERE id = ? AND last_mutation_id = ?`
    ).bind(
      draftId,
      input.proceedingId ?? null,
      input.draftKind,
      input.principal.id,
      input.dossier.id,
      mutation,
    ),
    input.db.prepare(`INSERT INTO dossier_grounded_draft_jobs
        (id, dossier_id, draft_id, requested_version, draft_kind,
         target_language_tag, jurisdiction, evaluation_run_id, model_release_id,
         prompt_release_id, schema_release_id, input_manifest_sha256,
         requested_by_kind, requested_by_id, request_id, request_idempotency_key)
      SELECT ?, id, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, 'account', ?, ?, ? FROM dossiers
      WHERE id = ? AND last_mutation_id = ?`
    ).bind(
      jobId,
      draftId,
      input.draftKind,
      input.languageTag,
      jurisdiction,
      governance.evaluation_run_id,
      governance.model_release_id,
      governance.prompt_release_id,
      governance.schema_release_id,
      manifestSha,
      input.principal.id,
      input.requestId,
      input.idempotencyKey,
      input.dossier.id,
      mutation,
    ),
  ];
  observationSources.forEach((source, position) => {
    statements.push(input.db.prepare(`INSERT INTO dossier_grounded_draft_observation_sources
        (job_id, position, runtime_source_id, source_digest, observation_id,
         observation_revision, confirmed_status, confirmed_at, source_anchor_id)
      SELECT ?, ?, ?, ?, ?, ?, ?, ?, ? FROM dossiers
      WHERE id = ? AND last_mutation_id = ?`
    ).bind(
      jobId,
      position,
      source.runtimeSourceId,
      source.sourceDigest,
      source.row.observation_id,
      Number(source.row.observation_revision),
      source.row.verification_status,
      source.row.confirmed_at,
      source.row.source_anchor_id,
      input.dossier.id,
      mutation,
    ));
  });
  legalSources.forEach((source, position) => {
    statements.push(input.db.prepare(`INSERT INTO dossier_grounded_draft_legal_sources
        (job_id, position, runtime_source_id, source_digest, legal_rule_version_id,
         rule_key, rule_version, source_title, canonical_url, checked_at,
         effective_from, effective_until)
      SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? FROM dossiers
      WHERE id = ? AND last_mutation_id = ?`
    ).bind(
      jobId,
      position,
      source.runtimeSourceId,
      source.sourceDigest,
      source.row.legal_rule_version_id,
      source.row.rule_key,
      Number(source.row.rule_version),
      source.row.source_title,
      source.row.canonical_url,
      source.row.checked_at,
      source.row.effective_from,
      source.row.effective_until,
      input.dossier.id,
      mutation,
    ));
  });
  const results = await input.db.batch(statements);
  await assertDossierCas(input.db, input.dossier.id, results[0]);
  if (Number(results[1]?.meta.changes ?? 0) !== 1
    || Number(results[2]?.meta.changes ?? 0) !== 1) {
    throw new DossierError("CONFLICT", "The grounded draft request could not be created.", 409);
  }
  await appendAudit({
    db: input.db,
    principal: input.principal,
    dossierId: input.dossier.id,
    action: "draft.generation_requested",
    targetKind: "draft",
    targetId: draftId,
    targetVersion: 1,
    outcome: "succeeded",
    requestId: input.requestId,
    idempotencyKey: input.idempotencyKey,
    metadata: {
      observation_source_count: observationSources.length,
      legal_source_count: legalSources.length,
      jurisdiction,
    },
  });
  return {
    draft: {
      id: draftId,
      proceedingId: input.proceedingId ?? null,
      kind: input.draftKind,
      status: "draft",
      revision: 1,
      latestVersion: null,
      generation: { jobId, stage: "grounded_draft", status: "queued" },
    },
    processingJobs: [jobId],
    dossierRevision: input.expectedRevision + 1,
  };
}

const JOB_SELECT = `SELECT id, dossier_id, draft_id, stage, status, priority,
  attempt_count, private_ai_attempt_id, private_ai_attempt_number,
  lease_owner, lease_expires_at, failure_code, requested_version,
  draft_kind, target_language_tag, jurisdiction, input_manifest_sha256,
  evaluation_run_id, model_release_id, prompt_release_id, schema_release_id,
  requested_by_kind, requested_by_id, request_id, request_idempotency_key,
  revision, created_at
FROM dossier_grounded_draft_jobs WHERE id = ?`;

export async function ensureGroundedDraftRequestAudit(input: {
  db: D1Database;
  job: GroundedDraftJob;
}) {
  const existing = await input.db.prepare(`SELECT id FROM dossier_audit_events
    WHERE dossier_id = ? AND action = 'draft.generation_requested'
      AND target_kind = 'draft' AND target_id = ? AND target_version = ?
    LIMIT 1`
  ).bind(
    input.job.dossier_id,
    input.job.draft_id,
    input.job.requested_version,
  ).first<{ id: string }>();
  if (existing) return;
  const counts = await input.db.prepare(`SELECT
      (SELECT COUNT(*) FROM dossier_grounded_draft_observation_sources
        WHERE job_id = ?) AS observation_count,
      (SELECT COUNT(*) FROM dossier_grounded_draft_legal_sources
        WHERE job_id = ?) AS legal_count`
  ).bind(input.job.id, input.job.id).first<{
    observation_count: number;
    legal_count: number;
  }>();
  await appendAudit({
    db: input.db,
    principal: { kind: input.job.requested_by_kind, id: input.job.requested_by_id },
    dossierId: input.job.dossier_id,
    action: "draft.generation_requested",
    targetKind: "draft",
    targetId: input.job.draft_id,
    targetVersion: input.job.requested_version,
    outcome: "succeeded",
    requestId: input.job.request_id,
    idempotencyKey: input.job.request_idempotency_key,
    metadata: {
      observation_source_count: Number(counts?.observation_count ?? 0),
      legal_source_count: Number(counts?.legal_count ?? 0),
      jurisdiction: input.job.jurisdiction,
    },
  });
}

export async function groundedDraftJobExists(db: D1Database, jobId: string) {
  requireJobId(jobId);
  return Boolean(await db.prepare("SELECT id FROM dossier_grounded_draft_jobs WHERE id = ?")
    .bind(jobId).first<{ id: string }>());
}

export async function readGroundedDraftJobState(db: D1Database, jobId: string) {
  requireJobId(jobId);
  return db.prepare("SELECT stage, status FROM dossier_grounded_draft_jobs WHERE id = ?")
    .bind(jobId).first<Pick<GroundedDraftJob, "stage" | "status">>();
}

export async function claimGroundedDraftJob(input: {
  db: D1Database;
  jobId: string;
  workerId: string;
  processorRelease: string;
  now?: Date;
}): Promise<GroundedDraftClaim> {
  requireJobId(input.jobId);
  requireWorkerId(input.workerId);
  if (!/^[A-Za-z0-9_.:@/-]{1,160}$/.test(input.processorRelease)) {
    throw new Error("INVALID_GROUNDED_DRAFT_PROCESSOR_RELEASE");
  }
  const now = input.now ?? new Date();
  const nowIso = iso(now);
  const leaseExpiresAt = plusSeconds(now, GROUNDED_DRAFT_LEASE_SECONDS);
  const runId = opaqueId("draftrun");
  const resumed = await input.db.prepare(`UPDATE dossier_grounded_draft_jobs
    SET lease_owner = ?, lease_expires_at = ?, revision = revision + 1, updated_at = ?
    WHERE id = ? AND status = 'processing' AND failure_code = 'PRIVATE_AI_PENDING'
      AND lease_expires_at IS NOT NULL AND lease_expires_at <= ?
      AND EXISTS (SELECT 1 FROM dossiers
        WHERE id = dossier_grounded_draft_jobs.dossier_id AND status = 'active')`
  ).bind(input.workerId, leaseExpiresAt, nowIso, input.jobId, nowIso).run();
  if (Number(resumed.meta.changes ?? 0) === 1) {
    const job = await input.db.prepare(JOB_SELECT).bind(input.jobId).first<GroundedDraftJob>();
    const run = await input.db.prepare(`SELECT id FROM dossier_grounded_draft_runs
      WHERE job_id = ? AND attempt_number = ? AND status = 'started'`
    ).bind(input.jobId, Number(job?.attempt_count ?? -1)).first<{ id: string }>();
    if (!job || !run) throw new Error("GROUNDED_DRAFT_CLAIM_INTEGRITY_FAILED");
    return { state: "claimed", job, runId: run.id };
  }
  const results = await input.db.batch([
    input.db.prepare(`UPDATE dossier_grounded_draft_runs
      SET status = 'failed', failure_code = 'LEASE_EXPIRED', finished_at = ?
      WHERE job_id = ? AND status = 'started'
        AND EXISTS (SELECT 1 FROM dossier_grounded_draft_jobs job
          WHERE job.id = dossier_grounded_draft_runs.job_id
            AND job.status = 'processing' AND job.failure_code <> 'PRIVATE_AI_PENDING'
            AND job.lease_expires_at IS NOT NULL AND job.lease_expires_at <= ?)`
    ).bind(nowIso, input.jobId, nowIso),
    input.db.prepare(`UPDATE dossier_grounded_draft_jobs
      SET status = 'processing', attempt_count = attempt_count + 1,
          lease_owner = ?, lease_expires_at = ?, failure_code = '',
          revision = revision + 1, updated_at = ?
      WHERE id = ? AND attempt_count < ?
        AND (status = 'queued' OR (status = 'processing'
          AND lease_expires_at IS NOT NULL AND lease_expires_at <= ?))
        AND EXISTS (SELECT 1 FROM dossiers
          WHERE id = dossier_grounded_draft_jobs.dossier_id AND status = 'active')`
    ).bind(
      input.workerId,
      leaseExpiresAt,
      nowIso,
      input.jobId,
      GROUNDED_DRAFT_MAX_ATTEMPTS,
      nowIso,
    ),
    input.db.prepare(`INSERT INTO dossier_grounded_draft_runs
        (id, job_id, attempt_number, processor_release, status, started_at)
      SELECT ?, id, attempt_count, ?, 'started', ?
      FROM dossier_grounded_draft_jobs
      WHERE id = ? AND status = 'processing' AND lease_owner = ? AND lease_expires_at = ?`
    ).bind(runId, input.processorRelease, nowIso, input.jobId, input.workerId, leaseExpiresAt),
  ]);
  if (Number(results[1]?.meta.changes ?? 0) === 1) {
    const job = await input.db.prepare(JOB_SELECT).bind(input.jobId).first<GroundedDraftJob>();
    if (!job) throw new Error("GROUNDED_DRAFT_CLAIM_INTEGRITY_FAILED");
    return { state: "claimed", job, runId };
  }
  const job = await input.db.prepare(JOB_SELECT).bind(input.jobId).first<GroundedDraftJob>();
  if (!job) return { state: "missing" };
  if (job.attempt_count >= GROUNDED_DRAFT_MAX_ATTEMPTS
    && (job.status === "queued" || (job.status === "processing"
      && (!job.lease_expires_at || job.lease_expires_at <= nowIso)))) {
    await input.db.prepare(`UPDATE dossier_grounded_draft_jobs
      SET status = 'manual_required', failure_code = 'RETRY_BUDGET_EXHAUSTED',
          lease_owner = NULL, lease_expires_at = NULL,
          revision = revision + 1, updated_at = ?
      WHERE id = ? AND status IN ('queued','processing')`
    ).bind(nowIso, input.jobId).run();
    return { state: "terminal", status: "manual_required" };
  }
  if (job.status === "processing" && job.lease_expires_at && job.lease_expires_at > nowIso) {
    return {
      state: "busy",
      retryAfterSeconds: Math.max(5, Math.min(
        300,
        Math.ceil((Date.parse(job.lease_expires_at) - now.getTime()) / 1_000),
      )),
    };
  }
  return { state: "terminal", status: job.status };
}

function newRuntimeAttemptId() {
  return `runtime_attempt_${crypto.randomUUID().replaceAll("-", "")}`;
}

export async function ensureGroundedDraftRuntimeAttempt(input: {
  db: D1Database;
  jobId: string;
  workerId: string;
  attemptId?: string;
}) {
  requireJobId(input.jobId);
  requireWorkerId(input.workerId);
  const candidate = input.attemptId ?? newRuntimeAttemptId();
  if (!ATTEMPT_ID.test(candidate) || candidate === input.jobId) {
    throw new Error("INVALID_GROUNDED_DRAFT_ATTEMPT_ID");
  }
  await input.db.prepare(`UPDATE dossier_grounded_draft_jobs
    SET private_ai_attempt_id = ?,
        private_ai_attempt_number = private_ai_attempt_number + 1,
        revision = revision + 1, updated_at = CURRENT_TIMESTAMP
    WHERE id = ? AND status = 'processing' AND lease_owner = ?
      AND private_ai_attempt_id IS NULL`
  ).bind(candidate, input.jobId, input.workerId).run();
  const row = await input.db.prepare(`SELECT private_ai_attempt_id AS attempt_id,
      private_ai_attempt_number AS attempt_number
    FROM dossier_grounded_draft_jobs
    WHERE id = ? AND status = 'processing' AND lease_owner = ?`
  ).bind(input.jobId, input.workerId).first<{ attempt_id: string | null; attempt_number: number }>();
  if (!row?.attempt_id || !ATTEMPT_ID.test(row.attempt_id)) {
    throw new Error("GROUNDED_DRAFT_ATTEMPT_LEASE_LOST");
  }
  return { attemptId: row.attempt_id, attemptNumber: Number(row.attempt_number) };
}

export async function rotateGroundedDraftRuntimeAttempt(input: {
  db: D1Database;
  jobId: string;
  workerId: string;
  previousAttemptId: string;
  failureCode: string;
  nextAttemptId?: string;
}) {
  requireJobId(input.jobId);
  requireWorkerId(input.workerId);
  requireFailureCode(input.failureCode);
  const next = input.nextAttemptId ?? newRuntimeAttemptId();
  if (!ATTEMPT_ID.test(input.previousAttemptId) || !ATTEMPT_ID.test(next)
    || next === input.previousAttemptId || next === input.jobId) {
    throw new Error("INVALID_GROUNDED_DRAFT_ATTEMPT_ID");
  }
  const result = await input.db.prepare(`UPDATE dossier_grounded_draft_jobs
    SET private_ai_attempt_id = ?,
        private_ai_attempt_number = private_ai_attempt_number + 1,
        failure_code = ?, revision = revision + 1, updated_at = CURRENT_TIMESTAMP
    WHERE id = ? AND status = 'processing' AND lease_owner = ?
      AND private_ai_attempt_id = ?`
  ).bind(next, input.failureCode, input.jobId, input.workerId, input.previousAttemptId).run();
  return Number(result.meta.changes ?? 0) === 1;
}

export async function deferGroundedDraftJob(input: {
  db: D1Database;
  jobId: string;
  workerId: string;
  delaySeconds?: number;
  now?: Date;
}) {
  const now = input.now ?? new Date();
  const leaseExpiresAt = plusSeconds(now, Math.max(30, Math.min(900, input.delaySeconds ?? 120)));
  const result = await input.db.prepare(`UPDATE dossier_grounded_draft_jobs
    SET failure_code = 'PRIVATE_AI_PENDING', lease_expires_at = ?,
        revision = revision + 1, updated_at = ?
    WHERE id = ? AND status = 'processing' AND lease_owner = ?`
  ).bind(leaseExpiresAt, iso(now), input.jobId, input.workerId).run();
  return Number(result.meta.changes ?? 0) === 1;
}

export async function releaseGroundedDraftJob(input: {
  db: D1Database;
  job: GroundedDraftJob;
  runId: string;
  workerId: string;
  failureCode: string;
}) {
  requireFailureCode(input.failureCode);
  const terminal = input.job.attempt_count >= GROUNDED_DRAFT_MAX_ATTEMPTS;
  const results = await input.db.batch([
    input.db.prepare(`UPDATE dossier_grounded_draft_jobs
      SET status = ?, failure_code = ?, lease_owner = NULL, lease_expires_at = NULL,
          revision = revision + 1, updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND status = 'processing' AND lease_owner = ?`
    ).bind(
      terminal ? "manual_required" : "queued",
      input.failureCode,
      input.job.id,
      input.workerId,
    ),
    input.db.prepare(`UPDATE dossier_grounded_draft_runs
      SET status = ?, failure_code = ?, finished_at = CURRENT_TIMESTAMP
      WHERE id = ? AND job_id = ? AND status = 'started'`
    ).bind(
      terminal ? "manual_required" : "failed",
      input.failureCode,
      input.runId,
      input.job.id,
    ),
  ]);
  if (Number(results[0]?.meta.changes ?? 0) !== 1) return "lost_lease" as const;
  return terminal ? "manual_required" as const : "retry" as const;
}

export async function manualGroundedDraftJob(input: {
  db: D1Database;
  jobId: string;
  runId: string;
  workerId: string;
  failureCode: string;
}) {
  requireFailureCode(input.failureCode);
  const results = await input.db.batch([
    input.db.prepare(`UPDATE dossier_grounded_draft_jobs
      SET status = 'manual_required', failure_code = ?, lease_owner = NULL,
          lease_expires_at = NULL, revision = revision + 1, updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND status = 'processing' AND lease_owner = ?`
    ).bind(input.failureCode, input.jobId, input.workerId),
    input.db.prepare(`UPDATE dossier_grounded_draft_runs
      SET status = 'manual_required', failure_code = ?, finished_at = CURRENT_TIMESTAMP
      WHERE id = ? AND job_id = ? AND status = 'started'`
    ).bind(input.failureCode, input.runId, input.jobId),
  ]);
  return Number(results[0]?.meta.changes ?? 0) === 1;
}

export async function completeGroundedDraftJob(input: {
  db: D1Database;
  jobId: string;
  runId: string;
  workerId: string;
}) {
  const results = await input.db.batch([
    input.db.prepare(`UPDATE dossier_grounded_draft_jobs
      SET status = 'completed', failure_code = '', lease_owner = NULL,
          lease_expires_at = NULL, revision = revision + 1,
          updated_at = CURRENT_TIMESTAMP, completed_at = CURRENT_TIMESTAMP
      WHERE id = ? AND status = 'processing' AND lease_owner = ?
        AND EXISTS (SELECT 1 FROM dossier_grounded_draft_outputs output
          WHERE output.job_id = dossier_grounded_draft_jobs.id)`
    ).bind(input.jobId, input.workerId),
    input.db.prepare(`UPDATE dossier_grounded_draft_runs
      SET status = 'completed', failure_code = '', finished_at = CURRENT_TIMESTAMP
      WHERE id = ? AND job_id = ? AND status = 'started'`
    ).bind(input.runId, input.jobId),
  ]);
  return Number(results[0]?.meta.changes ?? 0) === 1;
}

export async function persistedGroundedDraftResult(db: D1Database, jobId: string) {
  requireJobId(jobId);
  return db.prepare(`SELECT output.private_ai_result_digest AS result_digest,
      output.private_ai_attempt_id AS attempt_id, output.draft_version_id
    FROM dossier_grounded_draft_outputs output
    WHERE output.job_id = ? LIMIT 1`
  ).bind(jobId).first<{
    result_digest: string;
    attempt_id: string;
    draft_version_id: string;
  }>();
}

export async function listRecoverableGroundedDraftJobs(input: {
  db: D1Database;
  limit?: number;
  now?: Date;
}) {
  const limit = Math.max(1, Math.min(200, Math.trunc(input.limit ?? 100)));
  const rows = await input.db.prepare(`SELECT id FROM dossier_grounded_draft_jobs
    WHERE status = 'queued'
      OR (status = 'processing' AND lease_expires_at IS NOT NULL AND lease_expires_at <= ?)
    ORDER BY priority, created_at, id LIMIT ?`
  ).bind(iso(input.now ?? new Date()), limit).all<{ id: string }>();
  return rows.results.map((row) => row.id);
}

async function activeDraftGovernance(
  db: D1Database,
  pinned?: Pick<GroundedDraftJob,
    "evaluation_run_id" | "model_release_id" | "prompt_release_id" | "schema_release_id">,
) {
  const statement = db.prepare(`SELECT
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
    WHERE evaluation.decision = 'pass'
      AND evaluation.evaluation_kind IN ('grounded-draft','draft')
      AND model.status = 'active' AND model.risk_tier <> 'prohibited'
      AND prompt.status = 'active' AND prompt.prompt_key IN ('grounded-draft','draft')
      AND schema.status = 'active'
      AND schema.schema_key IN ('grounded-draft-output','grounded-draft')
      ${pinned ? `AND evaluation.id = ? AND model.id = ?
        AND prompt.id = ? AND schema.id = ?` : ""}
    ORDER BY evaluation.created_at DESC, evaluation.id DESC LIMIT 1`
  );
  const governance = pinned
    ? await statement.bind(
      pinned.evaluation_run_id,
      pinned.model_release_id,
      pinned.prompt_release_id,
      pinned.schema_release_id,
    ).first<GovernanceRelease>()
    : await statement.first<GovernanceRelease>();
  if (!governance) throw new Error("PRIVATE_AI_GOVERNANCE_NOT_ACTIVE");
  const keyring = await dossierKeyring();
  const promptTemplate = await decryptDossierText(governance.prompt_template_encrypted, {
    dossierId: "governance",
    kind: "ai-prompt",
    id: governance.prompt_release_id,
    version: Number(governance.prompt_version),
  }, keyring);
  if (await sha256Hex(promptTemplate) !== governance.prompt_template_sha256
    || await sha256Hex(governance.schema_json) !== governance.schema_sha256) {
    throw new Error("PRIVATE_AI_GOVERNANCE_DIGEST_MISMATCH");
  }
  try {
    JSON.parse(governance.schema_json);
  } catch {
    throw new Error("PRIVATE_AI_GOVERNANCE_SCHEMA_INVALID");
  }
  return { governance, promptTemplate };
}

export async function prepareGroundedDraft(input: {
  db: D1Database;
  job: GroundedDraftJob;
  maximumCiphertextBytes: number;
}): Promise<PreparedGroundedDraft> {
  if (input.job.stage !== "grounded_draft") throw new Error("GROUNDED_DRAFT_STAGE_INVALID");
  const { governance, promptTemplate } = await activeDraftGovernance(input.db, input.job);
  const keyring = await dossierKeyring();
  const observations = await input.db.prepare(`SELECT source.runtime_source_id,
      source.source_digest, source.observation_id, source.source_anchor_id,
      source.observation_revision, source.confirmed_status, source.confirmed_at,
      observation.observation_kind, observation.value_encrypted,
      anchor.excerpt_encrypted, anchor.excerpt_sha256
    FROM dossier_grounded_draft_observation_sources source
    JOIN dossier_observations observation ON observation.id = source.observation_id
      AND observation.dossier_id = ?
    JOIN dossier_source_anchors anchor ON anchor.id = source.source_anchor_id
      AND anchor.dossier_id = observation.dossier_id
      AND anchor.target_kind = 'observation' AND anchor.target_id = observation.id
    WHERE source.job_id = ?
    ORDER BY source.position`
  ).bind(input.job.dossier_id, input.job.id).all<{
    runtime_source_id: string;
    source_digest: string;
    observation_id: string;
    source_anchor_id: string;
    observation_revision: number;
    confirmed_status: string;
    confirmed_at: string;
    observation_kind: string;
    value_encrypted: string;
    excerpt_encrypted: string;
    excerpt_sha256: string;
  }>();
  const laws = await input.db.prepare(`SELECT source.runtime_source_id,
      source.source_digest, source.legal_rule_version_id, source.rule_key,
      source.rule_version, source.source_title, source.canonical_url,
      source.checked_at, source.effective_from, source.effective_until,
      rule.jurisdiction, rule.rule_json, rule.rule_sha256
    FROM dossier_grounded_draft_legal_sources source
    JOIN legal_rule_versions rule ON rule.id = source.legal_rule_version_id
    WHERE source.job_id = ? ORDER BY source.position`
  ).bind(input.job.id).all<{
    runtime_source_id: string;
    source_digest: string;
    legal_rule_version_id: string;
    rule_key: string;
    rule_version: number;
    source_title: string;
    canonical_url: string;
    checked_at: string;
    effective_from: string;
    effective_until: string | null;
    jurisdiction: string;
    rule_json: string;
    rule_sha256: string;
  }>();
  if (observations.results.length < 1 || laws.results.length < 1) {
    throw new Error("GROUNDED_DRAFT_SOURCE_SNAPSHOT_INVALID");
  }

  const sources: PrivateAiInputBundle["sources"] = [];
  const sourceByRuntimeAnchor = new Map<string, GroundedSource>();
  for (const row of observations.results) {
    const [value, excerpt] = await Promise.all([
      decryptDossierJson(row.value_encrypted, {
        dossierId: input.job.dossier_id,
        kind: "observation-value",
        id: row.observation_id,
        version: 1,
      }, keyring),
      decryptDossierText(row.excerpt_encrypted, {
        dossierId: input.job.dossier_id,
        kind: "source-excerpt",
        id: row.source_anchor_id,
        version: 1,
      }, keyring),
    ]);
    if (await sha256Hex(excerpt) !== row.excerpt_sha256) {
      throw new Error("GROUNDED_DRAFT_SOURCE_INTEGRITY_FAILED");
    }
    const text = observationSourceText({
      observationKind: row.observation_kind,
      value,
      excerpt,
    });
    const digest = `sha256:${await sha256Hex(text)}`;
    if (digest !== row.source_digest) throw new Error("GROUNDED_DRAFT_SOURCE_INTEGRITY_FAILED");
    const source: GroundedSource = {
      kind: "observation",
      runtimeSourceId: row.runtime_source_id,
      sourceDigest: digest,
      text,
      observationId: row.observation_id,
      sourceAnchorId: row.source_anchor_id,
      legalRuleVersionId: null,
    };
    sourceByRuntimeAnchor.set(runtimeAnchorKey(row.runtime_source_id, 1, digest), source);
    sources.push({
      documentVersionId: row.runtime_source_id,
      page: 1,
      sourceDigest: digest,
      mediaType: "application/json; charset=utf-8",
      direction: "auto",
      text,
    });
  }
  for (const row of laws.results) {
    if (await sha256Hex(row.rule_json) !== row.rule_sha256) {
      throw new Error("GROUNDED_DRAFT_LEGAL_SOURCE_INTEGRITY_FAILED");
    }
    const text = legalSourceText({
      ruleKey: row.rule_key,
      ruleVersion: Number(row.rule_version),
      jurisdiction: row.jurisdiction,
      title: row.source_title,
      canonicalUrl: row.canonical_url,
      checkedAt: row.checked_at,
      effectiveFrom: row.effective_from,
      effectiveUntil: row.effective_until,
      rule: parseLegalRule(row.rule_json),
    });
    const digest = `sha256:${await sha256Hex(text)}`;
    if (digest !== row.source_digest) throw new Error("GROUNDED_DRAFT_LEGAL_SOURCE_INTEGRITY_FAILED");
    const source: GroundedSource = {
      kind: "legal_rule",
      runtimeSourceId: row.runtime_source_id,
      sourceDigest: digest,
      text,
      observationId: null,
      sourceAnchorId: null,
      legalRuleVersionId: row.legal_rule_version_id,
    };
    sourceByRuntimeAnchor.set(runtimeAnchorKey(row.runtime_source_id, 1, digest), source);
    sources.push({
      documentVersionId: row.runtime_source_id,
      page: 1,
      sourceDigest: digest,
      mediaType: "application/json; charset=utf-8",
      direction: "ltr",
      text,
    });
  }
  const query = canonicalJson({
    schemaVersion: "azylgo.grounded-draft-instructions.v1",
    draftKind: input.job.draft_kind,
    targetLanguageTag: input.job.target_language_tag,
    jurisdiction: input.job.jurisdiction,
    asOf: input.job.created_at.slice(0, 10),
    approvedPrompt: promptTemplate,
    requiredOutput: {
      claimId: "draft.body",
      value: {
        schemaVersion: "azylgo.grounded-draft.v1",
        title: "string",
        body: "paragraphs; every non-empty paragraph ends with one or more [n] markers",
        citations: [{ key: 1, sourceAnchorIndex: 0 }],
      },
      rules: [
        "Return exactly one claim and no unknowns.",
        "Use only confirmed observation sources and approved legal sources supplied in this request.",
        "Every substantive paragraph must cite at least one exact supplied source anchor.",
        "Omit any statement that cannot be supported by an exact supplied source anchor.",
        "Citation keys are contiguous integers starting at 1 and map one-to-one to sourceAnchors.",
        "Do not claim that this draft was filed, sent, approved, or accepted by an authority.",
      ],
    },
    releases: {
      evaluationRunId: governance.evaluation_run_id,
      modelReleaseId: governance.model_release_id,
      promptReleaseId: governance.prompt_release_id,
      promptSha256: governance.prompt_template_sha256,
      schemaReleaseId: governance.schema_release_id,
      schemaSha256: governance.schema_sha256,
    },
  });
  if (query.length > 20_000) throw new Error("GROUNDED_DRAFT_GOVERNANCE_TOO_LARGE");
  const bundle: PrivateAiInputBundle = {
    schemaVersion: "azylgo.private-ai.input.v1",
    sources,
    task: {
      field: "draft.body",
      instructionsKey: governance.schema_key,
      jurisdiction: input.job.jurisdiction,
      query,
    },
  };
  if (new TextEncoder().encode(canonicalJson(bundle)).byteLength
    > Math.min(input.maximumCiphertextBytes, 16_000_000)) {
    throw new Error("GROUNDED_DRAFT_INPUT_TOO_LARGE");
  }
  return {
    bundle,
    job: input.job,
    governance,
    sourceByRuntimeAnchor,
  };
}

type DraftValue = {
  schemaVersion: "azylgo.grounded-draft.v1";
  title: string;
  body: string;
  citations: Array<{ key: number; sourceAnchorIndex: number }>;
};

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("GROUNDED_DRAFT_OUTPUT_SCHEMA_INVALID");
  }
  return value as Record<string, unknown>;
}

function validatedDraftValue(value: unknown, anchorCount: number): DraftValue {
  const record = object(value);
  if (Object.keys(record).sort().join(",") !== "body,citations,schemaVersion,title"
    || record.schemaVersion !== "azylgo.grounded-draft.v1"
    || typeof record.title !== "string" || record.title.trim().length < 1 || record.title.length > 400
    || /[\u0000\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(record.title)
    || typeof record.body !== "string" || record.body.length < 1 || record.body.length > 200_000
    || /[\u0000\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(record.body)
    || !Array.isArray(record.citations) || record.citations.length < 1
    || record.citations.length > 250 || record.citations.length !== anchorCount) {
    throw new Error("GROUNDED_DRAFT_OUTPUT_SCHEMA_INVALID");
  }
  const parsed = record.citations.map((raw, index) => {
    const citation = object(raw);
    if (Object.keys(citation).sort().join(",") !== "key,sourceAnchorIndex"
      || citation.key !== index + 1
      || !Number.isSafeInteger(citation.sourceAnchorIndex)
      || Number(citation.sourceAnchorIndex) < 0
      || Number(citation.sourceAnchorIndex) >= anchorCount) {
      throw new Error("GROUNDED_DRAFT_OUTPUT_SCHEMA_INVALID");
    }
    return { key: Number(citation.key), sourceAnchorIndex: Number(citation.sourceAnchorIndex) };
  });
  if (new Set(parsed.map((item) => item.sourceAnchorIndex)).size !== anchorCount) {
    throw new Error("GROUNDED_DRAFT_UNSUPPORTED_CLAIM");
  }
  const markers = [...record.body.matchAll(/\[(\d{1,3})\]/g)].map((match) => Number(match[1]));
  const markerSet = new Set(markers);
  if (parsed.some((citation) => !markerSet.has(citation.key))
    || markers.some((key) => key < 1 || key > parsed.length)) {
    throw new Error("GROUNDED_DRAFT_UNSUPPORTED_CLAIM");
  }
  const paragraphs = record.body.split(/\n\s*\n/).map((item) => item.trim()).filter(Boolean);
  if (paragraphs.length < 1 || paragraphs.some((paragraph) => (
    !/(?:\[\d{1,3}\](?:\s*\[\d{1,3}\])*)$/.test(paragraph)
  ))) {
    throw new Error("GROUNDED_DRAFT_UNSUPPORTED_CLAIM");
  }
  return {
    schemaVersion: "azylgo.grounded-draft.v1",
    title: record.title,
    body: record.body,
    citations: parsed,
  };
}

function sourceForAnchor(prepared: PreparedGroundedDraft, anchor: PrivateAiSourceAnchor) {
  if (anchor.textStart === undefined || anchor.textEnd === undefined || anchor.region !== undefined) {
    throw new Error("GROUNDED_DRAFT_SOURCE_ANCHOR_INVALID");
  }
  const source = prepared.sourceByRuntimeAnchor.get(runtimeAnchorKey(
    anchor.documentVersionId,
    anchor.page,
    anchor.sourceDigest,
  ));
  if (!source || anchor.textStart < 0 || anchor.textEnd <= anchor.textStart
    || anchor.textEnd > source.text.length) {
    throw new Error("GROUNDED_DRAFT_SOURCE_ANCHOR_INVALID");
  }
  return source;
}

export async function publishGroundedDraft(input: {
  db: D1Database;
  prepared: PreparedGroundedDraft;
  result: PrivateAiGroundedResult;
  privateAiManifestDigest: string;
  privateAiDeploymentDigest: string;
}) {
  if (!DIGEST.test(input.privateAiManifestDigest)
    || !DIGEST.test(input.privateAiDeploymentDigest)) {
    throw new Error("GROUNDED_DRAFT_RUNTIME_DIGEST_INVALID");
  }
  const job = input.prepared.job;
  if (input.result.jobId !== job.id || !ATTEMPT_ID.test(input.result.attemptId)
    || !SAFE_RUNTIME_ID.test(input.result.manifestId)
    || !DIGEST.test(input.result.inputDigest) || !DIGEST.test(input.result.resultDigest)) {
    throw new Error("GROUNDED_DRAFT_RUNTIME_IDENTITY_INVALID");
  }
  const currentAttempt = await input.db.prepare(`SELECT private_ai_attempt_id, status,
      lease_owner FROM dossier_grounded_draft_jobs WHERE id = ?`
  ).bind(job.id).first<{
    private_ai_attempt_id: string | null;
    status: string;
    lease_owner: string | null;
  }>();
  if (!currentAttempt || currentAttempt.status !== "processing"
    || currentAttempt.private_ai_attempt_id !== input.result.attemptId
    || currentAttempt.lease_owner !== job.lease_owner) {
    throw new Error("GROUNDED_DRAFT_RUNTIME_IDENTITY_INVALID");
  }
  if (input.result.claims.length !== 1 || input.result.unknowns.length !== 0) {
    throw new Error("GROUNDED_DRAFT_UNSUPPORTED_CLAIM");
  }
  const claim = input.result.claims[0];
  if (claim.claimId !== "draft.body" || claim.certainty === "uncertain"
    || claim.sourceAnchors.length < 1 || claim.sourceAnchors.length > 250) {
    throw new Error("GROUNDED_DRAFT_UNSUPPORTED_CLAIM");
  }
  const value = validatedDraftValue(claim.value, claim.sourceAnchors.length);
  const resolvedSources = claim.sourceAnchors.map((anchor) => ({
    anchor,
    source: sourceForAnchor(input.prepared, anchor),
  }));
  const identitySet = new Set(resolvedSources.map(({ anchor, source }) => canonicalJson({
    sourceId: source.runtimeSourceId,
    digest: source.sourceDigest,
    start: anchor.textStart,
    end: anchor.textEnd,
  })));
  if (identitySet.size !== resolvedSources.length) {
    throw new Error("GROUNDED_DRAFT_UNSUPPORTED_CLAIM");
  }
  if (new Set(resolvedSources.map(({ source }) => source.kind)).size !== 2) {
    throw new Error("GROUNDED_DRAFT_UNSUPPORTED_CLAIM");
  }

  const existing = await input.db.prepare(`SELECT output.draft_version_id
    FROM dossier_grounded_draft_outputs output WHERE output.job_id = ?`
  ).bind(job.id).first<{ draft_version_id: string }>();
  if (existing) return { draftVersionId: existing.draft_version_id, persisted: true as const };
  const draft = await input.db.prepare(`SELECT draft.status, draft.revision,
      (SELECT COUNT(*) FROM dossier_draft_versions version
        WHERE version.draft_id = draft.id) AS version_count
    FROM dossier_drafts draft
    WHERE draft.id = ? AND draft.dossier_id = ?`
  ).bind(job.draft_id, job.dossier_id).first<{
    status: string;
    revision: number;
    version_count: number;
  }>();
  if (!draft || draft.status !== "draft" || Number(draft.version_count) !== 0
    || job.requested_version !== 1) {
    throw new Error("GROUNDED_DRAFT_TARGET_CHANGED");
  }
  const keyring = await dossierKeyring();
  const versionId = opaqueId("draftv");
  const [bodyEncrypted, titleEncrypted, bodySha, titleSha] = await Promise.all([
    encryptDossierText(value.body, {
      dossierId: job.dossier_id,
      kind: "draft-body",
      id: versionId,
      version: job.requested_version,
    }, keyring),
    encryptDossierText(value.title, {
      dossierId: job.dossier_id,
      kind: "draft-title",
      id: versionId,
      version: job.requested_version,
    }, keyring),
    sha256Hex(value.body),
    sha256Hex(value.title),
  ]);
  let published = false;
  for (let attempt = 0; attempt < 8 && !published; attempt += 1) {
    const dossier = await input.db.prepare(`SELECT id, owner_account_id, intake_id, status,
        revision, last_mutation_id, created_at, updated_at FROM dossiers WHERE id = ?`
    ).bind(job.dossier_id).first<DossierRow>();
    if (!dossier || dossier.status !== "active") throw new Error("GROUNDED_DRAFT_DOSSIER_LOCKED");
    const mutation = `grounded-draft:${job.id}:${input.result.resultDigest.slice(7, 39)}:r${dossier.revision}`;
    const statements: D1PreparedStatement[] = [
      dossierCas(input.db, dossier, dossier.revision, mutation),
      input.db.prepare(`INSERT INTO dossier_draft_versions
          (id, draft_id, version, language_tag, body_encrypted, body_sha256,
           generator_release, source_manifest_sha256, created_by_kind, created_by_id)
        SELECT ?, ?, ?, ?, ?, ?, ?, ?, 'system', 'private-ai-drafting'
        FROM dossier_drafts draft JOIN dossiers dossier ON dossier.id = draft.dossier_id
        WHERE draft.id = ? AND draft.dossier_id = ? AND draft.status = 'draft'
          AND NOT EXISTS (SELECT 1 FROM dossier_draft_versions existing
            WHERE existing.draft_id = draft.id)
          AND dossier.last_mutation_id = ?`
      ).bind(
        versionId,
        job.draft_id,
        job.requested_version,
        job.target_language_tag,
        bodyEncrypted,
        bodySha,
        `private-ai:${input.result.manifestId}`,
        job.input_manifest_sha256,
        job.draft_id,
        job.dossier_id,
        mutation,
      ),
      input.db.prepare(`INSERT INTO dossier_grounded_draft_outputs
          (draft_version_id, job_id, title_encrypted, title_sha256, body_schema_version,
           evaluation_run_id, model_release_id, prompt_release_id, schema_release_id,
           private_ai_manifest_id, private_ai_manifest_digest,
           private_ai_deployment_digest, private_ai_result_digest, private_ai_attempt_id)
        SELECT ?, ?, ?, ?, 'azylgo.grounded-draft.v1', ?, ?, ?, ?, ?, ?, ?, ?, ?
        FROM dossiers WHERE id = ? AND last_mutation_id = ?`
      ).bind(
        versionId,
        job.id,
        titleEncrypted,
        titleSha,
        input.prepared.governance.evaluation_run_id,
        input.prepared.governance.model_release_id,
        input.prepared.governance.prompt_release_id,
        input.prepared.governance.schema_release_id,
        input.result.manifestId,
        input.privateAiManifestDigest,
        input.privateAiDeploymentDigest,
        input.result.resultDigest,
        input.result.attemptId,
        job.dossier_id,
        mutation,
      ),
    ];
    value.citations.forEach((citation, position) => {
      const resolved = resolvedSources[citation.sourceAnchorIndex];
      statements.push(input.db.prepare(`INSERT INTO dossier_grounded_draft_citations
          (id, draft_version_id, citation_key, position, source_kind,
           observation_id, source_anchor_id, legal_rule_version_id,
           source_text_start, source_text_end)
        SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ? FROM dossiers
        WHERE id = ? AND last_mutation_id = ?`
      ).bind(
        opaqueId("draftcite"),
        versionId,
        `[${citation.key}]`,
        position,
        resolved.source.kind,
        resolved.source.observationId,
        resolved.source.sourceAnchorId,
        resolved.source.legalRuleVersionId,
        resolved.anchor.textStart,
        resolved.anchor.textEnd,
        job.dossier_id,
        mutation,
      ));
    });
    const results = await input.db.batch(statements);
    if (Number(results[0]?.meta.changes ?? 0) !== 1) continue;
    if (Number(results[1]?.meta.changes ?? 0) !== 1
      || Number(results[2]?.meta.changes ?? 0) !== 1) {
      throw new Error("GROUNDED_DRAFT_PERSISTENCE_CONFLICT");
    }
    published = true;
  }
  if (!published) throw new Error("GROUNDED_DRAFT_PERSISTENCE_CONFLICT");
  await ensureGroundedDraftAudit({
    db: input.db,
    job,
    draftVersionId: versionId,
  });
  return { draftVersionId: versionId, persisted: false as const };
}

export async function ensureGroundedDraftAudit(input: {
  db: D1Database;
  job: GroundedDraftJob;
  draftVersionId: string;
}) {
  const existing = await input.db.prepare(`SELECT id FROM dossier_audit_events
    WHERE dossier_id = ? AND action = 'draft.generation_completed'
      AND target_kind = 'draft' AND target_id = ? AND target_version = ?
    LIMIT 1`
  ).bind(
    input.job.dossier_id,
    input.job.draft_id,
    input.job.requested_version,
  ).first<{ id: string }>();
  if (existing) return;
  await appendAudit({
    db: input.db,
    principal: { kind: "system", id: "private-ai-drafting" },
    dossierId: input.job.dossier_id,
    action: "draft.generation_completed",
    targetKind: "draft",
    targetId: input.job.draft_id,
    targetVersion: input.job.requested_version,
    outcome: "succeeded",
    requestId: `processing:${input.job.id}:${input.job.attempt_count}`,
    idempotencyKey: input.job.id,
    metadata: {
      citation_count: Number((await input.db.prepare(`SELECT COUNT(*) AS count
        FROM dossier_grounded_draft_citations WHERE draft_version_id = ?`
      ).bind(input.draftVersionId).first<{ count: number }>())?.count ?? 0),
      jurisdiction: input.job.jurisdiction,
    },
  });
}
