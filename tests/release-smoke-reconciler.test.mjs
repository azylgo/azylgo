import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import {
  createReleaseSmokeIdentity,
  releaseSmokeEvidenceKey,
} from "../lib/release-smoke-protocol.ts";
import {
  reconcileStaleReleaseSmoke,
  RELEASE_SMOKE_IDENTITY_TTL_MS,
  RELEASE_SMOKE_OAUTH_MAX_LIFETIME_MS,
  RELEASE_SMOKE_OAUTH_MIN_LIFETIME_MS,
  ReleaseSmokeReconcileError,
} from "../lib/release-smoke-reconciler.ts";

const NOW = new Date("2026-08-27T12:00:00.000Z");
const OLD = new Date("2026-08-27T10:00:00.000Z");
const FRESH = new Date("2026-08-27T11:30:00.000Z");
const BUILD_SHA = "a".repeat(40);
const SECRET = "release-smoke-reconciler-secret-32-bytes-minimum";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

class D1StatementMock {
  constructor(owner, sql, values = []) {
    this.owner = owner;
    this.sql = sql;
    this.values = values;
  }

  bind(...values) {
    return new D1StatementMock(this.owner, this.sql, values);
  }

  async first() {
    return this.owner.sqlite.prepare(this.sql).get(...this.values) ?? null;
  }

  async all() {
    return {
      results: this.owner.sqlite.prepare(this.sql).all(...this.values),
      success: true,
      meta: {},
    };
  }

  runSync() {
    const result = this.owner.sqlite.prepare(this.sql).run(...this.values);
    return {
      success: true,
      meta: { changes: Number(result.changes ?? 0) },
      results: [],
    };
  }

  async run() {
    return this.runSync();
  }
}

class D1DatabaseMock {
  constructor() {
    this.sqlite = new DatabaseSync(":memory:");
    this.sqlite.exec("PRAGMA foreign_keys = ON");
  }

  prepare(sql) {
    return new D1StatementMock(this, sql);
  }

  async batch(statements) {
    this.sqlite.exec("BEGIN IMMEDIATE");
    try {
      const results = statements.map((statement) => statement.runSync());
      this.sqlite.exec("COMMIT");
      return results;
    } catch (error) {
      this.sqlite.exec("ROLLBACK");
      throw error;
    }
  }

  close() {
    this.sqlite.close();
  }
}

function createDatabase() {
  const db = new D1DatabaseMock();
  db.sqlite.exec(`
    CREATE TABLE "user" (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      emailVerified INTEGER NOT NULL,
      image TEXT,
      createdAt
    );
    CREATE TABLE "account" (
      id TEXT PRIMARY KEY,
      userId TEXT NOT NULL,
      accountId TEXT NOT NULL,
      providerId TEXT NOT NULL,
      password TEXT,
      accessToken TEXT,
      refreshToken TEXT,
      idToken TEXT
    );
    CREATE TABLE "session" (
      id TEXT PRIMARY KEY,
      userId TEXT NOT NULL
    );
    CREATE TABLE "verification" (
      id TEXT PRIMARY KEY,
      identifier TEXT NOT NULL,
      value TEXT NOT NULL,
      expiresAt NOT NULL
    );
    CREATE TABLE accounts (
      id TEXT PRIMARY KEY,
      auth_user_id TEXT,
      email TEXT NOT NULL UNIQUE COLLATE NOCASE,
      display_name TEXT NOT NULL
    );
    CREATE TABLE representative_profiles (
      id TEXT PRIMARY KEY,
      account_id TEXT NOT NULL UNIQUE,
      account_code TEXT NOT NULL UNIQUE,
      organization_name TEXT,
      code_rotated_at TEXT,
      FOREIGN KEY (account_id) REFERENCES accounts(id)
    );
    CREATE TABLE account_roles (
      id TEXT PRIMARY KEY,
      account_id TEXT NOT NULL,
      role TEXT NOT NULL,
      FOREIGN KEY (account_id) REFERENCES accounts(id)
    );
    CREATE TABLE profile_access_grants (
      id TEXT PRIMARY KEY,
      representative_id TEXT NOT NULL
    );
    CREATE TABLE user_preferences (
      account_id TEXT PRIMARY KEY,
      locale TEXT NOT NULL,
      FOREIGN KEY (account_id) REFERENCES accounts(id)
    );
    CREATE TABLE detention_session_leases (
      auth_user_id TEXT PRIMARY KEY
    );
  `);
  return db;
}

async function smokeIdentity(index, createdAt = OLD) {
  return createReleaseSmokeIdentity({
    secret: SECRET,
    buildSha: BUILD_SHA,
    now: createdAt,
    nonce: new Uint8Array(8).fill(index),
    ttlSeconds: RELEASE_SMOKE_IDENTITY_TTL_MS / 1_000,
  });
}

async function insertCandidate(db, {
  id,
  nonce,
  verified,
  createdAt = OLD,
  withPortal = verified,
}) {
  const smoke = await smokeIdentity(nonce, createdAt);
  const name = `acct_${id}`;
  db.sqlite.prepare(`INSERT INTO "user"
    (id,name,email,emailVerified,image,createdAt) VALUES (?,?,?,?,NULL,?)`).run(
    id,
    name,
    smoke.email,
    verified ? 1 : 0,
    createdAt.toISOString(),
  );
  db.sqlite.prepare(`INSERT INTO "account"
    (id,userId,accountId,providerId,password,accessToken,refreshToken,idToken)
    VALUES (?,?,?,?,?,NULL,NULL,NULL)`).run(
    `credential-${nonce}`,
    id,
    id,
    "credential",
    "opaque-password-hash",
  );
  if (verified) {
    db.sqlite.prepare('INSERT INTO "session"(id,userId) VALUES (?,?)').run(
      `session-${nonce}`,
      id,
    );
  }
  if (withPortal) {
    const portalId = `portal-${nonce}`;
    const representativeId = `representative-${nonce}`;
    db.sqlite.prepare(`INSERT INTO accounts(id,auth_user_id,email,display_name)
      VALUES (?,?,?,?)`).run(portalId, id, smoke.email, smoke.email);
    db.sqlite.prepare(`INSERT INTO representative_profiles
      (id,account_id,account_code,organization_name,code_rotated_at)
      VALUES (?,?,?,NULL,NULL)`).run(
      representativeId,
      portalId,
      "AG-R-23456-23456-23456-23456-23456",
    );
    return { ...smoke, id, name, portalId, representativeId };
  }
  return { ...smoke, id, name, portalId: null, representativeId: null };
}

function oauthMarker(candidate) {
  return candidate.evidenceKey.split("/").at(-1).replace(/\.json$/, "");
}

function insertOAuthState(db, candidate, {
  character,
  provider = character === "p" ? "apple" : "google",
  expiresAt = Date.parse("2026-08-27T10:10:00.000Z"),
  payload = {},
  storedValue,
} = {}) {
  const identifier = String(character || "g").repeat(32);
  const value = storedValue ?? JSON.stringify({
    azylgoReleaseSmoke: oauthMarker(candidate),
    azylgoReleaseSmokeProvider: provider,
    callbackURL: "/onboarding",
    codeVerifier: "v".repeat(128),
    errorURL: "/rejestracja?lang=pl&returnTo=%2Fonboarding&oauthError=1",
    expiresAt,
    newUserURL: "/onboarding",
    oauthState: identifier,
    requestSignUp: true,
    ...payload,
  });
  const id = `oauth-state-${character || "g"}-${candidate.id}`;
  db.sqlite.prepare(`INSERT INTO "verification"(id,identifier,value,expiresAt)
    VALUES (?,?,?,?)`).run(id, identifier, value, expiresAt);
  return { id, identifier, value, expiresAt };
}

function captureObject(key, uploaded = OLD, overrides = {}) {
  return {
    key,
    version: "version-1",
    size: 1_024,
    etag: "etag-1",
    httpEtag: '"etag-1"',
    uploaded,
    checksums: {},
    storageClass: "Standard",
    httpMetadata: {
      contentType: "application/json; charset=utf-8",
      cacheControl: "no-store",
    },
    customMetadata: {
      kind: "release-smoke-capture",
      build: BUILD_SHA,
    },
    ...overrides,
  };
}

function bucketWith(objects, { truncated = false, failDelete = false } = {}) {
  const deleted = [];
  return {
    deleted,
    async list(options) {
      assert.deepEqual(options, {
        prefix: "internal/release-smoke/v1/",
        limit: 1_000,
        include: ["httpMetadata", "customMetadata"],
      });
      return truncated
        ? { objects, delimitedPrefixes: [], truncated: true, cursor: "next" }
        : { objects, delimitedPrefixes: [], truncated: false };
    },
    async delete(keys) {
      if (failDelete) throw new Error("R2 unavailable");
      deleted.push(...(Array.isArray(keys) ? keys : [keys]));
    },
  };
}

function operationRecorder() {
  const calls = {
    ensureSchema: 0,
    finishDeletionLocks: [],
    deleteUnverified: [],
    scheduleVerified: [],
  };
  return {
    calls,
    operations: {
      async ensureSchema() {
        calls.ensureSchema += 1;
      },
      async finishDeletionLocks(input) {
        calls.finishDeletionLocks.push(input);
        return 2;
      },
      async deleteUnverified(input) {
        calls.deleteUnverified.push(input);
        return true;
      },
      async scheduleVerified(input) {
        calls.scheduleVerified.push(input);
        return {
          deletionPending: true,
          purgeNotBefore: new Date(input.now.getTime() + 16 * 60_000).toISOString(),
        };
      },
    },
  };
}

function assertCode(code) {
  return (error) => error instanceof ReleaseSmokeReconcileError && error.code === code;
}

test("stale release-smoke cleanup deletes only old captures and dispatches exact minimal accounts", async () => {
  const db = createDatabase();
  const unverified = await insertCandidate(db, {
    id: "11111111-1111-4111-8111-111111111111",
    nonce: 1,
    verified: false,
  });
  const verified = await insertCandidate(db, {
    id: "22222222-2222-4222-8222-222222222222",
    nonce: 2,
    verified: true,
  });
  insertOAuthState(db, verified, { character: "g" });
  insertOAuthState(db, verified, { character: "p" });
  await insertCandidate(db, {
    id: "33333333-3333-4333-8333-333333333333",
    nonce: 3,
    verified: false,
    createdAt: FRESH,
  });
  const oldCapture = await releaseSmokeEvidenceKey(unverified.identity);
  const freshCapture = await releaseSmokeEvidenceKey(verified.identity);
  const bucket = bucketWith([
    captureObject(oldCapture, OLD),
    captureObject(freshCapture, FRESH),
  ]);
  const { calls, operations } = operationRecorder();

  const summary = await reconcileStaleReleaseSmoke({
    bindings: { db, bucket },
    now: NOW,
    operations,
  });

  assert.deepEqual(summary, {
    staleCapturesDeleted: 1,
    expiredOAuthVerificationRowsDeleted: 2,
    deletionLocksCompleted: 2,
    unverifiedAccountsDeleted: 1,
    verifiedAccountsScheduled: 1,
  });
  assert.deepEqual(bucket.deleted, [oldCapture]);
  assert.equal(calls.ensureSchema, 1);
  assert.equal(calls.finishDeletionLocks.length, 1);
  assert.equal(calls.finishDeletionLocks[0].maxItems, 25);
  assert.deepEqual(calls.deleteUnverified.map((call) => call.authUserId), [unverified.id]);
  assert.equal(calls.deleteUnverified[0].createdAtOrBefore, "2026-08-27T11:00:00.000Z");
  assert.deepEqual(calls.scheduleVerified.map((call) => call.authUserId), [verified.id]);
  assert.equal(calls.scheduleVerified[0].authEmail, verified.email);
  assert.equal(calls.scheduleVerified[0].emailVerified, true);
  assert.equal(db.sqlite.prepare('SELECT COUNT(*) AS count FROM "verification"').get().count, 0);
  assert.doesNotMatch(JSON.stringify(summary), /rs1-|@|11111111|22222222/);
  db.close();
});

test("a stale portal display-name drift fails closed before any cleanup mutation", async () => {
  const db = createDatabase();
  const candidate = await insertCandidate(db, {
    id: "34343434-3434-4343-8343-343434343434",
    nonce: 34,
    verified: true,
  });
  db.sqlite.prepare("UPDATE accounts SET display_name = ? WHERE id = ?").run(
    candidate.name,
    candidate.portalId,
  );
  const bucket = bucketWith([]);
  const { calls, operations } = operationRecorder();

  await assert.rejects(
    reconcileStaleReleaseSmoke({ bindings: { db, bucket }, now: NOW, operations }),
    assertCode("RECONCILE_SCOPE_UNSAFE"),
  );
  assert.deepEqual(bucket.deleted, []);
  assert.equal(calls.finishDeletionLocks.length, 0);
  assert.equal(calls.deleteUnverified.length, 0);
  assert.equal(calls.scheduleVerified.length, 0);
  db.close();
});

test("a privileged or non-minimal account fails closed before any cleanup mutation", async () => {
  const db = createDatabase();
  const candidate = await insertCandidate(db, {
    id: "44444444-4444-4444-8444-444444444444",
    nonce: 4,
    verified: true,
  });
  db.sqlite.prepare("INSERT INTO account_roles(id,account_id,role) VALUES (?,?,?)").run(
    "role-4",
    candidate.portalId,
    "system_admin",
  );
  const key = await releaseSmokeEvidenceKey(candidate.identity);
  const bucket = bucketWith([captureObject(key)]);
  const { calls, operations } = operationRecorder();

  await assert.rejects(
    reconcileStaleReleaseSmoke({ bindings: { db, bucket }, now: NOW, operations }),
    assertCode("RECONCILE_SCOPE_UNSAFE"),
  );
  assert.deepEqual(bucket.deleted, []);
  assert.equal(calls.finishDeletionLocks.length, 0);
  assert.equal(calls.deleteUnverified.length, 0);
  assert.equal(calls.scheduleVerified.length, 0);
  db.close();
});

test("unexpected R2 state and unavailable deletion fail closed before account mutation", async (t) => {
  const cases = [
    {
      name: "unknown key under the internal prefix",
      bucket: bucketWith([captureObject("internal/release-smoke/v1/unexpected.json")]),
      code: "RECONCILE_SCOPE_UNSAFE",
    },
    {
      name: "capture metadata drift",
      bucket: bucketWith([captureObject(
        `internal/release-smoke/v1/${"a".repeat(64)}.json`,
        OLD,
        { customMetadata: { kind: "other", build: BUILD_SHA } },
      )]),
      code: "RECONCILE_SCOPE_UNSAFE",
    },
    {
      name: "truncated bounded scan",
      bucket: bucketWith([], { truncated: true }),
      code: "RECONCILE_STORAGE_UNAVAILABLE",
    },
    {
      name: "failed stale-object deletion",
      bucket: bucketWith([
        captureObject(`internal/release-smoke/v1/${"b".repeat(64)}.json`),
      ], { failDelete: true }),
      code: "RECONCILE_STORAGE_UNAVAILABLE",
    },
  ];

  for (const scenario of cases) {
    await t.test(scenario.name, async () => {
      const db = createDatabase();
      await insertCandidate(db, {
        id: "55555555-5555-4555-8555-555555555555",
        nonce: 5,
        verified: false,
      });
      const { calls, operations } = operationRecorder();
      await assert.rejects(
        reconcileStaleReleaseSmoke({
          bindings: { db, bucket: scenario.bucket },
          now: NOW,
          operations,
        }),
        assertCode(scenario.code),
      );
      assert.equal(calls.finishDeletionLocks.length, 0);
      assert.equal(calls.deleteUnverified.length, 0);
      assert.equal(calls.scheduleVerified.length, 0);
      db.close();
    });
  }
});

test("OAuth fallback rejects fresh, malformed, over-broad or unverified marker rows before mutation", async (t) => {
  const cases = [
    {
      name: "state has not expired",
      verified: true,
      insert(db, candidate) {
        insertOAuthState(db, candidate, {
          character: "f",
          expiresAt: Date.parse("2026-08-27T12:10:00.000Z"),
        });
      },
    },
    {
      name: "callback is not the canonical onboarding callback",
      verified: true,
      insert(db, candidate) {
        insertOAuthState(db, candidate, { character: "c", payload: { callbackURL: "/konto" } });
      },
    },
    {
      name: "payload has an unrecognized field",
      verified: true,
      insert(db, candidate) {
        insertOAuthState(db, candidate, { character: "x", payload: { unexpected: true } });
      },
    },
    {
      name: "marker is embedded in malformed JSON",
      verified: true,
      insert(db, candidate) {
        insertOAuthState(db, candidate, {
          character: "m",
          storedValue: `{"azylgoReleaseSmoke":"${oauthMarker(candidate)}"`,
        });
      },
    },
    {
      name: "OAuth state is attached to an unverified account",
      verified: false,
      insert(db, candidate) {
        insertOAuthState(db, candidate, { character: "u" });
      },
    },
    {
      name: "two rows claim the same provider intent",
      verified: true,
      expectedRows: 2,
      insert(db, candidate) {
        insertOAuthState(db, candidate, { character: "g", provider: "google" });
        insertOAuthState(db, candidate, { character: "h", provider: "google" });
      },
    },
  ];

  for (let index = 0; index < cases.length; index += 1) {
    const scenario = cases[index];
    await t.test(scenario.name, async () => {
      const db = createDatabase();
      const candidate = await insertCandidate(db, {
        id: `66666666-6666-4666-8666-66666666666${index}`,
        nonce: 6 + index,
        verified: scenario.verified,
      });
      scenario.insert(db, candidate);
      const bucket = bucketWith([]);
      const { calls, operations } = operationRecorder();

      await assert.rejects(
        reconcileStaleReleaseSmoke({ bindings: { db, bucket }, now: NOW, operations }),
        assertCode("RECONCILE_SCOPE_UNSAFE"),
      );
      assert.equal(
        db.sqlite.prepare('SELECT COUNT(*) AS count FROM "verification"').get().count,
        scenario.expectedRows ?? 1,
      );
      assert.deepEqual(bucket.deleted, []);
      assert.equal(calls.finishDeletionLocks.length, 0);
      assert.equal(calls.deleteUnverified.length, 0);
      assert.equal(calls.scheduleVerified.length, 0);
      db.close();
    });
  }
});

test("OAuth fallback leaves a foreign 64-hex marker untouched instead of guessing ownership", async () => {
  const db = createDatabase();
  const candidate = await insertCandidate(db, {
    id: "77777777-7777-4777-8777-777777777777",
    nonce: 17,
    verified: true,
  });
  insertOAuthState(db, candidate, {
    character: "z",
    payload: { azylgoReleaseSmoke: "f".repeat(64) },
  });
  const { operations } = operationRecorder();

  const summary = await reconcileStaleReleaseSmoke({
    bindings: { db, bucket: bucketWith([]) },
    now: NOW,
    operations,
  });

  assert.equal(summary.expiredOAuthVerificationRowsDeleted, 0);
  assert.equal(db.sqlite.prepare('SELECT COUNT(*) AS count FROM "verification"').get().count, 1);
  db.close();
});

test("OAuth deletion guard rolls back when the validated row changes before the batch", async () => {
  const db = createDatabase();
  const candidate = await insertCandidate(db, {
    id: "88888888-8888-4888-8888-888888888888",
    nonce: 18,
    verified: true,
  });
  const oauth = insertOAuthState(db, candidate, { character: "r" });
  const originalBatch = db.batch.bind(db);
  let injected = false;
  db.batch = async (statements) => {
    if (!injected) {
      injected = true;
      db.sqlite.prepare('UPDATE "verification" SET value = ? WHERE id = ?').run(
        JSON.stringify({ azylgoReleaseSmoke: oauthMarker(candidate), changed: true }),
        oauth.id,
      );
    }
    return originalBatch(statements);
  };
  const bucket = bucketWith([]);
  const { calls, operations } = operationRecorder();

  await assert.rejects(
    reconcileStaleReleaseSmoke({ bindings: { db, bucket }, now: NOW, operations }),
    assertCode("RECONCILE_DATABASE_UNAVAILABLE"),
  );
  assert.equal(db.sqlite.prepare('SELECT COUNT(*) AS count FROM "verification"').get().count, 1);
  assert.equal(calls.finishDeletionLocks.length, 0);
  assert.equal(calls.scheduleVerified.length, 0);
  db.close();
});

test("cron OAuth cleanup preserves the bounded legacy Apple row while the live producer is Google-only", async () => {
  const [liveVerifier, reconciler] = await Promise.all([
    read("../scripts/verify-production-live-auth-flow.mjs"),
    read("../lib/release-smoke-reconciler.ts"),
  ]);
  assert.equal(RELEASE_SMOKE_IDENTITY_TTL_MS, 5 * 60_000);
  assert.equal(RELEASE_SMOKE_OAUTH_MIN_LIFETIME_MS, 8 * 60_000);
  assert.equal(RELEASE_SMOKE_OAUTH_MAX_LIFETIME_MS, 12 * 60_000);
  assert.match(liveVerifier, /RELEASE_SMOKE_TTL_SECONDS = 5 \* 60/);
  assert.match(liveVerifier, /azylgoReleaseSmokeProvider: provider/);
  assert.match(liveVerifier, /provider === "google"/);
  assert.doesNotMatch(liveVerifier, /provider === "google" \|\| provider === "apple"/);
  assert.match(reconciler, /provider !== "google" && provider !== "apple"/);
  assert.match(liveVerifier, /rowExpiresAt >= startedAt \+ \(8 \* 60_000\)/);
  assert.match(liveVerifier, /rowExpiresAt <= startedAt \+ \(12 \* 60_000\)/);
});

test("production runtime exposes no cleanup endpoint and schedules bounded purpose-specific crons", async () => {
  const [worker, wrangler, vite, baseline] = await Promise.all([
    read("../worker/index.ts"),
    read("../wrangler.jsonc"),
    read("../vite.config.ts"),
    read("../scripts/verify-life-to-law-production-baseline.mjs"),
  ]);
  assert.match(worker, /async scheduled\(controller: ScheduledController, env: Env\)/);
  assert.match(worker, /await reconcileStaleReleaseSmoke\(/);
  assert.doesNotMatch(worker, /release-smoke-cleanup|reconcile-release-smoke/);
  assert.deepEqual(JSON.parse(wrangler).triggers, { crons: ["17 * * * *", "*/5 * * * *"] });
  assert.match(vite, /triggers:\s*\{\s*crons:\s*\["17 \* \* \* \*", "\*\/5 \* \* \* \*"\]/);
  assert.match(baseline, /EXPECTED_RELEASE_SMOKE_CRON = "17 \* \* \* \*"/);
  assert.match(baseline, /EXPECTED_PRIVATE_AI_ACK_CRON = "\*\/5 \* \* \* \*"/);
  assert.match(worker, /controller\.cron === PRIVATE_AI_ACK_RECONCILE_CRON[\s\S]*minimumAgeMinutes: 1/);
});
