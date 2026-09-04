import { dossierDb } from "@/db/dossier/database";
import { parseOpaqueJobMessage, readBoundedJson } from "@/lib/infra/contracts";
import { sha256Hex } from "@/lib/server/crypto/canonical";
import { resolveAzylGoLocale } from "@/lib/azylgo-locale";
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
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
} as const;

function problem(code: string, status: number) {
  return new Response(JSON.stringify({ code }), { status, headers: PRIVATE_HEADERS });
}

function internalRequest(request: Request) {
  const url = new URL(request.url);
  return url.hostname === "azylgo.internal" && url.search === "";
}

type InternalNotificationEnv = { INTERNAL_NOTIFICATION_HMAC_SECRET?: SecretBinding };

export async function POST(request: Request) {
  if (!internalRequest(request)) return problem("NOT_FOUND", 404);
  try {
    const rawPayload = await readBoundedJson(request, 1_024);
    const secret = await readInternalServiceSecret(
      (env as unknown as InternalNotificationEnv).INTERNAL_NOTIFICATION_HMAC_SECRET,
    );
    if (!await verifyInternalServiceRequest(request, rawPayload, {
      service: "notifications",
      pathname: "/api/internal/notifications/resolve",
      secret,
    })) return problem("NOT_FOUND", 404);
    const payload = parseOpaqueJobMessage(rawPayload);
    const db = dossierDb();
    const current = await db.prepare(`SELECT status, attempt_count FROM dossier_notification_delivery_jobs
      WHERE id = ?`
    ).bind(payload.jobId).first<{ status: string; attempt_count: number }>();
    if (!current) return problem("NOT_FOUND", 404);
    if (["sent", "manual_required", "cancelled"].includes(current.status)) {
      return new Response(null, { status: 204, headers: { "cache-control": "private, no-store" } });
    }
    if (current.attempt_count >= 5) {
      await db.prepare(`UPDATE dossier_notification_delivery_jobs
        SET status = 'manual_required', failure_code = 'DELIVERY_RETRY_EXHAUSTED',
            lease_owner = NULL, lease_expires_at = NULL, updated_at = CURRENT_TIMESTAMP
        WHERE id = ? AND status <> 'sent'`
      ).bind(payload.jobId).run();
      return new Response(null, { status: 204, headers: { "cache-control": "private, no-store" } });
    }
    const deliveryToken = `${crypto.randomUUID()}${crypto.randomUUID()}`.replaceAll("-", "");
    const tokenHash = await sha256Hex(deliveryToken);
    const leaseExpiresAt = new Date(Date.now() + 2 * 60 * 1_000).toISOString();
    const claimed = await db.prepare(`UPDATE dossier_notification_delivery_jobs
      SET status = 'sending', attempt_count = attempt_count + 1,
          lease_owner = ?, lease_expires_at = ?, updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND attempt_count < 5
        AND (status = 'queued' OR (status = 'sending' AND lease_expires_at <= ?))
        AND (next_attempt_at IS NULL OR next_attempt_at <= ?)`
    ).bind(tokenHash, leaseExpiresAt, payload.jobId, new Date().toISOString(), new Date().toISOString()).run();
    if (!Number(claimed.meta.changes ?? 0)) return problem("DELIVERY_BUSY", 409);
    const row = await db.prepare(`SELECT job.id, job.template_key, account.email,
        COALESCE(preference.language_tag, 'pl') AS language_tag
      FROM dossier_notification_delivery_jobs job
      JOIN accounts account ON account.id = job.account_id
      LEFT JOIN dossier_account_preferences preference ON preference.account_id = job.account_id
      WHERE job.id = ? AND job.status = 'sending' AND job.lease_owner = ?`
    ).bind(payload.jobId, tokenHash).first<{
      id: string; template_key: string; email: string; language_tag: string;
    }>();
    if (!row) return problem("DELIVERY_BUSY", 409);
    return new Response(JSON.stringify({
      classification: "generic",
      from: "no-reply@auth.azylgo.pl",
      recipient: row.email,
      template: row.template_key,
      locale: resolveAzylGoLocale(row.language_tag),
      deliveryToken,
    }), { status: 200, headers: PRIVATE_HEADERS });
  } catch {
    return problem("INVALID_REQUEST", 400);
  }
}
