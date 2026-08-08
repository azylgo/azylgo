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
export type V118RepresentativeKind = "ordinary_helper" | "authorized_representative" | "lawyer";
export type V118VerificationStatus = "self_declared" | "verified" | "suspended";

function database() {
  const db = (env as RuntimeEnv).DB;
  if (!db) throw new PortalActionError("Baza AzylGo jest chwilowo niedostępna.", 503);
  return db;
}

export async function ensureV118RegistrationSchema(db: D1Database) {
  await ensureV118Schema(db);
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS v118_account_preferences (
      account_id TEXT PRIMARY KEY,
      preferred_locale TEXT NOT NULL DEFAULT 'pl'
        CHECK (preferred_locale IN ('pl','ru','uk','ar','fa','ps','ur')),
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (account_id) REFERENCES accounts(id)
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS v118_representative_configurations (
      account_id TEXT PRIMARY KEY,
      profile_kind TEXT NOT NULL
        CHECK (profile_kind IN ('ordinary_helper','authorized_representative','lawyer')),
      verification_status TEXT NOT NULL DEFAULT 'self_declared'
        CHECK (verification_status IN ('self_declared','verified','suspended')),
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (account_id) REFERENCES accounts(id)
    )`),
  ]);
}

function profileKind(role: V118RegistrationRole, helperKind: V118HelperKind): V118RepresentativeKind | null {
  if (role === "applicant") {
    if (helperKind !== "not_applicable") {
      throw new PortalActionError("Konto osobiste nie ma roli przedstawiciela.", 400);
    }
    return null;
  }
  if (role === "lawyer") {
    if (helperKind !== "lawyer") {
      throw new PortalActionError("Wybierz zgodny typ konta prawnika.", 400);
    }
    return "lawyer";
  }
  if (helperKind === "helper") return "ordinary_helper";
  if (helperKind === "representative") return "authorized_representative";
  throw new PortalActionError("Wybierz, w jakiej roli pomagasz.", 400);
}

export async function writeV118PreferredLocaleForAccount(
  db: D1Database,
  accountId: string,
  locale: V118Locale,
) {
  await db.prepare(
    `INSERT INTO v118_account_preferences (account_id, preferred_locale)
     VALUES (?, ?)
     ON CONFLICT(account_id) DO UPDATE SET
       preferred_locale = excluded.preferred_locale,
       updated_at = CURRENT_TIMESTAMP`,
  ).bind(accountId, locale).run();
}

export async function readV118PreferredLocaleForAccount(
  db: D1Database,
  accountId: string,
): Promise<V118Locale> {
  const row = await db.prepare(
    "SELECT preferred_locale FROM v118_account_preferences WHERE account_id = ?",
  ).bind(accountId).first<{ preferred_locale: string }>();
  return isV118Locale(row?.preferred_locale) ? row.preferred_locale : "pl";
}

async function updateExistingDraftLocale(
  db: D1Database,
  accountId: string,
  locale: V118Locale,
) {
  const row = await db.prepare(
    "SELECT payload_json FROM v118_onboarding_drafts WHERE account_id = ?",
  ).bind(accountId).first<{ payload_json: string }>();
  if (!row) return;
  let payload: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(row.payload_json);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      payload = parsed as Record<string, unknown>;
    }
  } catch {
    payload = {};
  }
  await db.prepare(
    `UPDATE v118_onboarding_drafts
     SET payload_json = ?, updated_at = CURRENT_TIMESTAMP
     WHERE account_id = ?`,
  ).bind(JSON.stringify({ ...payload, locale }), accountId).run();
}

export async function configureV118Registration(
  user: PortalUser,
  role: V118RegistrationRole,
  helperKind: V118HelperKind,
  locale: V118Locale,
) {
  if (!isV118Locale(locale)) throw new PortalActionError("Nieprawidłowy język konta.", 400);
  const kind = profileKind(role, helperKind);
  await addSelfServiceRole(user, role);
  const dashboard = await getDashboard(user);
  const db = database();
  await ensureV118RegistrationSchema(db);

  const statements: D1PreparedStatement[] = [
    db.prepare(
      `INSERT INTO v118_account_preferences (account_id, preferred_locale)
       VALUES (?, ?)
       ON CONFLICT(account_id) DO UPDATE SET
         preferred_locale = excluded.preferred_locale,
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
           WHEN v118_representative_configurations.verification_status = 'verified'
             THEN 'verified'
           WHEN v118_representative_configurations.verification_status = 'suspended'
             THEN 'suspended'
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
    JSON.stringify({ role, profileKind: kind, locale }),
  ));
  await db.batch(statements);
  return getDashboard(user);
}

export async function setV118PreferredLocale(user: PortalUser, locale: V118Locale) {
  if (!isV118Locale(locale)) throw new PortalActionError("Nieprawidłowy język konta.", 400);
  const dashboard = await getDashboard(user);
  const db = database();
  await ensureV118RegistrationSchema(db);
  await writeV118PreferredLocaleForAccount(db, dashboard.account.id, locale);
  await updateExistingDraftLocale(db, dashboard.account.id, locale);
  return { locale };
}
