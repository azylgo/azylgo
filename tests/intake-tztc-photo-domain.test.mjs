import assert from "node:assert/strict";
import test from "node:test";
import {
  INTAKE_TZTC_LEGAL_FIELDS,
  INTAKE_TZTC_PHOTO_MAX_BYTES,
  IntakeTztcPhotoError,
  assertConfirmedIntakeTztcFields,
  assertIntakeTztcPhotoBranch,
  extractIntakeTztcFieldCandidates,
  intakeTztcPhotoPurgeDueAt,
  normalizeIntakeTztcPhotoContentType,
  validateIntakeTztcPhotoUpload,
  verifyIntakeTztcPhotoMagic,
} from "../lib/intake-tztc-photo.ts";

function state(overrides = {}) {
  const input = {
    location: "liberty",
    housing: "private_accommodation",
    protectionAccepted: "yes",
    returnDecision: "no",
    identityMethod: "photo",
    givenNames: "Jan",
    familyName: "Kowalski",
    birthDate: "1990-03-02",
    tztcNumber: "ABC123",
    tztcIssuedAt: "2024-05-04",
    tztcExpiresAt: "2025-05-04",
    citizenships: ["PL"],
    stateless: false,
    phone: "",
    ...overrides.input,
  };
  return {
    schemaVersion: 1,
    version: 4,
    status: "draft",
    currentStep: "identity",
    input,
    summary: input,
    validation: { complete: false, nextStep: "identity", issues: [] },
    updatedAt: "2026-08-09T00:00:00.000Z",
    submittedAt: null,
    legacyImported: false,
    ...overrides,
    input,
  };
}

test("photo upload accepts only bounded image types", () => {
  assert.deepEqual(validateIntakeTztcPhotoUpload({
    contentType: "image/jpeg",
    sizeBytes: INTAKE_TZTC_PHOTO_MAX_BYTES,
  }), {
    contentType: "image/jpeg",
    sizeBytes: 16 * 1024 * 1024,
  });
  assert.equal(normalizeIntakeTztcPhotoContentType("image/jpg"), "image/jpeg");
  assert.throws(
    () => validateIntakeTztcPhotoUpload({
      contentType: "image/png",
      sizeBytes: INTAKE_TZTC_PHOTO_MAX_BYTES + 1,
    }),
    (error) => error instanceof IntakeTztcPhotoError
      && error.code === "PHOTO_TOO_LARGE"
      && error.status === 413,
  );
  assert.throws(
    () => validateIntakeTztcPhotoUpload({ contentType: "application/pdf", sizeBytes: 10 }),
    (error) => error instanceof IntakeTztcPhotoError && error.status === 415,
  );
});

test("authoritative magic checking covers the release image set", () => {
  const ascii = (value) => [...Buffer.from(value, "ascii")];
  assert.equal(verifyIntakeTztcPhotoMagic(Uint8Array.from([0xff, 0xd8, 0xff]), "image/jpeg"), "image/jpeg");
  assert.equal(verifyIntakeTztcPhotoMagic(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), "image/png"), "image/png");
  assert.equal(verifyIntakeTztcPhotoMagic(Uint8Array.from(ascii("RIFF1234WEBP")), "image/webp"), "image/webp");
  assert.equal(verifyIntakeTztcPhotoMagic(Uint8Array.from([0, 0, 0, 24, ...ascii("ftypheic")]), "image/heic"), "image/heic");
  assert.throws(
    () => verifyIntakeTztcPhotoMagic(Uint8Array.from(ascii("%PDF-1.7")), "image/jpeg"),
    (error) => error instanceof IntakeTztcPhotoError && error.code === "PHOTO_INTEGRITY_FAILED",
  );
});

test("the photo branch is liberty-only and version-authoritative", () => {
  assert.equal(assertIntakeTztcPhotoBranch(state(), 4).input.location, "liberty");
  assert.throws(
    () => assertIntakeTztcPhotoBranch(state({ input: { location: "detention", identityMethod: "manual" } }), 4),
    (error) => error instanceof IntakeTztcPhotoError
      && error.code === "DETENTION_PHOTO_FORBIDDEN"
      && error.status === 403,
  );
  assert.throws(
    () => assertIntakeTztcPhotoBranch(state(), 3),
    (error) => error instanceof IntakeTztcPhotoError && error.code === "VERSION_CONFLICT",
  );
});

test("labelled OCR text creates editable suggestions without inferring missing facts", () => {
  const parsed = extractIntakeTztcFieldCandidates([
    "IMIĘ / IMIONA: Jan",
    "NAZWISKO: Kowalski",
    "DATA URODZENIA: 02.03.1990",
    "NUMER ZAŚWIADCZENIA: ABC123",
    "DATA WYDANIA: 04.05.2024",
    "TERMIN WAŻNOŚCI: 04.05.2025",
  ].join("\n"), 9200);
  assert.deepEqual(Object.fromEntries(INTAKE_TZTC_LEGAL_FIELDS.map((field) => [
    field,
    parsed[field].value,
  ])), {
    givenNames: "Jan",
    familyName: "Kowalski",
    birthDate: "1990-03-02",
    tztcNumber: "ABC123",
    tztcIssuedAt: "2024-05-04",
    tztcExpiresAt: "2025-05-04",
  });
  assert.ok(INTAKE_TZTC_LEGAL_FIELDS.every((field) => parsed[field].requiresReview));
  const unknown = extractIntakeTztcFieldCandidates("unlabelled handwritten marks", 9999);
  assert.ok(INTAKE_TZTC_LEGAL_FIELDS.every((field) => unknown[field].value === null));
});

test("all six canonical legal fields are required before capture confirmation", () => {
  assert.equal(assertConfirmedIntakeTztcFields(state()).input.tztcNumber, "ABC123");
  assert.throws(
    () => assertConfirmedIntakeTztcFields(state({ input: { tztcExpiresAt: "" } })),
    (error) => error instanceof IntakeTztcPhotoError
      && error.code === "TZTC_FIELDS_NOT_CONFIRMED",
  );
});

test("purge never races a still-valid 15 minute direct PUT", () => {
  const authorizationExpiry = "2026-08-09T12:15:00.000Z";
  assert.equal(
    intakeTztcPhotoPurgeDueAt(authorizationExpiry, new Date("2026-08-09T12:00:00.000Z")),
    "2026-08-09T12:16:00.000Z",
  );
  assert.equal(
    intakeTztcPhotoPurgeDueAt(authorizationExpiry, new Date("2026-08-09T12:20:00.000Z")),
    "2026-08-09T12:21:00.000Z",
  );
});
