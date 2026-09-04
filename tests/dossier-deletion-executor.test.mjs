import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import {
  activeLegalHold,
  blockDeletionForLegalHold,
  claimDeletionExecution,
  claimDeletionItem,
  completeD1Anonymization,
  d1DeletionItem,
  recoverDeletionJobs,
  releaseDeletionForRetry,
} from "../db/dossier/deletion-executor.ts";

class Statement {
  constructor(statement) {
    this.statement = statement;
    this.values = [];
  }
  bind(...values) {
    this.values = values;
    return this;
  }
  async run() {
    const result = this.statement.run(...this.values);
    return { meta: { changes: Number(result.changes ?? 0) } };
  }
  async first() {
    return this.statement.get(...this.values) ?? null;
  }
  async all() {
    return { results: this.statement.all(...this.values) };
  }
}

class D1Fixture {
  constructor(sqlite) {
    this.sqlite = sqlite;
  }
  prepare(sql) {
    return new Statement(this.sqlite.prepare(sql));
  }
  async batch(statements) {
    this.sqlite.exec("BEGIN IMMEDIATE");
    try {
      const results = [];
      for (const statement of statements) results.push(await statement.run());
      this.sqlite.exec("COMMIT");
      return results;
    } catch (error) {
      this.sqlite.exec("ROLLBACK");
      throw error;
    }
  }
}

async function database() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON");
  const directory = new URL("../drizzle/", import.meta.url);
  const names = (await readdir(directory)).filter((name) => /^\d{4}_.+\.sql$/.test(name)).sort();
  for (const name of names) {
    const source = await readFile(new URL(name, directory), "utf8");
    for (const statement of source.split(/--> statement-breakpoint\s*/).map((value) => value.trim()).filter(Boolean)) {
      sqlite.exec(statement);
    }
  }
  return new D1Fixture(sqlite);
}

function seedDeletion(db) {
  const digest = "a".repeat(64);
  db.sqlite.exec(`
    INSERT INTO accounts(id,email,display_name) VALUES
      ('owner-account','owner@example.test','Owner'),
      ('admin-account','admin@example.test','Admin');
    INSERT INTO intake_r1_drafts(
      id,account_id,last_mutation_id,given_names,family_name,phone_e164
    ) VALUES ('intake-delete','owner-account','intake-mutation','Sensitive','Person','+48123456789');
    INSERT INTO dossiers(id,owner_account_id,intake_id,status,revision,last_mutation_id)
      VALUES ('dossier-delete','owner-account','intake-delete','deletion_pending',4,'deletion-start');
    INSERT INTO staff_identities(id,account_id,access_subject,status)
      VALUES ('staff-admin','admin-account','admin-subject','active');
    INSERT INTO four_eye_actions(
      id,action_kind,target_kind,target_id,requested_by_staff_id,request_hash,
      status,expires_at,executed_at
    ) VALUES ('delete-approval','dossier.delete','deletion_request','delete-request',
      'staff-admin','${digest}','executed','2099-01-01T00:00:00.000Z',CURRENT_TIMESTAMP);
    INSERT INTO dossier_deletion_requests(
      id,dossier_id,requested_by_account_id,status,revision,verification_method,
      approval_action_id,execution_started_by_staff_id,execution_status,next_attempt_at
    ) VALUES ('delete-request','dossier-delete','owner-account','executing',3,'credential',
      'delete-approval','staff-admin','queued',NULL);
    INSERT INTO dossier_deletion_items(
      id,deletion_request_id,resource_kind,resource_id,status,next_attempt_at
    ) VALUES
      ('delete-r2','delete-request','r2_source','asset-deleted','deleted',NULL),
      ('delete-d1','delete-request','d1_dossier','dossier-delete','pending',NULL);
    INSERT INTO dossier_subjects(
      id,dossier_id,subject_kind,pii_envelope,pii_key_id
    ) VALUES ('subject-delete','dossier-delete','primary','ag1.key.iv.secret','key');
  `);
}

function seedGroundedDraft(db) {
  const digest = "b".repeat(64);
  const runtimeDigest = `sha256:${digest}`;
  db.sqlite.exec(`
    INSERT INTO source_assets(
      id,dossier_id,origin,storage_key,sha256,original_filename_encrypted,
      declared_content_type,verified_content_type,size_bytes,storage_version,status,
      last_mutation_id,uploaded_by_account_id
    ) VALUES ('asset-grounded-delete','dossier-delete','dossier_v2','source/delete.pdf',
      '${digest}','ag1.key.iv.filename','application/pdf','application/pdf',42,'r2-v1',
      'verified','asset-grounded-delete-mutation','owner-account');
    INSERT INTO dossier_pages(id,dossier_id,source_asset_id,source_page_number)
      VALUES ('page-grounded-delete','dossier-delete','asset-grounded-delete',1);
    INSERT INTO dossier_page_versions(
      id,page_id,version,render_storage_key,render_sha256,width_px,height_px,quality_status
    ) VALUES ('page-version-grounded-delete','page-grounded-delete',1,
      'render/delete.png','${digest}',100,100,'good');
    INSERT INTO dossier_observations(
      id,dossier_id,observation_kind,value_encrypted,source_type,confidence_bps,
      verification_status,confirmed_by_account_id,confirmed_at
    ) VALUES ('observation-grounded-delete','dossier-delete','identity.name',
      'ag1.key.iv.value','document',10000,'user_confirmed','owner-account',CURRENT_TIMESTAMP);
    INSERT INTO dossier_source_anchors(
      id,dossier_id,target_kind,target_id,page_version_id,excerpt_encrypted,
      excerpt_sha256,bounding_box_json,start_offset,end_offset
    ) VALUES ('anchor-grounded-delete','dossier-delete','observation',
      'observation-grounded-delete','page-version-grounded-delete','ag1.key.iv.excerpt',
      '${digest}','{}',0,10);

    INSERT INTO legal_sources(id,jurisdiction,source_kind,canonical_url,title,status,checked_at)
      VALUES ('legal-source-grounded-delete','PL','official',
        'https://example.test/law/delete','Public legal source','active',CURRENT_TIMESTAMP);
    INSERT INTO legal_rule_versions(
      id,rule_key,version,jurisdiction,source_id,effective_from,rule_json,rule_sha256,
      review_level,status,approved_by_staff_id,approved_at
    ) VALUES ('legal-rule-grounded-delete','delete.rule',1,'PL',
      'legal-source-grounded-delete','2020-01-01','{"text":"Public rule"}',
      '${digest}','R3','active','staff-admin',CURRENT_TIMESTAMP);
    INSERT INTO ai_model_releases(
      id,provider_key,model_key,release_key,risk_tier,status
    ) VALUES ('model-grounded-delete','private','test-model','delete-v1','high','active');
    INSERT INTO ai_prompt_releases(
      id,prompt_key,version,template_encrypted,template_sha256,status
    ) VALUES ('prompt-grounded-delete','grounded-draft',1,'ag1.key.iv.prompt','${digest}','active');
    INSERT INTO extraction_schema_releases(
      id,schema_key,version,schema_json,schema_sha256,status
    ) VALUES ('schema-grounded-delete','grounded-draft',1,'{}','${digest}','active');
    INSERT INTO ai_evaluation_runs(
      id,evaluation_kind,model_release_id,prompt_release_id,schema_release_id,
      dataset_version,metrics_json,metrics_sha256,decision
    ) VALUES ('evaluation-grounded-delete','grounded-draft','model-grounded-delete',
      'prompt-grounded-delete','schema-grounded-delete','delete-v1','{}','${digest}','pass');

    INSERT INTO dossier_drafts(
      id,dossier_id,draft_kind,status,created_by_kind,created_by_id
    ) VALUES ('draft-grounded-delete','dossier-delete','application','draft','account','owner-account');
    INSERT INTO dossier_draft_versions(
      id,draft_id,version,language_tag,body_encrypted,body_sha256,generator_release,
      source_manifest_sha256,created_by_kind,created_by_id
    ) VALUES ('draft-version-grounded-delete','draft-grounded-delete',1,'en',
      'ag1.key.iv.body','${digest}','private-ai:${digest}','${digest}','system','grounded-draft-worker');
    INSERT INTO dossier_grounded_draft_jobs(
      id,dossier_id,draft_id,status,attempt_count,private_ai_attempt_id,
      private_ai_attempt_number,requested_version,draft_kind,target_language_tag,
      jurisdiction,evaluation_run_id,model_release_id,prompt_release_id,schema_release_id,
      input_manifest_sha256,requested_by_kind,requested_by_id,request_id,
      request_idempotency_key,completed_at
    ) VALUES ('grounded-job-delete','dossier-delete','draft-grounded-delete','completed',1,
      'grounded_attempt_delete_0001',1,1,'application','en','PL','evaluation-grounded-delete',
      'model-grounded-delete','prompt-grounded-delete','schema-grounded-delete','${digest}',
      'account','owner-account','delete-request-grounded','delete-idempotency-grounded',
      CURRENT_TIMESTAMP);
    INSERT INTO dossier_grounded_draft_runs(
      id,job_id,attempt_number,processor_release,status,finished_at
    ) VALUES ('grounded-run-delete','grounded-job-delete',1,'delete-test','completed',CURRENT_TIMESTAMP);
    INSERT INTO dossier_grounded_draft_observation_sources(
      job_id,position,runtime_source_id,source_digest,observation_id,observation_revision,
      confirmed_status,confirmed_at,source_anchor_id
    ) VALUES ('grounded-job-delete',0,'observation-0','${runtimeDigest}',
      'observation-grounded-delete',1,'user_confirmed',CURRENT_TIMESTAMP,'anchor-grounded-delete');
    INSERT INTO dossier_grounded_draft_legal_sources(
      job_id,position,runtime_source_id,source_digest,legal_rule_version_id,rule_key,
      rule_version,source_title,canonical_url,checked_at,effective_from
    ) VALUES ('grounded-job-delete',1,'legal-0','${runtimeDigest}',
      'legal-rule-grounded-delete','delete.rule',1,'Public legal source',
      'https://example.test/law/delete',CURRENT_TIMESTAMP,'2020-01-01');
    INSERT INTO dossier_grounded_draft_outputs(
      draft_version_id,job_id,title_encrypted,title_sha256,body_schema_version,
      evaluation_run_id,model_release_id,prompt_release_id,schema_release_id,
      private_ai_manifest_id,private_ai_manifest_digest,private_ai_deployment_digest,
      private_ai_result_digest,private_ai_attempt_id
    ) VALUES ('draft-version-grounded-delete','grounded-job-delete','ag1.key.iv.title',
      '${digest}','azylgo.grounded-draft.v1','evaluation-grounded-delete',
      'model-grounded-delete','prompt-grounded-delete','schema-grounded-delete',
      'manifest-delete','${runtimeDigest}','${runtimeDigest}','${runtimeDigest}',
      'grounded_attempt_delete_0001');
    INSERT INTO dossier_grounded_draft_citations(
      id,draft_version_id,citation_key,position,source_kind,observation_id,
      source_anchor_id,source_text_start,source_text_end
    ) VALUES ('grounded-citation-delete','draft-version-grounded-delete','1',0,
      'observation','observation-grounded-delete','anchor-grounded-delete',0,10);
  `);
}

test("deletion claim is atomic and scheduled recovery only returns opaque request ids", async (t) => {
  const db = await database();
  t.after(() => db.sqlite.close());
  seedDeletion(db);
  assert.deepEqual(await recoverDeletionJobs(db), ["delete-request"]);
  const claimed = await claimDeletionExecution(db, "delete-request", "worker-one");
  assert.equal(claimed?.attemptCount, 1);
  assert.equal(await claimDeletionExecution(db, "delete-request", "worker-two"), null);
  assert.deepEqual(await recoverDeletionJobs(db), []);
});

test("legal hold and retry transitions fail closed without reporting completion", async (t) => {
  const retryDb = await database();
  t.after(() => retryDb.sqlite.close());
  seedDeletion(retryDb);
  const retryJob = await claimDeletionExecution(retryDb, "delete-request", "worker-retry");
  assert.ok(retryJob);
  assert.deepEqual(
    await releaseDeletionForRetry(retryDb, retryJob, "STORAGE_UNAVAILABLE", 300),
    { exhausted: false, changed: true },
  );
  const retryState = retryDb.sqlite.prepare(`SELECT status, execution_status, failure_code,
    lease_owner, next_attempt_at FROM dossier_deletion_requests WHERE id = 'delete-request'`).get();
  assert.equal(retryState.status, "executing");
  assert.equal(retryState.execution_status, "queued");
  assert.equal(retryState.failure_code, "STORAGE_UNAVAILABLE");
  assert.equal(retryState.lease_owner, null);
  assert.ok(retryState.next_attempt_at);

  const holdDb = await database();
  t.after(() => holdDb.sqlite.close());
  seedDeletion(holdDb);
  holdDb.sqlite.exec(`INSERT INTO dossier_legal_holds(
    id,dossier_id,reason_key,status,created_by_staff_id,approved_action_id
  ) VALUES ('hold-delete','dossier-delete','litigation','active','staff-admin','delete-approval')`);
  const holdJob = await claimDeletionExecution(holdDb, "delete-request", "worker-hold");
  assert.ok(holdJob);
  assert.equal(await activeLegalHold(holdDb, holdJob.dossierId), true);
  await blockDeletionForLegalHold(holdDb, holdJob);
  const holdState = holdDb.sqlite.prepare(`SELECT status, execution_status, failure_code
    FROM dossier_deletion_requests WHERE id = 'delete-request'`).get();
  assert.equal(holdState.status, "blocked_legal_hold");
  assert.equal(holdState.execution_status, "manual_required");
  assert.equal(holdState.failure_code, "LEGAL_HOLD_ACTIVE");
  assert.equal(
    holdDb.sqlite.prepare("SELECT status FROM dossier_deletion_items WHERE id = 'delete-d1'").get().status,
    "retained_hold",
  );
});

test("D1 anonymization is one transaction and leaves only the content-free deletion receipt", async (t) => {
  const db = await database();
  t.after(() => db.sqlite.close());
  seedDeletion(db);
  seedGroundedDraft(db);
  assert.throws(
    () => db.sqlite.prepare("DELETE FROM dossier_grounded_draft_outputs WHERE job_id = 'grounded-job-delete'").run(),
    /grounded_draft_output_immutable/,
  );
  const job = await claimDeletionExecution(db, "delete-request", "worker-complete");
  assert.ok(job);
  const existing = await d1DeletionItem(db, job.id);
  const item = await claimDeletionItem(db, job.id, existing.id, job.leaseOwner);
  assert.ok(item);
  assert.equal(await completeD1Anonymization(db, job, item, 2), true);
  const request = db.sqlite.prepare(
    "SELECT status, execution_status FROM dossier_deletion_requests WHERE id='delete-request'",
  ).get();
  assert.equal(request.status, "completed");
  assert.equal(request.execution_status, "complete");
  assert.equal(db.sqlite.prepare("SELECT status FROM dossiers WHERE id='dossier-delete'").get().status, "deleted");
  assert.equal(db.sqlite.prepare("SELECT COUNT(*) AS count FROM dossier_subjects WHERE dossier_id='dossier-delete'").get().count, 0);
  for (const table of [
    "dossier_grounded_draft_citations",
    "dossier_grounded_draft_outputs",
    "dossier_grounded_draft_observation_sources",
    "dossier_grounded_draft_legal_sources",
    "dossier_grounded_draft_runs",
    "dossier_grounded_draft_jobs",
  ]) {
    assert.equal(db.sqlite.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get().count, 0, table);
  }
  assert.equal(db.sqlite.prepare("SELECT COUNT(*) AS count FROM legal_rule_versions").get().count, 1);
  const intake = db.sqlite.prepare(
    "SELECT given_names, family_name, phone_e164 FROM intake_r1_drafts WHERE id='intake-delete'",
  ).get();
  assert.equal(intake.given_names, "");
  assert.equal(intake.family_name, "");
  assert.equal(intake.phone_e164, "");
  assert.equal(
    db.sqlite.prepare("SELECT action FROM dossier_audit_events WHERE dossier_id='dossier-delete'").get().action,
    "deletion.completed",
  );
});

test("deletion deployment is private, EU-bound, opaque, and recoverable", async () => {
  const [source, dispatch, route, config] = await Promise.all([
    readFile(new URL("../worker/deletion-entry.ts", import.meta.url), "utf8"),
    readFile(new URL("../lib/server/http/deletion-dispatch.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/api/v2/internal/[...resource]/route.ts", import.meta.url), "utf8"),
    readFile(new URL("../infra/cloudflare/deletion.wrangler.jsonc", import.meta.url), "utf8")
      .then((value) => JSON.parse(value)),
  ]);
  assert.equal(config.name, "azylgo-deletions-eu");
  assert.equal(config.workers_dev, false);
  assert.equal(config.routes, undefined);
  assert.deepEqual(config.triggers.crons, ["*/5 * * * *"]);
  assert.deepEqual(config.queues.producers, [
    { binding: "DOSSIER_DELETION_QUEUE", queue: "azylgo-dossier-deletions-eu" },
  ]);
  assert.ok(config.r2_buckets.every((bucket) => bucket.jurisdiction === "eu"));
  assert.match(source, /parseOpaqueJobMessage\(message\.body\)/);
  assert.match(source, /head\(item\.storageKey\)/);
  assert.match(source, /recoverDeletionJobs/);
  assert.doesNotMatch(source, /message\.body\.(?:email|dossier|content|filename|storageKey)/);
  assert.doesNotMatch(source, /console\.(?:log|warn|error)/);
  assert.match(dispatch, /queue\.send\(\{ schemaVersion: 1, jobId \}\)/);
  assert.match(dispatch, /state: "retry_required", retryable: true/);
  assert.match(route, /deletionJobs\.map\(\(jobId\) => dependencies\.dispatchDossierDeletion\(jobId\)\)/);
  assert.match(route, /deletionDispatches/);
});
