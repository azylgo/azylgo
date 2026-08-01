import { NextResponse } from "next/server";
import {
  addCaseTask,
  getPortalCase,
  PortalActionError,
  setCaseTaskStatus,
  updatePortalCase,
} from "../../../../db/portal";
import { getPortalUser } from "../../../../lib/portal-auth";

export const dynamic = "force-dynamic";

const CASE_STATUSES = new Set(["new", "active", "waiting_person", "waiting_authority", "needs_lawyer", "completed", "archived"]);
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
  return year >= 1900 && year <= 2200
    && parsed.getUTCFullYear() === year
    && parsed.getUTCMonth() === month - 1
    && parsed.getUTCDate() === day;
}

function validId(value: string) {
  return /^[a-zA-Z0-9-]{8,64}$/.test(value);
}

function safeFailure(error: unknown, operation: string) {
  if (error instanceof PortalActionError) return jsonError(error.message, error.status);
  console.error(operation, error);
  return jsonError("Nie udało się zapisać sprawy. Spróbuj ponownie później.", 503);
}

export async function GET(request: Request) {
  const user = await getPortalUser();
  if (!user) return jsonError("Zaloguj się w bezpiecznej wersji pilotażowej.", 401);
  const caseId = new URL(request.url).searchParams.get("caseId")?.slice(0, 64) ?? "";
  if (!validId(caseId)) return jsonError("Nieprawidłowy identyfikator sprawy.");
  try {
    return NextResponse.json(await getPortalCase(user, caseId));
  } catch (error) {
    return safeFailure(error, "portal.case.get");
  }
}

export async function POST(request: Request) {
  if (!isSameOrigin(request)) return jsonError("Odrzucono żądanie spoza AzylGo.", 403);
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) return jsonError("Nieprawidłowy format żądania.", 415);
  const user = await getPortalUser();
  if (!user) return jsonError("Zaloguj się w bezpiecznej wersji pilotażowej.", 401);

  let payload: Record<string, unknown>;
  try {
    payload = await request.json() as Record<string, unknown>;
  } catch {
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
    return jsonError("Nieznana operacja.");
  } catch (error) {
    return safeFailure(error, `portal.case.${action || "unknown"}`);
  }
}
