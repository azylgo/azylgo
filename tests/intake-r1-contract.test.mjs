import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("Intake R1 exposes stable UI types and one GET PUT POST endpoint", async () => {
  const [domain, route] = await Promise.all([
    read("../lib/intake-r1.ts"),
    read("../app/api/portal/intake/route.ts"),
  ]);
  assert.match(domain, /export type IntakeR1State/);
  assert.match(domain, /export type IntakeR1Input/);
  assert.match(domain, /export type IntakeR1Step/);
  assert.match(route, /export async function GET/);
  assert.match(route, /export async function PUT/);
  assert.match(route, /export async function POST/);
  assert.match(route, /payload\.action === "summary"/);
  assert.match(route, /payload\.action === "submit"/);
  assert.match(route, /payload\.action === "correct-situation"/);
});

test("route and storage reject unverified accounts and guests", async () => {
  const [storage, route] = await Promise.all([
    read("../db/intake-r1.ts"),
    read("../app/api/portal/intake/route.ts"),
  ]);
  assert.match(route, /!user\.emailVerified/);
  assert.match(route, /EMAIL_NOT_VERIFIED/);
  assert.match(storage, /!user\.emailVerified/);
  assert.match(storage, /!lookup\.account \|\| !isIntakeR1SelfAccount\(lookup\.account\)/);
  assert.doesNotMatch(route, /guest/i);
  assert.doesNotMatch(storage, /guest/i);
});

test("Intake R1 errors use bounded allowlisted problem details without PII", async () => {
  const route = await read("../app/api/portal/intake/route.ts");
  assert.match(route, /application\/problem\+json/);
  assert.match(route, /type: "about:blank"/);
  assert.match(route, /code: safeCode/);
  assert.match(route, /retryable: meta\.retryable/);
  assert.doesNotMatch(route, /error\.message|String\(error\)/);
  const safeState = route.match(/function safeProblemState[\s\S]*?\r?\n}\r?\n\r?\nfunction errorResponse/)?.[0] ?? "";
  assert.ok(safeState);
  assert.doesNotMatch(safeState, /input|summary|givenNames|familyName|phone|tztc/i);
});

test("D1 bootstrap is additive, versioned, and idempotent", async () => {
  const [schema, storage] = await Promise.all([
    read("../db/intake-r1-schema.ts"),
    read("../db/intake-r1.ts"),
  ]);
  assert.match(schema, /intake_r1_drafts/);
  assert.match(schema, /intake_r1_citizenships/);
  assert.match(schema, /intake_r1_revisions/);
  assert.match(storage, /intake_r1_schema_migrations/);
  assert.match(storage, /CREATE TABLE IF NOT EXISTS intake_r1_drafts/);
  assert.match(storage, /INSERT OR IGNORE INTO intake_r1_schema_migrations/);
  assert.match(storage, /last_mutation_id/);
  assert.match(storage, /db\.batch/);
  assert.match(schema, /procedureStatus} IN \('yes','no','unknown'\)/);
  assert.match(schema, /procedureStatusVersion: integer\("procedure_status_version"\)/);
  assert.match(schema, /procedureStatusVersion} >= 1/);
  assert.match(storage, /INTAKE_R1_RUNTIME_SCHEMA_VERSION = 4/);
  assert.match(storage, /version: 3,[\s\S]*ADD COLUMN procedure_status/);
  assert.match(storage, /version: 4,[\s\S]*ADD COLUMN procedure_status_version/);
  assert.match(storage, /resolveVersionedProcedureStatus\(\{/);
  assert.match(storage, /procedureStatusVersion: row\.procedure_status_version/);
  assert.match(storage, /legacyProtectionStorage/);
  assert.match(storage, /value === "unknown" \? null : value/);
  assert.match(storage, /protection_accepted = \?, procedure_status = \?/);
  assert.doesNotMatch(storage, /PRAGMA foreign_keys = OFF|DROP TABLE intake_r1_drafts/);
});

test("draft writes use optimistic CAS and append a revision", async () => {
  const storage = await read("../db/intake-r1.ts");
  assert.match(
    storage,
    /WHERE account_id = \? AND version = \? AND status = 'draft'/,
  );
  assert.match(storage, /VERSION_CONFLICT/);
  assert.match(storage, /INSERT OR IGNORE INTO intake_r1_revisions/);
  assert.match(storage, /'save'/);
  assert.match(storage, /'submit'/);
});

test("legacy v118 compatibility is read-only", async () => {
  const storage = await read("../db/intake-r1.ts");
  assert.match(storage, /SELECT payload_json FROM v118_onboarding_drafts/);
  assert.doesNotMatch(storage, /INSERT\s+(?:OR\s+\w+\s+)?INTO\s+v118_/i);
  assert.doesNotMatch(storage, /UPDATE\s+v118_/i);
  assert.doesNotMatch(storage, /DELETE\s+FROM\s+v118_/i);
});

test("onboarding submit advances only to documents", async () => {
  const [storage, route] = await Promise.all([
    read("../db/intake-r1.ts"),
    read("../app/api/portal/intake/route.ts"),
  ]);
  assert.match(
    storage,
    /status = 'documents', current_step = 'documents'/,
  );
  assert.match(
    storage,
    /if \(current\.status === "documents"\) return current/,
  );
  assert.doesNotMatch(
    storage,
    /submitDocument|documentPackage|uploadPackage/i,
  );
  assert.doesNotMatch(
    route,
    /submitDocument|documentPackage|uploadPackage/i,
  );
});

test("working documentation records the isolated boundary", async () => {
  const docs = await read("../docs/working-intake-r1-backend.md");
  assert.match(docs, /\/api\/portal\/intake/);
  assert.match(docs, /does not submit a document package/i);
  assert.match(docs, /v118/i);
});

test("location choice is persisted before the detention guard mounts", async () => {
  const ui = await read("../app/konto/IntakeR1.tsx");
  assert.match(ui, /async function updateLocation/);
  assert.match(ui, /const nextStep: IntakeR1Step = "protection"/);
  assert.match(ui, /currentStep: nextStep/);
  assert.match(ui, /expectedVersion: previousState.version/);
  assert.match(ui, /remoteState\?\.input\.location === "detention"/);
  assert.match(ui, /detentionGuardActive[\s\S]*input\.location === "detention"/);
  assert.doesNotMatch(ui, /{input.location === "detention" && <DetentionSessionGuard/);
});

test("TZTC photo capture mounts only for liberty photo identity", async () => {
  const ui = await read("../app/konto/IntakeR1.tsx");
  assert.match(ui, /import TztcPhotoCapture from "\.\/TztcPhotoCapture"/);
  assert.doesNotMatch(ui, /value: "photo"[\s\S]{0,240}disabled: true/);
  assert.match(
    ui,
    /input\.location === "liberty" && input\.identityMethod === "photo" \? \([\s\S]{0,320}<TztcPhotoCapture/,
  );
  assert.match(ui, /state=\{remoteState\}/);
  assert.match(ui, /onState=\{\(next\) => applyRemoteState\(next, false\)\}/);
  assert.equal(ui.match(/<TztcPhotoCapture/g)?.length, 1);
});

test("problem client prefers top-level codes and recovers safe conflict projections", async () => {
  const ui = await read("../app/konto/IntakeR1.tsx");
  const parser = ui.match(/function errorCode[\s\S]*?\r?\n}\r?\n\r?\nfunction localizedApiError/)?.[0] ?? "";
  assert.ok(parser);
  assert.ok(parser.indexOf("payload.code") < parser.indexOf("payload.error?.code"));
  assert.match(ui, /async function showRequestError/);
  assert.match(
    ui,
    /if \(!newest && recoverable\)[\s\S]{0,260}fetch\(INTAKE_ENDPOINT,[\s\S]{0,180}credentials: "same-origin"/,
  );
  assert.equal(ui.match(/await showRequestError\(/g)?.length, 3);
  assert.match(
    ui,
    /const recovered = await showRequestError\(payload\);\s*if \(!recovered\) restoreLocationAfterFailedSave\(previousState\)/,
  );
});

test("phone choice is inferred only after completion and Polish prefix is one-shot", async () => {
  const ui = await read("../app/konto/IntakeR1.tsx");
  const inference = ui.match(/function inferNoPhone[\s\S]*?\r?\n}/)?.[0] ?? "";
  assert.match(inference, /state\.status === "documents"/);
  assert.match(inference, /state\.currentStep === "summary"/);
  assert.match(inference, /state\.currentStep === "documents"/);
  assert.doesNotMatch(inference, /currentStep !== "phone"/);
  assert.match(ui, /phonePrefilledRef\.current = true;[\s\S]{0,180}phone: "\+48"/);
  assert.match(ui, /else \{\s*phonePrefilledRef\.current = true;\s*updateInput\(\{ phone: "\+48" \}\);/);
});

test("self account keeps the Life to Law capability and enforces onboarding first", async () => {
  const page = await read("../app/konto/page.tsx");
  assert.match(page, /accountContext\.account\.roles\.length === 0\) redirect\("\/onboarding"\)/);
  assert.match(page, /isIntakeR1SelfAccount\(accountContext\.account\)/);
  assert.match(page, /!isLifeToLawEnabled\(\)/);
  assert.match(page, /const intakeEnabled = isIntakeR1Enabled\(\)/);
  assert.match(page, /if \(intake\.status !== "documents"\) redirect\("\/onboarding"\)/);
  assert.doesNotMatch(page, /isReviewUiEnabled|canOpenV118Review|\/konto\/review/);
  assert.match(
    page,
    /if \(!isLifeToLawEnabled\(\)\) return <AccountUnavailable locale=\{locale\} \/>/,
  );
});

test("submitted situation correction is narrowly scoped, CAS-safe, and audited", async () => {
  const [domain, storage, route, ui, page] = await Promise.all([
    read("../lib/intake-r1.ts"),
    read("../db/intake-r1.ts"),
    read("../app/api/portal/intake/route.ts"),
    read("../app/konto/sytuacja/IntakeR1SituationCorrection.tsx"),
    read("../app/konto/sytuacja/page.tsx"),
  ]);
  assert.match(domain, /parseIntakeR1SituationCorrection/);
  assert.match(domain, /Only the current location and protection procedure may be corrected here/);
  assert.match(storage, /correctIntakeR1Situation/);
  assert.match(storage, /status !== "documents"/);
  assert.match(storage, /location = \?, protection_accepted = \?, procedure_status = \?/);
  assert.doesNotMatch(
    storage.slice(storage.indexOf("export async function correctIntakeR1Situation")),
    /housing = \?|given_names = \?|family_name = \?|DELETE FROM intake_r1_citizenships/,
  );
  assert.match(storage, /kind: "situation_correction"/);
  assert.match(storage, /FROM intake_r1_revisions WHERE mutation_id = \?/);
  assert.match(storage, /decryptIntakePiiJson/);
  assert.match(storage, /WHERE account_id = \? AND version = \? AND status = 'documents'/);
  assert.match(route, /sameOrigin\(request\)/);
  assert.match(route, /verifiedUser\(\)/);
  assert.match(route, /boundedJson\(request\)/);
  assert.match(ui, /action: "correct-situation"/);
  assert.match(ui, /crypto\.randomUUID\(\)/);
  assert.match(ui, /const \[baseline, setBaseline\]/);
  assert.match(ui, /setBaseline\(\{/);
  assert.doesNotMatch(ui, /setLocation\(payload\.input\.location\)/);
  assert.match(ui, /router\.replace\("\/konto"\)/);
  assert.match(page, /initialState\.status !== "documents"/);
  assert.match(page, /hasUnverifiedSession/);
  assert.match(page, /potwierdz-email\?returnTo=%2Fkonto%2Fsytuacja/);
});
