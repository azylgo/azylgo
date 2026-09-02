import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";

const MIGRATION_NAME = "0020_intake_r1_v2.sql";
const PROCEDURE_MIGRATION_NAME = "0023_intake_r1_procedure_unknown.sql";
const LIFE_TO_LAW_IDEMPOTENCY_MIGRATION_NAME = "0024_life_to_law_idempotency.sql";
const ROLLBACK_BRIDGE_MIGRATION_NAME = "0025_intake_procedure_rollback_bridge.sql";
const PRIVATE_AI_RECEIPT_MIGRATION_NAME = "0026_private_ai_analysis_receipts.sql";
const LATEST_MIGRATION_NAME = PRIVATE_AI_RECEIPT_MIGRATION_NAME;
const drizzleDirectory = new URL("../drizzle/", import.meta.url);
const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

async function applyMigration(db, filename) {
  const source = await read(`../drizzle/${filename}`);
  const statements = source
    .split(/--> statement-breakpoint\s*/)
    .map((statement) => statement.trim())
    .filter(Boolean);
  for (const statement of statements) db.exec(statement);
}

async function migratedDatabase() {
  const names = (await readdir(drizzleDirectory))
    .filter((name) => /^\d{4}_.+\.sql$/.test(name))
    .sort();
  assert.equal(names.at(-1), LATEST_MIGRATION_NAME);
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  for (const name of names) await applyMigration(db, name);
  await applyMigration(db, MIGRATION_NAME);
  return db;
}

async function databaseBeforeProcedureMigration() {
  const names = (await readdir(drizzleDirectory))
    .filter((name) => /^\d{4}_.+\.sql$/.test(name) && name < PROCEDURE_MIGRATION_NAME)
    .sort();
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  for (const name of names) await applyMigration(db, name);
  return db;
}

function sqliteNames(db, type) {
  return new Set(
    db.prepare("SELECT name FROM sqlite_master WHERE type = ?")
      .all(type)
      .map((row) => row.name),
  );
}

test("0020 applies after the complete v1.27 chain and is idempotent", async (t) => {
  const db = await migratedDatabase();
  t.after(() => db.close());

  const tables = sqliteNames(db, "table");
  for (const name of [
    "intake_r1_schema_migrations",
    "intake_r1_drafts",
    "intake_r1_citizenships",
    "intake_r1_revisions",
    "intake_r1_pii_migrations",
    "detention_session_leases",
    "intake_document_schema_migrations",
    "intake_document_cases",
    "intake_document_packages",
    "intake_document_files",
    "intake_document_upload_parts",
    "intake_document_tombstones",
    "intake_document_deletion_queue",
    "intake_processing_schema_migrations",
    "processing_jobs",
    "processing_runs",
    "document_pages",
    "machine_extractions",
    "user_preferences_schema_migrations",
    "user_preferences",
    "intake_account_deletion_locks",
    "intake_retention_events",
    "intake_tztc_photo_schema_migrations",
    "intake_tztc_captures",
    "life_to_law_sessions",
    "life_to_law_revisions",
  ]) {
    assert.ok(tables.has(name), name);
  }

  const indexes = sqliteNames(db, "index");
  for (const name of [
    "intake_r1_draft_status_idx",
    "intake_r1_pii_migration_key_idx",
    "detention_session_user_idx",
    "detention_session_expiry_idx",
    "intake_document_case_status_idx",
    "intake_document_package_one_draft_unique",
    "intake_document_file_package_idx",
    "intake_document_deletion_retry_idx",
    "processing_job_file_unique",
    "processing_job_claim_idx",
    "processing_job_quarantine_idx",
    "machine_extraction_job_idx",
    "intake_account_deletion_lock_due_idx",
    "intake_retention_event_expiry_idx",
    "intake_tztc_capture_purge_idx",
    "life_to_law_account_idx",
    "life_to_law_revision_mutation_unique",
  ]) {
    assert.ok(indexes.has(name), name);
  }

  assert.deepEqual(
    [...sqliteNames(db, "trigger")]
      .filter((name) => name.startsWith("intake_document_submitted_"))
      .sort(),
    [
      "intake_document_submitted_file_delete_guard",
      "intake_document_submitted_file_insert_guard",
      "intake_document_submitted_file_update_guard",
      "intake_document_submitted_package_delete_guard",
      "intake_document_submitted_package_update_guard",
    ],
  );
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
  assert.ok(
    db.prepare("PRAGMA foreign_key_list(v118_profile_documents)").all().some((foreignKey) => (
      foreignKey.table === "accounts"
      && foreignKey.from === "analysis_requested_by_account_id"
      && foreignKey.to === "id"
    )),
    "0026 analysis requester must retain the Drizzle accounts foreign key",
  );
  assert.deepEqual(
    db.prepare("SELECT version FROM intake_r1_schema_migrations ORDER BY version")
      .all().map((row) => row.version),
    [1, 2, 3, 4],
  );
  assert.equal(
    db.prepare("SELECT version FROM intake_document_schema_migrations").get().version,
    2,
  );
  assert.deepEqual(
    db.prepare("PRAGMA table_info(life_to_law_sessions)").all()
      .filter((column) => ["answers_json", "answer_sources_json"].includes(column.name))
      .map((column) => column.name),
    ["answers_json", "answer_sources_json"],
  );
});

test("0023 preserves existing rows and backfills the additive procedure axis", async (t) => {
  const db = await databaseBeforeProcedureMigration();
  t.after(() => db.close());

  db.exec(`
    INSERT INTO accounts(id,email,display_name)
      VALUES ('account-procedure','procedure@example.test','acct_procedure');
    INSERT INTO intake_r1_drafts(
      id,account_id,location,protection_accepted,last_mutation_id
    ) VALUES (
      'draft-procedure','account-procedure','liberty','yes','mutation-procedure'
    );
    INSERT INTO intake_r1_citizenships(draft_id,position,country_code)
      VALUES ('draft-procedure',0,'AF');
    INSERT INTO intake_r1_revisions(
      draft_id,version,account_id,mutation_id,change_kind,status,current_step,payload_json
    ) VALUES (
      'draft-procedure',1,'account-procedure','revision-procedure',
      'initialize','draft','protection','ag1.k1.iv.cipher.tag'
    );
    INSERT INTO intake_r1_pii_migrations(draft_id,envelope_version,key_id)
      VALUES ('draft-procedure','ag1','k1');
    INSERT INTO intake_document_cases(id,intake_id,account_id)
      VALUES ('case-procedure','draft-procedure','account-procedure');
    INSERT INTO intake_tztc_captures(
      id,account_id,draft_id,declared_content_type,declared_size_bytes,object_key,
      upload_nonce,owner_binding,client_request_id,last_mutation_id,
      authorization_expires_at,reservation_expires_at
    ) VALUES (
      'capture-procedure','account-procedure','draft-procedure','image/jpeg',1024,
      'opaque/capture-procedure','nonce-procedure','${"0".repeat(64)}',
      'request-procedure','capture-mutation-procedure',
      '2026-08-27T12:15:00.000Z','2026-08-27T12:16:00.000Z'
    );
  `);

  await applyMigration(db, PROCEDURE_MIGRATION_NAME);
  assert.equal(
    db.prepare("SELECT procedure_status FROM intake_r1_drafts WHERE id = 'draft-procedure'")
      .get().procedure_status,
    "yes",
  );
  db.exec(`UPDATE intake_r1_drafts
    SET protection_accepted = NULL, procedure_status = 'unknown'
    WHERE id = 'draft-procedure'`);
  assert.equal(
    db.prepare("SELECT procedure_status FROM intake_r1_drafts WHERE id = 'draft-procedure'")
      .get().procedure_status,
    "unknown",
  );
  for (const table of [
    "intake_r1_citizenships",
    "intake_r1_revisions",
    "intake_r1_pii_migrations",
    "intake_document_cases",
    "intake_tztc_captures",
  ]) {
    assert.equal(db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get().count, 1, table);
  }
  assert.throws(
    () => db.exec("UPDATE intake_r1_drafts SET procedure_status = 'maybe' WHERE id = 'draft-procedure'"),
    /CHECK constraint failed/,
  );
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
});

test("0025 marks only a procedure value that still matches the legacy axis", async (t) => {
  const db = await databaseBeforeProcedureMigration();
  t.after(() => db.close());

  db.exec(`
    INSERT INTO accounts(id,email,display_name) VALUES
      ('account-bridge-match','bridge-match@example.test','acct_bridge_match'),
      ('account-bridge-race','bridge-race@example.test','acct_bridge_race');
    INSERT INTO intake_r1_drafts(
      id,account_id,version,location,protection_accepted,last_mutation_id
    ) VALUES
      ('draft-bridge-match','account-bridge-match',7,'liberty','yes','mutation-bridge-match'),
      ('draft-bridge-race','account-bridge-race',7,'liberty','yes','mutation-bridge-race');
  `);
  await applyMigration(db, PROCEDURE_MIGRATION_NAME);

  // A pre-0023 Worker can write between the 0023 backfill and the 0025
  // marker migration. Its newer legacy value must not make the stale
  // procedure_status authoritative merely because the row version changed.
  db.exec(`UPDATE intake_r1_drafts
    SET protection_accepted = 'no', version = 8
    WHERE id = 'draft-bridge-race'`);
  await applyMigration(db, LIFE_TO_LAW_IDEMPOTENCY_MIGRATION_NAME);
  await applyMigration(db, ROLLBACK_BRIDGE_MIGRATION_NAME);

  assert.deepEqual(
    { ...db.prepare(`SELECT version, protection_accepted, procedure_status, procedure_status_version
      FROM intake_r1_drafts WHERE id = 'draft-bridge-match'`).get() },
    {
      version: 7,
      protection_accepted: "yes",
      procedure_status: "yes",
      procedure_status_version: 7,
    },
  );
  assert.deepEqual(
    { ...db.prepare(`SELECT version, protection_accepted, procedure_status, procedure_status_version
      FROM intake_r1_drafts WHERE id = 'draft-bridge-race'`).get() },
    {
      version: 8,
      protection_accepted: "no",
      procedure_status: "yes",
      procedure_status_version: null,
    },
  );

  // A pre-0023 Worker can still write the legacy column and increment version.
  // The stale marker lets the current Worker prefer that later legacy write.
  db.exec(`UPDATE intake_r1_drafts
    SET protection_accepted = 'no', version = 8
    WHERE id = 'draft-bridge-match'`);
  assert.deepEqual(
    { ...db.prepare(`SELECT version, protection_accepted, procedure_status, procedure_status_version
      FROM intake_r1_drafts WHERE id = 'draft-bridge-match'`).get() },
    {
      version: 8,
      protection_accepted: "no",
      procedure_status: "yes",
      procedure_status_version: 7,
    },
  );
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
});

test("0020 enforces the V2 size, immutable-submit, encryption, and retention boundaries", async (t) => {
  const db = await migratedDatabase();
  t.after(() => db.close());

  db.exec(`
    INSERT INTO accounts(id,email,display_name)
      VALUES ('account-v2','owner@example.test','acct_test');
    INSERT INTO intake_r1_drafts(id,account_id,last_mutation_id)
      VALUES ('draft-v2','account-v2','mutation-1');
    INSERT INTO intake_document_cases(id,intake_id,account_id)
      VALUES ('case-v2','draft-v2','account-v2');
    INSERT INTO intake_document_packages(
      id,case_id,account_id,version,kind,creation_request_id
    ) VALUES (
      'package-v2','case-v2','account-v2',1,'initial','create-1'
    );
  `);

  const insertFile = db.prepare(`INSERT INTO intake_document_files(
    id,package_id,case_id,account_id,object_key,original_filename,
    declared_content_type,size_bytes,transport,upload_status,client_upload_id,
    part_size_bytes,part_count,upload_expires_at
  ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  insertFile.run(
    "file-v2",
    "package-v2",
    "case-v2",
    "account-v2",
    "opaque/file-v2",
    "ag1.k1.iv.cipher.tag",
    "application/pdf",
    128000000,
    "direct_multipart",
    "stored",
    "upload-1",
    8388608,
    16,
    "2026-08-09T12:15:00.000Z",
  );
  assert.throws(
    () => insertFile.run(
      "file-too-large",
      "package-v2",
      "case-v2",
      "account-v2",
      "opaque/file-too-large",
      "ag1.k1.iv.cipher.tag",
      "application/pdf",
      128000001,
      "direct_multipart",
      "stored",
      "upload-too-large",
      8388608,
      16,
      "2026-08-09T12:15:00.000Z",
    ),
    /CHECK constraint failed/,
  );

  db.exec("UPDATE intake_document_packages SET status = 'submitted' WHERE id = 'package-v2'");
  db.exec(`UPDATE intake_document_files
    SET original_filename = 'ag1.k2.iv.cipher.tag'
    WHERE id = 'file-v2'`);
  assert.equal(
    db.prepare("SELECT original_filename FROM intake_document_files WHERE id = 'file-v2'")
      .get().original_filename,
    "ag1.k2.iv.cipher.tag",
  );
  assert.throws(
    () => db.exec(`UPDATE intake_document_files
      SET original_filename = 'plaintext.pdf'
      WHERE id = 'file-v2'`),
    /submitted package membership is immutable/,
  );
  assert.throws(
    () => db.exec(`UPDATE intake_document_files
      SET original_filename = 'ag1.k3.iv.cipher.tag', updated_at = 'changed'
      WHERE id = 'file-v2'`),
    /submitted package membership is immutable/,
  );
  assert.throws(
    () => db.exec("DELETE FROM intake_document_packages WHERE id = 'package-v2'"),
    /submitted package is immutable/,
  );

  db.exec(`INSERT INTO intake_document_tombstones(file_id,account_id,reason)
    VALUES ('file-v2','account-v2','withdrawal_requested')`);
  assert.throws(
    () => db.exec("UPDATE intake_document_tombstones SET reason = 'unknown' WHERE file_id = 'file-v2'"),
    /CHECK constraint failed/,
  );
  db.exec(`INSERT INTO intake_document_deletion_queue(id,file_id,object_key)
    VALUES ('deletion-v2','file-v2','opaque/file-v2')`);
  assert.equal(
    db.prepare(`SELECT ROUND(
      (julianday(next_attempt_at) - julianday(created_at)) * 24 * 60
    ) AS delay_minutes FROM intake_document_deletion_queue WHERE id = 'deletion-v2'`)
      .get().delay_minutes,
    16,
  );

  db.exec(`INSERT INTO processing_jobs(
    id,source_kind,source_ref_id,file_id,case_id,account_id,source_object_key,
    source_content_type,source_size_bytes
  ) VALUES (
    'job-v2','INTAKE_DOCUMENT','file-v2','file-v2','case-v2','account-v2',
    'opaque/file-v2','application/pdf',128000000
  )`);
  assert.throws(
    () => db.exec(`INSERT INTO processing_jobs(
      id,source_kind,source_ref_id,account_id,source_object_key,
      source_content_type,source_size_bytes
    ) VALUES (
      'job-too-large','TZTC_CAPTURE','capture-too-large','account-v2',
      'opaque/capture-too-large','image/jpeg',128000001
    )`),
    /CHECK constraint failed/,
  );
  db.exec(`
    INSERT INTO processing_runs(
      id,job_id,attempt_number,processor_version,callback_token_hash
    ) VALUES ('run-v2','job-v2',1,'processor-v1','${"0".repeat(64)}');
    INSERT INTO document_pages(
      id,job_id,run_id,page_number,status,confidence_bps,language,engine
    ) VALUES (
      'page-v2','job-v2','run-v2',1,'OCR_PRIMARY',9000,'pol','tesseract'
    );
    INSERT INTO machine_extractions(
      id,job_id,run_id,page_id,encrypted_candidate,crypto_context
    ) VALUES (
      'candidate-v2','job-v2','run-v2','page-v2','ag1.k1.iv.cipher.tag','page:1'
    );
  `);
  assert.throws(
    () => db.exec("UPDATE machine_extractions SET encrypted_candidate = 'plaintext' WHERE id = 'candidate-v2'"),
    /CHECK constraint failed/,
  );

  db.exec("INSERT INTO user_preferences(account_id,locale) VALUES ('account-v2','fa-AF')");
  assert.throws(
    () => db.exec("UPDATE user_preferences SET locale = 'fa' WHERE account_id = 'account-v2'"),
    /CHECK constraint failed/,
  );

  db.exec(`INSERT INTO detention_session_leases(
    auth_session_id,auth_user_id,status,activated_at_ms,
    last_confirmed_activity_at_ms,expires_at_ms,updated_at_ms
  ) VALUES ('session-v2','auth-v2','active',1000,1000,121000,1000)`);
  assert.throws(
    () => db.exec(`INSERT INTO detention_session_leases(
      auth_session_id,auth_user_id,status,activated_at_ms,
      last_confirmed_activity_at_ms,expires_at_ms,updated_at_ms
    ) VALUES ('session-invalid','auth-v2','active',1000,1000,120999,1000)`),
    /CHECK constraint failed/,
  );

  const tztcInsert = db.prepare(`INSERT INTO intake_tztc_captures(
    id,account_id,draft_id,declared_content_type,declared_size_bytes,object_key,
    r2_upload_id,upload_nonce,owner_binding,client_request_id,last_mutation_id,
    authorization_expires_at,reservation_expires_at
  ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  tztcInsert.run(
    "capture-v2",
    "account-v2",
    "draft-v2",
    "image/jpeg",
    1024,
    "opaque/capture-v2",
    null,
    "nonce-v2",
    "1".repeat(64),
    "capture-request-v2",
    "capture-mutation-v2",
    "2026-08-09T12:15:00.000Z",
    "2026-08-09T12:16:00.000Z",
  );
  assert.throws(
    () => tztcInsert.run(
      "capture-multipart",
      "account-v2",
      "draft-v2",
      "image/jpeg",
      1024,
      "opaque/capture-multipart",
      "multipart-id",
      "nonce-multipart",
      "2".repeat(64),
      "capture-request-multipart",
      "capture-mutation-multipart",
      "2026-08-09T12:15:00.000Z",
      "2026-08-09T12:16:00.000Z",
    ),
    /CHECK constraint failed/,
  );

  db.exec(`
    INSERT INTO intake_account_deletion_locks(
      auth_user_id,phase,operation_token,requested_at,updated_at,purge_not_before
    ) VALUES (
      'auth-v2','preparing','operation-v2',
      '2026-08-09T12:00:00.000Z','2026-08-09T12:00:00.000Z',
      '2026-08-09T12:16:00.000Z'
    );
    INSERT INTO intake_retention_events(id,event_kind,occurred_at,expires_at)
      VALUES (
        'receipt-v2','account_deleted',
        '2026-08-09T12:16:00.000Z','2028-08-09T12:16:00.000Z'
      );
  `);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
});

test("0020, runtime bootstrap, journal, and Drizzle registration remain aligned", async () => {
  const [
    migration,
    intakeSchema,
    documentBootstrap,
    processingBootstrap,
    journal,
    config,
    database,
    privateAiMigration,
    portalSchema,
    v118Schema,
  ] = await Promise.all([
    read("../drizzle/0020_intake_r1_v2.sql"),
    read("../db/intake-r1-schema.ts"),
    read("../db/intake-documents-bootstrap.ts"),
    read("../db/intake-processing-bootstrap.ts"),
    read("../drizzle/meta/_journal.json"),
    read("../drizzle.config.ts"),
    read("../db/index.ts"),
    read("../drizzle/0026_private_ai_analysis_receipts.sql"),
    read("../db/schema.ts"),
    read("../db/v118-schema.ts"),
  ]);

  assert.match(journal, /"idx": 20[\s\S]*"tag": "0020_intake_r1_v2"/);
  assert.match(journal, /"idx": 23[\s\S]*"tag": "0023_intake_r1_procedure_unknown"/);
  assert.match(journal, /"idx": 24[\s\S]*"tag": "0024_life_to_law_idempotency"/);
  assert.match(journal, /"idx": 25[\s\S]*"tag": "0025_intake_procedure_rollback_bridge"/);
  assert.match(journal, /"idx": 26[\s\S]*"tag": "0026_private_ai_analysis_receipts"/);
  const procedureMigration = await read("../drizzle/0023_intake_r1_procedure_unknown.sql");
  const rollbackBridgeMigration = await read("../drizzle/0025_intake_procedure_rollback_bridge.sql");
  assert.match(procedureMigration, /ALTER TABLE intake_r1_drafts ADD COLUMN procedure_status/);
  assert.match(procedureMigration, /SET procedure_status = protection_accepted/);
  assert.doesNotMatch(procedureMigration, /\b(?:DROP|RENAME|PRAGMA foreign_keys)\b/i);
  assert.doesNotMatch(rollbackBridgeMigration, /\b(?:DROP|RENAME|PRAGMA foreign_keys)\b/i);
  assert.match(rollbackBridgeMigration, /procedure_status IS protection_accepted/);
  assert.match(intakeSchema, /procedureStatusVersion: integer\("procedure_status_version"\)/);
  assert.match(intakeSchema, /procedureStatusVersion} >= 1/);
  for (const path of [
    "intake-r1-schema",
    "intake-documents-schema",
    "intake-processing-schema",
    "intake-tztc-photo-schema",
    "detention-session-schema",
    "user-preferences-schema",
    "intake-retention-schema",
  ]) {
    assert.match(config, new RegExp(`\\./db/${path}\\.ts`), path);
    assert.match(database, new RegExp(`from "\\./${path}"`), path);
  }

  assert.doesNotMatch(
    migration,
    /\b(?:ALTER TABLE|DROP TABLE|DROP INDEX|DROP TRIGGER|RENAME TO)\b/i,
  );
  for (const statement of migration.match(/^CREATE (?:UNIQUE )?(?:TABLE|INDEX|TRIGGER).*$/gm) ?? []) {
    assert.match(statement, / IF NOT EXISTS /, statement);
  }
  assert.match(migration, /size_bytes <= 128000000/);
  assert.match(migration, /source_size_bytes BETWEEN 1 AND 128000000/);
  assert.doesNotMatch(migration, /134217728/);
  assert.match(migration, /'withdrawal_requested'/);
  assert.match(migration, /next_attempt_at TEXT NOT NULL DEFAULT \(datetime\('now','\+16 minutes'\)\)/);
  assert.match(migration, /NEW\.original_filename LIKE 'ag1\.%'/);
  assert.match(migration, /NEW\.updated_at IS OLD\.updated_at/);
  assert.match(documentBootstrap, /INTAKE_DOCUMENT_SCHEMA_VERSION = 2/);
  assert.match(documentBootstrap, /size_bytes >= 1 AND size_bytes <= 128000000/);
  assert.match(documentBootstrap, /'withdrawal_requested'/);
  assert.match(documentBootstrap, /next_attempt_at TEXT NOT NULL DEFAULT \(datetime\('now','\+16 minutes'\)\)/);
  assert.match(documentBootstrap, /intake_document_case_status_idx/);
  assert.match(documentBootstrap, /NEW\.original_filename LIKE 'ag1\.%'/);
  assert.match(documentBootstrap, /NEW\.updated_at IS OLD\.updated_at/);
  assert.match(processingBootstrap, /source_size_bytes BETWEEN 1 AND 128000000/);

  for (const table of [
    "private_ai_analysis_attempts",
    "private_ai_analysis_receipts",
    "private_ai_r2_cleanup_outbox",
  ]) {
    assert.match(privateAiMigration, new RegExp("CREATE TABLE `" + table + "`"), table);
    assert.match(portalSchema, new RegExp(`sqliteTable\\("${table}"`), table);
  }
  for (const field of ["objectVersion", "extractedObjectVersion", "extractedDigest"]) {
    assert.match(portalSchema, new RegExp(`${field}:`), field);
    assert.match(v118Schema, new RegExp(`${field}:`), field);
  }
  assert.match(v118Schema, /analysisRequestedByAccountId: text\("analysis_requested_by_account_id"\)/);
  assert.match(privateAiMigration, /`attempt_number` integer NOT NULL/);
  assert.match(privateAiMigration, /`analysis_requested_by_account_id` text REFERENCES `accounts`\(`id`\)/);
  assert.match(portalSchema, /attemptNumber: integer\("attempt_number"\)\.notNull\(\)/);
});
