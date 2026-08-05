import { headers } from "next/headers";
import { authRuntimeAvailable, ensureAuthReady } from "./auth";

export type PortalUser = {
  authUserId: string;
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

    return {
      authUserId: session.user.id,
      displayName: session.user.name || session.user.email,
      email: session.user.email,
      emailVerified: Boolean(session.user.emailVerified),
      fullName: session.user.name || null,
    };
  } catch (error) {
    console.error("portal.auth.session", error);
    return null;
  }
}

