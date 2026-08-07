import { env } from "cloudflare:workers";
import type { PortalUser } from "../lib/portal-auth";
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

function database() {
  const db = (env as RuntimeEnv).DB;
  if (!db) throw new PortalActionError("Baza AzylGo jest chwilowo niedostępna.", 503);
  return db;
}

async function ensureRepresentativeOnboardingSchema(db: D1Database) {
  await ensureV118Schema(db);
  await db.prepare(`CREATE TABLE IF NOT EXISTS v118_representative_configurations (
    account_id TEXT PRIMARY KEY,
    profile_kind TEXT NOT NULL CHECK (profile_kind IN ('ordinary_helper','authorized_representative','lawyer')),
    verification_status TEXT NOT NULL DEFAULT 'self_declared'
      CHECK (verification_status IN ('self_declared','verified','suspended')),
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (account_id) REFERENCES accounts(id)
  )`).run();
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

export async function configureV118Registration(
  user: PortalUser,
  role: V118RegistrationRole,
  helperKind: V118HelperKind,
) {
  const kind = profileKind(role, helperKind);
  await addSelfServiceRole(user, role);
  const dashboard = await getDashboard(user);
  const db = database();
  await ensureRepresentativeOnboardingSchema(db);

  if (kind) {
    await db.batch([
      db.prepare(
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
      ).bind(dashboard.account.id, kind),
      db.prepare(
        `INSERT INTO v118_audit_events
          (id, account_id, profile_id, action, object_id, metadata_json)
         VALUES (?, ?, NULL, 'v118.representative_onboarding_configured', ?, ?)`,
      ).bind(
        crypto.randomUUID(),
        dashboard.account.id,
        dashboard.account.id,
        JSON.stringify({ profileKind: kind, verificationStatus: "self_declared" }),
      ),
    ]);
  }

  return getDashboard(user);
}
