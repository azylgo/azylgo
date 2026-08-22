import { NextResponse } from "next/server";
import {
  getV118OnboardingDraft,
  saveV118OnboardingDraft,
} from "../../../../../db/v118-onboarding-draft";
import { PortalActionError } from "../../../../../db/portal";
import { getPortalUser } from "../../../../../lib/portal-auth";
import { isV118Enabled } from "../../../../../lib/v118-feature";
import { isV118Locale } from "../../../../../lib/v118-locale";
import {
  isV118Accommodation,
  isV118ApplicationStatus,
  isV118BenefitStatus,
  isV118IdDocumentStatus,
  isV118LawyerStatus,
  isV118Location,
  isV118ProtectionStage,
  isV118UrgentFlag,
  type V118OnboardingInput,
} from "../../../../../lib/v118-case-reconstruction";
import {
  V118_BENEFIT_APPLICATION_STATUSES,
  V118_BENEFIT_PAYMENT_STATUSES,
  V118_PROFILE_IDENTIFIER_KINDS,
  V118_TRI_STATE_WITH_NA,
  normalizeV118OnboardingDraft,
  type V118OnboardingDraftInput,
} from "../../../../../lib/v118-onboarding-draft";

export const dynamic = "force-dynamic";

const MAX_REQUEST_BYTES = 64_000;

function response(value: unknown, status = 200) {
  return NextResponse.json(value, {
    status,
    headers: { "cache-control": "private, no-store, max-age=0" },
  });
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

function oneOf<T extends readonly string[]>(values: T, value: unknown): value is T[number] {
  return typeof value === "string" && values.includes(value as T[number]);
}

async function boundedJson(request: Request) {
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (Number.isFinite(declared) && declared > MAX_REQUEST_BYTES) {
    throw new PortalActionError("Żądanie jest zbyt duże.", 413);
  }
  if (!request.body) throw new PortalActionError("Brak danych.", 400);
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_REQUEST_BYTES) {
      await reader.cancel();
      throw new PortalActionError("Żądanie jest zbyt duże.", 413);
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes));
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new PortalActionError("Nieprawidłowe dane.", 400);
  }
  return parsed as Record<string, unknown>;
}

function parseInput(value: unknown): V118OnboardingDraftInput {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new PortalActionError("Nieprawidłowy formularz.", 400);
  }
  const input = value as Record<string, unknown>;
  const locale = text(input.locale, 8) || "pl";
  const location = text(input.location, 32);
  const applicationStatus = text(input.applicationStatus, 40);
  const protectionStage = text(input.protectionStage, 48);
  const accommodation = text(input.accommodation, 32);
  const benefitStatus = text(input.benefitStatus, 32);
  const lawyerStatus = text(input.lawyerStatus, 32);
  const idDocumentStatus = text(input.idDocumentStatus, 32);
  const benefitApplicationStatus = text(input.benefitApplicationStatus, 32);
  const benefitPaymentStatus = text(input.benefitPaymentStatus, 32);
  const benefitAddressChanged = text(input.benefitAddressChanged, 24);
  const benefitAuthorityNotified = text(input.benefitAuthorityNotified, 24);
  const identifierKind = text(input.identifierKind, 32);
  const urgentFlags = Array.isArray(input.urgentFlags)
    ? [...new Set(input.urgentFlags.map((flag) => text(flag, 48)).filter(isV118UrgentFlag))]
    : [];

  if (!isV118Locale(locale)
    || !isV118Location(location)
    || !isV118ApplicationStatus(applicationStatus)
    || !isV118ProtectionStage(protectionStage)
    || !isV118Accommodation(accommodation)
    || !isV118BenefitStatus(benefitStatus)
    || !isV118LawyerStatus(lawyerStatus)
    || !isV118IdDocumentStatus(idDocumentStatus)
    || !oneOf(V118_BENEFIT_APPLICATION_STATUSES, benefitApplicationStatus)
    || !oneOf(V118_BENEFIT_PAYMENT_STATUSES, benefitPaymentStatus)
    || !oneOf(V118_TRI_STATE_WITH_NA, benefitAddressChanged)
    || !oneOf(V118_TRI_STATE_WITH_NA, benefitAuthorityNotified)) {
    throw new PortalActionError("Formularz zawiera nieprawidłową odpowiedź.", 400);
  }

  const householdValue = input.householdSize;
  const householdSize = householdValue === null || householdValue === "" || householdValue === undefined
    ? null
    : Number(householdValue);
  const base: V118OnboardingInput = {
    birthDate: text(input.birthDate, 10),
    nationality: text(input.nationality, 80),
    location,
    applicationStatus,
    protectionStage,
    accommodation,
    benefitStatus,
    householdSize: Number.isInteger(householdSize) && Number(householdSize) >= 1 && Number(householdSize) <= 20
      ? Number(householdSize)
      : null,
    lawyerStatus,
    lawyerDetails: text(input.lawyerDetails, 1000),
    urgentFlags,
    idDocumentStatus,
    currentStep: text(input.currentStep, 64) || "location",
  };
  return normalizeV118OnboardingDraft({
    ...base,
    profileFullName: text(input.profileFullName, 160),
    identifierKind: oneOf(V118_PROFILE_IDENTIFIER_KINDS, identifierKind) ? identifierKind : "NONE",
    identifierValue: text(input.identifierValue, 120),
    locale,
    benefitApplicationStatus,
    benefitPaymentStatus,
    benefitLastPaymentDate: text(input.benefitLastPaymentDate, 10),
    benefitAddressChanged,
    benefitAuthorityNotified,
  });
}

function disabled() {
  return !isV118Enabled() ? jsonError("Funkcja nie jest jeszcze włączona.", 404) : null;
}

export async function GET() {
  const gate = disabled();
  if (gate) return gate;
  const user = await getPortalUser();
  if (!user) return jsonError("Zaloguj się do AzylGo.", 401);
  try {
    return response(await getV118OnboardingDraft(user));
  } catch (error) {
    if (error instanceof PortalActionError) return jsonError(error.message, error.status);
    console.error(JSON.stringify({ message: "v118.onboarding_draft_read_failed" }));
    return jsonError("Nie udało się odczytać zapisanego formularza.", 503);
  }
}

export async function POST(request: Request) {
  const gate = disabled();
  if (gate) return gate;
  if (!sameOrigin(request)) return jsonError("Odrzucono żądanie spoza AzylGo.", 403);
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    return jsonError("Nieprawidłowy format żądania.", 415);
  }
  const user = await getPortalUser();
  if (!user) return jsonError("Zaloguj się do AzylGo.", 401);
  try {
    const payload = await boundedJson(request);
    const action = text(payload.action, 24);
    if (action !== "save" && action !== "complete") return jsonError("Nieznana operacja.", 404);
    return response(await saveV118OnboardingDraft(user, parseInput(payload.input), action === "complete"));
  } catch (error) {
    if (error instanceof PortalActionError) return jsonError(error.message, error.status);
    if (error instanceof SyntaxError) return jsonError("Nie udało się odczytać danych.", 400);
    console.error(JSON.stringify({ message: "v118.onboarding_draft_write_failed" }));
    return jsonError("Nie udało się zapisać odpowiedzi. Wcześniejsze dane pozostały bez zmian.", 503);
  }
}

