import { dossierDb } from "@/db/dossier/database";
import { readBoundedJson } from "@/lib/infra/contracts";
import { sha256Hex } from "@/lib/server/crypto/canonical";
import {
  readInternalServiceSecret,
  verifyInternalServiceRequest,
  type SecretBinding,
} from "@/lib/server/internal-service-auth";
import { env } from "cloudflare:workers";

export const dynamic = "force-dynamic";

const PRIVATE_HEADERS = {
  "cache-control": "private, no-store, max-age=0",
  "content-type": "application/json; charset=utf-8",
  "x-content-type-options": "nosniff",
} as const;

function problem(code: string, status: number) {
  return new Response(JSON.stringify({ code }), { status, headers: PRIVATE_HEADERS });
}

type InternalNotificationEnv = { INTERNAL_NOTIFICATION_HMAC_SECRET?: SecretBinding };

export async function POST(request: Request) {
  const url = new URL(request.url);
  if (url.hostname !== "azylgo.internal" || url.search !== "") return problem("NOT_FOUND", 404);
  try {
    const value = await readBoundedJson(request, 2_048);
    const secret = await readInternalServiceSecret(
      (env as unknown as InternalNotificationEnv).INTERNAL_NOTIFICATION_HMAC_SECRET,
    );
    if (!await verifyInternalServiceRequest(request, value, {
      service: "notifications",
      pathname: "/api/internal/notifications/complete",
      secret,
    })) return problem("NOT_FOUND", 404);
    if (!value || typeof value !== "object" || Array.isArray(value)) return problem("INVALID_REQUEST", 400);
    const record = value as Record<string, unknown>;
    if (Object.keys(record).length !== 4 || record.schemaVersion !== 1
      || typeof record.jobId !== "string" || !/^[A-Za-z0-9_-]{16,96}$/.test(record.jobId)
      || typeof record.deliveryToken !== "string" || !/^[A-Za-z0-9_-]{40,200}$/.test(record.deliveryToken)
      || (record.outcome !== "sent" && record.outcome !== "failed")) {
      return problem("INVALID_REQUEST", 400);
    }
    const tokenHash = await sha256Hex(record.deliveryToken);
    const db = dossierDb();
    const job = await db.prepare(`SELECT id, notification_id, attempt_count
      FROM dossier_notification_delivery_jobs
      WHERE id = ? AND status = 'sending' AND lease_owner = ?`
    ).bind(record.jobId, tokenHash).first<{
      id: string; notification_id: string; attempt_count: number;
    }>();
    if (!job) return problem("DELIVERY_LEASE_INVALID", 409);
    const terminal = record.outcome === "failed" && job.attempt_count >= 5;
    const status = record.outcome === "sent" ? "sent" : terminal ? "manual_required" : "queued";
    const results = await db.batch([
      db.prepare(`UPDATE dossier_notification_delivery_jobs
        SET status = ?, failure_code = ?, lease_owner = NULL, lease_expires_at = NULL,
            next_attempt_at = CASE WHEN ? = 'queued' THEN datetime('now', '+5 minutes') ELSE NULL END,
            sent_at = CASE WHEN ? = 'sent' THEN CURRENT_TIMESTAMP ELSE sent_at END,
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ? AND status = 'sending' AND lease_owner = ?`
      ).bind(
        status,
        record.outcome === "sent" ? "" : terminal ? "DELIVERY_RETRY_EXHAUSTED" : "DELIVERY_FAILED",
        status,
        status,
        job.id,
        tokenHash,
      ),
      db.prepare(`UPDATE dossier_notifications SET delivery_status = ?
        WHERE id = ? AND EXISTS (SELECT 1 FROM dossier_notification_delivery_jobs
          WHERE id = ? AND status = ?)`
      ).bind(
        record.outcome === "sent" ? "sent" : terminal ? "failed" : "queued",
        job.notification_id,
        job.id,
        status,
      ),
    ]);
    if (!Number(results[0]?.meta.changes ?? 0)) return problem("DELIVERY_LEASE_INVALID", 409);
    return new Response(null, { status: 204, headers: { "cache-control": "private, no-store" } });
  } catch {
    return problem("INVALID_REQUEST", 400);
  }
}
