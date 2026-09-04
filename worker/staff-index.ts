import handler from "vinext/server/app-router-entry";
import { privateJson } from "../lib/infra/contracts";
import { recordSafeTelemetry } from "../lib/infra/safe-observability";
import { verifyStaffAccess, withTrustedStaffIdentity, type StaffAccessEnv } from "../lib/infra/staff-access";

type StaffEnv = StaffCloudflareEnv & StaffAccessEnv;

const STAFF_HOST = "staff.azylgo.pl";

export default {
  async fetch(request: Request, env: StaffEnv, ctx: ExecutionContext): Promise<Response> {
    const started = Date.now();
    const url = new URL(request.url);
    if (url.hostname !== STAFF_HOST) return privateJson("NOT_FOUND", 404);
    try {
      const subject = await verifyStaffAccess(request, env);
      const response = await handler.fetch(withTrustedStaffIdentity(request, subject), env, ctx);
      const headers = new Headers(response.headers);
      headers.set("cache-control", "private, no-store, max-age=0");
      headers.set("referrer-policy", "no-referrer");
      headers.set("x-content-type-options", "nosniff");
      recordSafeTelemetry(env.STAFF_METRICS, {
        service: "staff", event: "request", result: "ok", durationMs: Date.now() - started,
      });
      return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
    } catch {
      recordSafeTelemetry(env.STAFF_METRICS, {
        service: "staff", event: "request", result: "rejected", errorCode: "unauthorized",
        durationMs: Date.now() - started,
      });
      return privateJson("ACCESS_REQUIRED", 403);
    }
  },
} satisfies ExportedHandler<StaffEnv>;
