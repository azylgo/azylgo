import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  DOCUMENT_E2E_CHECKS,
  DOCUMENT_E2E_CLEANUP_CHECKS,
  DOCUMENT_E2E_CLEANUP_KIND,
  DOCUMENT_E2E_EVIDENCE_KIND,
  DOCUMENT_E2E_ORIGIN,
  DOCUMENT_E2E_STATE_KIND,
  assertProductionDocumentAnalysisCleanupEvidence,
  assertProductionDocumentAnalysisEvidence,
  cleanupProductionDocumentAnalysisE2E,
  createSyntheticDocumentPng,
  documentE2eR2ChildEnvironment,
  normalizeDocumentE2eD1Query,
  quiesceDocumentAnalysisWorkflow,
  runProductionDocumentAnalysisE2E,
} from "../scripts/verify-production-document-analysis-e2e.mjs";

const buildSha = "a".repeat(40);
const accountId = "account-00000001";
const profileId = "profile-00000001";
const caseId = "case-0000000001";
const documentId = "document-0000001";
const workflowToken = `pai_${"b".repeat(32)}`;
const marker = "c".repeat(32);
const email = `${"d".repeat(32)}@smoke.auth.azylgo.pl`;
const sessionCookie = "__Secure-azylgo.session_token=synthetic-session-value";

function digest(value) {
  return `sha256:${createHash("sha256").update(value).digest("hex")}`;
}

function json(value, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

function liveState() {
  return {
    schemaVersion: 1,
    kind: "azylgo-production-live-auth-private-state",
    release: "v1",
    flowPassed: true,
    buildSha,
    email,
    sessionCookie,
  };
}

function e2eState(phase = "prepared") {
  return {
    schemaVersion: 1,
    kind: DOCUMENT_E2E_STATE_KIND,
    release: "v1",
    buildSha,
    marker,
    phase,
    startedAt: "2026-09-03T00:00:00.000Z",
  };
}

test("synthetic document is a bounded deterministic RGB PNG without identity data", () => {
  const first = createSyntheticDocumentPng();
  const second = createSyntheticDocumentPng();
  assert.ok(first.equals(second));
  assert.deepEqual([...first.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.equal(first.readUInt32BE(16), 1_600);
  assert.equal(first.readUInt32BE(20), 420);
  assert.equal(first[24], 8);
  assert.equal(first[25], 2);
  assert.ok(first.length > 100);
  assert.ok(first.length <= 4 * 1024 * 1024);
});

test("D1 normalization accepts only bounded string, boolean and integer parameters", () => {
  assert.deepEqual(normalizeDocumentE2eD1Query({
    batch: [
      { sql: "SELECT ?", params: ["value", true, false, 7] },
      { sql: "SELECT 1" },
    ],
  }), {
    batch: [
      { sql: "SELECT ?", params: ["value", "1", "0", "7"] },
      { sql: "SELECT 1", params: [] },
    ],
  });
  assert.throws(() => normalizeDocumentE2eD1Query({ sql: "SELECT ?", params: [null] }), /parameter is invalid/);
  assert.throws(() => normalizeDocumentE2eD1Query({ sql: "SELECT ?", params: [1.5] }), /parameter is invalid/);
  assert.throws(() => normalizeDocumentE2eD1Query({ batch: [] }), /batch is invalid/);
});

test("R2 child process receives only the selected generic Cloudflare token", () => {
  const environment = {
    CLOUDFLARE_API_TOKEN: "selected-token",
    CLOUDFLARE_DEPLOY_API_TOKEN: "deploy-token",
    CLOUDFLARE_API_KEY: "legacy-key",
    CLOUDFLARE_EMAIL: "operator@example.test",
    CLOUDFLARE_ZONE_API_TOKEN: "zone-token",
    CLOUDFLARE_EMAIL_SENDING_API_TOKEN: "mail-token",
    CLOUDFLARE_EMAIL_SENDING_GLOBAL_API_KEY: "mail-key",
    AZYLGO_RELEASE_SMOKE_SECRET: "smoke-secret",
    CLOUDFLARE_ACCOUNT_ID: "account",
    CLOUDFLARE_R2_BUCKET_NAME: "azylgo-documents",
  };
  const child = documentE2eR2ChildEnvironment(environment);
  assert.equal(child.CLOUDFLARE_API_TOKEN, "selected-token");
  assert.equal(child.CLOUDFLARE_ACCOUNT_ID, "account");
  assert.equal(child.CLOUDFLARE_R2_BUCKET_NAME, "azylgo-documents");
  for (const key of [
    "CLOUDFLARE_DEPLOY_API_TOKEN",
    "CLOUDFLARE_API_KEY",
    "CLOUDFLARE_EMAIL",
    "CLOUDFLARE_ZONE_API_TOKEN",
    "CLOUDFLARE_EMAIL_SENDING_API_TOKEN",
    "CLOUDFLARE_EMAIL_SENDING_GLOBAL_API_KEY",
    "AZYLGO_RELEASE_SMOKE_SECRET",
  ]) assert.equal(key in child, false);
});

test("live production E2E crosses portal, D1, R2 and durable ACK boundaries", async () => {
  const state = e2eState();
  const sourceBytes = createSyntheticDocumentPng();
  const extractedBytes = Buffer.from("AZYLGO SYNTHETIC DOCUMENT\nRUNTIME HEALTH CHECK 2026", "utf8");
  const sourceObjectKey = `case-documents/${profileId}/${caseId}/${documentId}`;
  const extractedObjectKey = `private-ai-analysis/case/${documentId}/${workflowToken}/ocr.md`;
  const requests = [];

  const fetchImpl = async (input, init = {}) => {
    const url = new URL(input);
    requests.push({ url, init });
    assert.equal(url.origin, DOCUMENT_E2E_ORIGIN);
    assert.equal(init.redirect, "manual");
    assert.equal(init.headers.cookie, sessionCookie);
    if (url.pathname === "/api/portal/onboarding") {
      assert.deepEqual(JSON.parse(init.body), { action: "configure_account", role: "lawyer", helperKind: "lawyer", locale: "pl" });
      return json({ configured: true, role: "lawyer", helperKind: "lawyer", locale: "pl" });
    }
    if (url.pathname === "/api/portal") {
      const body = JSON.parse(init.body);
      if (body.action === "create_profile") {
        assert.match(body.fullName, new RegExp(marker));
        return json({
          account: { mode: "helper", emailVerified: true },
          profiles: [{ id: profileId, fullName: body.fullName }],
        });
      }
      assert.equal(body.action, "create_case");
      assert.equal(body.profileId, profileId);
      return json({
        profiles: [{
          id: profileId,
          cases: [{ id: caseId, title: body.title, caseNumber: body.caseNumber }],
        }],
      });
    }
    if (url.pathname === "/api/portal/case/document" && init.method === "POST") {
      const uploaded = Buffer.from(await init.body.get("document").arrayBuffer());
      assert.ok(uploaded.equals(sourceBytes));
      assert.equal(init.body.get("document").type, "image/png");
      return json({ documents: [{
        id: documentId,
        originalFilename: `azylgo-synthetic-${marker}.png`,
        contentType: "image/png",
        sizeBytes: sourceBytes.length,
      }] });
    }
    if (url.pathname === "/api/portal/case/document" && init.method === "GET") {
      return new Response(sourceBytes, { status: 200, headers: { "content-type": "image/png" } });
    }
    if (url.pathname === "/api/portal/case/document/analysis" && init.method === "POST") {
      assert.deepEqual(JSON.parse(init.body), { documentId });
      return json({ operationId: workflowToken }, 202);
    }
    if (url.pathname === "/api/portal/case") {
      assert.equal(url.searchParams.get("caseId"), caseId);
      return json({ documents: [{ id: documentId, analysis: { status: "needs_review", extractedTextAvailable: true } }] });
    }
    if (url.pathname === "/api/portal/case/document/analysis" && init.method === "GET") {
      return new Response(extractedBytes, {
        status: 200,
        headers: { "content-type": "text/markdown; charset=utf-8", "cache-control": "private, no-store" },
      });
    }
    throw new Error(`Unexpected request ${init.method} ${url.pathname}`);
  };

  const receipt = (operation, jobSuffix) => ({
    kind: "case",
    document_id: documentId,
    workflow_token: workflowToken,
    operation,
    attempt_number: 1,
    job_id: `job-${jobSuffix}`,
    attempt_id: `attempt-${jobSuffix}`,
    manifest_id: `manifest-${jobSuffix}`,
    input_digest: digest(`${operation}-input`),
    result_digest: digest(`${operation}-result`),
    source_digest: digest(sourceBytes),
    source_version_id: "source-version",
    extracted_object_key: extractedObjectKey,
    extracted_object_version: "extracted-version",
    extracted_digest: digest(extractedBytes),
    ack_started_at: "2026-09-03T00:00:00.000Z",
    ack_attempts: 1,
    ack_last_error: "",
    ack_terminal_at: null,
    ack_terminal_code: "",
    acked_at: "2026-09-03T00:00:01.000Z",
  });
  const receipts = [receipt("extract-facts", "facts"), receipt("ocr-layout", "ocr")];
  const queryD1 = async (body) => {
    if (body.sql?.includes("FROM accounts a JOIN")) {
      return [{ results: [{ id: accountId, auth_user_id: "user-000000001", lawyer_roles: 1, locale_rows: 1, representative_rows: 1 }] }];
    }
    assert.equal(body.batch?.length, 5);
    return [
      { results: [{
        id: documentId,
        case_id: caseId,
        profile_id: profileId,
        object_key: sourceObjectKey,
        original_filename: `azylgo-synthetic-${marker}.png`,
        content_type: "image/png",
        size_bytes: sourceBytes.length,
        digest: digest(sourceBytes),
        object_version: "source-version",
        uploaded_by_account_id: accountId,
      }] },
      { results: [{
        document_id: documentId,
        case_id: caseId,
        status: "needs_review",
        provider: "azylgo-private-ai-eu",
        requested_by_account_id: accountId,
        extracted_object_key: extractedObjectKey,
        extracted_object_version: "extracted-version",
        extracted_digest: digest(extractedBytes),
        failure_reason: "",
        analyzed_at: "2026-09-03T00:00:01.000Z",
      }] },
      { results: receipts },
      { results: receipts.map((row) => ({
        operation: row.operation,
        status: "published",
        job_id: row.job_id,
        attempt_id: row.attempt_id,
      })) },
      { results: [] },
    ];
  };
  const persistedPhases = [];
  const evidence = await runProductionDocumentAnalysisE2E({
    liveState: liveState(),
    state,
    persistState: async (value) => persistedPhases.push(value.phase),
    fetchImpl,
    queryD1,
    getR2Object: async (key) => {
      if (key === sourceObjectKey) return sourceBytes;
      if (key === extractedObjectKey) return extractedBytes;
      throw new Error("Unexpected R2 key");
    },
    sleepImpl: async () => {},
    nowMs: () => 1_000,
    timeoutMs: 60_000,
    pollIntervalMs: 100,
  });

  assert.equal(evidence.kind, DOCUMENT_E2E_EVIDENCE_KIND);
  assert.deepEqual(evidence.checks, DOCUMENT_E2E_CHECKS);
  assert.equal(evidence.durableReceiptCount, 2);
  assert.equal(evidence.acknowledgedReceiptCount, 2);
  assertProductionDocumentAnalysisEvidence(evidence, { buildSha });
  assert.deepEqual(persistedPhases, [
    "account-configured",
    "profile-created",
    "case-created",
    "document-uploaded",
    "analysis-dispatched",
    "analysis-terminal",
    "durable-verified",
    "verified",
  ]);
  assert.deepEqual(requests.map(({ url, init }) => `${init.method} ${url.pathname}`), [
    "POST /api/portal/onboarding",
    "POST /api/portal",
    "POST /api/portal",
    "POST /api/portal/case/document",
    "GET /api/portal/case/document",
    "POST /api/portal/case/document/analysis",
    "GET /api/portal/case",
    "GET /api/portal/case/document/analysis",
  ]);
  assert.doesNotMatch(JSON.stringify(evidence), /@|session|objectKey|documentId|profileId|caseId|extractedText/i);
});

test("cleanup deletes only exact synthetic R2/D1 state and preserves the live-auth account", async () => {
  const state = {
    ...e2eState("verified"),
    accountId,
    profileId,
    caseId,
    documentId,
    workflowToken,
    sourceDigest: digest(createSyntheticDocumentPng()),
    sourceObjectKey: `case-documents/${profileId}/${caseId}/${documentId}`,
    extractedObjectKey: `private-ai-analysis/case/${documentId}/${workflowToken}/ocr.md`,
  };
  let cleaned = false;
  let cleanupBatch = null;
  const queryD1 = async (body) => {
    if (body.batch) {
      cleanupBatch = body.batch;
      cleaned = true;
      return body.batch.map(() => ({ results: [], success: true }));
    }
    if (body.sql.includes("FROM accounts a JOIN")) return [{ results: [{ id: accountId }] }];
    if (body.sql.includes("FROM person_profiles")) return [{ results: cleaned ? [] : [{ id: profileId }] }];
    if (body.sql.includes("FROM portal_cases")) return [{ results: [{ id: caseId }] }];
    if (body.sql.includes("FROM case_documents")) return [{ results: [{ id: documentId, object_key: state.sourceObjectKey }] }];
    if (body.sql.includes("FROM case_document_analyses")) return [{ results: [{ status: "needs_review", provider: "azylgo-private-ai-eu", extracted_object_key: state.extractedObjectKey }] }];
    if (body.sql.includes("FROM private_ai_analysis_receipts")) return [{ results: [
      { workflow_token: workflowToken, extracted_object_key: state.extractedObjectKey },
      { workflow_token: workflowToken, extracted_object_key: state.extractedObjectKey },
    ] }];
    if (body.sql.includes("FROM private_ai_r2_cleanup_outbox")) return [{ results: [] }];
    throw new Error("Unexpected D1 cleanup query");
  };
  const deleted = [];
  const evidence = await cleanupProductionDocumentAnalysisE2E({
    liveState: liveState(),
    state,
    queryD1,
    deleteR2Object: async (key) => deleted.push(key),
    getR2Object: async () => null,
    workflowControl: {
      status: async () => "complete",
      terminate: async () => { throw new Error("A verified workflow must not be terminated"); },
    },
    sleepImpl: async () => {},
    nowMs: () => 1_000,
    timeoutMs: 30_000,
    pollIntervalMs: 100,
  });

  assert.equal(evidence.kind, DOCUMENT_E2E_CLEANUP_KIND);
  assert.deepEqual(evidence.checks, DOCUMENT_E2E_CLEANUP_CHECKS);
  assert.equal(evidence.objectsDeleted, 2);
  assert.equal(evidence.fixtureReachedVerifiedState, true);
  assert.equal(evidence.workflowTerminalState, "complete");
  assertProductionDocumentAnalysisCleanupEvidence(evidence, { buildSha });
  assert.deepEqual(deleted, [state.sourceObjectKey, state.extractedObjectKey].sort());
  assert.ok(cleanupBatch.some(({ sql }) => sql === "DELETE FROM account_notifications WHERE account_id = ?"));
  assert.ok(cleanupBatch.some(({ sql }) => sql.includes("DELETE FROM case_document_analyses")));
  assert.ok(cleanupBatch.some(({ sql }) => sql.includes("DELETE FROM case_documents")));
  assert.ok(cleanupBatch.some(({ sql }) => sql.includes("DELETE FROM person_profiles")));
  assert.ok(cleanupBatch.every(({ params = [] }) => !params.includes(email) && !params.includes(sessionCookie)));
});

test("cleanup reaches Workflow terminal state before deleting a needs-review fixture", async () => {
  const state = {
    ...e2eState("durable-verified"),
    accountId,
    profileId,
    caseId,
    documentId,
    workflowToken,
  };
  const events = [];
  const statuses = ["running", "terminated", "terminated"];
  const result = await quiesceDocumentAnalysisWorkflow({
    discovery: {
      account: { id: accountId },
      profile: { id: profileId },
      portalCase: { id: caseId },
      document: { id: documentId },
      analysis: { status: "needs_review", provider: "azylgo-private-ai-eu" },
      receipts: [],
      outbox: [],
    },
    state,
    queryD1: async () => { throw new Error("A terminal needs-review row must not be rewritten"); },
    workflowControl: {
      status: async (token) => {
        assert.equal(token, workflowToken);
        events.push("status");
        return statuses.shift();
      },
      terminate: async (token) => {
        assert.equal(token, workflowToken);
        events.push("terminate");
      },
    },
    sleepImpl: async () => events.push("sleep"),
    nowMs: () => 1_000,
    deadlineMs: 2_000,
    pollIntervalMs: 100,
  });
  assert.deepEqual(result, { inspected: true, terminated: true, terminalStatus: "terminated" });
  assert.deepEqual(events, ["status", "terminate", "status", "sleep", "status"]);
});

test("evidence validators fail closed on missing checks or sensitive identifiers", () => {
  const validRun = {
    schemaVersion: 1,
    kind: DOCUMENT_E2E_EVIDENCE_KIND,
    result: "pass",
    release: "v1",
    buildSha,
    origin: DOCUMENT_E2E_ORIGIN,
    scope: "live-production-portal-to-private-ai-document-analysis",
    checks: [...DOCUMENT_E2E_CHECKS],
    source: { contentType: "image/png", maximumBytes: 4 * 1024 * 1024, withinLimit: true },
    terminalState: "needs_review",
    durableReceiptCount: 2,
    acknowledgedReceiptCount: 2,
    productionBoundary: {
      syntheticDataOnly: true,
      realPiiUsed: false,
      responseBodiesRecorded: false,
      secretsOrTokensRecorded: false,
      cleanupRequired: true,
    },
  };
  assertProductionDocumentAnalysisEvidence(validRun, { buildSha });
  assert.throws(
    () => assertProductionDocumentAnalysisEvidence({ ...validRun, checks: validRun.checks.slice(1) }, { buildSha }),
    /checks are incomplete/,
  );
  assert.throws(
    () => assertProductionDocumentAnalysisEvidence({ ...validRun, documentId: documentId }, { buildSha }),
    /forbidden value/,
  );

  const validCleanup = {
    schemaVersion: 1,
    kind: DOCUMENT_E2E_CLEANUP_KIND,
    result: "pass",
    release: "v1",
    buildSha,
    cleanupState: "clean",
    checks: [...DOCUMENT_E2E_CLEANUP_CHECKS],
    objectsDeleted: 2,
    d1StatementsApplied: 20,
    workflowTerminationRequired: false,
    workflowTerminalState: "complete",
    fixtureReachedVerifiedState: true,
    productionBoundary: { liveAuthAccountPreserved: true, sensitiveValuesRecorded: false },
  };
  assertProductionDocumentAnalysisCleanupEvidence(validCleanup, { buildSha });
  assert.throws(
    () => assertProductionDocumentAnalysisCleanupEvidence({ ...validCleanup, objectsDeleted: 1 }, { buildSha }),
    /did not delete exactly two objects/,
  );
});

test("production workflow runs E2E after live smoke, always cleans it, and gates alias cutover", async () => {
  const workflow = await readFile(new URL("../.github/workflows/deploy-cloudflare-production.yml", import.meta.url), "utf8");
  const liveFlow = workflow.indexOf("id: live_auth_flow");
  const mailCleanup = workflow.indexOf("id: live_auth_route_cleanup");
  const e2e = workflow.indexOf("id: document_analysis_e2e");
  const cleanup = workflow.indexOf("id: document_analysis_cleanup");
  const quiescence = workflow.indexOf("id: live_auth_quiescence");
  assert.ok(liveFlow >= 0 && liveFlow < mailCleanup && mailCleanup < e2e && e2e < cleanup && cleanup < quiescence);
  assert.match(workflow, /id: document_analysis_cleanup[\s\S]*?if: \$\{\{ always\(\) && steps\.live_auth_flow\.outcome == 'success' \}\}/);
  assert.match(workflow, /id: document_analysis_recovery[\s\S]*?verify-production-document-analysis-e2e\.mjs recover/);
  assert.equal((workflow.match(/assertProductionDocumentAnalysisEvidence/g) || []).length, 4);
  assert.equal((workflow.match(/assertProductionDocumentAnalysisCleanupEvidence/g) || []).length, 4);
  assert.match(workflow, /documentAnalysisCleanupEvidence\.fixtureReachedVerifiedState !== true/);
});
