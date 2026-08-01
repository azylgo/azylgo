import { NextResponse } from "next/server";
import {
  addEmailAccess,
  addRepresentativeByCode,
  createPortalCase,
  createPersonProfile,
  getDashboard,
  PortalActionError,
  revokeAccess,
  rotateAccountCode,
} from "../../../db/portal";
import { getPortalUser } from "../../../lib/portal-auth";

export const dynamic = "force-dynamic";

const IDENTIFIER_KINDS = new Set(["TZTC", "DPU", "SYSTEM", "OTHER"]);
const PROCEDURE_STAGES = new Set(["application", "pending", "centre", "detention", "refusal", "appeal", "closed", "unknown"]);
const CASE_TYPES = new Set(["payments", "negative_decision", "detention", "complex", "correspondence", "documents", "housing", "other"]);
const CASE_PRIORITIES = new Set(["critical", "urgent", "normal", "low"]);

function jsonError(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status });
}

function isSameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  const fetchSite = request.headers.get("sec-fetch-site");
  return origin === new URL(request.url).origin && (!fetchSite || fetchSite === "same-origin");
}

function text(value: unknown, maxLength: number) {
  if (typeof value !== "string") return "";
  return value.trim().replace(/[\u0000-\u001F\u007F]/g, "").slice(0, maxLength);
}

function validDate(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  const today = new Date();
  const todayUtc = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  return year >= 1900
    && parsed.getUTCFullYear() === year
    && parsed.getUTCMonth() === month - 1
    && parsed.getUTCDate() === day
    && parsed.getTime() <= todayUtc;
}

function validCaseDate(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return year >= 1900 && year <= 2200
    && parsed.getUTCFullYear() === year
    && parsed.getUTCMonth() === month - 1
    && parsed.getUTCDate() === day;
}

function validEmail(value: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) && value.length <= 254;
}

async function currentUser() {
  return getPortalUser();
}

export async function GET() {
  const user = await currentUser();
  if (!user) return jsonError("Zaloguj się w bezpiecznej wersji pilotażowej.", 401);
  try {
    return NextResponse.json(await getDashboard(user));
  } catch (error) {
    console.error("portal.dashboard", error);
    return jsonError("Panel jest chwilowo niedostępny. Spróbuj ponownie później.", 503);
  }
}

export async function POST(request: Request) {
  if (!isSameOrigin(request)) return jsonError("Odrzucono żądanie spoza AzylGo.", 403);
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    return jsonError("Nieprawidłowy format żądania.", 415);
  }
  const user = await currentUser();
  if (!user) return jsonError("Zaloguj się w bezpiecznej wersji pilotażowej.", 401);

  let payload: Record<string, unknown>;
  try {
    payload = await request.json() as Record<string, unknown>;
  } catch {
    return jsonError("Nie udało się odczytać danych.");
  }

  const action = text(payload.action, 40);
  try {
    if (action === "create_profile") {
      const fullName = text(payload.fullName, 140);
      const birthDate = text(payload.birthDate, 10);
      const nationality = text(payload.nationality, 80);
      const identifierKind = text(payload.identifierKind, 16).toUpperCase();
      const identifierValue = text(payload.identifierValue, 80);
      const procedureStage = text(payload.procedureStage, 30);
      if (!fullName || !validDate(birthDate) || !nationality || !IDENTIFIER_KINDS.has(identifierKind) || !identifierValue || !PROCEDURE_STAGES.has(procedureStage)) {
        return jsonError("Uzupełnij poprawnie wszystkie dane profilu.");
      }
      await createPersonProfile(user, { fullName, birthDate, nationality, identifierKind, identifierValue, procedureStage });
    } else if (action === "create_case") {
      const profileId = text(payload.profileId, 64);
      const caseType = text(payload.caseType, 30);
      const title = text(payload.title, 180);
      const priority = text(payload.priority, 16);
      const deadlineDate = text(payload.deadlineDate, 10);
      const deadlineBasis = text(payload.deadlineBasis, 240);
      const institution = text(payload.institution, 160);
      const caseNumber = text(payload.caseNumber, 100);
      const summary = text(payload.summary, 3000);
      if (!profileId || !CASE_TYPES.has(caseType) || !title || !CASE_PRIORITIES.has(priority) || (deadlineDate && !validCaseDate(deadlineDate))) {
        return jsonError("Uzupełnij poprawnie dane sprawy i termin.");
      }
      await createPortalCase(user, { profileId, caseType, title, priority, deadlineDate: deadlineDate || null, deadlineBasis, institution, caseNumber, summary });
    } else if (action === "add_email") {
      const profileId = text(payload.profileId, 64);
      const email = text(payload.email, 254).toLowerCase();
      const role = text(payload.role, 16);
      if (!profileId || !validEmail(email) || (role !== "owner" && role !== "helper")) {
        return jsonError("Podaj poprawny e-mail i zakres dostępu.");
      }
      await addEmailAccess(user, profileId, email, role);
    } else if (action === "add_code") {
      const profileId = text(payload.profileId, 64);
      const accountCode = text(payload.accountCode, 64).toUpperCase();
      if (!profileId || !/^AG-R-(?:[2-9A-HJ-NP-Z]{5}-){4}[2-9A-HJ-NP-Z]{5}$/.test(accountCode)) {
        return jsonError("Account code ma nieprawidłowy format.");
      }
      await addRepresentativeByCode(user, profileId, accountCode);
    } else if (action === "revoke_access") {
      const profileId = text(payload.profileId, 64);
      const accessId = text(payload.accessId, 64);
      const accessType = text(payload.accessType, 16);
      if (!profileId || !accessId || (accessType !== "email" && accessType !== "code")) {
        return jsonError("Nieprawidłowy dostęp.");
      }
      await revokeAccess(user, profileId, accessId, accessType);
    } else if (action === "rotate_code") {
      await rotateAccountCode(user);
    } else {
      return jsonError("Nieznana operacja.");
    }

    return NextResponse.json(await getDashboard(user));
  } catch (error) {
    if (error instanceof PortalActionError) return jsonError(error.message, error.status);
    console.error("portal.action", { action, error });
    return jsonError("Nie udało się wykonać operacji. Spróbuj ponownie później.", 503);
  }
}
