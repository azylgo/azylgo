import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";

const drizzleDirectory = new URL("../drizzle/", import.meta.url);

async function applyMigration(db, name) {
  const source = await readFile(new URL(`../drizzle/${name}`, import.meta.url), "utf8");
  for (const statement of source
    .split(/--> statement-breakpoint\s*/)
    .map((value) => value.trim())
    .filter(Boolean)) {
    db.exec(statement);
  }
}

async function migratedDatabase() {
  const names = (await readdir(drizzleDirectory))
    .filter((name) => /^\d{4}_.+\.sql$/.test(name))
    .sort();
  assert.equal(names.at(-1), "0040_dossier_document_packages_and_translation.sql");
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  for (const name of names) await applyMigration(db, name);
  return db;
}

function names(db, type) {
  return new Set(db.prepare("SELECT name FROM sqlite_master WHERE type = ?").all(type).map((row) => row.name));
}

test("0027-0040 create the canonical dossier graph with valid foreign keys", async (t) => {
  const db = await migratedDatabase();
  t.after(() => db.close());
  const tables = names(db, "table");
  for (const table of [
    "dossiers",
    "dossier_subjects",
    "source_assets",
    "dossier_page_versions",
    "dossier_document_versions",
    "dossier_extraction_runs",
    "dossier_source_anchors",
    "dossier_proceedings",
    "dossier_deadline_candidates",
    "dossier_deadline_confirmations",
    "staff_identities",
    "dossier_professional_organizations",
    "dossier_professional_organization_memberships",
    "professional_qualifications",
    "dossier_grants",
    "dossier_review_decisions",
    "dossier_tasks",
    "dossier_draft_versions",
    "dossier_exports",
    "dossier_deletion_requests",
    "legal_rule_versions",
    "ai_evaluation_runs",
    "dossier_audit_events",
    "dossier_notification_delivery_jobs",
    "four_eye_action_payloads",
    "dossier_document_assembly_batches",
    "dossier_document_assembly_pages",
    "dossier_grounded_draft_jobs",
    "dossier_grounded_draft_runs",
    "dossier_grounded_draft_observation_sources",
    "dossier_grounded_draft_legal_sources",
    "dossier_grounded_draft_outputs",
    "dossier_grounded_draft_citations",
    "dossier_document_packages",
    "dossier_document_package_documents",
    "dossier_document_package_pages",
    "dossier_document_package_warnings",
    "dossier_document_package_runs",
    "dossier_comment_translations",
  ]) assert.ok(tables.has(table), table);

  const columns = new Set(db.prepare("PRAGMA table_info(dossier_extraction_runs)").all().map((row) => row.name));
  for (const column of [
    "evaluation_run_id",
    "inference_use",
    "model_manifest_json",
    "model_manifest_sha256",
    "processing_job_id",
    "private_ai_result_digest",
    "private_ai_attempt_id",
  ]) assert.ok(columns.has(column), column);
  const processingColumns = new Set(db.prepare("PRAGMA table_info(dossier_processing_jobs)")
    .all().map((row) => row.name));
  for (const column of ["private_ai_attempt_id", "private_ai_attempt_number"]) {
    assert.ok(processingColumns.has(column), column);
  }
  const requestColumns = new Set(db.prepare("PRAGMA table_info(dossier_information_requests)")
    .all().map((row) => row.name));
  for (const column of [
    "request_kind",
    "package_id",
    "document_key",
    "page_id",
    "response_upload_session_id",
    "review_item_target_kind",
    "due_on",
  ]) assert.ok(requestColumns.has(column), column);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
});

test("immutable evidence, audit chain, and four-eye rules are database enforced", async (t) => {
  const db = await migratedDatabase();
  t.after(() => db.close());
  const digestA = "a".repeat(64);
  const digestB = "b".repeat(64);
  db.exec(`
    INSERT INTO accounts(id,email,display_name)
      VALUES ('account-dossier','dossier@example.test','Applicant');
    INSERT INTO intake_r1_drafts(id,account_id,last_mutation_id)
      VALUES ('intake-dossier','account-dossier','intake-mutation');
    INSERT INTO dossiers(id,owner_account_id,intake_id,last_mutation_id)
      VALUES ('dossier-one','account-dossier','intake-dossier','dossier-mutation');
    INSERT INTO source_assets(
      id,dossier_id,origin,storage_key,sha256,original_filename_encrypted,
      declared_content_type,size_bytes,status,last_mutation_id,uploaded_by_account_id
    ) VALUES (
      'asset-one','dossier-one','dossier_v2','objects/asset-one','${digestA}',
      'ag1.k1.iv.cipher','application/pdf',100,'stored','asset-mutation','account-dossier'
    );
    INSERT INTO dossier_pages(id,dossier_id,source_asset_id,source_page_number)
      VALUES ('page-one','dossier-one','asset-one',1);
    INSERT INTO dossier_page_versions(
      id,page_id,version,render_storage_key,render_sha256,width_px,height_px
    ) VALUES ('page-version-one','page-one',1,'renders/page-one','${digestB}',100,200);
    INSERT INTO dossier_documents(id,dossier_id,created_by_account_id)
      VALUES ('document-one','dossier-one','account-dossier');
    INSERT INTO dossier_document_versions(
      id,document_id,version,title_encrypted,classification_key,manifest_json,
      manifest_sha256,created_by_account_id
    ) VALUES
      ('document-version-one','document-one',1,'ag1.k1.iv.title','unknown','{}',
        '${digestA}','account-dossier'),
      ('document-version-two','document-one',2,'ag1.k1.iv.title2','unknown','{}',
        '${digestB}','account-dossier');
    INSERT INTO dossier_audit_events(
      id,dossier_id,actor_kind,actor_id,action,target_kind,outcome,request_id,event_hash
    ) VALUES (
      'audit-one','dossier-one','account','account-dossier','dossier.read','dossier',
      'allowed','request-one','${digestA}'
    );
    INSERT INTO staff_identities(id,account_id,access_subject,status)
      VALUES ('staff-one','account-dossier','auth-subject','active');
    INSERT INTO four_eye_actions(
      id,action_kind,target_kind,target_id,requested_by_staff_id,request_hash,expires_at
    ) VALUES (
      'four-eye-one','staff.capability','staff','staff-one','staff-one','${digestA}',
      '2027-01-01T00:00:00.000Z'
    );
  `);
  assert.throws(
    () => db.exec("UPDATE dossier_page_versions SET width_px = 101 WHERE id = 'page-version-one'"),
    /page_version_immutable/,
  );
  assert.throws(
    () => db.exec("DELETE FROM dossier_page_versions WHERE id = 'page-version-one'"),
    /page_version_immutable/,
  );
  assert.throws(
    () => db.exec("UPDATE dossier_audit_events SET outcome = 'failed' WHERE id = 'audit-one'"),
    /audit_event_immutable/,
  );
  assert.throws(
    () => db.exec(`INSERT INTO dossier_audit_events(
      id,dossier_id,actor_kind,actor_id,action,target_kind,outcome,request_id,event_hash
    ) VALUES (
      'audit-fork','dossier-one','account','account-dossier','dossier.read','dossier',
      'allowed','request-two','${digestB}'
    )`),
    /UNIQUE constraint failed/,
  );
  assert.throws(
    () => db.exec(`INSERT INTO four_eye_approvals(
      id,action_id,approved_by_staff_id,decision,reason_key
    ) VALUES ('approval-self','four-eye-one','staff-one','approved','ok')`),
    /four_eye_self_approval_forbidden/,
  );
  assert.throws(
    () => db.exec("UPDATE source_assets SET sha256 = NULL WHERE id = 'asset-one'"),
    /source_asset_sha_write_once/,
  );
  assert.throws(
    () => db.exec("UPDATE dossier_document_versions SET normalized_pdf_key = 'pdf/partial' WHERE id = 'document-version-one'"),
    /document_version_immutable/,
  );
  db.exec(`UPDATE dossier_document_versions
    SET normalized_pdf_key = 'pdf/final', normalized_pdf_sha256 = '${digestA}'
    WHERE id = 'document-version-one'`);
  assert.throws(
    () => db.exec("UPDATE dossier_document_versions SET normalized_pdf_key = 'pdf/replaced' WHERE id = 'document-version-one'"),
    /document_version_immutable/,
  );
  assert.throws(
    () => db.exec(`UPDATE dossier_document_versions
      SET normalized_pdf_key = 'pdf/semantic', normalized_pdf_sha256 = '${digestB}',
        classification_key = 'changed'
      WHERE id = 'document-version-two'`),
    /document_version_immutable/,
  );
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
});

test("export targets are exact and privileged deletion needs two distinct approvers", async (t) => {
  const db = await migratedDatabase();
  t.after(() => db.close());
  const digest = "c".repeat(64);
  db.exec(`
    INSERT INTO accounts(id,email,display_name) VALUES
      ('owner','owner@example.test','Owner'),
      ('admin-a','a@example.test','A'),
      ('admin-b','b@example.test','B'),
      ('admin-c','c@example.test','C');
    INSERT INTO intake_r1_drafts(id,account_id,last_mutation_id)
      VALUES ('intake','owner','intake-export');
    INSERT INTO dossiers(id,owner_account_id,intake_id,last_mutation_id)
      VALUES ('dossier','owner','intake','dossier-export');
    INSERT INTO dossier_documents(id,dossier_id,created_by_account_id)
      VALUES ('document','dossier','owner');
    INSERT INTO staff_identities(id,account_id,access_subject,status) VALUES
      ('staff-a','admin-a','subject-admin-a','active'),
      ('staff-b','admin-b','subject-admin-b','active'),
      ('staff-c','admin-c','subject-admin-c','active');
    INSERT INTO four_eye_actions(
      id,action_kind,target_kind,target_id,requested_by_staff_id,request_hash,expires_at
    ) VALUES ('delete-action','dossier.delete','deletion_request','delete-request',
      'staff-a','${digest}','2027-01-01T00:00:00.000Z');
  `);
  assert.throws(() => db.exec(`INSERT INTO dossier_exports(
    id,dossier_id,export_kind,requested_by_kind,requested_by_id,expires_at,
    target_resource_kind,target_resource_id,requested_source_revision
  ) VALUES ('bad-export','dossier','document_pdf','account','owner',
    '2027-01-01T00:00:00.000Z',NULL,NULL,1)`), /export_target_invalid/);
  db.exec(`INSERT INTO dossier_exports(
    id,dossier_id,export_kind,requested_by_kind,requested_by_id,expires_at,
    target_resource_kind,target_resource_id,requested_source_revision
  ) VALUES ('good-export','dossier','document_pdf','account','owner',
    '2027-01-01T00:00:00.000Z','document','document',1)`);
  db.exec(`INSERT INTO four_eye_approvals(id,action_id,approved_by_staff_id,decision,reason_key)
    VALUES ('approval-b','delete-action','staff-b','approved','verified')`);
  assert.throws(
    () => db.exec("UPDATE four_eye_actions SET status='approved' WHERE id='delete-action'"),
    /four_eye_approval_threshold_not_met/,
  );
  db.exec(`INSERT INTO four_eye_approvals(id,action_id,approved_by_staff_id,decision,reason_key)
    VALUES ('approval-c','delete-action','staff-c','approved','verified')`);
  db.exec("UPDATE four_eye_actions SET status='approved',revision=revision+1 WHERE id='delete-action'");
  assert.equal(db.prepare("SELECT status FROM four_eye_actions WHERE id='delete-action'").get().status, "approved");
});

test("journal is continuous through 0040 and keeps every tag aligned with its index", async () => {
  const journal = JSON.parse(await readFile(new URL("../drizzle/meta/_journal.json", import.meta.url), "utf8"));
  assert.deepEqual(
    journal.entries.slice(26).map((entry) => [entry.idx, entry.tag]),
    [
      [26, "0026_private_ai_analysis_receipts"],
      [27, "0027_dossier_core_and_legacy_links"],
      [28, "0028_dossier_documents_and_provenance"],
      [29, "0029_dossier_processing_and_candidates"],
      [30, "0030_dossier_evidence_proceedings_and_deadlines"],
      [31, "0031_dossier_iam_grants_and_audit"],
      [32, "0032_dossier_reviews_and_collaboration"],
      [33, "0033_dossier_drafts_exports_and_submissions"],
      [34, "0034_dossier_privacy_retention_and_deletion"],
      [35, "0035_dossier_governance_and_operations"],
      [36, "0036_dossier_integrity_guards"],
      [37, "0037_dossier_admin_exports_and_delivery"],
      [38, "0038_dossier_document_assembly"],
      [39, "0039_dossier_grounded_drafting"],
      [40, "0040_dossier_document_packages_and_translation"],
    ],
  );
  // A drizzle journal index must equal the numeric prefix of its own tag, or
  // `drizzle-kit generate` will renumber and replay applied migrations.
  const files = (await readdir(drizzleDirectory)).filter((name) => /^\d{4}_.+\.sql$/.test(name)).sort();
  assert.equal(journal.entries.length, files.length);
  for (const entry of journal.entries) {
    assert.equal(entry.idx, Number(entry.tag.slice(0, 4)));
    assert.ok(files.includes(`${entry.tag}.sql`), `${entry.tag}.sql is missing from drizzle/`);
  }
});
