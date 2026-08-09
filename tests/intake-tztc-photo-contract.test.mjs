import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import ts from "typescript";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("TZTC capture DDL is additive, idempotent, bounded, and retention-addressable", async () => {
  const bootstrap = await read("../db/intake-tztc-photo-bootstrap.ts");
  const body = bootstrap.match(/const INTAKE_TZTC_PHOTO_SCHEMA = \[([\s\S]*?)\] as const;/)?.[1];
  assert.ok(body);
  const tick = String.fromCharCode(96);
  const statements = [
    ...[...body.matchAll(new RegExp(tick + "([\\s\\S]*?)" + tick, "g"))].map((match) => match[1]),
    ...[...body.matchAll(/"(CREATE INDEX[^"]+)"/g)].map((match) => match[1]),
  ];
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec("CREATE TABLE accounts (id TEXT PRIMARY KEY)");
  db.exec("CREATE TABLE intake_r1_drafts (id TEXT PRIMARY KEY, account_id TEXT NOT NULL)");
  for (let pass = 0; pass < 2; pass += 1) {
    for (const statement of statements) db.exec(statement);
  }
  db.exec("INSERT INTO accounts(id) VALUES ('account-1')");
  db.exec("INSERT INTO intake_r1_drafts(id,account_id) VALUES ('draft-1','account-1')");
  const insert = "INSERT INTO intake_tztc_captures "
    + "(id,account_id,draft_id,declared_content_type,declared_size_bytes,object_key,"
    + "upload_nonce,owner_binding,client_request_id,last_mutation_id,"
    + "authorization_expires_at,reservation_expires_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)";
  db.prepare(insert).run(
    "capture-1", "account-1", "draft-1", "image/jpeg", 1024, "opaque/object-1",
    "nonce-1", "0".repeat(64), "request-1", "request-1",
    "2026-08-09T12:15:00.000Z", "2026-08-09T12:16:00.000Z",
  );
  assert.throws(
    () => db.exec("UPDATE intake_tztc_captures SET r2_upload_id = 'multipart' WHERE id = 'capture-1'"),
    /CHECK/,
  );
  const columns = db.prepare("PRAGMA table_info(intake_tztc_captures)").all().map((row) => row.name);
  for (const required of ["account_id", "object_key", "r2_upload_id", "purge_status", "purge_due_at"]) {
    assert.ok(columns.includes(required), required);
  }
  db.close();
});

test("the Worker authorizes metadata only and R2 receives the image at one exact configured endpoint", async () => {
  const [route, storage, signer, component] = await Promise.all([
    read("../app/api/portal/intake/tztc-photo/route.ts"),
    read("../lib/intake-tztc-photo-storage.ts"),
    read("../lib/intake-documents-r2.ts"),
    read("../app/konto/TztcPhotoCapture.tsx"),
  ]);
  assert.doesNotMatch(route, /formData\(|arrayBuffer\(|request\.blob\(/);
  assert.doesNotMatch(storage, /filename|original_filename/i);
  assert.match(signer, /jurisdiction === "eu" \? "\.eu" : ""/);
  assert.match(storage, /"if-none-match": "\*"/);
  assert.match(storage, /"x-amz-meta-capture"/);
  assert.match(storage, /"x-amz-meta-owner-binding"/);
  assert.match(storage, /"x-amz-meta-upload-nonce"/);
  assert.match(component, /\(\?:\\\.eu\)\?\\\.r2\\\.cloudflarestorage\\\.com\$/);
  assert.match(component, /credentials: "omit"/);
  assert.match(component, /referrerPolicy: "no-referrer"/);
  assert.match(component, /body: file/);
  assert.match(component, /capture="environment"/);
});

test("completion verifies HEAD, metadata, range magic, then creates the exact trusted source", async () => {
  const storage = await read("../lib/intake-tztc-photo-storage.ts");
  const head = storage.indexOf("bucket.head(row.object_key)");
  const metadata = storage.indexOf("object.customMetadata?.ownerBinding");
  const range = storage.indexOf("range: { offset: 0, length: 32 }");
  const magic = storage.indexOf("verifyIntakeTztcPhotoMagic", range);
  const reconcile = storage.indexOf("reconcileIntakeProcessingSource(");
  assert.ok(head >= 0 && metadata > head && range > metadata && magic > range && reconcile > magic);
  assert.match(storage, /sourceKind: "TZTC_CAPTURE"/);
  assert.match(storage, /sourceRefId: row\.id/);
  assert.match(storage, /fileId: null/);
  assert.match(storage, /caseId: null/);
  assert.match(storage, /accountId: row\.account_id/);
  assert.match(storage, /objectKey: row\.object_key/);
  assert.match(storage, /contentType: row\.verified_content_type/);
  assert.match(storage, /sizeBytes: Number\(row\.declared_size_bytes\)/);
});

test("owner reads expose suggestions only after the shared high-confidence gate", async () => {
  const [storage, processing] = await Promise.all([
    read("../lib/intake-tztc-photo-storage.ts"),
    read("../db/intake-processing.ts"),
  ]);
  assert.match(storage, /readOwnedIntakeProcessingPageCandidates\(user, "TZTC_CAPTURE", row\.id\)/);
  assert.match(processing, /JOIN accounts a ON a\.id = j\.account_id/);
  assert.match(processing, /a\.auth_user_id = \? AND a\.email = \? COLLATE NOCASE/);
  assert.match(processing, /job\.status === "AUTO_COMPLETE" && job\.failureCode === "NONE"/);
  assert.match(processing, /confidenceBps >= INTAKE_PROCESSING_LOW_CONFIDENCE_BPS/);
  assert.match(storage, /emptyIntakeTztcFieldCandidates/);
  assert.doesNotMatch(storage, /verifiedFact|legalConclusion|decisionOutcome/);
});

test("confirm saves all edited fields by CAS before exact-version capture confirmation", async () => {
  const component = await read("../app/konto/TztcPhotoCapture.tsx");
  const confirm = component.slice(component.indexOf("async function confirmFields"));
  const allValues = confirm.indexOf("fields[field].trim()");
  const allChecks = confirm.indexOf("reviewed.has(field)");
  const canonicalSave = confirm.indexOf("input: { ...state.input, ...fields }");
  const returnedState = confirm.indexOf("const saved = await json(response)");
  const confirmRequest = confirm.indexOf('action: "confirm"');
  const returnedVersion = confirm.indexOf("expectedIntakeVersion: saved.version");
  assert.ok(allValues >= 0 && allChecks > allValues);
  assert.ok(canonicalSave > allChecks && returnedState > canonicalSave);
  assert.ok(confirmRequest > returnedState && returnedVersion > confirmRequest);
  assert.match(component, /reviewedFields: INTAKE_TZTC_LEGAL_FIELDS/);
  assert.match(component, /await cancelCurrent\(\)[\s\S]*identityMethod/);
  assert.match(component, /identityMethod === "no_tztc"[\s\S]*tztcNumber: ""/);
});

test("problem responses, purge ordering, and private reconcile expose no identifiers", async () => {
  const [route, storage, worker, domain] = await Promise.all([
    read("../app/api/portal/intake/tztc-photo/route.ts"),
    read("../lib/intake-tztc-photo-storage.ts"),
    read("../worker/intake-processing-service.ts"),
    read("../lib/intake-tztc-photo.ts"),
  ]);
  assert.match(route, /application\/problem\+json/);
  assert.match(route, /sameOrigin\(request\)/);
  assert.doesNotMatch(route, /title: code/);
  assert.match(domain, /Math\.max\(expiresAt, now\.getTime\(\)\)/);
  const reconciler = storage.slice(storage.indexOf("export async function reconcileDueTztcCapturePurges"));
  const cancel = reconciler.indexOf("cancelProcessing");
  const abort = reconciler.indexOf("resumeMultipartUpload");
  const objectDelete = reconciler.indexOf("bucket.delete");
  const rowDelete = reconciler.indexOf("DELETE FROM intake_tztc_captures");
  assert.ok(cancel >= 0 && abort > cancel && objectDelete > abort && rowDelete > objectDelete);
  assert.match(reconciler, /status IN \('RESERVED','FAILED'\)/);
  assert.match(worker, /reconcileDueTztcCapturePurges/);
  assert.match(worker, /tztcCapturePurged: tztcCapturePurge\.purged/);
  assert.match(worker, /tztcCapturePurgeFailed: tztcCapturePurge\.failed/);
  assert.doesNotMatch(worker, /captureId:|objectKey:/);
});

test("standalone component and domain remain syntactically valid TypeScript", async () => {
  for (const path of [
    "../app/konto/TztcPhotoCapture.tsx",
    "../lib/intake-tztc-photo.ts",
    "../lib/intake-tztc-photo-storage.ts",
  ]) {
    const source = await read(path);
    const result = ts.transpileModule(source, {
      fileName: path,
      reportDiagnostics: true,
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.ESNext,
        jsx: ts.JsxEmit.ReactJSX,
        verbatimModuleSyntax: true,
      },
    });
    const errors = (result.diagnostics ?? []).filter((item) => item.category === ts.DiagnosticCategory.Error);
    assert.deepEqual(errors, [], path);
  }
});

test("working documentation preserves the narrow V2 boundary", async () => {
  const docs = await read("../docs/working-intake-tztc-photo-r1.md");
  assert.match(docs, /LIBERTY/);
  assert.match(docs, /DETENTION.*denied/is);
  assert.match(docs, /does not include.*admin|admin.*not included/is);
  assert.match(docs, /human review/i);
});
