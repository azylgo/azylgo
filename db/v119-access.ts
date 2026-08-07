import type { PortalUser } from "../lib/portal-auth";
import {
  canManageProfile,
  ensureAccount,
  portalDb,
  PortalActionError,
} from "./portal";

type RepresentativeTarget = {
  id: string;
  account_id: string;
  account_code: string;
  display_name: string;
  organization_name: string | null;
};

export type V119RepresentativeLookup = {
  displayName: string;
  organizationName: string | null;
  codeSuffix: string;
};

async function ensureCodeLookupAllowed(db: D1Database, accountId: string) {
  const failedAttempts = await db.prepare(
    `SELECT COUNT(*) AS count FROM code_lookup_attempts
     WHERE account_id = ? AND success = 0 AND attempted_at >= datetime('now', '-1 hour')`,
  ).bind(accountId).first<{ count: number }>();
  if (Number(failedAttempts?.count ?? 0) >= 20) {
    throw new PortalActionError("Zbyt wiele błędnych prób. Spróbuj ponownie za godzinę.", 429);
  }
}

async function recordCodeLookup(db: D1Database, accountId: string, success: boolean) {
  await db.prepare(
    "INSERT INTO code_lookup_attempts (id, account_id, success) VALUES (?, ?, ?)",
  ).bind(crypto.randomUUID(), accountId, success ? 1 : 0).run();
}

async function selfProfileContext(user: PortalUser, profileId: string) {
  const { account, representative } = await ensureAccount(user);
  if (account.mode !== "self") {
    throw new PortalActionError("Ta operacja jest dostępna tylko właścicielowi własnego profilu.", 403);
  }
  if (!(await canManageProfile(account, profileId))) {
    throw new PortalActionError("Nie masz prawa zarządzać dostępem do tego profilu.", 403);
  }
  return { account, ownRepresentativeId: representative.id, db: portalDb() };
}

async function representativeByCode(
  db: D1Database,
  accountId: string,
  ownRepresentativeId: string,
  codeValue: string,
) {
  await ensureCodeLookupAllowed(db, accountId);
  const code = codeValue.trim().toUpperCase();
  const representative = await db.prepare(
    `SELECT r.id, r.account_id, r.account_code, r.organization_name, a.display_name
     FROM representative_profiles r
     JOIN accounts a ON a.id = r.account_id
     WHERE r.account_code = ?
       AND EXISTS (
         SELECT 1 FROM account_roles ar
         WHERE ar.account_id = r.account_id
           AND ar.role IN ('helper', 'volunteer', 'lawyer', 'organization_staff', 'system_admin')
       )
     LIMIT 1`,
  ).bind(code).first<RepresentativeTarget>();
  await recordCodeLookup(db, accountId, Boolean(representative));
  if (!representative) {
    throw new PortalActionError("Nie znaleziono konta osoby pomagającej o takim Account Code.", 404);
  }
  if (representative.id === ownRepresentativeId) {
    throw new PortalActionError("Nie możesz nadać dostępu własnemu kontu.", 400);
  }
  return representative;
}

export async function lookupSelfRepresentativeByCode(
  user: PortalUser,
  profileId: string,
  codeValue: string,
): Promise<V119RepresentativeLookup> {
  const { account, ownRepresentativeId, db } = await selfProfileContext(user, profileId);
  const representative = await representativeByCode(
    db,
    account.id,
    ownRepresentativeId,
    codeValue,
  );
  return {
    displayName: representative.display_name,
    organizationName: representative.organization_name,
    codeSuffix: representative.account_code.slice(-5),
  };
}

export async function activateSelfRepresentativeByCode(
  user: PortalUser,
  profileId: string,
  codeValue: string,
) {
  const { account, ownRepresentativeId, db } = await selfProfileContext(user, profileId);
  const representative = await representativeByCode(
    db,
    account.id,
    ownRepresentativeId,
    codeValue,
  );
  const existing = await db.prepare(
    "SELECT id, status FROM profile_access_grants WHERE profile_id = ? AND representative_id = ?",
  ).bind(profileId, representative.id).first<{ id: string; status: string }>();
  if (existing?.status === "active") {
    throw new PortalActionError("Ta osoba ma już aktywny dostęp do profilu.", 409);
  }

  const grantId = existing?.id ?? crypto.randomUUID();
  const grantStatement = existing
    ? db.prepare(
      `UPDATE profile_access_grants
       SET status = 'active', granted_by_account_id = ?, activated_at = CURRENT_TIMESTAMP, revoked_at = NULL
       WHERE id = ? AND profile_id = ? AND representative_id = ?`,
    ).bind(account.id, grantId, profileId, representative.id)
    : db.prepare(
      `INSERT INTO profile_access_grants
        (id, profile_id, representative_id, granted_by_account_id, status, activated_at)
       VALUES (?, ?, ?, ?, 'active', CURRENT_TIMESTAMP)`,
    ).bind(grantId, profileId, representative.id, account.id);

  await db.batch([
    grantStatement,
    db.prepare(
      `INSERT INTO audit_events
        (id, profile_id, actor_account_id, action, target_id, metadata_json)
       VALUES (?, ?, ?, 'access.code_activated_digital', ?, ?)`,
    ).bind(
      crypto.randomUUID(),
      profileId,
      account.id,
      grantId,
      JSON.stringify({
        method: "authenticated_profile_owner",
        codeSuffix: representative.account_code.slice(-5),
      }),
    ),
  ]);

  return {
    grantId,
    displayName: representative.display_name,
    organizationName: representative.organization_name,
    codeSuffix: representative.account_code.slice(-5),
    status: "active" as const,
  };
}
