import {
  canonicalJson,
  encryptDossierText,
  opaqueId,
  sha256Hex,
} from "@/lib/server/crypto/dossier-envelope";
import { requireString, optionalString } from "@/lib/server/http/private-api";
import {
  DOSSIER_CAPABILITIES,
  assertDossierMutable,
  requireStaffDossierAuthority,
} from "@/lib/server/authorization/dossier-authority";
import { appendAudit } from "./audit";
import { sqlDeadlineModifier } from "./clock";
import { PACKAGE_REVIEW_TARGET_KIND } from "./document-package";
import {
  PACKAGE_REVIEW_ACTIONS,
  isPackageReviewAction,
  readPackageReview,
  type PackageReviewContext,
} from "./document-package-review";
import { DossierError } from "./errors";
import { runIdempotent } from "./idempotency";
import type { AuthorityContext, DossierRow, StaffPrincipal } from "./types";

const REVIEW_LEASE_MINUTES = 15;
const STAFF_EXPORT_HOURS = 24;

type StaffCommandContext = {
  db: D1Database;
  principal: StaffPrincipal;
  requestId: string;
  idempotencyKey: string;
  expectedRevision: number;
  path: readonly string[];
  body: Record<string, unknown>;
};

type ReviewRow = {
  id: string;
  dossier_id: string;
  review_kind: string;
  target_kind: string;
  target_id: string;
  target_version: number | null;
  required_review_level: "R1" | "R2" | "R3";
  status: string;
  revision: number;
};

function requireOpaque(value: unknown, field: string) {
  if (typeof value !== "string" || !/^[A-Za-z0-9:_-]{8,180}$/.test(value)) {
    throw new DossierError("BAD_REQUEST", `${field} is invalid.`);
  }
  return value;
}

function parseDate(value: unknown, field: string) {
  if (typeof value !== "string") throw new DossierError("BAD_REQUEST", `${field} is invalid.`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(`${value}T00:00:00Z`))) {
    throw new DossierError("BAD_REQUEST", `${field} must be an ISO date.`);
  }
  return value;
}

async function reviewItem(db: D1Database, reviewId: string) {
  const row = await db.prepare(`SELECT id, dossier_id, review_kind, target_kind,
      target_id, target_version, required_review_level, status, revision
    FROM dossier_review_items WHERE id = ?`
  ).bind(reviewId).first<ReviewRow>();
  if (!row) throw new DossierError("NOT_FOUND", "The review item was not found.", 404);
  return row;
}

function casDossier(
  db: D1Database,
  dossier: DossierRow,
  expected: number,
  mutationId: string,
) {
  return db.prepare(`UPDATE dossiers SET revision = revision + 1,
      last_mutation_id = ?, updated_at = CURRENT_TIMESTAMP
    WHERE id = ? AND revision = ? AND status = 'active'`
  ).bind(mutationId, dossier.id, expected);
}

async function assertCas(db: D1Database, dossierId: string, result: D1Result<unknown> | undefined) {
  if (Number(result?.meta.changes ?? 0)) return;
  const row = await db.prepare("SELECT revision, status FROM dossiers WHERE id = ?")
    .bind(dossierId).first<{ revision: number; status: string }>();
  if (!row) throw new DossierError("NOT_FOUND", "The dossier was not found.", 404);
  if (row.status !== "active") throw new DossierError("DOSSIER_LOCKED", "The dossier is locked.", 423);
  throw new DossierError("PRECONDITION_FAILED", "The dossier changed concurrently.", 412, {
    currentVersion: row.revision,
    retryable: true,
  });
}

async function authorityForReview(
  context: StaffCommandContext,
  review: ReviewRow,
  _action: string,
) {
  const capability = review.review_kind === "deadline"
    ? DOSSIER_CAPABILITIES.deadlineConfirm
    : review.review_kind === "draft"
      ? DOSSIER_CAPABILITIES.draftReview
      : DOSSIER_CAPABILITIES.review;
  const resourceAction = review.review_kind === "deadline"
    ? "deadline_confirm"
    : review.review_kind === "draft"
      ? "draft_review"
      : "review";
  return requireStaffDossierAuthority({
    db: context.db,
    principal: context.principal,
    dossierId: review.dossier_id,
    capability,
    purposeKey: "professional_review",
    resourceKind: review.target_kind,
    resourceId: review.target_id,
    action: resourceAction,
    qualificationLevel: review.required_review_level,
  });
}

async function requireReviewLease(context: StaffCommandContext, review: ReviewRow) {
  if (review.status !== "claimed") {
    throw new DossierError("CONFLICT", "The review item is not actively claimed.", 409);
  }
  const leaseToken = requireString(context.body, "leaseToken", 200);
  const leaseTokenHash = await sha256Hex(leaseToken);
  const claim = await context.db.prepare(`SELECT id, lease_token_hash
    FROM dossier_review_claims
    WHERE review_item_id = ? AND staff_id = ? AND status = 'active'
      AND lease_expires_at > CURRENT_TIMESTAMP`
  ).bind(review.id, context.principal.id).first<{ id: string; lease_token_hash: string }>();
  if (!claim || claim.lease_token_hash !== leaseTokenHash) {
    throw new DossierError("FORBIDDEN", "The active review lease is missing or invalid.", 403);
  }
  return claim;
}

async function claimReview(context: StaffCommandContext, review: ReviewRow, authority: AuthorityContext) {
  if (review.status !== "open" && review.status !== "claimed") {
    throw new DossierError("CONFLICT", "The review item is not claimable.", 409);
  }
  assertDossierMutable(authority.dossier);
  const claimId = opaqueId("claim");
  const leaseToken = `${crypto.randomUUID()}${crypto.randomUUID()}`.replace(/-/g, "");
  const leaseTokenHash = await sha256Hex(leaseToken);
  // The lease deadline is derived by the database, because every guard that
  // consumes it compares against `CURRENT_TIMESTAMP`. See `./clock`.
  const leaseModifier = sqlDeadlineModifier(REVIEW_LEASE_MINUTES, "minutes");
  const mutationId = `review.claim:${context.principal.id}:${context.idempotencyKey}`;
  const results = await context.db.batch([
    casDossier(context.db, authority.dossier, context.expectedRevision, mutationId),
    context.db.prepare(`UPDATE dossier_review_claims SET
        status = CASE WHEN staff_id = ? THEN 'released' ELSE 'expired' END,
        released_at = CURRENT_TIMESTAMP
      WHERE review_item_id = ? AND status = 'active'
        AND (staff_id = ? OR lease_expires_at <= CURRENT_TIMESTAMP)
        AND EXISTS (SELECT 1 FROM dossiers WHERE id = ? AND last_mutation_id = ?)`
    ).bind(
      context.principal.id,
      review.id,
      context.principal.id,
      authority.dossier.id,
      mutationId,
    ),
    context.db.prepare(`INSERT INTO dossier_review_claims
        (id, review_item_id, staff_id, lease_token_hash, lease_expires_at)
      SELECT ?, ?, ?, ?, datetime(CURRENT_TIMESTAMP, ?) FROM dossiers
      WHERE id = ? AND last_mutation_id = ?
        AND NOT EXISTS (SELECT 1 FROM dossier_review_claims
          WHERE review_item_id = ? AND status = 'active')`
    ).bind(
      claimId, review.id, context.principal.id, leaseTokenHash, leaseModifier,
      authority.dossier.id, mutationId, review.id,
    ),
    context.db.prepare(`UPDATE dossier_review_items SET status = 'claimed',
        revision = revision + 1, updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND dossier_id = ? AND status IN ('open','claimed')
        AND EXISTS (SELECT 1 FROM dossier_review_claims WHERE id = ? AND status = 'active')
        AND EXISTS (SELECT 1 FROM dossiers WHERE id = ? AND last_mutation_id = ?)`
    ).bind(review.id, authority.dossier.id, claimId, authority.dossier.id, mutationId),
  ]);
  await assertCas(context.db, authority.dossier.id, results[0]);
  if (!Number(results[2]?.meta.changes ?? 0)) {
    throw new DossierError("CONFLICT", "The review item is already claimed.", 409, { retryable: true });
  }
  await appendAudit({
    db: context.db,
    principal: context.principal,
    dossierId: authority.dossier.id,
    capability: authority.capability,
    purposeKey: authority.purposeKey,
    action: "review.claimed",
    targetKind: "review_item",
    targetId: review.id,
    targetVersion: review.revision + 1,
    outcome: "succeeded",
    requestId: context.requestId,
    idempotencyKey: context.idempotencyKey,
    authority,
    metadata: { lease_minutes: REVIEW_LEASE_MINUTES, review_kind: review.review_kind },
  });
  const stored = await context.db.prepare(
    "SELECT lease_expires_at FROM dossier_review_claims WHERE id = ?",
  ).bind(claimId).first<{ lease_expires_at: string }>();
  return {
    claim: {
      id: claimId,
      reviewItemId: review.id,
      leaseToken,
      leaseExpiresAt: stored?.lease_expires_at ?? null,
      status: "active",
    },
    review: { id: review.id, status: "claimed", revision: review.revision + 1 },
    dossierRevision: context.expectedRevision + 1,
  };
}

type DeadlineTarget = {
  id: string;
  proposed_due_on: string | null;
  rule_version_id: string | null;
  status: string;
  revision: number;
  required_review_level: "R2" | "R3";
};

type ObservationTarget = {
  id: string;
  extraction_candidate_id: string | null;
  observation_kind: string;
  source_type: string;
  confidence_bps: number;
  verification_status: string;
  revision: number;
};

type DraftTarget = {
  id: string;
  status: string;
  revision: number;
};

async function decideReview(context: StaffCommandContext, review: ReviewRow, authority: AuthorityContext) {
  if (review.status !== "claimed") throw new DossierError("CONFLICT", "The review item is not actively claimed.", 409);
  const decision = requireString(context.body, "decision", 40);
  if (!new Set(["approved", "changes_requested", "rejected", "escalated"]).has(decision)) {
    throw new DossierError("BAD_REQUEST", "decision is invalid.");
  }
  const reasonKey = requireString(context.body, "reasonKey", 120);
  if (!/^[a-z][a-z0-9_.:-]{0,119}$/.test(reasonKey)) {
    throw new DossierError("BAD_REQUEST", "reasonKey is invalid.");
  }
  const leaseToken = requireString(context.body, "leaseToken", 200);
  const leaseTokenHash = await sha256Hex(leaseToken);
  const claim = await context.db.prepare(`SELECT id, lease_token_hash, lease_expires_at
    FROM dossier_review_claims
    WHERE review_item_id = ? AND staff_id = ? AND status = 'active'
      AND lease_expires_at > CURRENT_TIMESTAMP`
  ).bind(review.id, context.principal.id).first<{
    id: string; lease_token_hash: string; lease_expires_at: string;
  }>();
  if (!claim || claim.lease_token_hash !== leaseTokenHash) {
    throw new DossierError("FORBIDDEN", "The active review lease is missing or invalid.", 403);
  }
  if (!authority.qualificationId) {
    throw new DossierError("QUALIFICATION_REQUIRED", "A verified qualification is required.", 403);
  }
  const note = optionalString(context.body, "note", 4_000);
  const decisionId = opaqueId("decision");
  const noteEncrypted = note
    ? await encryptDossierText(note, {
        dossierId: authority.dossier.id, kind: "review-note", id: decisionId, version: 1,
      })
    : null;
  let target: unknown = {
    kind: review.target_kind,
    id: review.target_id,
    version: review.target_version,
  };
  let deadline: DeadlineTarget | null = null;
  let observation: ObservationTarget | null = null;
  let draft: DraftTarget | null = null;
  let confirmedDueOn: string | null = null;
  let ruleVersionId: string | null = null;
  if (review.review_kind === "deadline") {
    deadline = await context.db.prepare(`SELECT id, proposed_due_on, rule_version_id,
        status, revision, required_review_level FROM dossier_deadline_candidates
      WHERE id = ? AND dossier_id = ? AND status = 'needs_review'`
    ).bind(review.target_id, authority.dossier.id).first<DeadlineTarget>();
    if (!deadline) throw new DossierError("CONFLICT", "The deadline proposal is no longer reviewable.", 409);
    confirmedDueOn = context.body.confirmedDueOn
      ? parseDate(context.body.confirmedDueOn, "confirmedDueOn")
      : deadline.proposed_due_on;
    ruleVersionId = context.body.ruleVersionId
      ? requireOpaque(context.body.ruleVersionId, "ruleVersionId")
      : deadline.rule_version_id;
    if (decision === "approved" && (!confirmedDueOn || !ruleVersionId)) {
      throw new DossierError(
        "BAD_REQUEST",
        "A deadline cannot be approved while its date or legal rule remains unknown.",
      );
    }
    if (decision === "approved") {
      const legalAuthority = await context.db.prepare(`SELECT rule.id
        FROM legal_rule_versions rule
        JOIN professional_qualifications qualification
          ON qualification.id = ? AND qualification.staff_id = ?
         AND qualification.jurisdiction = rule.jurisdiction
        WHERE rule.id = ? AND rule.status IN ('approved','active')
          AND rule.effective_from <= ?
          AND (rule.effective_until IS NULL OR rule.effective_until >= ?)
          AND qualification.status = 'verified'
          AND (qualification.valid_until IS NULL OR qualification.valid_until > CURRENT_TIMESTAMP)`
      ).bind(
        authority.qualificationId,
        context.principal.id,
        ruleVersionId,
        confirmedDueOn,
        confirmedDueOn,
      ).first<{ id: string }>();
      if (!legalAuthority) {
        throw new DossierError(
          "QUALIFICATION_REQUIRED",
          "The legal rule and reviewer qualification must match the effective jurisdiction.",
          403,
        );
      }
    }
    target = {
      id: deadline.id,
      proposedDueOn: deadline.proposed_due_on,
      ruleVersionId: deadline.rule_version_id,
      status: deadline.status,
      revision: deadline.revision,
    };
  } else if (review.review_kind === "observation") {
    observation = await context.db.prepare(`SELECT id, extraction_candidate_id,
        observation_kind, source_type, confidence_bps, verification_status, revision
      FROM dossier_observations
      WHERE id = ? AND dossier_id = ? AND verification_status = 'machine_candidate'
        AND EXISTS (SELECT 1 FROM dossier_source_anchors anchor
          WHERE anchor.dossier_id = dossier_observations.dossier_id
            AND anchor.target_kind = 'observation' AND anchor.target_id = dossier_observations.id)`
    ).bind(review.target_id, authority.dossier.id).first<ObservationTarget>();
    if (!observation) {
      throw new DossierError("CONFLICT", "The sourced observation proposal is no longer reviewable.", 409);
    }
    target = {
      id: observation.id,
      extractionCandidateId: observation.extraction_candidate_id,
      observationKind: observation.observation_kind,
      sourceType: observation.source_type,
      confidenceBps: observation.confidence_bps,
      verificationStatus: observation.verification_status,
      revision: observation.revision,
    };
  } else if (review.review_kind === "draft") {
    draft = await context.db.prepare(`SELECT id, status, revision FROM dossier_drafts
      WHERE id = ? AND dossier_id = ? AND status IN ('draft','review_requested')`
    ).bind(review.target_id, authority.dossier.id).first<DraftTarget>();
    if (!draft) throw new DossierError("CONFLICT", "The draft is no longer reviewable.", 409);
    target = { id: draft.id, status: draft.status, revision: draft.revision };
  }
  const targetHash = await sha256Hex(canonicalJson(target));
  const mutationId = `review.decide:${context.principal.id}:${context.idempotencyKey}`;
  const statements: D1PreparedStatement[] = [
    casDossier(context.db, authority.dossier, context.expectedRevision, mutationId),
    context.db.prepare(`INSERT INTO dossier_review_decisions
        (id, review_item_id, dossier_id, claim_id, reviewer_staff_id,
         qualification_id, decision, reason_key, note_encrypted, target_hash)
      SELECT ?, ?, id, ?, ?, ?, ?, ?, ?, ? FROM dossiers
      WHERE id = ? AND last_mutation_id = ?`
    ).bind(
      decisionId, review.id, claim.id, context.principal.id, authority.qualificationId,
      decision, reasonKey, noteEncrypted, targetHash, authority.dossier.id, mutationId,
    ),
    context.db.prepare(`UPDATE dossier_review_claims SET status = 'completed',
        released_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'active'
        AND EXISTS (SELECT 1 FROM dossiers WHERE id = ? AND last_mutation_id = ?)`
    ).bind(claim.id, authority.dossier.id, mutationId),
    context.db.prepare(`UPDATE dossier_review_items SET status = 'decided',
        revision = revision + 1, updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND dossier_id = ? AND revision = ?
        AND EXISTS (SELECT 1 FROM dossiers WHERE id = ? AND last_mutation_id = ?)`
    ).bind(review.id, authority.dossier.id, review.revision, authority.dossier.id, mutationId),
  ];
  let confirmationId: string | null = null;
  if (deadline) {
    statements.push(context.db.prepare(`UPDATE dossier_deadline_candidates
      SET status = ?, revision = revision + 1, updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND dossier_id = ? AND revision = ?
        AND EXISTS (SELECT 1 FROM dossiers WHERE id = ? AND last_mutation_id = ?)`
    ).bind(
      decision === "approved" ? "confirmed" : decision === "rejected" ? "rejected" : "needs_review",
      deadline.id, authority.dossier.id, deadline.revision, authority.dossier.id, mutationId,
    ));
    if (decision === "approved") {
      confirmationId = opaqueId("deadlineconf");
      statements.push(context.db.prepare(`INSERT INTO dossier_deadline_confirmations
          (id, candidate_id, dossier_id, confirmed_due_on, rule_version_id,
           review_decision_id, confirmed_by_staff_id, qualification_id)
        SELECT ?, ?, id, ?, ?, ?, ?, ? FROM dossiers
        WHERE id = ? AND last_mutation_id = ?`
      ).bind(
        confirmationId, deadline.id, confirmedDueOn, ruleVersionId, decisionId,
        context.principal.id, authority.qualificationId, authority.dossier.id, mutationId,
      ));
    }
  }
  if (observation && (decision === "approved" || decision === "rejected")) {
    statements.push(context.db.prepare(`UPDATE dossier_observations
      SET verification_status = ?, revision = revision + 1,
        confirmed_by_account_id = CASE WHEN ? = 'reviewer_confirmed' THEN ? ELSE NULL END,
        confirmed_at = CASE WHEN ? = 'reviewer_confirmed' THEN CURRENT_TIMESTAMP ELSE NULL END,
        updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND dossier_id = ? AND revision = ?
        AND verification_status = 'machine_candidate'
        AND EXISTS (SELECT 1 FROM dossiers WHERE id = ? AND last_mutation_id = ?)`
    ).bind(
      decision === "approved" ? "reviewer_confirmed" : "rejected",
      decision === "approved" ? "reviewer_confirmed" : "rejected",
      context.principal.accountId,
      decision === "approved" ? "reviewer_confirmed" : "rejected",
      observation.id,
      authority.dossier.id,
      observation.revision,
      authority.dossier.id,
      mutationId,
    ));
  }
  if (draft) {
    statements.push(context.db.prepare(`UPDATE dossier_drafts
      SET status = ?, revision = revision + 1, updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND dossier_id = ? AND revision = ?
        AND status IN ('draft','review_requested')
        AND EXISTS (SELECT 1 FROM dossiers WHERE id = ? AND last_mutation_id = ?)`
    ).bind(
      decision === "approved" ? "approved" : "review_requested",
      draft.id,
      authority.dossier.id,
      draft.revision,
      authority.dossier.id,
      mutationId,
    ));
  }
  const results = await context.db.batch(statements);
  await assertCas(context.db, authority.dossier.id, results[0]);
  if (results.slice(1).some((result) => !Number(result?.meta.changes ?? 0))) {
    throw new DossierError("CONFLICT", "The review decision could not be recorded.", 409);
  }
  await appendAudit({
    db: context.db,
    principal: context.principal,
    dossierId: authority.dossier.id,
    capability: authority.capability,
    purposeKey: authority.purposeKey,
    action: "review.decided",
    targetKind: review.target_kind,
    targetId: review.target_id,
    targetVersion: review.target_version ?? undefined,
    outcome: "succeeded",
    requestId: context.requestId,
    idempotencyKey: context.idempotencyKey,
    authority,
    metadata: {
      decision,
      reason_key: reasonKey,
      review_kind: review.review_kind,
      target_hash: targetHash,
    },
  });
  return {
    review: { id: review.id, status: "decided", revision: review.revision + 1 },
    decision: {
      id: decisionId,
      decision,
      reasonKey,
      targetHash,
      createdByStaffId: context.principal.id,
    },
    ...(confirmationId ? {
      deadlineConfirmation: {
        id: confirmationId,
        candidateId: deadline?.id,
        dueOn: confirmedDueOn,
        ruleVersionId,
        status: "active",
      },
    } : {}),
    dossierRevision: context.expectedRevision + 1,
  };
}

async function createStaffExport(
  context: StaffCommandContext,
  dossierId: string,
) {
  const exportKind = requireString(context.body, "exportKind", 80);
  if (!new Set(["case_bundle", "document_pdf", "draft_pdf", "data_portability"]).has(exportKind)) {
    throw new DossierError("BAD_REQUEST", "exportKind is invalid.");
  }
  const targetResourceKind = exportKind === "document_pdf"
    ? "document"
    : exportKind === "draft_pdf" ? "draft" : null;
  const targetResourceId = context.body.targetResourceId === undefined || context.body.targetResourceId === null
    ? null
    : requireOpaque(context.body.targetResourceId, "targetResourceId");
  if ((targetResourceKind === null) !== (targetResourceId === null)) {
    throw new DossierError(
      "BAD_REQUEST",
      targetResourceKind
        ? "targetResourceId is required for a resource PDF."
        : "A bundle or portability export cannot target one resource.",
    );
  }
  const authority = await requireStaffDossierAuthority({
    db: context.db,
    principal: context.principal,
    dossierId,
    capability: DOSSIER_CAPABILITIES.export,
    purposeKey: "professional_export",
    resourceKind: targetResourceKind ?? "dossier",
    resourceId: targetResourceId ?? "*",
    action: "read",
  });
  assertDossierMutable(authority.dossier);
  if (targetResourceKind === "document") {
    const document = await context.db.prepare(`SELECT id FROM dossier_documents
      WHERE id = ? AND dossier_id = ? AND status <> 'removed'`
    ).bind(targetResourceId, dossierId).first<{ id: string }>();
    if (!document) throw new DossierError("NOT_FOUND", "The export document was not found.", 404);
  }
  if (targetResourceKind === "draft") {
    const draft = await context.db.prepare(`SELECT id FROM dossier_drafts
      WHERE id = ? AND dossier_id = ? AND status <> 'withdrawn'`
    ).bind(targetResourceId, dossierId).first<{ id: string }>();
    if (!draft) throw new DossierError("NOT_FOUND", "The export draft was not found.", 404);
  }
  const id = opaqueId("export");
  const expiresModifier = sqlDeadlineModifier(STAFF_EXPORT_HOURS, "hours");
  const mutationId = `staff.export:${context.principal.id}:${context.idempotencyKey}`;
  const results = await context.db.batch([
    casDossier(context.db, authority.dossier, context.expectedRevision, mutationId),
    context.db.prepare(`INSERT INTO dossier_exports
        (id, dossier_id, export_kind, requested_by_kind, requested_by_id, expires_at,
         target_resource_kind, target_resource_id, requested_source_revision,
         next_attempt_at)
      SELECT ?, id, ?, 'staff', ?, datetime(CURRENT_TIMESTAMP, ?), ?, ?, ?, CURRENT_TIMESTAMP
      FROM dossiers WHERE id = ? AND last_mutation_id = ?`
    ).bind(
      id, exportKind, context.principal.id, expiresModifier,
      targetResourceKind, targetResourceId, context.expectedRevision + 1,
      dossierId, mutationId,
    ),
  ]);
  await assertCas(context.db, dossierId, results[0]);
  await appendAudit({
    db: context.db,
    principal: context.principal,
    dossierId,
    capability: authority.capability,
    purposeKey: authority.purposeKey,
    action: "export.requested",
    targetKind: "export",
    targetId: id,
    targetVersion: 1,
    outcome: "succeeded",
    requestId: context.requestId,
    idempotencyKey: context.idempotencyKey,
    authority,
    metadata: { export_kind: exportKind },
  });
  // Report the stored deadline rather than a second local estimate, so the
  // client never shows a retention window the database does not hold.
  const storedExport = await context.db.prepare(
    "SELECT expires_at FROM dossier_exports WHERE id = ?",
  ).bind(id).first<{ expires_at: string }>();
  return {
    export: {
      id,
      kind: exportKind,
      targetResourceKind,
      targetResourceId,
      requestedSourceRevision: context.expectedRevision + 1,
      status: "queued",
      revision: 1,
      expiresAt: storedExport?.expires_at ?? null,
    },
    exportJobs: [id],
    dossierRevision: context.expectedRevision + 1,
  };
}

export async function executeStaffCommand(context: StaffCommandContext) {
  const [group, reviewId] = context.path;
  const action = typeof context.body.action === "string" ? context.body.action : "";
  if (context.path.length === 3 && group === "dossiers" && reviewId
    && context.path[2] === "exports" && action === "create") {
    const operation = `staff:export:${reviewId}:create`;
    const result = await runIdempotent<Record<string, unknown>>({
      db: context.db,
      principal: context.principal,
      operation,
      key: context.idempotencyKey,
      request: { path: context.path, expectedRevision: context.expectedRevision, body: context.body },
      execute: async () => ({ status: 202, data: await createStaffExport(context, reviewId) }),
    });
    return { status: result.status, data: result.data };
  }
  if (group !== "reviews" || !reviewId || context.path.length !== 2) {
    throw new DossierError("UNSUPPORTED_OPERATION", "The professional command is not supported.", 404);
  }
  const review = await reviewItem(context.db, reviewId);
  const authority = await authorityForReview(context, review, action === "claim" ? "read" : "review");
  const operation = `staff:review:${review.id}:${action}`;
  const result = await runIdempotent<Record<string, unknown>>({
    db: context.db,
    principal: context.principal,
    operation,
    key: context.idempotencyKey,
    request: { path: context.path, expectedRevision: context.expectedRevision, body: context.body },
    execute: async () => {
      if (action === "claim") return { status: 201, data: await claimReview(context, review, authority) };
      if (action === "decide") return { status: 200, data: await decideReview(context, review, authority) };
      if (isPackageReviewAction(action)) {
        if (review.target_kind !== PACKAGE_REVIEW_TARGET_KIND) {
          throw new DossierError("UNSUPPORTED_OPERATION", "This review item is not a document package.", 400);
        }
        // Every package mutation runs under the reviewer's own active lease, so
        // two reviewers can never correct or approve the same version.
        await requireReviewLease(context, review);
        const packageContext: PackageReviewContext = {
          db: context.db,
          principal: context.principal,
          authority,
          review,
          requestId: context.requestId,
          idempotencyKey: context.idempotencyKey,
          expectedRevision: context.expectedRevision,
          body: context.body,
        };
        const data = await PACKAGE_REVIEW_ACTIONS[action](packageContext);
        return { status: action === "package_approve" ? 200 : 202, data };
      }
      throw new DossierError("UNSUPPORTED_OPERATION", "Use claim, decide or a package review action.", 400);
    },
  });
  return { status: result.status, data: result.data };
}

export async function staffAssignments(
  db: D1Database,
  principal: StaffPrincipal,
  authorityId?: string,
) {
  if (!principal.capabilities.has(DOSSIER_CAPABILITIES.read)
    && !principal.capabilities.has(DOSSIER_CAPABILITIES.review)
    && !principal.capabilities.has(DOSSIER_CAPABILITIES.deadlineConfirm)
    && !principal.capabilities.has(DOSSIER_CAPABILITIES.draftReview)) {
    throw new DossierError("FORBIDDEN", "No dossier work capability is assigned.", 403);
  }
  const allowedGrantActions = [
    "*",
    ...(principal.capabilities.has(DOSSIER_CAPABILITIES.read) ? ["read"] : []),
    ...(principal.capabilities.has(DOSSIER_CAPABILITIES.review) ? ["review"] : []),
    ...(principal.capabilities.has(DOSSIER_CAPABILITIES.deadlineConfirm) ? ["deadline_confirm"] : []),
    ...(principal.capabilities.has(DOSSIER_CAPABILITIES.draftReview) ? ["draft_review"] : []),
  ];
  const grantActionPlaceholders = allowedGrantActions.map(() => "?").join(",");
  const rows = await db.prepare(`SELECT * FROM (
    SELECT assignment.id AS authority_id, dossier.id, dossier.status, dossier.revision,
      dossier.updated_at, assignment.id AS assignment_id, assignment.queue_key,
      assignment.valid_until, NULL AS grant_id, 'assignment' AS authority_kind,
      0 AS authority_rank
    FROM dossier_queue_assignments assignment
    JOIN dossiers dossier ON dossier.id = assignment.dossier_id
    WHERE assignment.staff_id = ? AND assignment.status = 'active'
      AND (assignment.valid_until IS NULL OR assignment.valid_until > CURRENT_TIMESTAMP)
      AND dossier.status <> 'deleted'
    UNION ALL
    SELECT grant.id AS authority_id, dossier.id, dossier.status, dossier.revision, dossier.updated_at,
      NULL AS assignment_id, NULL AS queue_key, grant.valid_until,
      grant.id AS grant_id, 'grant' AS authority_kind, 1 AS authority_rank
    FROM dossier_grants grant JOIN dossiers dossier ON dossier.id = grant.dossier_id
    WHERE grant.grantee_kind = 'staff' AND grant.grantee_id = ?
      AND grant.status = 'active' AND grant.valid_from <= CURRENT_TIMESTAMP
      AND grant.valid_until > CURRENT_TIMESTAMP AND dossier.status <> 'deleted'
      AND EXISTS (SELECT 1 FROM dossier_grant_scopes scope
        WHERE scope.grant_id = grant.id AND scope.action IN (${grantActionPlaceholders}))
    UNION ALL
    SELECT grant.id AS authority_id, dossier.id, dossier.status, dossier.revision, dossier.updated_at,
      NULL AS assignment_id, NULL AS queue_key, grant.valid_until,
      grant.id AS grant_id, 'organization_grant' AS authority_kind, 2 AS authority_rank
    FROM dossier_grants grant
    JOIN dossiers dossier ON dossier.id = grant.dossier_id
    JOIN dossier_professional_organization_memberships membership
      ON membership.organization_id = grant.grantee_id
    JOIN dossier_professional_organizations organization
      ON organization.id = membership.organization_id
    WHERE grant.grantee_kind = 'organization' AND membership.staff_id = ?
      AND membership.status = 'active'
      AND (membership.valid_until IS NULL OR membership.valid_until > CURRENT_TIMESTAMP)
      AND organization.status = 'verified'
      AND grant.status = 'active' AND grant.valid_from <= CURRENT_TIMESTAMP
      AND grant.valid_until > CURRENT_TIMESTAMP AND dossier.status <> 'deleted'
      AND EXISTS (SELECT 1 FROM dossier_grant_scopes scope
        WHERE scope.grant_id = grant.id AND scope.action IN (${grantActionPlaceholders}))
    ) authority
    WHERE (? IS NULL OR authority.authority_id = ?)
    ORDER BY authority.updated_at DESC, authority.authority_rank, authority.authority_id
    LIMIT 200`
  ).bind(
    principal.id,
    principal.id,
    ...allowedGrantActions,
    principal.id,
    ...allowedGrantActions,
    authorityId ?? null,
    authorityId ?? null,
  ).all<Record<string, unknown>>();
  const mapped = rows.results.map((row) => ({
    id: String(row.authority_id),
    dossierId: row.id,
    dossierStatus: row.status,
    dossierRevision: row.revision,
    revision: row.revision,
    updatedAt: row.updated_at,
    authority: {
      kind: row.authority_kind,
      assignmentId: row.assignment_id,
      grantId: row.grant_id,
      queueKey: row.queue_key,
      validUntil: row.valid_until,
    },
  }));
  if (authorityId) return mapped;
  const seen = new Set<string>();
  return mapped.filter((item) => {
    const dossierId = String(item.dossierId);
    if (seen.has(dossierId)) return false;
    seen.add(dossierId);
    return true;
  });
}

export async function staffAssignment(
  db: D1Database,
  principal: StaffPrincipal,
  authorityId: string,
) {
  const rows = await staffAssignments(db, principal, authorityId);
  const assignment = rows[0];
  if (!assignment) throw new DossierError("NOT_FOUND", "The assignment was not found.", 404);
  return assignment;
}

export async function staffReviewQueue(
  db: D1Database,
  principal: StaffPrincipal,
  filters: { reviewId?: string; dossierId?: string } = {},
) {
  if (!principal.capabilities.has(DOSSIER_CAPABILITIES.review)
    && !principal.capabilities.has(DOSSIER_CAPABILITIES.deadlineConfirm)
    && !principal.capabilities.has(DOSSIER_CAPABILITIES.draftReview)) {
    throw new DossierError("FORBIDDEN", "No review capability is assigned.", 403);
  }
  const rows = await db.prepare(`SELECT DISTINCT review.id, review.dossier_id,
      review.review_kind, review.target_kind, review.target_id, review.target_version,
      review.required_review_level, review.priority, review.status, review.revision,
      review.due_at, review.created_at, review.updated_at,
      dossier.revision AS dossier_revision,
      (SELECT claim.id FROM dossier_review_claims claim
        WHERE claim.review_item_id = review.id AND claim.staff_id = ?
          AND claim.status = 'active' AND claim.lease_expires_at > CURRENT_TIMESTAMP
        LIMIT 1) AS self_claim_id,
      (SELECT claim.lease_expires_at FROM dossier_review_claims claim
        WHERE claim.review_item_id = review.id AND claim.staff_id = ?
          AND claim.status = 'active' AND claim.lease_expires_at > CURRENT_TIMESTAMP
        LIMIT 1) AS self_claim_expires_at
    FROM dossier_review_items review
    JOIN dossiers dossier ON dossier.id = review.dossier_id AND dossier.status <> 'deleted'
    WHERE review.status IN ('open','claimed')
      AND (? IS NULL OR review.id = ?)
      AND (? IS NULL OR review.dossier_id = ?)
      AND (
        review.status = 'open'
        OR EXISTS (SELECT 1 FROM dossier_review_claims own_claim
          WHERE own_claim.review_item_id = review.id AND own_claim.staff_id = ?
            AND own_claim.status = 'active' AND own_claim.lease_expires_at > CURRENT_TIMESTAMP)
        OR NOT EXISTS (SELECT 1 FROM dossier_review_claims live_claim
          WHERE live_claim.review_item_id = review.id AND live_claim.status = 'active'
            AND live_claim.lease_expires_at > CURRENT_TIMESTAMP)
      )
      AND (
        (review.review_kind = 'deadline' AND ? = 1)
        OR (review.review_kind = 'draft' AND ? = 1)
        OR (review.review_kind NOT IN ('deadline','draft') AND ? = 1)
      )
      AND (
        EXISTS (SELECT 1 FROM dossier_queue_assignments assignment
          WHERE assignment.dossier_id = review.dossier_id AND assignment.staff_id = ?
            AND assignment.status = 'active'
            AND (assignment.valid_until IS NULL OR assignment.valid_until > CURRENT_TIMESTAMP))
        OR EXISTS (SELECT 1 FROM dossier_grants grant
          JOIN dossier_grant_scopes scope ON scope.grant_id = grant.id
          WHERE grant.dossier_id = review.dossier_id AND grant.grantee_kind = 'staff'
            AND grant.grantee_id = ? AND grant.status = 'active'
            AND grant.valid_from <= CURRENT_TIMESTAMP AND grant.valid_until > CURRENT_TIMESTAMP
            AND scope.resource_kind IN (review.target_kind, '*')
            AND scope.resource_id IN (review.target_id, '*')
            AND scope.action IN (
              CASE review.review_kind
                WHEN 'deadline' THEN 'deadline_confirm'
                WHEN 'draft' THEN 'draft_review'
                ELSE 'review'
              END,
              '*'
            ))
        OR EXISTS (SELECT 1 FROM dossier_grants grant
          JOIN dossier_grant_scopes scope ON scope.grant_id = grant.id
          JOIN dossier_professional_organization_memberships membership
            ON membership.organization_id = grant.grantee_id
          JOIN dossier_professional_organizations organization
            ON organization.id = membership.organization_id
          WHERE grant.dossier_id = review.dossier_id
            AND grant.grantee_kind = 'organization' AND membership.staff_id = ?
            AND membership.status = 'active'
            AND (membership.valid_until IS NULL OR membership.valid_until > CURRENT_TIMESTAMP)
            AND organization.status = 'verified'
            AND grant.status = 'active' AND grant.valid_from <= CURRENT_TIMESTAMP
            AND grant.valid_until > CURRENT_TIMESTAMP
            AND scope.resource_kind IN (review.target_kind, '*')
            AND scope.resource_id IN (review.target_id, '*')
            AND scope.action IN (
              CASE review.review_kind
                WHEN 'deadline' THEN 'deadline_confirm'
                WHEN 'draft' THEN 'draft_review'
                ELSE 'review'
              END,
              '*'
            ))
        OR EXISTS (SELECT 1 FROM dossier_jit_access jit
          WHERE jit.dossier_id = review.dossier_id AND jit.staff_id = ?
            AND jit.status = 'approved' AND jit.valid_until > CURRENT_TIMESTAMP)
      )
      AND EXISTS (SELECT 1 FROM professional_qualifications qualification
        WHERE qualification.staff_id = ? AND qualification.status = 'verified'
          AND (qualification.valid_until IS NULL OR qualification.valid_until > CURRENT_TIMESTAMP)
          AND (qualification.review_level = review.required_review_level
            OR qualification.review_level = 'R3'
            OR (review.required_review_level = 'R1' AND qualification.review_level = 'R2')))
    ORDER BY review.priority, review.due_at, review.created_at LIMIT 200`
  ).bind(
    principal.id,
    principal.id,
    filters.reviewId ?? null,
    filters.reviewId ?? null,
    filters.dossierId ?? null,
    filters.dossierId ?? null,
    principal.id,
    principal.capabilities.has(DOSSIER_CAPABILITIES.deadlineConfirm) ? 1 : 0,
    principal.capabilities.has(DOSSIER_CAPABILITIES.draftReview) ? 1 : 0,
    principal.capabilities.has(DOSSIER_CAPABILITIES.review) ? 1 : 0,
    principal.id,
    principal.id,
    principal.id,
    principal.id,
    principal.id,
  ).all<Record<string, unknown>>();
  return rows.results.map((row) => ({
    id: row.id,
    dossierId: row.dossier_id,
    kind: row.review_kind,
    targetKind: row.target_kind,
    targetId: row.target_id,
    targetVersion: row.target_version,
    requiredReviewLevel: row.required_review_level,
    priority: row.priority,
    status: row.status,
    revision: row.revision,
    dossierRevision: row.dossier_revision,
    claimedBySelf: Boolean(row.self_claim_id),
    claimExpiresAt: row.self_claim_expires_at,
    dueAt: row.due_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }));
}

export async function staffReviewItem(
  db: D1Database,
  principal: StaffPrincipal,
  reviewId: string,
) {
  const rows = await staffReviewQueue(db, principal, { reviewId });
  const review = rows[0];
  if (!review) throw new DossierError("NOT_FOUND", "The review item was not found.", 404);
  if (review.targetKind !== PACKAGE_REVIEW_TARGET_KIND) return review;
  // A package review is only usable when the reviewer sees the original pages
  // and the proposed grouping side by side, so the detail read carries both.
  const documentPackage = await readPackageReview(db, {
    dossierId: String(review.dossierId),
    packageId: String(review.targetId),
  });
  return { ...review, documentPackage };
}
