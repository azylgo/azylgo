import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";

const CLOUDFLARE_API_ORIGIN = "https://api.cloudflare.com/client/v4";
const MAX_RESPONSE_BYTES = 512_000;
const REQUEST_TIMEOUT_MS = 60_000;
const RECEIPT_KIND = "azylgo-owner-staff-admin-bootstrap";

export const DOSSIER_CAPABILITIES = Object.freeze({
  read: "dossier.read",
  review: "dossier.review",
  deadlineConfirm: "deadline.confirm",
  draftReview: "draft.review",
  export: "dossier.export",
  grantAdmin: "dossier.grant.admin",
  ops: "operations.manage",
  staffAdmin: "staff.manage",
  governance: "governance.manage",
  audit: "audit.read",
  privacy: "privacy.manage",
});

export const OWNER_CAPABILITIES = Object.freeze(Object.values(DOSSIER_CAPABILITIES));

export class BootstrapError extends Error {
  constructor(code) {
    super(code);
    this.name = "BootstrapError";
    this.code = code;
  }
}

function fail(code) {
  throw new BootstrapError(code);
}

function validEmail(value) {
  return value.length <= 254
    && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)
    && !/[\u0000-\u001F\u007F]/.test(value);
}

function required(environment, name) {
  const value = String(environment?.[name] ?? "");
  if (!value || value !== value.trim()) fail("INVALID_ENVIRONMENT");
  return value;
}

export function validateEnvironment(environment = process.env) {
  const cloudflareEmail = required(environment, "CLOUDFLARE_EMAIL");
  const apiKey = required(environment, "CLOUDFLARE_API_KEY");
  const accessApiToken = String(environment?.CLOUDFLARE_ACCESS_API_TOKEN ?? "");
  const accountId = required(environment, "CLOUDFLARE_ACCOUNT_ID");
  const databaseId = required(environment, "AZYLGO_CORE_D1_ID");
  const staffEmail = required(environment, "AZYLGO_STAFF_ACCESS_EMAIL").toLowerCase();

  if (!validEmail(cloudflareEmail) || !validEmail(staffEmail)) fail("INVALID_ENVIRONMENT");
  if (!/^[A-Za-z0-9._~+/=-]{20,4096}$/.test(apiKey)) fail("INVALID_ENVIRONMENT");
  if (accessApiToken && (accessApiToken !== accessApiToken.trim()
    || !/^[A-Za-z0-9._~+/=-]{20,4096}$/.test(accessApiToken))) fail("INVALID_ENVIRONMENT");
  if (!/^[a-f0-9]{32}$/i.test(accountId)) fail("INVALID_ENVIRONMENT");
  if (!/^(?:[a-f0-9]{32}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/i.test(databaseId)) {
    fail("INVALID_ENVIRONMENT");
  }

  return { cloudflareEmail, apiKey, accessApiToken, accountId, databaseId, staffEmail };
}

export async function boundedJson(response, maxBytes = MAX_RESPONSE_BYTES) {
  const contentType = response.headers.get("content-type") ?? "";
  if (!/application\/(?:json|problem\+json)/i.test(contentType)) fail("INVALID_CLOUDFLARE_RESPONSE");
  const declaredLength = response.headers.get("content-length");
  if (declaredLength !== null) {
    const bytes = Number(declaredLength);
    if (!Number.isSafeInteger(bytes) || bytes < 0 || bytes > maxBytes) fail("OVERSIZED_CLOUDFLARE_RESPONSE");
  }

  const reader = response.body?.getReader();
  if (!reader) fail("INVALID_CLOUDFLARE_RESPONSE");
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = "";
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > maxBytes) fail("OVERSIZED_CLOUDFLARE_RESPONSE");
      text += decoder.decode(chunk.value, { stream: true });
    }
    text += decoder.decode();
  } finally {
    reader.releaseLock();
  }

  try {
    return JSON.parse(text);
  } catch {
    fail("INVALID_CLOUDFLARE_RESPONSE");
  }
}

function authHeaders(config, accessRequest = false) {
  if (accessRequest && config.accessApiToken) {
    return {
      accept: "application/json",
      "content-type": "application/json",
      authorization: `Bearer ${config.accessApiToken}`,
    };
  }
  return {
    accept: "application/json",
    "content-type": "application/json",
    "x-auth-email": config.cloudflareEmail,
    "x-auth-key": config.apiKey,
  };
}

async function cloudflareJson(fetchImpl, config, url, init, { accessRequest = false } = {}) {
  let response;
  try {
    response = await fetchImpl(url, {
      redirect: "error",
      ...init,
      headers: authHeaders(config, accessRequest),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch {
    fail("CLOUDFLARE_REQUEST_FAILED");
  }
  const payload = await boundedJson(response);
  if (!response.ok || payload?.success !== true) {
    process.stderr.write(JSON.stringify({ kind: "owner-bootstrap-api-error",
      operation: accessRequest ? `access-${init.method.toLowerCase()}` : "d1-query",
      status: response.status,
      errorCodes: (Array.isArray(payload?.errors) ? payload.errors : [])
        .map(error => Number(error?.code)).filter(Number.isInteger).slice(0, 3),
      sensitiveValuesRecorded: false,
    }) + "\n");
    fail("CLOUDFLARE_REQUEST_FAILED");
  }
  return payload;
}

function accessSubject(user) {
  const value = typeof user?.id === "string" ? user.id : "";
  if (!/^[A-Za-z0-9._:-]{8,256}$/.test(value)) fail("INVALID_ACCESS_USER");
  return value;
}

function exactAccessUser(user, staffEmail) {
  if (typeof user?.email !== "string" || user.email.toLowerCase() !== staffEmail) {
    fail("ACCESS_USER_MISMATCH");
  }
  return accessSubject(user);
}

export async function resolveAccessUser(config, fetchImpl = fetch) {
  const usersUrl = new URL(`${CLOUDFLARE_API_ORIGIN}/accounts/${encodeURIComponent(config.accountId)}/access/users`);
  usersUrl.searchParams.set("email", config.staffEmail);
  const listed = await cloudflareJson(fetchImpl, config, usersUrl, { method: "GET" }, {
    accessRequest: true,
  });
  if (!Array.isArray(listed.result) || listed.result.length > 1) fail("ACCESS_USER_COUNT_INVALID");
  const totalCount = listed.result_info?.total_count;
  if (totalCount !== undefined && totalCount !== listed.result.length) fail("ACCESS_USER_COUNT_INVALID");
  if (listed.result.length === 1) {
    return { id: exactAccessUser(listed.result[0], config.staffEmail), created: false };
  }

  const created = await cloudflareJson(fetchImpl, config, usersUrl, {
    method: "POST",
    body: JSON.stringify({ email: config.staffEmail, name: "AzylGo Owner" }),
  }, {
    accessRequest: true,
  });
  if (!created.result || Array.isArray(created.result)) fail("INVALID_ACCESS_USER");
  return { id: exactAccessUser(created.result, config.staffEmail), created: true };
}

function validSqlParameter(value) {
  return typeof value === "string" && value.length <= 2_048 && !/[\u0000]/.test(value);
}

function normalizeBatch(batch) {
  if (!Array.isArray(batch) || batch.length < 1 || batch.length > 50) fail("INVALID_D1_BATCH");
  const normalized = batch.map((statement) => {
    if (typeof statement?.sql !== "string" || statement.sql.length < 1 || statement.sql.length > 20_000) {
      fail("INVALID_D1_BATCH");
    }
    const params = statement.params ?? [];
    if (!Array.isArray(params) || params.length > 100 || !params.every(validSqlParameter)) {
      fail("INVALID_D1_BATCH");
    }
    return { sql: statement.sql, params: [...params] };
  });
  if (JSON.stringify({ batch: normalized }).length > 256_000) fail("INVALID_D1_BATCH");
  return normalized;
}

export function createD1Query(config, fetchImpl = fetch) {
  const url = `${CLOUDFLARE_API_ORIGIN}/accounts/${encodeURIComponent(config.accountId)}/d1/database/${encodeURIComponent(config.databaseId)}/query`;
  return async (batch) => {
    const normalized = normalizeBatch(batch);
    const payload = await cloudflareJson(fetchImpl, config, url, {
      method: "POST",
      body: JSON.stringify({ batch: normalized }),
    });
    if (!Array.isArray(payload.result)
      || payload.result.length !== normalized.length
      || payload.result.some((entry) => entry?.success !== true || !Array.isArray(entry.results))) {
      fail("INVALID_D1_RESPONSE");
    }
    return payload.result;
  };
}

function safeOpaqueId(value) {
  return typeof value === "string" && value.length >= 1 && value.length <= 256
    && !/[\u0000-\u001F\u007F]/.test(value);
}

function oneResultRows(results, index) {
  const rows = results[index]?.results;
  if (!Array.isArray(rows)) fail("INVALID_D1_RESPONSE");
  return rows;
}

export function buildBootstrapBatch({ staffEmail, accessSubject: subject, makeId = randomUUID }) {
  const accountId = `owner_account_${makeId()}`;
  const roleId = `owner_role_${makeId()}`;
  const staffId = `owner_staff_${makeId()}`;
  const batch = [
    {
      sql: `CREATE TABLE IF NOT EXISTS account_roles (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('applicant', 'helper', 'volunteer', 'lawyer', 'organization_staff', 'system_admin')),
        source TEXT NOT NULL DEFAULT 'self' CHECK (source IN ('self', 'organization', 'admin')),
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        UNIQUE (account_id, role),
        FOREIGN KEY (account_id) REFERENCES accounts(id)
      )`,
      params: [],
    },
    {
      sql: "CREATE INDEX IF NOT EXISTS account_role_lookup_idx ON account_roles(role, account_id)",
      params: [],
    },
    {
      sql: `INSERT INTO accounts (id, email, display_name)
        SELECT ?, ?, 'AzylGo Owner'
        WHERE NOT EXISTS (SELECT 1 FROM accounts WHERE lower(email) = lower(?))`,
      params: [accountId, staffEmail, staffEmail],
    },
    {
      sql: `INSERT INTO account_roles (id, account_id, role, source)
        SELECT ?, id, 'system_admin', 'admin' FROM accounts
        WHERE lower(email) = lower(?)
          AND (SELECT COUNT(*) FROM accounts WHERE lower(email) = lower(?)) = 1
        ON CONFLICT(account_id, role) DO UPDATE SET source = 'admin'`,
      params: [roleId, staffEmail, staffEmail],
    },
    {
      sql: `INSERT INTO staff_identities (id, account_id, access_subject, status, verified_at)
        SELECT ?, id, ?, 'active', CURRENT_TIMESTAMP FROM accounts
        WHERE lower(email) = lower(?)
          AND (SELECT COUNT(*) FROM accounts WHERE lower(email) = lower(?)) = 1
        ON CONFLICT(account_id) DO UPDATE SET
          status = 'active', verified_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP,
          revision = staff_identities.revision + 1
        WHERE staff_identities.access_subject = excluded.access_subject`,
      params: [staffId, subject, staffEmail, staffEmail],
    },
  ];

  for (const capability of OWNER_CAPABILITIES) {
    batch.push({
      sql: `INSERT INTO staff_capability_assignments
          (id, staff_id, capability, status, granted_by_staff_id, valid_from, valid_until, revoked_at)
        SELECT ?, staff.id, ?, 'active', staff.id, CURRENT_TIMESTAMP, NULL, NULL
        FROM staff_identities staff JOIN accounts account ON account.id = staff.account_id
        WHERE lower(account.email) = lower(?) AND staff.access_subject = ? AND staff.status = 'active'
        ON CONFLICT(staff_id, capability) DO UPDATE SET
          status = 'active', granted_by_staff_id = excluded.granted_by_staff_id,
          valid_from = CURRENT_TIMESTAMP, valid_until = NULL, revoked_at = NULL,
          revision = staff_capability_assignments.revision + 1`,
      params: [`owner_capability_${makeId()}`, capability, staffEmail, subject],
    });
  }

  const capabilityPlaceholders = OWNER_CAPABILITIES.map(() => "?").join(",");
  batch.push({
    sql: `SELECT
      (SELECT COUNT(*) FROM accounts WHERE lower(email) = lower(?)) AS account_count,
      (SELECT COUNT(*) FROM account_roles role JOIN accounts account ON account.id = role.account_id
        WHERE lower(account.email) = lower(?) AND role.role = 'system_admin' AND role.source = 'admin') AS admin_role_count,
      (SELECT COUNT(*) FROM staff_identities staff JOIN accounts account ON account.id = staff.account_id
        WHERE lower(account.email) = lower(?) AND staff.access_subject = ? AND staff.status = 'active') AS staff_count,
      (SELECT COUNT(*) FROM staff_capability_assignments assignment
        JOIN staff_identities staff ON staff.id = assignment.staff_id
        JOIN accounts account ON account.id = staff.account_id
        WHERE lower(account.email) = lower(?) AND staff.access_subject = ? AND staff.status = 'active'
          AND assignment.status = 'active' AND assignment.valid_from <= CURRENT_TIMESTAMP
          AND (assignment.valid_until IS NULL OR assignment.valid_until > CURRENT_TIMESTAMP)
          AND assignment.capability IN (${capabilityPlaceholders})) AS capability_count,
      (SELECT COUNT(*) FROM staff_capability_assignments assignment
        JOIN staff_identities staff ON staff.id = assignment.staff_id
        JOIN accounts account ON account.id = staff.account_id
        WHERE lower(account.email) = lower(?) AND staff.access_subject = ? AND staff.status = 'active'
          AND assignment.status = 'active' AND assignment.valid_from <= CURRENT_TIMESTAMP
          AND (assignment.valid_until IS NULL OR assignment.valid_until > CURRENT_TIMESTAMP)) AS active_capability_count`,
    params: [
      staffEmail,
      staffEmail,
      staffEmail, subject,
      staffEmail, subject, ...OWNER_CAPABILITIES,
      staffEmail, subject,
    ],
  });
  return normalizeBatch(batch);
}

function exactCount(row, name, expected) {
  const value = Number(row?.[name]);
  if (!Number.isSafeInteger(value) || value !== expected) fail("D1_POSTCONDITION_FAILED");
}

export async function resolveAlreadyProvisionedOwner(config, queryD1) {
  const existing = await queryD1([
    {
      sql: `SELECT account.id AS account_id, staff.id AS staff_id, staff.access_subject,
          staff.status AS staff_status,
          (SELECT COUNT(*) FROM account_roles role WHERE role.account_id = account.id
            AND role.role = 'system_admin' AND role.source = 'admin') AS admin_role_count
        FROM accounts account LEFT JOIN staff_identities staff ON staff.account_id = account.id
        WHERE lower(account.email) = lower(?)`,
      params: [config.staffEmail],
    },
    {
      sql: `SELECT assignment.capability FROM staff_capability_assignments assignment
        JOIN staff_identities staff ON staff.id = assignment.staff_id
        JOIN accounts account ON account.id = staff.account_id
        WHERE lower(account.email) = lower(?) AND staff.status = 'active'
          AND assignment.status = 'active' AND assignment.valid_from <= CURRENT_TIMESTAMP
          AND (assignment.valid_until IS NULL OR assignment.valid_until > CURRENT_TIMESTAMP)`,
      params: [config.staffEmail],
    },
  ]);
  const identities = oneResultRows(existing, 0);
  const assignments = oneResultRows(existing, 1);
  if (identities.length > 1) fail("D1_IDENTITY_COUNT_INVALID");
  const identity = identities[0];
  const capabilities = new Set(assignments.map(row => row?.capability));
  if (identities.length !== 1 || !safeOpaqueId(identity?.account_id)
    || !safeOpaqueId(identity?.staff_id) || identity.staff_status !== 'active'
    || !/^[A-Za-z0-9._:-]{8,256}$/.test(identity.access_subject ?? '')
    || Number(identity.admin_role_count) !== 1
    || assignments.length !== OWNER_CAPABILITIES.length
    || capabilities.size !== OWNER_CAPABILITIES.length
    || !OWNER_CAPABILITIES.every(capability => capabilities.has(capability))) return null;
  return Object.freeze({
    schemaVersion: 1, kind: RECEIPT_KIND, result: 'pass',
    accessUser: 'previously-resolved', account: 'resolved', staffIdentity: 'already-active',
    activeCapabilities: OWNER_CAPABILITIES.length,
    mutationPerformed: false, sensitiveValuesRecorded: false,
  });
}

export async function bootstrapOwnerStaffAdmin({
  environment = process.env,
  fetchImpl = fetch,
  makeId = randomUUID,
} = {}) {
  const config = validateEnvironment(environment);
  const queryD1 = createD1Query(config, fetchImpl);
  // Successful owner provisioning survives Worker rollback. Do not repeat
  // Access-user creation or capability grants when the exact role is present.
  const existing = await resolveAlreadyProvisionedOwner(config, queryD1);
  if (existing) return existing;
  const accessUser = await resolveAccessUser(config, fetchImpl);
  const preflight = await queryD1([
    {
      sql: "SELECT id, email FROM accounts WHERE lower(email) = lower(?)",
      params: [config.staffEmail],
    },
    {
      sql: `SELECT id, account_id, access_subject, status FROM staff_identities
        WHERE access_subject = ? OR account_id IN
          (SELECT id FROM accounts WHERE lower(email) = lower(?))`,
      params: [accessUser.id, config.staffEmail],
    },
    {
      sql: `SELECT assignment.capability FROM staff_capability_assignments assignment
        JOIN staff_identities staff ON staff.id = assignment.staff_id
        JOIN accounts account ON account.id = staff.account_id
        WHERE lower(account.email) = lower(?) AND staff.access_subject = ?
          AND assignment.status = 'active' AND assignment.valid_from <= CURRENT_TIMESTAMP
          AND (assignment.valid_until IS NULL OR assignment.valid_until > CURRENT_TIMESTAMP)`,
      params: [config.staffEmail, accessUser.id],
    },
  ]);

  const accounts = oneResultRows(preflight, 0);
  const staff = oneResultRows(preflight, 1);
  const activeAssignments = oneResultRows(preflight, 2);
  if (accounts.length > 1 || staff.length > 1) fail("D1_IDENTITY_COUNT_INVALID");
  if (accounts.some((row) => !safeOpaqueId(row?.id)
    || typeof row?.email !== "string" || row.email.toLowerCase() !== config.staffEmail)) {
    fail("D1_IDENTITY_MISMATCH");
  }
  if (staff.length === 1) {
    if (accounts.length !== 1
      || staff[0]?.account_id !== accounts[0]?.id
      || staff[0]?.access_subject !== accessUser.id
      || !safeOpaqueId(staff[0]?.id)) {
      fail("D1_IDENTITY_MISMATCH");
    }
  }
  const knownCapabilities = new Set(OWNER_CAPABILITIES);
  if (activeAssignments.some((row) => !knownCapabilities.has(row?.capability))) {
    fail("D1_CAPABILITY_SET_INVALID");
  }

  const mutationBatch = buildBootstrapBatch({
    staffEmail: config.staffEmail,
    accessSubject: accessUser.id,
    makeId,
  });
  const mutationResults = await queryD1(mutationBatch);
  const finalRows = oneResultRows(mutationResults, mutationResults.length - 1);
  if (finalRows.length !== 1) fail("D1_POSTCONDITION_FAILED");
  const final = finalRows[0];
  exactCount(final, "account_count", 1);
  exactCount(final, "admin_role_count", 1);
  exactCount(final, "staff_count", 1);
  exactCount(final, "capability_count", OWNER_CAPABILITIES.length);
  exactCount(final, "active_capability_count", OWNER_CAPABILITIES.length);

  return Object.freeze({
    schemaVersion: 1,
    kind: RECEIPT_KIND,
    result: "pass",
    accessUser: accessUser.created ? "created" : "resolved",
    account: accounts.length === 0 ? "created" : "resolved",
    staffIdentity: staff.length === 0 ? "created" : "activated",
    activeCapabilities: OWNER_CAPABILITIES.length,
    sensitiveValuesRecorded: false,
  });
}

function isMainModule() {
  return Boolean(process.argv[1]) && import.meta.url === pathToFileURL(process.argv[1]).href;
}

if (isMainModule()) {
  bootstrapOwnerStaffAdmin().then(
    (receipt) => process.stdout.write(`${JSON.stringify(receipt)}\n`),
    (error) => {
      const code = error instanceof BootstrapError ? error.code : "BOOTSTRAP_FAILED";
      process.stderr.write(`${JSON.stringify({
        schemaVersion: 1,
        kind: RECEIPT_KIND,
        result: "fail",
        code,
        sensitiveValuesRecorded: false,
      })}\n`);
      process.exitCode = 1;
    },
  );
}
