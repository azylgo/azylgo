import assert from "node:assert/strict";
import test from "node:test";

import {
  BootstrapError,
  OWNER_CAPABILITIES,
  bootstrapOwnerStaffAdmin,
  boundedJson,
  resolveAccessUser,
  validateEnvironment,
} from "../scripts/bootstrap-owner-staff-admin.mjs";

const ENVIRONMENT = Object.freeze({
  CLOUDFLARE_EMAIL: "cloudflare-owner@example.test",
  CLOUDFLARE_API_KEY: "0123456789abcdef0123456789abcdef01234",
  CLOUDFLARE_ACCESS_API_TOKEN: "access-token-0123456789abcdef0123456789",
  CLOUDFLARE_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
  AZYLGO_CORE_D1_ID: "01234567-89ab-cdef-0123-456789abcdef",
  AZYLGO_STAFF_ACCESS_EMAIL: "Owner@Example.test",
});
const SUBJECT = "01234567-89ab-cdef-0123-456789abcdef";

function response(payload, status = 200, headers = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

function d1Result(rowsByStatement) {
  return response({
    success: true,
    result: rowsByStatement.map((results) => ({ success: true, results })),
  });
}

function finalCounts() {
  return [{
    account_count: 1,
    admin_role_count: 1,
    staff_count: 1,
    capability_count: 11,
    active_capability_count: 11,
  }];
}

test("bootstrap creates the exact Access owner and idempotently activates one D1 admin with all capabilities", async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url: String(url), init });
    if (calls.length === 1) return response({ success: true, result: [], result_info: { total_count: 0 } });
    if (calls.length === 2) {
      return response({ success: true, result: { id: SUBJECT, email: "owner@example.test" } });
    }
    if (calls.length === 3) return d1Result([[], [], []]);
    if (calls.length === 4) return d1Result(Array.from({ length: 16 }, () => []).concat([finalCounts()]));
    throw new Error("unexpected request");
  };
  let sequence = 0;
  const receipt = await bootstrapOwnerStaffAdmin({
    environment: ENVIRONMENT,
    fetchImpl,
    makeId: () => `00000000-0000-4000-8000-${String(++sequence).padStart(12, "0")}`,
  });

  assert.equal(calls.length, 4);
  assert.match(calls[0].url, /\/access\/users\?email=owner%40example\.test$/);
  assert.equal(calls[0].init.method, "GET");
  assert.equal(calls[0].init.headers.authorization, `Bearer ${ENVIRONMENT.CLOUDFLARE_ACCESS_API_TOKEN}`);
  assert.equal(calls[0].init.headers["x-auth-key"], undefined);
  assert.deepEqual(JSON.parse(calls[1].init.body), { email: "owner@example.test", name: "AzylGo Owner" });
  assert.equal(calls[2].init.headers["x-auth-email"], ENVIRONMENT.CLOUDFLARE_EMAIL);
  assert.equal(calls[2].init.headers["x-auth-key"], ENVIRONMENT.CLOUDFLARE_API_KEY);
  assert.equal(calls[2].init.headers.authorization, undefined);

  const mutation = JSON.parse(calls[3].init.body).batch;
  assert.equal(mutation.length, 17);
  assert.match(mutation[0].sql, /CREATE TABLE IF NOT EXISTS account_roles/);
  assert.match(mutation[1].sql, /CREATE INDEX IF NOT EXISTS account_role_lookup_idx/);
  assert.match(mutation[3].sql, /'system_admin', 'admin'/);
  assert.match(mutation[4].sql, /staff_identities\.access_subject = excluded\.access_subject/);
  assert.match(mutation[4].sql, /revision = staff_identities\.revision \+ 1/);
  assert.deepEqual(mutation.slice(5, 16).map((statement) => statement.params[1]), OWNER_CAPABILITIES);
  assert.ok(mutation.slice(5, 16).every((statement) => /revision = staff_capability_assignments\.revision \+ 1/.test(statement.sql)));
  assert.deepEqual(receipt, {
    schemaVersion: 1,
    kind: "azylgo-owner-staff-admin-bootstrap",
    result: "pass",
    accessUser: "created",
    account: "created",
    staffIdentity: "created",
    activeCapabilities: 11,
    sensitiveValuesRecorded: false,
  });
  const serialized = JSON.stringify(receipt);
  assert.doesNotMatch(serialized, /owner@example|01234567-89ab|0123456789abcdef/);
});

test("bootstrap resolves existing exact identities without creating a second Access user", async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url: String(url), init });
    if (calls.length === 1) {
      return response({
        success: true,
        result: [{ id: SUBJECT, email: "OWNER@example.test" }],
        result_info: { total_count: 1 },
      });
    }
    if (calls.length === 2) {
      return d1Result([
        [{ id: "account-existing", email: "owner@example.test" }],
        [{ id: "staff-existing", account_id: "account-existing", access_subject: SUBJECT, status: "active" }],
        OWNER_CAPABILITIES.map((capability) => ({ capability })),
      ]);
    }
    if (calls.length === 3) return d1Result(Array.from({ length: 16 }, () => []).concat([finalCounts()]));
    throw new Error("unexpected request");
  };

  const receipt = await bootstrapOwnerStaffAdmin({ environment: ENVIRONMENT, fetchImpl });
  assert.equal(calls.length, 3);
  assert.equal(calls.filter((call) => call.url.includes("/access/users")).length, 1);
  assert.equal(receipt.accessUser, "resolved");
  assert.equal(receipt.account, "resolved");
  assert.equal(receipt.staffIdentity, "activated");
});

test("bootstrap rejects ambiguous or mismatched Access users and oversized responses", async () => {
  const config = validateEnvironment(ENVIRONMENT);
  await assert.rejects(
    resolveAccessUser(config, async () => response({
      success: true,
      result: [
        { id: SUBJECT, email: "owner@example.test" },
        { id: "11234567-89ab-cdef-0123-456789abcdef", email: "owner@example.test" },
      ],
    })),
    (error) => error instanceof BootstrapError && error.code === "ACCESS_USER_COUNT_INVALID",
  );
  await assert.rejects(
    resolveAccessUser(config, async () => response({
      success: true,
      result: [{ id: SUBJECT, email: "someone-else@example.test" }],
    })),
    (error) => error instanceof BootstrapError && error.code === "ACCESS_USER_MISMATCH",
  );
  await assert.rejects(
    boundedJson(response({ success: true }, 200, { "content-length": "512001" })),
    (error) => error instanceof BootstrapError && error.code === "OVERSIZED_CLOUDFLARE_RESPONSE",
  );
  assert.throws(
    () => validateEnvironment({ ...ENVIRONMENT, CLOUDFLARE_API_KEY: "bad\r\nkey" }),
    (error) => error instanceof BootstrapError && error.code === "INVALID_ENVIRONMENT",
  );
});
