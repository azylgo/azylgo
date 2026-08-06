import { ensureAuthReady } from "../../../../lib/auth";
import { AZYLGO_RELEASE } from "../../../../lib/release";

export const dynamic = "force-dynamic";

async function handle(request: Request) {
  try {
    const auth = await ensureAuthReady();
    return await auth.handler(request);
  } catch (error) {
    const pathname = new URL(request.url).pathname;
    const operation = pathname.includes("sign-up") ? "Rejestracja" : "Logowanie";
    const requestId = request.headers.get("cf-ray")?.split("-")[0] || crypto.randomUUID();
    console.error(JSON.stringify({
      event: "auth.handler.failure",
      requestId,
      pathname,
      release: AZYLGO_RELEASE,
      errorName: error instanceof Error ? error.name : "UnknownError",
      errorMessage: error instanceof Error ? error.message : String(error),
    }));
    return Response.json(
      {
        code: "AUTH_UNAVAILABLE",
        message: `${operation} jest chwilowo niedostępne. Spróbuj ponownie później.`,
        requestId,
      },
      {
        status: 503,
        headers: {
          "cache-control": "no-store",
          "x-request-id": requestId,
        },
      },
    );
  }
}

export const GET = handle;
export const POST = handle;
