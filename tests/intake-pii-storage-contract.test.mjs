import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("Intake R1 encrypts every approved identity field before D1 writes", async () => {
  const storage = await read("../db/intake-r1.ts");
  assert.match(storage, /const pii = await encryptDraftPii\(input, id, keyring\)/);
  assert.match(storage, /const pii = await encryptDraftPii\(input, draftId, keyring\)/);

  const initializeWrite = storage.slice(
    storage.indexOf("INSERT INTO intake_r1_drafts"),
    storage.indexOf("INSERT OR IGNORE INTO intake_r1_citizenships"),
  );
  const saveWrite = storage.slice(
    storage.indexOf("UPDATE intake_r1_drafts SET", storage.indexOf("saveIntakeR1Draft")),
    storage.indexOf("DELETE FROM intake_r1_citizenships", storage.indexOf("saveIntakeR1Draft")),
  );
  for (const write of [initializeWrite, saveWrite]) {
    assert.match(write, /pii\.given_names/);
    assert.match(write, /pii\.family_name/);
    assert.match(write, /pii\.birth_date/);
    assert.match(write, /pii\.tztc_number/);
    assert.match(write, /pii\.tztc_issued_at/);
    assert.match(write, /pii\.tztc_expires_at/);
    assert.match(write, /pii\.phone_e164/);
    assert.doesNotMatch(write, /input\.(?:givenNames|familyName|birthDate|tztcNumber|tztcIssuedAt|tztcExpiresAt|phone)/);
  }
});

test("field and immutable revision identities are authenticated as AAD", async () => {
  const storage = await read("../db/intake-r1.ts");
  assert.match(storage, /draft:\$\{draftId\}:field:\$\{field\}/);
  assert.match(storage, /draft:\$\{draftId\}:revision:\$\{version\}:payload/);
  assert.match(storage, /encryptIntakePiiJson\([\s\S]*revisionPiiContext\(draftId, version\)/);
  assert.doesNotMatch(storage, /function revisionPayload\(/);
  assert.match(storage, /\.bind\(initialization, revision, id, mutationId\)/);
  assert.match(storage, /\.bind\(revision, accountId, mutationId\)/);
});

test("plaintext and previous-key rows have an explicit CAS-safe on-access migration", async () => {
  const [storage, schema] = await Promise.all([
    read("../db/intake-r1.ts"),
    read("../db/intake-r1-schema.ts"),
  ]);
  assert.match(storage, /version: 2,[\s\S]*CREATE TABLE IF NOT EXISTS intake_r1_pii_migrations/);
  assert.match(schema, /intakeR1PiiMigrations/);
  assert.match(storage, /ensureIntakePiiAtRest\(db, draftId, keyring\)/);
  assert.match(storage, /migrateStoredPiiValue/);
  assert.match(storage, /WHERE id = \? AND version = \? AND given_names = \?/);
  assert.match(storage, /AND NOT EXISTS \([\s\S]*substr\(payload_json, 1, \?\) <> \?/);
  assert.match(storage, /ON CONFLICT\(draft_id\) DO UPDATE SET/);
  assert.match(storage, /if \(results\.at\(-1\)\?\.meta\.changes\) return/);
});

test("storage fails closed without a current key source and emits no PII logs", async () => {
  const [storage, crypto] = await Promise.all([
    read("../db/intake-r1.ts"),
    read("../lib/intake-pii-crypto.ts"),
  ]);
  assert.match(storage, /loadIntakePiiKeyring\(\)/);
  assert.match(storage, /PII_KEY_UNAVAILABLE/);
  assert.match(storage, /PII_DATA_UNAVAILABLE/);
  assert.match(crypto, /INTAKE_PII_KEY_CURRENT/);
  assert.match(crypto, /INTAKE_PII_KEY_PREVIOUS/);
  assert.match(crypto, /source\.get\(\)/);
  assert.match(crypto, /typeof source === "string" && source\.trim\(\)/);
  assert.match(crypto, /throw new IntakePiiCryptoError\("KEY_UNAVAILABLE"\)/);
  assert.doesNotMatch(storage, /console\.(?:log|info|warn|error)/);
  assert.doesNotMatch(crypto, /console\.(?:log|info|warn|error)/);
});
