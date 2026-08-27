import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("self account reuses one context, gates first, then loads workspace state in parallel", async () => {
  const [page, portal, intake, documents, lifeToLaw] = await Promise.all([
    read("../app/konto/page.tsx"),
    read("../db/portal.ts"),
    read("../db/intake-r1.ts"),
    read("../db/intake-documents.ts"),
    read("../db/life-to-law.ts"),
  ]);

  assert.match(page, /accountContext = await ensureAccount\(user\)/);
  assert.match(page, /\[locale, intake\] = await Promise\.all/);
  assert.match(page, /getIntakeR1State\(user, accountContext\.account\)/);
  assert.match(page, /if \(intake\.status !== "documents"\) redirect\("\/onboarding"\)/);
  assert.match(page, /const \[documents, lifeToLaw\] = await Promise\.all/);
  assert.match(page, /getIntakeDocumentState\(user, accountContext\.account\)/);
  assert.match(page, /getLifeToLawState\(user, accountContext\.account\)/);
  assert.match(portal, /preparedAccount \?\? await ensureAccount\(user\)/);
  assert.doesNotMatch(intake, /getDashboard/);
  assert.match(intake, /preparedAccount \?\? \(await ensureAccount\(user\)\)\.account/);
  assert.match(documents, /assertIntakeWorkspace\(user, preparedAccount\)/);
  assert.doesNotMatch(lifeToLaw, /getDashboard/);
  assert.ok(
    page.indexOf('redirect("/onboarding")') < page.indexOf("getIntakeDocumentState(user, accountContext.account)"),
  );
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
