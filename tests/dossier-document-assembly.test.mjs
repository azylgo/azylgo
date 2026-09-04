import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { executeApplicantCommand } from "../db/dossier/applicant-commands.ts";
import {
  planDocumentAssemblyPage,
  prepareDocumentAssemblyClassification,
  publishDocumentAssemblyClassification,
  readDocumentAssemblySuggestion,
} from "../db/dossier/document-assembly.ts";
import { completeDossierProcessingJob } from "../db/dossier/processing-jobs.ts";
import {
  canonicalJson,
  encryptDossierText,
  sha256Hex,
} from "../lib/server/crypto/dossier-envelope.ts";

function d1Adapter(database) {
  return {
    prepare(sql) {
      const statement = database.prepare(sql);
      let values = [];
      const prepared = {
        bind(...nextValues) {
          values = nextValues;
          return prepared;
        },
        async all() {
          return { results: statement.all(...values), meta: { changes: 0 } };
        },
        async first() {
          return statement.get(...values) ?? null;
        },
        async run() {
          const result = statement.run(...values);
          return { meta: { changes: Number(result.changes ?? 0) } };
        },
      };
      return prepared;
    },
    async batch(statements) {
      database.exec("BEGIN IMMEDIATE");
      try {
        const results = [];
        for (const statement of statements) results.push(await statement.run());
        database.exec("COMMIT");
        return results;
      } catch (error) {
        database.exec("ROLLBACK");
        throw error;
      }
    },
  };
}

async function migratedDatabase() {
  const directory = new URL("../drizzle/", import.meta.url);
  const names = (await readdir(directory)).filter((name) => /^\d{4}_.+\.sql$/.test(name)).sort();
  const database = new DatabaseSync(":memory:");
  database.exec("PRAGMA foreign_keys = ON");
  for (const name of names) {
    const source = await readFile(new URL(`../drizzle/${name}`, import.meta.url), "utf8");
    for (const statement of source.split(/--> statement-breakpoint\s*/).map((value) => value.trim()).filter(Boolean)) {
      database.exec(statement);
    }
  }
  return database;
}

function secret(seed) {
  const bytes = Uint8Array.from({ length: 32 }, (_, index) => (seed + index) % 256);
  return `base64:${Buffer.from(bytes).toString("base64")}`;
}

function processingJob(plan, page, attemptId) {
  return {
    id: plan.processingJobId,
    dossier_id: "dossier_assembly_1234567890",
    source_asset_id: "asset_assembly_123456789012",
    stage: "classification",
    status: "processing",
    priority: 65,
    attempt_count: 1,
    private_ai_attempt_id: attemptId,
    private_ai_attempt_number: 1,
    lease_owner: `processor:assembly-worker-${page}`,
    lease_expires_at: "2099-01-01T00:00:00.000Z",
    failure_code: "",
    input_version: plan.inputVersion,
    revision: 1,
    dossier_revision: 7,
    dossier_status: "active",
    storage_key: "private/source.pdf",
    source_sha256: "a".repeat(64),
    declared_content_type: "application/pdf",
    verified_content_type: "application/pdf",
    size_bytes: 2_000,
    source_status: "verified",
  };
}

async function setup(t) {
  const database = await migratedDatabase();
  t.after(() => database.close());
  globalThis.__AZYLGO_TEST_ENV__ = {
    INTAKE_PII_KEY_ID: "test-current",
    INTAKE_PII_KEY_CURRENT: { get: async () => secret(33) },
  };
  t.after(() => delete globalThis.__AZYLGO_TEST_ENV__);
  const db = d1Adapter(database);
  const dossierId = "dossier_assembly_1234567890";
  const accountId = "account_assembly_1234567890";
  const intakeId = "intake_assembly_12345678901";
  const uploadSessionId = "uplsess_assembly_123456789";
  const assetId = "asset_assembly_123456789012";
  database.exec(`
    INSERT INTO accounts(id,email,display_name)
      VALUES ('${accountId}','owner@example.test','Owner');
    INSERT INTO intake_r1_drafts(id,account_id,last_mutation_id)
      VALUES ('${intakeId}','${accountId}','intake-mutation');
    INSERT INTO dossiers(id,owner_account_id,intake_id,revision,last_mutation_id)
      VALUES ('${dossierId}','${accountId}','${intakeId}',7,'upload-complete');
    INSERT INTO dossier_upload_sessions(
      id,dossier_id,created_by_account_id,client_request_id,status,
      expected_file_count,expected_total_bytes,expires_at,completed_at
    ) VALUES (
      '${uploadSessionId}','${dossierId}','${accountId}','upload-request','completed',
      1,2000,'2099-01-01T00:00:00.000Z',CURRENT_TIMESTAMP
    );
    INSERT INTO source_assets(
      id,dossier_id,upload_session_id,origin,storage_key,sha256,
      original_filename_encrypted,declared_content_type,verified_content_type,
      size_bytes,storage_version,status,last_mutation_id,uploaded_by_account_id,
      stored_at,verified_at
    ) VALUES (
      '${assetId}','${dossierId}','${uploadSessionId}','dossier_v2','private/source.pdf',
      '${"a".repeat(64)}','ag1.test.iv.filename','application/pdf','application/pdf',
      2000,'asset-v1','verified','asset-mutation','${accountId}',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP
    );
    INSERT INTO dossier_pages(id,dossier_id,source_asset_id,source_page_number,status)
      VALUES
        ('page_assembly_first_12345','${dossierId}','${assetId}',1,'active'),
        ('page_assembly_second_1234','${dossierId}','${assetId}',2,'active');
    INSERT INTO dossier_page_versions(
      id,page_id,version,render_storage_key,render_sha256,width_px,height_px,
      transform_manifest_json,quality_status,created_by_account_id
    ) VALUES
      ('pagev_assembly_first_1234','page_assembly_first_12345',1,
       'renders/assembly-first.jpg','${"b".repeat(64)}',1200,1800,'{}','good','${accountId}'),
      ('pagev_assembly_second_123','page_assembly_second_1234',1,
       'renders/assembly-second.jpg','${"c".repeat(64)}',1200,1800,'{}','good','${accountId}');
    INSERT INTO dossier_processing_jobs(
      id,dossier_id,source_asset_id,stage,status,priority,attempt_count,input_version,
      revision,completed_at
    ) VALUES (
      'job_isolation_assembly_1234','${dossierId}','${assetId}','isolation','completed',50,1,
      'asset-v1',1,CURRENT_TIMESTAMP
    );
    INSERT INTO dossier_processing_runs(
      id,job_id,attempt_number,processor_release,status,started_at,finished_at
    ) VALUES (
      'run_isolation_assembly_1234','job_isolation_assembly_1234',1,
      'dossier-processing-v1','completed',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP
    );
    INSERT INTO dossier_processing_artifacts(
      id,dossier_id,run_id,page_version_id,artifact_kind,sha256,schema_version,manifest_json
    ) VALUES
      ('artifact_ocr_assembly_first','${dossierId}','run_isolation_assembly_1234',
       'pagev_assembly_first_1234','ocr','${"d".repeat(64)}','intake-ocr-import-v1','{}'),
      ('artifact_ocr_assembly_second','${dossierId}','run_isolation_assembly_1234',
       'pagev_assembly_second_123','ocr','${"e".repeat(64)}','intake-ocr-import-v1','{}');
  `);
  const firstOcr = await encryptDossierText("DECYZJA ABC-123 strona 1 z 2", {
    dossierId, kind: "ocr-text", id: "ocr_assembly_first_123456", version: 1,
  });
  const secondOcr = await encryptDossierText("DECYZJA ABC-123 strona 2 z 2", {
    dossierId, kind: "ocr-text", id: "ocr_assembly_second_12345", version: 1,
  });
  database.prepare(`INSERT INTO dossier_ocr_artifacts(
      id,processing_artifact_id,page_version_id,language_tag,confidence_bps,
      text_encrypted,engine_release
    ) VALUES (?,?,?,?,?,?,?)`).run(
    "ocr_assembly_first_123456",
    "artifact_ocr_assembly_first",
    "pagev_assembly_first_1234",
    "pl",
    9300,
    firstOcr,
    "intake-r1:tesseract-5",
  );
  database.prepare(`INSERT INTO dossier_ocr_artifacts(
      id,processing_artifact_id,page_version_id,language_tag,confidence_bps,
      text_encrypted,engine_release
    ) VALUES (?,?,?,?,?,?,?)`).run(
    "ocr_assembly_second_12345",
    "artifact_ocr_assembly_second",
    "pagev_assembly_second_123",
    "pl",
    9200,
    secondOcr,
    "intake-r1:tesseract-5",
  );
  const prompt = "Classify a page only from grounded OCR text.";
  const promptEncrypted = await encryptDossierText(prompt, {
    dossierId: "governance", kind: "ai-prompt", id: "prompt_assembly_1234567890", version: 1,
  });
  const schemaJson = canonicalJson({ type: "object" });
  database.prepare(`INSERT INTO ai_model_releases(
      id,provider_key,model_key,release_key,risk_tier,status,release_sha256
    ) VALUES (?,?,?,?,?,?,?)`).run(
    "model_assembly_12345678901", "private", "structured-reasoning", "v1",
    "high", "active", "f".repeat(64),
  );
  database.prepare(`INSERT INTO ai_prompt_releases(
      id,prompt_key,version,template_encrypted,template_sha256,status
    ) VALUES (?,?,?,?,?,?)`).run(
    "prompt_assembly_1234567890", "document_assembly", 1, promptEncrypted,
    await sha256Hex(prompt), "active",
  );
  database.prepare(`INSERT INTO extraction_schema_releases(
      id,schema_key,version,schema_json,schema_sha256,status
    ) VALUES (?,?,?,?,?,?)`).run(
    "schema_assembly_1234567890", "document_assembly", 1, schemaJson,
    await sha256Hex(schemaJson), "active",
  );
  database.prepare(`INSERT INTO ai_evaluation_runs(
      id,evaluation_kind,model_release_id,prompt_release_id,schema_release_id,
      dataset_version,metrics_json,metrics_sha256,decision
    ) VALUES (?,?,?,?,?,?,?,?,?)`).run(
    "evaluation_assembly_123456", "document_assembly",
    "model_assembly_12345678901", "prompt_assembly_1234567890",
    "schema_assembly_1234567890", "synthetic-v1", "{}", "9".repeat(64), "pass",
  );
  const firstPlan = await planDocumentAssemblyPage({
    dossierId, uploadSessionId, pageId: "page_assembly_first_12345",
    pageVersionId: "pagev_assembly_first_1234",
  });
  const secondPlan = await planDocumentAssemblyPage({
    dossierId, uploadSessionId, pageId: "page_assembly_second_1234",
    pageVersionId: "pagev_assembly_second_123",
  });
  assert.equal(firstPlan.batchId, secondPlan.batchId);
  database.prepare(`INSERT INTO dossier_document_assembly_batches(
      id,dossier_id,upload_session_id
    ) VALUES (?,?,?)`).run(firstPlan.batchId, dossierId, uploadSessionId);
  const attempts = [
    "runtime_attempt_assembly_first_1234567890",
    "runtime_attempt_assembly_second_123456789",
  ];
  const plans = [firstPlan, secondPlan];
  const pageIds = ["page_assembly_first_12345", "page_assembly_second_1234"];
  const versionIds = ["pagev_assembly_first_1234", "pagev_assembly_second_123"];
  const runIds = ["run_assembly_first_1234567", "run_assembly_second_123456"];
  for (let index = 0; index < plans.length; index += 1) {
    database.prepare(`INSERT INTO dossier_processing_jobs(
        id,dossier_id,source_asset_id,stage,status,priority,attempt_count,
        private_ai_attempt_id,private_ai_attempt_number,lease_owner,lease_expires_at,
        input_version,revision
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      plans[index].processingJobId, dossierId, assetId, "classification", "processing", 65, 1,
      attempts[index], 1, `processor:assembly-worker-${index + 1}`,
      "2099-01-01T00:00:00.000Z", plans[index].inputVersion, 1,
    );
    database.prepare(`INSERT INTO dossier_processing_runs(
        id,job_id,attempt_number,processor_release,status,started_at
      ) VALUES (?,?,?,?,?,CURRENT_TIMESTAMP)`).run(
      runIds[index], plans[index].processingJobId, 1, "dossier-processing-v1", "started",
    );
    database.prepare(`INSERT INTO dossier_document_assembly_pages(
        id,batch_id,dossier_id,page_id,source_page_version_id,processing_job_id
      ) VALUES (?,?,?,?,?,?)`).run(
      plans[index].assemblyPageId, plans[index].batchId, dossierId, pageIds[index],
      versionIds[index], plans[index].processingJobId,
    );
  }
  return {
    database, db, dossierId, accountId, uploadSessionId,
    plans, attempts, runIds,
    jobs: plans.map((plan, index) => processingJob(plan, index + 1, attempts[index])),
  };
}

function groundedResult(
  prepared,
  job,
  attemptId,
  pageNumber,
  resultSeed,
  classificationKey = "authority.decision",
) {
  const source = prepared.bundle.sources[0];
  const anchor = {
    documentVersionId: source.documentVersionId,
    page: source.page,
    sourceDigest: source.sourceDigest,
    textStart: 0,
    textEnd: source.text.length,
  };
  return {
    schemaVersion: "azylgo.private-ai.result.v1",
    jobId: job.id,
    attemptId,
    manifestId: "manifest_assembly_candidate_123456",
    inputDigest: `sha256:${"7".repeat(64)}`,
    resultDigest: `sha256:${resultSeed.repeat(64)}`,
    claims: [
      { claimId: "document.classification_key", value: classificationKey, certainty: "observed", sourceAnchors: [anchor] },
      { claimId: "document.group_key", value: "ABC-123", certainty: "observed", sourceAnchors: [anchor] },
      { claimId: "document.title", value: "Decyzja ABC-123", certainty: "observed", sourceAnchors: [anchor] },
      { claimId: "document.page_number", value: pageNumber, certainty: "observed", sourceAnchors: [anchor] },
      { claimId: "document.is_first_page", value: pageNumber === 1, certainty: "observed", sourceAnchors: [anchor] },
    ],
    unknowns: [],
  };
}

async function publishPage(fixture, index, resultSeed, classificationKey = "authority.decision") {
  const prepared = await prepareDocumentAssemblyClassification({
    db: fixture.db,
    job: fixture.jobs[index],
    maximumCiphertextBytes: 400_000,
  });
  assert.equal(prepared.bundle.sources.length, 1);
  assert.equal(prepared.bundle.sources[0].mediaType, "text/plain; charset=utf-8");
  assert.equal("bytesBase64" in prepared.bundle.sources[0], false);
  const result = groundedResult(
    prepared,
    fixture.jobs[index],
    fixture.attempts[index],
    index + 1,
    resultSeed,
    classificationKey,
  );
  await publishDocumentAssemblyClassification({
    db: fixture.db,
    job: fixture.jobs[index],
    runId: fixture.runIds[index],
    workerId: `processor:assembly-worker-${index + 1}`,
    prepared,
    result,
    privateAiManifestDigest: `sha256:${"5".repeat(64)}`,
    privateAiDeploymentDigest: `sha256:${"6".repeat(64)}`,
  });
  assert.equal(await completeDossierProcessingJob({
    db: fixture.db,
    jobId: fixture.jobs[index].id,
    runId: fixture.runIds[index],
    workerId: `processor:assembly-worker-${index + 1}`,
  }), true);
}

test("private page classification uses only bounded OCR text and yields an encrypted grouped suggestion", async (t) => {
  const fixture = await setup(t);
  await publishPage(fixture, 0, "1");
  await publishPage(fixture, 1, "2");
  const suggestion = await readDocumentAssemblySuggestion({
    db: fixture.db,
    dossierId: fixture.dossierId,
    uploadSessionId: fixture.uploadSessionId,
  });
  assert.equal(suggestion.assistance.state, "ready");
  assert.equal(suggestion.groups.length, 1);
  assert.equal(suggestion.groups[0].title, "Decyzja ABC-123");
  assert.equal(suggestion.groups[0].assisted, true);
  assert.deepEqual(
    suggestion.groups[0].pages.map((page) => page.pageId),
    ["page_assembly_first_12345", "page_assembly_second_1234"],
  );
  assert.equal("groupKey" in suggestion.groups[0], false);
  const stored = fixture.database.prepare(`SELECT suggestion_encrypted
    FROM dossier_document_assembly_pages ORDER BY id`).all();
  assert.equal(stored.length, 2);
  for (const row of stored) {
    assert.match(row.suggestion_encrypted, /^ag1\./);
    assert.equal(row.suggestion_encrypted.includes("ABC-123"), false);
    assert.equal(row.suggestion_encrypted.includes("Decyzja"), false);
  }
});

test("a shared reference never merges pages with different document classifications", async (t) => {
  const fixture = await setup(t);
  await publishPage(fixture, 0, "4", "authority.decision");
  await publishPage(fixture, 1, "5", "identity.passport");
  const suggestion = await readDocumentAssemblySuggestion({
    db: fixture.db,
    dossierId: fixture.dossierId,
    uploadSessionId: fixture.uploadSessionId,
  });
  assert.equal(suggestion.assistance.state, "ready");
  assert.equal(suggestion.groups.length, 2);
  assert.ok(suggestion.groups.every((group) => group.pages.length === 1 && group.assisted === false));
});

test("applicant can atomically correct a partial suggestion and confirm every page once", async (t) => {
  const fixture = await setup(t);
  await publishPage(fixture, 0, "3");
  fixture.database.prepare(`UPDATE dossier_processing_runs
    SET status = 'manual_required', failure_code = 'PRIVATE_AI_UNAVAILABLE', finished_at = CURRENT_TIMESTAMP
    WHERE id = ?`).run(fixture.runIds[1]);
  fixture.database.prepare(`UPDATE dossier_processing_jobs
    SET status = 'manual_required', failure_code = 'PRIVATE_AI_UNAVAILABLE',
        lease_owner = NULL, lease_expires_at = NULL
    WHERE id = ?`).run(fixture.jobs[1].id);
  const suggestion = await readDocumentAssemblySuggestion({
    db: fixture.db,
    dossierId: fixture.dossierId,
    uploadSessionId: fixture.uploadSessionId,
  });
  assert.equal(suggestion.assistance.state, "partial");
  assert.equal(suggestion.groups.length, 2);
  const currentDossier = fixture.database.prepare("SELECT * FROM dossiers WHERE id = ?")
    .get(fixture.dossierId);
  const principal = Object.freeze({
    kind: "account",
    id: fixture.accountId,
    authUserId: "auth_assembly_owner_12345",
    emailVerified: true,
  });
  await assert.rejects(() => executeApplicantCommand({
    db: fixture.db,
    user: Object.freeze({ id: "auth_assembly_owner_12345", email: "owner@example.test" }),
    principal,
    dossier: currentDossier,
    requestId: "request_assembly_incomplete_12345",
    idempotencyKey: "assembly-incomplete-123456",
    expectedRevision: Number(currentDossier.revision),
    path: ["assembly-suggestions", suggestion.id],
    body: {
      action: "accept",
      groups: [{
        title: "Niepełny dokument",
        classificationKey: "unknown",
        pageVersionIds: ["pagev_assembly_first_1234"],
      }],
    },
  }), /Every current page must be assigned exactly once/);
  assert.equal(fixture.database.prepare(`SELECT status FROM dossier_document_assembly_batches WHERE id = ?`)
    .get(suggestion.id).status, "open");
  assert.equal(fixture.database.prepare(`SELECT COUNT(*) AS count FROM dossier_documents WHERE dossier_id = ?`)
    .get(fixture.dossierId).count, 0);
  assert.equal(fixture.database.prepare(`SELECT revision FROM dossiers WHERE id = ?`)
    .get(fixture.dossierId).revision, currentDossier.revision);
  const accepted = await executeApplicantCommand({
    db: fixture.db,
    user: Object.freeze({ id: "auth_assembly_owner_12345", email: "owner@example.test" }),
    principal,
    dossier: currentDossier,
    requestId: "request_assembly_accept_12345",
    idempotencyKey: "assembly-accept-123456",
    expectedRevision: Number(currentDossier.revision),
    path: ["assembly-suggestions", suggestion.id],
    body: {
      action: "accept",
      groups: [{
        title: "Decyzja i załącznik",
        classificationKey: "authority.decision",
        pageVersionIds: [
          "pagev_assembly_first_1234",
          "pagev_assembly_second_123",
        ],
      }],
    },
  });
  assert.equal(accepted.status, 201);
  assert.equal(accepted.data.documents.length, 1);
  assert.equal(accepted.data.documents[0].status, "confirmed");
  assert.equal(accepted.data.processingJobs.length, 3);
  const documentId = accepted.data.documents[0].id;
  const document = fixture.database.prepare(`SELECT status FROM dossier_documents WHERE id = ?`)
    .get(documentId);
  assert.equal(document.status, "confirmed");
  const positions = fixture.database.prepare(`SELECT manifest.position, manifest.page_version_id
    FROM dossier_document_version_pages manifest
    JOIN dossier_document_versions version ON version.id = manifest.document_version_id
    WHERE version.document_id = ? ORDER BY manifest.position`).all(documentId)
    .map((row) => ({ position: row.position, page_version_id: row.page_version_id }));
  assert.deepEqual(positions, [
    { position: 0, page_version_id: "pagev_assembly_first_1234" },
    { position: 1, page_version_id: "pagev_assembly_second_123" },
  ]);
  const generated = fixture.database.prepare(`SELECT stage, input_version
    FROM dossier_processing_jobs WHERE id IN (?,?,?) ORDER BY stage, id`).all(...accepted.data.processingJobs);
  assert.equal(generated.filter((job) => job.stage === "extraction").length, 2);
  assert.equal(generated.filter((job) => job.stage === "normalized_pdf").length, 1);
  assert.equal(generated.some((job) => job.stage === "classification"), false);
  assert.equal(fixture.database.prepare(`SELECT status FROM dossier_document_assembly_batches WHERE id = ?`)
    .get(suggestion.id).status, "accepted");
  assert.equal(fixture.database.prepare(`SELECT COUNT(*) AS count FROM source_assets WHERE id = ?`)
    .get("asset_assembly_123456789012").count, 1);
  assert.equal(fixture.database.prepare(`SELECT COUNT(*) AS count FROM dossier_audit_events
    WHERE action = 'document_assembly.accepted' AND target_id = ?`).get(suggestion.id).count, 1);
});
