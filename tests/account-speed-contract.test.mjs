import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("self account reuses one dashboard context while enforcing onboarding before the cabinet", async () => {
  const [page, portal, v118] = await Promise.all([
    read("../app/konto/page.tsx"),
    read("../db/portal.ts"),
    read("../db/v118.ts"),
  ]);

  assert.match(page, /dashboard = await getDashboard\(user\)/);
  assert.match(page, /getV118WorkspaceState\(user, dashboard\)/);
  assert.match(page, /if \(v118State\.onboardingCompleted\)/);
  assert.match(page, /<V118Onboarding initialState=\{v118State\}/);
  assert.match(page, /<CabinetShell view=\{view\}/);
  assert.match(v118, /providedDashboard \?\? await getDashboard\(user\)/);
  assert.match(portal, /export async function getDashboard/);
});

test("question screens paint the next step before awaiting the authoritative save", async () => {
  const [intakeUi, lifeUi] = await Promise.all([
    read("../app/konto/IntakeR1.tsx"),
    read("../app/konto/LifeToLaw.tsx"),
  ]);

  const intakeNext = intakeUi.match(/async function goNext\(\)[\s\S]*?\n  }/)?.[0] ?? "";
  assert.ok(intakeNext);
  assert.ok(intakeNext.indexOf("setStep(nextStep)") < intakeNext.indexOf("await saveDraft(nextStep)"));
  assert.match(intakeUi, /if \(initialState\) return;/);

  assert.doesNotMatch(lifeUi, /fetch\("\/api\/portal\/life-to-law", \{ headers/);
  assert.match(lifeUi, /const optimisticSession: LifeToLawSession/);
  assert.match(lifeUi, /saveSession\([\s\S]*?true,/);
});

test("authentication uses an in-app transition with an immediate account loading boundary", async () => {
  const [auth, loading] = await Promise.all([
    read("../app/components/AuthForm.tsx"),
    read("../app/konto/loading.tsx"),
  ]);

  assert.match(auth, /router\.replace\(returnTo\)/);
  assert.doesNotMatch(auth, /window\.location\.replace/);
  assert.doesNotMatch(auth, /fetch\("\/api\/portal\/intake"/);
  assert.match(loading, /aria-busy="true"/);
});
