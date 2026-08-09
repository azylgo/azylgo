import { NextResponse } from "next/server";
import { detentionSessionMetadata } from "../../../../db/detention-session";
import { getPortalUser } from "../../../../lib/portal-auth";

export const dynamic = "force-dynamic";

function json(value: unknown, status = 200) {
  return NextResponse.json(value, {
    status,
    headers: { "cache-control": "private, no-store, max-age=0", pragma: "no-cache" },
  });
}

export async function GET() {
  const user = await getPortalUser();
  if (!user) {
    return json({
      error: { code: "AUTH_REQUIRED" },
    }, 401);
  }
  try {
    return json({
      lease: await detentionSessionMetadata(user),
      serverNowMs: Date.now(),
    });
  } catch {
    console.error(JSON.stringify({
      event: "detention_session.metadata_failed",
    }));
    return json({
      error: { code: "DETENTION_SESSION_UNAVAILABLE" },
    }, 503);
  }
}
