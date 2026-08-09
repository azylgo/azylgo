import { NextResponse } from "next/server";
import {
  addEmailAccess,
  addOrganizationMemberByCode,
  addProfileToOrganization,
  addRepresentativeByCode,
  createOrganization,
  createPortalCase,
  createPersonProfile,
  getDashboard,
  markAllNotificationsRead,
  markNotificationRead,
  PortalActionError,
  removeProfileFromOrganization,
  revokeAccess,
  revokeOrganizationMember,
  rotateAccountCode,
  submitProfileIntake,
  updateProfileContext,
} from "../../../db/portal";
import { assertR1LegacyRouteAccess } from "../../../db/v118";
import { getPortalUser } from "../../../lib/portal-auth";
import { isTriageProblemKey } from "../../../lib/triage-catalog";

export const dynamic = "force-dynamic";

const IDENTIFIER_KINDS = new Set(["TZTC", "DPU", "SYSTEM", "OTHER", "NONE"]);
const CURRENT_LOCATIONS = new Set(["at_liberty", "detained"]);
const PROTECTION_STATUSES = new Set(["in_procedure", "not_in_procedure"]);
const CASE_TYPES = new Set(["payments", "negative_decision", "detention", "complex", "correspondence", "documents", "housing", "health", "safety", "basic_needs", "employment", "transport", "practical_support", "other"]);
const CASE_PRIORITIES = new Set(["critical", "urgent", "normal", "low"]);
const ORGANIZATION_KINDS = new Set(["foundation", "ngo", "law_office", "volunteer_group", "other"]);
const ORGANIZATION_MEMBER_ROLES = new Set(["admin", "case_worker"]);
const ACCOUNT_CODE_PATTERN = /^AG-R-(?:[2-9A-HJ-NP-Z]{5}-){4}[2-9A-HJ-NP-Z]{5}$/;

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

async function boundedJson(request: Request, maxBytes = 96_000) {
  const declaredLength = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    throw new PortalActionError("Żądanie jest zbyt duże.", 413);
  }
  if (!request.body) throw new PortalActionError("Nie udało się odczytać danych.", 400);
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new PortalActionError("Żądanie jest zbyt duże.", 413);
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes));
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new PortalActionError("Nie udało się odczytać danych.", 400);
  }
  return parsed as Record<string, unknown>;
}

export async function GET() {
  const user = await currentUser();
  if (!user) return jsonError("Zaloguj się do AzylGo.", 401);
  try {
    await assertR1LegacyRouteAccess(user);
    return NextResponse.json(await getDashboard(user));
  } catch (error) {
    if (error instanceof PortalActionError) return jsonError(error.message, error.status);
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
  if (!user) return jsonError("Zaloguj się do AzylGo.", 401);

  let payload: Record<string, unknown>;
  try {
    payload = await boundedJson(request);
  } catch (error) {
    if (error instanceof PortalActionError) return jsonError(error.message, error.status);
    return jsonError("Nie udało się odczytać danych.");
  }

  const action = text(payload.action, 40);
  try {
    await assertR1LegacyRouteAccess(user);
    if (action === "create_profile") {
      const fullName = text(payload.fullName, 140);
      const birthDate = text(payload.birthDate, 10);
      const nationality = text(payload.nationality, 80);
      const identifierKind = text(payload.identifierKind, 16).toUpperCase();
      const identifierValue = text(payload.identifierValue, 80);
      const currentLocation = text(payload.currentLocation, 24);
      const protectionStatus = text(payload.protectionStatus, 24);
      if (!fullName || !validDate(birthDate) || !nationality || !IDENTIFIER_KINDS.has(identifierKind)
        || (identifierKind !== "NONE" && !identifierValue)
        || !CURRENT_LOCATIONS.has(currentLocation) || !PROTECTION_STATUSES.has(protectionStatus)) {
        return jsonError("Uzupełnij poprawnie wszystkie dane profilu.");
      }
      await createPersonProfile(user, {
        fullName,
        birthDate,
        nationality,
        identifierKind,
        identifierValue: identifierKind === "NONE" ? "" : identifierValue,
        currentLocation: currentLocation as "at_liberty" | "detained",
        protectionStatus: protectionStatus as "in_procedure" | "not_in_procedure",
      });
    } else if (action === "update_context") {
      const profileId = text(payload.profileId, 64);
      const currentLocation = text(payload.currentLocation, 24);
      const protectionStatus = text(payload.protectionStatus, 24);
      if (!profileId || !CURRENT_LOCATIONS.has(currentLocation) || !PROTECTION_STATUSES.has(protectionStatus)) {
        return jsonError("Wybierz miejsce pobytu i status procedury.");
      }
      await updateProfileContext(user, profileId, {
        currentLocation: currentLocation as "at_liberty" | "detained",
        protectionStatus: protectionStatus as "in_procedure" | "not_in_procedure",
      });
    } else if (action === "submit_intake") {
      const profileId = text(payload.profileId, 64);
      const rawProblemKeys = Array.isArray(payload.problemKeys) ? payload.problemKeys : [];
      const problemKeys = rawProblemKeys.map((value) => text(value, 64));
      const knownDeadline = text(payload.knownDeadline, 10);
      const notes = text(payload.notes, 2000);
      if (!profileId
        || problemKeys.length === 0
        || problemKeys.length > 23
        || new Set(problemKeys).size !== problemKeys.length
        || !problemKeys.every(isTriageProblemKey)
        || (knownDeadline && !validCaseDate(knownDeadline))) {
        return jsonError("Wybierz problemy i sprawdź podany termin.");
      }
      await submitProfileIntake(user, { profileId, problemKeys, knownDeadline: knownDeadline || null, notes });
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
      if (!profileId || !ACCOUNT_CODE_PATTERN.test(accountCode)) {
        return jsonError("Account code ma nieprawidłowy format.");
      }
      await addRepresentativeByCode(user, profileId, accountCode);
    } else if (action === "create_organization") {
      const name = text(payload.name, 120);
      const kind = text(payload.kind, 32);
      if (name.length < 2 || !ORGANIZATION_KINDS.has(kind)) {
        return jsonError("Podaj nazwę i rodzaj zespołu.");
      }
      await createOrganization(user, {
        name,
        kind: kind as "foundation" | "ngo" | "law_office" | "volunteer_group" | "other",
      });
    } else if (action === "add_organization_member") {
      const organizationId = text(payload.organizationId, 64);
      const accountCode = text(payload.accountCode, 64).toUpperCase();
      const role = text(payload.role, 24);
      if (!organizationId || !ACCOUNT_CODE_PATTERN.test(accountCode) || !ORGANIZATION_MEMBER_ROLES.has(role)) {
        return jsonError("Sprawdź Account Code i rolę osoby w zespole.");
      }
      await addOrganizationMemberByCode(user, organizationId, accountCode, role as "admin" | "case_worker");
    } else if (action === "revoke_organization_member") {
      const organizationId = text(payload.organizationId, 64);
      const membershipId = text(payload.membershipId, 64);
      if (!organizationId || !membershipId) return jsonError("Nieprawidłowa osoba w zespole.");
      await revokeOrganizationMember(user, organizationId, membershipId);
    } else if (action === "add_organization_profile") {
      const organizationId = text(payload.organizationId, 64);
      const profileId = text(payload.profileId, 64);
      if (!organizationId || !profileId) return jsonError("Wybierz profil i zespół.");
      await addProfileToOrganization(user, organizationId, profileId);
    } else if (action === "remove_organization_profile") {
      const organizationId = text(payload.organizationId, 64);
      const accessId = text(payload.accessId, 64);
      if (!organizationId || !accessId) return jsonError("Nieprawidłowy profil zespołu.");
      await removeProfileFromOrganization(user, organizationId, accessId);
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
    } else if (action === "mark_notification_read") {
      const notificationId = text(payload.notificationId, 64);
      if (!/^[a-zA-Z0-9-]{8,64}$/.test(notificationId)) return jsonError("Nieprawidłowe powiadomienie.");
      await markNotificationRead(user, notificationId);
    } else if (action === "mark_all_notifications_read") {
      await markAllNotificationsRead(user);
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
