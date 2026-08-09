import {
  DETENTION_SESSION_EXPIRED_CODE,
  DETENTION_SESSION_NOT_ACTIVE_CODE,
  decideDetentionActivityPersistence,
  detentionLeaseExpiresAt,
  evaluateDetentionLease,
  type DetentionActivitySignal,
  type DetentionLeaseSnapshot,
} from "../lib/detention-session";
import type { PortalUser } from "../lib/portal-auth";
import { portalDb } from "./portal";

type LeaseRow = {
  auth_session_id: string;
  auth_user_id: string;
  status: DetentionLeaseSnapshot["status"];
  activated_at_ms: number;
  last_confirmed_activity_at_ms: number;
  expires_at_ms: number;
  last_event_sequence: number;
  last_event_kind: DetentionLeaseSnapshot["lastEventKind"];
  expired_at_ms: number | null;
  released_at_ms: number | null;
  updated_at_ms: number;
};

export class DetentionSessionStorageError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status = 409,
  ) {
    super(message);
    this.name = "DetentionSessionStorageError";
  }
}

let schemaReady = false;

export async function ensureDetentionSessionSchema() {
  if (schemaReady) return;
  await portalDb().batch([
    portalDb().prepare(`CREATE TABLE IF NOT EXISTS detention_session_leases (
      auth_session_id TEXT PRIMARY KEY,
      auth_user_id TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('active','expired','released')),
      activated_at_ms INTEGER NOT NULL,
      last_confirmed_activity_at_ms INTEGER NOT NULL,
      expires_at_ms INTEGER NOT NULL,
      last_event_sequence INTEGER NOT NULL DEFAULT 0,
      last_event_kind TEXT,
      expired_at_ms INTEGER,
      released_at_ms INTEGER,
      updated_at_ms INTEGER NOT NULL,
      CHECK (expires_at_ms = last_confirmed_activity_at_ms + 120000),
      CHECK (last_event_sequence >= 0),
      CHECK (
        last_event_kind IS NULL
        OR last_event_kind IN ('pointerdown','keydown','touchstart','input')
      )
    )`),
    portalDb().prepare(
      "CREATE INDEX IF NOT EXISTS detention_session_user_idx ON detention_session_leases(auth_user_id, status, updated_at_ms)",
    ),
    portalDb().prepare(
      "CREATE INDEX IF NOT EXISTS detention_session_expiry_idx ON detention_session_leases(status, expires_at_ms)",
    ),
  ]);
  schemaReady = true;
}

function mapLease(row: LeaseRow): DetentionLeaseSnapshot {
  return {
    authSessionId: row.auth_session_id,
    authUserId: row.auth_user_id,
    status: row.status,
    activatedAtMs: Number(row.activated_at_ms),
    lastConfirmedActivityAtMs: Number(row.last_confirmed_activity_at_ms),
    expiresAtMs: Number(row.expires_at_ms),
    lastEventSequence: Number(row.last_event_sequence),
    lastEventKind: row.last_event_kind,
    expiredAtMs: row.expired_at_ms === null ? null : Number(row.expired_at_ms),
    releasedAtMs: row.released_at_ms === null ? null : Number(row.released_at_ms),
    updatedAtMs: Number(row.updated_at_ms),
  };
}

async function readLease(authSessionId: string, authUserId: string) {
  await ensureDetentionSessionSchema();
  const row = await portalDb().prepare(`SELECT
    auth_session_id, auth_user_id, status, activated_at_ms,
    last_confirmed_activity_at_ms, expires_at_ms, last_event_sequence,
    last_event_kind, expired_at_ms, released_at_ms, updated_at_ms
    FROM detention_session_leases
    WHERE auth_session_id = ? AND auth_user_id = ?`
  ).bind(authSessionId, authUserId).first<LeaseRow>();
  return row ? mapLease(row) : null;
}

async function expireLease(
  authSessionId: string,
  authUserId: string,
  nowMs: number,
) {
  await portalDb().prepare(`UPDATE detention_session_leases
    SET status = 'expired', expired_at_ms = COALESCE(expired_at_ms, ?),
      updated_at_ms = ?
    WHERE auth_session_id = ? AND auth_user_id = ? AND status = 'active'
      AND expires_at_ms <= ?`
  ).bind(nowMs, nowMs, authSessionId, authUserId, nowMs).run();
}

export async function detentionAuthSessionExpired(
  authSessionId: string,
  authUserId: string,
  nowMs = Date.now(),
) {
  const lease = await readLease(authSessionId, authUserId);
  if (!lease) return false;
  if (evaluateDetentionLease(lease, nowMs).phase !== "expired") return false;
  await expireLease(authSessionId, authUserId, nowMs);
  return true;
}

export async function activateDetentionSession(
  user: PortalUser,
  nowMs = Date.now(),
) {
  await ensureDetentionSessionSchema();
  const existing = await readLease(user.authSessionId, user.authUserId);
  if (existing?.status === "active" || existing?.status === "expired") {
    return evaluateDetentionLease(existing, nowMs);
  }
  const expiresAtMs = detentionLeaseExpiresAt(nowMs);
  if (existing?.status === "released") {
    await portalDb().prepare(`UPDATE detention_session_leases SET
      status = 'active', activated_at_ms = ?,
      last_confirmed_activity_at_ms = ?, expires_at_ms = ?,
      last_event_sequence = 0, last_event_kind = NULL,
      expired_at_ms = NULL, released_at_ms = NULL, updated_at_ms = ?
      WHERE auth_session_id = ? AND auth_user_id = ? AND status = 'released'`
    ).bind(
      nowMs,
      nowMs,
      expiresAtMs,
      nowMs,
      user.authSessionId,
      user.authUserId,
    ).run();
  } else {
    await portalDb().prepare(`INSERT OR IGNORE INTO detention_session_leases
      (auth_session_id, auth_user_id, status, activated_at_ms,
       last_confirmed_activity_at_ms, expires_at_ms, updated_at_ms)
      VALUES (?, ?, 'active', ?, ?, ?, ?)`
    ).bind(
      user.authSessionId,
      user.authUserId,
      nowMs,
      nowMs,
      expiresAtMs,
      nowMs,
    ).run();
  }
  const current = await readLease(user.authSessionId, user.authUserId);
  if (!current) {
    throw new DetentionSessionStorageError(
      "DETENTION_SESSION_UNAVAILABLE",
      "The detention session could not be activated.",
      503,
    );
  }
  return evaluateDetentionLease(current, nowMs);
}

export async function releaseDetentionSession(
  user: PortalUser,
  nowMs = Date.now(),
) {
  await ensureDetentionSessionSchema();
  await portalDb().prepare(`UPDATE detention_session_leases
    SET status = 'released', released_at_ms = COALESCE(released_at_ms, ?),
      updated_at_ms = ?
    WHERE auth_session_id = ? AND auth_user_id = ? AND status = 'active'`
  ).bind(
    nowMs,
    nowMs,
    user.authSessionId,
    user.authUserId,
  ).run();
}

export async function synchronizeDetentionSession(
  user: PortalUser,
  location: "liberty" | "detention" | null,
  nowMs = Date.now(),
) {
  if (location === "detention") {
    return activateDetentionSession(user, nowMs);
  }
  if (location === "liberty") {
    await releaseDetentionSession(user, nowMs);
  }
  return null;
}

export async function detentionSessionMetadata(
  user: PortalUser,
  nowMs = Date.now(),
) {
  const lease = await readLease(user.authSessionId, user.authUserId);
  if (lease && evaluateDetentionLease(lease, nowMs).phase === "expired") {
    await expireLease(user.authSessionId, user.authUserId, nowMs);
  }
  return evaluateDetentionLease(lease, nowMs);
}

export async function confirmDetentionActivity(
  user: PortalUser,
  signal: DetentionActivitySignal,
  nowMs = Date.now(),
) {
  const lease = await readLease(user.authSessionId, user.authUserId);
  const decision = decideDetentionActivityPersistence(
    lease,
    signal.sequence,
    nowMs,
  );
  if (decision.kind === "not_active") {
    throw new DetentionSessionStorageError(
      DETENTION_SESSION_NOT_ACTIVE_CODE,
      "No detention session is active.",
      409,
    );
  }
  if (decision.kind === "expired") {
    await expireLease(user.authSessionId, user.authUserId, nowMs);
    throw new DetentionSessionStorageError(
      DETENTION_SESSION_EXPIRED_CODE,
      "The detention session expired.",
      401,
    );
  }
  if (decision.kind === "replayed") {
    throw new DetentionSessionStorageError(
      "DETENTION_ACTIVITY_REPLAYED",
      "The activity signal was already used.",
      409,
    );
  }
  if (decision.kind === "confirm") {
    const expiresAtMs = detentionLeaseExpiresAt(nowMs);
    const result = await portalDb().prepare(`UPDATE detention_session_leases
      SET last_confirmed_activity_at_ms = ?, expires_at_ms = ?,
        last_event_sequence = ?, last_event_kind = ?, updated_at_ms = ?
      WHERE auth_session_id = ? AND auth_user_id = ? AND status = 'active'
        AND expires_at_ms > ? AND last_event_sequence < ?`
    ).bind(
      nowMs,
      expiresAtMs,
      signal.sequence,
      signal.eventKind,
      nowMs,
      user.authSessionId,
      user.authUserId,
      nowMs,
      signal.sequence,
    ).run();
    if (!result.meta.changes) {
      const current = await readLease(user.authSessionId, user.authUserId);
      if (!current || evaluateDetentionLease(current, nowMs).phase === "expired") {
        await expireLease(user.authSessionId, user.authUserId, nowMs);
        throw new DetentionSessionStorageError(
          DETENTION_SESSION_EXPIRED_CODE,
          "The detention session expired.",
          401,
        );
      }
    }
  }
  const current = await readLease(user.authSessionId, user.authUserId);
  return {
    lease: evaluateDetentionLease(current, nowMs),
    retryAfterMs: decision.kind === "throttled"
      ? decision.retryAfterMs
      : null,
  };
}
