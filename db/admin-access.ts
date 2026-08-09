import type { PortalUser } from "../lib/portal-auth";
import { ensureAccount, portalDb, PortalActionError } from "./portal";

export type SystemAdminAccount = {
  id: string;
  displayName: string;
};

export async function requireSystemAdmin(user: PortalUser): Promise<SystemAdminAccount> {
  const { account } = await ensureAccount(user);
  const role = await portalDb().prepare(
    `SELECT 1 AS allowed
     FROM account_roles
     WHERE account_id = ? AND role = 'system_admin' AND source = 'admin'
     LIMIT 1`,
  ).bind(account.id).first<{ allowed: number }>();

  if (!role) {
    throw new PortalActionError("Nie masz dostępu do panelu administracyjnego.", 403);
  }

  return { id: account.id, displayName: account.displayName };
}
