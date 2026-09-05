import { supportRoute } from "@/lib/server/http/support-route";
export const dynamic = "force-dynamic";
const handlers = supportRoute("applicant");
export const GET = handlers.GET;
export const POST = handlers.POST;
