import { env } from "cloudflare:workers";
import type { PortalUser } from "../lib/portal-auth";
import type { V118OnboardingInput } from "../lib/v118-case-reconstruction";
import { getDashboard, PortalActionError } from "./portal";
import { saveV118Onboarding, type V118WorkspaceState } from "./v118";

type RuntimeEnv = CloudflareEnv & { DB?: D1Database };

type ConcreteLocation = "at_liberty" | "detained";
type ConcreteProtection = "in_procedure" | "not_in_procedure";

function database() {
  const db = (env as RuntimeEnv).DB;
  if (!db) throw new PortalActionError("Baza AzylGo jest chwilowo niedostępna.", 503);
  return db;
}

function isConcreteLocation(value: string): value is ConcreteLocation {
  return value === "at_liberty" || value === "detained";
}

function isConcreteProtection(value: string): value is ConcreteProtection {
  return value === "in_procedure" || value === "not_in_procedure";
}

async function recordCurrentContext(user: PortalUser, state: V118WorkspaceState) {
  if (!state.profileId) return;
  const dashboard = await getDashboard(user);
  const profile = dashboard.profiles.find((item) => item.id === state.profileId);
  if (!profile
    || !isConcreteLocation(profile.currentLocation)
    || !isConcreteProtection(profile.protectionStatus)) return;

  const db = database();
  const latest = await db.prepare(
    `SELECT current_location, protection_status
     FROM profile_context_history
     WHERE profile_id = ?
     ORDER BY created_at DESC, rowid DESC LIMIT 1`,
  ).bind(profile.id).first<{
    current_location: ConcreteLocation;
    protection_status: ConcreteProtection;
  }>();
  if (latest?.current_location === profile.currentLocation
    && latest.protection_status === profile.protectionStatus) return;

  await db.batch([
    db.prepare(
      `INSERT INTO profile_context_history
        (id, profile_id, current_location, protection_status, source, changed_by_account_id)
       VALUES (?, ?, ?, ?, 'onboarding', ?)`,
    ).bind(
      crypto.randomUUID(), profile.id, profile.currentLocation,
      profile.protectionStatus, dashboard.account.id,
    ),
    db.prepare(
      `INSERT INTO v118_audit_events
        (id, account_id, profile_id, action, object_id, metadata_json)
       VALUES (?, ?, ?, 'v118.context_history_recorded', ?, ?)`,
    ).bind(
      crypto.randomUUID(), dashboard.account.id, profile.id, profile.id,
      JSON.stringify({
        currentLocation: profile.currentLocation,
        protectionStatus: profile.protectionStatus,
        source: "onboarding",
      }),
    ),
  ]);
}

export async function saveV118OnboardingWithHistory(
  user: PortalUser,
  input: V118OnboardingInput,
  complete: boolean,
) {
  const state = await saveV118Onboarding(user, input, complete);
  await recordCurrentContext(user, state);
  return state;
}
