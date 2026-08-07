import { env } from "cloudflare:workers";
import type { PortalUser } from "../lib/portal-auth";
import { getDashboard, PortalActionError } from "./portal";
import {
  decideV118ReviewWithEffects,
  listV118ReviewQueueWithPolicy,
} from "./v118-review-effects";

type RuntimeEnv = CloudflareEnv & { DB?: D1Database };

function database() {
  const db = (env as RuntimeEnv).DB;
  if (!db) throw new PortalActionError("Baza AzylGo jest chwilowo niedostępna.", 503);
  return db;
}

async function verifiedReviewerAllowed(user: PortalUser) {
  const dashboard = await getDashboard(user);
  const rows = await database().prepare(
    "SELECT role, source FROM account_roles WHERE account_id = ?",
  ).bind(dashboard.account.id).all<{ role: string; source: string }>();
  return rows.results.some((row) => row.role === "system_admin"
    || (row.source !== "self" && ["helper", "volunteer", "lawyer", "organization_staff"].includes(row.role)));
}

async function requireVerifiedReviewer(user: PortalUser) {
  if (!(await verifiedReviewerAllowed(user))) {
    throw new PortalActionError("Konto nie ma zweryfikowanych uprawnień do sprawdzania spraw.", 403);
  }
}

export async function canOpenV118Review(user: PortalUser) {
  return verifiedReviewerAllowed(user);
}

export async function listV118ReviewQueueForVerifiedReviewer(user: PortalUser) {
  await requireVerifiedReviewer(user);
  return listV118ReviewQueueWithPolicy(user);
}

export async function decideV118ReviewForVerifiedReviewer(
  user: PortalUser,
  reviewId: string,
  decision: "confirmed" | "rejected",
  note: string,
) {
  await requireVerifiedReviewer(user);
  return decideV118ReviewWithEffects(user, reviewId, decision, note);
}
