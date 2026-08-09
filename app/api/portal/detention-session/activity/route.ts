import { NextResponse } from "next/server";
import {
  DetentionSessionStorageError,
  confirmDetentionActivity,
} from "../../../../../db/detention-session";
import {
  DETENTION_SESSION_EXPIRED_CODE,
  validateDetentionActivitySignal,
} from "../../../../../lib/detention-session";
import { getPortalUser } from "../../../../../lib/portal-auth";

export const dynamic = "force-dynamic";
const MAX_BODY_BYTES = 2_048;

function json(value: unknown, status = 200) {
  return NextResponse.json(value, {
    status,
    headers: { "cache-control": "private, no-store, max-age=0", pragma: "no-cache" },
  });
}

function sameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  const fetchSite = request.headers.get("sec-fetch-site");
  return origin === new URL(request.url).origin
    && (!fetchSite || fetchSite === "same-origin");
}

export async function POST(request: Request) {
  if (!sameOrigin(request)) {
    return json({ error: { code: "FORBIDDEN_ORIGIN" } }, 403);
  }
  if (!request.headers
    .get("content-type")
    ?.toLowerCase()
    .startsWith("application/json")) {
    return json({ error: { code: "JSON_REQUIRED" } }, 415);
  }
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
    return json({ error: { code: "PAYLOAD_TOO_LARGE" } }, 413);
  }
  const user = await getPortalUser();
  if (!user) {
    return json({
      error: { code: DETENTION_SESSION_EXPIRED_CODE },
    }, 401);
  }
  let input: unknown;
  try {
    const body = await request.text();
    if (body.length > MAX_BODY_BYTES) {
      return json({ error: { code: "PAYLOAD_TOO_LARGE" } }, 413);
    }
    input = JSON.parse(body);
  } catch {
    return json({ error: { code: "INVALID_JSON" } }, 400);
  }

  const nowMs = Date.now();
  const validated = validateDetentionActivitySignal(input, nowMs);
  if (!validated.ok) {
    return json({
      error: {
        code: "INVALID_ACTIVITY_SIGNAL",
        reason: validated.reason,
      },
    }, 400);
  }
  try {
    const result = await confirmDetentionActivity(
      user,
      validated.signal,
      nowMs,
    );
    return json({ ...result, serverNowMs: nowMs });
  } catch (error) {
    if (error instanceof DetentionSessionStorageError) {
      return json({ error: { code: error.code } }, error.status);
    }
    console.error(JSON.stringify({
      event: "detention_session.activity_failed",
    }));
    return json({
      error: { code: "DETENTION_SESSION_UNAVAILABLE" },
    }, 503);
  }
}
