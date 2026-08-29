import {
  deleteUnverifiedAuthAccountRecord,
  deleteVerifiedSelfAccountData,
  ensureIntakeRetentionSchema,
  reconcileDueAccountDeletionLocks,
  type IntakeRetentionBindings,
} from "./intake-retention";
import {
  isReleaseSmokeAddress,
  RELEASE_SMOKE_EVIDENCE_PREFIX,
  releaseSmokeEvidenceKey,
} from "./release-smoke-protocol";

export const RELEASE_SMOKE_STALE_AFTER_MS = 60 * 60 * 1_000;
const RELEASE_SMOKE_RECONCILE_LIMIT = 25;
const RELEASE_SMOKE_R2_SCAN_LIMIT = 1_000;
const RELEASE_SMOKE_CAPTURE_MAX_BYTES = 16 * 1_024;
const INTERNAL_NAME_PATTERN = /^acct_[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const AUTH_USER_ID_PATTERN = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const CAPTURE_KEY_PATTERN = /^internal\/release-smoke\/v1\/[a-f0-9]{64}\.json$/;
const BUILD_SHA_PATTERN = /^[a-f0-9]{40}$/;
const OAUTH_MARKER_PATTERN = /^[a-f0-9]{64}$/;
const OAUTH_STATE_PATTERN = /^[A-Za-z0-9_-]{32}$/;
const OAUTH_CODE_VERIFIER_PATTERN = /^[A-Za-z0-9_-]{128}$/;
const OAUTH_ROW_ID_PATTERN = /^[A-Za-z0-9_-]{16,128}$/;
const OAUTH_MAX_ROWS_PER_ACCOUNT = 2;
const OAUTH_TIMESTAMP_SKEW_MS = 2 * 60 * 1_000;
export const RELEASE_SMOKE_IDENTITY_TTL_MS = 5 * 60 * 1_000;
export const RELEASE_SMOKE_OAUTH_MIN_LIFETIME_MS = 8 * 60 * 1_000;
export const RELEASE_SMOKE_OAUTH_MAX_LIFETIME_MS = 12 * 60 * 1_000;
const OAUTH_PAYLOAD_KEYS = Object.freeze([
  "azylgoReleaseSmoke",
  "azylgoReleaseSmokeProvider",
  "callbackURL",
  "codeVerifier",
  "errorURL",
  "expiresAt",
  "newUserURL",
  "oauthState",
  "requestSignUp",
].sort());

export class ReleaseSmokeReconcileError extends Error {
  constructor(readonly code: "RECONCILE_INVALID" | "RECONCILE_SCOPE_UNSAFE" | "RECONCILE_STORAGE_UNAVAILABLE" | "RECONCILE_DATABASE_UNAVAILABLE") {
    super(code);
    this.name = "ReleaseSmokeReconcileError";
  }
}

type Candidate = {
  id: string;
  email: string;
  name: string;
  emailVerified: number | boolean;
  image: string | null;
  createdAt: string | number;
};

type OAuthVerificationRow = {
  id: string;
  identifier: string;
  value: string;
  expiresAt: string | number;
};

type CandidateOAuthState = {
  candidate: Candidate;
  marker: string;
  rows: OAuthVerificationRow[];
};

type ReleaseSmokeReconcileOperations = {
  ensureSchema(db: D1Database): Promise<void>;
  finishDeletionLocks(input: {
    bindings: IntakeRetentionBindings;
    now: Date;
    maxItems: number;
  }): Promise<number>;
  deleteUnverified(input: {
    db: D1Database;
    authUserId: string;
    createdAtOrBefore: string;
    now: Date;
  }): Promise<boolean>;
  scheduleVerified(input: {
    authUserId: string;
    authEmail: string;
    emailVerified: boolean;
    bindings: IntakeRetentionBindings;
    now: Date;
  }): Promise<{ deletionPending: true; purgeNotBefore: string }>;
};

const DEFAULT_OPERATIONS: ReleaseSmokeReconcileOperations = {
  ensureSchema: ensureIntakeRetentionSchema,
  finishDeletionLocks: reconcileDueAccountDeletionLocks,
  deleteUnverified: deleteUnverifiedAuthAccountRecord,
  scheduleVerified: deleteVerifiedSelfAccountData,
};

function fail(code: ReleaseSmokeReconcileError["code"]): never {
  throw new ReleaseSmokeReconcileError(code);
}

function validDate(value: Date) {
  if (!(value instanceof Date) || !Number.isFinite(value.getTime())) fail("RECONCILE_INVALID");
  return value;
}

function boundedLimit(value: number | undefined) {
  if (value === undefined) return RELEASE_SMOKE_RECONCILE_LIMIT;
  if (!Number.isInteger(value) || value < 1 || value > RELEASE_SMOKE_RECONCILE_LIMIT) {
    fail("RECONCILE_INVALID");
  }
  return value;
}

function safeIdentifier(value: string) {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(value)) fail("RECONCILE_DATABASE_UNAVAILABLE");
  return `"${value}"`;
}

async function tableExists(db: D1Database, name: string) {
  const row = await db.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?",
  ).bind(name).first<{ name: string }>();
  return Boolean(row);
}

async function tableColumns(db: D1Database, name: string) {
  if (!(await tableExists(db, name))) return new Set<string>();
  const rows = await db.prepare(
    `PRAGMA table_info(${safeIdentifier(name)})`,
  ).all<{ name: string }>();
  return new Set(rows.results.map((row) => row.name));
}

async function rowCount(
  db: D1Database,
  table: string,
  where: string,
  values: unknown[],
) {
  const row = await db.prepare(
    `SELECT COUNT(*) AS count FROM ${safeIdentifier(table)} WHERE ${where}`,
  ).bind(...values).first<{ count: number }>();
  const count = Number(row?.count);
  if (!Number.isSafeInteger(count) || count < 0) fail("RECONCILE_DATABASE_UNAVAILABLE");
  return count;
}

function timestampIsDue(value: string | number, cutoff: Date) {
  const timestamp = typeof value === "number" ? value : Date.parse(value);
  return Number.isFinite(timestamp) && timestamp <= cutoff.getTime();
}

function verifiedFlag(value: number | boolean) {
  if (value === true || value === 1) return true;
  if (value === false || value === 0) return false;
  fail("RECONCILE_SCOPE_UNSAFE");
}

function storedTimestamp(value: unknown) {
  if (typeof value === "number") return value;
  if (typeof value === "string" && /^\d{12,16}$/.test(value)) return Number(value);
  return typeof value === "string" ? Date.parse(value) : NaN;
}

function identityExpiresAt(email: string) {
  const identity = email.slice(0, email.indexOf("@"));
  const encoded = identity.split("-")[1] ?? "";
  const seconds = Number.parseInt(encoded, 36);
  if (!/^[0-9a-z]{6,9}$/.test(encoded) || !Number.isSafeInteger(seconds)) {
    fail("RECONCILE_SCOPE_UNSAFE");
  }
  return { identity, timestamp: seconds * 1_000 };
}

function exactPayloadKeys(payload: Record<string, unknown>) {
  const keys = Object.keys(payload).sort();
  return keys.length === OAUTH_PAYLOAD_KEYS.length
    && keys.every((key, index) => key === OAUTH_PAYLOAD_KEYS[index]);
}

function validateOAuthRow(input: {
  row: OAuthVerificationRow;
  candidate: Candidate;
  marker: string;
  now: Date;
  identityExpiresAtMs: number;
}) {
  const { row, candidate, marker, now, identityExpiresAtMs } = input;
  if (
    !OAUTH_ROW_ID_PATTERN.test(String(row.id || ""))
    || !OAUTH_STATE_PATTERN.test(String(row.identifier || ""))
    || typeof row.value !== "string"
    || row.value.length < 2
    || row.value.length > 4_096
  ) {
    fail("RECONCILE_SCOPE_UNSAFE");
  }
  let payload: unknown;
  try {
    payload = JSON.parse(row.value);
  } catch {
    fail("RECONCILE_SCOPE_UNSAFE");
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    fail("RECONCILE_SCOPE_UNSAFE");
  }
  const state = payload as Record<string, unknown>;
  const provider = state.azylgoReleaseSmokeProvider;
  if (
    !exactPayloadKeys(state)
    || state.azylgoReleaseSmoke !== marker
    || (provider !== "google" && provider !== "apple")
    || state.oauthState !== row.identifier
    || !OAUTH_STATE_PATTERN.test(String(state.oauthState || ""))
    || !OAUTH_CODE_VERIFIER_PATTERN.test(String(state.codeVerifier || ""))
    || state.callbackURL !== "/onboarding"
    || state.newUserURL !== "/onboarding"
    || state.errorURL !== "/rejestracja?lang=pl&returnTo=%2Fonboarding&oauthError=1"
    || state.requestSignUp !== true
    || typeof state.expiresAt !== "number"
    || !Number.isSafeInteger(state.expiresAt)
  ) {
    fail("RECONCILE_SCOPE_UNSAFE");
  }
  const rowExpiresAt = storedTimestamp(row.expiresAt);
  const payloadExpiresAt = state.expiresAt;
  const createdAt = storedTimestamp(candidate.createdAt);
  const identityIssuedAt = identityExpiresAtMs - RELEASE_SMOKE_IDENTITY_TTL_MS;
  if (
    !Number.isFinite(rowExpiresAt)
    || !Number.isFinite(createdAt)
    || !Number.isFinite(identityExpiresAtMs)
    || rowExpiresAt > now.getTime()
    || payloadExpiresAt > now.getTime()
    || createdAt < identityIssuedAt - OAUTH_TIMESTAMP_SKEW_MS
    || createdAt > identityExpiresAtMs + OAUTH_TIMESTAMP_SKEW_MS
    || rowExpiresAt < createdAt + RELEASE_SMOKE_OAUTH_MIN_LIFETIME_MS
    || payloadExpiresAt < createdAt + RELEASE_SMOKE_OAUTH_MIN_LIFETIME_MS
    || rowExpiresAt > identityExpiresAtMs + RELEASE_SMOKE_OAUTH_MAX_LIFETIME_MS
    || payloadExpiresAt > identityExpiresAtMs + RELEASE_SMOKE_OAUTH_MAX_LIFETIME_MS
    || Math.abs(rowExpiresAt - payloadExpiresAt) > OAUTH_TIMESTAMP_SKEW_MS
  ) {
    fail("RECONCILE_SCOPE_UNSAFE");
  }
  return provider;
}

async function candidateOAuthState(
  db: D1Database,
  candidate: Candidate,
  verified: boolean,
  now: Date,
): Promise<CandidateOAuthState> {
  if (!(await tableExists(db, "verification"))) fail("RECONCILE_DATABASE_UNAVAILABLE");
  const columns = await tableColumns(db, "verification");
  for (const required of ["id", "identifier", "value", "expiresAt"]) {
    if (!columns.has(required)) fail("RECONCILE_DATABASE_UNAVAILABLE");
  }
  const { identity, timestamp } = identityExpiresAt(candidate.email);
  let evidenceKey: string;
  try {
    evidenceKey = await releaseSmokeEvidenceKey(identity);
  } catch {
    fail("RECONCILE_SCOPE_UNSAFE");
  }
  const marker = evidenceKey.slice(`${RELEASE_SMOKE_EVIDENCE_PREFIX}/`.length, -".json".length);
  if (!OAUTH_MARKER_PATTERN.test(marker)) fail("RECONCILE_SCOPE_UNSAFE");
  const result = await db.prepare(`SELECT id, identifier, value, expiresAt
    FROM "verification"
    WHERE instr(CAST(value AS TEXT), ?) > 0
    ORDER BY id`).bind(marker).all<OAuthVerificationRow>();
  const rows = result.results;
  if (rows.length > OAUTH_MAX_ROWS_PER_ACCOUNT || (rows.length > 0 && !verified)) {
    fail("RECONCILE_SCOPE_UNSAFE");
  }
  if (
    new Set(rows.map((row) => row.id)).size !== rows.length
    || new Set(rows.map((row) => row.identifier)).size !== rows.length
  ) {
    fail("RECONCILE_SCOPE_UNSAFE");
  }
  const providers = new Set<string>();
  for (const row of rows) {
    const provider = validateOAuthRow({
      row,
      candidate,
      marker,
      now,
      identityExpiresAtMs: timestamp,
    });
    if (providers.has(provider)) fail("RECONCILE_SCOPE_UNSAFE");
    providers.add(provider);
  }
  return { candidate, marker, rows };
}

async function deleteExpiredOAuthRows(db: D1Database, states: CandidateOAuthState[]) {
  const scoped = states.filter((state) => state.rows.length > 0);
  const rows = scoped.flatMap((state) => state.rows);
  if (!rows.length) return 0;

  const guardConditions: string[] = [];
  const guardValues: unknown[] = [];
  for (const state of scoped) {
    guardConditions.push(
      `(SELECT COUNT(*) FROM "verification" WHERE instr(CAST(value AS TEXT), ?) > 0) = ?`,
      `(SELECT COUNT(*) FROM "user" WHERE id = ? AND email = ? AND name = ?
        AND emailVerified = ? AND createdAt = ?) = 1`,
    );
    guardValues.push(
      state.marker,
      state.rows.length,
      state.candidate.id,
      state.candidate.email,
      state.candidate.name,
      state.candidate.emailVerified,
      state.candidate.createdAt,
    );
    for (const row of state.rows) {
      guardConditions.push(`(SELECT COUNT(*) FROM "verification"
        WHERE id = ? AND identifier = ? AND value = ? AND expiresAt = ?) = 1`);
      guardValues.push(row.id, row.identifier, row.value, row.expiresAt);
    }
  }
  const guard = db.prepare(`SELECT json_extract(CASE WHEN (${guardConditions.join(" AND ")})
    THEN '{}' ELSE 'azylgo-release-smoke-oauth-guard-failed' END, '$') AS guard`).bind(...guardValues);
  const deletes = rows.map((row) => db.prepare(`DELETE FROM "verification"
    WHERE id = ? AND identifier = ? AND value = ? AND expiresAt = ?`).bind(
    row.id,
    row.identifier,
    row.value,
    row.expiresAt,
  ));
  let results: D1Result[];
  try {
    results = await db.batch([guard, ...deletes]);
  } catch {
    fail("RECONCILE_DATABASE_UNAVAILABLE");
  }
  if (
    results.length !== deletes.length + 1
    || results.slice(1).some((result) => result.success !== true || Number(result.meta?.changes) !== 1)
  ) {
    fail("RECONCILE_SCOPE_UNSAFE");
  }
  return rows.length;
}

async function staleCandidates(db: D1Database, cutoff: Date, limit: number) {
  if (!(await tableExists(db, "user"))) fail("RECONCILE_DATABASE_UNAVAILABLE");
  const columns = await tableColumns(db, "user");
  for (const required of ["id", "email", "name", "emailVerified", "image", "createdAt"]) {
    if (!columns.has(required)) fail("RECONCILE_DATABASE_UNAVAILABLE");
  }
  const lockFilter = await tableExists(db, "intake_account_deletion_locks")
    ? `AND NOT EXISTS (
        SELECT 1 FROM intake_account_deletion_locks l WHERE l.auth_user_id = "user".id
      )`
    : "";
  const cutoffIso = cutoff.toISOString();
  const rows = await db.prepare(`SELECT id, email, name, emailVerified, image, createdAt
    FROM "user"
    WHERE lower(email) LIKE 'rs1-%@smoke.auth.azylgo.pl'
      AND name GLOB 'acct_*'
      AND (
        (typeof(createdAt) IN ('integer','real') AND createdAt <= ?)
        OR (typeof(createdAt) = 'text' AND datetime(createdAt) <= datetime(?))
      )
      ${lockFilter}
    ORDER BY createdAt, id
    LIMIT ?`).bind(cutoff.getTime(), cutoffIso, limit).all<Candidate>();
  return rows.results;
}

async function assertMinimalAuthShape(db: D1Database, candidate: Candidate, verified: boolean) {
  if (!(await tableExists(db, "account")) || !(await tableExists(db, "session"))) {
    fail("RECONCILE_DATABASE_UNAVAILABLE");
  }
  const accountColumns = await tableColumns(db, "account");
  for (const required of [
    "userId", "providerId", "accountId", "password", "accessToken", "refreshToken", "idToken",
  ]) {
    if (!accountColumns.has(required)) fail("RECONCILE_DATABASE_UNAVAILABLE");
  }
  const credentials = await db.prepare(`SELECT providerId, accountId,
      CASE WHEN password IS NOT NULL AND length(password) > 0 THEN 1 ELSE 0 END AS hasPassword,
      CASE WHEN accessToken IS NOT NULL OR refreshToken IS NOT NULL OR idToken IS NOT NULL THEN 1 ELSE 0 END AS hasTokens
    FROM "account" WHERE userId = ?`).bind(candidate.id).all<{
      providerId: string;
      accountId: string;
      hasPassword: number;
      hasTokens: number;
    }>();
  if (
    credentials.results.length !== 1
    || credentials.results[0].providerId !== "credential"
    || credentials.results[0].accountId !== candidate.id
    || Number(credentials.results[0].hasPassword) !== 1
    || Number(credentials.results[0].hasTokens) !== 0
  ) {
    fail("RECONCILE_SCOPE_UNSAFE");
  }
  const sessions = await rowCount(db, "session", "userId = ?", [candidate.id]);
  if ((!verified && sessions !== 0) || (verified && sessions > 1)) {
    fail("RECONCILE_SCOPE_UNSAFE");
  }
}

async function assertNoDirectAccountData(db: D1Database, accountId: string) {
  const tables = await db.prepare(`SELECT name FROM sqlite_master
    WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`).all<{ name: string }>();
  for (const { name } of tables.results) {
    if (name === "representative_profiles") continue;
    const foreignKeys = await db.prepare(
      `PRAGMA foreign_key_list(${safeIdentifier(name)})`,
    ).all<{ table: string; from: string; to: string }>();
    const accountColumns = foreignKeys.results
      .filter((key) => key.table === "accounts" && key.to === "id")
      .map((key) => key.from);
    for (const column of accountColumns) {
      if (await rowCount(db, name, `${safeIdentifier(column)} = ?`, [accountId])) {
        fail("RECONCILE_SCOPE_UNSAFE");
      }
    }
  }
}

async function assertNoAuthLinkedProductData(db: D1Database, candidate: Candidate, accountId: string | null) {
  for (const table of ["user_preferences", "detention_session_leases"]) {
    const columns = await tableColumns(db, table);
    const conditions: string[] = [];
    const values: string[] = [];
    if (columns.has("auth_user_id")) {
      conditions.push("auth_user_id = ?");
      values.push(candidate.id);
    }
    if (columns.has("user_id")) {
      conditions.push("user_id = ?");
      values.push(candidate.id);
    }
    if (accountId && columns.has("account_id")) {
      conditions.push("account_id = ?");
      values.push(accountId);
    }
    if (conditions.length && await rowCount(db, table, conditions.join(" OR "), values)) {
      fail("RECONCILE_SCOPE_UNSAFE");
    }
  }
}

async function assertMinimalPortalShape(db: D1Database, candidate: Candidate, verified: boolean) {
  if (!(await tableExists(db, "accounts"))) fail("RECONCILE_DATABASE_UNAVAILABLE");
  const portalAccounts = await db.prepare(`SELECT id, auth_user_id, email, display_name
    FROM accounts
    WHERE auth_user_id = ? OR email = ? COLLATE NOCASE`).bind(
    candidate.id,
    candidate.email,
  ).all<{ id: string; auth_user_id: string | null; email: string; display_name: string }>();
  if (portalAccounts.results.length > 1 || (!verified && portalAccounts.results.length !== 0)) {
    fail("RECONCILE_SCOPE_UNSAFE");
  }
  const portalAccount = portalAccounts.results[0] ?? null;
  if (!portalAccount) {
    await assertNoAuthLinkedProductData(db, candidate, null);
    return;
  }
  if (
    portalAccount.auth_user_id !== candidate.id
    || portalAccount.email.trim().toLowerCase() !== candidate.email
    || portalAccount.display_name !== candidate.email
  ) {
    fail("RECONCILE_SCOPE_UNSAFE");
  }
  if (!(await tableExists(db, "representative_profiles"))) fail("RECONCILE_DATABASE_UNAVAILABLE");
  const representatives = await db.prepare(`SELECT id, account_code, organization_name, code_rotated_at
    FROM representative_profiles WHERE account_id = ?`).bind(portalAccount.id).all<{
      id: string;
      account_code: string;
      organization_name: string | null;
      code_rotated_at: string | null;
    }>();
  if (
    representatives.results.length !== 1
    || !/^AG-R-(?:[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{5}-){4}[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{5}$/.test(representatives.results[0].account_code)
    || representatives.results[0].organization_name !== null
    || representatives.results[0].code_rotated_at !== null
  ) {
    fail("RECONCILE_SCOPE_UNSAFE");
  }
  if (await tableExists(db, "profile_access_grants")) {
    const grants = await rowCount(
      db,
      "profile_access_grants",
      "representative_id = ?",
      [representatives.results[0].id],
    );
    if (grants) fail("RECONCILE_SCOPE_UNSAFE");
  }
  await assertNoDirectAccountData(db, portalAccount.id);
  await assertNoAuthLinkedProductData(db, candidate, portalAccount.id);
}

async function assertMinimalCandidate(db: D1Database, candidate: Candidate, cutoff: Date) {
  const email = String(candidate.email || "").trim().toLowerCase();
  if (
    !AUTH_USER_ID_PATTERN.test(String(candidate.id || ""))
    || !INTERNAL_NAME_PATTERN.test(String(candidate.name || ""))
    || email !== candidate.email
    || !isReleaseSmokeAddress(email)
    || candidate.image !== null
    || !timestampIsDue(candidate.createdAt, cutoff)
  ) {
    fail("RECONCILE_SCOPE_UNSAFE");
  }
  const verified = verifiedFlag(candidate.emailVerified);
  await assertMinimalAuthShape(db, candidate, verified);
  await assertMinimalPortalShape(db, candidate, verified);
  return { candidate, verified };
}

async function staleCaptureKeys(bucket: R2Bucket, cutoff: Date, now: Date) {
  let listed: R2Objects;
  try {
    listed = await bucket.list({
      prefix: `${RELEASE_SMOKE_EVIDENCE_PREFIX}/`,
      limit: RELEASE_SMOKE_R2_SCAN_LIMIT,
      include: ["httpMetadata", "customMetadata"],
    });
  } catch {
    fail("RECONCILE_STORAGE_UNAVAILABLE");
  }
  if (listed.truncated) fail("RECONCILE_STORAGE_UNAVAILABLE");
  const stale: string[] = [];
  for (const object of listed.objects) {
    const uploadedAt = object.uploaded instanceof Date ? object.uploaded.getTime() : NaN;
    if (
      !CAPTURE_KEY_PATTERN.test(object.key)
      || !Number.isSafeInteger(object.size)
      || object.size < 1
      || object.size > RELEASE_SMOKE_CAPTURE_MAX_BYTES
      || !Number.isFinite(uploadedAt)
      || uploadedAt > now.getTime() + 60_000
      || object.httpMetadata?.contentType !== "application/json; charset=utf-8"
      || object.httpMetadata?.cacheControl !== "no-store"
      || object.customMetadata?.kind !== "release-smoke-capture"
      || !BUILD_SHA_PATTERN.test(object.customMetadata?.build || "")
    ) {
      fail("RECONCILE_SCOPE_UNSAFE");
    }
    if (uploadedAt <= cutoff.getTime()) stale.push(object.key);
  }
  return stale;
}

export async function reconcileStaleReleaseSmoke(input: {
  bindings: { db: D1Database; bucket: R2Bucket };
  now?: Date;
  maxItems?: number;
  operations?: Partial<ReleaseSmokeReconcileOperations>;
}) {
  const now = validDate(input.now ?? new Date());
  const limit = boundedLimit(input.maxItems);
  if (!input.bindings?.db || !input.bindings?.bucket) fail("RECONCILE_INVALID");
  const cutoff = new Date(now.getTime() - RELEASE_SMOKE_STALE_AFTER_MS);
  const operations = { ...DEFAULT_OPERATIONS, ...input.operations };

  const captureKeys = await staleCaptureKeys(input.bindings.bucket, cutoff, now);
  try {
    await operations.ensureSchema(input.bindings.db);
  } catch {
    fail("RECONCILE_DATABASE_UNAVAILABLE");
  }
  let candidates: Array<{
    candidate: Candidate;
    verified: boolean;
    oauth: CandidateOAuthState;
  }>;
  try {
    const rows = await staleCandidates(input.bindings.db, cutoff, limit);
    candidates = [];
    for (const candidate of rows) {
      const validated = await assertMinimalCandidate(input.bindings.db, candidate, cutoff);
      candidates.push({
        ...validated,
        oauth: await candidateOAuthState(
          input.bindings.db,
          validated.candidate,
          validated.verified,
          now,
        ),
      });
    }
  } catch (error) {
    if (error instanceof ReleaseSmokeReconcileError) throw error;
    fail("RECONCILE_DATABASE_UNAVAILABLE");
  }

  if (captureKeys.length) {
    try {
      await input.bindings.bucket.delete(captureKeys);
    } catch {
      fail("RECONCILE_STORAGE_UNAVAILABLE");
    }
  }

  const expiredOAuthVerificationRowsDeleted = await deleteExpiredOAuthRows(
    input.bindings.db,
    candidates.map((candidate) => candidate.oauth),
  );

  let deletionLocksCompleted: number;
  try {
    deletionLocksCompleted = await operations.finishDeletionLocks({
      bindings: input.bindings,
      now,
      maxItems: limit,
    });
  } catch {
    fail("RECONCILE_DATABASE_UNAVAILABLE");
  }

  let unverifiedAccountsDeleted = 0;
  let verifiedAccountsScheduled = 0;
  for (const { candidate, verified } of candidates) {
    try {
      if (!verified) {
        if (await operations.deleteUnverified({
          db: input.bindings.db,
          authUserId: candidate.id,
          createdAtOrBefore: cutoff.toISOString(),
          now,
        })) {
          unverifiedAccountsDeleted += 1;
        }
      } else {
        await operations.scheduleVerified({
          authUserId: candidate.id,
          authEmail: candidate.email,
          emailVerified: true,
          bindings: input.bindings,
          now,
        });
        verifiedAccountsScheduled += 1;
      }
    } catch {
      fail("RECONCILE_DATABASE_UNAVAILABLE");
    }
  }

  return {
    staleCapturesDeleted: captureKeys.length,
    expiredOAuthVerificationRowsDeleted,
    deletionLocksCompleted,
    unverifiedAccountsDeleted,
    verifiedAccountsScheduled,
  };
}
