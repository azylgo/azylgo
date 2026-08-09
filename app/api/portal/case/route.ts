import { NextResponse } from "next/server";
import {
  addCaseEvent,
  addCaseReminder,
  addCaseRequirement,
  addCaseTask,
  assignOrganizationCase,
  getPortalCase,
  PortalActionError,
  saveCaseInterview,
  saveCaseModuleResult,
  setCaseReminderStatus,
  setCaseRequirementStatus,
  setCaseTaskStatus,
  updatePortalCase,
  verifyCaseDeadline,
} from "../../../../db/portal";
import { assertR1LegacyRouteAccess } from "../../../../db/v118";
import { isDeadlineSource } from "../../../../lib/deadline-control";
import { getPortalUser } from "../../../../lib/portal-auth";

export const dynamic = "force-dynamic";

const CASE_STATUSES = new Set(["new", "active", "waiting_person", "waiting_authority", "needs_lawyer", "completed", "archived"]);
const CASE_PRIORITIES = new Set(["critical", "urgent", "normal", "low"]);
const EVENT_TYPES = new Set(["note", "contact", "deadline"]);
const MODULE_TYPES = new Set(["payments", "negative_decision", "detention", "complex", "correspondence"]);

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

function validDate(value: string) {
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

function validId(value: string) {
  return /^[a-zA-Z0-9-]{8,64}$/.test(value);
}

function requirementStatus(value: string): "missing" | "requested" | "received" | "verified" | "not_applicable" | null {
  if (value === "missing" || value === "requested" || value === "received" || value === "verified" || value === "not_applicable") return value;
  return null;
}

function safeFailure(error: unknown, operation: string) {
  if (error instanceof PortalActionError) return jsonError(error.message, error.status);
  console.error(JSON.stringify({ message: operation, error: error instanceof Error ? error.message : String(error) }));
  return jsonError("Nie udało się zapisać sprawy. Spróbuj ponownie później.", 503);
}

export async function GET(request: Request) {
  const user = await getPortalUser();
  if (!user) return jsonError("Zaloguj się do AzylGo.", 401);
  const caseId = new URL(request.url).searchParams.get("caseId")?.slice(0, 64) ?? "";
  if (!validId(caseId)) return jsonError("Nieprawidłowy identyfikator sprawy.");
  try {
    await assertR1LegacyRouteAccess(user);
    return NextResponse.json(await getPortalCase(user, caseId));
  } catch (error) {
    return safeFailure(error, "portal.case.get");
  }
}

export async function POST(request: Request) {
  if (!isSameOrigin(request)) return jsonError("Odrzucono żądanie spoza AzylGo.", 403);
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) return jsonError("Nieprawidłowy format żądania.", 415);
  const user = await getPortalUser();
  if (!user) return jsonError("Zaloguj się do AzylGo.", 401);

  let payload: Record<string, unknown>;
  try {
    await assertR1LegacyRouteAccess(user);
    payload = await boundedJson(request);
  } catch (error) {
    if (error instanceof PortalActionError) return jsonError(error.message, error.status);
    return jsonError("Nie udało się odczytać danych.");
  }

  const action = text(payload.action, 40);
  const caseId = text(payload.caseId, 64);
  if (!validId(caseId)) return jsonError("Nieprawidłowy identyfikator sprawy.");

  try {
    if (action === "update_case") {
      const title = text(payload.title, 180);
      const status = text(payload.status, 30);
      const priority = text(payload.priority, 16);
      const deadlineDate = text(payload.deadlineDate, 10);
      const deadlineBasis = text(payload.deadlineBasis, 240);
      const institution = text(payload.institution, 160);
      const caseNumber = text(payload.caseNumber, 100);
      const summary = text(payload.summary, 3000);
      if (!title || !CASE_STATUSES.has(status) || !CASE_PRIORITIES.has(priority) || (deadlineDate && !validDate(deadlineDate))) {
        return jsonError("Uzupełnij poprawnie dane sprawy.");
      }
      return NextResponse.json(await updatePortalCase(user, caseId, { title, status, priority, deadlineDate: deadlineDate || null, deadlineBasis, institution, caseNumber, summary }));
    }
    if (action === "assign_organization_case") {
      const organizationId = text(payload.organizationId, 64);
      const assigneeAccountId = text(payload.assigneeAccountId, 64);
      if (!validId(organizationId) || (assigneeAccountId && !validId(assigneeAccountId))) {
        return jsonError("Nieprawidłowe przypisanie sprawy.");
      }
      return NextResponse.json(await assignOrganizationCase(user, caseId, organizationId, assigneeAccountId || null));
    }
    if (action === "verify_deadline") {
      const deadlineDate = text(payload.deadlineDate, 10);
      const deadlineBasis = text(payload.deadlineBasis, 240);
      const deadlineSource = text(payload.deadlineSource, 40);
      const confirmed = payload.confirmed === true;
      if (!validDate(deadlineDate) || deadlineBasis.length < 5 || !isDeadlineSource(deadlineSource) || !confirmed) {
        return jsonError("Sprawdź datę, źródło i potwierdzenie terminu.");
      }
      return NextResponse.json(await verifyCaseDeadline(user, caseId, { deadlineDate, deadlineBasis, deadlineSource }));
    }
    if (action === "add_task") {
      const title = text(payload.title, 220);
      const dueDate = text(payload.dueDate, 10);
      if (!title || (dueDate && !validDate(dueDate))) return jsonError("Podaj poprawną treść i termin zadania.");
      return NextResponse.json(await addCaseTask(user, caseId, title, dueDate || null));
    }
    if (action === "set_task_status") {
      const taskId = text(payload.taskId, 64);
      const status = text(payload.status, 10);
      if (!validId(taskId) || (status !== "open" && status !== "done")) return jsonError("Nieprawidłowe zadanie.");
      return NextResponse.json(await setCaseTaskStatus(user, caseId, taskId, status));
    }
    if (action === "add_reminder") {
      const title = text(payload.title, 220);
      const remindOn = text(payload.remindOn, 10);
      if (!title || !validDate(remindOn)) return jsonError("Podaj poprawną treść i datę przypomnienia.");
      return NextResponse.json(await addCaseReminder(user, caseId, title, remindOn));
    }
    if (action === "set_reminder_status") {
      const reminderId = text(payload.reminderId, 64);
      const status = text(payload.status, 10);
      if (!validId(reminderId) || (status !== "active" && status !== "done")) return jsonError("Nieprawidłowe przypomnienie.");
      return NextResponse.json(await setCaseReminderStatus(user, caseId, reminderId, status));
    }
    if (action === "add_requirement") {
      const label = text(payload.label, 180);
      if (!label) return jsonError("Wpisz nazwę potrzebnego dokumentu.");
      return NextResponse.json(await addCaseRequirement(user, caseId, label));
    }
    if (action === "set_requirement_status") {
      const requirementId = text(payload.requirementId, 64);
      const status = requirementStatus(text(payload.status, 24));
      if (!validId(requirementId) || !status) return jsonError("Nieprawidłowa pozycja checklisty.");
      return NextResponse.json(await setCaseRequirementStatus(user, caseId, requirementId, status));
    }
    if (action === "add_event") {
      const eventType = text(payload.eventType, 20);
      const title = text(payload.title, 180);
      const description = text(payload.description, 2000);
      const occurredOn = text(payload.occurredOn, 10);
      if (!EVENT_TYPES.has(eventType) || !title || !validDate(occurredOn)) return jsonError("Uzupełnij poprawnie zdarzenie.");
      return NextResponse.json(await addCaseEvent(user, caseId, { eventType, title, description, occurredAt: `${occurredOn}T12:00:00Z` }));
    }
    if (action === "save_interview") {
      const sectionKey = text(payload.sectionKey, 64);
      const answers = payload.answers;
      const advance = payload.advance === true;
      const complete = payload.complete === true;
      if (!/^[a-z0-9_]{3,64}$/.test(sectionKey)
        || !answers || typeof answers !== "object" || Array.isArray(answers)
        || Object.keys(answers as Record<string, unknown>).length > 40) {
        return jsonError("Wywiad zawiera nieprawidłowe dane.");
      }
      return NextResponse.json(await saveCaseInterview(user, caseId, {
        sectionKey,
        answers: answers as Record<string, unknown>,
        advance,
        complete,
      }));
    }
    if (action === "save_module_result") {
      const moduleType = text(payload.moduleType, 30);
      const title = text(payload.title, 180);
      const summary = text(payload.summary, 4000);
      const resultJson = text(payload.resultJson, 12000);
      if (!MODULE_TYPES.has(moduleType) || !title || !summary || !resultJson) return jsonError("Nie udało się rozpoznać wyniku modułu.");
      try {
        const parsed = JSON.parse(resultJson) as unknown;
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("invalid result");
      } catch {
        return jsonError("Wynik modułu ma nieprawidłowy format.");
      }
      return NextResponse.json(await saveCaseModuleResult(user, caseId, { moduleType, title, summary, resultJson }));
    }
    return jsonError("Nieznana operacja.");
  } catch (error) {
    return safeFailure(error, `portal.case.${action || "unknown"}`);
  }
}
