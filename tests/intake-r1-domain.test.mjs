import assert from "node:assert/strict";
import test from "node:test";
import {
  INTAKE_R1_COUNTRY_CODES,
  INTAKE_R1_MAX_CITIZENSHIPS,
  buildIntakeR1State,
  emptyIntakeR1Input,
  intakeInputAfterRemoteSave,
  intakeStepAfterFailedSave,
  normalizeIntakeR1Input,
  parseIntakeR1Input,
  parseIntakeR1SituationCorrection,
  validateIntakeR1,
} from "../lib/intake-r1.ts";

test("a failed optimistic save preserves dirty input and does not rewind later navigation", () => {
  const confirmed = complete({ givenNames: "Saved before request" });
  const dirty = complete({ givenNames: "Typed while request was pending" });

  assert.equal(intakeInputAfterRemoteSave(dirty, confirmed, true), dirty);
  assert.equal(intakeInputAfterRemoteSave(dirty, confirmed, false), confirmed);
  assert.equal(
    intakeStepAfterFailedSave("identity", "protection", "location"),
    "identity",
  );
  assert.equal(
    intakeStepAfterFailedSave("protection", "protection", "location"),
    "location",
  );
});

function complete(overrides = {}) {
  return normalizeIntakeR1Input({
    ...emptyIntakeR1Input(),
    location: "liberty",
    housing: "private_accommodation",
    protectionAccepted: "yes",
    returnDecision: "unknown",
    identityMethod: "manual",
    givenNames: "Amina",
    familyName: "Rahimi",
    birthDate: "1990-01-15",
    tztcNumber: "TZTC-123",
    tztcIssuedAt: "2025-01-01",
    tztcExpiresAt: "2026-12-31",
    citizenships: ["AF"],
    stateless: false,
    phone: "+48123123123",
    ...overrides,
  });
}

test("a complete liberty intake accepts all three approved housing branches", () => {
  for (const housing of [
    "open_centre",
    "private_accommodation",
    "no_stable_housing",
  ]) {
    assert.deepEqual(
      validateIntakeR1(
        complete({ housing }),
        new Date("2026-08-08T12:00:00Z"),
      ).issues,
      [],
    );
  }
});

test("detention forces manual identity entry and removes housing and TZTC", () => {
  const input = complete({
    location: "detention",
    housing: "open_centre",
    identityMethod: "photo",
    tztcNumber: "must disappear",
    tztcIssuedAt: "2025-01-01",
    tztcExpiresAt: "2026-12-31",
  });
  assert.equal(input.housing, null);
  assert.equal(input.identityMethod, "manual");
  assert.equal(input.tztcNumber, "");
  assert.equal(input.tztcIssuedAt, "");
  assert.equal(input.tztcExpiresAt, "");
  assert.deepEqual(
    validateIntakeR1(input, new Date("2026-08-08T12:00:00Z")).issues,
    [],
  );
});

test("liberty no_tztc is valid with legal names and birth date", () => {
  const input = complete({ identityMethod: "no_tztc" });
  assert.equal(input.tztcNumber, "");
  assert.equal(input.tztcIssuedAt, "");
  assert.equal(input.tztcExpiresAt, "");
  assert.equal(
    validateIntakeR1(input, new Date("2026-08-08T12:00:00Z")).complete,
    true,
  );
});

test("liberty manual and photo require number, issue date, and expiry", () => {
  for (const identityMethod of ["manual", "photo"]) {
    const validation = validateIntakeR1(complete({
      identityMethod,
      tztcNumber: "",
      tztcIssuedAt: "",
      tztcExpiresAt: "",
    }), new Date("2026-08-08T12:00:00Z"));
    assert.deepEqual(
      validation.issues
        .filter((item) => item.field.startsWith("tztc"))
        .map((item) => item.code),
      [
        "REQUIRED_TZTC_NUMBER",
        "REQUIRED_TZTC_ISSUED_AT",
        "REQUIRED_TZTC_EXPIRES_AT",
      ],
    );
  }
});

test("procedure status supports unknown independently of liberty or detention", () => {
  assert.equal(
    parseIntakeR1Input(complete({ returnDecision: "unknown" })).returnDecision,
    "unknown",
  );
  for (const location of ["liberty", "detention"]) {
    for (const protectionAccepted of ["yes", "no", "unknown"]) {
      const input = parseIntakeR1Input(complete({ location, protectionAccepted }));
      assert.equal(input.location, location);
      assert.equal(input.protectionAccepted, protectionAccepted);
      assert.equal(
        validateIntakeR1(input, new Date("2026-08-08T12:00:00Z")).complete,
        true,
        `${location}:${protectionAccepted}`,
      );
    }
  }
});

test("post-submit correction accepts only the two independent axes and a UUID", () => {
  const mutationId = "018f5e70-7b5a-4f24-8b65-2c8ac3564561";
  for (const location of ["liberty", "detention"]) {
    for (const protectionAccepted of ["yes", "no", "unknown"]) {
      assert.deepEqual(parseIntakeR1SituationCorrection({
        action: "correct-situation",
        expectedVersion: 9,
        mutationId,
        location,
        protectionAccepted,
      }), { mutationId, location, protectionAccepted });
    }
  }
  for (const invalid of [
    { mutationId, location: "unknown", protectionAccepted: "yes" },
    { mutationId, location: "liberty", protectionAccepted: "pending" },
    { mutationId: "not-a-uuid", location: "liberty", protectionAccepted: "yes" },
    { mutationId, location: "liberty", protectionAccepted: "yes", givenNames: "Must not change" },
  ]) {
    assert.throws(
      () => parseIntakeR1SituationCorrection(invalid),
      (error) => error.code === "INVALID_INPUT",
    );
  }
});

test("citizenships are unique and mutually exclusive with stateless", () => {
  assert.deepEqual(
    complete({ citizenships: ["af", "PL", "AF"] }).citizenships,
    ["AF", "PL"],
  );
  assert.deepEqual(
    complete({ stateless: true, citizenships: ["AF"] }).citizenships,
    [],
  );
  assert.equal(
    validateIntakeR1(complete({ stateless: true, citizenships: [] })).complete,
    true,
  );
  assert.throws(
    () => parseIntakeR1Input({ ...complete(), citizenships: ["ZZ"] }),
    (error) => error.code === "INVALID_INPUT",
  );
  const maximum = INTAKE_R1_COUNTRY_CODES.slice(0, INTAKE_R1_MAX_CITIZENSHIPS);
  assert.equal(
    parseIntakeR1Input({ ...complete(), citizenships: maximum }).citizenships.length,
    INTAKE_R1_MAX_CITIZENSHIPS,
  );
  assert.throws(
    () => parseIntakeR1Input({
      ...complete(),
      citizenships: INTAKE_R1_COUNTRY_CODES.slice(0, INTAKE_R1_MAX_CITIZENSHIPS + 1),
    }),
    (error) => error.code === "INVALID_INPUT",
  );
});

test("phone is optional, normalized, and otherwise E.164", () => {
  assert.equal(validateIntakeR1(complete({ phone: "" })).complete, true);
  assert.equal(
    complete({ phone: "+48 123-123-123" }).phone,
    "+48123123123",
  );
  assert.equal(
    validateIntakeR1(complete({ phone: "0048123123123" })).issues.at(-1).code,
    "INVALID_PHONE_E164",
  );
  assert.equal(
    validateIntakeR1(complete({ phone: "+48" })).issues.at(-1).code,
    "INVALID_PHONE_E164",
  );
  assert.equal(validateIntakeR1(complete({ phone: "+1234567" })).complete, true);
  assert.equal(validateIntakeR1(complete({ phone: "+123456789012345" })).complete, true);
  assert.equal(
    validateIntakeR1(complete({ phone: "+123456" })).issues.at(-1).code,
    "INVALID_PHONE_E164",
  );
  assert.equal(
    validateIntakeR1(complete({ phone: "+1234567890123456" })).issues.at(-1).code,
    "INVALID_PHONE_E164",
  );
});

test("future birth date and reversed TZTC dates are invalid", () => {
  const validation = validateIntakeR1(complete({
    birthDate: "2030-01-01",
    tztcIssuedAt: "2026-01-02",
    tztcExpiresAt: "2026-01-01",
  }), new Date("2026-08-08T12:00:00Z"));
  assert.ok(validation.issues.some((item) => (
    item.code === "INVALID_BIRTH_DATE"
  )));
  assert.ok(validation.issues.some((item) => (
    item.code === "TZTC_DATE_ORDER"
  )));
});

test("submitted onboarding points the UI to documents only", () => {
  const state = buildIntakeR1State({
    version: 4,
    status: "documents",
    currentStep: "summary",
    input: complete(),
    updatedAt: "2026-08-08 12:00:00",
    submittedAt: "2026-08-08 12:00:00",
    legacyImported: false,
  }, new Date("2026-08-08T12:00:00Z"));
  assert.equal(state.currentStep, "documents");
  assert.equal(state.validation.nextStep, "documents");
  assert.equal(state.status, "documents");
});
