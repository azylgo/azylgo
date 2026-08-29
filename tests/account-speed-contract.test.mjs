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
  assert.match(portal, /export async function findExistingPortalAccount\(user/);
  assert.match(intake, /await findExistingPortalAccount\(user\)/);
  assert.doesNotMatch(intake, /await ensureAccount\(user\)/);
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
  const intakeComponent = intakeUi.slice(intakeUi.indexOf("export default function IntakeR1"));
  assert.ok(intakeNext);
  assert.ok(intakeNext.indexOf("setStep(nextStep)") < intakeNext.indexOf("await saveDraft(nextStep)"));
  assert.match(intakeComponent, /const \[saving, setSaving\] = useState\(false\)/);
  assert.match(intakeComponent, /const \[submitting, setSubmitting\] = useState\(false\)/);
  assert.match(intakeComponent, /setInput\(\(current\) => intakeInputAfterRemoteSave\(/);
  assert.match(intakeComponent, /applyRemoteState\(nextState, false, true\)/);
  assert.match(intakeComponent, /name="givenNames"[\s\S]{0,180}disabled=\{submitting\}/);
  assert.match(intakeComponent, /name="protectionAccepted"[\s\S]{0,180}disabled=\{submitting\}/);
  assert.doesNotMatch(intakeComponent, /disabled=\{busy\}/);
  assert.doesNotMatch(intakeComponent, /action: "summary"/);
  assert.match(intakeUi, /if \(initialState\) return;/);

  assert.doesNotMatch(lifeUi, /fetch\("\/api\/portal\/life-to-law", \{ headers/);
  assert.match(lifeUi, /const optimisticSession: LifeToLawSession/);
  assert.match(lifeUi, /saveSession\([\s\S]*?true,/);
});

test("draft saves use the existing-account fast path and stay deletion-safe", async () => {
  const [portal, intake, deletionLock, accountMode] = await Promise.all([
    read("../db/portal.ts"),
    read("../db/intake-r1.ts"),
    read("../lib/account-deletion-lock.ts"),
    read("../db/v118-representative-onboarding.ts"),
  ]);

  const saveDraft = intake.slice(
    intake.indexOf("export async function saveIntakeR1Draft"),
    intake.indexOf("export async function summarizeIntakeR1Draft"),
  );
  assert.match(portal, /FROM \(SELECT \? AS auth_user_id\) requested/);
  assert.match(portal, /LEFT JOIN intake_account_deletion_locks deletion_lock/);
  assert.doesNotMatch(saveDraft, /ensureAccount/);
  assert.match(saveDraft, /NOT EXISTS \([\s\S]*intake_account_deletion_locks deletion_lock/);
  assert.ok(saveDraft.indexOf("db.batch(statements)") < saveDraft.indexOf("readState(db, accountId, keyring)"));
  assert.match(deletionLock, /activeSchemaBootstrap/);
  assert.match(deletionLock, /if \(knownTableDatabase === db\) return true/);
  assert.doesNotMatch(accountMode, /return getDashboard\(user\)/);
  assert.match(accountMode, /return \{ configured: true, role, helperKind, locale \}/);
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
