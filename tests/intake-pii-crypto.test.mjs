import assert from "node:assert/strict";
import test from "node:test";
import {
  IntakePiiCryptoError,
  createIntakePiiKeyring,
  decryptIntakePiiJson,
  decryptIntakePiiText,
  encryptIntakePiiJson,
  encryptIntakePiiText,
  isIntakePiiEnvelope,
  loadIntakePiiKeyring,
} from "../lib/intake-pii-crypto.ts";

function secret(seed) {
  const bytes = Uint8Array.from({ length: 32 }, (_, index) => (seed + index) % 256);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

test("AES-GCM envelopes round-trip Unicode PII without exposing plaintext", async () => {
  const keyring = await createIntakePiiKeyring({
    current: { id: "k2026_01", secret: secret(1) },
  });
  const plaintext = "Amina ??????? ????";
  const first = await encryptIntakePiiText(plaintext, "intake:one:givenNames", keyring);
  const second = await encryptIntakePiiText(plaintext, "intake:one:givenNames", keyring);
  assert.equal(isIntakePiiEnvelope(first), true);
  assert.equal(first.includes(plaintext), false);
  assert.notEqual(first, second);
  assert.equal(await decryptIntakePiiText(first, "intake:one:givenNames", keyring), plaintext);
});

test("AAD binds an envelope to its account record and field", async () => {
  const keyring = await createIntakePiiKeyring({
    current: { id: "current", secret: secret(2) },
  });
  const envelope = await encryptIntakePiiText("+48123123123", "intake:one:phone", keyring);
  await assert.rejects(
    decryptIntakePiiText(envelope, "intake:two:phone", keyring),
    (error) => error instanceof IntakePiiCryptoError && error.code === "DECRYPT_FAILED",
  );
  await assert.rejects(
    decryptIntakePiiText(envelope, "intake:one:birthDate", keyring),
    (error) => error instanceof IntakePiiCryptoError && error.code === "DECRYPT_FAILED",
  );
});

test("tampering is rejected and old key ids remain decryptable during rotation", async () => {
  const oldRing = await createIntakePiiKeyring({
    current: { id: "old", secret: secret(3) },
  });
  const envelope = await encryptIntakePiiText("TZTC-123", "intake:one:tztc", oldRing);
  const rotated = await createIntakePiiKeyring({
    current: { id: "new", secret: secret(4) },
    previous: { id: "old", secret: secret(3) },
  });
  assert.equal(await decryptIntakePiiText(envelope, "intake:one:tztc", rotated), "TZTC-123");

  const last = envelope.at(-1);
  const tampered = envelope.slice(0, -1) + (last === "A" ? "B" : "A");
  await assert.rejects(
    decryptIntakePiiText(tampered, "intake:one:tztc", rotated),
    (error) => error instanceof IntakePiiCryptoError && error.code === "DECRYPT_FAILED",
  );
});

test("JSON snapshots use the same authenticated envelope", async () => {
  const keyring = await createIntakePiiKeyring({
    current: { id: "json", secret: secret(5) },
  });
  const value = { name: "Amina", birthDate: "1990-01-15", citizenships: ["AF"] };
  const envelope = await encryptIntakePiiJson(value, "intake:one:revision:2", keyring);
  assert.deepEqual(
    await decryptIntakePiiJson(envelope, "intake:one:revision:2", keyring),
    value,
  );
});

test("invalid key material and unencrypted values fail closed", async () => {
  await assert.rejects(
    createIntakePiiKeyring({ current: { id: "key", secret: "short" } }),
    (error) => error instanceof IntakePiiCryptoError && error.code === "KEY_UNAVAILABLE",
  );
  const keyring = await createIntakePiiKeyring({
    current: { id: "key", secret: secret(6) },
  });
  await assert.rejects(
    decryptIntakePiiText("plain personal data", "intake:one:name", keyring),
    (error) => error instanceof IntakePiiCryptoError && error.code === "INVALID_ENVELOPE",
  );
});

test("Secrets Store bindings support rotation and fail closed on access errors", async () => {
  const currentSecret = secret(7);
  const previousSecret = secret(8);
  const ring = await loadIntakePiiKeyring({
    INTAKE_PII_KEY_ID: "current",
    INTAKE_PII_KEY_CURRENT: { get: async () => currentSecret },
    INTAKE_PII_PREVIOUS_KEY_ID: "previous",
    INTAKE_PII_KEY_PREVIOUS: { get: async () => previousSecret },
  });
  assert.equal(ring.currentId, "current");
  assert.deepEqual([...ring.keys.keys()], ["current", "previous"]);

  await assert.rejects(
    loadIntakePiiKeyring({
      INTAKE_PII_KEY_ID: "current",
      INTAKE_PII_KEY_CURRENT: {
        get: async () => {
          throw new Error("provider detail must not escape");
        },
      },
    }),
    (error) => error instanceof IntakePiiCryptoError && error.code === "KEY_UNAVAILABLE",
  );
  await assert.rejects(
    loadIntakePiiKeyring({
      INTAKE_PII_KEY_ID: "current",
      INTAKE_PII_KEY_CURRENT: { get: async () => currentSecret },
      INTAKE_PII_PREVIOUS_KEY_ID: "previous",
    }),
    (error) => error instanceof IntakePiiCryptoError && error.code === "KEY_UNAVAILABLE",
  );
});

test("temporary deployments can read one ordinary Worker secret without weakening key validation", async () => {
  const currentSecret = secret(9);
  const ring = await loadIntakePiiKeyring({
    INTAKE_PII_KEY_ID: "temporary_2026_08",
    INTAKE_PII_KEY_CURRENT: currentSecret,
  });
  assert.equal(ring.currentId, "temporary_2026_08");
  assert.deepEqual([...ring.keys.keys()], ["temporary_2026_08"]);
  await assert.rejects(
    loadIntakePiiKeyring({
      INTAKE_PII_KEY_ID: "temporary_2026_08",
      INTAKE_PII_KEY_CURRENT: "   ",
    }),
    (error) => error instanceof IntakePiiCryptoError && error.code === "KEY_UNAVAILABLE",
  );
});
