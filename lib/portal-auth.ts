import { headers } from "next/headers";
import { authRuntimeAvailable, ensureAuthReady } from "./auth";
import { accountDeletionLocked } from "./account-deletion-lock";
import { detentionAuthSessionExpired } from "../db/detention-session";
import { portalDb } from "../db/portal";

export type PortalUser = {
  authUserId: string;
  authSessionId: string;
  displayName: string;
  email: string;
  emailVerified: boolean;
  fullName: string | null;
};

export async function getPortalUser(): Promise<PortalUser | null> {
  if (!authRuntimeAvailable()) return null;

  try {
    const requestHeaders = await headers();
    const auth = await ensureAuthReady();
    const session = await auth.api.getSession({ headers: requestHeaders });
    if (!session?.user?.id || !session.user.email) return null;
    if (!session.user.emailVerified) return null;
    if (await accountDeletionLocked(portalDb(), session.user.id)) {
      await auth.api.signOut({ headers: requestHeaders });
      return null;
    }
    if (await detentionAuthSessionExpired(
      session.session.id,
      session.user.id,
    )) {
      await auth.api.signOut({ headers: requestHeaders });
      return null;
    }

    return {
      authUserId: session.user.id,
      authSessionId: session.session.id,
      displayName: session.user.email,
      email: session.user.email,
      emailVerified: Boolean(session.user.emailVerified),
      fullName: null,
    };
  } catch {
    console.error(JSON.stringify({ event: "portal.auth.session", code: "SESSION_UNAVAILABLE" }));
    return null;
  }
}
