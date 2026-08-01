import { headers } from "next/headers";
import { getChatGPTUser, type ChatGPTUser } from "../app/chatgpt-auth";

const TRUSTED_SITES_SUFFIX = ".chatgpt.site";

export async function getPortalUser(): Promise<ChatGPTUser | null> {
  const requestHeaders = await headers();
  const host = (requestHeaders.get("host") ?? "").trim().split(":")[0].toLowerCase();

  // The current pilot trusts identity headers only behind the Sites dispatcher.
  // Never use X-Forwarded-Host here: a public client can supply that header.
  // The public workers.dev deployment must never accept client-supplied identity headers.
  if (!host.endsWith(TRUSTED_SITES_SUFFIX)) return null;
  return getChatGPTUser();
}
