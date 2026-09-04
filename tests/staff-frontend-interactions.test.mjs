import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  isStaffBlocked,
  isStaffEndpointUnavailable,
  staffCommand,
  staffGet,
} from "../staff/lib/api.ts";

function jsonResponse(body, init = {}) {
  return new Response(JSON.stringify(body), {
    status: init.status ?? 200,
    headers: { "content-type": "application/json", ...(init.headers ?? {}) },
  });
}

test("staff GET keeps credentials same-origin and only permits internal/work v2 endpoints", async () => {
  const originalFetch = globalThis.fetch;
  let captured;
  globalThis.fetch = async (input, init) => {
    captured = { input, init };
    return jsonResponse({ data: { staffId: "staff_12345678", capabilities: [] }, meta: { requestId: "req_12345678" } });
  };
  try {
    const response = await staffGet("/api/v2/internal/session");
    assert.equal(response.data.staffId, "staff_12345678");
    assert.equal(captured.input, "/api/v2/internal/session");
    assert.equal(captured.init.method, "GET");
    assert.equal(captured.init.credentials, "same-origin");
    assert.equal(captured.init.cache, "no-store");
    assert.throws(() => staffGet("/api/v2/me/dossier"), /STAFF_ENDPOINT_NOT_ALLOWED/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("staff commands always carry idempotency and revision preconditions", async () => {
  const originalFetch = globalThis.fetch;
  let captured;
  globalThis.fetch = async (input, init) => {
    captured = { input, init };
    return jsonResponse({ data: { status: "queued" }, meta: { requestId: "req_87654321", version: "rev-8" } });
  };
  try {
    await staffCommand(
      "/api/v2/internal/privacy/deletions/request_12345678",
      { action: "approve" },
      { version: "rev-7", idempotencyKey: "idem_12345678" },
    );
    const headers = new Headers(captured.init.headers);
    assert.equal(captured.init.method, "POST");
    assert.equal(headers.get("Idempotency-Key"), "idem_12345678");
    assert.equal(headers.get("If-Match"), '"rev-7"');
    assert.deepEqual(JSON.parse(captured.init.body), { action: "approve" });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("staff errors distinguish access blocks from unavailable server contracts", () => {
  assert.equal(isStaffBlocked({ status: 403 }), true);
  assert.equal(isStaffBlocked({ status: 404 }), false);
  assert.equal(isStaffEndpointUnavailable({ status: 404, code: "NOT_FOUND" }), true);
  assert.equal(isStaffEndpointUnavailable({ status: 500, code: "REQUEST_FAILED" }), false);
});

test("staff administrative controls use only reviewed v2 commands with CAS and four-eye transitions", async () => {
  const [screen, actions, navigation] = await Promise.all([
    readFile(new URL("../staff/components/StaffScreen.tsx", import.meta.url), "utf8"),
    readFile(new URL("../staff/components/StaffActions.tsx", import.meta.url), "utf8"),
    readFile(new URL("../staff/lib/navigation.ts", import.meta.url), "utf8"),
  ]);
  assert.match(screen, /<StaffActions routeKey=\{routeKey\} records=\{records\} onChanged=\{onChanged\}/);
  assert.match(screen, /current\.kind === "ready" \? current/);
  for (const endpoint of [
    "/api/v2/internal/staff/capabilities",
    "/api/v2/internal/organizations/",
    "/api/v2/internal/privacy/deletions/",
    "/api/v2/internal/governance/releases",
    "/api/v2/internal/four-eye/actions/",
    "/api/v2/internal/jit/",
  ]) {
    assert.match(actions, new RegExp(endpoint.replaceAll("/", "\\/")));
  }
  for (const action of [
    "request-change",
    "request-state-change",
    "verify-identity",
    "request-approval",
    "retry-execution",
    "approve",
    "reject",
    "execute",
  ]) {
    assert.match(actions, new RegExp(`action: "${action}"|value="${action}"`));
  }
  assert.match(actions, /staffCommand\(endpoint, body, \{ version: version\(current\), idempotencyKey \}\)/);
  assert.match(actions, /requester !== staffId/);
  assert.match(actions, /status === "identity_verified" && !approvalId/);
  assert.match(navigation, /"\/api\/v2\/internal\/four-eye\/actions"/);
  assert.doesNotMatch(actions, /\/api\/portal\//);
});

test("staff and external professional reviews claim a lease before a version-bound decision", async () => {
  const [operations, staffActions, staffScreen, professionalScreen, professionalRoute, shell] = await Promise.all([
    readFile(new URL("../shared/ui/ReviewOperations.tsx", import.meta.url), "utf8"),
    readFile(new URL("../staff/components/StaffActions.tsx", import.meta.url), "utf8"),
    readFile(new URL("../staff/components/StaffScreen.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/profesjonalista/ProfessionalReviewScreen.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/profesjonalista/ProfessionalRoute.tsx", import.meta.url), "utf8"),
    readFile(new URL("../shared/ui/WorkspaceShell.tsx", import.meta.url), "utf8"),
  ]);
  assert.match(operations, /action: "claim"/);
  assert.match(operations, /leaseToken: lease\.token/);
  assert.match(operations, /version: version\(lease\.dossierRevision\)/);
  assert.match(operations, /"approved" \| "changes_requested" \| "rejected" \| "escalated"/);
  assert.match(operations, /delete next\[reviewId\]/);
  assert.match(staffActions, /routeKey === "reviews"/);
  assert.match(staffActions, /<ReviewOperations/);
  assert.doesNotMatch(staffScreen, /"overview", "reviews", "dossiers"/);
  assert.match(professionalScreen, /cabinetGet<unknown>\("\/api\/v2\/work\/reviews"/);
  assert.match(professionalScreen, /current\.kind === "ready" \? current/);
  assert.match(professionalScreen, /<ReviewOperations/);
  assert.match(professionalRoute, /segments\[0\] === "przeglady"/);
  assert.match(shell, /\/profesjonalista\/przeglady/);
});

test("governance UI can create immutable releases, record an exact release evaluation, and request four-eye activation", async () => {
  const [forms, actions] = await Promise.all([
    readFile(new URL("../staff/components/GovernanceReleaseOperations.tsx", import.meta.url), "utf8"),
    readFile(new URL("../staff/components/StaffActions.tsx", import.meta.url), "utf8"),
  ]);
  for (const endpoint of [
    "/api/v2/internal/governance/models",
    "/api/v2/internal/governance/prompts",
    "/api/v2/internal/governance/schemas",
    "/api/v2/internal/governance/evaluations",
  ]) {
    assert.match(forms, new RegExp(endpoint.replaceAll("/", "\\/")));
  }
  for (const field of [
    "modelSha256",
    "promptSha256",
    "schemaSha256",
    "promptRevision",
    "schemaRevision",
  ]) assert.match(forms, new RegExp(field));
  assert.match(forms, /governanceActionMessages\(locale\)/);
  assert.match(actions, /<GovernanceReleaseOperations/);
  assert.match(actions, /resourceKind: entry\.resourceKind/);
  assert.match(actions, /request-state-change/);
});

test("staff administrators can assign dossiers and operate queue ownership with dossier CAS", async () => {
  const [assignments, actions, navigation] = await Promise.all([
    readFile(new URL("../staff/components/AssignmentOperations.tsx", import.meta.url), "utf8"),
    readFile(new URL("../staff/components/StaffActions.tsx", import.meta.url), "utf8"),
    readFile(new URL("../staff/lib/navigation.ts", import.meta.url), "utf8"),
  ]);
  assert.match(assignments, /"\/api\/v2\/internal\/assignments"/);
  assert.match(assignments, /dossier_revision/);
  for (const transition of ["assign", "pause", "resume", "complete", "revoke"]) {
    assert.match(assignments, new RegExp(`"${transition}"`));
  }
  assert.match(assignments, /assignmentActionMessages\(locale\)/);
  assert.match(actions, /<AssignmentOperations/);
  assert.match(navigation, /"\/api\/v2\/internal\/assignable-dossiers"/);
});
