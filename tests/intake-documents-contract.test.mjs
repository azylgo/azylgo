import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { AZYLGO_LOCALE_VALUES } from "../lib/azylgo-locale.ts";
import { intakeDocumentsR1LocaleRegistry } from "../app/content/intake-documents-r1.ts";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

const routePaths = [
  "../app/api/portal/intake/documents/route.ts",
  "../app/api/portal/intake/documents/packages/route.ts",
  "../app/api/portal/intake/documents/uploads/route.ts",
  "../app/api/portal/intake/documents/uploads/[uploadId]/route.ts",
  "../app/api/portal/intake/documents/uploads/[uploadId]/refresh/route.ts",
  "../app/api/portal/intake/documents/uploads/[uploadId]/complete/route.ts",
  "../app/api/portal/intake/documents/uploads/[uploadId]/parts/[partNumber]/route.ts",
  "../app/api/portal/intake/documents/files/[fileId]/route.ts",
  "../app/api/portal/intake/documents/packages/[packageId]/submit/route.ts",
];

async function routes() {
  return (await Promise.all(routePaths.map(read))).join("\n");
}

test("document authority is account-scoped before intake completion, while submission stays gated", async () => {
  const [storage, api] = await Promise.all([
    read("../db/intake-documents.ts"),
    routes(),
  ]);
  assert.match(storage, /assertIntakeWorkspace\(user, preparedAccount\)/);
  assert.match(storage, /submitIntakeDocumentPackage[\s\S]*assertIntakeReady\(user\)/);
  assert.match(storage, /authority\.accountId/);
  assert.match(storage, /authority\.intakeId/);
  assert.doesNotMatch(api, /body\.(?:accountId|intakeId|profileId)/);
  assert.doesNotMatch(api, /profile[_-]?id/i);
  assert.doesNotMatch(storage, /profile[_-]?id/i);
});

test("runtime schema bootstrap is versioned, idempotent, and runs before document access", async () => {
  const [bootstrap, storage] = await Promise.all([
    read("../db/intake-documents-bootstrap.ts"),
    read("../db/intake-documents.ts"),
  ]);
  assert.match(bootstrap, /intake_document_schema_migrations/);
  assert.match(bootstrap, /CREATE TABLE IF NOT EXISTS intake_document_cases/);
  assert.match(bootstrap, /INSERT OR IGNORE INTO intake_document_schema_migrations/);
  assert.match(bootstrap, /activeBootstrap/);
  assert.match(bootstrap, /db\.batch\(statements\)/);
  assert.match(storage, /await ensureIntakeDocumentSchema\(\)/);
});

test("runtime DDL executes from an empty database and enforces submitted immutability", async () => {
  const source = await read("../db/intake-documents-bootstrap.ts");
  const arrayBody = source.match(/const INTAKE_DOCUMENT_SCHEMA = \[([\s\S]*?)\] as const;/)?.[1];
  assert.ok(arrayBody, "schema statement array must be readable");
  const statements = [...arrayBody.matchAll(/`([\s\S]*?)`/g)].map((match) => match[1]);
  assert.ok(statements.length >= 20);

  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec("CREATE TABLE accounts (id TEXT PRIMARY KEY)");
  db.exec("CREATE TABLE intake_r1_drafts (id TEXT PRIMARY KEY)");
  for (const statement of statements) {
    if (statement.includes("VALUES (?)")) db.prepare(statement).run(1);
    else db.exec(statement);
  }
  // Running the bootstrap a second time must remain harmless.
  for (const statement of statements) {
    if (statement.includes("VALUES (?)")) db.prepare(statement).run(1);
    else db.exec(statement);
  }

  db.exec("INSERT INTO accounts(id) VALUES ('account-1')");
  db.exec("INSERT INTO intake_r1_drafts(id) VALUES ('intake-1')");
  db.exec(`INSERT INTO intake_document_cases(id,intake_id,account_id)
    VALUES ('case-1','intake-1','account-1')`);
  db.exec(`INSERT INTO intake_document_packages
    (id,case_id,account_id,version,kind,creation_request_id)
    VALUES ('package-1','case-1','account-1',1,'initial','request-1')`);
  db.exec(`INSERT INTO intake_document_files
    (id,package_id,case_id,account_id,object_key,original_filename,
     declared_content_type,size_bytes,transport,client_upload_id,
     part_size_bytes,part_count,upload_expires_at)
    VALUES ('file-1','package-1','case-1','account-1','opaque-key','scan.pdf',
      'application/pdf',1,'direct_put','upload-1',8388608,1,'2099-01-01')`);
  db.exec("UPDATE intake_document_packages SET status = 'submitted' WHERE id = 'package-1'");
  assert.throws(
    () => db.exec("UPDATE intake_document_packages SET revision = 3 WHERE id = 'package-1'"),
    /submitted package is immutable/,
  );
  assert.throws(
    () => db.exec("UPDATE intake_document_files SET size_bytes = 2 WHERE id = 'file-1'"),
    /submitted package membership is immutable/,
  );
  db.close();
});

test("submitted packages and their membership are immutable", async () => {
  const [bootstrap, storage] = await Promise.all([
    read("../db/intake-documents-bootstrap.ts"),
    read("../db/intake-documents.ts"),
  ]);
  assert.match(bootstrap, /intake_document_submitted_package_update_guard/);
  assert.match(bootstrap, /intake_document_submitted_package_delete_guard/);
  assert.match(bootstrap, /intake_document_submitted_file_insert_guard/);
  assert.match(bootstrap, /intake_document_submitted_file_update_guard/);
  assert.match(bootstrap, /intake_document_submitted_file_delete_guard/);
  assert.match(storage, /status = 'submitted'/);
  assert.match(storage, /latest_submitted_version = MAX/);
});

test("waiting cases can create a supplemental V2+ draft", async () => {
  const [schema, storage] = await Promise.all([
    read("../db/intake-documents-schema.ts"),
    read("../db/intake-documents.ts"),
  ]);
  assert.match(schema, /kind.*initial.*supplemental/s);
  assert.match(storage, /latestSubmittedVersion \+ 1/);
  assert.match(storage, /version === 1 \? "initial" : "supplemental"/);
  assert.match(storage, /SET status = 'waiting'/);
});

test("uploads support fail-closed direct R2 and bounded same-origin proxy modes", async () => {
  const [domain, storage, signer, partRoute, database, stateRoute] = await Promise.all([
    read("../lib/intake-documents.ts"),
    read("../lib/intake-documents-storage.ts"),
    read("../lib/intake-documents-r2.ts"),
    read("../app/api/portal/intake/documents/uploads/[uploadId]/parts/[partNumber]/route.ts"),
    read("../db/intake-documents.ts"),
    read("../app/api/portal/intake/documents/route.ts"),
  ]);
  assert.match(domain, /MAX_BYTES = 128_000_000/);
  assert.match(domain, /SINGLE_PUT_MAX_BYTES = 16 \* 1024 \* 1024/);
  assert.match(domain, /PART_BYTES = 8 \* 1024 \* 1024/);
  assert.match(storage, /presignIntakeDocumentR2Put/);
  assert.match(storage, /createMultipartUpload/);
  assert.match(storage, /authorizationExpiresAt/);
  assert.match(storage, /"if-none-match": "\*"/);
  assert.match(storage, /recoverDirectPutAcknowledgement/);
  assert.match(storage, /recordIntakeDocumentPart\(user, file\.id, 1, etag, file\.sizeBytes\)/);
  assert.doesNotMatch(storage, /new TransformStream|\.uploadPart\(/);
  assert.match(partRoute, /export async function POST/);
  assert.match(partRoute, /export async function PUT/);
  assert.match(partRoute, /request\.body/);
  assert.match(partRoute, /INTAKE_DOCUMENT_PROXY_MAX_BYTES/);
  assert.match(storage, /bucket\.put\(file\.objectKey, input\.body/);
  assert.doesNotMatch(storage, /arrayBuffer\(\)/);
  assert.match(partRoute, /confirmIntakeDocumentDirectPart/);
  assert.match(signer, /X-Amz-Expires/);
  assert.match(signer, /expiresSeconds > 900/);
  assert.match(signer, /INTAKE_R2_S3_ACCESS_KEY_ID/);
  assert.match(signer, /INTAKE_R2_S3_SECRET_ACCESS_KEY/);
  assert.doesNotMatch(signer + storage, /CLOUDFLARE_API_TOKEN/);
  assert.match(database, /intake-r1\/objects\/\$\{crypto\.randomUUID\(\)\.replaceAll/);
  assert.doesNotMatch(database, /objectKey = `[^`]*originalFilename/);
  assert.match(storage, /\.head\(file\.objectKey\)/);
  assert.match(storage, /range: \{ offset: 0, length: 32 \}/);
  assert.match(storage, /customMetadata\?\.upload !== file\.id/);
  assert.match(storage, /object\.size !== file\.sizeBytes/);
  assert.match(storage, /normalizeIntakeDocumentEtag\(object\.etag\)/);
  assert.match(storage, /sniffIntakeDocumentContentType/);
  assert.match(stateRoute, /transport: "direct_r2"/);
  assert.match(stateRoute, /singlePutMaxBytes/);
});
test("mutations require same-origin and verified email and never log PII", async () => {
  const [shared, routesSource, storage] = await Promise.all([
    read("../app/api/portal/intake/documents/_shared.ts"),
    routes(),
    read("../lib/intake-documents-storage.ts"),
  ]);
  assert.match(shared, /origin === new URL\(request\.url\)\.origin/);
  assert.match(shared, /EMAIL_NOT_VERIFIED/);
  assert.match(routesSource, /requireIntakeMutation\(request\)/);
  assert.doesNotMatch(storage, /console\.(?:log|warn|error)/);
  assert.match(shared, /const safeEvent/);
  assert.match(shared, /console\.error\(JSON\.stringify\(\{ event: safeEvent, code: "UNEXPECTED" \}\)\)/);
});

test("every API failure is problem JSON and UI copy is keyed only by code", async () => {
  const [shared, client] = await Promise.all([
    read("../app/api/portal/intake/documents/_shared.ts"),
    read("../lib/intake-documents-client.ts"),
  ]);
  assert.match(shared, /content-type": "application\/problem\+json; charset=utf-8"/);
  assert.match(shared, /type: "about:blank"/);
  assert.match(shared, /code: safeCode/);
  assert.match(shared, /retryable: meta\.retryable/);
  assert.doesNotMatch(shared, /error\.message|message: error/);
  assert.match(client, /status === 413.*FILE_TOO_LARGE/s);
  assert.doesNotMatch(client, /response\.json\(\)/);
});

test("release has immediate upload and submit endpoints but no manual Analyze action", async () => {
  const [api, storage] = await Promise.all([
    routes(),
    read("../lib/intake-documents-storage.ts"),
  ]);
  assert.match(api, /createIntakeDocumentDirectUpload/);
  assert.match(api, /completeIntakeDocumentDirectUpload/);
  assert.match(api, /submitIntakeDocumentPackage/);
  assert.doesNotMatch(api + storage, /analy[sz]e|analizuj|odczytaj dokument/i);
});

test("reservation and package submission are idempotent and CAS-protected", async () => {
  const storage = await read("../db/intake-documents.ts");
  assert.match(storage, /UNIQUE|client_upload_id/);
  assert.match(storage, /INSERT OR IGNORE INTO intake_document_files/);
  assert.match(storage, /creationRequestId === requestId/);
  assert.match(storage, /status = 'draft' AND revision = \?/);
  assert.match(storage, /STALE_STATE/);
});

test("package capacity and 24-hour review state are enforced server-side", async () => {
  const [domain, storage] = await Promise.all([
    read("../lib/intake-documents.ts"),
    read("../db/intake-documents.ts"),
  ]);
  assert.match(domain, /MAX_FILES_PER_PACKAGE = 100/);
  assert.match(domain, /MAX_PACKAGE_BYTES = 2_000_000_000/);
  assert.match(storage, /assertPackageCapacity/);
  assert.match(storage, /reviewDueAt/);
  assert.match(storage, /reviewOverdue/);
});

test("submitted files use delayed withdrawal semantics without identifying the file in audit", async () => {
  const [storage, bootstrap, content] = await Promise.all([
    read("../db/intake-documents.ts"),
    read("../db/intake-documents-bootstrap.ts"),
    read("../app/content/intake-documents-r1.ts"),
  ]);
  assert.match(storage, /file\.packageStatus === "submitted"[\s\S]*"withdrawal_requested"/);
  assert.match(storage, /datetime\('now', '\+16 minutes'\)/);
  assert.match(storage, /"intake\.documents\.withdrawal_requested"/);
  assert.match(storage, /file\.packageStatus === "submitted" \? "" : file\.id/);
  assert.match(storage, /"intake\.documents\.file_deleted"/);
  assert.match(bootstrap, /'withdrawal_requested'/);
  assert.match(bootstrap, /datetime\('now','\+16 minutes'\)/);
  assert.match(content, /submittedWithdrawalLabels/);
  assert.equal(intakeDocumentsR1LocaleRegistry.en.withdraw, "This file was sent by mistake");
  for (const locale of AZYLGO_LOCALE_VALUES) {
    const messages = intakeDocumentsR1LocaleRegistry[locale];
    assert.ok(messages.withdraw.trim(), locale);
    assert.equal(messages.withdrawing, messages.withdraw + "...", locale);
  }
});

test("documents client enforces package limits and exposes waiting withdrawals", async () => {
  const [ui, content] = await Promise.all([
    read("../app/konto/IntakeDocumentsR1.tsx"),
    read("../app/content/intake-documents-r1.ts"),
  ]);
  assert.match(ui, /DEFAULT_MAX_PACKAGE_FILES = 100/);
  assert.match(ui, /DEFAULT_MAX_PACKAGE_BYTES = 2_000_000_000/);
  assert.match(ui, /getResponseHeader\("etag"\)/);
  assert.match(ui, /withCredentials = sameOriginProxy/);
  assert.match(ui, /window\.location\.origin/);
  assert.match(ui, /\(\?:\\\.eu\)\?\\\.r2\\\.cloudflarestorage\\\.com/);
  assert.match(ui, /PART_CONCURRENCY = 3/);
  assert.match(ui, /item.reviewOverdue/);
  assert.match(ui, /removeServerFile\(file\.id, true\)/);
  assert.match(content, /PACKAGE_FILE_LIMIT/);
  assert.match(content, /PACKAGE_SIZE_LIMIT/);
  assert.doesNotMatch(ui, /Analyze|Analizuj|odczytaj dokument/i);
});
