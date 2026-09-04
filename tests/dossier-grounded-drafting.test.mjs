import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { executeApplicantCommand } from "../db/dossier/applicant-commands.ts";
import { DossierError } from "../db/dossier/errors.ts";
import {
  claimGroundedDraftJob,
  completeGroundedDraftJob,
  deferGroundedDraftJob,
  ensureGroundedDraftRequestAudit,
  ensureGroundedDraftRuntimeAttempt,
  persistedGroundedDraftResult,
  prepareGroundedDraft,
  publishGroundedDraft,
} from "../db/dossier/grounded-drafting.ts";
import { getDossierResource } from "../db/dossier/repository.ts";
import {
  canonicalJson,
  encryptDossierJson,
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

async function dossierRow(database) {
  return database.prepare(`SELECT id,owner_account_id,intake_id,status,revision,
    last_mutation_id,created_at,updated_at FROM dossiers WHERE id = ?`
  ).get("dossier_drafting_1234567890");
}

async function setup(t) {
  const database = await migratedDatabase();
  t.after(() => database.close());
  globalThis.__AZYLGO_TEST_ENV__ = {
    INTAKE_PII_KEY_ID: "grounded-draft-test-key",
    INTAKE_PII_KEY_CURRENT: { get: async () => secret(77) },
  };
  t.after(() => delete globalThis.__AZYLGO_TEST_ENV__);
  const db = d1Adapter(database);
  const dossierId = "dossier_drafting_1234567890";
  const accountId = "account_drafting_1234567890";
  const intakeId = "intake_drafting_12345678901";
  const observationId = "observation_drafting_123456";
  const anchorId = "anchor_drafting_123456789012";
  const promptId = "prompt_drafting_123456789012";
  const rule = canonicalJson({
    rule: "An application must be assessed on the facts and applicable public law.",
    authority: "Public test statute",
  });
  const schema = canonicalJson({
    type: "object",
    required: ["schemaVersion", "title", "body", "citations"],
  });
  const prompt = "Draft only from the supplied confirmed facts and approved public legal rules.";
  const [valueEncrypted, excerptEncrypted, promptEncrypted] = await Promise.all([
    encryptDossierJson({ givenName: "Anna", familyName: "Nowak" }, {
      dossierId, kind: "observation-value", id: observationId, version: 1,
    }),
    encryptDossierText("Anna Nowak is named in the uploaded identity document.", {
      dossierId, kind: "source-excerpt", id: anchorId, version: 1,
    }),
    encryptDossierText(prompt, {
      dossierId: "governance", kind: "ai-prompt", id: promptId, version: 1,
    }),
  ]);
  database.prepare(`INSERT INTO accounts(id,email,display_name) VALUES (?,?,?)`)
    .run(accountId, "owner@example.test", "Owner");
  database.prepare(`INSERT INTO accounts(id,email,display_name) VALUES (?,?,?)`)
    .run("account_drafting_admin_1234", "admin@example.test", "Admin");
  database.prepare(`INSERT INTO intake_r1_drafts(id,account_id,last_mutation_id) VALUES (?,?,?)`)
    .run(intakeId, accountId, "intake-drafting-mutation");
  database.prepare(`INSERT INTO dossiers(
      id,owner_account_id,intake_id,status,revision,last_mutation_id,created_at,updated_at
    ) VALUES (?,?,?,'active',7,'grounded-source-ready',?,?)`
  ).run(dossierId, accountId, intakeId, "2026-08-31T23:58:00.000Z", "2026-08-31T23:58:00.000Z");
  database.prepare(`INSERT INTO staff_identities(id,account_id,access_subject,status)
    VALUES (?,?,?,'active')`).run(
    "staff_drafting_approver_123", "account_drafting_admin_1234", "staff-subject-drafting",
  );
  database.prepare(`INSERT INTO source_assets(
      id,dossier_id,origin,storage_key,sha256,original_filename_encrypted,
      declared_content_type,verified_content_type,size_bytes,storage_version,status,
      last_mutation_id,uploaded_by_account_id,stored_at,verified_at
    ) VALUES (?,?, 'dossier_v2', ?, ?, 'ag1.test.iv.filename',
      'application/pdf','application/pdf',2048,'source-v1','verified',?,?,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)`
  ).run(
    "asset_drafting_123456789012", dossierId, "private/drafting/source.pdf",
    "1".repeat(64), "asset-drafting-mutation", accountId,
  );
  database.prepare(`INSERT INTO dossier_pages(
      id,dossier_id,source_asset_id,source_page_number,status
    ) VALUES (?,?,?,1,'active')`).run(
    "page_drafting_1234567890123", dossierId, "asset_drafting_123456789012",
  );
  database.prepare(`INSERT INTO dossier_page_versions(
      id,page_id,version,render_storage_key,render_sha256,width_px,height_px,
      transform_manifest_json,quality_status,created_by_account_id
    ) VALUES (?,?,1,?,?,1200,1800,'{}','good',?)`).run(
    "pagev_drafting_123456789012", "page_drafting_1234567890123",
    "private/drafting/render.png", "2".repeat(64), accountId,
  );
  database.prepare(`INSERT INTO dossier_observations(
      id,dossier_id,observation_kind,value_encrypted,source_type,confidence_bps,
      verification_status,revision,created_by_account_id,confirmed_by_account_id,
      confirmed_at,created_at,updated_at
    ) VALUES (?,?, 'identity.name',?,'document',10000,'user_confirmed',1,?,?,?, ?, ?)`
  ).run(
    observationId, dossierId, valueEncrypted, accountId, accountId,
    "2026-08-31T23:59:00.000Z", "2026-08-31T23:59:00.000Z", "2026-08-31T23:59:00.000Z",
  );
  database.prepare(`INSERT INTO dossier_source_anchors(
      id,dossier_id,target_kind,target_id,page_version_id,excerpt_encrypted,
      excerpt_sha256,bounding_box_json,start_offset,end_offset,created_at
    ) VALUES (?,?,'observation',?,?,?,?, '{}',0,53,?)`).run(
    anchorId, dossierId, observationId, "pagev_drafting_123456789012",
    excerptEncrypted,
    await sha256Hex("Anna Nowak is named in the uploaded identity document."),
    "2026-08-31T23:59:00.000Z",
  );
  database.prepare(`INSERT INTO legal_sources(
      id,jurisdiction,source_kind,canonical_url,title,status,checked_at
    ) VALUES (?,'PL','official',?,?,'active',?)`).run(
    "legal_source_drafting_123456", "https://example.test/official-law/v1",
    "Official public law", "2026-08-30T12:00:00.000Z",
  );
  database.prepare(`INSERT INTO legal_rule_versions(
      id,rule_key,version,jurisdiction,source_id,effective_from,effective_until,
      rule_json,rule_sha256,review_level,status,approved_by_staff_id,approved_at
    ) VALUES (?,'protection.application',1,'PL',?,'2020-01-01',NULL,?,?,
      'R3','active',?,?)`).run(
    "legal_rule_drafting_12345678", "legal_source_drafting_123456",
    rule, await sha256Hex(rule), "staff_drafting_approver_123", "2026-08-30T13:00:00.000Z",
  );
  database.prepare(`INSERT INTO ai_model_releases(
      id,provider_key,model_key,release_key,risk_tier,status,release_sha256
    ) VALUES (?,'private','structured-reasoning','draft-v1','high','active',?)`).run(
    "model_drafting_1234567890123", "3".repeat(64),
  );
  database.prepare(`INSERT INTO ai_prompt_releases(
      id,prompt_key,version,template_encrypted,template_sha256,status
    ) VALUES (?,'grounded-draft',1,?,?,'active')`).run(
    promptId, promptEncrypted, await sha256Hex(prompt),
  );
  database.prepare(`INSERT INTO extraction_schema_releases(
      id,schema_key,version,schema_json,schema_sha256,status
    ) VALUES (?,'grounded-draft-output',1,?,?,'active')`).run(
    "schema_drafting_123456789012", schema, await sha256Hex(schema),
  );
  database.prepare(`INSERT INTO ai_evaluation_runs(
      id,evaluation_kind,model_release_id,prompt_release_id,schema_release_id,
      dataset_version,metrics_json,metrics_sha256,decision,created_at
    ) VALUES (?,'grounded-draft',?,?,?,'draft-eval-v1','{}',?,'pass',?)`).run(
    "evaluation_drafting_12345678", "model_drafting_1234567890123", promptId,
    "schema_drafting_123456789012", "4".repeat(64), "2026-08-31T20:00:00.000Z",
  );
  return {
    database,
    db,
    dossierId,
    accountId,
    observationId,
    anchorId,
    principal: {
      kind: "account",
      id: accountId,
      authUserId: "auth_drafting_123456789012",
      emailVerified: true,
    },
    user: { id: "auth_drafting_123456789012", email: "owner@example.test" },
  };
}

function groundedResult(prepared, attemptId, overrides = {}) {
  const anchors = prepared.bundle.sources.map((source) => ({
    documentVersionId: source.documentVersionId,
    page: source.page,
    sourceDigest: source.sourceDigest,
    textStart: 0,
    textEnd: source.text.length,
  }));
  const value = {
    schemaVersion: "azylgo.grounded-draft.v1",
    title: "Application grounded in confirmed evidence",
    body: "The applicant is Anna Nowak. [1]\n\nThe application relies on the approved public legal rule. [2]",
    citations: anchors.map((_, index) => ({ key: index + 1, sourceAnchorIndex: index })),
    ...overrides,
  };
  const digestBody = {
    schemaVersion: "azylgo.private-ai.result.v1",
    jobId: prepared.job.id,
    attemptId,
    manifestId: "manifest-grounded-draft-v1",
    inputDigest: `sha256:${"5".repeat(64)}`,
    claims: [{
      claimId: "draft.body",
      value,
      certainty: "inferred",
      sourceAnchors: anchors,
    }],
    unknowns: [],
  };
  return sha256Hex(canonicalJson(digestBody)).then((digest) => ({
    ...digestBody,
    resultDigest: `sha256:${digest}`,
  }));
}

test("grounded drafting snapshots confirmed facts and approved law, survives a crash, and exposes decrypted cited output", async (t) => {
  const fixture = await setup(t);
  const firstDossier = await dossierRow(fixture.database);
  const command = {
    db: fixture.db,
    user: fixture.user,
    principal: fixture.principal,
    dossier: firstDossier,
    requestId: "request-grounded-draft-create",
    idempotencyKey: "grounded-draft-create-key-0001",
    expectedRevision: 7,
    path: ["drafts"],
    body: { action: "generate", draftKind: "application", languageTag: "pl" },
  };
  const generated = await executeApplicantCommand(command);
  assert.equal(generated.status, 202);
  assert.equal(generated.data.draft.generation.status, "queued");
  assert.deepEqual(generated.data.processingJobs, [generated.data.draft.generation.jobId]);
  const replay = await executeApplicantCommand(command);
  assert.equal(replay.data.draft.id, generated.data.draft.id);
  assert.equal(fixture.database.prepare("SELECT COUNT(*) AS count FROM dossier_grounded_draft_jobs").get().count, 1);
  const pinned = fixture.database.prepare(`SELECT evaluation_run_id,model_release_id,
    prompt_release_id,schema_release_id FROM dossier_grounded_draft_jobs`).get();
  assert.deepEqual({ ...pinned }, {
    evaluation_run_id: "evaluation_drafting_12345678",
    model_release_id: "model_drafting_1234567890123",
    prompt_release_id: "prompt_drafting_123456789012",
    schema_release_id: "schema_drafting_123456789012",
  });
  assert.throws(
    () => fixture.database.prepare("DELETE FROM dossier_grounded_draft_observation_sources").run(),
    /grounded_draft_source_immutable/,
  );
  assert.throws(
    () => fixture.database.prepare("UPDATE dossier_grounded_draft_jobs SET draft_kind='appeal'").run(),
    /grounded_draft_job_input_immutable/,
  );

  const workerId = "draft-processor:grounded-test-first";
  const claimed = await claimGroundedDraftJob({
    db: fixture.db,
    jobId: generated.data.draft.generation.jobId,
    workerId,
    processorRelease: "dossier-processing-v1",
    now: new Date("2026-09-01T00:01:00.000Z"),
  });
  assert.equal(claimed.state, "claimed");
  fixture.database.exec(`
    DROP TRIGGER dossier_audit_events_no_delete;
    DELETE FROM dossier_audit_events WHERE action='draft.generation_requested';
  `);
  await ensureGroundedDraftRequestAudit({ db: fixture.db, job: claimed.job });
  const recoveredRequestAudit = fixture.database.prepare(`SELECT actor_kind,actor_id,
    request_id,idempotency_key FROM dossier_audit_events
    WHERE action='draft.generation_requested'`).get();
  assert.deepEqual({ ...recoveredRequestAudit }, {
    actor_kind: "account",
    actor_id: fixture.accountId,
    request_id: "request-grounded-draft-create",
    idempotency_key: "grounded-draft-create-key-0001",
  });
  const busy = await claimGroundedDraftJob({
    db: fixture.db,
    jobId: claimed.job.id,
    workerId: "draft-processor:grounded-test-second",
    processorRelease: "dossier-processing-v1",
    now: new Date("2026-09-01T00:01:10.000Z"),
  });
  assert.equal(busy.state, "busy");
  const attemptId = "runtime_attempt_grounded_draft_0001";
  assert.deepEqual(await ensureGroundedDraftRuntimeAttempt({
    db: fixture.db,
    jobId: claimed.job.id,
    workerId,
    attemptId,
  }), { attemptId, attemptNumber: 1 });
  assert.equal((await ensureGroundedDraftRuntimeAttempt({
    db: fixture.db,
    jobId: claimed.job.id,
    workerId,
    attemptId: "runtime_attempt_grounded_draft_9999",
  })).attemptId, attemptId);

  const prepared = await prepareGroundedDraft({
    db: fixture.db,
    job: claimed.job,
    maximumCiphertextBytes: 1_048_576,
  });
  assert.equal(prepared.bundle.sources.length, 2);
  assert.ok(prepared.bundle.sources.every((source) => source.mediaType === "application/json; charset=utf-8"));
  assert.equal(prepared.bundle.sources.some((source) => "bytesBase64" in source), false);
  const instructions = JSON.parse(prepared.bundle.task.query);
  // `asOf` must be pinned to the durable job row, not to the moment the runtime
  // happens to prepare the bundle, so a retry cannot silently move the legal
  // source cut-off. Comparing against the stored row keeps that contract
  // without making the assertion depend on the day the suite runs.
  assert.match(claimed.job.created_at, /^\d{4}-\d{2}-\d{2}/);
  assert.equal(instructions.asOf, claimed.job.created_at.slice(0, 10));
  assert.equal(instructions.releases.evaluationRunId, "evaluation_drafting_12345678");

  const validResult = await groundedResult(prepared, attemptId);
  const wrongAttempt = { ...validResult, attemptId: "runtime_attempt_grounded_draft_wrong" };
  await assert.rejects(
    publishGroundedDraft({
      db: fixture.db,
      prepared,
      result: wrongAttempt,
      privateAiManifestDigest: `sha256:${"6".repeat(64)}`,
      privateAiDeploymentDigest: `sha256:${"7".repeat(64)}`,
    }),
    /GROUNDED_DRAFT_RUNTIME_IDENTITY_INVALID/,
  );
  const unsupported = await groundedResult(prepared, attemptId, {
    body: "A claim with a marker that does not end the paragraph [1] is unsupported.",
  });
  await assert.rejects(
    publishGroundedDraft({
      db: fixture.db,
      prepared,
      result: unsupported,
      privateAiManifestDigest: `sha256:${"6".repeat(64)}`,
      privateAiDeploymentDigest: `sha256:${"7".repeat(64)}`,
    }),
    /GROUNDED_DRAFT_UNSUPPORTED_CLAIM/,
  );
  assert.equal(fixture.database.prepare("SELECT COUNT(*) AS count FROM dossier_grounded_draft_outputs").get().count, 0);

  const published = await publishGroundedDraft({
    db: fixture.db,
    prepared,
    result: validResult,
    privateAiManifestDigest: `sha256:${"6".repeat(64)}`,
    privateAiDeploymentDigest: `sha256:${"7".repeat(64)}`,
  });
  assert.equal(published.persisted, false);
  const encrypted = fixture.database.prepare(`SELECT version.body_encrypted,output.title_encrypted
    FROM dossier_draft_versions version JOIN dossier_grounded_draft_outputs output
      ON output.draft_version_id=version.id`).get();
  assert.match(encrypted.body_encrypted, /^ag1\./);
  assert.match(encrypted.title_encrypted, /^ag1\./);
  assert.equal(encrypted.body_encrypted.includes("Anna Nowak"), false);
  assert.equal(fixture.database.prepare("SELECT COUNT(*) AS count FROM dossier_grounded_draft_citations").get().count, 2);
  assert.equal((await publishGroundedDraft({
    db: fixture.db,
    prepared,
    result: validResult,
    privateAiManifestDigest: `sha256:${"6".repeat(64)}`,
    privateAiDeploymentDigest: `sha256:${"7".repeat(64)}`,
  })).persisted, true);

  assert.equal(await deferGroundedDraftJob({
    db: fixture.db,
    jobId: claimed.job.id,
    workerId,
    delaySeconds: 30,
    now: new Date("2026-09-01T00:01:20.000Z"),
  }), true);
  const resumed = await claimGroundedDraftJob({
    db: fixture.db,
    jobId: claimed.job.id,
    workerId: "draft-processor:grounded-recovery",
    processorRelease: "dossier-processing-v1",
    now: new Date("2026-09-01T00:02:00.000Z"),
  });
  assert.equal(resumed.state, "claimed");
  assert.equal(resumed.runId, claimed.runId);
  assert.equal(resumed.job.attempt_count, 1);
  assert.deepEqual({ ...await persistedGroundedDraftResult(fixture.db, claimed.job.id) }, {
    result_digest: validResult.resultDigest,
    attempt_id: attemptId,
    draft_version_id: published.draftVersionId,
  });
  assert.equal(await completeGroundedDraftJob({
    db: fixture.db,
    jobId: claimed.job.id,
    runId: resumed.runId,
    workerId: "draft-processor:grounded-recovery",
  }), true);

  const readyDossier = await dossierRow(fixture.database);
  const detail = await getDossierResource({
    db: fixture.db,
    dossier: readyDossier,
    resource: "drafts",
    resourceId: generated.data.draft.id,
    accountId: fixture.accountId,
  });
  assert.equal(detail.title, "Application grounded in confirmed evidence");
  assert.equal(detail.generation.status, "completed");
  assert.equal(detail.latestVersion.body, validResult.claims[0].value.body);
  assert.equal(detail.latestVersion.citations.length, 2);
  assert.equal(detail.latestVersion.citations[0].excerpt,
    "Anna Nowak is named in the uploaded identity document.");
  assert.deepEqual(detail.latestVersion.citations[1].legalRule, {
    id: "legal_rule_drafting_12345678",
    key: "protection.application",
    version: 1,
    title: "Official public law",
    url: "https://example.test/official-law/v1",
    checkedAt: "2026-08-30T12:00:00.000Z",
    effectiveFrom: "2020-01-01",
    effectiveUntil: null,
  });

  const review = await executeApplicantCommand({
    db: fixture.db,
    user: fixture.user,
    principal: fixture.principal,
    dossier: readyDossier,
    requestId: "request-grounded-draft-review",
    idempotencyKey: "grounded-draft-review-key-0001",
    expectedRevision: readyDossier.revision,
    path: ["drafts", generated.data.draft.id],
    body: { action: "request-review" },
  });
  assert.equal(review.status, 202);
  assert.equal(review.data.draft.status, "review_requested");
  const exportDossier = await dossierRow(fixture.database);
  const exported = await executeApplicantCommand({
    db: fixture.db,
    user: fixture.user,
    principal: fixture.principal,
    dossier: exportDossier,
    requestId: "request-grounded-draft-export",
    idempotencyKey: "grounded-draft-export-key-0001",
    expectedRevision: exportDossier.revision,
    path: ["exports"],
    body: {
      action: "create",
      exportKind: "draft_pdf",
      targetResourceId: generated.data.draft.id,
    },
  });
  assert.equal(exported.status, 202);
  assert.equal(exported.data.export.targetResourceId, generated.data.draft.id);
  assert.equal(fixture.database.prepare("SELECT COUNT(*) AS count FROM dossier_submission_records").get().count, 0);
  const actions = fixture.database.prepare(`SELECT action FROM dossier_audit_events
    WHERE dossier_id=? ORDER BY created_at,id`).all(fixture.dossierId).map((row) => row.action);
  assert.ok(actions.includes("draft.generation_requested"));
  assert.ok(actions.includes("draft.generation_completed"));
  assert.ok(actions.includes("draft.review_requested"));
  assert.ok(actions.includes("export.requested"));
});

test("grounded drafting fails closed before job creation when confirmed or approved sources are absent", async (t) => {
  const fixture = await setup(t);
  fixture.database.exec(`
    UPDATE dossier_observations SET verification_status='rejected',confirmed_at=NULL;
  `);
  const dossier = await dossierRow(fixture.database);
  await assert.rejects(executeApplicantCommand({
    db: fixture.db,
    user: fixture.user,
    principal: fixture.principal,
    dossier,
    requestId: "request-grounded-draft-no-facts",
    idempotencyKey: "grounded-draft-no-facts-key-0001",
    expectedRevision: dossier.revision,
    path: ["drafts"],
    body: { action: "generate", draftKind: "application", languageTag: "pl" },
  }), (error) => error instanceof DossierError && error.code === "CONFIRMED_SOURCES_REQUIRED");
  assert.equal(fixture.database.prepare("SELECT COUNT(*) AS count FROM dossier_grounded_draft_jobs").get().count, 0);

  fixture.database.exec(`
    UPDATE dossier_observations SET verification_status='user_confirmed',confirmed_at=CURRENT_TIMESTAMP;
    UPDATE legal_rule_versions SET status='retired';
  `);
  await assert.rejects(executeApplicantCommand({
    db: fixture.db,
    user: fixture.user,
    principal: fixture.principal,
    dossier,
    requestId: "request-grounded-draft-no-law",
    idempotencyKey: "grounded-draft-no-law-key-0001",
    expectedRevision: dossier.revision,
    path: ["drafts"],
    body: { action: "generate", draftKind: "application", languageTag: "pl" },
  }), (error) => error instanceof DossierError && error.code === "APPROVED_LEGAL_SOURCES_REQUIRED");
  assert.equal(fixture.database.prepare("SELECT COUNT(*) AS count FROM dossier_grounded_draft_jobs").get().count, 0);
});
