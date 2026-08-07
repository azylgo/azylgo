import { env } from "cloudflare:workers";
import type { PortalUser } from "../lib/portal-auth";
import { PortalActionError } from "./portal";
import { decideV118Review, ensureV118Schema } from "./v118";

type RuntimeEnv = CloudflareEnv & { DB?: D1Database };

type ReviewRow = {
  profile_id: string;
  source_key: string;
  kind: string;
  payload_json: string;
};

function database() {
  const db = (env as RuntimeEnv).DB;
  if (!db) throw new PortalActionError("Baza AzylGo jest chwilowo niedostępna.", 503);
  return db;
}

function documentIdFromSource(sourceKey: string) {
  const match = /^document\.([a-zA-Z0-9-]{8,64})\.analysis$/.exec(sourceKey);
  return match?.[1] ?? null;
}

export async function decideV118ReviewWithEffects(
  user: PortalUser,
  reviewId: string,
  decision: "confirmed" | "rejected",
  note: string,
) {
  const db = database();
  await ensureV118Schema(db);
  const review = await db.prepare(
    "SELECT profile_id, source_key, kind, payload_json FROM v118_review_items WHERE id = ?",
  ).bind(reviewId).first<ReviewRow>();

  await decideV118Review(user, reviewId, decision, note);
  if (!review) return;

  const statements: D1PreparedStatement[] = [];
  const candidateStatus = decision;
  const verificationStatus = decision;
  const documentId = documentIdFromSource(review.source_key);

  if (documentId) {
    statements.push(
      db.prepare(
        `UPDATE v118_proceeding_candidates SET status = ?, updated_at = CURRENT_TIMESTAMP
         WHERE profile_id = ? AND source_type = 'document' AND source_id = ? AND status = 'candidate'`,
      ).bind(candidateStatus, review.profile_id, documentId),
      db.prepare(
        `UPDATE v118_profile_observations SET verification_status = ?
         WHERE profile_id = ? AND source_type = 'ocr' AND source_id = ? AND superseded_at IS NULL`,
      ).bind(verificationStatus, review.profile_id, documentId),
    );
  } else if (review.kind === "case_reconstruction") {
    statements.push(db.prepare(
      `UPDATE v118_proceeding_candidates SET status = ?, updated_at = CURRENT_TIMESTAMP
       WHERE profile_id = ? AND source_type = 'onboarding' AND status = 'candidate'`,
    ).bind(candidateStatus, review.profile_id));
  } else if (review.kind === "supplemental_reconstruction") {
    statements.push(
      db.prepare(
        `UPDATE v118_proceeding_candidates SET status = ?, updated_at = CURRENT_TIMESTAMP
         WHERE profile_id = ? AND source_type = 'onboarding' AND status = 'candidate'
           AND candidate_key IN (
             'detention:reported_details',
             'return_or_transfer:reported_decision',
             'protection_intent_not_registered:details_reported'
           )`,
      ).bind(candidateStatus, review.profile_id),
      db.prepare(
        `UPDATE v118_profile_observations SET verification_status = ?
         WHERE profile_id = ? AND source_type = 'user' AND superseded_at IS NULL
           AND (
             observation_key LIKE 'detention.%'
             OR observation_key LIKE 'return.%'
             OR observation_key LIKE 'protection.intent_%'
             OR observation_key = 'supplemental.additional_details'
           )`,
      ).bind(verificationStatus, review.profile_id),
    );
  } else if (review.kind === "document_bundle") {
    try {
      const payload = JSON.parse(review.payload_json) as { bundleId?: unknown };
      if (typeof payload.bundleId === "string" && /^[a-zA-Z0-9-]{8,64}$/.test(payload.bundleId)) {
        statements.push(db.prepare(
          `UPDATE v118_document_bundles SET status = ?, updated_at = CURRENT_TIMESTAMP
           WHERE id = ? AND profile_id = ? AND deleted_at IS NULL`,
        ).bind(decision === "confirmed" ? "confirmed" : "needs_review", payload.bundleId, review.profile_id));
      }
    } catch {
      // A malformed historical payload cannot broaden the review effect.
    }
  }

  if (statements.length) await db.batch(statements);
}
