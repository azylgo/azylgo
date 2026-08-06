import { ensureAuthReady } from "../../../../lib/auth";

export const dynamic = "force-dynamic";

async function handle(request: Request) {
  try {
    const auth = await ensureAuthReady();
    return await auth.handler(request);
  } catch (error) {
    console.error("auth.handler", error);
    const pathname = new URL(request.url).pathname;
    const operation = pathname.includes("sign-up") ? "Rejestracja" : "Logowanie";
    return Response.json(
      { code: "AUTH_UNAVAILABLE", message: `${operation} jest chwilowo niedostępne. Spróbuj ponownie później.` },
      { status: 503, headers: { "cache-control": "no-store" } },
    );
  }
}

export const GET = handle;
export const POST = handle;
