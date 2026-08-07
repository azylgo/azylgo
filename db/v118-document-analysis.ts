import { env } from "cloudflare:workers";
import type { PortalUser } from "../lib/portal-auth";
import type { DocumentAnalysis } from "../lib/document-analysis";
import { PortalActionError } from "./portal";
import {
  completeV118DocumentAnalysis,
  ensureV118Schema,
  getV118DocumentForAnalysis,
} from "./v118";

type RuntimeEnv = CloudflareEnv & { DB?: D1Database };

function database() {
  const db = (env as RuntimeEnv).DB;
  if (!db) throw new PortalActionError("Baza AzylGo jest chwilowo niedostępna.", 503);
  return db;
}

export async function completeV118DocumentAnalysisSafely(
  user: PortalUser,
  documentId: string,
  extractedObjectKey: string,
  analysis: DocumentAnalysis,
  provider: string,
) {
  const document = await getV118DocumentForAnalysis(user, documentId);
  const db = database();
  await ensureV118Schema(db);
  await db.batch([
    db.prepare(
      `UPDATE v118_profile_observations SET superseded_at = CURRENT_TIMESTAMP
       WHERE profile_id = ? AND source_type = 'ocr' AND source_id = ? AND superseded_at IS NULL`,
    ).bind(document.profileId, document.id),
    db.prepare(
      `UPDATE v118_proceeding_candidates SET status = 'superseded', updated_at = CURRENT_TIMESTAMP
       WHERE profile_id = ? AND source_type = 'document' AND source_id = ? AND status != 'superseded'`,
    ).bind(document.profileId, document.id),
  ]);
  await completeV118DocumentAnalysis(
    user,
    document.id,
    extractedObjectKey,
    analysis,
    provider,
  );
}
