import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { createInternalResourceRouteHandlers } from "../app/api/v2/internal/[...resource]/route.ts";
import { createWorkResourceRouteHandlers } from "../app/api/v2/work/[...resource]/route.ts";
import { adminRead, executeAdminMutation } from "../db/dossier/admin-commands.ts";
import { decryptDossierText } from "../lib/server/crypto/dossier-envelope.ts";
import {
  executeStaffCommand,
  staffAssignment,
  staffAssignments,
  staffReviewQueue,
} from "../db/dossier/staff-commands.ts";

const db = Object.freeze({ kind: "test-d1" });
const workPrincipal = Object.freeze({
  kind: "staff",
  id: "staff_reviewer_12345678",
  accountId: "account_reviewer_12345678",
  authUserId: "auth_reviewer_12345678",
  capabilities: new Set(["dossier.read", "dossier.review"]),
});

test("a qualified reviewer claims and approves a draft with the returned lease and dossier revision", async (t) => {
  const database = await migratedDatabase();
  t.after(() => database.close());
  database.exec(`
    INSERT INTO accounts(id,email,display_name) VALUES
      ('account_owner_draft_12345678','owner-draft@example.test','Owner'),
      ('account_reviewer_draft_12345678','reviewer-draft@example.test','Reviewer');
    INSERT INTO intake_r1_drafts(id,account_id,last_mutation_id)
      VALUES ('intake_draft_12345678','account_owner_draft_12345678','intake-draft-mutation');
    INSERT INTO dossiers(id,owner_account_id,intake_id,revision,last_mutation_id)
      VALUES ('dossier_draft_12345678','account_owner_draft_12345678','intake_draft_12345678',7,'dossier-draft-mutation');
    INSERT INTO staff_identities(id,account_id,access_subject,status,verified_at)
      VALUES ('staff_reviewer_draft_12345678','account_reviewer_draft_12345678','reviewer-draft@example.test','active',CURRENT_TIMESTAMP);
    INSERT INTO professional_qualifications(
      id,staff_id,qualification_kind,review_level,jurisdiction,status,verified_at
    ) VALUES ('qualification_draft_12345678','staff_reviewer_draft_12345678','lawyer','R2','PL','verified',CURRENT_TIMESTAMP);
    INSERT INTO dossier_queue_assignments(id,dossier_id,staff_id,queue_key,status)
      VALUES ('assignment_draft_12345678','dossier_draft_12345678','staff_reviewer_draft_12345678','draft_review','active');
    INSERT INTO dossier_drafts(id,dossier_id,draft_kind,status,created_by_kind,created_by_id)
      VALUES ('draft_target_12345678','dossier_draft_12345678','application','review_requested','account','account_owner_draft_12345678');
    INSERT INTO dossier_review_items(
      id,dossier_id,review_kind,target_kind,target_id,target_version,required_review_level,status
    ) VALUES ('review_draft_flow_12345678','dossier_draft_12345678','draft','draft','draft_target_12345678',1,'R2','open');
  `);
  const adapted = d1Adapter(database);
  const principal = Object.freeze({
    kind: "staff",
    id: "staff_reviewer_draft_12345678",
    accountId: "account_reviewer_draft_12345678",
    authUserId: "auth_reviewer_draft_12345678",
    capabilities: new Set(["draft.review"]),
  });
  const claimed = await executeStaffCommand({
    db: adapted,
    principal,
    requestId: "request_draft_claim_123",
    idempotencyKey: "draft-claim-123",
    expectedRevision: 7,
    path: ["reviews", "review_draft_flow_12345678"],
    body: { action: "claim" },
  });
  const leaseToken = claimed.data.claim.leaseToken;
  assert.equal(claimed.status, 201);
  assert.equal(claimed.data.dossierRevision, 8);
  assert.equal(typeof leaseToken, "string");
  assert.ok(leaseToken.length >= 64);

  const decided = await executeStaffCommand({
    db: adapted,
    principal,
    requestId: "request_draft_decide_123",
    idempotencyKey: "draft-decide-123",
    expectedRevision: claimed.data.dossierRevision,
    path: ["reviews", "review_draft_flow_12345678"],
    body: {
      action: "decide",
      decision: "approved",
      reasonKey: "policy_verified",
      leaseToken,
    },
  });

  assert.equal(decided.status, 200);
  assert.equal(decided.data.dossierRevision, 9);
  assert.equal(database.prepare("SELECT status FROM dossier_drafts WHERE id = ?").get("draft_target_12345678").status, "approved");
  assert.equal(database.prepare("SELECT status FROM dossier_review_items WHERE id = ?").get("review_draft_flow_12345678").status, "decided");
  assert.equal(database.prepare("SELECT status FROM dossier_review_claims WHERE review_item_id = ?").get("review_draft_flow_12345678").status, "completed");
  assert.equal(database.prepare("SELECT COUNT(*) AS count FROM dossier_review_decisions WHERE review_item_id = ?").get("review_draft_flow_12345678").count, 1);
  assert.equal(database.prepare("SELECT revision FROM dossiers WHERE id = ?").get("dossier_draft_12345678").revision, 9);
});
const adminPrincipal = Object.freeze({
  kind: "staff",
  id: "staff_admin_12345678",
  accountId: "account_admin_12345678",
  authUserId: "access_admin_12345678",
  capabilities: new Set(["staff.manage"]),
});

function context(...resource) {
  return { params: Promise.resolve({ resource }) };
}

async function body(response) {
  return JSON.parse(await response.text());
}

function workDependencies(overrides = {}) {
  return {
    dossierDb: () => db,
    requireWorkPrincipal: async () => workPrincipal,
    staffAssignments: async () => [],
    staffAssignment: async () => {
      throw new Error("UNEXPECTED_ASSIGNMENT_READ");
    },
    staffReviewQueue: async () => [],
    staffReviewItem: async () => {
      throw new Error("UNEXPECTED_REVIEW_READ");
    },
    requireStaffDossierAuthority: async () => {
      throw new Error("UNEXPECTED_AUTHORITY_CHECK");
    },
    dossierOverview: async () => {
      throw new Error("UNEXPECTED_DOSSIER_READ");
    },
    listDossierResource: async () => {
      throw new Error("UNEXPECTED_COLLECTION_READ");
    },
    getDossierResource: async () => {
      throw new Error("UNEXPECTED_DETAIL_READ");
    },
    appendAudit: async () => undefined,
    recordContentAccess: async () => undefined,
    executeStaffCommand: async () => {
      throw new Error("UNEXPECTED_COMMAND");
    },
    ...overrides,
  };
}

function internalDependencies(overrides = {}) {
  return {
    dossierDb: () => db,
    requireStaffPrincipal: async () => adminPrincipal,
    internalRead: async () => {
      throw new Error("UNEXPECTED_INTERNAL_READ");
    },
    appendAudit: async () => undefined,
    executeInternalCommand: async () => {
      throw new Error("UNEXPECTED_INTERNAL_COMMAND");
    },
    dispatchDossierDeletion: async () => {
      throw new Error("UNEXPECTED_DELETION_DISPATCH");
    },
    ...overrides,
  };
}

function d1Adapter(database) {
  const adapted = {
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
      const results = [];
      for (const statement of statements) results.push(await statement.run());
      return results;
    },
  };
  return adapted;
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

test("work handler serves an owned assignment detail with the dossier revision", async () => {
  let assignmentId;
  let audit;
  const assignment = {
    id: "assignment_12345678",
    dossierId: "dossier_12345678",
    dossierRevision: 9,
    revision: 9,
    authority: { kind: "assignment" },
  };
  const { GET } = createWorkResourceRouteHandlers(workDependencies({
    staffAssignment: async (_db, principal, id) => {
      assert.equal(principal, workPrincipal);
      assignmentId = id;
      return assignment;
    },
    appendAudit: async (input) => {
      audit = input;
    },
  }));

  const response = await GET(
    new Request("https://azylgo.pl/api/v2/work/assignments/assignment_12345678"),
    context("assignments", "assignment_12345678"),
  );
  const payload = await body(response);

  assert.equal(response.status, 200);
  assert.equal(response.headers.get("etag"), '"rev-9"');
  assert.equal(assignmentId, "assignment_12345678");
  assert.deepEqual(payload.data, assignment);
  assert.equal(audit.action, "assignments.read");
  assert.equal(audit.targetId, "assignment_12345678");
});

test("work handler filters the review queue and gives detail commands the dossier version", async () => {
  let queueFilters;
  const review = {
    id: "review_12345678",
    kind: "draft",
    revision: 4,
    dossierRevision: 12,
    claimedBySelf: true,
  };
  const handlers = createWorkResourceRouteHandlers(workDependencies({
    staffReviewQueue: async (_db, _principal, filters) => {
      queueFilters = filters;
      return [review];
    },
    staffReviewItem: async () => review,
  }));

  const collection = await handlers.GET(
    new Request("https://staff.azylgo.pl/api/v2/work/reviews?dossierId=dossier_12345678"),
    context("reviews"),
  );
  const detail = await handlers.GET(
    new Request("https://staff.azylgo.pl/api/v2/work/reviews/review_12345678"),
    context("reviews", "review_12345678"),
  );

  assert.equal(collection.status, 200);
  assert.deepEqual(queueFilters, { dossierId: "dossier_12345678" });
  assert.equal(detail.status, 200);
  assert.equal(detail.headers.get("etag"), '"rev-12"');
  assert.deepEqual((await body(detail)).data, review);
});

test("work handler re-authorizes an exact dossier resource before the detail read", async () => {
  let authorityInput;
  let detailInput;
  let accessInput;
  const dossier = { id: "dossier_12345678", status: "active", revision: 5 };
  const document = { id: "document_12345678", status: "confirmed" };
  const { GET } = createWorkResourceRouteHandlers(workDependencies({
    requireStaffDossierAuthority: async (input) => {
      authorityInput = input;
      return {
        dossier,
        capability: "dossier.read",
        purposeKey: "professional_workspace",
        assignmentId: "assignment_12345678",
      };
    },
    getDossierResource: async (input) => {
      detailInput = input;
      return document;
    },
    recordContentAccess: async (input) => {
      accessInput = input;
    },
  }));

  const response = await GET(
    new Request("https://azylgo.pl/api/v2/work/dossiers/dossier_12345678/documents/document_12345678"),
    context("dossiers", "dossier_12345678", "documents", "document_12345678"),
  );

  assert.equal(response.status, 200);
  assert.equal(response.headers.get("etag"), '"rev-5"');
  assert.equal(authorityInput.resourceKind, "document");
  assert.equal(authorityInput.resourceId, "document_12345678");
  assert.equal(detailInput.resourceId, "document_12345678");
  assert.equal(accessInput.accessKind, "read");
  assert.equal(accessInput.resourceId, "document_12345678");
});

test("work mutation handler preserves principal, command path, idempotency, and dossier CAS", async () => {
  let commandInput;
  const { POST } = createWorkResourceRouteHandlers(workDependencies({
    executeStaffCommand: async (input) => {
      commandInput = input;
      return {
        status: 200,
        data: { review: { id: "review_12345678", status: "decided" }, dossierRevision: 14 },
      };
    },
  }));
  const response = await POST(new Request("https://azylgo.pl/api/v2/work/reviews/review_12345678", {
    method: "POST",
    headers: {
      origin: "https://azylgo.pl",
      "content-type": "application/json",
      "idempotency-key": "review-decision-123",
      "if-match": '"rev-13"',
    },
    body: JSON.stringify({ action: "decide", decision: "rejected", reasonKey: "insufficient_evidence", leaseToken: "x".repeat(64) }),
  }), context("reviews", "review_12345678"));

  assert.equal(response.status, 200);
  assert.equal(response.headers.get("etag"), '"rev-14"');
  assert.equal(commandInput.principal, workPrincipal);
  assert.equal(commandInput.expectedRevision, 13);
  assert.equal(commandInput.idempotencyKey, "review-decision-123");
  assert.deepEqual(commandInput.path, ["reviews", "review_12345678"]);
});

test("internal handler exposes administrative reads and forwards assignment controls with CAS", async () => {
  let readInput;
  let commandInput;
  let auditInput;
  const handlers = createInternalResourceRouteHandlers(internalDependencies({
    internalRead: async (input) => {
      readInput = input;
      return { capability: "staff.manage", data: { items: [{ id: "assignment_12345678" }] } };
    },
    appendAudit: async (input) => {
      auditInput = input;
    },
    executeInternalCommand: async (input) => {
      commandInput = input;
      return {
        status: 201,
        data: { assignment: { id: "assignment_12345678" }, dossierRevision: 8 },
      };
    },
  }));

  const read = await handlers.GET(
    new Request("https://staff.azylgo.pl/api/v2/internal/assignments"),
    context("assignments"),
  );
  const command = await handlers.POST(new Request("https://staff.azylgo.pl/api/v2/internal/assignments", {
    method: "POST",
    headers: {
      origin: "https://staff.azylgo.pl",
      "content-type": "application/json",
      "idempotency-key": "assignment-create-123",
      "if-match": '"rev-7"',
    },
    body: JSON.stringify({ action: "assign", dossierId: "dossier_12345678", staffId: "staff_reviewer_12345678", queueKey: "manual_review" }),
  }), context("assignments"));

  assert.equal(read.status, 200);
  assert.deepEqual(readInput.path, ["assignments"]);
  assert.equal(auditInput.capability, "staff.manage");
  assert.equal(command.status, 201);
  assert.equal(command.headers.get("etag"), '"rev-8"');
  assert.equal(commandInput.expectedRevision, 7);
  assert.deepEqual(commandInput.path, ["assignments"]);
});

test("migrated repository filters review capabilities and active claim ownership", async (t) => {
  const database = await migratedDatabase();
  t.after(() => database.close());
  database.exec(`
    INSERT INTO accounts(id,email,display_name) VALUES
      ('account_owner_12345678','owner@example.test','Owner'),
      ('account_reviewer_12345678','reviewer@example.test','Reviewer'),
      ('account_other_12345678','other@example.test','Other'),
      ('account_admin_12345678','admin@example.test','Admin');
    INSERT INTO intake_r1_drafts(id,account_id,last_mutation_id)
      VALUES ('intake_12345678','account_owner_12345678','intake-mutation');
    INSERT INTO dossiers(id,owner_account_id,intake_id,revision,last_mutation_id)
      VALUES ('dossier_12345678','account_owner_12345678','intake_12345678',7,'dossier-mutation');
    INSERT INTO staff_identities(id,account_id,access_subject,status,verified_at) VALUES
      ('staff_reviewer_12345678','account_reviewer_12345678','reviewer@example.test','active',CURRENT_TIMESTAMP),
      ('staff_other_12345678','account_other_12345678','other@example.test','active',CURRENT_TIMESTAMP),
      ('staff_admin_12345678','account_admin_12345678','admin@example.test','active',CURRENT_TIMESTAMP);
    INSERT INTO professional_qualifications(
      id,staff_id,qualification_kind,review_level,jurisdiction,status,verified_at
    ) VALUES
      ('qualification_reviewer_12345678','staff_reviewer_12345678','lawyer','R2','PL','verified',CURRENT_TIMESTAMP),
      ('qualification_other_12345678','staff_other_12345678','lawyer','R2','PL','verified',CURRENT_TIMESTAMP);
    INSERT INTO dossier_queue_assignments(id,dossier_id,staff_id,queue_key,status) VALUES
      ('assignment_reviewer_12345678','dossier_12345678','staff_reviewer_12345678','review','active'),
      ('assignment_other_12345678','dossier_12345678','staff_other_12345678','review','active');
    INSERT INTO dossier_review_items(
      id,dossier_id,review_kind,target_kind,target_id,target_version,required_review_level,status
    ) VALUES
      ('review_open_12345678','dossier_12345678','observation','observation','observation_open_12345678',1,'R1','open'),
      ('review_deadline_12345678','dossier_12345678','deadline','deadline_candidate','deadline_12345678',1,'R1','open'),
      ('review_draft_12345678','dossier_12345678','draft','draft','draft_12345678',1,'R1','open'),
      ('review_other_12345678','dossier_12345678','observation','observation','observation_other_12345678',1,'R1','claimed'),
      ('review_self_12345678','dossier_12345678','observation','observation','observation_self_12345678',1,'R1','claimed');
    INSERT INTO dossier_review_claims(
      id,review_item_id,staff_id,lease_token_hash,status,lease_expires_at
    ) VALUES
      ('claim_other_12345678','review_other_12345678','staff_other_12345678','${"b".repeat(64)}','active','2099-01-01T00:00:00.000Z'),
      ('claim_self_12345678','review_self_12345678','staff_reviewer_12345678','${"c".repeat(64)}','active','2099-01-01T00:00:00.000Z');
    INSERT INTO dossier_grants(
      id,dossier_id,grantee_kind,grantee_id,purpose_key,granted_by_account_id,valid_until
    ) VALUES ('grant_draft_only_12345678','dossier_12345678','staff','staff_reviewer_12345678','professional_review','account_owner_12345678','2099-01-01T00:00:00.000Z');
    INSERT INTO dossier_grant_scopes(grant_id,resource_kind,resource_id,action)
      VALUES ('grant_draft_only_12345678','draft','*','draft_review');
  `);
  const adapted = d1Adapter(database);
  const assignments = await staffAssignments(adapted, workPrincipal);
  const assignment = await staffAssignment(adapted, workPrincipal, "assignment_reviewer_12345678");
  const queue = await staffReviewQueue(adapted, workPrincipal);

  assert.equal(assignments.length, 1);
  assert.equal(assignments[0].id, "assignment_reviewer_12345678");
  assert.equal(assignments[0].dossierRevision, 7);
  assert.equal(assignment.dossierId, "dossier_12345678");
  assert.deepEqual(queue.map((item) => item.id).sort(), ["review_open_12345678", "review_self_12345678"]);
  assert.equal(queue.find((item) => item.id === "review_self_12345678")?.claimedBySelf, true);
  assert.ok(queue.every((item) => item.kind === "observation"));
  assert.ok(queue.every((item) => item.dossierRevision === 7));
  await assert.rejects(
    staffAssignment(adapted, workPrincipal, "grant_draft_only_12345678"),
    (error) => error?.code === "NOT_FOUND",
  );
  database.exec(`INSERT INTO dossier_grant_scopes(grant_id,resource_kind,resource_id,action)
    VALUES ('grant_draft_only_12345678','observation','*','review')`);
  assert.equal(
    (await staffAssignment(adapted, workPrincipal, "grant_draft_only_12345678")).id,
    "grant_draft_only_12345678",
  );
});

test("administrative assignment mutations are capability-bound, audited, and dossier-CAS protected", async (t) => {
  const database = await migratedDatabase();
  t.after(() => database.close());
  database.exec(`
    INSERT INTO accounts(id,email,display_name) VALUES
      ('account_owner_12345678','owner@example.test','Owner'),
      ('account_reviewer_12345678','reviewer@example.test','Reviewer'),
      ('account_admin_12345678','admin@example.test','Admin');
    INSERT INTO intake_r1_drafts(id,account_id,last_mutation_id)
      VALUES ('intake_12345678','account_owner_12345678','intake-mutation');
    INSERT INTO dossiers(id,owner_account_id,intake_id,revision,last_mutation_id)
      VALUES ('dossier_12345678','account_owner_12345678','intake_12345678',7,'dossier-mutation');
    INSERT INTO staff_identities(id,account_id,access_subject,status,verified_at) VALUES
      ('staff_reviewer_12345678','account_reviewer_12345678','reviewer@example.test','active',CURRENT_TIMESTAMP),
      ('staff_admin_12345678','account_admin_12345678','admin@example.test','active',CURRENT_TIMESTAMP);
  `);
  const adapted = d1Adapter(database);
  const created = await executeAdminMutation({
    db: adapted,
    principal: adminPrincipal,
    requestId: "request_assignment_create_123",
    idempotencyKey: "assignment-create-123",
    expectedRevision: 7,
    path: ["assignments"],
    body: {
      action: "assign",
      dossierId: "dossier_12345678",
      staffId: "staff_reviewer_12345678",
      queueKey: "manual_review",
    },
  });
  const assignmentId = created.data.assignment.id;
  const paused = await executeAdminMutation({
    db: adapted,
    principal: adminPrincipal,
    requestId: "request_assignment_pause_123",
    idempotencyKey: "assignment-pause-123",
    expectedRevision: 8,
    path: ["assignments", assignmentId],
    body: { action: "pause" },
  });
  const listed = await adminRead({ db: adapted, principal: adminPrincipal, path: ["assignments"] });

  assert.equal(created.status, 201);
  assert.equal(created.data.dossierRevision, 8);
  assert.equal(paused.data.assignment.status, "paused");
  assert.equal(paused.data.dossierRevision, 9);
  assert.equal(listed.data.items[0].status, "paused");
  assert.equal(database.prepare("SELECT revision FROM dossiers WHERE id = ?").get("dossier_12345678").revision, 9);
  assert.equal(database.prepare("SELECT COUNT(*) AS count FROM dossier_audit_events WHERE action LIKE 'assignment.%'").get().count, 2);

  await assert.rejects(
    executeAdminMutation({
      db: adapted,
      principal: { ...adminPrincipal, capabilities: new Set() },
      requestId: "request_assignment_forbidden_123",
      idempotencyKey: "assignment-forbidden-123",
      expectedRevision: 9,
      path: ["assignments", assignmentId],
      body: { action: "resume" },
    }),
    (error) => error?.code === "FORBIDDEN",
  );
});

test("AI governance creates encrypted releases, records a hash-bound evaluation, and activates through four eyes", async (t) => {
  const database = await migratedDatabase();
  t.after(() => database.close());
  const keySource = `base64:${"A".repeat(43)}`;
  globalThis.__AZYLGO_TEST_ENV__ = {
    INTAKE_PII_KEY_ID: "test-current",
    INTAKE_PII_KEY_CURRENT: { get: async () => keySource },
  };
  t.after(() => delete globalThis.__AZYLGO_TEST_ENV__);
  database.exec(`
    INSERT INTO accounts(id,email,display_name) VALUES
      ('account_governance_author_12345678','governance-author@example.test','Author'),
      ('account_governance_reviewer_12345678','governance-reviewer@example.test','Reviewer');
    INSERT INTO staff_identities(id,account_id,access_subject,status,verified_at) VALUES
      ('staff_governance_author_12345678','account_governance_author_12345678','governance-author@example.test','active',CURRENT_TIMESTAMP),
      ('staff_governance_reviewer_12345678','account_governance_reviewer_12345678','governance-reviewer@example.test','active',CURRENT_TIMESTAMP);
  `);
  const adapted = d1Adapter(database);
  const author = Object.freeze({
    kind: "staff",
    id: "staff_governance_author_12345678",
    accountId: "account_governance_author_12345678",
    authUserId: "auth_governance_author_12345678",
    capabilities: new Set(["governance.manage"]),
  });
  const reviewer = Object.freeze({
    kind: "staff",
    id: "staff_governance_reviewer_12345678",
    accountId: "account_governance_reviewer_12345678",
    authUserId: "auth_governance_reviewer_12345678",
    capabilities: new Set(["governance.manage"]),
  });
  const command = (principal, input) => executeAdminMutation({
    db: adapted,
    principal,
    requestId: input.requestId,
    idempotencyKey: input.idempotencyKey,
    expectedRevision: input.expectedRevision,
    path: input.path,
    body: input.body,
  });
  const model = await command(author, {
    requestId: "request_model_create_123",
    idempotencyKey: "model-create-123",
    expectedRevision: 1,
    path: ["governance", "models"],
    body: {
      action: "create",
      providerKey: "self-hosted",
      modelKey: "azylgo-head",
      releaseKey: "release-2026-09",
      riskTier: "high",
    },
  });
  const promptTemplate = "Extract only source-grounded facts and return unknown for missing values.";
  const prompt = await command(author, {
    requestId: "request_prompt_create_123",
    idempotencyKey: "prompt-create-123",
    expectedRevision: 1,
    path: ["governance", "prompts"],
    body: { action: "create", promptKey: "dossier.extract", version: 1, template: promptTemplate },
  });
  const schema = await command(author, {
    requestId: "request_schema_create_123",
    idempotencyKey: "schema-create-123",
    expectedRevision: 1,
    path: ["governance", "schemas"],
    body: {
      action: "create",
      schemaKey: "dossier.extraction",
      version: 1,
      schema: { type: "object", additionalProperties: false, properties: { facts: { type: "array" } } },
    },
  });
  const modelRelease = model.data.modelRelease;
  const promptRelease = prompt.data.promptRelease;
  const schemaRelease = schema.data.schemaRelease;
  const promptRow = database.prepare("SELECT template_encrypted, template_sha256 FROM ai_prompt_releases WHERE id = ?").get(promptRelease.id);
  assert.match(promptRow.template_encrypted, /^ag1\.test-current\./);
  assert.equal(promptRow.template_encrypted.includes(promptTemplate), false);
  assert.equal(await decryptDossierText(promptRow.template_encrypted, {
    dossierId: "governance",
    kind: "ai-prompt",
    id: promptRelease.id,
    version: 1,
  }), promptTemplate);
  await assert.rejects(decryptDossierText(promptRow.template_encrypted, {
    dossierId: "governance",
    kind: "ai-prompt",
    id: `${promptRelease.id}-wrong`,
    version: 1,
  }));

  await assert.rejects(command(author, {
    requestId: "request_model_early_activation_123",
    idempotencyKey: "model-early-activation-123",
    expectedRevision: 1,
    path: ["governance", "releases"],
    body: {
      action: "request-state-change",
      resourceKind: "ai_model_release",
      resourceId: modelRelease.id,
      change: "activate",
      contentSha256: modelRelease.releaseSha256,
    },
  }), (error) => error?.code === "CONFLICT");

  const evaluation = await command(author, {
    requestId: "request_evaluation_record_123",
    idempotencyKey: "evaluation-record-123",
    expectedRevision: 1,
    path: ["governance", "evaluations"],
    body: {
      action: "record",
      evaluationKind: "grounded-extraction",
      datasetVersion: "dataset-2026-09",
      decision: "pass",
      modelReleaseId: modelRelease.id,
      promptReleaseId: promptRelease.id,
      schemaReleaseId: schemaRelease.id,
      promptRevision: 1,
      schemaRevision: 1,
      modelSha256: modelRelease.releaseSha256,
      promptSha256: promptRelease.templateSha256,
      schemaSha256: schemaRelease.schemaSha256,
      metrics: { groundedAccuracyBps: 9950, unsupportedClaimCount: 0, languageCoverage: ["pl", "uk", "ar"] },
    },
  });
  assert.equal(evaluation.data.evaluationRun.decision, "pass");
  assert.equal(database.prepare("SELECT status FROM ai_model_releases WHERE id = ?").get(modelRelease.id).status, "approved");
  assert.equal(database.prepare("SELECT status FROM ai_prompt_releases WHERE id = ?").get(promptRelease.id).status, "approved");
  assert.equal(database.prepare("SELECT status FROM extraction_schema_releases WHERE id = ?").get(schemaRelease.id).status, "approved");

  const requested = await command(author, {
    requestId: "request_prompt_activation_123",
    idempotencyKey: "prompt-activation-123",
    expectedRevision: 2,
    path: ["governance", "releases"],
    body: {
      action: "request-state-change",
      resourceKind: "ai_prompt_release",
      resourceId: promptRelease.id,
      change: "activate",
      contentSha256: promptRelease.templateSha256,
    },
  });
  const actionId = requested.data.action.id;
  const approved = await command(reviewer, {
    requestId: "request_prompt_approval_123",
    idempotencyKey: "prompt-approval-123",
    expectedRevision: 1,
    path: ["four-eye", "actions", actionId],
    body: { action: "approve", reasonKey: "evaluation_passed" },
  });
  assert.equal(approved.data.action.status, "approved");
  await command(author, {
    requestId: "request_prompt_execute_123",
    idempotencyKey: "prompt-execute-123",
    expectedRevision: 2,
    path: ["four-eye", "actions", actionId],
    body: { action: "execute" },
  });
  const activePrompt = database.prepare("SELECT status, revision, approved_action_id FROM ai_prompt_releases WHERE id = ?").get(promptRelease.id);
  assert.equal(activePrompt.status, "active");
  assert.equal(activePrompt.revision, 3);
  assert.equal(activePrompt.approved_action_id, actionId);
  const governance = await adminRead({ db: adapted, principal: author, path: ["governance"] });
  assert.equal(governance.data.evaluationRuns[0].id, evaluation.data.evaluationRun.id);
  assert.equal(database.prepare("SELECT COUNT(*) AS count FROM dossier_audit_events WHERE action LIKE 'governance.%'").get().count, 4);
});
