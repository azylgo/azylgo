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

async function resolvePortalSessionUser(
  requireVerifiedEmail: boolean,
): Promise<PortalUser | null> {
  if (!authRuntimeAvailable()) return null;

  try {
    const requestHeaders = await headers();
    const auth = await ensureAuthReady();
    const session = await auth.api.getSession({ headers: requestHeaders });
    if (!session?.user?.id || !session.user.email) return null;
    const emailVerified = Boolean(session.user.emailVerified);
    if (requireVerifiedEmail && !emailVerified) return null;
    // A deletion lock outlives verification state, so it is checked for every
    // session. Detention session expiry only exists for verified cabinets.
    if (await accountDeletionLocked(portalDb(), session.user.id)) {
      await auth.api.signOut({ headers: requestHeaders });
      return null;
    }
    if (emailVerified && await detentionAuthSessionExpired(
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
      emailVerified,
      fullName: null,
    };
  } catch {
    console.error(JSON.stringify({ event: "portal.auth.session", code: "SESSION_UNAVAILABLE" }));
    return null;
  }
}

/** Returns a valid portal session, including one still awaiting verification. */
export function getPortalSessionUser(): Promise<PortalUser | null> {
  return resolvePortalSessionUser(false);
}

/** Returns only a verified portal user for protected data and API access. */
export function getPortalUser(): Promise<PortalUser | null> {
  return resolvePortalSessionUser(true);
}
