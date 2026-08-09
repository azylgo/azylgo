import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import ts from "typescript";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("processing DDL bootstraps twice and enforces one source, one object, and failure allowlists", async () => {
  const source = await read("../db/intake-processing-bootstrap.ts");
  const arrayBody = source.match(/const INTAKE_PROCESSING_SCHEMA = \[([\s\S]*?)\] as const;/)?.[1];
  assert.ok(arrayBody);
  const statements = [...arrayBody.matchAll(/`([\s\S]*?)`/g)].map((match) => match[1]);
  assert.ok(statements.length >= 10);

  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec("CREATE TABLE accounts (id TEXT PRIMARY KEY)");
  db.exec("CREATE TABLE intake_document_files (id TEXT PRIMARY KEY)");
  for (let pass = 0; pass < 2; pass += 1) {
    for (const statement of statements) {
      if (statement.includes("VALUES (?)")) db.prepare(statement).run(1);
      else db.exec(statement);
    }
  }

  db.exec("INSERT INTO accounts(id) VALUES ('account-1')");
  db.exec(`INSERT INTO processing_jobs
    (id,source_kind,source_ref_id,file_id,case_id,account_id,source_object_key,
     source_content_type,source_size_bytes,preferred_locale)
    VALUES ('job-1','TZTC_CAPTURE','capture-1',NULL,NULL,'account-1','opaque-1',
      'image/jpeg',100,'pl')`);
  assert.throws(() => db.exec(`INSERT INTO processing_jobs
    (id,source_kind,source_ref_id,file_id,case_id,account_id,source_object_key,
     source_content_type,source_size_bytes,preferred_locale)
    VALUES ('job-2','TZTC_CAPTURE','capture-1',NULL,NULL,'account-1','opaque-2',
      'image/jpeg',100,'pl')`), /UNIQUE/);
  assert.throws(() => db.exec(`INSERT INTO processing_jobs
    (id,source_kind,source_ref_id,file_id,case_id,account_id,source_object_key,
     source_content_type,source_size_bytes,preferred_locale)
    VALUES ('job-3','TZTC_CAPTURE','capture-3',NULL,NULL,'account-1','opaque-1',
      'image/jpeg',100,'pl')`), /UNIQUE/);
  assert.throws(() => db.exec(`INSERT INTO processing_runs
    (id,job_id,attempt_number,status,failure_code,processor_version,callback_token_hash)
    VALUES ('run-1','job-1',1,'MANUAL_REQUIRED','LEGAL_DECISION','r1',
      '0000000000000000000000000000000000000000000000000000000000000000')`), /CHECK/);

  const columns = db.prepare("PRAGMA table_info(machine_extractions)").all().map((row) => row.name);
  assert.deepEqual(columns, [
    "id", "job_id", "run_id", "page_id", "candidate_kind",
    "encrypted_candidate", "crypto_context", "created_at",
  ]);
  db.close();
});

test("the direct-R2 complete route reconciles only after authoritative storage completion", async () => {
  const route = await read("../app/api/portal/intake/documents/uploads/[uploadId]/complete/route.ts");
  const complete = route.indexOf("completeIntakeDocumentDirectUpload(user, uploadId)");
  const reconcile = route.indexOf("reconcileStoredIntakeDocumentProcessing(user, file.id, request)");
  assert.ok(complete >= 0 && reconcile > complete);
  assert.match(route, /const file = await completeIntakeDocumentDirectUpload/);
  assert.match(route, /await reconcileStoredIntakeDocumentProcessing/);
});

test("trusted source jobs are idempotent and TZTC uses fixed pol+eng plus owner-only read/purge", async () => {
  const storage = await read("../db/intake-processing.ts");
  assert.match(storage, /UNIQUE|INSERT OR IGNORE INTO processing_jobs/);
  assert.match(storage, /readJobBySource\(source\.sourceKind, source\.sourceRefId\)/);
  assert.match(storage, /source\.sourceKind === "TZTC_CAPTURE" \? "pl"/);
  assert.match(storage, /intakeProcessingOcrPlan\(source\.sourceKind === "TZTC_CAPTURE" \? "pl"/);
  assert.match(storage, /export async function readOwnedIntakeProcessingPageCandidates/);
  assert.match(storage, /JOIN accounts a ON a\.id = j\.account_id/);
  assert.match(storage, /a\.auth_user_id = \? AND a\.email = \? COLLATE NOCASE/);
  assert.match(storage, /job\.status === "AUTO_COMPLETE" && job\.failureCode === "NONE"/);
  assert.match(storage, /confidenceBps >= INTAKE_PROCESSING_LOW_CONFIDENCE_BPS/);
  assert.match(storage, /export async function purgeIntakeProcessingSource\(\s*sourceKind: "TZTC_CAPTURE"/s);
  assert.match(storage, /DELETE FROM machine_extractions WHERE job_id = \?/);
  assert.match(storage, /DELETE FROM processing_jobs WHERE id = \? AND source_kind = 'TZTC_CAPTURE'/);
  assert.doesNotMatch(storage, /UPDATE intake_r1_drafts SET.*machine/s);
});

test("server-side finish and retry defenses force human fallback", async () => {
  const storage = await read("../db/intake-processing.ts");
  assert.match(storage, /low_confidence_count/);
  assert.match(storage, /outcome = "MANUAL_REQUIRED";\s*failureCode = "LOW_CONFIDENCE"/);
  assert.match(storage, /outcome === "AUTO_PARTIAL".*incomplete_count/s);
  assert.match(storage, /failureCode = "EMPTY_EXTRACTION"/);
  assert.match(storage, /INTAKE_PROCESSING_MAX_RUNS = 3|INTAKE_PROCESSING_MAX_RUNS/);
  assert.match(storage, /run_count >= \$\{INTAKE_PROCESSING_MAX_RUNS\} THEN 'MANUAL_REQUIRED'/);
  assert.match(storage, /'PROCESSOR_UNAVAILABLE'/);
});

test("wake, durable reconcile, and retention remain private, exact, constant-only EU contracts", async () => {
  const [client, service, scheduler, processorConfig, schedulerConfig] = await Promise.all([
    read("../lib/intake-processing-service.ts"),
    read("../worker/intake-processing-service.ts"),
    read("../worker/intake-processing-reconcile-scheduler.ts"),
    read("../containers/intake-processing/wrangler.fragment.jsonc"),
    read("../containers/intake-processing/reconcile-scheduler.wrangler.fragment.jsonc"),
  ]);
  assert.match(client, /INTAKE_PROCESSING_SCHEDULER/);
  assert.match(client, /ARM_RECONCILE_SCHEDULER/);
  assert.match(client, /isExactIntakeProcessingSchedulerArmPayload/);
  assert.match(client, /INTAKE_PROCESSING_SERVICE/);
  assert.match(service, /Object\.keys\(input\)\.length !== 2/);
  assert.match(service, /reconcileIntakeRetention/);
  assert.match(service, /retentionOrphanedAccountDeletions/);
  assert.match(scheduler, /\.jurisdiction\("eu"\)\s*\.getByName\(SCHEDULER_NAME\)/);
  assert.match(scheduler, /ctx\.id\.jurisdiction !== "eu"/);
  assert.match(scheduler, /storage\.put\("schedule_version"/);
  assert.match(scheduler, /command: "RECONCILE"/);
  assert.doesNotMatch(processorConfig + schedulerConfig, /"crons"|"queues"|routes|route/);
  assert.match(processorConfig, /"workers_dev": false/);
  assert.match(schedulerConfig, /"workers_dev": false/);
});

test("active container entry and root lock are reproducible rather than template-only", async () => {
  const [manifest, lock, klass, entry, readme] = await Promise.all([
    read("../package.json"),
    read("../package-lock.json"),
    read("../containers/intake-processing/container-class.ts"),
    read("../worker/intake-processing-entry.ts"),
    read("../containers/intake-processing/README.md"),
  ]);
  assert.equal(JSON.parse(manifest).dependencies["@cloudflare/containers"], "0.3.7");
  assert.equal(JSON.parse(lock).packages["node_modules/@cloudflare/containers"].version, "0.3.7");
  assert.match(klass, /class IntakeProcessorContainer extends Container/);
  assert.match(klass, /enableInternet = false/);
  assert.match(klass, /allowedHosts = \["intake-source\.internal", "intake-results\.internal"\]/);
  assert.match(entry, /export \{ ContainerProxy, IntakeProcessorContainer \}/);
  assert.doesNotMatch(readme, /Activation requires a small/);

  for (const [name, source] of [["container-class.ts", klass], ["intake-processing-entry.ts", entry]]) {
    const result = ts.transpileModule(source, {
      fileName: name,
      reportDiagnostics: true,
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.ESNext,
        verbatimModuleSyntax: true,
      },
    });
    const errors = (result.diagnostics ?? []).filter((diagnostic) => (
      diagnostic.category === ts.DiagnosticCategory.Error
    ));
    assert.deepEqual(errors, [], `${name} must be syntactically valid TypeScript`);
  }
});

test("container baseline is bounded, non-root, read-only intent, offline, and stores no R2 derivatives", async () => {
  const [dockerfile, pipeline, server, service, klass] = await Promise.all([
    read("../containers/intake-processing/Dockerfile"),
    read("../containers/intake-processing/pipeline.py"),
    read("../containers/intake-processing/server.py"),
    read("../worker/intake-processing-service.ts"),
    read("../containers/intake-processing/container-class.ts"),
  ]);
  for (const binary of [
    "clamav", "libheif-examples", "libimage-exiftool-perl", "ocrmypdf",
    "poppler-utils", "qpdf", "tesseract-ocr-pol", "tesseract-ocr-amh",
  ]) assert.match(dockerfile, new RegExp(binary));
  assert.match(dockerfile, /USER 10001:10001/);
  assert.match(dockerfile, /chmod=0444 pipeline\.py/);
  assert.match(pipeline, /MAX_SOURCE_BYTES = 128_000_000/);
  assert.match(pipeline, /_pdf_page_sizes\(text, pages\)/);
  assert.match(pipeline, /if len\(matches\) != pages/);
  assert.match(pipeline, /_utf16_units/);
  assert.match(pipeline, /LOW_CONFIDENCE_BPS = 7_000/);
  assert.match(pipeline, /return "MANUAL_REQUIRED", "LOW_CONFIDENCE"/);
  assert.match(pipeline, /shutil\.rmtree\(work, ignore_errors=True\)/);
  assert.match(server, /"sourceSizeBytes"/);
  assert.match(service, /sourceSizeBytes: claim\.job\.sizeBytes/);
  assert.match(klass, /enableInternet = false/);
  assert.doesNotMatch(service + klass, /bucket\(\)\.put|portalBucket\(\)\.put/);
  assert.doesNotMatch(service + klass, /console\.(?:log|info|warn|error)/);
});
