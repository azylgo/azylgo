import { ensureAuthReady } from "../../../../lib/auth";

export const dynamic = "force-dynamic";

async function handle(request: Request) {
  try {
    const auth = await ensureAuthReady();
    return await auth.handler(request);
  } catch (error) {
    console.error("auth.handler", error);
    return Response.json(
      { code: "AUTH_UNAVAILABLE", message: "Logowanie jest chwilowo niedostępne. Spróbuj ponownie później." },
      { status: 503, headers: { "cache-control": "no-store" } },
    );
  }
}

export const GET = handle;
export const POST = handle;

