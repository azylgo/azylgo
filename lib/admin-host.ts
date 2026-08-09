import { headers } from "next/headers";
import { PortalActionError } from "../db/portal";

export const ADMIN_PRODUCTION_HOST = "admin.azylgo.pl";

export async function isAdminRequestHost() {
  const value = (await headers()).get("host")?.trim().toLowerCase() ?? "";
  const bracketEnd = value.indexOf("]");
  const host = value.startsWith("[") && bracketEnd > 0
    ? value.slice(1, bracketEnd)
    : value.split(":", 1)[0];
  return host === ADMIN_PRODUCTION_HOST || host === "localhost" || host === "127.0.0.1";
}

export async function requireAdminRequestHost() {
  if (!(await isAdminRequestHost())) {
    throw new PortalActionError("Admin host required.", 404);
  }
}