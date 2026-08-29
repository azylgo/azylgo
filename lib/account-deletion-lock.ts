export const ACCOUNT_DELETION_LOCKED_CODE = "ACCOUNT_DELETION_IN_PROGRESS";

export type AccountDeletionLockPhase = "preparing" | "portal_purged";

type TableNameRow = {
  name: string;
};

type AccountDeletionLockRow = {
  auth_user_id: string;
  phase: AccountDeletionLockPhase;
  operation_token: string;
  requested_at: string;
  updated_at: string;
  purge_not_before: string;
};

type ChangeResult = { meta?: { changes?: number } };

let activeSchemaDatabase: D1Database | null = null;
let activeSchemaBootstrap: Promise<void> | null = null;
let knownTableDatabase: D1Database | null = null;

async function prepareAccountDeletionLockSchema(db: D1Database) {
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS intake_account_deletion_locks (
      auth_user_id TEXT PRIMARY KEY,
      phase TEXT NOT NULL CHECK (phase IN ('preparing','portal_purged')),
      operation_token TEXT NOT NULL,
      requested_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      purge_not_before TEXT
    )`),
  ]);
  const columns = await db.prepare(
    "PRAGMA table_info(intake_account_deletion_locks)",
  ).all<{ name: string }>();
  if (!columns.results.some((column) => column.name === "purge_not_before")) {
    await db.prepare(
      "ALTER TABLE intake_account_deletion_locks "
      + "ADD COLUMN purge_not_before TEXT",
    ).run();
  }
  await db.batch([
    db.prepare(`UPDATE intake_account_deletion_locks
      SET purge_not_before = datetime(requested_at, '+16 minutes')
      WHERE purge_not_before IS NULL`),
    db.prepare(
      "CREATE INDEX IF NOT EXISTS intake_account_deletion_lock_due_idx "
      + "ON intake_account_deletion_locks(phase, purge_not_before)",
    ),
  ]);
  knownTableDatabase = db;
}

export function ensureAccountDeletionLockSchema(db: D1Database) {
  if (activeSchemaDatabase === db && activeSchemaBootstrap) return activeSchemaBootstrap;
  activeSchemaDatabase = db;
  const bootstrap = prepareAccountDeletionLockSchema(db);
  activeSchemaBootstrap = bootstrap.catch((error) => {
    if (activeSchemaDatabase === db) {
      activeSchemaDatabase = null;
      activeSchemaBootstrap = null;
    }
    throw error;
  });
  return activeSchemaBootstrap;
}

async function lockTableExists(db: D1Database) {
  if (knownTableDatabase === db) return true;
  const row = await db.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'table' "
    + "AND name = 'intake_account_deletion_locks'",
  ).first<TableNameRow>();
  const exists = Boolean(row);
  if (exists) knownTableDatabase = db;
  return exists;
}

export async function accountDeletionLocked(
  db: D1Database,
  authUserId: string,
) {
  if (!(await lockTableExists(db))) return false;
  const row = await db.prepare(`SELECT 1 AS present
    FROM intake_account_deletion_locks
    WHERE auth_user_id = ?
    LIMIT 1`).bind(authUserId).first<{ present: number }>();
  return Boolean(row);
}

export async function acquireAccountDeletionLock(
  db: D1Database,
  authUserId: string,
  nowIso: string,
  purgeNotBeforeIso: string,
  quiescenceStatements: D1PreparedStatement[] = [],
) {
  await ensureAccountDeletionLockSchema(db);
  const operationToken = crypto.randomUUID();
  const results = await db.batch([
    db.prepare(`INSERT OR IGNORE INTO intake_account_deletion_locks
      (auth_user_id, phase, operation_token, requested_at, updated_at, purge_not_before)
      VALUES (?, 'preparing', ?, ?, ?, ?)`).bind(
      authUserId,
      operationToken,
      nowIso,
      nowIso,
      purgeNotBeforeIso,
    ),
    ...quiescenceStatements,
  ]) as ChangeResult[];
  const lock = await db.prepare(`SELECT
      auth_user_id, phase, operation_token, requested_at, updated_at,
      purge_not_before
    FROM intake_account_deletion_locks
    WHERE auth_user_id = ?
    LIMIT 1`).bind(authUserId).first<AccountDeletionLockRow>();
  if (!lock) throw new Error("ACCOUNT_DELETION_LOCK_UNAVAILABLE");
  return {
    acquired: Number(results[0]?.meta?.changes ?? 0) > 0,
    authUserId: lock.auth_user_id,
    phase: lock.phase,
    operationToken: lock.operation_token,
    requestedAt: lock.requested_at,
    updatedAt: lock.updated_at,
    purgeNotBefore: lock.purge_not_before,
  };
}

export function accountDeletionPortalPurgedStatement(
  db: D1Database,
  authUserId: string,
  operationToken: string,
  nowIso: string,
) {
  return db.prepare(`UPDATE intake_account_deletion_locks
    SET phase = 'portal_purged', updated_at = ?
    WHERE auth_user_id = ?
      AND operation_token = ?
      AND phase = 'preparing'`).bind(
    nowIso,
    authUserId,
    operationToken,
  );
}

export function accountDeletionUnlockStatement(
  db: D1Database,
  authUserId: string,
) {
  return db.prepare(
    "DELETE FROM intake_account_deletion_locks "
    + "WHERE auth_user_id = ? AND phase = 'portal_purged'",
  ).bind(authUserId);
}

export async function accountDeletionLockRows(
  db: D1Database,
  updatedAtOrBefore: string,
  limit: number,
) {
  return db.prepare(`SELECT auth_user_id, phase, operation_token, requested_at,
      updated_at, purge_not_before
    FROM intake_account_deletion_locks
    WHERE phase = 'portal_purged'
      OR (
        phase = 'preparing'
        AND purge_not_before IS NOT NULL
        AND datetime(purge_not_before) <= datetime(?)
      )
    ORDER BY CASE WHEN phase = 'portal_purged' THEN 0 ELSE 1 END,
      purge_not_before, requested_at, auth_user_id
    LIMIT ?`).bind(updatedAtOrBefore, limit).all<AccountDeletionLockRow>();
}
