import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  postOnboardingHierarchyLocaleRegistry,
  postOnboardingHierarchyMessages,
} from "../app/content/account-home-r2.ts";
import { AZYLGO_LOCALE_VALUES } from "../lib/azylgo-locale.ts";
import {
  getPostOnboardingState,
  POST_ONBOARDING_POLICY_BY_STATE,
  POST_ONBOARDING_STATE_IDS,
  resolvePostOnboardingPolicy,
} from "../lib/post-onboarding-hierarchy.ts";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");
const locations = ["liberty", "detention"];
const procedures = ["yes", "no", "unknown"];

test("the canonical hierarchy exhaustively preserves all six independent axis combinations", () => {
  const observed = [];
  for (const location of locations) {
    for (const protectionAccepted of procedures) {
      const input = { location, protectionAccepted };
      const state = getPostOnboardingState(input);
      const policy = resolvePostOnboardingPolicy(input);
      assert.ok(state);
      assert.ok(policy);
      observed.push(state);
      assert.equal(policy.state, `${location}:${protectionAccepted}`);
      assert.equal(policy.location, location);
      assert.equal(policy.procedure, protectionAccepted);
      assert.equal(policy.presentsLegalConclusion, false);
    }
  }

  assert.deepEqual(observed.sort(), [...POST_ONBOARDING_STATE_IDS].sort());
  assert.deepEqual(
    Object.keys(POST_ONBOARDING_POLICY_BY_STATE).sort(),
    [...POST_ONBOARDING_STATE_IDS].sort(),
  );
});

test("detention always outranks ordinary and already-started work without deciding procedure state", () => {
  for (const protectionAccepted of procedures) {
    const policy = resolvePostOnboardingPolicy(
      { location: "detention", protectionAccepted },
      { activeWorkflowCount: 4 },
    );
    assert.ok(policy);
    assert.equal(policy.procedure, protectionAccepted);
    assert.equal(policy.priority, "urgent");
    assert.equal(policy.primaryTarget, "detention");
    assert.equal(policy.primaryAction, "open-detention-safety");
    assert.equal(policy.reviewBoundary, "detention-needs-legal-review");
  }
});

test("at-liberty policy distinguishes yes, no and unknown and never converts unknown to no", () => {
  const ongoing = resolvePostOnboardingPolicy({ location: "liberty", protectionAccepted: "yes" });
  const outside = resolvePostOnboardingPolicy({ location: "liberty", protectionAccepted: "no" });
  const unknown = resolvePostOnboardingPolicy({ location: "liberty", protectionAccepted: "unknown" });
  assert.ok(ongoing && outside && unknown);
  assert.equal(ongoing.primaryTarget, "life-to-law");
  assert.equal(ongoing.primaryAction, "describe-procedure-change");
  assert.equal(outside.primaryTarget, "documents");
  assert.equal(outside.primaryAction, "verify-outside-procedure");
  assert.equal(unknown.primaryTarget, "documents");
  assert.equal(unknown.primaryAction, "verify-unknown-procedure");
  assert.notEqual(outside.state, unknown.state);
  assert.notEqual(outside.primaryAction, unknown.primaryAction);
});

test("unfinished work is resumable without suppressing a safety-first axis action", () => {
  const ongoing = resolvePostOnboardingPolicy(
    { location: "liberty", protectionAccepted: "yes" },
    { activeWorkflowCount: 1 },
  );
  assert.ok(ongoing);
  assert.equal(ongoing.primaryTarget, "life-to-law");
  assert.equal(ongoing.primaryAction, "resume-workflow");

  for (const protectionAccepted of ["no", "unknown"]) {
    const unresolved = resolvePostOnboardingPolicy(
      { location: "liberty", protectionAccepted },
      { activeWorkflowCount: 1 },
    );
    assert.ok(unresolved);
    assert.equal(unresolved.state, `liberty:${protectionAccepted}`);
    assert.equal(unresolved.primaryTarget, "documents");
  }
});

test("missing either mandatory axis has no fabricated fallback state", () => {
  assert.equal(getPostOnboardingState({ location: null, protectionAccepted: "yes" }), null);
  assert.equal(getPostOnboardingState({ location: "detention", protectionAccepted: null }), null);
  assert.equal(resolvePostOnboardingPolicy({ location: null, protectionAccepted: null }), null);
});

test("hierarchy copy explicitly covers every AzylGo locale and all six states", () => {
  assert.deepEqual(
    Object.keys(postOnboardingHierarchyLocaleRegistry).sort(),
    [...AZYLGO_LOCALE_VALUES].sort(),
  );

  for (const locale of AZYLGO_LOCALE_VALUES) {
    assert.ok(
      Object.hasOwn(postOnboardingHierarchyLocaleRegistry, locale),
      `${locale}: explicit locale mapping`,
    );
    const messages = postOnboardingHierarchyLocaleRegistry[locale];
    assert.deepEqual(
      Object.keys(messages.states).sort(),
      [...POST_ONBOARDING_STATE_IDS].sort(),
      `${locale}: all six states`,
    );

    for (const [key, value] of Object.entries(messages.actions)) {
      assert.ok(value.trim(), `${locale}:action:${key}`);
    }
    for (const [key, value] of Object.entries(messages.locationValues)) {
      assert.ok(value.trim(), `${locale}:location:${key}`);
    }
    for (const [key, value] of Object.entries(messages.procedureValues)) {
      assert.ok(value.trim(), `${locale}:procedure:${key}`);
    }
    assert.ok(messages.locationLabel.trim(), `${locale}:locationLabel`);
    assert.ok(messages.procedureLabel.trim(), `${locale}:procedureLabel`);

    for (const state of POST_ONBOARDING_STATE_IDS) {
      for (const [key, value] of Object.entries(messages.states[state])) {
        assert.ok(value.trim(), `${locale}:${state}:${key}`);
      }
    }

    for (const location of locations) {
      for (const protectionAccepted of procedures) {
        const policy = resolvePostOnboardingPolicy({ location, protectionAccepted });
        assert.ok(policy);
        const copy = postOnboardingHierarchyMessages(locale, policy);
        for (const [key, value] of Object.entries(copy)) {
          assert.ok(value.trim(), `${locale}:${policy.state}:${key}`);
        }
      }
    }
  }
});

test("every locale preserves no and unknown as independent language", () => {
  for (const locale of AZYLGO_LOCALE_VALUES) {
    const messages = postOnboardingHierarchyLocaleRegistry[locale];
    assert.notEqual(
      messages.procedureValues.no,
      messages.procedureValues.unknown,
      `${locale}: procedure value`,
    );

    for (const location of locations) {
      const outside = resolvePostOnboardingPolicy({ location, protectionAccepted: "no" });
      const unknown = resolvePostOnboardingPolicy({ location, protectionAccepted: "unknown" });
      assert.ok(outside && unknown);
      const outsideCopy = postOnboardingHierarchyMessages(locale, outside);
      const unknownCopy = postOnboardingHierarchyMessages(locale, unknown);
      const outsideLanguage = `${outsideCopy.lead} ${outsideCopy.boundary}`;
      const unknownLanguage = `${unknownCopy.lead} ${unknownCopy.boundary}`;

      assert.notEqual(outsideCopy.lead, unknownCopy.lead, `${locale}:${location}:lead`);
      assert.notEqual(outsideCopy.boundary, unknownCopy.boundary, `${locale}:${location}:boundary`);
      assert.equal(unknownCopy.procedureValue, messages.procedureValues.unknown);
      assert.ok(
        unknownLanguage.includes(messages.procedureValues.unknown),
        `${locale}:${location}: unknown wording is explicit`,
      );
      assert.ok(
        !outsideLanguage.includes(messages.procedureValues.unknown),
        `${locale}:${location}: no wording does not absorb unknown`,
      );
    }
  }
});

test("account requires completed onboarding and renders resilient new-tab actions", async () => {
  const [home, workspace, attention, lifeToLaw, storage] = await Promise.all([
    read("../app/konto/AccountHomeR2.tsx"),
    read("../app/konto/AccountWorkspaceR2.tsx"),
    read("../app/konto/SupportAttention.tsx"),
    read("../app/konto/LifeToLaw.tsx"),
    read("../db/life-to-law.ts"),
  ]);

  assert.match(workspace, /resolvePostOnboardingPolicy\(intakeState\.input/);
  assert.match(workspace, /if \(!policy\)[\s\S]*\/onboarding/);
  assert.match(home, /activeDocumentCount\(documentState\) === 0/);
  assert.match(home, /SupportAttention/);
  for (const href of ["/konto/dokumenty/nowe", "/konto/pytania", "/konto/wiadomosci", "/konto/dokumenty"]) {
    assert.match(home, new RegExp(`href="${href.replaceAll("/", "\\/")}" target="_blank" rel="noopener noreferrer"`));
  }
  assert.match(attention, /href="\/konto\/wiadomosci" target="_blank" rel="noopener noreferrer"/);
  assert.match(lifeToLaw, /target="_blank" rel="noopener noreferrer"/);
  assert.doesNotMatch(home, /onClick=|onOpenPrimary/);
  assert.doesNotMatch(home, /postOnboardingHierarchyMessages|policy\.primaryTarget|data-priority/);
  assert.doesNotMatch(home, /urgent detention branch[^\n]*button/);
  assert.match(storage, /getPostOnboardingState\(intake\.input\)[\s\S]*ONBOARDING_REQUIRED/);
  assert.match(storage, /intake\.status !== "documents"/);
  assert.match(storage, /ONBOARDING_REQUIRED[\s\S]*const seed = intakeSeed/);
});
