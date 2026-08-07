import { env } from "cloudflare:workers";
import type { PortalUser } from "../lib/portal-auth";
import {
  isV118Locale,
  type V118Locale,
} from "../lib/v118-locale";
import {
  addSelfServiceRole,
  getDashboard,
  PortalActionError,
} from "./portal";
import { ensureV118Schema } from "./v118";

type RuntimeEnv = CloudflareEnv & { DB?: D1Database };

export type V118RegistrationRole = "applicant" | "helper" | "lawyer";
export type V118HelperKind = "not_applicable" | "helper" | "representative" | "lawyer";
export type V118RepresentativeProfileKind = "ordinary_helper" | "authorized_representative" | "lawyer";
export type V118VerificationStatus = "self_declared" | "verified" | "suspended";

export type V118AccountConfiguration = {
  locale: V118Locale;
  representativeKind: V118RepresentativeProfileKind | null;
  verificationStatus: V118VerificationStatus | null;
};

function database() {
  const db = (env as RuntimeEnv).DB;
  if (!db) throw new PortalActionError("Baza AzylGo jest chwilowo niedostępna.", 503);
  return db;
}

export async function ensureV118OnboardingContractSchema(db: D1Database) {
  await ensureV118Schema(db);
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS v118_account_preferences (
      account_id TEXT PRIMARY KEY,
      preferred_locale TEXT NOT NULL DEFAULT 'pl' CHECK (preferred_locale IN ('pl','ru','uk','ar','fa','ps','ur')),
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (account_id) REFERENCES accounts(id)
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS v118_representative_configurations (
      account_id TEXT PRIMARY KEY,
      profile_kind TEXT NOT NULL CHECK (profile_kind IN ('ordinary_helper','authorized_representative','lawyer')),
      verification_status TEXT NOT NULL DEFAULT 'self_declared' CHECK (verification_status IN ('self_declared','verified','suspended')),
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (account_id) REFERENCES accounts(id)
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS v118_onboarding_money_details (
      account_id TEXT PRIMARY KEY,
      profile_id TEXT,
      application_status TEXT NOT NULL DEFAULT 'not_applicable' CHECK (application_status IN ('not_applicable','unknown','not_applied','applied')),
      payment_status TEXT NOT NULL DEFAULT 'not_applicable' CHECK (payment_status IN ('not_applicable','unknown','receiving','received_before','never_paid','stopped')),
      last_payment_date TEXT NOT NULL DEFAULT '',
      address_changed TEXT NOT NULL DEFAULT 'not_applicable' CHECK (address_changed IN ('not_applicable','unknown','yes','no')),
      address_notified TEXT NOT NULL DEFAULT 'not_applicable' CHECK (address_notified IN ('not_applicable','unknown','yes','no')),
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (account_id) REFERENCES accounts(id),
      FOREIGN KEY (profile_id) REFERENCES person_profiles(id)
    )`),
    db.prepare("CREATE INDEX IF NOT EXISTS v118_onboarding_money_profile_idx ON v118_onboarding_money_details(profile_id, updated_at)"),
  ]);
}

function representativeKind(role: V118RegistrationRole, helperKind: V118HelperKind) {
  if (role === "applicant") {
    if (helperKind !== "not_applicable") throw new PortalActionError("Konto osobiste nie ma roli przedstawiciela.", 400);
    return null;
  }
  if (role === "lawyer") {
    if (helperKind !== "lawyer") throw new PortalActionError("Wybierz zgodny typ konta prawnika.", 400);
    return "lawyer" as const;
  }
  if (helperKind === "representative") return "authorized_representative" as const;
  if (helperKind === "helper") return "ordinary_helper" as const;
  throw new PortalActionError("Wybierz, czy pomagasz zwyczajnie, czy jako upoważniony przedstawiciel.", 400);
}

async function writeLocale(db: D1Database, accountId: string, locale: V118Locale) {
  await db.prepare(
    `INSERT INTO v118_account_preferences (account_id, preferred_locale)
     VALUES (?, ?)
     ON CONFLICT(account_id) DO UPDATE SET preferred_locale = excluded.preferred_locale,
       updated_at = CURRENT_TIMESTAMP`,
  ).bind(accountId, locale).run();
}

export async function configureV118Account(
  user: PortalUser,
  role: V118RegistrationRole,
  helperKind: V118HelperKind,
  locale: V118Locale,
) {
  if (!isV118Locale(locale)) throw new PortalActionError("Nieprawidłowy język konta.", 400);
  const kind = representativeKind(role, helperKind);
  await addSelfServiceRole(user, role);
  const dashboard = await getDashboard(user);
  const db = database();
  await ensureV118OnboardingContractSchema(db);
  const statements: D1PreparedStatement[] = [
    db.prepare(
      `INSERT INTO v118_account_preferences (account_id, preferred_locale)
       VALUES (?, ?)
       ON CONFLICT(account_id) DO UPDATE SET preferred_locale = excluded.preferred_locale,
         updated_at = CURRENT_TIMESTAMP`,
    ).bind(dashboard.account.id, locale),
  ];
  if (kind) {
    statements.push(db.prepare(
      `INSERT INTO v118_representative_configurations
        (account_id, profile_kind, verification_status)
       VALUES (?, ?, 'self_declared')
       ON CONFLICT(account_id) DO UPDATE SET
         profile_kind = excluded.profile_kind,
         verification_status = CASE
           WHEN v118_representative_configurations.verification_status = 'verified' THEN 'verified'
           ELSE 'self_declared'
         END,
         updated_at = CURRENT_TIMESTAMP`,
    ).bind(dashboard.account.id, kind));
  }
  statements.push(db.prepare(
    `INSERT INTO v118_audit_events
      (id, account_id, profile_id, action, object_id, metadata_json)
     VALUES (?, ?, NULL, 'v118.account_configured', ?, ?)`,
  ).bind(
    crypto.randomUUID(),
    dashboard.account.id,
    dashboard.account.id,
    JSON.stringify({ role, helperKind: kind, locale }),
  ));
  await db.batch(statements);
  return getV118AccountConfiguration(user);
}

export async function setV118PreferredLocale(user: PortalUser, locale: V118Locale) {
  if (!isV118Locale(locale)) throw new PortalActionError("Nieprawidłowy język konta.", 400);
  const dashboard = await getDashboard(user);
  const db = database();
  await ensureV118OnboardingContractSchema(db);
  await writeLocale(db, dashboard.account.id, locale);
  return getV118AccountConfiguration(user);
}

export async function getV118AccountConfiguration(user: PortalUser): Promise<V118AccountConfiguration> {
  const dashboard = await getDashboard(user);
  const db = database();
  await ensureV118OnboardingContractSchema(db);
  const [preference, representative] = await Promise.all([
    db.prepare(
      "SELECT preferred_locale FROM v118_account_preferences WHERE account_id = ?",
    ).bind(dashboard.account.id).first<{ preferred_locale: string }>(),
    db.prepare(
      `SELECT profile_kind, verification_status
       FROM v118_representative_configurations WHERE account_id = ?`,
    ).bind(dashboard.account.id).first<{
      profile_kind: V118RepresentativeProfileKind;
      verification_status: V118VerificationStatus;
    }>(),
  ]);
  return {
    locale: isV118Locale(preference?.preferred_locale) ? preference.preferred_locale : "pl",
    representativeKind: representative?.profile_kind ?? null,
    verificationStatus: representative?.verification_status ?? null,
  };
}
