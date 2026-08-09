import type { PortalUser } from "../lib/portal-auth";
import { isAzylGoLocale, type AzylGoLocale } from "../lib/azylgo-locale";
import { ensureAccount, portalDb } from "./portal";

const USER_PREFERENCES_SCHEMA_VERSION = 1;

let activeUserPreferencesDatabase: D1Database | null = null;
let activeUserPreferencesBootstrap: Promise<void> | null = null;

async function ensureUserPreferencesSchema() {
  const db = portalDb();
  if (activeUserPreferencesDatabase === db && activeUserPreferencesBootstrap) return activeUserPreferencesBootstrap;
  activeUserPreferencesDatabase = db;
  const bootstrap = db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS user_preferences_schema_migrations (
      version INTEGER PRIMARY KEY,
      applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS user_preferences (
      account_id TEXT PRIMARY KEY,
      locale TEXT NOT NULL
        CHECK (locale IN ('pl','en','uk','ru','be','fr','ar','fa-AF','fa-IR','ps','ur','so','am')),
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
    )`),
    db.prepare(
      "INSERT OR IGNORE INTO user_preferences_schema_migrations(version) VALUES (?)",
    ).bind(USER_PREFERENCES_SCHEMA_VERSION),
  ]).then(() => undefined);
  activeUserPreferencesBootstrap = bootstrap.catch((error) => {
    if (activeUserPreferencesDatabase === db) {
      activeUserPreferencesDatabase = null;
      activeUserPreferencesBootstrap = null;
    }
    throw error;
  });
  return activeUserPreferencesBootstrap;
}

async function selfAccountId(user: PortalUser) {
  if (!user.emailVerified) return null;
  const { account } = await ensureAccount(user);
  return account.mode === "self" ? account.id : null;
}

export async function getUserLocalePreference(user: PortalUser): Promise<AzylGoLocale | null> {
  const accountId = await selfAccountId(user);
  if (!accountId) return null;
  await ensureUserPreferencesSchema();
  const row = await portalDb().prepare(
    "SELECT locale FROM user_preferences WHERE account_id = ?",
  ).bind(accountId).first<{ locale: string }>();
  return row && isAzylGoLocale(row.locale) ? row.locale : null;
}

export async function setUserLocalePreference(user: PortalUser, locale: AzylGoLocale) {
  if (!isAzylGoLocale(locale)) throw new TypeError("Unsupported locale.");
  const accountId = await selfAccountId(user);
  if (!accountId) return false;
  await ensureUserPreferencesSchema();
  await portalDb().prepare(`INSERT INTO user_preferences (account_id, locale)
    VALUES (?, ?)
    ON CONFLICT(account_id) DO UPDATE SET
      locale = excluded.locale,
      updated_at = CURRENT_TIMESTAMP`
  ).bind(accountId, locale).run();
  return true;
}
