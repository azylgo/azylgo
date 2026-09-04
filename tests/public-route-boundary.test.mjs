import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { isRetiredPublicSurfacePath } from "../lib/public-route-boundary.ts";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("apex rejects retired staff and reviewer paths before dynamic app routing", async () => {
  for (const pathname of [
    "/admin",
    "/admin/",
    "/admin/users",
    "/%61dmin",
    "/konto/review",
    "/konto/review/opaque",
    "/konto/%72eview",
    "/api/portal/v118/review",
    "/api/portal/v118/review/opaque",
  ]) {
    assert.equal(isRetiredPublicSurfacePath(pathname), true, pathname);
  }

  for (const pathname of [
    "/konto",
    "/konto/reviews",
    "/profesjonalista/reviews",
    "/api/v2/work/reviews",
    "/administrator",
  ]) {
    assert.equal(isRetiredPublicSurfacePath(pathname), false, pathname);
  }

  const [worker, catchAll, cabinetRoute] = await Promise.all([
    read("../worker/index.ts"),
    read("../app/konto/[...section]/page.tsx"),
    read("../app/konto/CabinetRoute.tsx"),
  ]);
  const guard = worker.indexOf("if (isRetiredPublicSurfacePath(url.pathname))");
  const router = worker.indexOf("const response = await handler.fetch(request, env, ctx)");
  assert.ok(guard >= 0 && router > guard, "retired paths must stop before Vinext runs layouts");
  assert.match(catchAll, /ApplicantCabinetRoute segments=\{section\}/);
  assert.match(cabinetRoute, /if \(!spec\) notFound\(\)/);
});

test("page layouts can identify unverified sessions without weakening API authorization", async () => {
  const [auth, applicant, professional, onboarding, principal] = await Promise.all([
    read("../lib/portal-auth.ts"),
    read("../app/konto/layout.tsx"),
    read("../app/profesjonalista/layout.tsx"),
    read("../app/onboarding/page.tsx"),
    read("../lib/server/authorization/principal.ts"),
  ]);

  assert.match(auth, /getPortalSessionUser[\s\S]*resolvePortalSessionUser\(false\)/);
  assert.match(auth, /getPortalUser[\s\S]*resolvePortalSessionUser\(true\)/);
  for (const page of [applicant, professional, onboarding]) {
    assert.match(page, /getPortalSessionUser\(\)/);
    assert.match(page, /!user\.emailVerified/);
    assert.match(page, /potwierdz-email/);
    assert.doesNotMatch(page, /getPortalUser\(\)/);
  }
  assert.match(principal, /const user = await getPortalUser\(\)/);
  assert.doesNotMatch(principal, /getPortalSessionUser/);
});
