import {
  accountDeletionLockRows,
  accountDeletionPortalPurgedStatement,
  accountDeletionUnlockStatement,
  acquireAccountDeletionLock,
  ensureAccountDeletionLockSchema,
} from "./account-deletion-lock";
import {
  ensureIntakeDocumentSchema,
} from "../db/intake-documents-bootstrap";
import { ensureIntakeProcessingSchema } from "../db/intake-processing-bootstrap";
import { ensureIntakeR1Schema } from "../db/intake-r1";
import { ensurePortalSchema } from "../db/portal";

const DAY_MS = 24 * 60 * 60 * 1000;
const UNVERIFIED_RETENTION_DAYS = 7;
const INACTIVE_INTAKE_RETENTION_DAYS = 30;
const MULTIPART_RETENTION_HOURS = 24;
const CONTENT_FREE_AUDIT_MONTHS = 24;
export const ACCOUNT_DELETION_QUIESCENCE_MS = 16 * 60 * 1000;

export const INTAKE_RETENTION_ERROR_CODES = {
  scopeUnavailable: "ACCOUNT_DELETION_SCOPE_UNAVAILABLE",
  storageUnavailable: "ACCOUNT_DELETION_STORAGE_UNAVAILABLE",
  databaseUnavailable: "ACCOUNT_DELETION_DATABASE_UNAVAILABLE",
  unverifiedDeleteFailed: "UNVERIFIED_ACCOUNT_DELETE_FAILED",
} as const;

export type IntakeRetentionErrorCode =
  (typeof INTAKE_RETENTION_ERROR_CODES)[keyof typeof INTAKE_RETENTION_ERROR_CODES];

export class IntakeRetentionError extends Error {
  constructor(
    readonly code: IntakeRetentionErrorCode,
    readonly status: number,
  ) {
    super(code);
    this.name = "IntakeRetentionError";
  }
}

export type IntakeRetentionBindings = {
  db: D1Database;
  bucket: R2Bucket | null;
};

export type IntakeRetentionSummary = {
  orphanedAccountDeletions: number;
  unverifiedAccounts: number;
  inactiveIntakes: number;
  multipartUploads: number;
  removedDocuments: number;
  malwareObjects: number;
  expiredAuditEvents: number;
};

type RetentionEventKind =
  | "account_deleted"
  | "unverified_account_deleted"
  | "inactive_intake_purged"
  | "multipart_aborted"
  | "document_purged"
  | "malware_purged";

type PortalAccountRow = {
  id: string;
  email: string;
};

type StoredResource = {
  objectKey: string;
  uploadId: string | null;
};

type ForeignKeyRow = {
  table: string;
  from: string;
  to: string;
};

type TableNameRow = {
  name: string;
};

type ColumnRow = {
  name: string;
};

type ChangeResult = {
  meta?: { changes?: number };
};

const ACCOUNT_REFERENCE_DELETE_ALLOWLIST = new Set([
  "account_notifications",
  "account_roles",
  "audit_events",
  "code_lookup_attempts",
  "intake_document_cases",
  "intake_document_files",
  "intake_document_packages",
  "intake_r1_drafts",
  "intake_r1_revisions",
  "intake_tztc_captures",
  "processing_jobs",
  "representative_profiles",
  "user_preferences",
]);

const DROP_DOCUMENT_DELETE_GUARDS = [
  "DROP TRIGGER IF EXISTS intake_document_submitted_package_delete_guard",
  "DROP TRIGGER IF EXISTS intake_document_submitted_file_delete_guard",
] as const;

const CREATE_DOCUMENT_DELETE_GUARDS = [
  `CREATE TRIGGER IF NOT EXISTS intake_document_submitted_package_delete_guard
    BEFORE DELETE ON intake_document_packages
    WHEN OLD.status = 'submitted'
    BEGIN
      SELECT RAISE(ABORT, 'submitted package is immutable');
    END`,
  `CREATE TRIGGER IF NOT EXISTS intake_document_submitted_file_delete_guard
    BEFORE DELETE ON intake_document_files
    WHEN EXISTS (
      SELECT 1 FROM intake_document_packages p
      WHERE p.id = OLD.package_id AND p.status = 'submitted'
    )
    BEGIN
      SELECT RAISE(ABORT, 'submitted package membership is immutable');
    END`,
] as const;

function validDate(value: Date) {
  if (!Number.isFinite(value.getTime())) {
    throw new IntakeRetentionError(
      INTAKE_RETENTION_ERROR_CODES.databaseUnavailable,
      503,
    );
  }
  return value;
}

function subtract(value: Date, milliseconds: number) {
  return new Date(value.getTime() - milliseconds).toISOString();
}

function addUtcMonths(value: Date, months: number) {
  const result = new Date(value.getTime());
  result.setUTCMonth(result.getUTCMonth() + months);
  return result.toISOString();
}

export function intakeRetentionCutoffs(now = new Date()) {
  validDate(now);
  return {
    now: now.toISOString(),
    unverified: subtract(now, UNVERIFIED_RETENTION_DAYS * DAY_MS),
    inactiveIntake: subtract(now, INACTIVE_INTAKE_RETENTION_DAYS * DAY_MS),
    multipart: subtract(now, MULTIPART_RETENTION_HOURS * 60 * 60 * 1000),
  };
}

export function authRetentionTimestampIsDue(
  value: string | number,
  cutoff = new Date(),
) {
  validDate(cutoff);
  const timestamp = typeof value === "number" ? value : Date.parse(value);
  return Number.isFinite(timestamp) && timestamp <= cutoff.getTime();
}

function boundedLimit(value: number | undefined) {
  if (!Number.isFinite(value)) return 25;
  return Math.max(1, Math.min(50, Math.trunc(value ?? 25)));
}

function changed(result: ChangeResult | undefined) {
  return Number(result?.meta?.changes ?? 0);
}

function safeIdentifier(value: string) {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(value)) {
    throw new IntakeRetentionError(
      INTAKE_RETENTION_ERROR_CODES.databaseUnavailable,
      503,
    );
  }
  return '"' + value + '"';
}

async function tableExists(db: D1Database, name: string) {
  const row = await db.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?",
  ).bind(name).first<TableNameRow>();
  return Boolean(row);
}

async function tableColumns(db: D1Database, name: string) {
  if (!(await tableExists(db, name))) return new Set<string>();
  const rows = await db.prepare(
    "PRAGMA table_info(" + safeIdentifier(name) + ")",
  ).all<ColumnRow>();
  return new Set(rows.results.map((row) => row.name));
}

export async function ensureIntakeRetentionSchema(db: D1Database) {
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS intake_retention_events (
      id TEXT PRIMARY KEY,
      event_kind TEXT NOT NULL CHECK (event_kind IN (
        'account_deleted',
        'unverified_account_deleted',
        'inactive_intake_purged',
        'multipart_aborted',
        'document_purged',
        'malware_purged'
      )),
      occurred_at TEXT NOT NULL,
      expires_at TEXT NOT NULL
    )`),
    db.prepare(
      "CREATE INDEX IF NOT EXISTS intake_retention_event_expiry_idx "
      + "ON intake_retention_events(expires_at)",
    ),
  ]);
  await ensureAccountDeletionLockSchema(db);
}

async function ensureCurrentIntakeStorage(db: D1Database) {
  await ensurePortalSchema();
  await ensureIntakeR1Schema(db);
  await ensureIntakeDocumentSchema();
  await ensureIntakeProcessingSchema();
  await ensureIntakeRetentionSchema(db);
}

function retentionEventStatement(
  db: D1Database,
  eventKind: RetentionEventKind,
  now: Date,
) {
  return db.prepare(`INSERT INTO intake_retention_events
    (id, event_kind, occurred_at, expires_at) VALUES (?, ?, ?, ?)`).bind(
    crypto.randomUUID(),
    eventKind,
    now.toISOString(),
    addUtcMonths(now, CONTENT_FREE_AUDIT_MONTHS),
  );
}

function conditionalAccountDeletionEventStatement(
  db: D1Database,
  authUserId: string,
  now: Date,
) {
  return db.prepare(`INSERT INTO intake_retention_events
    (id, event_kind, occurred_at, expires_at)
    SELECT ?, 'account_deleted', ?, ?
    WHERE EXISTS (
      SELECT 1 FROM intake_account_deletion_locks
      WHERE auth_user_id = ?
        AND phase = 'portal_purged'
    )
      AND NOT EXISTS (
        SELECT 1 FROM "user" WHERE id = ?
      )`).bind(
    crypto.randomUUID(),
    now.toISOString(),
    addUtcMonths(now, CONTENT_FREE_AUDIT_MONTHS),
    authUserId,
    authUserId,
  );
}

function isMissingR2Resource(error: unknown) {
  if (!error || typeof error !== "object") return false;
  const candidate = error as {
    status?: unknown;
    code?: unknown;
    name?: unknown;
    message?: unknown;
  };
  if (candidate.status === 404) return true;
  const code = String(candidate.code ?? candidate.name ?? "").toUpperCase();
  if (
    code === "404"
    || code === "NOT_FOUND"
    || code === "NO_SUCH_UPLOAD"
    || code === "NOSUCHUPLOAD"
  ) {
    return true;
  }
  const message = String(candidate.message ?? "").toLowerCase();
  return message.includes("no such upload")
    || message.includes("not found")
    || message.includes("does not exist");
}

async function deleteR2Resources(
  bucket: R2Bucket | null,
  resources: readonly StoredResource[],
) {
  const unique = new Map<string, StoredResource>();
  for (const resource of resources) {
    if (!resource.objectKey) continue;
    const key = resource.objectKey + "\n" + (resource.uploadId ?? "");
    unique.set(key, resource);
  }
  if (!unique.size) return;
  if (!bucket) {
    throw new IntakeRetentionError(
      INTAKE_RETENTION_ERROR_CODES.storageUnavailable,
      503,
    );
  }

  for (const resource of unique.values()) {
    if (!resource.uploadId) continue;
    try {
      await bucket
        .resumeMultipartUpload(resource.objectKey, resource.uploadId)
        .abort();
    } catch (error) {
      if (!isMissingR2Resource(error)) {
        throw new IntakeRetentionError(
          INTAKE_RETENTION_ERROR_CODES.storageUnavailable,
          503,
        );
      }
    }
  }

  const objectKeys = [...new Set(
    [...unique.values()].map((resource) => resource.objectKey),
  )];
  for (let index = 0; index < objectKeys.length; index += 100) {
    try {
      await bucket.delete(objectKeys.slice(index, index + 100));
    } catch {
      throw new IntakeRetentionError(
        INTAKE_RETENTION_ERROR_CODES.storageUnavailable,
        503,
      );
    }
  }
}

export async function runFailClosedR2ThenDatabase(
  purgeR2: () => Promise<void>,
  purgeDatabase: () => Promise<void>,
) {
  await purgeR2();
  await purgeDatabase();
}

async function accountResources(db: D1Database, accountId: string) {
  const files = await db.prepare(`SELECT object_key, r2_upload_id
    FROM intake_document_files WHERE account_id = ?`).bind(accountId).all<{
      object_key: string;
      r2_upload_id: string | null;
    }>();
  const processing = await db.prepare(`SELECT source_object_key
    FROM processing_jobs WHERE account_id = ?`).bind(accountId).all<{
      source_object_key: string;
    }>();
  let captures: Array<{ object_key: string; r2_upload_id: string | null }> = [];
  if (await tableExists(db, "intake_tztc_captures")) {
    const columns = await tableColumns(db, "intake_tztc_captures");
    if (
      !columns.has("account_id")
      || !columns.has("object_key")
      || !columns.has("r2_upload_id")
    ) {
      throw new IntakeRetentionError(
        INTAKE_RETENTION_ERROR_CODES.scopeUnavailable,
        409,
      );
    }
    const rows = await db.prepare(`SELECT object_key, r2_upload_id
      FROM intake_tztc_captures
      WHERE account_id = ?`).bind(accountId).all<{
        object_key: string;
        r2_upload_id: string | null;
      }>();
    captures = rows.results;
  }

  // The current OCR processor persists no R2 derivatives. Its normalized files,
  // page rasters, and raw OCR output are ephemeral container scratch data. Both
  // INTAKE_DOCUMENT and future TZTC_CAPTURE source keys are covered here.
  return [
    ...files.results.map((row) => ({
      objectKey: row.object_key,
      uploadId: row.r2_upload_id,
    })),
    ...processing.results.map((row) => ({
      objectKey: row.source_object_key,
      uploadId: null,
    })),
    ...captures.map((row) => ({
      objectKey: row.object_key,
      uploadId: row.r2_upload_id,
    })),
  ];
}

async function assertVerifiedSelfDeletionScope(
  db: D1Database,
  accountId: string,
) {
  const privileged = await db.prepare(`SELECT 1 AS present
    FROM account_roles
    WHERE account_id = ?
      AND role IN ('helper','volunteer','lawyer','organization_staff','system_admin')
    LIMIT 1`).bind(accountId).first<{ present: number }>();
  if (privileged) {
    throw new IntakeRetentionError(
      INTAKE_RETENTION_ERROR_CODES.scopeUnavailable,
      409,
    );
  }

  const linkedGrant = await db.prepare(`SELECT 1 AS present
    FROM profile_access_grants
    WHERE representative_id IN (
      SELECT id FROM representative_profiles WHERE account_id = ?
    )
    LIMIT 1`).bind(accountId).first<{ present: number }>();
  if (linkedGrant) {
    throw new IntakeRetentionError(
      INTAKE_RETENTION_ERROR_CODES.scopeUnavailable,
      409,
    );
  }

  const tables = await db.prepare(`SELECT name FROM sqlite_master
    WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`).all<TableNameRow>();
  for (const row of tables.results) {
    if (row.name === "accounts" || ACCOUNT_REFERENCE_DELETE_ALLOWLIST.has(row.name)) {
      continue;
    }
    const foreignKeys = await db.prepare(
      "PRAGMA foreign_key_list(" + safeIdentifier(row.name) + ")",
    ).all<ForeignKeyRow>();
    for (const key of foreignKeys.results) {
      if (key.table !== "accounts" || key.to !== "id") continue;
      const found = await db.prepare(
        "SELECT 1 AS present FROM " + safeIdentifier(row.name)
        + " WHERE " + safeIdentifier(key.from) + " = ? LIMIT 1",
      ).bind(accountId).first<{ present: number }>();
      if (found) {
        throw new IntakeRetentionError(
          INTAKE_RETENTION_ERROR_CODES.scopeUnavailable,
          409,
        );
      }
    }
  }
}

async function preferenceDeletionStatements(
  db: D1Database,
  accountId: string,
  authUserId: string,
) {
  const columns = await tableColumns(db, "user_preferences");
  if (!columns.size) return [] as D1PreparedStatement[];

  const predicates: string[] = [];
  const bindings: string[] = [];
  if (columns.has("account_id")) {
    predicates.push("account_id = ?");
    bindings.push(accountId);
  }
  if (columns.has("auth_user_id")) {
    predicates.push("auth_user_id = ?");
    bindings.push(authUserId);
  }
  if (columns.has("user_id")) {
    predicates.push("user_id = ?");
    bindings.push(authUserId);
  }
  if (!predicates.length) {
    throw new IntakeRetentionError(
      INTAKE_RETENTION_ERROR_CODES.scopeUnavailable,
      409,
    );
  }
  return [
    db.prepare(
      "DELETE FROM user_preferences WHERE " + predicates.join(" OR "),
    ).bind(...bindings),
  ];
}

async function exactVerificationDeletionStatements(
  db: D1Database,
  authUserId: string,
  email: string,
) {
  if (!(await tableExists(db, "verification"))) {
    return [] as D1PreparedStatement[];
  }
  const normalizedEmail = email.trim().toLowerCase();
  if (!normalizedEmail) {
    return [
      db.prepare('DELETE FROM "verification" WHERE value = ?').bind(authUserId),
    ];
  }
  return [
    db.prepare(`DELETE FROM "verification"
      WHERE value = ?
        OR identifier = ? COLLATE NOCASE`).bind(
      authUserId,
      normalizedEmail,
    ),
  ];
}

async function accountDeletionQuiescenceStatements(input: {
  db: D1Database;
  accountId: string | null;
  authUserId: string;
  authEmail: string;
}) {
  const statements = await exactVerificationDeletionStatements(
    input.db,
    input.authUserId,
    input.authEmail,
  );
  if (input.accountId) {
    statements.push(
      input.db.prepare(`UPDATE processing_runs
        SET status = 'CANCELLED',
          failure_code = 'SOURCE_WITHDRAWN',
          finished_at = COALESCE(finished_at, CURRENT_TIMESTAMP)
        WHERE status = 'STARTED'
          AND job_id IN (
            SELECT id FROM processing_jobs WHERE account_id = ?
          )`).bind(input.accountId),
      input.db.prepare(`UPDATE processing_jobs
        SET status = 'CANCELLED',
          failure_code = 'SOURCE_WITHDRAWN',
          wake_status = 'ACKNOWLEDGED',
          current_run_id = NULL,
          lease_expires_at = NULL,
          completed_at = COALESCE(completed_at, CURRENT_TIMESTAMP),
          updated_at = CURRENT_TIMESTAMP
        WHERE account_id = ?
          AND status IN ('QUEUED','PROCESSING')`).bind(input.accountId),
    );
  }
  if (await tableExists(input.db, "session")) {
    statements.push(
      input.db.prepare('DELETE FROM "session" WHERE userId = ?').bind(
        input.authUserId,
      ),
    );
  }
  if (await tableExists(input.db, "detention_session_leases")) {
    statements.push(
      input.db.prepare(
        "DELETE FROM detention_session_leases WHERE auth_user_id = ?",
      ).bind(input.authUserId),
    );
  }
  return statements;
}

async function tztcCaptureDeletionStatements(
  db: D1Database,
  accountId: string,
) {
  if (!(await tableExists(db, "intake_tztc_captures"))) {
    return [] as D1PreparedStatement[];
  }
  return [
    db.prepare(
      "DELETE FROM intake_tztc_captures WHERE account_id = ?",
    ).bind(accountId),
  ];
}

function accountProcessingDeletionStatements(
  db: D1Database,
  accountId: string,
) {
  return [
    db.prepare(`DELETE FROM machine_extractions WHERE job_id IN (
      SELECT id FROM processing_jobs WHERE account_id = ?
    )`).bind(accountId),
    db.prepare(`DELETE FROM document_pages WHERE job_id IN (
      SELECT id FROM processing_jobs WHERE account_id = ?
    )`).bind(accountId),
    db.prepare(`DELETE FROM processing_runs WHERE job_id IN (
      SELECT id FROM processing_jobs WHERE account_id = ?
    )`).bind(accountId),
    db.prepare("DELETE FROM processing_jobs WHERE account_id = ?").bind(accountId),
  ];
}

function accountDocumentDeletionStatements(
  db: D1Database,
  accountId: string,
) {
  return [
    db.prepare(`DELETE FROM intake_document_deletion_queue WHERE file_id IN (
      SELECT id FROM intake_document_files WHERE account_id = ?
    )`).bind(accountId),
    db.prepare(`DELETE FROM intake_document_tombstones WHERE file_id IN (
      SELECT id FROM intake_document_files WHERE account_id = ?
    )`).bind(accountId),
    db.prepare(`DELETE FROM intake_document_upload_parts WHERE file_id IN (
      SELECT id FROM intake_document_files WHERE account_id = ?
    )`).bind(accountId),
    db.prepare("DELETE FROM intake_document_files WHERE account_id = ?").bind(accountId),
    db.prepare("DELETE FROM intake_document_packages WHERE account_id = ?").bind(accountId),
    db.prepare("DELETE FROM intake_document_cases WHERE account_id = ?").bind(accountId),
  ];
}

function accountIntakeDeletionStatements(
  db: D1Database,
  accountId: string,
) {
  return [
    db.prepare(`DELETE FROM intake_r1_pii_migrations WHERE draft_id IN (
      SELECT id FROM intake_r1_drafts WHERE account_id = ?
    )`).bind(accountId),
    db.prepare(`DELETE FROM intake_r1_citizenships WHERE draft_id IN (
      SELECT id FROM intake_r1_drafts WHERE account_id = ?
    )`).bind(accountId),
    db.prepare("DELETE FROM intake_r1_revisions WHERE account_id = ?").bind(accountId),
    db.prepare("DELETE FROM intake_r1_drafts WHERE account_id = ?").bind(accountId),
  ];
}

async function purgePortalAccount(
  db: D1Database,
  account: PortalAccountRow,
  authUserId: string,
  authEmail: string,
  operationToken: string,
  now: Date,
) {
  const statements: D1PreparedStatement[] = [
    ...DROP_DOCUMENT_DELETE_GUARDS.map((sql) => db.prepare(sql)),
    ...accountProcessingDeletionStatements(db, account.id),
    ...accountDocumentDeletionStatements(db, account.id),
    ...(await tztcCaptureDeletionStatements(db, account.id)),
    ...accountIntakeDeletionStatements(db, account.id),
    ...(await preferenceDeletionStatements(db, account.id, authUserId)),
    ...(await exactVerificationDeletionStatements(db, authUserId, authEmail)),
  ];

  if (await tableExists(db, "detention_session_leases")) {
    statements.push(
      db.prepare(
        "DELETE FROM detention_session_leases WHERE auth_user_id = ?",
      ).bind(authUserId),
    );
  }

  statements.push(
    db.prepare(
      "DELETE FROM profile_email_access WHERE email = ? COLLATE NOCASE",
    ).bind(account.email),
    db.prepare("DELETE FROM account_notifications WHERE account_id = ?").bind(account.id),
    db.prepare("DELETE FROM audit_events WHERE actor_account_id = ?").bind(account.id),
    db.prepare("DELETE FROM code_lookup_attempts WHERE account_id = ?").bind(account.id),
    db.prepare("DELETE FROM account_roles WHERE account_id = ?").bind(account.id),
    db.prepare("DELETE FROM representative_profiles WHERE account_id = ?").bind(account.id),
    db.prepare("DELETE FROM accounts WHERE id = ? AND auth_user_id = ?").bind(
      account.id,
      authUserId,
    ),
    ...CREATE_DOCUMENT_DELETE_GUARDS.map((sql) => db.prepare(sql)),
    accountDeletionPortalPurgedStatement(
      db,
      authUserId,
      operationToken,
      now.toISOString(),
    ),
  );

  try {
    const results = await db.batch(statements);
    if (!changed(results.at(-1))) throw new Error("ACCOUNT_DELETION_LOCK_LOST");
  } catch {
    throw new IntakeRetentionError(
      INTAKE_RETENTION_ERROR_CODES.databaseUnavailable,
      503,
    );
  }
}

async function markPortalPurgedWithoutAccount(input: {
  db: D1Database;
  authUserId: string;
  authEmail: string;
  operationToken: string;
  now: Date;
}) {
  const statements: D1PreparedStatement[] = [
    ...(await exactVerificationDeletionStatements(
      input.db,
      input.authUserId,
      input.authEmail,
    )),
  ];
  if (await tableExists(input.db, "detention_session_leases")) {
    statements.push(input.db.prepare(
      "DELETE FROM detention_session_leases WHERE auth_user_id = ?",
    ).bind(input.authUserId));
  }
  statements.push(accountDeletionPortalPurgedStatement(
    input.db,
    input.authUserId,
    input.operationToken,
    input.now.toISOString(),
  ));
  try {
    const results = await input.db.batch(statements);
    if (!changed(results.at(-1))) throw new Error("ACCOUNT_DELETION_LOCK_LOST");
  } catch {
    throw new IntakeRetentionError(
      INTAKE_RETENTION_ERROR_CODES.databaseUnavailable,
      503,
    );
  }
}

export async function deleteVerifiedSelfAccountData(input: {
  authUserId: string;
  authEmail: string;
  emailVerified: boolean;
  bindings: IntakeRetentionBindings;
  now?: Date;
}) {
  const now = validDate(input.now ?? new Date());
  const purgeNotBefore = new Date(now.getTime() + ACCOUNT_DELETION_QUIESCENCE_MS);
  if (!input.emailVerified) {
    throw new IntakeRetentionError(
      INTAKE_RETENTION_ERROR_CODES.scopeUnavailable,
      409,
    );
  }

  await ensureCurrentIntakeStorage(input.bindings.db);
  const account = await input.bindings.db.prepare(`SELECT id, email
    FROM accounts WHERE auth_user_id = ? LIMIT 1`).bind(
    input.authUserId,
  ).first<PortalAccountRow>();

  if (account) {
    await assertVerifiedSelfDeletionScope(input.bindings.db, account.id);
  }

  const quiescence = await accountDeletionQuiescenceStatements({
    db: input.bindings.db,
    accountId: account?.id ?? null,
    authUserId: input.authUserId,
    authEmail: input.authEmail,
  });
  let lock: Awaited<ReturnType<typeof acquireAccountDeletionLock>>;
  try {
    lock = await acquireAccountDeletionLock(
      input.bindings.db,
      input.authUserId,
      now.toISOString(),
      purgeNotBefore.toISOString(),
      quiescence,
    );
  } catch {
    throw new IntakeRetentionError(
      INTAKE_RETENTION_ERROR_CODES.databaseUnavailable,
      503,
    );
  }

  // This immediate sweep aborts active multipart uploads and removes objects
  // already present. A direct PUT authorized before the lock can still arrive
  // later, so rows and the auth user deliberately remain until the internal
  // reconciler performs a fresh sweep after the 16-minute quiescence window.
  if (account && lock.phase === "preparing") {
    try {
      const resources = await accountResources(input.bindings.db, account.id);
      await deleteR2Resources(input.bindings.bucket, resources);
    } catch {
      // The durable lock remains. The due reconciler repeats enumeration,
      // multipart aborts, and object deletion before any D1/auth purge.
    }
  }
  return {
    deletionPending: true as const,
    purgeNotBefore: lock.purgeNotBefore,
  };
}

export async function deleteUnverifiedAuthAccountRecord(input: {
  db: D1Database;
  authUserId: string;
  createdAtOrBefore: string;
  now?: Date;
}) {
  const now = validDate(input.now ?? new Date());
  await ensureIntakeRetentionSchema(input.db);

  if (await tableExists(input.db, "accounts")) {
    const portalAccount = await input.db.prepare(
      "SELECT 1 AS present FROM accounts WHERE auth_user_id = ? LIMIT 1",
    ).bind(input.authUserId).first<{ present: number }>();
    if (portalAccount) return false;
  }

  const cutoffMs = Date.parse(input.createdAtOrBefore);
  if (!Number.isFinite(cutoffMs)) {
    throw new IntakeRetentionError(
      INTAKE_RETENTION_ERROR_CODES.databaseUnavailable,
      503,
    );
  }
  const eligibleUser = await input.db.prepare(`SELECT id, email FROM "user"
    WHERE id = ? AND emailVerified = 0 AND (
      (typeof(createdAt) IN ('integer','real') AND createdAt <= ?)
      OR (typeof(createdAt) = 'text' AND datetime(createdAt) <= datetime(?))
    )
    LIMIT 1`).bind(
    input.authUserId,
    cutoffMs,
    input.createdAtOrBefore,
  ).first<{ id: string; email: string }>();
  if (!eligibleUser) return false;
  const eligible = `SELECT id FROM "user"
    WHERE id = ? AND emailVerified = 0 AND (
      (typeof(createdAt) IN ('integer','real') AND createdAt <= ?)
      OR (typeof(createdAt) = 'text' AND datetime(createdAt) <= datetime(?))
    )`;
  let results: D1Result[];
  try {
    const statements: D1PreparedStatement[] = [];
    if (await tableExists(input.db, "verification")) {
      statements.push(input.db.prepare(`DELETE FROM "verification"
        WHERE (
          value = ?
          OR identifier = ? COLLATE NOCASE
        )
        AND EXISTS (${eligible})`).bind(
        input.authUserId,
        eligibleUser.email.trim().toLowerCase(),
        input.authUserId,
        cutoffMs,
        input.createdAtOrBefore,
      ));
    }
    statements.push(
      input.db.prepare(
        'DELETE FROM "session" WHERE userId IN (' + eligible + ")",
      ).bind(input.authUserId, cutoffMs, input.createdAtOrBefore),
      input.db.prepare(
        'DELETE FROM "account" WHERE userId IN (' + eligible + ")",
      ).bind(input.authUserId, cutoffMs, input.createdAtOrBefore),
      input.db.prepare(`INSERT INTO intake_retention_events
        (id, event_kind, occurred_at, expires_at)
        SELECT ?, 'unverified_account_deleted', ?, ?
        WHERE EXISTS (${eligible})`).bind(
        crypto.randomUUID(),
        now.toISOString(),
        addUtcMonths(now, CONTENT_FREE_AUDIT_MONTHS),
        input.authUserId,
        cutoffMs,
        input.createdAtOrBefore,
      ),
      input.db.prepare(
        'DELETE FROM "user" WHERE id = ? AND emailVerified = 0 AND ('
        + "(typeof(createdAt) IN ('integer','real') AND createdAt <= ?) OR "
        + "(typeof(createdAt) = 'text' AND datetime(createdAt) <= datetime(?)))",
      ).bind(input.authUserId, cutoffMs, input.createdAtOrBefore),
    );
    results = await input.db.batch(statements);
  } catch {
    throw new IntakeRetentionError(
      INTAKE_RETENTION_ERROR_CODES.databaseUnavailable,
      503,
    );
  }

  return changed(results.at(-1)) > 0;
}

async function purgeInactiveIntake(
  bindings: IntakeRetentionBindings,
  accountId: string,
  now: Date,
) {
  const resources = await accountResources(bindings.db, accountId);
  await deleteR2Resources(bindings.bucket, resources);
  try {
    await bindings.db.batch([
      ...accountProcessingDeletionStatements(bindings.db, accountId),
      ...accountDocumentDeletionStatements(bindings.db, accountId),
      ...(await tztcCaptureDeletionStatements(bindings.db, accountId)),
      ...accountIntakeDeletionStatements(bindings.db, accountId),
      retentionEventStatement(bindings.db, "inactive_intake_purged", now),
    ]);
  } catch {
    throw new IntakeRetentionError(
      INTAKE_RETENTION_ERROR_CODES.databaseUnavailable,
      503,
    );
  }
}

async function reconcileInactiveIntakes(
  bindings: IntakeRetentionBindings,
  cutoff: string,
  now: Date,
  limit: number,
) {
  const rows = await bindings.db.prepare(`SELECT d.account_id
    FROM intake_r1_drafts d
    WHERE d.updated_at <= ?
      AND NOT EXISTS (
        SELECT 1 FROM intake_document_packages p
        WHERE p.account_id = d.account_id AND p.status = 'submitted'
      )
      AND NOT EXISTS (
        SELECT 1 FROM intake_document_packages p
        WHERE p.account_id = d.account_id AND p.updated_at > ?
      )
      AND NOT EXISTS (
        SELECT 1 FROM intake_document_files f
        WHERE f.account_id = d.account_id AND f.updated_at > ?
      )
    ORDER BY d.updated_at
    LIMIT ?`).bind(cutoff, cutoff, cutoff, limit).all<{ account_id: string }>();

  let purged = 0;
  for (const row of rows.results) {
    await purgeInactiveIntake(bindings, row.account_id, now);
    purged += 1;
  }
  return purged;
}

async function reconcileMultipartUploads(
  bindings: IntakeRetentionBindings,
  cutoff: string,
  now: Date,
  limit: number,
) {
  const rows = await bindings.db.prepare(`SELECT
      f.id, f.object_key, f.r2_upload_id
    FROM intake_document_files f
    WHERE f.r2_upload_id IS NOT NULL
      AND f.transport IN ('direct_multipart','worker_multipart')
      AND f.upload_status IN ('initializing','uploading','failed')
      AND MAX(
        f.updated_at,
        COALESCE((
          SELECT MAX(p.updated_at)
          FROM intake_document_upload_parts p
          WHERE p.file_id = f.id
        ), f.updated_at)
      ) <= ?
    ORDER BY f.updated_at
    LIMIT ?`).bind(cutoff, limit).all<{
      id: string;
      object_key: string;
      r2_upload_id: string;
    }>();

  let aborted = 0;
  for (const row of rows.results) {
    await deleteR2Resources(bindings.bucket, [{
      objectKey: row.object_key,
      uploadId: row.r2_upload_id,
    }]);
    const results = await bindings.db.batch([
      bindings.db.prepare(
        "DELETE FROM intake_document_upload_parts WHERE file_id = ?",
      ).bind(row.id),
      bindings.db.prepare(`UPDATE intake_document_files
        SET upload_status = 'failed', r2_upload_id = NULL,
          failure_code = 'UPLOAD_EXPIRED',
          state_version = state_version + 1,
          updated_at = CURRENT_TIMESTAMP
        WHERE id = ? AND r2_upload_id = ?
          AND upload_status IN ('initializing','uploading','failed')`).bind(
        row.id,
        row.r2_upload_id,
      ),
    ]);
    if (changed(results[1])) {
      await bindings.db.batch([
        retentionEventStatement(bindings.db, "multipart_aborted", now),
      ]);
      aborted += 1;
    }
  }
  return aborted;
}

function fileProcessingDeletionStatements(db: D1Database, fileId: string) {
  return [
    db.prepare(`DELETE FROM machine_extractions WHERE job_id IN (
      SELECT id FROM processing_jobs WHERE file_id = ?
    )`).bind(fileId),
    db.prepare(`DELETE FROM document_pages WHERE job_id IN (
      SELECT id FROM processing_jobs WHERE file_id = ?
    )`).bind(fileId),
    db.prepare(`DELETE FROM processing_runs WHERE job_id IN (
      SELECT id FROM processing_jobs WHERE file_id = ?
    )`).bind(fileId),
    db.prepare("DELETE FROM processing_jobs WHERE file_id = ?").bind(fileId),
  ];
}

async function purgeRemovedDocumentRow(
  db: D1Database,
  fileId: string,
  now: Date,
) {
  try {
    await db.batch([
      db.prepare(DROP_DOCUMENT_DELETE_GUARDS[1]),
      ...fileProcessingDeletionStatements(db, fileId),
      db.prepare(
        "DELETE FROM intake_document_deletion_queue WHERE file_id = ?",
      ).bind(fileId),
      db.prepare(
        "DELETE FROM intake_document_tombstones WHERE file_id = ?",
      ).bind(fileId),
      db.prepare(
        "DELETE FROM intake_document_upload_parts WHERE file_id = ?",
      ).bind(fileId),
      db.prepare("DELETE FROM intake_document_files WHERE id = ?").bind(fileId),
      db.prepare(CREATE_DOCUMENT_DELETE_GUARDS[1]),
      retentionEventStatement(db, "document_purged", now),
    ]);
  } catch {
    throw new IntakeRetentionError(
      INTAKE_RETENTION_ERROR_CODES.databaseUnavailable,
      503,
    );
  }
}

async function reconcileRemovedDocuments(
  bindings: IntakeRetentionBindings,
  nowIso: string,
  now: Date,
  limit: number,
) {
  const rows = await bindings.db.prepare(`SELECT
      q.file_id, q.object_key, f.r2_upload_id
    FROM intake_document_deletion_queue q
    JOIN intake_document_files f ON f.id = q.file_id
    JOIN intake_document_tombstones t ON t.file_id = q.file_id
    WHERE (
      q.status IN ('pending','retry') AND q.next_attempt_at <= ?
    ) OR t.object_deleted_at IS NOT NULL
    ORDER BY t.requested_at
    LIMIT ?`).bind(nowIso, limit).all<{
      file_id: string;
      object_key: string;
      r2_upload_id: string | null;
    }>();

  let purged = 0;
  for (const row of rows.results) {
    await deleteR2Resources(bindings.bucket, [{
      objectKey: row.object_key,
      uploadId: row.r2_upload_id,
    }]);
    await purgeRemovedDocumentRow(bindings.db, row.file_id, now);
    purged += 1;
  }
  return purged;
}

async function reconcileMalware(
  bindings: IntakeRetentionBindings,
  nowIso: string,
  now: Date,
  limit: number,
) {
  const rows = await bindings.db.prepare(`SELECT id, source_object_key
    FROM processing_jobs
    WHERE quarantine_status = 'PENDING_PURGE'
      AND quarantine_purge_due_at <= ?
    ORDER BY quarantine_purge_due_at
    LIMIT ?`).bind(nowIso, limit).all<{
      id: string;
      source_object_key: string;
    }>();

  let purged = 0;
  for (const row of rows.results) {
    await deleteR2Resources(bindings.bucket, [{
      objectKey: row.source_object_key,
      uploadId: null,
    }]);
    const result = await bindings.db.prepare(`UPDATE processing_jobs
      SET quarantine_status = 'PURGED',
        quarantine_purged_at = COALESCE(quarantine_purged_at, ?),
        updated_at = ?
      WHERE id = ? AND quarantine_status = 'PENDING_PURGE'`).bind(
      nowIso,
      nowIso,
      row.id,
    ).run();
    if (changed(result)) {
      await bindings.db.batch([
        retentionEventStatement(bindings.db, "malware_purged", now),
      ]);
      purged += 1;
    }
  }
  return purged;
}

async function reconcileUnverifiedAccounts(
  db: D1Database,
  cutoff: string,
  now: Date,
  limit: number,
) {
  if (!(await tableExists(db, "user"))) return 0;
  const cutoffMs = Date.parse(cutoff);
  const rows = await db.prepare(`SELECT id FROM "user"
    WHERE emailVerified = 0 AND (
      (typeof(createdAt) IN ('integer','real') AND createdAt <= ?)
      OR (typeof(createdAt) = 'text' AND datetime(createdAt) <= datetime(?))
    )
    ORDER BY createdAt
    LIMIT ?`).bind(cutoffMs, cutoff, limit).all<{ id: string }>();

  let deleted = 0;
  for (const row of rows.results) {
    if (await deleteUnverifiedAuthAccountRecord({
      db,
      authUserId: row.id,
      createdAtOrBefore: cutoff,
      now,
    })) {
      deleted += 1;
    }
  }
  return deleted;
}

export async function purgeExpiredVerificationRows(db: D1Database, nowIso: string) {
  if (!(await tableExists(db, "verification"))) return;
  const nowMs = Date.parse(nowIso);
  await db.prepare(
    'DELETE FROM "verification" WHERE '
    + "(typeof(expiresAt) IN ('integer','real') AND expiresAt <= ?) OR "
    + "(typeof(expiresAt) = 'text' AND datetime(expiresAt) <= datetime(?))",
  ).bind(nowMs, nowIso).run();
}

async function reconcileOrphanedAccountDeletions(
  bindings: IntakeRetentionBindings,
  now: Date,
  limit: number,
) {
  const db = bindings.db;
  const locks = await accountDeletionLockRows(db, now.toISOString(), limit);
  const hasUser = await tableExists(db, "user");
  const hasSession = await tableExists(db, "session");
  const hasAccount = await tableExists(db, "account");
  if (locks.results.length && !hasUser) {
    throw new IntakeRetentionError(
      INTAKE_RETENTION_ERROR_CODES.databaseUnavailable,
      503,
    );
  }
  let completed = 0;

  for (const lock of locks.results) {
    const authUser = hasUser
      ? await db.prepare(`SELECT email FROM "user" WHERE id = ? LIMIT 1`).bind(
        lock.auth_user_id,
      ).first<{ email: string }>()
      : null;
    const portalAccount = await db.prepare(`SELECT id, email
      FROM accounts WHERE auth_user_id = ? LIMIT 1`).bind(
      lock.auth_user_id,
    ).first<PortalAccountRow>();

    if (portalAccount) {
      if (lock.phase !== "preparing") {
        throw new IntakeRetentionError(
          INTAKE_RETENTION_ERROR_CODES.databaseUnavailable,
          503,
        );
      }
      await assertVerifiedSelfDeletionScope(db, portalAccount.id);
      await db.batch(await accountDeletionQuiescenceStatements({
        db,
        accountId: portalAccount.id,
        authUserId: lock.auth_user_id,
        authEmail: authUser?.email ?? portalAccount.email,
      }));

      // Re-enumerate after quiescence. This includes processing source keys and
      // future intake_tztc_captures, catching a delayed pre-lock direct PUT.
      const resources = await accountResources(db, portalAccount.id);
      await deleteR2Resources(bindings.bucket, resources);
      await purgePortalAccount(
        db,
        portalAccount,
        lock.auth_user_id,
        authUser?.email ?? portalAccount.email,
        lock.operation_token,
        now,
      );
    } else if (lock.phase === "preparing") {
      await markPortalPurgedWithoutAccount({
        db,
        authUserId: lock.auth_user_id,
        authEmail: authUser?.email ?? "",
        operationToken: lock.operation_token,
        now,
      });
    }

    const statements: D1PreparedStatement[] = [];
    statements.push(...await exactVerificationDeletionStatements(
      db,
      lock.auth_user_id,
      authUser?.email ?? "",
    ));
    if (hasSession) {
      statements.push(
        db.prepare('DELETE FROM "session" WHERE userId = ?').bind(lock.auth_user_id),
      );
    }
    if (hasAccount) {
      statements.push(
        db.prepare('DELETE FROM "account" WHERE userId = ?').bind(lock.auth_user_id),
      );
    }
    statements.push(
      db.prepare('DELETE FROM "user" WHERE id = ?').bind(lock.auth_user_id),
    );
    if (authUser) {
      statements.push(
        conditionalAccountDeletionEventStatement(db, lock.auth_user_id, now),
      );
    }
    statements.push(
      accountDeletionUnlockStatement(db, lock.auth_user_id),
    );
    try {
      await db.batch(statements);
      completed += 1;
    } catch {
      throw new IntakeRetentionError(
        INTAKE_RETENTION_ERROR_CODES.databaseUnavailable,
        503,
      );
    }
  }
  return completed;
}

export async function reconcileDueAccountDeletionLocks(input: {
  bindings: IntakeRetentionBindings;
  now?: Date;
  maxItems?: number;
}) {
  const now = validDate(input.now ?? new Date());
  const limit = boundedLimit(input.maxItems);
  await ensureCurrentIntakeStorage(input.bindings.db);
  return reconcileOrphanedAccountDeletions(input.bindings, now, limit);
}

export async function reconcileIntakeRetention(input: {
  bindings: IntakeRetentionBindings;
  now?: Date;
  maxItems?: number;
}): Promise<IntakeRetentionSummary> {
  const now = validDate(input.now ?? new Date());
  const cutoffs = intakeRetentionCutoffs(now);
  const limit = boundedLimit(input.maxItems);
  await ensureCurrentIntakeStorage(input.bindings.db);
  await purgeExpiredVerificationRows(input.bindings.db, cutoffs.now);

  const expired = await input.bindings.db.prepare(
    "DELETE FROM intake_retention_events WHERE expires_at <= ?",
  ).bind(cutoffs.now).run();

  return {
    orphanedAccountDeletions: await reconcileOrphanedAccountDeletions(
      input.bindings,
      now,
      limit,
    ),
    unverifiedAccounts: await reconcileUnverifiedAccounts(
      input.bindings.db,
      cutoffs.unverified,
      now,
      limit,
    ),
    multipartUploads: await reconcileMultipartUploads(
      input.bindings,
      cutoffs.multipart,
      now,
      limit,
    ),
    removedDocuments: await reconcileRemovedDocuments(
      input.bindings,
      cutoffs.now,
      now,
      limit,
    ),
    malwareObjects: await reconcileMalware(
      input.bindings,
      cutoffs.now,
      now,
      limit,
    ),
    inactiveIntakes: await reconcileInactiveIntakes(
      input.bindings,
      cutoffs.inactiveIntake,
      now,
      limit,
    ),
    expiredAuditEvents: changed(expired),
  };
}
