import { NextResponse } from "next/server";
import { startV118UploadSession } from "../../../../db/v118";
import {
  getV118WorkspaceStateWithContract,
  saveV118OnboardingWithHistory,
} from "../../../../db/v118-onboarding";
import { cleanupExpiredV118Uploads } from "../../../../db/v118-cleanup";
import {
  deleteV118ProfileDocumentSafely,
  retryV118ObjectDeletionQueue,
} from "../../../../db/v118-document-delete";
import { PortalActionError } from "../../../../db/portal";
import { getPortalUser } from "../../../../lib/portal-auth";
import { isV118Enabled } from "../../../../lib/v118-feature";
import {
  isV118Accommodation,
  isV118ApplicationStatus,
  isV118BenefitApplicationStatus,
  isV118BenefitPaymentStatus,
  isV118BenefitStatus,
  isV118IdDocumentStatus,
  isV118LawyerStatus,
  isV118Location,
  isV118ProtectionStage,
  isV118UrgentFlag,
  isV118YesNoUnknown,
  type V118OnboardingInput,
} from "../../../../lib/v118-case-reconstruction";

export const dynamic = "force-dynamic";

function response(value: unknown, status = 200) {
  return NextResponse.json(value, { status, headers: { "cache-control": "private, no-store, max-age=0" } });
}

function jsonError(message: string, status = 400) {
  return response({ error: message }, status);
}

function disabled() {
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

async function boundedJson(request: Request, maxBytes = 64_000) {
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (Number.isFinite(declared) && declared > maxBytes) throw new PortalActionError("Żądanie jest zbyt duże.", 413);
  if (!request.body) throw new PortalActionError("Brak danych.", 400);
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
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
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new PortalActionError("Nieprawidłowe dane.", 400);
  return parsed as Record<string, unknown>;
}

function parseInput(value: unknown): V118OnboardingInput {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new PortalActionError("Nieprawidłowy formularz.", 400);
  const input = value as Record<string, unknown>;
  const location = text(input.location, 32);
  const applicationStatus = text(input.applicationStatus, 40);
  const protectionStage = text(input.protectionStage, 48);
  const accommodation = text(input.accommodation, 32);
  const benefitStatus = text(input.benefitStatus, 32) || "not_applicable";
  const benefitApplicationCandidate = text(input.benefitApplicationStatus, 32);
  const benefitPaymentCandidate = text(input.benefitPaymentStatus, 32);
  const addressChangedCandidate = text(input.benefitAddressChanged, 32);
  const addressNotifiedCandidate = text(input.benefitAddressNotified, 32);
  const lawyerStatus = text(input.lawyerStatus, 32);
  const idDocumentStatus = text(input.idDocumentStatus, 32);
  const urgentFlags = Array.isArray(input.urgentFlags)
    ? [...new Set(input.urgentFlags.map((flag) => text(flag, 48)).filter(isV118UrgentFlag))]
    : [];
  if (!isV118Location(location)
    || !isV118ApplicationStatus(applicationStatus)
    || !isV118ProtectionStage(protectionStage)
    || !isV118Accommodation(accommodation)
    || !isV118BenefitStatus(benefitStatus)
    || benefitApplicationCandidate && !isV118BenefitApplicationStatus(benefitApplicationCandidate)
    || benefitPaymentCandidate && !isV118BenefitPaymentStatus(benefitPaymentCandidate)
    || addressChangedCandidate && !isV118YesNoUnknown(addressChangedCandidate)
    || addressNotifiedCandidate && !isV118YesNoUnknown(addressNotifiedCandidate)
    || !isV118LawyerStatus(lawyerStatus)
    || !isV118IdDocumentStatus(idDocumentStatus)) {
    throw new PortalActionError("Formularz zawiera nieprawidłową odpowiedź.", 400);
  }
  const householdValue = input.householdSize;
  const householdSize = householdValue === null || householdValue === "" || householdValue === undefined
    ? null
    : Number(householdValue);
  return {
    birthDate: text(input.birthDate, 10),
    nationality: text(input.nationality, 80),
    location,
    applicationStatus,
    protectionStage,
    accommodation,
    benefitStatus,
    benefitApplicationStatus: benefitApplicationCandidate && isV118BenefitApplicationStatus(benefitApplicationCandidate)
      ? benefitApplicationCandidate
      : undefined,
    benefitPaymentStatus: benefitPaymentCandidate && isV118BenefitPaymentStatus(benefitPaymentCandidate)
      ? benefitPaymentCandidate
      : undefined,
    householdSize: Number.isInteger(householdSize) ? householdSize : null,
    benefitLastPaymentDate: text(input.benefitLastPaymentDate, 10),
    benefitAddressChanged: addressChangedCandidate && isV118YesNoUnknown(addressChangedCandidate)
      ? addressChangedCandidate
      : undefined,
    benefitAddressNotified: addressNotifiedCandidate && isV118YesNoUnknown(addressNotifiedCandidate)
      ? addressNotifiedCandidate
      : undefined,
    lawyerStatus,
    lawyerDetails: text(input.lawyerDetails, 1000),
    urgentFlags,
    idDocumentStatus,
    currentStep: text(input.currentStep, 64) || "urgent",
  };
}

async function cleanupWithoutBlocking(user: NonNullable<Awaited<ReturnType<typeof getPortalUser>>>) {
  try {
    await cleanupExpiredV118Uploads(user);
    await retryV118ObjectDeletionQueue(user);
  } catch (error) {
    console.error(JSON.stringify({ message: "v118.cleanup_failed", error: error instanceof Error ? error.message : String(error) }));
  }
}

export async function GET() {
  const gate = disabled();
  if (gate) return gate;
  const user = await getPortalUser();
  if (!user) return jsonError("Zaloguj się do AzylGo.", 401);
  try {
    await cleanupWithoutBlocking(user);
    return response(await getV118WorkspaceStateWithContract(user));
  } catch (error) {
    if (error instanceof PortalActionError) return jsonError(error.message, error.status);
    console.error(JSON.stringify({ message: "v118.state_failed" }));
    return jsonError("Nie udało się odczytać sytuacji. Spróbuj ponownie.", 503);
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
    const action = text(payload.action, 48);
    if (action === "save_onboarding" || action === "complete_onboarding") {
      const state = await saveV118OnboardingWithHistory(user, parseInput(payload.input), action === "complete_onboarding");
      return response(state);
    }
    if (action === "start_upload_session") {
      const profileId = text(payload.profileId, 64);
      if (!/^[a-zA-Z0-9-]{8,64}$/.test(profileId)) return jsonError("Nieprawidłowy profil.");
      await cleanupWithoutBlocking(user);
      await startV118UploadSession(user, profileId);
      return response(await getV118WorkspaceStateWithContract(user));
    }
    if (action === "delete_document") {
      const documentId = text(payload.documentId, 64);
      if (!/^[a-zA-Z0-9-]{8,64}$/.test(documentId)) return jsonError("Nieprawidłowy dokument.");
      await deleteV118ProfileDocumentSafely(user, documentId);
      await retryV118ObjectDeletionQueue(user);
      return response(await getV118WorkspaceStateWithContract(user));
    }
    return jsonError("Nieznana operacja.", 404);
  } catch (error) {
    if (error instanceof PortalActionError) return jsonError(error.message, error.status);
    if (error instanceof SyntaxError) return jsonError("Nie udało się odczytać danych.", 400);
    console.error(JSON.stringify({ message: "v118.action_failed" }));
    return jsonError("Nie udało się zapisać zmian. Twoje wcześniejsze dane pozostały bez zmian.", 503);
  }
}
