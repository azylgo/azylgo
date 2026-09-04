import { DOSSIER_CAPABILITIES } from "@/lib/server/authorization/dossier-authority";
import { requireCapability } from "@/lib/server/authorization/principal";
import {
  canonicalJson,
  encryptDossierText,
  opaqueId,
  sha256Hex,
} from "@/lib/server/crypto/dossier-envelope";
import { requirePositiveInteger, requireString } from "@/lib/server/http/private-api";
import { appendAudit } from "./audit";
import { parseSqlTimestamp, sqlDeadlineModifier } from "./clock";
import { DossierError } from "./errors";
import type { DossierRow, StaffPrincipal } from "./types";

const FOUR_EYE_WINDOW_MINUTES = 30;

export type AdminCommandContext = {
  db: D1Database;
  principal: StaffPrincipal;
  requestId: string;
  idempotencyKey: string;
  expectedRevision: number;
  path: readonly string[];
  body: Record<string, unknown>;
};

type AdminCommandResult = { status: number; data: Record<string, unknown> };

type FourEyeRow = {
  id: string;
  action_kind: string;
  target_kind: string;
  target_id: string;
  requested_by_staff_id: string;
  request_hash: string;
  status: string;
  expires_at: string;
  revision: number;
  payload_json: string;
  payload_sha256: string;
};

function opaque(value: unknown, field: string) {
  if (typeof value !== "string" || !/^[A-Za-z0-9:_-]{8,180}$/.test(value)) {
    throw new DossierError("BAD_REQUEST", `${field} is invalid.`);
  }
  return value;
}

function key(value: unknown, field: string) {
  if (typeof value !== "string" || !/^[a-z][a-z0-9_.:-]{0,119}$/.test(value)) {
    throw new DossierError("BAD_REQUEST", `${field} is invalid.`);
  }
  return value;
}

function digest(value: unknown, field: string) {
  if (typeof value !== "string" || !/^[0-9a-f]{64}$/.test(value)) {
    throw new DossierError("BAD_REQUEST", `${field} must be a lowercase SHA-256 digest.`);
  }
  return value;
}

function isoFuture(value: unknown, field: string, maximumMs: number) {
  if (typeof value !== "string" || !Number.isFinite(Date.parse(value))) {
    throw new DossierError("BAD_REQUEST", `${field} is invalid.`);
  }
  const timestamp = Date.parse(value);
  if (timestamp <= Date.now() || timestamp > Date.now() + maximumMs) {
    throw new DossierError("BAD_REQUEST", `${field} is outside the allowed window.`);
  }
  return new Date(timestamp).toISOString();
}

function capabilityForAction(actionKind: string) {
  if (actionKind.startsWith("staff.capability") || actionKind === "organization.status") {
    return DOSSIER_CAPABILITIES.staffAdmin;
  }
  if (actionKind.startsWith("governance.")) return DOSSIER_CAPABILITIES.governance;
  if (actionKind === "dossier.delete") return DOSSIER_CAPABILITIES.privacy;
  throw new DossierError("BAD_REQUEST", "The privileged action kind is not allowed.");
}

async function globalAudit(
  context: AdminCommandContext,
  input: {
    capability: string;
    action: string;
    targetKind: string;
    targetId?: string;
    targetVersion?: number;
    approvalId?: string;
    metadata?: Readonly<Record<string, string | number | boolean | null>>;
  },
) {
  await appendAudit({
    db: context.db,
    principal: context.principal,
    capability: input.capability,
    purposeKey: "internal_administration",
    action: input.action,
    targetKind: input.targetKind,
    targetId: input.targetId,
    targetVersion: input.targetVersion,
    approvalId: input.approvalId,
    outcome: "succeeded",
    requestId: context.requestId,
    idempotencyKey: context.idempotencyKey,
    metadata: input.metadata,
  });
}

async function createFourEyeAction(input: {
  context: AdminCommandContext;
  actionKind: string;
  targetKind: string;
  targetId: string;
  payload: Record<string, unknown>;
}) {
  const capability = capabilityForAction(input.actionKind);
  requireCapability(input.context.principal, capability);
  const payloadJson = canonicalJson(input.payload);
  if (new TextEncoder().encode(payloadJson).byteLength > 32_768) {
    throw new DossierError("BAD_REQUEST", "The privileged action payload is too large.");
  }
  const payloadSha256 = await sha256Hex(payloadJson);
  const requestHash = await sha256Hex(canonicalJson({
    actionKind: input.actionKind,
    targetKind: input.targetKind,
    targetId: input.targetId,
    payloadSha256,
  }));
  const id = opaqueId("fourEye");
  // The approval window is derived and compared by the database, so the two
  // person rule cannot be widened or blocked by clock format skew. See
  // `./clock`.
  const expiresModifier = sqlDeadlineModifier(FOUR_EYE_WINDOW_MINUTES, "minutes");
  await input.context.db.batch([
    input.context.db.prepare(`INSERT INTO four_eye_actions
        (id, action_kind, target_kind, target_id, requested_by_staff_id,
         request_hash, expires_at)
      VALUES (?, ?, ?, ?, ?, ?, datetime(CURRENT_TIMESTAMP, ?))`
    ).bind(
      id, input.actionKind, input.targetKind, input.targetId,
      input.context.principal.id, requestHash, expiresModifier,
    ),
    input.context.db.prepare(`INSERT INTO four_eye_action_payloads
        (action_id, payload_json, payload_sha256) VALUES (?, ?, ?)`
    ).bind(id, payloadJson, payloadSha256),
  ]);
  await globalAudit(input.context, {
    capability,
    action: "four_eye.requested",
    targetKind: input.targetKind,
    targetId: input.targetId,
    targetVersion: 1,
    approvalId: id,
    metadata: { action_kind: input.actionKind, payload_sha256: payloadSha256 },
  });
  const stored = await input.context.db.prepare(
    "SELECT expires_at FROM four_eye_actions WHERE id = ?",
  ).bind(id).first<{ expires_at: string }>();
  return {
    action: {
      id,
      actionKind: input.actionKind,
      targetKind: input.targetKind,
      targetId: input.targetId,
      requestHash,
      payloadSha256,
      status: "pending",
      requiredApprovals: input.actionKind === "dossier.delete" ? 2 : 1,
      approvalCount: 0,
      revision: 1,
      expiresAt: stored?.expires_at ?? null,
    },
  };
}

async function staffCapabilityRequest(context: AdminCommandContext) {
  const staffId = opaque(context.body.staffId, "staffId");
  const change = requireString(context.body, "change", 16);
  if (change !== "grant" && change !== "revoke") {
    throw new DossierError("BAD_REQUEST", "change must be grant or revoke.");
  }
  const capability = requireString(context.body, "capability", 120);
  if (!new Set(Object.values(DOSSIER_CAPABILITIES)).has(capability as never)) {
    throw new DossierError("BAD_REQUEST", "The capability is not assignable.");
  }
  const staff = await context.db.prepare(`SELECT id, revision, status FROM staff_identities WHERE id = ?`)
    .bind(staffId).first<{ id: string; revision: number; status: string }>();
  if (!staff || staff.status === "revoked") throw new DossierError("NOT_FOUND", "The staff identity was not found.", 404);
  if (staff.revision !== context.expectedRevision) {
    throw new DossierError("PRECONDITION_FAILED", "The staff identity changed concurrently.", 412, {
      currentVersion: staff.revision,
      retryable: true,
    });
  }
  const validUntil = change === "grant" && context.body.validUntil
    ? isoFuture(context.body.validUntil, "validUntil", 365 * 24 * 60 * 60 * 1_000)
    : null;
  return createFourEyeAction({
    context,
    actionKind: `staff.capability.${change}`,
    targetKind: "staff",
    targetId: staffId,
    payload: { capability, expectedTargetRevision: staff.revision, validUntil },
  });
}

type GovernanceTarget = {
  table: string;
  hashColumn: string;
  activeStatus: string;
  inactiveStatus: string;
  approvalActionColumn?: string;
};

const GOVERNANCE_TARGETS: Readonly<Record<string, GovernanceTarget>> = {
  ai_model_release: { table: "ai_model_releases", hashColumn: "release_sha256", activeStatus: "active", inactiveStatus: "paused", approvalActionColumn: "approved_action_id" },
  ai_prompt_release: { table: "ai_prompt_releases", hashColumn: "template_sha256", activeStatus: "active", inactiveStatus: "retired", approvalActionColumn: "approved_action_id" },
  extraction_schema_release: { table: "extraction_schema_releases", hashColumn: "schema_sha256", activeStatus: "active", inactiveStatus: "retired", approvalActionColumn: "approved_action_id" },
  legal_rule_version: { table: "legal_rule_versions", hashColumn: "rule_sha256", activeStatus: "active", inactiveStatus: "retired" },
  localization_release: { table: "localization_releases", hashColumn: "messages_sha256", activeStatus: "active", inactiveStatus: "retired" },
  retention_policy: { table: "dossier_retention_policies", hashColumn: "policy_sha256", activeStatus: "active", inactiveStatus: "retired" },
};

async function governanceRequest(context: AdminCommandContext) {
  const resourceKind = requireString(context.body, "resourceKind", 80);
  const target = GOVERNANCE_TARGETS[resourceKind];
  if (!target) throw new DossierError("BAD_REQUEST", "resourceKind is not governed.");
  const resourceId = opaque(context.body.resourceId, "resourceId");
  const change = requireString(context.body, "change", 16);
  if (change !== "activate" && change !== "deactivate") {
    throw new DossierError("BAD_REQUEST", "change must be activate or deactivate.");
  }
  const contentSha256 = digest(context.body.contentSha256, "contentSha256");
  const row = await context.db.prepare(`SELECT id, revision, status, ${target.hashColumn} AS content_sha256
    FROM ${target.table} WHERE id = ?`
  ).bind(resourceId).first<{ id: string; revision: number; status: string; content_sha256: string | null }>();
  if (!row) throw new DossierError("NOT_FOUND", "The governance release was not found.", 404);
  if (row.revision !== context.expectedRevision) {
    throw new DossierError("PRECONDITION_FAILED", "The governance release changed concurrently.", 412, {
      currentVersion: row.revision,
      retryable: true,
    });
  }
  if (!row.content_sha256 || row.content_sha256 !== contentSha256) {
    throw new DossierError("INTEGRITY_CHECK_FAILED", "The immutable release hash does not match.", 409);
  }
  if (change === "activate") {
    if (row.status === target.activeStatus) {
      throw new DossierError("CONFLICT", "The governance release is already active.", 409);
    }
    const evaluationColumn = resourceKind === "ai_model_release" ? "model_release_id"
      : resourceKind === "ai_prompt_release" ? "prompt_release_id"
        : resourceKind === "extraction_schema_release" ? "schema_release_id"
          : null;
    if (evaluationColumn) {
      const passing = await context.db.prepare(`SELECT evaluation.id
        FROM ai_evaluation_runs evaluation
        JOIN ai_model_releases model ON model.id = evaluation.model_release_id
        JOIN ai_prompt_releases prompt ON prompt.id = evaluation.prompt_release_id
        JOIN extraction_schema_releases schema ON schema.id = evaluation.schema_release_id
        WHERE evaluation.${evaluationColumn} = ? AND evaluation.decision = 'pass'
          AND model.risk_tier <> 'prohibited'
          AND model.release_sha256 IS NOT NULL
          AND length(prompt.template_sha256) = 64
          AND length(schema.schema_sha256) = 64
        ORDER BY evaluation.created_at DESC LIMIT 1`
      ).bind(resourceId).first<{ id: string }>();
      if (!passing) {
        throw new DossierError(
          "CONFLICT",
          "A passing evaluation for this exact AI release is required before activation.",
          409,
        );
      }
    }
  } else if (row.status !== target.activeStatus) {
    throw new DossierError("CONFLICT", "Only an active governance release can be deactivated.", 409);
  }
  return createFourEyeAction({
    context,
    actionKind: `governance.${change}`,
    targetKind: resourceKind,
    targetId: resourceId,
    payload: {
      contentSha256,
      expectedTargetRevision: row.revision,
      targetStatus: change === "activate" ? target.activeStatus : target.inactiveStatus,
    },
  });
}

function governanceJson(value: unknown, field: string, maximumBytes = 128_000) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new DossierError("BAD_REQUEST", `${field} must be a JSON object.`);
  }
  let json: string;
  try {
    json = canonicalJson(value);
  } catch {
    throw new DossierError("BAD_REQUEST", `${field} is not valid JSON.`);
  }
  if (new TextEncoder().encode(json).byteLength > maximumBytes) {
    throw new DossierError("BAD_REQUEST", `${field} is too large.`);
  }
  return json;
}

async function ensureUniqueRelease(
  db: D1Database,
  table: string,
  columns: readonly string[],
  values: readonly unknown[],
) {
  const where = columns.map((column) => `${column} = ?`).join(" AND ");
  const existing = await db.prepare(`SELECT id FROM ${table} WHERE ${where} LIMIT 1`)
    .bind(...values).first<{ id: string }>();
  if (existing) throw new DossierError("CONFLICT", "This governance release already exists.", 409);
}

async function createAiModelRelease(context: AdminCommandContext) {
  requireCapability(context.principal, DOSSIER_CAPABILITIES.governance);
  const providerKey = key(context.body.providerKey, "providerKey");
  const modelKey = key(context.body.modelKey, "modelKey");
  const releaseKey = key(context.body.releaseKey, "releaseKey");
  const riskTier = requireString(context.body, "riskTier", 20);
  if (!new Set(["low", "medium", "high", "prohibited"]).has(riskTier)) {
    throw new DossierError("BAD_REQUEST", "riskTier is invalid.");
  }
  await ensureUniqueRelease(
    context.db,
    "ai_model_releases",
    ["provider_key", "model_key", "release_key"],
    [providerKey, modelKey, releaseKey],
  );
  const id = opaqueId("modelRelease");
  const releaseManifest = canonicalJson({ providerKey, modelKey, releaseKey, riskTier });
  const releaseSha256 = await sha256Hex(releaseManifest);
  const result = await context.db.prepare(`INSERT INTO ai_model_releases
      (id, provider_key, model_key, release_key, risk_tier, release_sha256)
    VALUES (?, ?, ?, ?, ?, ?)`
  ).bind(id, providerKey, modelKey, releaseKey, riskTier, releaseSha256).run();
  if (!Number(result.meta.changes ?? 0)) throw new DossierError("CONFLICT", "The model release could not be created.", 409);
  await globalAudit(context, {
    capability: DOSSIER_CAPABILITIES.governance,
    action: "governance.model_release.created",
    targetKind: "ai_model_release",
    targetId: id,
    targetVersion: 1,
    metadata: { release_sha256: releaseSha256, risk_tier: riskTier },
  });
  return {
    modelRelease: {
      id,
      providerKey,
      modelKey,
      releaseKey,
      releaseSha256,
      riskTier,
      status: "evaluating",
      revision: 1,
    },
  };
}

async function createAiPromptRelease(context: AdminCommandContext) {
  requireCapability(context.principal, DOSSIER_CAPABILITIES.governance);
  const promptKey = key(context.body.promptKey, "promptKey");
  const version = requirePositiveInteger(context.body.version, "version", 1_000_000);
  const template = requireString(context.body, "template", 128_000);
  await ensureUniqueRelease(context.db, "ai_prompt_releases", ["prompt_key", "version"], [promptKey, version]);
  const id = opaqueId("promptRelease");
  const templateSha256 = await sha256Hex(template);
  const templateEncrypted = await encryptDossierText(template, {
    dossierId: "governance",
    kind: "ai-prompt",
    id,
    version,
  });
  const result = await context.db.prepare(`INSERT INTO ai_prompt_releases
      (id, prompt_key, version, template_encrypted, template_sha256)
    VALUES (?, ?, ?, ?, ?)`
  ).bind(id, promptKey, version, templateEncrypted, templateSha256).run();
  if (!Number(result.meta.changes ?? 0)) throw new DossierError("CONFLICT", "The prompt release could not be created.", 409);
  await globalAudit(context, {
    capability: DOSSIER_CAPABILITIES.governance,
    action: "governance.prompt_release.created",
    targetKind: "ai_prompt_release",
    targetId: id,
    targetVersion: 1,
    metadata: { template_sha256: templateSha256, prompt_key: promptKey, version },
  });
  return {
    promptRelease: {
      id,
      promptKey,
      version,
      templateSha256,
      status: "draft",
      revision: 1,
    },
  };
}

async function createExtractionSchemaRelease(context: AdminCommandContext) {
  requireCapability(context.principal, DOSSIER_CAPABILITIES.governance);
  const schemaKey = key(context.body.schemaKey, "schemaKey");
  const version = requirePositiveInteger(context.body.version, "version", 1_000_000);
  const schemaJson = governanceJson(context.body.schema, "schema");
  await ensureUniqueRelease(context.db, "extraction_schema_releases", ["schema_key", "version"], [schemaKey, version]);
  const id = opaqueId("schemaRelease");
  const schemaSha256 = await sha256Hex(schemaJson);
  const result = await context.db.prepare(`INSERT INTO extraction_schema_releases
      (id, schema_key, version, schema_json, schema_sha256)
    VALUES (?, ?, ?, ?, ?)`
  ).bind(id, schemaKey, version, schemaJson, schemaSha256).run();
  if (!Number(result.meta.changes ?? 0)) throw new DossierError("CONFLICT", "The extraction schema release could not be created.", 409);
  await globalAudit(context, {
    capability: DOSSIER_CAPABILITIES.governance,
    action: "governance.schema_release.created",
    targetKind: "extraction_schema_release",
    targetId: id,
    targetVersion: 1,
    metadata: { schema_sha256: schemaSha256, schema_key: schemaKey, version },
  });
  return {
    schemaRelease: {
      id,
      schemaKey,
      version,
      schemaSha256,
      status: "draft",
      revision: 1,
    },
  };
}

type EvaluationReleaseRow = {
  id: string;
  revision: number;
  status: string;
  content_sha256: string | null;
  risk_tier?: string;
};

async function createAiEvaluationRun(context: AdminCommandContext) {
  requireCapability(context.principal, DOSSIER_CAPABILITIES.governance);
  const evaluationKind = key(context.body.evaluationKind, "evaluationKind");
  const datasetVersion = key(context.body.datasetVersion, "datasetVersion");
  const decision = requireString(context.body, "decision", 20);
  if (!new Set(["pass", "fail", "needs_review"]).has(decision)) {
    throw new DossierError("BAD_REQUEST", "decision is invalid.");
  }
  const modelReleaseId = opaque(context.body.modelReleaseId, "modelReleaseId");
  const promptReleaseId = opaque(context.body.promptReleaseId, "promptReleaseId");
  const schemaReleaseId = opaque(context.body.schemaReleaseId, "schemaReleaseId");
  const promptRevision = requirePositiveInteger(context.body.promptRevision, "promptRevision");
  const schemaRevision = requirePositiveInteger(context.body.schemaRevision, "schemaRevision");
  const expectedModelSha256 = digest(context.body.modelSha256, "modelSha256");
  const expectedPromptSha256 = digest(context.body.promptSha256, "promptSha256");
  const expectedSchemaSha256 = digest(context.body.schemaSha256, "schemaSha256");
  const metricsJson = governanceJson(context.body.metrics, "metrics");
  const metricsSha256 = await sha256Hex(metricsJson);
  const [model, prompt, schema] = await Promise.all([
    context.db.prepare(`SELECT id, revision, status, release_sha256 AS content_sha256, risk_tier
      FROM ai_model_releases WHERE id = ?`).bind(modelReleaseId).first<EvaluationReleaseRow>(),
    context.db.prepare(`SELECT id, revision, status, template_sha256 AS content_sha256
      FROM ai_prompt_releases WHERE id = ?`).bind(promptReleaseId).first<EvaluationReleaseRow>(),
    context.db.prepare(`SELECT id, revision, status, schema_sha256 AS content_sha256
      FROM extraction_schema_releases WHERE id = ?`).bind(schemaReleaseId).first<EvaluationReleaseRow>(),
  ]);
  if (!model || !prompt || !schema) throw new DossierError("NOT_FOUND", "An evaluated AI release was not found.", 404);
  if (model.revision !== context.expectedRevision
    || prompt.revision !== promptRevision
    || schema.revision !== schemaRevision) {
    throw new DossierError("PRECONDITION_FAILED", "An evaluated AI release changed concurrently.", 412, {
      currentVersion: model.revision,
      retryable: true,
    });
  }
  if (model.content_sha256 !== expectedModelSha256
    || prompt.content_sha256 !== expectedPromptSha256
    || schema.content_sha256 !== expectedSchemaSha256) {
    throw new DossierError("INTEGRITY_CHECK_FAILED", "An evaluated AI release digest does not match.", 409);
  }
  if ([model.status, prompt.status, schema.status].some((status) => status === "retired")
    || model.status === "paused") {
    throw new DossierError("CONFLICT", "A retired or paused AI release cannot be evaluated.", 409);
  }
  if (decision === "pass" && model.risk_tier === "prohibited") {
    throw new DossierError("FORBIDDEN", "A prohibited model release cannot pass governance evaluation.", 403);
  }
  const id = opaqueId("evaluation");
  const statements: D1PreparedStatement[] = [
    context.db.prepare(`INSERT INTO ai_evaluation_runs
        (id, evaluation_kind, model_release_id, prompt_release_id, schema_release_id,
         dataset_version, metrics_json, metrics_sha256, decision)
      SELECT ?, ?, model.id, prompt.id, schema.id, ?, ?, ?, ?
      FROM ai_model_releases model, ai_prompt_releases prompt, extraction_schema_releases schema
      WHERE model.id = ? AND model.revision = ? AND model.release_sha256 = ?
        AND prompt.id = ? AND prompt.revision = ? AND prompt.template_sha256 = ?
        AND schema.id = ? AND schema.revision = ? AND schema.schema_sha256 = ?`
    ).bind(
      id, evaluationKind, datasetVersion, metricsJson, metricsSha256, decision,
      modelReleaseId, model.revision, expectedModelSha256,
      promptReleaseId, prompt.revision, expectedPromptSha256,
      schemaReleaseId, schema.revision, expectedSchemaSha256,
    ),
  ];
  if (decision === "pass") {
    statements.push(
      context.db.prepare(`UPDATE ai_model_releases SET
          status = CASE WHEN status = 'active' THEN status ELSE 'approved' END,
          revision = revision + 1 WHERE id = ? AND revision = ? AND release_sha256 = ?`
      ).bind(modelReleaseId, model.revision, expectedModelSha256),
      context.db.prepare(`UPDATE ai_prompt_releases SET
          status = CASE WHEN status = 'active' THEN status ELSE 'approved' END,
          revision = revision + 1 WHERE id = ? AND revision = ? AND template_sha256 = ?`
      ).bind(promptReleaseId, prompt.revision, expectedPromptSha256),
      context.db.prepare(`UPDATE extraction_schema_releases SET
          status = CASE WHEN status = 'active' THEN status ELSE 'approved' END,
          revision = revision + 1 WHERE id = ? AND revision = ? AND schema_sha256 = ?`
      ).bind(schemaReleaseId, schema.revision, expectedSchemaSha256),
    );
  }
  const results = await context.db.batch(statements);
  if (!Number(results[0]?.meta.changes ?? 0)
    || (decision === "pass" && results.slice(1).some((result) => !Number(result?.meta.changes ?? 0)))) {
    throw new DossierError("PRECONDITION_FAILED", "The evaluation releases changed concurrently.", 412, { retryable: true });
  }
  await globalAudit(context, {
    capability: DOSSIER_CAPABILITIES.governance,
    action: "governance.evaluation.recorded",
    targetKind: "ai_evaluation_run",
    targetId: id,
    targetVersion: 1,
    metadata: {
      decision,
      evaluation_kind: evaluationKind,
      metrics_sha256: metricsSha256,
      model_release_id: modelReleaseId,
      prompt_release_id: promptReleaseId,
      schema_release_id: schemaReleaseId,
    },
  });
  return {
    evaluationRun: {
      id,
      evaluationKind,
      modelReleaseId,
      promptReleaseId,
      schemaReleaseId,
      datasetVersion,
      metricsSha256,
      decision,
      revision: 1,
    },
    releases: {
      modelRevision: model.revision + (decision === "pass" ? 1 : 0),
      promptRevision: prompt.revision + (decision === "pass" ? 1 : 0),
      schemaRevision: schema.revision + (decision === "pass" ? 1 : 0),
    },
  };
}

async function organizationRequest(context: AdminCommandContext, organizationId: string) {
  const status = requireString(context.body, "status", 20);
  if (!new Set(["verified", "suspended", "revoked"]).has(status)) {
    throw new DossierError("BAD_REQUEST", "The organization status is invalid.");
  }
  const row = await context.db.prepare(`SELECT id, revision FROM dossier_professional_organizations WHERE id = ?`)
    .bind(organizationId).first<{ id: string; revision: number }>();
  if (!row) throw new DossierError("NOT_FOUND", "The organization was not found.", 404);
  if (row.revision !== context.expectedRevision) {
    throw new DossierError("PRECONDITION_FAILED", "The organization changed concurrently.", 412, {
      currentVersion: row.revision,
      retryable: true,
    });
  }
  return createFourEyeAction({
    context,
    actionKind: "organization.status",
    targetKind: "organization",
    targetId: organizationId,
    payload: { expectedTargetRevision: row.revision, targetStatus: status },
  });
}

async function createQueueAssignment(context: AdminCommandContext) {
  requireCapability(context.principal, DOSSIER_CAPABILITIES.staffAdmin);
  const dossierId = opaque(context.body.dossierId, "dossierId");
  const staffId = opaque(context.body.staffId, "staffId");
  const queueKey = key(context.body.queueKey, "queueKey");
  const validUntil = context.body.validUntil
    ? isoFuture(context.body.validUntil, "validUntil", 365 * 24 * 60 * 60 * 1_000)
    : null;
  const [dossier, staff, existing] = await Promise.all([
    context.db.prepare(`SELECT id, status, revision FROM dossiers WHERE id = ? AND status <> 'deleted'`)
      .bind(dossierId).first<{ id: string; status: string; revision: number }>(),
    context.db.prepare(`SELECT id, status FROM staff_identities WHERE id = ?`)
      .bind(staffId).first<{ id: string; status: string }>(),
    context.db.prepare(`SELECT id, status FROM dossier_queue_assignments
      WHERE dossier_id = ? AND staff_id = ? AND queue_key = ?`
    ).bind(dossierId, staffId, queueKey).first<{ id: string; status: string }>(),
  ]);
  if (!dossier) throw new DossierError("NOT_FOUND", "The dossier was not found.", 404);
  if (dossier.status !== "active") {
    throw new DossierError("DOSSIER_LOCKED", "The dossier is not available for assignment.", 423);
  }
  if (dossier.revision !== context.expectedRevision) {
    throw new DossierError("PRECONDITION_FAILED", "The dossier changed concurrently.", 412, {
      currentVersion: dossier.revision,
      retryable: true,
    });
  }
  if (!staff || staff.status !== "active") {
    throw new DossierError("NOT_FOUND", "The active staff identity was not found.", 404);
  }
  const assignmentId = existing?.id ?? opaqueId("assignment");
  const mutationId = `assignment.create:${context.principal.id}:${context.idempotencyKey}`;
  const results = await context.db.batch([
    context.db.prepare(`UPDATE dossiers SET revision = revision + 1,
        last_mutation_id = ?, updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND revision = ? AND status = 'active'`
    ).bind(mutationId, dossierId, dossier.revision),
    context.db.prepare(`INSERT INTO dossier_queue_assignments
        (id, dossier_id, staff_id, queue_key, status, valid_until, assigned_by_staff_id)
      SELECT ?, id, ?, ?, 'active', ?, ? FROM dossiers
      WHERE id = ? AND last_mutation_id = ?
      ON CONFLICT(dossier_id, staff_id, queue_key) DO UPDATE SET
        status = 'active', valid_until = excluded.valid_until,
        assigned_by_staff_id = excluded.assigned_by_staff_id,
        updated_at = CURRENT_TIMESTAMP`
    ).bind(
      assignmentId,
      staffId,
      queueKey,
      validUntil,
      context.principal.id,
      dossierId,
      mutationId,
    ),
  ]);
  if (!Number(results[0]?.meta.changes ?? 0) || !Number(results[1]?.meta.changes ?? 0)) {
    throw new DossierError("PRECONDITION_FAILED", "The assignment changed concurrently.", 412, {
      retryable: true,
    });
  }
  await appendAudit({
    db: context.db,
    principal: context.principal,
    dossierId,
    capability: DOSSIER_CAPABILITIES.staffAdmin,
    purposeKey: "queue_administration",
    action: existing ? "assignment.reactivated" : "assignment.created",
    targetKind: "assignment",
    targetId: assignmentId,
    outcome: "succeeded",
    requestId: context.requestId,
    idempotencyKey: context.idempotencyKey,
    metadata: { queue_key: queueKey, assigned_staff_id: staffId },
  });
  return {
    assignment: {
      id: assignmentId,
      dossierId,
      staffId,
      queueKey,
      status: "active",
      validUntil,
      revision: dossier.revision + 1,
    },
    dossierRevision: dossier.revision + 1,
  };
}

async function transitionQueueAssignment(
  context: AdminCommandContext,
  assignmentId: string,
) {
  requireCapability(context.principal, DOSSIER_CAPABILITIES.staffAdmin);
  const row = await context.db.prepare(`SELECT assignment.id, assignment.dossier_id,
      assignment.staff_id, assignment.queue_key, assignment.status,
      assignment.valid_until, dossier.revision AS dossier_revision, dossier.status AS dossier_status
    FROM dossier_queue_assignments assignment
    JOIN dossiers dossier ON dossier.id = assignment.dossier_id
    WHERE assignment.id = ?`
  ).bind(assignmentId).first<{
    id: string;
    dossier_id: string;
    staff_id: string;
    queue_key: string;
    status: string;
    valid_until: string | null;
    dossier_revision: number;
    dossier_status: string;
  }>();
  if (!row) throw new DossierError("NOT_FOUND", "The assignment was not found.", 404);
  if (row.dossier_status !== "active") {
    throw new DossierError("DOSSIER_LOCKED", "The dossier is not available for assignment changes.", 423);
  }
  if (row.dossier_revision !== context.expectedRevision) {
    throw new DossierError("PRECONDITION_FAILED", "The dossier changed concurrently.", 412, {
      currentVersion: row.dossier_revision,
      retryable: true,
    });
  }
  const requestedAction = requireString(context.body, "action", 20);
  const nextStatus = requestedAction === "pause" ? "paused"
    : requestedAction === "resume" ? "active"
      : requestedAction === "complete" ? "completed"
        : requestedAction === "revoke" ? "revoked"
          : null;
  const allowed = (requestedAction === "pause" && row.status === "active")
    || (requestedAction === "resume" && row.status === "paused")
    || ((requestedAction === "complete" || requestedAction === "revoke")
      && (row.status === "active" || row.status === "paused"));
  if (!nextStatus || !allowed) {
    throw new DossierError("CONFLICT", "The assignment transition is invalid.", 409);
  }
  const mutationId = `assignment.${requestedAction}:${context.principal.id}:${context.idempotencyKey}`;
  const results = await context.db.batch([
    context.db.prepare(`UPDATE dossiers SET revision = revision + 1,
        last_mutation_id = ?, updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND revision = ? AND status = 'active'`
    ).bind(mutationId, row.dossier_id, row.dossier_revision),
    context.db.prepare(`UPDATE dossier_queue_assignments SET status = ?,
        updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND status = ?
        AND EXISTS (SELECT 1 FROM dossiers WHERE id = ? AND last_mutation_id = ?)`
    ).bind(nextStatus, assignmentId, row.status, row.dossier_id, mutationId),
  ]);
  if (!Number(results[0]?.meta.changes ?? 0) || !Number(results[1]?.meta.changes ?? 0)) {
    throw new DossierError("PRECONDITION_FAILED", "The assignment changed concurrently.", 412, {
      retryable: true,
    });
  }
  await appendAudit({
    db: context.db,
    principal: context.principal,
    dossierId: row.dossier_id,
    capability: DOSSIER_CAPABILITIES.staffAdmin,
    purposeKey: "queue_administration",
    action: `assignment.${requestedAction}`,
    targetKind: "assignment",
    targetId: assignmentId,
    outcome: "succeeded",
    requestId: context.requestId,
    idempotencyKey: context.idempotencyKey,
    metadata: { queue_key: row.queue_key, assigned_staff_id: row.staff_id },
  });
  return {
    assignment: {
      id: assignmentId,
      dossierId: row.dossier_id,
      staffId: row.staff_id,
      queueKey: row.queue_key,
      status: nextStatus,
      validUntil: row.valid_until,
      revision: row.dossier_revision + 1,
    },
    dossierRevision: row.dossier_revision + 1,
  };
}

async function fourEyeRow(db: D1Database, actionId: string) {
  const row = await db.prepare(`SELECT action.id, action.action_kind, action.target_kind,
      action.target_id, action.requested_by_staff_id, action.request_hash,
      action.status, action.expires_at, action.revision,
      payload.payload_json, payload.payload_sha256
    FROM four_eye_actions action JOIN four_eye_action_payloads payload ON payload.action_id = action.id
    WHERE action.id = ?`
  ).bind(actionId).first<FourEyeRow>();
  if (!row) throw new DossierError("NOT_FOUND", "The privileged action was not found.", 404);
  return row;
}

async function approveFourEye(context: AdminCommandContext, actionId: string, action: FourEyeRow) {
  const capability = capabilityForAction(action.action_kind);
  requireCapability(context.principal, capability);
  if (action.status !== "pending" || parseSqlTimestamp(action.expires_at) <= Date.now()) {
    throw new DossierError("CONFLICT", "The privileged action is not pending.", 409);
  }
  if (action.requested_by_staff_id === context.principal.id) {
    throw new DossierError("FORBIDDEN", "The requester cannot approve the same action.", 403);
  }
  if (action.revision !== context.expectedRevision) {
    throw new DossierError("PRECONDITION_FAILED", "The privileged action changed concurrently.", 412, {
      currentVersion: action.revision,
      retryable: true,
    });
  }
  const decision = context.body.action === "approve" ? "approved" : "rejected";
  const reasonKey = key(context.body.reasonKey, "reasonKey");
  const approvalId = opaqueId("approval");
  const results = await context.db.batch([
    context.db.prepare(`INSERT INTO four_eye_approvals
        (id, action_id, approved_by_staff_id, decision, reason_key)
      VALUES (?, ?, ?, ?, ?)`
    ).bind(approvalId, actionId, context.principal.id, decision, reasonKey),
    context.db.prepare(`UPDATE four_eye_actions SET
        status = CASE
          WHEN ? = 'rejected' THEN 'rejected'
          WHEN action_kind = 'dossier.delete' AND (
            SELECT COUNT(DISTINCT approved_by_staff_id) FROM four_eye_approvals
            WHERE action_id = four_eye_actions.id AND decision = 'approved'
          ) >= 2 THEN 'approved'
          WHEN action_kind <> 'dossier.delete' THEN 'approved'
          ELSE 'pending'
        END,
        revision = revision + 1
      WHERE id = ? AND status = 'pending' AND revision = ? AND expires_at > CURRENT_TIMESTAMP`
    ).bind(decision, actionId, action.revision),
  ]);
  if (!Number(results[1]?.meta.changes ?? 0)) {
    throw new DossierError("PRECONDITION_FAILED", "The privileged action changed concurrently.", 412, {
      retryable: true,
    });
  }
  const current = await context.db.prepare(`SELECT status, revision,
      (SELECT COUNT(*) FROM four_eye_approvals approval
       WHERE approval.action_id = four_eye_actions.id AND decision = 'approved') AS approval_count
    FROM four_eye_actions WHERE id = ?`
  ).bind(actionId).first<{ status: string; revision: number; approval_count: number }>();
  await globalAudit(context, {
    capability,
    action: `four_eye.${decision}`,
    targetKind: action.target_kind,
    targetId: action.target_id,
    targetVersion: current?.revision,
    approvalId,
    metadata: { action_kind: action.action_kind, decision, reason_key: reasonKey },
  });
  return {
    action: {
      id: actionId,
      status: current?.status,
      revision: current?.revision,
      approvalCount: Number(current?.approval_count ?? 0),
      requiredApprovals: action.action_kind === "dossier.delete" ? 2 : 1,
    },
    approval: { id: approvalId, decision, reasonKey },
  };
}

function parsePayload(action: FourEyeRow) {
  let payload: unknown;
  try {
    payload = JSON.parse(action.payload_json);
  } catch {
    throw new DossierError("INTEGRITY_CHECK_FAILED", "The privileged payload is invalid.", 503);
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new DossierError("INTEGRITY_CHECK_FAILED", "The privileged payload is invalid.", 503);
  }
  return payload as Record<string, unknown>;
}

async function executeFourEye(context: AdminCommandContext, actionId: string, action: FourEyeRow) {
  const capability = capabilityForAction(action.action_kind);
  requireCapability(context.principal, capability);
  if (action.status !== "approved" || action.revision !== context.expectedRevision) {
    throw new DossierError("PRECONDITION_FAILED", "The approved action changed concurrently.", 412, {
      currentVersion: action.revision,
      retryable: action.status === "approved",
    });
  }
  const payload = parsePayload(action);
  const expectedTargetRevision = Number(payload.expectedTargetRevision);
  if (!Number.isSafeInteger(expectedTargetRevision) || expectedTargetRevision < 1) {
    throw new DossierError("INTEGRITY_CHECK_FAILED", "The target revision is invalid.", 503);
  }
  const statements: D1PreparedStatement[] = [];
  let dossierId: string | undefined;
  if (action.action_kind === "staff.capability.grant") {
    const capabilityName = requireString(payload, "capability", 120);
    const assignmentId = opaqueId("capability");
    statements.push(
      context.db.prepare(`INSERT INTO staff_capability_assignments
          (id, staff_id, capability, status, granted_by_staff_id, valid_until)
        SELECT ?, id, ?, 'active', ?, ? FROM staff_identities
        WHERE id = ? AND revision = ? AND status = 'active'
        ON CONFLICT(staff_id, capability) DO UPDATE SET
          status = 'active', granted_by_staff_id = excluded.granted_by_staff_id,
          valid_from = CURRENT_TIMESTAMP, valid_until = excluded.valid_until,
          revoked_at = NULL, revision = staff_capability_assignments.revision + 1`
      ).bind(
        assignmentId, capabilityName, context.principal.id,
        payload.validUntil ?? null, action.target_id, expectedTargetRevision,
      ),
      context.db.prepare(`UPDATE staff_identities SET revision = revision + 1,
          updated_at = CURRENT_TIMESTAMP WHERE id = ? AND revision = ?`
      ).bind(action.target_id, expectedTargetRevision),
    );
  } else if (action.action_kind === "staff.capability.revoke") {
    const capabilityName = requireString(payload, "capability", 120);
    statements.push(
      context.db.prepare(`UPDATE staff_capability_assignments
        SET status = 'revoked', revoked_at = CURRENT_TIMESTAMP, revision = revision + 1
        WHERE staff_id = ? AND capability = ? AND status <> 'revoked'
          AND EXISTS (SELECT 1 FROM staff_identities
            WHERE id = ? AND revision = ?)`
      ).bind(action.target_id, capabilityName, action.target_id, expectedTargetRevision),
      context.db.prepare(`UPDATE staff_identities SET revision = revision + 1,
          updated_at = CURRENT_TIMESTAMP WHERE id = ? AND revision = ?`
      ).bind(action.target_id, expectedTargetRevision),
    );
  } else if (action.action_kind.startsWith("governance.")) {
    const target = GOVERNANCE_TARGETS[action.target_kind];
    if (!target) throw new DossierError("INTEGRITY_CHECK_FAILED", "The governance target is invalid.", 503);
    const contentSha256 = digest(payload.contentSha256, "contentSha256");
    const targetStatus = requireString(payload, "targetStatus", 20);
    if (targetStatus !== target.activeStatus && targetStatus !== target.inactiveStatus) {
      throw new DossierError("INTEGRITY_CHECK_FAILED", "The governance status is invalid.", 503);
    }
    const approvalUpdate = target.approvalActionColumn
      ? `, ${target.approvalActionColumn} = CASE WHEN ? = ? THEN ? ELSE ${target.approvalActionColumn} END`
      : "";
    const statement = context.db.prepare(`UPDATE ${target.table}
      SET status = ?, revision = revision + 1${approvalUpdate}
      WHERE id = ? AND revision = ? AND ${target.hashColumn} = ?`);
    statements.push(target.approvalActionColumn
      ? statement.bind(
          targetStatus,
          targetStatus,
          target.activeStatus,
          actionId,
          action.target_id,
          expectedTargetRevision,
          contentSha256,
        )
      : statement.bind(targetStatus, action.target_id, expectedTargetRevision, contentSha256));
  } else if (action.action_kind === "organization.status") {
    const targetStatus = requireString(payload, "targetStatus", 20);
    if (!new Set(["verified", "suspended", "revoked"]).has(targetStatus)) {
      throw new DossierError("INTEGRITY_CHECK_FAILED", "The organization status is invalid.", 503);
    }
    statements.push(context.db.prepare(`UPDATE dossier_professional_organizations
      SET status = ?, verified_by_staff_id = CASE WHEN ? = 'verified' THEN ? ELSE verified_by_staff_id END,
          verified_at = CASE WHEN ? = 'verified' THEN CURRENT_TIMESTAMP ELSE verified_at END,
          revision = revision + 1, updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND revision = ?`
    ).bind(
      targetStatus, targetStatus, context.principal.id, targetStatus,
      action.target_id, expectedTargetRevision,
    ));
  } else if (action.action_kind === "dossier.delete") {
    const request = await context.db.prepare(`SELECT id, dossier_id, revision, status
      FROM dossier_deletion_requests WHERE id = ?`
    ).bind(action.target_id).first<{
      id: string; dossier_id: string; revision: number; status: string;
    }>();
    if (!request || request.revision !== expectedTargetRevision
      || request.status !== "identity_verified") {
      throw new DossierError("PRECONDITION_FAILED", "The deletion request changed concurrently.", 412);
    }
    const hold = await context.db.prepare(`SELECT id FROM dossier_legal_holds
      WHERE dossier_id = ? AND status = 'active' LIMIT 1`
    ).bind(request.dossier_id).first<{ id: string }>();
    if (hold) throw new DossierError("CONFLICT", "An active legal hold blocks deletion.", 409);
    dossierId = request.dossier_id;
    statements.push(
      context.db.prepare(`INSERT OR IGNORE INTO dossier_deletion_items
          (id, deletion_request_id, resource_kind, resource_id, storage_key, next_attempt_at)
        SELECT 'delete-source-' || id, ?, 'r2_source', id, storage_key, CURRENT_TIMESTAMP
        FROM source_assets WHERE dossier_id = ? AND storage_key IS NOT NULL`
      ).bind(request.id, request.dossier_id),
      context.db.prepare(`INSERT OR IGNORE INTO dossier_deletion_items
          (id, deletion_request_id, resource_kind, resource_id, storage_key, next_attempt_at)
        SELECT 'delete-page-' || version.id, ?, 'r2_derivative', version.id,
          version.render_storage_key, CURRENT_TIMESTAMP
        FROM dossier_page_versions version JOIN dossier_pages page ON page.id = version.page_id
        WHERE page.dossier_id = ?`
      ).bind(request.id, request.dossier_id),
      context.db.prepare(`INSERT OR IGNORE INTO dossier_deletion_items
          (id, deletion_request_id, resource_kind, resource_id, storage_key, next_attempt_at)
        SELECT 'delete-pdf-' || version.id, ?, 'r2_derivative', version.id,
          version.normalized_pdf_key, CURRENT_TIMESTAMP
        FROM dossier_document_versions version JOIN dossier_documents document ON document.id = version.document_id
        WHERE document.dossier_id = ? AND version.normalized_pdf_key IS NOT NULL`
      ).bind(request.id, request.dossier_id),
      context.db.prepare(`INSERT OR IGNORE INTO dossier_deletion_items
          (id, deletion_request_id, resource_kind, resource_id, storage_key, next_attempt_at)
        SELECT 'delete-export-' || file.id, ?, 'r2_export', file.id,
          file.storage_key, CURRENT_TIMESTAMP
        FROM dossier_export_files file JOIN dossier_exports export ON export.id = file.export_id
        WHERE export.dossier_id = ?`
      ).bind(request.id, request.dossier_id),
      context.db.prepare(`INSERT OR IGNORE INTO dossier_deletion_items
          (id, deletion_request_id, resource_kind, resource_id, storage_key,
           multipart_upload_id, next_attempt_at)
        SELECT 'delete-intake-file-' || file.id, ?, 'r2_source',
          'intake_file:' || file.id, file.object_key, file.r2_upload_id, CURRENT_TIMESTAMP
        FROM intake_document_files file
        JOIN dossier_deletion_requests deletion ON deletion.id = ?
        WHERE file.account_id = deletion.requested_by_account_id
          AND NOT EXISTS (SELECT 1 FROM dossier_deletion_items item
            WHERE item.deletion_request_id = deletion.id
              AND item.resource_kind = 'r2_source' AND item.storage_key = file.object_key)`
      ).bind(request.id, request.id),
      context.db.prepare(`INSERT OR IGNORE INTO dossier_deletion_items
          (id, deletion_request_id, resource_kind, resource_id, storage_key,
           multipart_upload_id, next_attempt_at)
        SELECT 'delete-intake-photo-' || capture.id, ?, 'r2_source',
          'intake_photo:' || capture.id, capture.object_key, capture.r2_upload_id, CURRENT_TIMESTAMP
        FROM intake_tztc_captures capture
        JOIN dossier_deletion_requests deletion ON deletion.id = ?
        WHERE capture.account_id = deletion.requested_by_account_id
          AND NOT EXISTS (SELECT 1 FROM dossier_deletion_items item
            WHERE item.deletion_request_id = deletion.id
              AND item.resource_kind = 'r2_source' AND item.storage_key = capture.object_key)`
      ).bind(request.id, request.id),
      context.db.prepare(`INSERT OR IGNORE INTO dossier_deletion_items
          (id, deletion_request_id, resource_kind, resource_id, storage_key, next_attempt_at)
        SELECT 'delete-intake-processing-' || job.id, ?, 'r2_source',
          'intake_processing:' || job.id, job.source_object_key, CURRENT_TIMESTAMP
        FROM processing_jobs job
        JOIN dossier_deletion_requests deletion ON deletion.id = ?
        WHERE job.account_id = deletion.requested_by_account_id
          AND NOT EXISTS (SELECT 1 FROM dossier_deletion_items item
            WHERE item.deletion_request_id = deletion.id
              AND item.resource_kind = 'r2_source' AND item.storage_key = job.source_object_key)`
      ).bind(request.id, request.id),
      context.db.prepare(`INSERT OR IGNORE INTO dossier_deletion_items
          (id, deletion_request_id, resource_kind, resource_id, next_attempt_at)
        VALUES (?, ?, 'd1_dossier', ?, CURRENT_TIMESTAMP)`
      ).bind(`delete-d1-${request.id}`, request.id, request.dossier_id),
      context.db.prepare(`UPDATE dossier_deletion_requests
        SET status = 'executing', execution_started_by_staff_id = ?,
            execution_status = 'queued', approved_at = CURRENT_TIMESTAMP,
            failure_code = '', lease_owner = NULL, lease_expires_at = NULL,
            next_attempt_at = CURRENT_TIMESTAMP,
            revision = revision + 1, updated_at = CURRENT_TIMESTAMP
        WHERE id = ? AND revision = ? AND status = 'identity_verified'
          AND approval_action_id = ?
          AND NOT EXISTS (SELECT 1 FROM dossier_legal_holds
            WHERE dossier_id = ? AND status = 'active')`
      ).bind(
        context.principal.id, request.id, expectedTargetRevision, actionId, request.dossier_id,
      ),
      context.db.prepare(`UPDATE dossiers SET status = 'deletion_pending',
          revision = revision + 1, last_mutation_id = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ? AND status = 'active'`
      ).bind(`deletion:${request.id}`, request.dossier_id),
    );
  } else {
    throw new DossierError("INTEGRITY_CHECK_FAILED", "The privileged action is not executable.", 503);
  }
  statements.push(context.db.prepare(`UPDATE four_eye_actions
    SET status = 'executed', revision = revision + 1, executed_at = CURRENT_TIMESTAMP
    WHERE id = ? AND status = 'approved' AND revision = ?`
  ).bind(actionId, action.revision));
  const results = await context.db.batch(statements);
  const targetResult = results.at(-2);
  const actionResult = results.at(-1);
  if (!Number(targetResult?.meta.changes ?? 0) || !Number(actionResult?.meta.changes ?? 0)) {
    throw new DossierError("PRECONDITION_FAILED", "The privileged target changed concurrently.", 412, {
      retryable: true,
    });
  }
  await appendAudit({
    db: context.db,
    principal: context.principal,
    dossierId,
    capability,
    purposeKey: "internal_administration",
    action: "four_eye.executed",
    targetKind: action.target_kind,
    targetId: action.target_id,
    targetVersion: action.revision + 1,
    outcome: "succeeded",
    requestId: context.requestId,
    idempotencyKey: context.idempotencyKey,
    approvalId: actionId,
    metadata: { action_kind: action.action_kind, payload_sha256: action.payload_sha256 },
  });
  return {
    action: { id: actionId, status: "executed", revision: action.revision + 1 },
    ...(dossierId ? { deletionJobs: [action.target_id], dossierId } : {}),
  };
}

async function jitRequest(context: AdminCommandContext) {
  if (!context.principal.capabilities.has(DOSSIER_CAPABILITIES.read)
    && !context.principal.capabilities.has(DOSSIER_CAPABILITIES.ops)) {
    throw new DossierError("FORBIDDEN", "Dossier read or operations capability is required.", 403);
  }
  const dossierId = opaque(context.body.dossierId, "dossierId");
  const dossier = await context.db.prepare(`SELECT id, revision, status FROM dossiers WHERE id = ?`)
    .bind(dossierId).first<Pick<DossierRow, "id" | "revision" | "status">>();
  if (!dossier || dossier.status === "deleted") throw new DossierError("NOT_FOUND", "The dossier was not found.", 404);
  if (dossier.revision !== context.expectedRevision) {
    throw new DossierError("PRECONDITION_FAILED", "The dossier changed concurrently.", 412, {
      currentVersion: dossier.revision,
      retryable: true,
    });
  }
  const purposeKey = key(context.body.purposeKey, "purposeKey");
  const resourceKind = key(context.body.resourceKind, "resourceKind");
  const resourceId = context.body.resourceId === "*" ? "*" : opaque(context.body.resourceId, "resourceId");
  const validUntil = isoFuture(context.body.validUntil, "validUntil", 60 * 60 * 1_000);
  const id = opaqueId("jit");
  const mutation = `jit.request:${context.principal.id}:${context.idempotencyKey}`;
  const results = await context.db.batch([
    context.db.prepare(`UPDATE dossiers SET revision = revision + 1,
        last_mutation_id = ?, updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND revision = ? AND status = 'active'`
    ).bind(mutation, dossierId, context.expectedRevision),
    context.db.prepare(`INSERT INTO dossier_jit_access
        (id, dossier_id, staff_id, purpose_key, requested_resource_kind,
         requested_resource_id, valid_until)
      SELECT ?, id, ?, ?, ?, ?, ? FROM dossiers WHERE id = ? AND last_mutation_id = ?`
    ).bind(
      id, context.principal.id, purposeKey, resourceKind, resourceId, validUntil,
      dossierId, mutation,
    ),
  ]);
  if (!Number(results[0]?.meta.changes ?? 0)) throw new DossierError("PRECONDITION_FAILED", "The dossier changed concurrently.", 412);
  await appendAudit({
    db: context.db,
    principal: context.principal,
    dossierId,
    capability: context.principal.capabilities.has(DOSSIER_CAPABILITIES.ops)
      ? DOSSIER_CAPABILITIES.ops : DOSSIER_CAPABILITIES.read,
    purposeKey,
    action: "jit.requested",
    targetKind: resourceKind,
    targetId: resourceId,
    targetVersion: 1,
    outcome: "succeeded",
    requestId: context.requestId,
    idempotencyKey: context.idempotencyKey,
    metadata: { duration_minutes: Math.ceil((Date.parse(validUntil) - Date.now()) / 60_000) },
  });
  return { jitAccess: { id, dossierId, purposeKey, resourceKind, resourceId, status: "pending", validUntil, revision: 1 }, dossierRevision: dossier.revision + 1 };
}

async function decideJit(context: AdminCommandContext, jitId: string) {
  requireCapability(context.principal, DOSSIER_CAPABILITIES.staffAdmin);
  const row = await context.db.prepare(`SELECT id, dossier_id, staff_id, status, revision, valid_until
    FROM dossier_jit_access WHERE id = ?`
  ).bind(jitId).first<{
    id: string; dossier_id: string; staff_id: string; status: string; revision: number; valid_until: string | null;
  }>();
  if (!row) throw new DossierError("NOT_FOUND", "The JIT request was not found.", 404);
  if (row.staff_id === context.principal.id) throw new DossierError("FORBIDDEN", "JIT access cannot be self-approved.", 403);
  if (row.revision !== context.expectedRevision) {
    throw new DossierError("PRECONDITION_FAILED", "The JIT request changed concurrently.", 412, { currentVersion: row.revision });
  }
  const requestedAction = requireString(context.body, "action", 20);
  const status = requestedAction === "approve" ? "approved"
    : requestedAction === "deny" ? "denied"
      : requestedAction === "revoke" ? "revoked" : null;
  if (!status || (requestedAction !== "revoke" && row.status !== "pending")) {
    throw new DossierError("CONFLICT", "The JIT transition is invalid.", 409);
  }
  const result = await context.db.prepare(`UPDATE dossier_jit_access SET status = ?,
      approved_by_staff_id = CASE WHEN ? = 'approved' THEN ? ELSE approved_by_staff_id END,
      approved_at = CASE WHEN ? = 'approved' THEN CURRENT_TIMESTAMP ELSE approved_at END,
      revoked_at = CASE WHEN ? = 'revoked' THEN CURRENT_TIMESTAMP ELSE revoked_at END,
      revision = revision + 1
    WHERE id = ? AND revision = ?`
  ).bind(
    status, status, context.principal.id, status, status,
    jitId, context.expectedRevision,
  ).run();
  if (!Number(result.meta.changes ?? 0)) throw new DossierError("PRECONDITION_FAILED", "The JIT request changed concurrently.", 412);
  await appendAudit({
    db: context.db,
    principal: context.principal,
    dossierId: row.dossier_id,
    capability: DOSSIER_CAPABILITIES.staffAdmin,
    purposeKey: "jit_administration",
    action: `jit.${status}`,
    targetKind: "jit_access",
    targetId: jitId,
    targetVersion: row.revision + 1,
    outcome: "succeeded",
    requestId: context.requestId,
    idempotencyKey: context.idempotencyKey,
  });
  return { jitAccess: { id: jitId, status, revision: row.revision + 1, validUntil: row.valid_until } };
}

async function deletionTransition(context: AdminCommandContext, requestId: string) {
  requireCapability(context.principal, DOSSIER_CAPABILITIES.privacy);
  const row = await context.db.prepare(`SELECT id, dossier_id, status, revision,
      execution_status, approval_action_id
    FROM dossier_deletion_requests WHERE id = ?`
  ).bind(requestId).first<{
    id: string;
    dossier_id: string;
    status: string;
    revision: number;
    execution_status: string;
    approval_action_id: string | null;
  }>();
  if (!row) throw new DossierError("NOT_FOUND", "The deletion request was not found.", 404);
  if (row.revision !== context.expectedRevision) {
    throw new DossierError("PRECONDITION_FAILED", "The deletion request changed concurrently.", 412, {
      currentVersion: row.revision,
      retryable: true,
    });
  }
  const requestedAction = requireString(context.body, "action", 40);
  if (requestedAction === "verify-identity") {
    if (row.status !== "requested") throw new DossierError("CONFLICT", "Identity verification is not available.", 409);
    const method = key(context.body.verificationMethod, "verificationMethod");
    const result = await context.db.prepare(`UPDATE dossier_deletion_requests
      SET status = 'identity_verified', verification_method = ?,
          identity_verified_by_staff_id = ?, verified_at = CURRENT_TIMESTAMP,
          revision = revision + 1, updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND status = 'requested' AND revision = ?`
    ).bind(method, context.principal.id, requestId, row.revision).run();
    if (!Number(result.meta.changes ?? 0)) throw new DossierError("PRECONDITION_FAILED", "The deletion request changed concurrently.", 412);
    await appendAudit({
      db: context.db,
      principal: context.principal,
      dossierId: row.dossier_id,
      capability: DOSSIER_CAPABILITIES.privacy,
      purposeKey: "privacy_request",
      action: "deletion.identity_verified",
      targetKind: "deletion_request",
      targetId: requestId,
      targetVersion: row.revision + 1,
      outcome: "succeeded",
      requestId: context.requestId,
      idempotencyKey: context.idempotencyKey,
      metadata: { verification_method: method },
    });
    return { deletionRequest: { id: requestId, status: "identity_verified", revision: row.revision + 1 } };
  }
  if (requestedAction === "request-approval") {
    if (row.status !== "identity_verified") throw new DossierError("CONFLICT", "Identity must be verified first.", 409);
    const hold = await context.db.prepare(`SELECT id FROM dossier_legal_holds
      WHERE dossier_id = ? AND status = 'active' LIMIT 1`
    ).bind(row.dossier_id).first<{ id: string }>();
    if (hold) {
      await context.db.prepare(`UPDATE dossier_deletion_requests
        SET status = 'blocked_legal_hold', failure_code = 'LEGAL_HOLD_ACTIVE',
            revision = revision + 1, updated_at = CURRENT_TIMESTAMP
        WHERE id = ? AND revision = ?`
      ).bind(requestId, row.revision).run();
      throw new DossierError("CONFLICT", "An active legal hold blocks deletion.", 409);
    }
    const created = await createFourEyeAction({
      context,
      actionKind: "dossier.delete",
      targetKind: "deletion_request",
      targetId: requestId,
      payload: { dossierId: row.dossier_id, expectedTargetRevision: row.revision + 1 },
    });
    const action = created.action as { id: string };
    const result = await context.db.prepare(`UPDATE dossier_deletion_requests
      SET approval_action_id = ?, revision = revision + 1, updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND status = 'identity_verified' AND revision = ?`
    ).bind(action.id, requestId, row.revision).run();
    if (!Number(result.meta.changes ?? 0)) throw new DossierError("PRECONDITION_FAILED", "The deletion request changed concurrently.", 412);
    return { ...created, deletionRequest: { id: requestId, status: "identity_verified", revision: row.revision + 1 } };
  }
  if (requestedAction === "retry-execution") {
    if (!row.approval_action_id
      || !new Set(["failed", "blocked_legal_hold"]).has(row.status)
      || row.execution_status !== "manual_required") {
      throw new DossierError("CONFLICT", "The deletion execution is not awaiting manual retry.", 409);
    }
    const authorization = await context.db.prepare(`SELECT action.id
      FROM four_eye_actions action
      WHERE action.id = ? AND action.action_kind = 'dossier.delete'
        AND action.target_id = ? AND action.status = 'executed'
        AND (SELECT COUNT(DISTINCT approved_by_staff_id) FROM four_eye_approvals approval
          WHERE approval.action_id = action.id AND approval.decision = 'approved') >= 2
        AND NOT EXISTS (SELECT 1 FROM dossier_legal_holds hold
          WHERE hold.dossier_id = ? AND hold.status = 'active')`
    ).bind(row.approval_action_id, requestId, row.dossier_id).first<{ id: string }>();
    if (!authorization) {
      throw new DossierError("CONFLICT", "A legal hold or invalid approval blocks deletion retry.", 409);
    }
    const results = await context.db.batch([
      context.db.prepare(`UPDATE dossier_deletion_items
        SET status = 'pending', attempt_count = 0, failure_code = '',
            lease_owner = NULL, lease_expires_at = NULL, next_attempt_at = CURRENT_TIMESTAMP,
            processed_at = NULL
        WHERE deletion_request_id = ? AND status IN ('failed','retained_hold')`
      ).bind(requestId),
      context.db.prepare(`UPDATE dossier_deletion_requests
        SET status = 'executing', execution_status = 'queued', attempt_count = 0,
            failure_code = '', lease_owner = NULL, lease_expires_at = NULL,
            next_attempt_at = CURRENT_TIMESTAMP, revision = revision + 1,
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ? AND revision = ? AND status IN ('failed','blocked_legal_hold')
          AND execution_status = 'manual_required'`
      ).bind(requestId, row.revision),
      context.db.prepare(`UPDATE dossiers SET status = 'deletion_pending',
          revision = revision + 1, last_mutation_id = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ? AND status IN ('active','deletion_pending')`
      ).bind(`deletion-retry:${requestId}:${row.revision}`, row.dossier_id),
    ]);
    if (!Number(results[1]?.meta.changes ?? 0)) {
      throw new DossierError("PRECONDITION_FAILED", "The deletion request changed concurrently.", 412);
    }
    await appendAudit({
      db: context.db,
      principal: context.principal,
      dossierId: row.dossier_id,
      capability: DOSSIER_CAPABILITIES.privacy,
      purposeKey: "privacy_request",
      action: "deletion.execution_retried",
      targetKind: "deletion_request",
      targetId: requestId,
      targetVersion: row.revision + 1,
      outcome: "succeeded",
      requestId: context.requestId,
      idempotencyKey: context.idempotencyKey,
      approvalId: row.approval_action_id,
    });
    return {
      deletionRequest: {
        id: requestId,
        status: "executing",
        executionStatus: "queued",
        revision: row.revision + 1,
      },
      deletionJobs: [requestId],
    };
  }
  throw new DossierError("UNSUPPORTED_OPERATION", "The deletion transition is not supported.", 404);
}

export async function executeAdminMutation(context: AdminCommandContext): Promise<AdminCommandResult | null> {
  const path = context.path.join("/");
  const action = typeof context.body.action === "string" ? context.body.action : "";
  if (path === "staff/capabilities" && action === "request-change") {
    return { status: 201, data: await staffCapabilityRequest(context) };
  }
  if (path === "assignments" && action === "assign") {
    return { status: 201, data: await createQueueAssignment(context) };
  }
  if (context.path.length === 2 && context.path[0] === "assignments") {
    return {
      status: 200,
      data: await transitionQueueAssignment(context, opaque(context.path[1], "assignmentId")),
    };
  }
  if (path === "governance/releases" && action === "request-state-change") {
    return { status: 201, data: await governanceRequest(context) };
  }
  if (path === "governance/models" && action === "create") {
    return { status: 201, data: await createAiModelRelease(context) };
  }
  if (path === "governance/prompts" && action === "create") {
    return { status: 201, data: await createAiPromptRelease(context) };
  }
  if (path === "governance/schemas" && action === "create") {
    return { status: 201, data: await createExtractionSchemaRelease(context) };
  }
  if (path === "governance/evaluations" && action === "record") {
    return { status: 201, data: await createAiEvaluationRun(context) };
  }
  if (context.path.length === 2 && context.path[0] === "organizations"
    && action === "request-state-change") {
    return { status: 201, data: await organizationRequest(context, opaque(context.path[1], "organizationId")) };
  }
  if (context.path.length === 3 && context.path[0] === "four-eye"
    && context.path[1] === "actions") {
    const actionId = opaque(context.path[2], "actionId");
    const row = await fourEyeRow(context.db, actionId);
    if (action === "approve" || action === "reject") {
      return { status: 200, data: await approveFourEye(context, actionId, row) };
    }
    if (action === "execute") {
      return { status: 200, data: await executeFourEye(context, actionId, row) };
    }
  }
  if (path === "jit" && action === "request") {
    return { status: 201, data: await jitRequest(context) };
  }
  if (context.path.length === 2 && context.path[0] === "jit") {
    return { status: 200, data: await decideJit(context, opaque(context.path[1], "jitId")) };
  }
  if (context.path.length === 3 && context.path[0] === "privacy"
    && context.path[1] === "deletions") {
    return { status: 200, data: await deletionTransition(context, opaque(context.path[2], "deletionRequestId")) };
  }
  return null;
}

export async function adminRead(input: {
  db: D1Database;
  principal: StaffPrincipal;
  path: readonly string[];
}): Promise<{ capability: string; data: Record<string, unknown> } | null> {
  const path = input.path.join("/");
  if (path === "session") {
    return {
      capability: "session.read",
      data: {
        staffId: input.principal.id,
        capabilities: [...input.principal.capabilities].sort(),
      },
    };
  }
  if (path === "assignments") {
    requireCapability(input.principal, DOSSIER_CAPABILITIES.staffAdmin);
    const rows = await input.db.prepare(`SELECT assignment.id, assignment.dossier_id,
        assignment.staff_id, assignment.queue_key, assignment.status,
        assignment.valid_until, assignment.assigned_by_staff_id,
        assignment.created_at, assignment.updated_at,
        dossier.revision AS dossier_revision, dossier.status AS dossier_status
      FROM dossier_queue_assignments assignment
      JOIN dossiers dossier ON dossier.id = assignment.dossier_id
      ORDER BY assignment.updated_at DESC, assignment.id LIMIT 500`
    ).all<Record<string, unknown>>();
    return { capability: DOSSIER_CAPABILITIES.staffAdmin, data: { items: rows.results } };
  }
  if (path === "assignable-dossiers") {
    requireCapability(input.principal, DOSSIER_CAPABILITIES.staffAdmin);
    const rows = await input.db.prepare(`SELECT id, status, revision, updated_at
      FROM dossiers WHERE status = 'active'
      ORDER BY updated_at DESC, id LIMIT 500`
    ).all<Record<string, unknown>>();
    return { capability: DOSSIER_CAPABILITIES.staffAdmin, data: { items: rows.results } };
  }
  if (path === "four-eye/actions") {
    const allowedKinds: string[] = [];
    if (input.principal.capabilities.has(DOSSIER_CAPABILITIES.staffAdmin)) {
      allowedKinds.push("staff.capability.grant", "staff.capability.revoke", "organization.status");
    }
    if (input.principal.capabilities.has(DOSSIER_CAPABILITIES.governance)) {
      allowedKinds.push("governance.activate", "governance.deactivate");
    }
    if (input.principal.capabilities.has(DOSSIER_CAPABILITIES.privacy)) {
      allowedKinds.push("dossier.delete");
    }
    if (allowedKinds.length === 0) throw new DossierError("FORBIDDEN", "An administrative capability is required.", 403);
    const placeholders = allowedKinds.map(() => "?").join(",");
    const rows = await input.db.prepare(`SELECT action.id, action.action_kind,
        action.target_kind, action.target_id, action.requested_by_staff_id,
        action.request_hash, action.status, action.expires_at, action.revision,
        payload.payload_sha256,
        (SELECT COUNT(*) FROM four_eye_approvals approval
         WHERE approval.action_id = action.id AND approval.decision = 'approved') AS approval_count
      FROM four_eye_actions action
      JOIN four_eye_action_payloads payload ON payload.action_id = action.id
      WHERE action.action_kind IN (${placeholders})
      ORDER BY action.created_at DESC LIMIT 250`
    ).bind(...allowedKinds).all<Record<string, unknown>>();
    return { capability: "four_eye.read", data: { items: rows.results } };
  }
  if (path === "governance") {
    requireCapability(input.principal, DOSSIER_CAPABILITIES.governance);
    const [models, prompts, schemas, evaluations, rules, locales, retentionPolicies] = await Promise.all([
      input.db.prepare(`SELECT id, provider_key, model_key, release_key, release_sha256,
          risk_tier, status, revision, approved_action_id, created_at
        FROM ai_model_releases ORDER BY created_at DESC LIMIT 100`).all<Record<string, unknown>>(),
      input.db.prepare(`SELECT id, prompt_key, version, template_sha256, status,
          revision, approved_action_id, created_at
        FROM ai_prompt_releases ORDER BY created_at DESC LIMIT 100`).all<Record<string, unknown>>(),
      input.db.prepare(`SELECT id, schema_key, version, schema_sha256, status,
          revision, approved_action_id, created_at
        FROM extraction_schema_releases ORDER BY created_at DESC LIMIT 100`).all<Record<string, unknown>>(),
      input.db.prepare(`SELECT id, evaluation_kind, model_release_id, prompt_release_id,
          schema_release_id, dataset_version, metrics_sha256, decision, created_at
        FROM ai_evaluation_runs ORDER BY created_at DESC LIMIT 250`).all<Record<string, unknown>>(),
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
        evaluationRuns: evaluations.results,
        legalRules: rules.results,
        localizationReleases: locales.results,
        retentionPolicies: retentionPolicies.results,
      },
    };
  }
  if (path === "jit") {
    const isAdmin = input.principal.capabilities.has(DOSSIER_CAPABILITIES.staffAdmin);
    if (!isAdmin && !input.principal.capabilities.has(DOSSIER_CAPABILITIES.read)
      && !input.principal.capabilities.has(DOSSIER_CAPABILITIES.ops)) {
      throw new DossierError("FORBIDDEN", "A JIT-related capability is required.", 403);
    }
    const rows = isAdmin
      ? await input.db.prepare(`SELECT id, dossier_id, staff_id, purpose_key,
          requested_resource_kind, requested_resource_id, status, requested_at,
          approved_by_staff_id, approved_at, valid_until, revoked_at, revision
        FROM dossier_jit_access ORDER BY requested_at DESC LIMIT 250`
        ).all<Record<string, unknown>>()
      : await input.db.prepare(`SELECT id, dossier_id, staff_id, purpose_key,
          requested_resource_kind, requested_resource_id, status, requested_at,
          approved_by_staff_id, approved_at, valid_until, revoked_at, revision
        FROM dossier_jit_access WHERE staff_id = ? ORDER BY requested_at DESC LIMIT 250`
        ).bind(input.principal.id).all<Record<string, unknown>>();
    return { capability: isAdmin ? DOSSIER_CAPABILITIES.staffAdmin : DOSSIER_CAPABILITIES.read, data: { items: rows.results } };
  }
  if (path === "privacy/deletions") {
    requireCapability(input.principal, DOSSIER_CAPABILITIES.privacy);
    const rows = await input.db.prepare(`SELECT request.id, request.dossier_id,
        request.status, request.execution_status, request.revision, request.verification_method,
        request.failure_code, request.requested_at, request.verified_at,
        request.approved_at, request.completed_at, request.updated_at,
        request.identity_verified_by_staff_id, request.approval_action_id,
        request.execution_started_by_staff_id, request.attempt_count,
        request.lease_expires_at, request.next_attempt_at,
        EXISTS (SELECT 1 FROM dossier_legal_holds hold
          WHERE hold.dossier_id = request.dossier_id AND hold.status = 'active') AS legal_hold_active,
        (SELECT COUNT(*) FROM dossier_deletion_items item
          WHERE item.deletion_request_id = request.id) AS item_count
      FROM dossier_deletion_requests request
      ORDER BY request.requested_at DESC LIMIT 250`
    ).all<Record<string, unknown>>();
    return { capability: DOSSIER_CAPABILITIES.privacy, data: { items: rows.results } };
  }
  if (input.path.length === 4 && input.path[0] === "privacy"
    && input.path[1] === "deletions" && input.path[3] === "inventory") {
    requireCapability(input.principal, DOSSIER_CAPABILITIES.privacy);
    const requestId = opaque(input.path[2], "deletionRequestId");
    const rows = await input.db.prepare(`SELECT id, resource_kind, resource_id,
        status, attempt_count, failure_code, processed_at, created_at,
        lease_expires_at, next_attempt_at
      FROM dossier_deletion_items WHERE deletion_request_id = ?
      ORDER BY resource_kind, resource_id`
    ).bind(requestId).all<Record<string, unknown>>();
    return { capability: DOSSIER_CAPABILITIES.privacy, data: { items: rows.results } };
  }
  if (path === "ai-runtime") {
    requireCapability(input.principal, DOSSIER_CAPABILITIES.governance);
    const rows = await input.db.prepare(`SELECT model.id, model.provider_key,
        model.model_key, model.release_key, model.release_sha256, model.status,
        model.risk_tier, model.revision,
        evaluation.id AS evaluation_run_id, evaluation.decision,
        evaluation.metrics_sha256, evaluation.dataset_version
      FROM ai_model_releases model
      LEFT JOIN ai_evaluation_runs evaluation ON evaluation.model_release_id = model.id
      ORDER BY model.created_at DESC, evaluation.created_at DESC LIMIT 250`
    ).all<Record<string, unknown>>();
    return {
      capability: DOSSIER_CAPABILITIES.governance,
      data: { mode: "inference-only", trainingAllowed: false, releases: rows.results },
    };
  }
  if (path === "localization") {
    requireCapability(input.principal, DOSSIER_CAPABILITIES.governance);
    const rows = await input.db.prepare(`SELECT id, locale, namespace, version,
        messages_sha256, status, revision, created_at
      FROM localization_releases ORDER BY locale, namespace, version DESC LIMIT 500`
    ).all<Record<string, unknown>>();
    return { capability: DOSSIER_CAPABILITIES.governance, data: { items: rows.results } };
  }
  return null;
}
