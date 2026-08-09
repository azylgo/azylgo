import { NextResponse } from "next/server";
import {
  decideV118ReviewForVerifiedReviewer,
  listV118ReviewQueueForVerifiedReviewer,
} from "../../../../../db/v118-review-policy";
import { PortalActionError } from "../../../../../db/portal";
import { getPortalUser } from "../../../../../lib/portal-auth";
import { isReviewUiEnabled } from "../../../../../lib/intake-r1-feature";
import { isV118Enabled } from "../../../../../lib/v118-feature";

export const dynamic = "force-dynamic";

function response(value: unknown, status = 200) {
  return NextResponse.json(value, { status, headers: { "cache-control": "private, no-store, max-age=0" } });
}

function jsonError(message: string, status = 400) {
  return response({ error: message }, status);
}

function disabled() {
  if (!isReviewUiEnabled()) return jsonError("Review UI is disabled.", 404);
  return !isV118Enabled() ? jsonError("Funkcja nie jest jeszcze włączona.", 404) : null;
}

function sameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  const fetchSite = request.headers.get("sec-fetch-site");
  return origin === new URL(request.url).origin && (!fetchSite || fetchSite === "same-origin");
}

function text(value: unknown, maxLength: number) {
  return typeof value === "string"
    ? value.trim().replace(/[\u0000-\u001F\u007F]/g, "").slice(0, maxLength)
    : "";
}

export async function GET() {
  const gate = disabled();
  if (gate) return gate;
  const user = await getPortalUser();
  if (!user) return jsonError("Zaloguj się do AzylGo.", 401);
  try {
    return response(await listV118ReviewQueueForVerifiedReviewer(user));
  } catch (error) {
    if (error instanceof PortalActionError) return jsonError(error.message, error.status);
    console.error(JSON.stringify({ message: "v118.review_queue_failed" }));
    return jsonError("Nie udało się otworzyć kolejki sprawdzenia.", 503);
  }
}

export async function POST(request: Request) {
  const gate = disabled();
  if (gate) return gate;
  if (!sameOrigin(request)) return jsonError("Odrzucono żądanie spoza AzylGo.", 403);
  const user = await getPortalUser();
  if (!user) return jsonError("Zaloguj się do AzylGo.", 401);
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    return jsonError("Nieprawidłowy format żądania.", 415);
  }
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (Number.isFinite(declared) && declared > 16_000) return jsonError("Żądanie jest zbyt duże.", 413);
  try {
    const payload: unknown = await request.json();
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) return jsonError("Nieprawidłowe dane.");
    const record = payload as Record<string, unknown>;
    const reviewId = text(record.reviewId, 64);
    const decision = text(record.decision, 16);
    const note = text(record.note, 1000);
    if (!/^[a-zA-Z0-9-]{8,64}$/.test(reviewId) || (decision !== "confirmed" && decision !== "rejected")) {
      return jsonError("Nieprawidłowa decyzja sprawdzającego.");
    }
    await decideV118ReviewForVerifiedReviewer(user, reviewId, decision, note);
    return response(await listV118ReviewQueueForVerifiedReviewer(user));
  } catch (error) {
    if (error instanceof PortalActionError) return jsonError(error.message, error.status);
    console.error(JSON.stringify({ message: "v118.review_decision_failed" }));
    return jsonError("Nie udało się zapisać decyzji. Spróbuj ponownie.", 503);
  }
}
