import { NextResponse } from "next/server";
import { saveV118Supplemental } from "../../../../../db/v118-supplemental";
import { PortalActionError } from "../../../../../db/portal";
import { getPortalUser } from "../../../../../lib/portal-auth";
import { isV118Enabled } from "../../../../../lib/v118-feature";
import {
  isV118IntentForm,
  isV118ReturnAppeal,
  isV118YesNoUnknown,
  type V118SupplementalInput,
} from "../../../../../lib/v118-supplemental";

export const dynamic = "force-dynamic";

function response(value: unknown, status = 200) {
  return NextResponse.json(value, { status, headers: { "cache-control": "private, no-store, max-age=0" } });
}

function jsonError(message: string, status = 400) {
  return response({ error: message }, status);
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

function parseInput(value: unknown): V118SupplementalInput {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new PortalActionError("Nieprawidłowe dane.", 400);
  const record = value as Record<string, unknown>;
  const detentionLatestOrderKnown = text(record.detentionLatestOrderKnown, 16);
  const detentionOrderAvailable = text(record.detentionOrderAvailable, 16);
  const returnDecisionReported = text(record.returnDecisionReported, 16);
  const returnAppealReported = text(record.returnAppealReported, 24);
  const protectionIntentForm = text(record.protectionIntentForm, 16);
  const protectionIntentEvidence = text(record.protectionIntentEvidence, 16);
  if (!isV118YesNoUnknown(detentionLatestOrderKnown)
    || !isV118YesNoUnknown(detentionOrderAvailable)
    || !isV118YesNoUnknown(returnDecisionReported)
    || !isV118ReturnAppeal(returnAppealReported)
    || !isV118IntentForm(protectionIntentForm)
    || !isV118YesNoUnknown(protectionIntentEvidence)) {
    throw new PortalActionError("Formularz zawiera nieprawidłową odpowiedź.", 400);
  }
  return {
    profileId: text(record.profileId, 64),
    detentionCentre: text(record.detentionCentre, 200),
    detentionLatestOrderKnown,
    detentionLatestOrderDate: text(record.detentionLatestOrderDate, 10),
    detentionOrderAvailable,
    returnDecisionReported,
    returnAppealReported,
    protectionIntentDate: text(record.protectionIntentDate, 10),
    protectionIntentForm,
    protectionIntentRecipient: text(record.protectionIntentRecipient, 500),
    protectionIntentEvidence,
    additionalDetails: text(record.additionalDetails, 2000),
  };
}

export async function POST(request: Request) {
  if (!isV118Enabled()) return jsonError("Funkcja nie jest jeszcze włączona.", 404);
  if (!sameOrigin(request)) return jsonError("Odrzucono żądanie spoza AzylGo.", 403);
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    return jsonError("Nieprawidłowy format żądania.", 415);
  }
  const user = await getPortalUser();
  if (!user) return jsonError("Zaloguj się do AzylGo.", 401);
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (Number.isFinite(declared) && declared > 16_000) return jsonError("Żądanie jest zbyt duże.", 413);
  try {
    const payload: unknown = await request.json();
    return response(await saveV118Supplemental(user, parseInput(payload)));
  } catch (error) {
    if (error instanceof PortalActionError) return jsonError(error.message, error.status);
    console.error(JSON.stringify({ message: "v118.supplemental_failed" }));
    return jsonError("Nie udało się zapisać dodatkowych informacji. Wcześniejsze dane pozostały bez zmian.", 503);
  }
}
