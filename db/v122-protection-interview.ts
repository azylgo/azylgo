import { env } from "cloudflare:workers";
import type { PortalUser } from "../lib/portal-auth";
import {
  defaultV122ProtectionInterviewInput,
  normalizeV122ProtectionInterviewInput,
  protectionInterviewApplies,
  v122ProtectionInterviewSummary,
  type V122ProtectionInterviewAnswers,
  type V122ProtectionInterviewInput,
  type V122ProtectionInterviewSummary,
} from "../lib/v122-protection-interview";
import { getDashboard, PortalActionError, submitProfileIntake } from "./portal";
import { ensureV118Schema, getV118WorkspaceState } from "./v118";
import { getV118OnboardingDraft } from "./v118-onboarding-draft";

type RuntimeEnv = CloudflareEnv & { DB?: D1Database };

type InterviewRow = {
  id: string;
  locale: string;
  status: "draft" | "completed";
  current_step: string;
  answers_json: string;
  summary_json: string;
  case_id: string | null;
  updated_at: string;
  completed_at: string | null;
};

type CurrentObservation = {
  id: string;
  observation_key: string;
  value_json: string;
  confidence: string;
};

export type V122ProtectionInterviewState = {
  id: string | null;
  profileId: string;
  status: "draft" | "completed";
  input: V122ProtectionInterviewInput;
  summary: V122ProtectionInterviewSummary;
  caseId: string | null;
  updatedAt: string;
  completedAt: string | null;
};

function database() {
  const db = (env as RuntimeEnv).DB;
  if (!db) throw new PortalActionError("Baza AzylGo jest chwilowo niedostępna.", 503);
  return db;
}

export async function ensureV122ProtectionInterviewSchema(db: D1Database) {
  await ensureV118Schema(db);
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS v122_protection_interviews (
      id TEXT PRIMARY KEY,
      account_id TEXT NOT NULL,
      profile_id TEXT NOT NULL,
      locale TEXT NOT NULL DEFAULT 'pl' CHECK (locale IN ('pl','ru','uk','ar','fa','ps','ur')),
      status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','completed')),
      current_step TEXT NOT NULL DEFAULT 'safety_now',
      answers_json TEXT NOT NULL DEFAULT '{}',
      summary_json TEXT NOT NULL DEFAULT '{}',
      case_id TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      completed_at TEXT,
      UNIQUE (account_id, profile_id),
      UNIQUE (profile_id),
      FOREIGN KEY (account_id) REFERENCES accounts(id),
      FOREIGN KEY (profile_id) REFERENCES person_profiles(id),
      FOREIGN KEY (case_id) REFERENCES portal_cases(id)
    )`),
    db.prepare("CREATE INDEX IF NOT EXISTS v122_protection_interview_status_idx ON v122_protection_interviews(status, updated_at)"),
    db.prepare("CREATE INDEX IF NOT EXISTS v122_protection_interview_case_idx ON v122_protection_interviews(case_id, updated_at)"),
  ]);
}

async function interviewContext(user: PortalUser) {
  const dashboard = await getDashboard(user);
  if (dashboard.account.mode !== "self") {
    throw new PortalActionError("Ten wywiad dotyczy osoby prowadzącej własną sprawę.", 403);
  }
  const workspace = await getV118WorkspaceState(user, dashboard);
  if (!workspace.profileId || !workspace.onboardingCompleted) {
    throw new PortalActionError("Najpierw dokończ podstawowy onboarding profilu.", 409);
  }
  const onboardingDraft = await getV118OnboardingDraft(user);
  return {
    dashboard,
    workspace,
    profileId: workspace.profileId,
    locale: onboardingDraft.input.locale,
    applicable: protectionInterviewApplies(workspace.onboarding),
  };
}

function safeParseInput(row: InterviewRow, fallback: V122ProtectionInterviewInput) {
  try {
    const answers: unknown = JSON.parse(row.answers_json);
    return normalizeV122ProtectionInterviewInput({
      locale: row.locale as V122ProtectionInterviewInput["locale"],
      currentStep: row.current_step as V122ProtectionInterviewInput["currentStep"],
      answers: {
        ...fallback.answers,
        ...(answers && typeof answers === "object" && !Array.isArray(answers) ? answers : {}),
      } as V122ProtectionInterviewAnswers,
    });
  } catch {
    return fallback;
  }
}

function safeSummary(row: InterviewRow | null, input: V122ProtectionInterviewInput) {
  if (row?.summary_json) {
    try {
      const parsed = JSON.parse(row.summary_json) as V122ProtectionInterviewSummary;
      if (parsed && Array.isArray(parsed.answeredKeys) && Array.isArray(parsed.missingKeys)
        && Array.isArray(parsed.riskSignals) && parsed.reviewLevel === "R3") return parsed;
    } catch {
      // Fall back to a deterministic summary from the saved answers.
    }
  }
  return v122ProtectionInterviewSummary(input);
}

async function readRow(db: D1Database, accountId: string, profileId: string) {
  return db.prepare(
    `SELECT id, locale, status, current_step, answers_json, summary_json, case_id, updated_at, completed_at
     FROM v122_protection_interviews WHERE account_id = ? AND profile_id = ?`,
  ).bind(accountId, profileId).first<InterviewRow>();
}

export async function getV122ProtectionInterviewState(user: PortalUser): Promise<V122ProtectionInterviewState> {
  const context = await interviewContext(user);
  const db = database();
  await ensureV122ProtectionInterviewSchema(db);
  const fallback = defaultV122ProtectionInterviewInput(context.locale);
  const row = await readRow(db, context.dashboard.account.id, context.profileId);
  if (!context.applicable && !row) {
    throw new PortalActionError("Ten etap przygotowania nie dotyczy aktualnej sytuacji profilu.", 409);
  }
  const input = row ? safeParseInput(row, fallback) : fallback;
  return {
    id: row?.id ?? null,
    profileId: context.profileId,
    status: row?.status ?? "draft",
    input,
    summary: safeSummary(row ?? null, input),
    caseId: row?.case_id ?? null,
    updatedAt: row?.updated_at ?? "",
    completedAt: row?.completed_at ?? null,
  };
}

async function upsertInterview(
  db: D1Database,
  accountId: string,
  profileId: string,
  id: string,
  input: V122ProtectionInterviewInput,
  status: "draft" | "completed",
  summary: V122ProtectionInterviewSummary,
  caseId: string | null,
) {
  await db.prepare(
    `INSERT INTO v122_protection_interviews
      (id, account_id, profile_id, locale, status, current_step, answers_json, summary_json, case_id, completed_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, CASE WHEN ? = 'completed' THEN CURRENT_TIMESTAMP ELSE NULL END)
     ON CONFLICT(account_id, profile_id) DO UPDATE SET
       locale = excluded.locale,
       status = excluded.status,
       current_step = excluded.current_step,
       answers_json = excluded.answers_json,
       summary_json = excluded.summary_json,
       case_id = COALESCE(excluded.case_id, v122_protection_interviews.case_id),
       completed_at = CASE
         WHEN excluded.status = 'completed' THEN COALESCE(v122_protection_interviews.completed_at, CURRENT_TIMESTAMP)
         ELSE NULL
       END,
       updated_at = CURRENT_TIMESTAMP`,
  ).bind(
    id,
    accountId,
    profileId,
    input.locale,
    status,
    input.currentStep,
    JSON.stringify(input.answers),
    JSON.stringify(summary),
    caseId,
    status,
  ).run();
}

async function activeInterviewCase(db: D1Database, profileId: string) {
  const row = await db.prepare(
    `SELECT c.id
     FROM profile_problem_cases ppc
     JOIN portal_cases c ON c.id = ppc.case_id
     WHERE ppc.profile_id = ? AND ppc.problem_key = 'interview_or_summons'
       AND c.status NOT IN ('completed', 'archived')
     LIMIT 1`,
  ).bind(profileId).first<{ id: string }>();
  return row?.id ?? null;
}

async function ensureInterviewCase(user: PortalUser, db: D1Database, profileId: string) {
  const existing = await activeInterviewCase(db, profileId);
  if (existing) return existing;
  await submitProfileIntake(user, {
    profileId,
    problemKeys: ["interview_or_summons"],
    knownDeadline: null,
    notes: "Osoba rozpoczęła w AzylGo przygotowanie swojej historii do interview ochronnego.",
  });
  const created = await activeInterviewCase(db, profileId);
  if (!created) throw new PortalActionError("Nie udało się utworzyć sprawy do przygotowania interview.", 503);
  return created;
}

function observationConfidence(value: string) {
  return ["unknown", "prefer_not_to_answer"].includes(value) ? "unknown" : "medium";
}

async function syncInterviewObservations(
  db: D1Database,
  accountId: string,
  profileId: string,
  interviewId: string,
  answers: V122ProtectionInterviewAnswers,
) {
  const current = await db.prepare(
    `SELECT id, observation_key, value_json, confidence
     FROM v118_profile_observations
     WHERE profile_id = ? AND source_type = 'user' AND source_id = ? AND superseded_at IS NULL`,
  ).bind(profileId, interviewId).all<CurrentObservation>();
  const byKey = new Map(current.results.map((row) => [row.observation_key, row]));
  const statements: D1PreparedStatement[] = [];

  for (const [answerKey, value] of Object.entries(answers)) {
    const observationKey = `protection_interview.${answerKey}`;
    const previous = byKey.get(observationKey);
    if (!value) {
      if (previous) {
        statements.push(db.prepare(
          "UPDATE v118_profile_observations SET superseded_at = CURRENT_TIMESTAMP WHERE id = ? AND superseded_at IS NULL",
        ).bind(previous.id));
      }
      continue;
    }
    const valueJson = JSON.stringify(value);
    const confidence = observationConfidence(value);
    if (previous?.value_json === valueJson && previous.confidence === confidence) continue;
    if (previous) {
      statements.push(db.prepare(
        "UPDATE v118_profile_observations SET superseded_at = CURRENT_TIMESTAMP WHERE id = ? AND superseded_at IS NULL",
      ).bind(previous.id));
    }
    statements.push(db.prepare(
      `INSERT INTO v118_profile_observations
        (id, profile_id, observation_key, value_json, source_type, source_id, confidence,
         review_level, verification_status, created_by_account_id)
       VALUES (?, ?, ?, ?, 'user', ?, ?, 'R3', 'unverified', ?)`,
    ).bind(
      crypto.randomUUID(),
      profileId,
      observationKey,
      valueJson,
      interviewId,
      confidence,
      accountId,
    ));
  }
  if (statements.length) await db.batch(statements);
}

async function upsertCaseEvent(
  db: D1Database,
  accountId: string,
  caseId: string,
  summary: V122ProtectionInterviewSummary,
) {
  const title = "Historia osoby przygotowana do interview";
  const description = `Zebrano ${summary.answerCount} odpowiedzi. Materiał pozostaje roboczy, zawiera ${summary.missingKeys.length} wskazanych luk i wymaga sprawdzenia przez człowieka.`;
  const existing = await db.prepare(
    `SELECT id FROM case_events
     WHERE case_id = ? AND event_type = 'system' AND title = ? LIMIT 1`,
  ).bind(caseId, title).first<{ id: string }>();
  if (existing) {
    await db.prepare(
      `UPDATE case_events SET description = ?, occurred_at = CURRENT_TIMESTAMP
       WHERE id = ? AND case_id = ?`,
    ).bind(description, existing.id, caseId).run();
  } else {
    await db.prepare(
      `INSERT INTO case_events
        (id, case_id, event_type, title, description, occurred_at, created_by_account_id)
       VALUES (?, ?, 'system', ?, ?, CURRENT_TIMESTAMP, ?)`,
    ).bind(crypto.randomUUID(), caseId, title, description, accountId).run();
  }
}

async function upsertReviewItem(
  db: D1Database,
  accountId: string,
  profileId: string,
  interviewId: string,
  caseId: string,
  summary: V122ProtectionInterviewSummary,
  locale: string,
) {
  const payload = JSON.stringify({
    interviewId,
    caseId,
    locale,
    answerCount: summary.answerCount,
    missingKeys: summary.missingKeys,
    riskSignals: summary.riskSignals,
    sourceType: summary.sourceType,
    reviewLevel: summary.reviewLevel,
  });
  await db.prepare(
    `INSERT INTO v118_review_items
      (id, profile_id, source_key, kind, review_level, status, payload_json, created_by_account_id)
     VALUES (?, ?, 'v122.protection_interview', 'protection_interview', 'R3', 'pending', ?, ?)
     ON CONFLICT(profile_id, source_key) DO UPDATE SET
       review_level = 'R3',
       status = CASE
         WHEN v118_review_items.payload_json = excluded.payload_json
           AND v118_review_items.status IN ('confirmed', 'rejected')
           THEN v118_review_items.status
         ELSE 'pending'
       END,
       payload_json = excluded.payload_json,
       decision_note = CASE
         WHEN v118_review_items.payload_json = excluded.payload_json
           THEN v118_review_items.decision_note
         ELSE ''
       END,
       reviewed_by_account_id = CASE
         WHEN v118_review_items.payload_json = excluded.payload_json
           THEN v118_review_items.reviewed_by_account_id
         ELSE NULL
       END,
       reviewed_at = CASE
         WHEN v118_review_items.payload_json = excluded.payload_json
           THEN v118_review_items.reviewed_at
         ELSE NULL
       END,
       updated_at = CURRENT_TIMESTAMP`,
  ).bind(crypto.randomUUID(), profileId, payload, accountId).run();
}

export async function saveV122ProtectionInterview(
  user: PortalUser,
  inputValue: V122ProtectionInterviewInput,
  complete: boolean,
): Promise<V122ProtectionInterviewState> {
  const context = await interviewContext(user);
  const db = database();
  await ensureV122ProtectionInterviewSchema(db);
  const input = normalizeV122ProtectionInterviewInput(inputValue);
  const summary = v122ProtectionInterviewSummary(input);
  const existing = await readRow(db, context.dashboard.account.id, context.profileId);
  if (!context.applicable && !existing) {
    throw new PortalActionError("Ten etap przygotowania nie dotyczy aktualnej sytuacji profilu.", 409);
  }
  const interviewId = existing?.id ?? crypto.randomUUID();

  await upsertInterview(
    db,
    context.dashboard.account.id,
    context.profileId,
    interviewId,
    input,
    "draft",
    summary,
    existing?.case_id ?? null,
  );

  if (complete) {
    const caseId = await ensureInterviewCase(user, db, context.profileId);
    await syncInterviewObservations(
      db,
      context.dashboard.account.id,
      context.profileId,
      interviewId,
      input.answers,
    );
    await upsertReviewItem(
      db,
      context.dashboard.account.id,
      context.profileId,
      interviewId,
      caseId,
      summary,
      input.locale,
    );
    await upsertCaseEvent(db, context.dashboard.account.id, caseId, summary);
    const statements: D1PreparedStatement[] = [
      db.prepare(
        `UPDATE v122_protection_interviews SET status = 'completed', case_id = ?, summary_json = ?,
         completed_at = COALESCE(completed_at, CURRENT_TIMESTAMP), updated_at = CURRENT_TIMESTAMP
         WHERE account_id = ? AND profile_id = ?`,
      ).bind(caseId, JSON.stringify(summary), context.dashboard.account.id, context.profileId),
      db.prepare("UPDATE portal_cases SET updated_at = CURRENT_TIMESTAMP WHERE id = ? AND profile_id = ?")
        .bind(caseId, context.profileId),
      db.prepare(
        `INSERT INTO v118_audit_events
          (id, account_id, profile_id, action, object_id, metadata_json)
         VALUES (?, ?, ?, 'v122.protection_interview_completed', ?, ?)`,
      ).bind(
        crypto.randomUUID(),
        context.dashboard.account.id,
        context.profileId,
        interviewId,
        JSON.stringify({
          caseId,
          answerCount: summary.answerCount,
          missingCount: summary.missingKeys.length,
          riskSignalCount: summary.riskSignals.length,
          locale: input.locale,
        }),
      ),
    ];
    if (summary.riskSignals.includes("immediate_danger_reported")
      || summary.riskSignals.includes("unsafe_contact_reported")) {
      statements.push(db.prepare(
        "UPDATE portal_cases SET priority = 'critical', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND profile_id = ?",
      ).bind(caseId, context.profileId));
    }
    await db.batch(statements);
  }

  return getV122ProtectionInterviewState(user);
}
