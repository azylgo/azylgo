import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import {
  accountDeletionLockRows,
  acquireAccountDeletionLock,
} from "../lib/account-deletion-lock.ts";
import {
  ACCOUNT_DELETION_QUIESCENCE_MS,
  authRetentionTimestampIsDue,
  deleteUnverifiedAuthAccountRecord,
  intakeRetentionCutoffs,
  purgeExpiredVerificationRows,
  runFailClosedR2ThenDatabase,
} from "../lib/intake-retention.ts";
import {
  unverifiedAccountDeletionMessages,
  verifiedAccountDeletionMessages,
} from "../app/content/account-deletion-r1.ts";
import { validVerifiedAccountDeletionConfirmation } from "../lib/verified-account-deletion.ts";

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

test("retention cutoffs and Better Auth timestamps support text and epoch-ms", () => {
  const now = new Date("2026-08-09T12:00:00.000Z");
  const cutoffs = intakeRetentionCutoffs(now);
  assert.equal(cutoffs.unverified, "2026-08-02T12:00:00.000Z");
  assert.equal(cutoffs.inactiveIntake, "2026-07-10T12:00:00.000Z");
  assert.equal(cutoffs.multipart, "2026-08-08T12:00:00.000Z");
  assert.equal(
    authRetentionTimestampIsDue("2026-08-02T12:00:00.000Z", now),
    true,
  );
  assert.equal(
    authRetentionTimestampIsDue(Date.parse("2026-08-02T12:00:00.000Z"), now),
    true,
  );
  assert.equal(
    authRetentionTimestampIsDue(Date.parse("2026-08-10T12:00:00.000Z"), now),
    false,
  );
});

test("expired verification retention accepts text and epoch-ms storage", async () => {
  const db = new D1DatabaseMock();
  db.sqlite.exec(`CREATE TABLE "verification" (
    id TEXT PRIMARY KEY,
    expiresAt
  )`);
  const insert = db.sqlite.prepare(
    'INSERT INTO "verification"(id,expiresAt) VALUES (?,?)',
  );
  insert.run("old-text", "2026-08-01T00:00:00.000Z");
  insert.run("new-text", "2026-08-10T00:00:00.000Z");
  insert.run("old-ms", Date.parse("2026-08-01T00:00:00.000Z"));
  insert.run("new-ms", Date.parse("2026-08-10T00:00:00.000Z"));
  await purgeExpiredVerificationRows(
    db,
    "2026-08-09T00:00:00.000Z",
  );
  assert.deepEqual(
    db.sqlite.prepare('SELECT id FROM "verification" ORDER BY id')
      .all().map((row) => row.id),
    ["new-ms", "new-text"],
  );
  db.close();
});

test("unverified deletion removes only exact user/email verification tokens", async () => {
  const db = new D1DatabaseMock();
  db.sqlite.exec(`
    CREATE TABLE "user" (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL,
      emailVerified INTEGER NOT NULL,
      createdAt
    );
    CREATE TABLE "session" (id TEXT PRIMARY KEY, userId TEXT NOT NULL);
    CREATE TABLE "account" (id TEXT PRIMARY KEY, userId TEXT NOT NULL);
    CREATE TABLE "verification" (
      id TEXT PRIMARY KEY,
      identifier TEXT NOT NULL,
      value TEXT NOT NULL,
      expiresAt
    );
  `);
  const oldIso = "2026-07-01T00:00:00.000Z";
  const oldMs = Date.parse(oldIso);
  const insertUser = db.sqlite.prepare(
    'INSERT INTO "user"(id,email,emailVerified,createdAt) VALUES (?,?,0,?)',
  );
  insertUser.run("user-a", "A@example.test", oldIso);
  insertUser.run("user-b", "b@example.test", oldMs);
  db.sqlite.exec(`
    INSERT INTO "session" VALUES ('session-a','user-a'),('session-b','user-b');
    INSERT INTO "account" VALUES ('account-a','user-a'),('account-b','user-b');
    INSERT INTO "verification" VALUES
      ('verify-a-id','opaque','user-a','2099-01-01'),
      ('verify-a-email','a@example.test','opaque-a','2099-01-01'),
      ('verify-b','b@example.test','opaque-b','2099-01-01'),
      ('verify-near','prefix-a@example.test','opaque-near','2099-01-01'),
      ('verify-json','opaque','{"user":"user-a"}','2099-01-01');
  `);

  assert.equal(await deleteUnverifiedAuthAccountRecord({
    db,
    authUserId: "user-a",
    createdAtOrBefore: "2026-08-02T00:00:00.000Z",
    now: new Date("2026-08-09T00:00:00.000Z"),
  }), true);
  assert.deepEqual(
    db.sqlite.prepare('SELECT id FROM "verification" ORDER BY id')
      .all().map((row) => row.id),
    ["verify-b", "verify-json", "verify-near"],
  );
  assert.equal(
    db.sqlite.prepare('SELECT count(*) AS n FROM "user" WHERE id = ?')
      .get("user-a").n,
    0,
  );
  assert.equal(await deleteUnverifiedAuthAccountRecord({
    db,
    authUserId: "user-b",
    createdAtOrBefore: "2026-08-02T00:00:00.000Z",
    now: new Date("2026-08-09T00:00:00.000Z"),
  }), true);
  db.close();
});

test("deletion lock is atomic, immediately quiesces, and is due after 16 minutes", async () => {
  const db = new D1DatabaseMock();
  db.sqlite.exec("CREATE TABLE marker (id TEXT PRIMARY KEY)");
  db.sqlite.exec("INSERT INTO marker VALUES ('active')");
  const now = "2026-08-09T12:00:00.000Z";
  const due = new Date(Date.parse(now) + ACCOUNT_DELETION_QUIESCENCE_MS)
    .toISOString();
  const lock = await acquireAccountDeletionLock(
    db,
    "user-lock",
    now,
    due,
    [db.prepare("DELETE FROM marker WHERE id = 'active'")],
  );
  assert.equal(lock.acquired, true);
  assert.equal(lock.purgeNotBefore, "2026-08-09T12:16:00.000Z");
  assert.equal(db.sqlite.prepare("SELECT count(*) AS n FROM marker").get().n, 0);
  assert.equal((await accountDeletionLockRows(
    db,
    "2026-08-09T12:15:59.999Z",
    25,
  )).results.length, 0);
  assert.equal((await accountDeletionLockRows(db, due, 25)).results.length, 1);
  db.close();
});

test("R2 failure is fail-closed before database deletion", async () => {
  let databasePurged = false;
  await assert.rejects(
    runFailClosedR2ThenDatabase(
      async () => {
        throw new Error("R2 unavailable");
      },
      async () => {
        databasePurged = true;
      },
    ),
    /R2 unavailable/,
  );
  assert.equal(databasePurged, false);
});

test("final fresh sweep catches a delayed direct PUT before D1/auth purge", async () => {
  const objects = new Set(["opaque-key"]);
  const sweep = async () => objects.delete("opaque-key");
  await sweep();
  assert.equal(objects.size, 0);

  // Simulates a 15-minute presigned PUT issued before the deletion lock.
  objects.add("opaque-key");
  let databasePurged = false;
  await runFailClosedR2ThenDatabase(sweep, async () => {
    databasePurged = true;
  });
  assert.equal(objects.size, 0);
  assert.equal(databasePurged, true);

  const source = await read("../lib/intake-retention.ts");
  const finalPass = source.indexOf("Re-enumerate after quiescence");
  assert.ok(finalPass > 0);
  assert.ok(source.indexOf("accountResources(db, portalAccount.id)", finalPass) > finalPass);
  assert.ok(source.indexOf("deleteR2Resources(bindings.bucket, resources)", finalPass) > finalPass);
  assert.ok(source.indexOf("purgePortalAccount(", finalPass) > finalPass);
});

test("verified deletion confirmation enforces credential and Google-only proofs", async () => {
  const credentialAccounts = [{ providerId: "credential", password: "stored-hash" }];
  const passwordCalls = [];
  const verifyPassword = async (input) => {
    passwordCalls.push(input);
    return input.hash === "stored-hash" && input.password === "correct-password";
  };

  assert.equal(await validVerifiedAccountDeletionConfirmation({
    linkedAccounts: credentialAccounts,
    sessionEmail: "user@example.test",
    confirmation: "correct-password",
    verifyPassword,
  }), true);
  assert.equal(await validVerifiedAccountDeletionConfirmation({
    linkedAccounts: credentialAccounts,
    sessionEmail: "user@example.test",
    confirmation: "wrong-password",
    verifyPassword,
  }), false);
  assert.deepEqual(passwordCalls, [
    { hash: "stored-hash", password: "correct-password" },
    { hash: "stored-hash", password: "wrong-password" },
  ]);

  const mixedCalls = [];
  assert.equal(await validVerifiedAccountDeletionConfirmation({
    linkedAccounts: [
      { providerId: "google" },
      { providerId: "credential", password: "stored-hash" },
    ],
    sessionEmail: "user@example.test",
    confirmation: "user@example.test",
    verifyPassword: async (input) => {
      mixedCalls.push(input);
      return false;
    },
  }), false);
  assert.deepEqual(mixedCalls, [
    { hash: "stored-hash", password: "user@example.test" },
  ]);

  let missingHashVerifyCalls = 0;
  assert.equal(await validVerifiedAccountDeletionConfirmation({
    linkedAccounts: [
      { providerId: "credential", password: null },
      { providerId: "google" },
    ],
    sessionEmail: "user@example.test",
    confirmation: "user@example.test",
    verifyPassword: async () => {
      missingHashVerifyCalls += 1;
      return true;
    },
  }), false);
  assert.equal(missingHashVerifyCalls, 0);

  let oversizedVerifyCalls = 0;
  assert.equal(await validVerifiedAccountDeletionConfirmation({
    linkedAccounts: credentialAccounts,
    sessionEmail: "user@example.test",
    confirmation: "x".repeat(129),
    verifyPassword: async () => {
      oversizedVerifyCalls += 1;
      return true;
    },
  }), false);
  assert.equal(oversizedVerifyCalls, 0);

  const unexpectedVerifier = async () => {
    assert.fail("Non-credential confirmation must not invoke password verification.");
  };
  assert.equal(await validVerifiedAccountDeletionConfirmation({
    linkedAccounts: [{ providerId: "google" }],
    sessionEmail: "  User@Example.Test ",
    confirmation: "\tuser@example.test\n",
    verifyPassword: unexpectedVerifier,
  }), true);
  assert.equal(await validVerifiedAccountDeletionConfirmation({
    linkedAccounts: [{ providerId: "google" }],
    sessionEmail: "user@example.test",
    confirmation: "other@example.test",
    verifyPassword: unexpectedVerifier,
  }), false);
  assert.equal(await validVerifiedAccountDeletionConfirmation({
    linkedAccounts: [{ providerId: "apple" }],
    sessionEmail: "user@example.test",
    confirmation: "user@example.test",
    verifyPassword: unexpectedVerifier,
  }), false);
});

test("verified deletion uses a fresh same-origin custom endpoint and blocks bypass", async () => {
  const [auth, endpoint, ui, retention, portalAuth, portalDb] = await Promise.all([
    read("../lib/auth.ts"),
    read("../lib/verified-account-deletion.ts"),
    read("../app/konto/SelfAccountActionsDeletion.tsx"),
    read("../lib/intake-retention.ts"),
    read("../lib/portal-auth.ts"),
    read("../db/portal.ts"),
  ]);
  assert.match(auth, /deleteUser:\s*\{[\s\S]*?enabled: false/);
  assert.match(auth, /verifiedAccountDeletionPlugin/);
  assert.match(endpoint, /formCsrfMiddleware/);
  assert.match(endpoint, /sensitiveSessionMiddleware/);
  assert.match(endpoint, /freshSessionMiddleware/);
  assert.match(endpoint, /password\.verify/);
  assert.match(endpoint, /findAccounts\(session\.user\.id\)/);
  assert.match(endpoint, /providerId === "google"/);
  assert.match(endpoint, /sessionEmail:\s*session\.user\.email/);
  assert.match(ui, /JSON\.stringify\(\{ confirmation \}\)/);
  assert.match(ui, /maxLength=\{320\}/);
  assert.match(ui, /authR1Messages\(locale\)\.form/);
  assert.match(ui, /type=\{confirmationVisible \? "text" : "password"\}/);
  assert.doesNotMatch(ui, /aria-pressed=\{confirmationVisible\}/);
  assert.match(ui, /aria-controls="delete-account-confirmation"/);
  assert.match(ui, /authCopy\.hidePassword/);
  assert.match(ui, /authCopy\.showPassword/);
  assert.ok((ui.match(/setConfirmationVisible\(false\)/g) ?? []).length >= 2);
  assert.match(ui, /\/api\/auth\/request-account-deletion/);
  assert.match(retention, /status = 'CANCELLED'/);
  assert.match(retention, /failure_code = 'SOURCE_WITHDRAWN'/);
  assert.match(retention, /DELETE FROM "session" WHERE userId = \?/);
  assert.match(retention, /intake_tztc_captures/);
  assert.match(retention, /preferenceDeletionStatements/);
  assert.doesNotMatch(retention, /DELETE FROM\s+(?:intake_)?pii_keys/i);
  assert.doesNotMatch(retention, /console\.(?:log|warn|error)/);
  const finalAuthDelete = retention.lastIndexOf(
    'DELETE FROM "user" WHERE id = ?',
  );
  const receiptAfterDelete = retention.indexOf(
    "conditionalAccountDeletionEventStatement",
    finalAuthDelete,
  );
  assert.ok(finalAuthDelete > 0 && receiptAfterDelete > finalAuthDelete);
  assert.match(retention, /NOT EXISTS \(\s*SELECT 1 FROM "user" WHERE id = \?/);
  assert.match(portalAuth, /accountDeletionLocked/);
  assert.match(portalDb, /ACCOUNT_DELETION_LOCKED_CODE/);
});

test("all deletion confirmations are valid UTF-8 for all 13 locales", async () => {
  const locales = [
    "pl", "en", "uk", "ru", "be", "fr", "ar",
    "fa-AF", "fa-IR", "ps", "ur", "so", "am",
  ];
  assert.deepEqual(Object.keys(verifiedAccountDeletionMessages).sort(), [...locales].sort());
  assert.deepEqual(Object.keys(unverifiedAccountDeletionMessages).sort(), [...locales].sort());
  const source = await read("../app/content/account-deletion-r1.ts");
  assert.doesNotMatch(source, /\uFFFD|\?\?/);
});
