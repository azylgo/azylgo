import { canonicalJson, opaqueId, sha256Hex } from "@/lib/server/crypto/dossier-envelope";
import { DossierError } from "./errors";
import type { DossierPrincipal, StoredIdempotentResponse } from "./types";

type IdempotencyRow = {
  id: string;
  request_hash: string;
  status: "pending" | "completed" | "failed";
  response_status: number | null;
  response_json: string | null;
  expires_at: string;
};

export async function runIdempotent<T>(input: {
  db: D1Database;
  principal: DossierPrincipal;
  operation: string;
  key: string;
  request: unknown;
  execute: () => Promise<{ status: number; data: T }>;
}): Promise<{ replayed: boolean; status: number; data: T }> {
  const requestHash = await sha256Hex(canonicalJson(input.request));
  const lookup = () => input.db.prepare(`SELECT id, request_hash, status,
      response_status, response_json, expires_at
    FROM dossier_api_idempotency
    WHERE actor_kind = ? AND actor_id = ? AND operation = ? AND idempotency_key = ?`
  ).bind(input.principal.kind, input.principal.id, input.operation, input.key).first<IdempotencyRow>();

  const replay = (row: IdempotencyRow): { replayed: boolean; status: number; data: T } => {
    if (row.request_hash !== requestHash) {
      throw new DossierError("IDEMPOTENCY_CONFLICT", "The idempotency key was used for another request.", 409);
    }
    if (row.status === "completed" && row.response_json && row.response_status) {
      let response: StoredIdempotentResponse;
      try {
        response = JSON.parse(row.response_json) as StoredIdempotentResponse;
      } catch {
        throw new DossierError("INTEGRITY_CHECK_FAILED", "The stored idempotent response is invalid.", 503);
      }
      return { replayed: true, status: response.status, data: response.data as T };
    }
    throw new DossierError(
      "IDEMPOTENCY_IN_PROGRESS",
      row.status === "pending" ? "The same command is already in progress." : "The previous command failed.",
      409,
      { retryable: row.status === "pending" },
    );
  };

  const existing = await lookup();
  if (existing) return replay(existing);
  const id = opaqueId("idem");
  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  const inserted = await input.db.prepare(`INSERT OR IGNORE INTO dossier_api_idempotency
      (id, actor_kind, actor_id, operation, idempotency_key, request_hash, expires_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).bind(
    id,
    input.principal.kind,
    input.principal.id,
    input.operation,
    input.key,
    requestHash,
    expiresAt,
  ).run();
  if (!Number(inserted.meta.changes ?? 0)) {
    const concurrent = await lookup();
    if (!concurrent) throw new DossierError("CONFLICT", "The command could not be reserved.", 409);
    return replay(concurrent);
  }

  try {
    const result = await input.execute();
    const responseJson = JSON.stringify({ status: result.status, data: result.data });
    await input.db.prepare(`UPDATE dossier_api_idempotency
      SET status = 'completed', response_status = ?, response_json = ?
      WHERE id = ? AND status = 'pending'`
    ).bind(result.status, responseJson, id).run();
    return { replayed: false, ...result };
  } catch (error) {
    await input.db.prepare(`UPDATE dossier_api_idempotency
      SET status = 'failed' WHERE id = ? AND status = 'pending'`
    ).bind(id).run();
    throw error;
  }
}

