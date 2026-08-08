import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  defaultV122ProtectionInterviewInput,
  normalizeV122ProtectionInterviewInput,
  parseV122ProtectionInterviewInput,
  protectionInterviewApplies,
  protectionInterviewShouldLead,
  stepsForV122ProtectionInterview,
  v122ProtectionInterviewSummary,
} from "../lib/v122-protection-interview.ts";

function input(overrides = {}) {
  const base = defaultV122ProtectionInterviewInput("pl");
  return normalizeV122ProtectionInterviewInput({
    ...base,
    ...overrides,
    answers: { ...base.answers, ...(overrides.answers ?? {}) },
  });
}

test("the protection interview is one question per step with conditional sensitive branches", () => {
  const base = input();
  const baseSteps = stepsForV122ProtectionInterview(base);
  assert.equal(baseSteps.includes("interview_date"), false);
  assert.equal(baseSteps.includes("detention_torture_details"), false);
  assert.equal(baseSteps.includes("omissions_contradictions"), false);

  const branched = input({ answers: {
    interviewStatus: "scheduled",
    detentionTorture: "yes",
    priorStatements: "both",
  } });
  const branchedSteps = stepsForV122ProtectionInterview(branched);
  assert.equal(branchedSteps.includes("interview_date"), true);
  assert.equal(branchedSteps.includes("detention_torture_details"), true);
  assert.equal(branchedSteps.includes("omissions_contradictions"), true);
  assert.equal(new Set(branchedSteps).size, branchedSteps.length);
});

test("leaving a branch clears hidden sensitive answers instead of retaining stale facts", () => {
  const normalized = input({ answers: {
    interviewStatus: "not_scheduled",
    interviewDate: "2026-09-01",
    detentionTorture: "no",
    detentionTortureDetails: "hidden detail",
    priorStatements: "none",
    omissionsContradictions: "hidden explanation",
  } });
  assert.equal(normalized.answers.interviewDate, "");
  assert.equal(normalized.answers.detentionTortureDetails, "");
  assert.equal(normalized.answers.omissionsContradictions, "");
});

test("uncertainty and skipped trauma questions remain valid states", () => {
  const unknown = input({ answers: {
    safetyNow: "unknown",
    safeContact: "unknown",
    interviewStatus: "unknown",
    detentionTorture: "prefer_not_to_answer",
    priorStatements: "unknown",
  } });
  assert.equal(unknown.answers.detentionTorture, "prefer_not_to_answer");
  assert.doesNotThrow(() => parseV122ProtectionInterviewInput(unknown));
});

test("the summary records sources, gaps and reported risks without making a legal conclusion", () => {
  const summary = v122ProtectionInterviewSummary(input({ answers: {
    safetyNow: "yes",
    safeContact: "no",
    detentionTorture: "yes",
    detentionTortureDetails: "User-provided account.",
    returnRisk: "User describes a personal fear after return.",
    priorStatements: "interview",
    omissionsContradictions: "User reports an earlier omission.",
  } }));
  assert.equal(summary.sourceType, "user");
  assert.equal(summary.reviewLevel, "R3");
  assert.deepEqual(summary.riskSignals.sort(), [
    "detention_or_torture_reported",
    "immediate_danger_reported",
    "prior_statement_issue_reported",
    "return_risk_reported",
    "unsafe_contact_reported",
  ]);
  assert.ok(summary.missingKeys.includes("preferredLanguage"));
  assert.doesNotMatch(JSON.stringify(summary), /refugee_status_granted|credible|legal_outcome/);
});

test("the route is recommended only for the approved protection stages and never above urgent safety", () => {
  const before = {
    applicationStatus: "accepted",
    protectionStage: "before_interview",
    location: "at_liberty",
    urgentFlags: [],
  };
  assert.equal(protectionInterviewApplies(before), true);
  assert.equal(protectionInterviewShouldLead(before, "upload_all_documents"), true);
  assert.equal(protectionInterviewShouldLead({ ...before, location: "detained" }, "upload_all_documents"), false);
  assert.equal(protectionInterviewShouldLead({ ...before, urgentFlags: ["urgent_medical"] }, "emergency_help"), false);
  assert.equal(protectionInterviewApplies({ ...before, applicationStatus: "not_applied" }), false);
  assert.equal(protectionInterviewApplies({ ...before, protectionStage: "negative_decision" }), false);
});

test("the parser rejects unrecognised fields, non-string answers and invalid dates", () => {
  const base = defaultV122ProtectionInterviewInput("pl");
  assert.throws(() => parseV122ProtectionInterviewInput({
    ...base,
    answers: { ...base.answers, injectedProfileId: "other-profile" },
  }), /nieznane pole/i);
  assert.throws(() => parseV122ProtectionInterviewInput({
    ...base,
    answers: { ...base.answers, storyOverview: { nested: true } },
  }), /format/i);
  assert.throws(() => parseV122ProtectionInterviewInput({
    ...base,
    answers: { ...base.answers, safetyNow: "definitely" },
  }), /nieprawidłową odpowiedź/i);
  assert.throws(() => parseV122ProtectionInterviewInput({
    ...base,
    answers: { ...base.answers, interviewStatus: "scheduled", interviewDate: "2026-02-30" },
  }), /datę/i);
});

test("persistence is profile-scoped, idempotent and never trusts client identity", async () => {
  const persistence = await readFile(new URL("../db/v122-protection-interview.ts", import.meta.url), "utf8");
  const route = await readFile(new URL("../app/api/portal/v122/protection-interview/route.ts", import.meta.url), "utf8");
  const component = await readFile(new URL("../app/konto/V122ProtectionInterview.tsx", import.meta.url), "utf8");
  const workspace = await readFile(new URL("../app/konto/V118Workspace.tsx", import.meta.url), "utf8");

  assert.match(persistence, /dashboard\.account\.mode !== "self"/);
  assert.match(persistence, /workspace\.profileId/);
  assert.match(persistence, /UNIQUE \(account_id, profile_id\)/);
  assert.match(persistence, /ON CONFLICT\(account_id, profile_id\) DO UPDATE/);
  assert.match(persistence, /problem_key = 'interview_or_summons'/);
  assert.match(persistence, /source_id = \?/);
  assert.match(persistence, /review_level, verification_status/);
  assert.match(persistence, /'R3', 'unverified'/);
  assert.match(route, /getPortalUser/);
  assert.match(route, /sameOrigin/);
  assert.doesNotMatch(route, /profileId\s*=\s*payload|accountId\s*=\s*payload|searchParams/);
  assert.match(component, /\/api\/portal\/v122\/protection-interview/);
  assert.match(component, /dir=\{localeMeta\.direction\}/);
  assert.match(workspace, /\/konto\/przygotowanie-do-wywiadu/);
  assert.doesNotMatch(workspace, /key === "prepare_interview"\) return "\/navigator"/);
});
