import { env } from "cloudflare:workers";
import type { PortalUser } from "../lib/portal-auth";
import {
  isV118Locale,
  type V118Locale,
} from "../lib/v118-locale";
import {
  ensureAccount,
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
  const { account } = await ensureAccount(user);
  const db = database();
  await ensureV118RegistrationSchema(db);

  const selfServiceRoles = "'applicant', 'helper', 'volunteer', 'lawyer'";
  const exactRolePredicate = `
    EXISTS (
      SELECT 1 FROM account_roles selected_role
      WHERE selected_role.account_id = ?
        AND selected_role.source = 'self'
        AND selected_role.role = ?
    )
    AND NOT EXISTS (
      SELECT 1 FROM account_roles conflicting_role
      WHERE conflicting_role.account_id = ?
        AND conflicting_role.source = 'self'
        AND conflicting_role.role IN (${selfServiceRoles})
        AND conflicting_role.role <> ?
    )`;
  const exactRoleBindings = [account.id, role, account.id, role] as const;
  const exactConfigurationPredicate = kind
    ? `EXISTS (
        SELECT 1 FROM v118_representative_configurations selected_configuration
        WHERE selected_configuration.account_id = ?
          AND selected_configuration.profile_kind = ?
      )`
    : `NOT EXISTS (
        SELECT 1 FROM v118_representative_configurations selected_configuration
        WHERE selected_configuration.account_id = ?
      )`;
  const exactConfigurationBindings = kind
    ? [account.id, kind] as const
    : [account.id] as const;
  const exactSelectionPredicate = `(${exactRolePredicate}) AND (${exactConfigurationPredicate})`;
  const exactSelectionBindings = [
    ...exactRoleBindings,
    ...exactConfigurationBindings,
  ] as const;

  const statements: D1PreparedStatement[] = [
    db.prepare(
      `INSERT OR IGNORE INTO account_roles (id, account_id, role, source)
       SELECT ?, ?, ?, 'self'
       WHERE NOT EXISTS (
         SELECT 1 FROM account_roles existing_role
         WHERE existing_role.account_id = ?
           AND existing_role.source = 'self'
           AND existing_role.role IN (${selfServiceRoles})
       )`,
    ).bind(crypto.randomUUID(), account.id, role, account.id),
  ];
  if (kind) {
    statements.push(db.prepare(
      `INSERT INTO v118_representative_configurations
        (account_id, profile_kind, verification_status)
       SELECT ?, ?, 'self_declared'
       WHERE ${exactRolePredicate}
       ON CONFLICT(account_id) DO NOTHING`,
    ).bind(account.id, kind, ...exactRoleBindings));
  }
  statements.push(db.prepare(
    `INSERT INTO v118_account_preferences (account_id, preferred_locale)
     SELECT ?, ?
     WHERE ${exactSelectionPredicate}
     ON CONFLICT(account_id) DO NOTHING`,
  ).bind(account.id, locale, ...exactSelectionBindings));
  statements.push(db.prepare(
    `INSERT INTO audit_events
      (id, profile_id, actor_account_id, action, target_id, metadata_json)
     SELECT ?, NULL, ?, 'account.role_added', ?, ?
     WHERE ${exactSelectionPredicate}
       AND NOT EXISTS (
         SELECT 1 FROM audit_events existing_audit
         WHERE existing_audit.actor_account_id = ?
           AND existing_audit.action = 'account.role_added'
           AND existing_audit.target_id = ?
       )`,
  ).bind(
    crypto.randomUUID(),
    account.id,
    account.id,
    JSON.stringify({ role }),
    ...exactSelectionBindings,
    account.id,
    account.id,
  ));
  statements.push(db.prepare(
    `INSERT INTO v118_audit_events
      (id, account_id, profile_id, action, object_id, metadata_json)
     SELECT ?, ?, NULL, 'v118.account_configured', ?, ?
     WHERE ${exactSelectionPredicate}
       AND NOT EXISTS (
         SELECT 1 FROM v118_audit_events existing_audit
         WHERE existing_audit.account_id = ?
           AND existing_audit.action = 'v118.account_configured'
           AND existing_audit.object_id = ?
       )`,
  ).bind(
    crypto.randomUUID(),
    account.id,
    account.id,
    JSON.stringify({ role, profileKind: kind, locale }),
    ...exactSelectionBindings,
    account.id,
    account.id,
  ));
  await db.batch(statements);

  const [selectedRoles, configuration] = await Promise.all([
    db.prepare(
      `SELECT role FROM account_roles
       WHERE account_id = ?
         AND source = 'self'
         AND role IN (${selfServiceRoles})`,
    ).bind(account.id).all<{ role: V118RegistrationRole | "volunteer" }>(),
    db.prepare(
      `SELECT profile_kind, verification_status
       FROM v118_representative_configurations
       WHERE account_id = ?`,
    ).bind(account.id).first<{
      profile_kind: V118RepresentativeKind;
      verification_status: V118VerificationStatus;
    }>(),
  ]);
  const exactRoleSelected = selectedRoles.results.length === 1
    && selectedRoles.results[0]?.role === role;
  const exactConfigurationSelected = kind
    ? configuration?.profile_kind === kind
    : configuration === null;
  if (!exactRoleSelected || !exactConfigurationSelected) {
    throw new PortalActionError("Sposób korzystania z konta został już wybrany.", 409);
  }
  return { configured: true, role, helperKind, locale };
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
