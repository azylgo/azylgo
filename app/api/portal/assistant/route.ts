import { env } from "cloudflare:workers";
import { NextResponse } from "next/server";
import { appendCabinetExchange, getCabinetMessages } from "../../../../db/cabinet-chat";
import { getV118OnboardingDraft } from "../../../../db/v118-onboarding-draft";
import { PortalActionError } from "../../../../db/portal";
import { getPortalUser, type PortalUser } from "../../../../lib/portal-auth";

export const dynamic = "force-dynamic";
type AssistantEnv = CloudflareEnv & { AI?: Ai };

function response(value: unknown, status = 200) { return NextResponse.json(value, { status, headers: { "cache-control": "private, no-store, max-age=0" } }); }
function errorResponse(message: string, status = 400) { return response({ error: message }, status); }
function sameOrigin(request: Request) { const origin = request.headers.get("origin"); const site = request.headers.get("sec-fetch-site"); return origin === new URL(request.url).origin && (!site || site === "same-origin"); }

function fallback(message: string) {
  const value = message.toLocaleLowerCase("pl");
  if (/odmow|deport|powrót|detenc|dublin|umorzen|uzupełn|wezwan/.test(value)) return "To może być pilne. Dodaj wszystkie strony pisma i — jeśli masz — kopertę. Ustal datę odbioru. Dokument trafi do sprawdzenia, a projekt odpowiedzi nie zostanie wysłany automatycznie.";
  if (/awizo|poczt/.test(value)) return "Odbierz pismo jak najszybciej. Samo awizo nie wystarcza do analizy. Po odbiorze dodaj wszystkie strony pisma i kopertę.";
  if (/tzcc|tztc|zaświadczeni|dokument.*koń/.test(value)) return "Sprawdzę termin dokumentu. Dodaj skan obu stron i podaj datę ważności. AzylGo przypomni o działaniu, ale niczego nie wyśle bez Twojej decyzji.";
  return "Rozumiem. Napisz jeszcze, kiedy to się wydarzyło i czy masz pismo albo dokument. Jeśli tak, dodaj wszystkie strony — nie musisz samodzielnie wybierać formularza.";
}

async function assistantLocale(user: PortalUser) {
  try {
    return (await getV118OnboardingDraft(user)).input.locale;
  } catch {
    return "pl";
  }
}

async function generate(message: string, history: Awaited<ReturnType<typeof getCabinetMessages>>, locale: string) {
  const ai = (env as AssistantEnv).AI;
  if (!ai) return fallback(message);
  const safety = `You are AzylGo, a plain-language assistant for a person in the Polish international-protection procedure. Reply in locale ${locale}. Ask only one useful next question. Never invent a deadline, authority, address, legal status or delivery date. Never say anything was sent. Never submit or promise automatic submission. For refusals, return decisions, detention, discontinuance, Dublin transfer or requests to cure defects, say the document may be urgent, ask for every page and the envelope, establish receipt date, and say a human will review it. Do not expose an unapproved legal draft. Keep the answer under 100 words.`;
  try {
    const result = await ai.run("@cf/meta/llama-3.3-70b-instruct-fp8-fast", { messages: [{ role: "system", content: safety }, ...history.slice(-10).map((item) => ({ role: item.role, content: item.content })), { role: "user", content: message }], max_tokens: 420 });
    if (result && typeof result === "object" && "response" in result && typeof result.response === "string" && result.response.trim()) return result.response.trim().slice(0, 4000);
  } catch (generationError) { console.error(JSON.stringify({ message: "cabinet.assistant_generation_failed", error: generationError instanceof Error ? generationError.name : "unknown" })); }
  return fallback(message);
}

export async function GET() {
  const user = await getPortalUser();
  if (!user) return errorResponse("Zaloguj się do AzylGo.", 401);
  try { return response({ messages: await getCabinetMessages(user) }); } catch (error) { if (error instanceof PortalActionError) return errorResponse(error.message, error.status); return errorResponse("Nie udało się odczytać rozmowy.", 503); }
}

export async function POST(request: Request) {
  if (!sameOrigin(request)) return errorResponse("Odrzucono żądanie spoza AzylGo.", 403);
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) return errorResponse("Nieprawidłowy format żądania.", 415);
  const user = await getPortalUser();
  if (!user) return errorResponse("Zaloguj się do AzylGo.", 401);
  try {
    const declared = Number(request.headers.get("content-length") ?? 0); if (declared > 12_000) return errorResponse("Wiadomość jest zbyt długa.", 413);
    const payload = await request.json() as { message?: unknown };
    const message = typeof payload.message === "string" ? payload.message.trim().slice(0, 4000) : "";
    if (!message) return errorResponse("Napisz wiadomość.");
    const [history, locale] = await Promise.all([getCabinetMessages(user, 20), assistantLocale(user)]);
    const assistant = await generate(message, history, locale);
    return response({ messages: await appendCabinetExchange(user, message, assistant, locale) });
  } catch (error) {
    if (error instanceof PortalActionError) return errorResponse(error.message, error.status);
    if (error instanceof SyntaxError) return errorResponse("Nieprawidłowe dane.");
    console.error(JSON.stringify({ message: "cabinet.assistant_failed" })); return errorResponse("Nie udało się zapisać rozmowy. Spróbuj ponownie.", 503);
  }
}
