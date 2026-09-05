import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import test from "node:test";
import {
  STAFF_NAVIGATION,
  hasAnyCapability,
  isCurrentStaffRoute,
  visibleStaffNavigation,
} from "../staff/lib/navigation.ts";
import { buildStaffViewModel, staffViewHasData } from "../staff/lib/view-model.ts";

const file = (path) => new URL(path, import.meta.url);
const read = (path) => readFile(file(path), "utf8");

const EXPECTED = [
  ["overview", "/", ["/api/v2/internal/health", "/api/v2/internal/queues"]],
  ["reviews", "/reviews", ["/api/v2/work/reviews"]],
  ["dossiers", "/dossiers", ["/api/v2/work/assignments"]],
  ["staff", "/staff", ["/api/v2/internal/staff", "/api/v2/internal/assignments", "/api/v2/internal/assignable-dossiers", "/api/v2/internal/jit", "/api/v2/internal/four-eye/actions"]],
  ["organizations", "/organizations", ["/api/v2/internal/organizations", "/api/v2/internal/four-eye/actions"]],
  ["privacyDeletions", "/privacy/deletions", ["/api/v2/internal/privacy/deletions", "/api/v2/internal/four-eye/actions"]],
  ["audit", "/audit", ["/api/v2/internal/audit"]],
  ["governance", "/governance", ["/api/v2/internal/governance", "/api/v2/internal/four-eye/actions"]],
  ["aiRuntime", "/ai-runtime", ["/api/v2/internal/ai-runtime", "/api/v2/internal/four-eye/actions"]],
  ["localization", "/localization", ["/api/v2/internal/localization", "/api/v2/internal/four-eye/actions"]],
];

test("staff app ships the exact Access-protected route and API information architecture", async () => {
  assert.deepEqual(STAFF_NAVIGATION.map(({ key, href, endpoints }) => [key, href, [...endpoints]]), EXPECTED);
  for (const [, href] of EXPECTED) {
    const page = href === "/" ? "../staff/app/page.tsx" : `../staff/app${href}/page.tsx`;
    await access(file(page));
  }
  await access(file("../staff/app/api/v2/internal/[...resource]/route.ts"));
  await access(file("../staff/app/api/v2/work/[...resource]/route.ts"));

  const [internalAdapter, workAdapter] = await Promise.all([
    read("../staff/app/api/v2/internal/[...resource]/route.ts"),
    read("../staff/app/api/v2/work/[...resource]/route.ts"),
  ]);
  assert.match(internalAdapter, /app\/api\/v2\/internal\/\[\.\.\.resource\]\/route/);
  assert.match(workAdapter, /app\/api\/v2\/work\/\[\.\.\.resource\]\/route/);
});

test("staff navigation derives visibility from explicit capabilities, never role names", () => {
  assert.equal(hasAnyCapability(new Set(["operations.manage"]), ["operations.manage"]), true);
  assert.equal(hasAnyCapability(new Set(["superadmin"]), ["operations.manage"]), false);
  assert.deepEqual(
    visibleStaffNavigation(new Set(["dossier.read", "audit.read"])).map((item) => item.key),
    ["dossiers", "audit"],
  );
  assert.deepEqual(visibleStaffNavigation(new Set(["draft.review"])).map((item) => item.key), ["reviews"]);
  assert.equal(isCurrentStaffRoute("/privacy/deletions", "/privacy/deletions"), true);
  assert.equal(isCurrentStaffRoute("/reviews/opaque", "/reviews"), true);
  assert.equal(isCurrentStaffRoute("/staff", "/"), false);
});

test("public professional workspace remains a portal-role surface, not the staff console", async () => {
  const [professionalLayout, staffLayout, worker] = await Promise.all([
    read("../app/profesjonalista/layout.tsx"),
    read("../staff/app/layout.tsx"),
    read("../worker/staff-index.ts"),
  ]);
  assert.match(professionalLayout, /getPortalSessionUser/);
  assert.match(professionalLayout, /user\.emailVerified/);
  assert.match(professionalLayout, /EXTERNAL_PROFESSIONAL_ROLES/);
  assert.doesNotMatch(staffLayout, /getPortalUser|ensureAccount|portal-auth|EXTERNAL_PROFESSIONAL_ROLES/);
  assert.match(worker, /verifyStaffAccess/);
  assert.match(worker, /withTrustedStaffIdentity/);
  assert.match(worker, /staff\.azylgo\.pl/);
});

test("staff review queue opens the complete document-package review surface", async () => {
  const [actions, page, preview] = await Promise.all([
    read("../staff/components/StaffActions.tsx"),
    read("../staff/app/reviews/[reviewId]/page.tsx"),
    read("../staff/app/api/v2/work/reviews/[reviewId]/pages/[pageId]/preview/route.ts"),
  ]);
  assert.match(actions, /reviewBasePath="\/reviews"/);
  assert.match(page, /StaffPackageReviewScreen/);
  assert.match(preview, /app\/api\/v2\/work\/reviews\/\[reviewId\]\/pages\/\[pageId\]\/preview\/route/);
});

test("staff view model renders only bounded operational fields and does not expose raw metadata", () => {
  const view = buildStaffViewModel("audit", [{ items: [{
    id: "audit_12345678",
    action: "dossier.read",
    outcome: "allowed",
    actor_kind: "staff",
    target_kind: "document",
    metadata_json: { documentText: "must never render" },
    created_at: "2026-08-31T10:00:00.000Z",
  }] }]);
  assert.equal(staffViewHasData(view), true);
  assert.equal(view.sections[0].items[0].heading, "dossier.read");
  assert.equal(JSON.stringify(view).includes("must never render"), false);
  assert.equal(view.sections[0].items[0].fields.some((entry) => entry.key === "actor"), true);
});

test("overview uses authoritative health and queue response shapes", () => {
  const view = buildStaffViewModel("overview", [
    { status: "ok", database: "available", queues: { processing: 3, reviews: 2, incidents: 1 } },
    { processing: [{ stage: "extract", status: "queued", count: 3 }], reviews: [] },
  ]);
  assert.deepEqual(view.metrics.map(({ key, value }) => [key, value]), [
    ["database", "available"],
    ["processing", 3],
    ["reviews", 2],
    ["incidents", 1],
  ]);
  assert.equal(view.sections[0].items[0].fields.some((entry) => entry.key === "itemsCount" && entry.value === 3), true);
});
