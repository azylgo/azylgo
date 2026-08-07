import type { PortalUser } from "../lib/portal-auth";
import {
  ensureAccount,
  portalDb,
  PortalActionError,
  type PortalAccount,
} from "./portal";
import { ensureV118Schema } from "./v118";

const TOKEN_BYTES = 32;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const INVITATION_LIFETIME_DAYS = 7;
const MAX_INVITATIONS_PER_HOUR = 10;

export type V120HandoverStatus = "pending" | "claiming" | "claimed" | "cancelled" | "expired";

export type V120HandoverInvitation = {
  id: string;
  profileId: string;
  profileName: string;
  email: string;
  status: V120HandoverStatus;
  createdAt: string;
  expiresAt: string;
  claimedAt: string | null;
};

export type V120HandoverPreview = {
  profileId: string;
  profileName: string;
  invitedByName: string;
  organizationName: string | null;
  email: string;
  expiresAt: string;
};

type InvitationRow = {
  id: string;
  profile_id: string;
  email: string;
  status: V120HandoverStatus;
  invited_by_account_id: string;
  claimed_by_account_id: string | null;
  current_owner_account_id: string;
  expires_at: string;
  created_at: string;
  claimed_at: string | null;
  full_name: string;
  invited_by_name: string;
  organization_name: string | null;
};

const V120_HANDOVER_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS profile_handover_invitations (
    id TEXT PRIMARY KEY,
    profile_id TEXT NOT NULL,
    email TEXT NOT NULL COLLATE NOCASE,
    token_hash TEXT NOT NULL UNIQUE,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'claiming', 'claimed', 'cancelled', 'expired')),
    invited_by_account_id TEXT NOT NULL,
    claimed_by_account_id TEXT,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    claimed_at TEXT,
    cancelled_at TEXT,
    FOREIGN KEY (profile_id) REFERENCES person_profiles(id),
    FOREIGN KEY (invited_by_account_id) REFERENCES accounts(id),
    FOREIGN KEY (claimed_by_account_id) REFERENCES accounts(id)
  )`,
  "CREATE UNIQUE INDEX IF NOT EXISTS profile_handover_token_unique ON profile_handover_invitations(token_hash)",
  "CREATE UNIQUE INDEX IF NOT EXISTS profile_handover_active_profile_unique ON profile_handover_invitations(profile_id) WHERE status IN ('pending', 'claiming')",
  "CREATE INDEX IF NOT EXISTS profile_handover_profile_status_idx ON profile_handover_invitations(profile_id, status, created_at)",
  "CREATE INDEX IF NOT EXISTS profile_handover_email_status_idx ON profile_handover_invitations(email, status, expires_at)",
  "CREATE INDEX IF NOT EXISTS profile_handover_inviter_idx ON profile_handover_invitations(invited_by_account_id, created_at)",
] as const;

export async function ensureV120HandoverSchema(db = portalDb()) {
  await db.batch(V120_HANDOVER_SCHEMA.map((statement) => db.prepare(statement)));
}

function normalizedEmail(value: string) {
  return value.trim().toLowerCase();
}

function validEmail(value: string) {
  return value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function emailDomain(value: string) {
  return value.split("@")[1] ?? "";
}

function randomToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(TOKEN_BYTES));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/u, "");
}

async function hashToken(token: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function assertToken(token: string) {
  if (!TOKEN_PATTERN.test(token)) {
    throw new PortalActionError("Link dostępu jest nieprawidłowy.", 400);
  }
}

async function cleanupInvitationStates(db: D1Database) {
  await db.batch([
    db.prepare(
      `UPDATE profile_handover_invitations
       SET status = 'expired', updated_at = CURRENT_TIMESTAMP
       WHERE status = 'pending' AND expires_at <= CURRENT_TIMESTAMP`,
    ),
    db.prepare(
      `UPDATE profile_handover_invitations
       SET status = 'expired', updated_at = CURRENT_TIMESTAMP
       WHERE status = 'claiming' AND expires_at <= CURRENT_TIMESTAMP
         AND EXISTS (
           SELECT 1 FROM person_profiles profile
           WHERE profile.id = profile_handover_invitations.profile_id
             AND profile.created_by_account_id = profile_handover_invitations.invited_by_account_id
         )`,
    ),
    db.prepare(
      `UPDATE profile_handover_invitations
       SET status = 'pending', updated_at = CURRENT_TIMESTAMP
       WHERE status = 'claiming' AND claimed_by_account_id IS NULL
         AND updated_at <= datetime('now', '-5 minutes')
         AND expires_at > CURRENT_TIMESTAMP`,
    ),
  ]);
}

async function recordAudit(
  db: D1Database,
  accountId: string,
  profileId: string,
  action: string,
  targetId: string,
  metadata: Record<string, string>,
) {
  await db.prepare(
    `INSERT INTO audit_events
      (id, profile_id, actor_account_id, action, target_id, metadata_json)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).bind(
    crypto.randomUUID(),
    profileId,
    accountId,
    action,
    targetId,
    JSON.stringify(metadata),
  ).run();
}

async function helperContext(user: PortalUser) {
  const { account } = await ensureAccount(user);
  if (account.mode !== "helper") {
    throw new PortalActionError("Tylko konto osoby pomagającej może przekazać utworzony profil.", 403);
  }
  const db = portalDb();
  await ensureV120HandoverSchema(db);
  await cleanupInvitationStates(db);
  return { account, db };
}

async function selfContext(user: PortalUser) {
  const { account } = await ensureAccount(user);
  if (account.mode !== "self") {
    throw new PortalActionError("Profil może przejąć wyłącznie osoba korzystająca z własnego konta.", 403);
  }
  const db = portalDb();
  await ensureV120HandoverSchema(db);
  await cleanupInvitationStates(db);
  return { account, db };
}

function mapInvitation(row: {
  id: string;
  profile_id: string;
  full_name: string;
  email: string;
  status: V120HandoverStatus;
  created_at: string;
  expires_at: string;
  claimed_at: string | null;
}): V120HandoverInvitation {
  return {
    id: row.id,
    profileId: row.profile_id,
    profileName: row.full_name,
    email: row.email,
    status: row.status,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    claimedAt: row.claimed_at,
  };
}

async function assertNoOrganizationAccess(db: D1Database, profileId: string) {
  const organizationAccess = await db.prepare(
    `SELECT id FROM organization_profile_access
     WHERE profile_id = ? AND status = 'active' LIMIT 1`,
  ).bind(profileId).first<{ id: string }>();
  if (organizationAccess) {
    throw new PortalActionError(
      "Profil jest nadal udostępniony zespołowi. Najpierw odłącz go od zespołu, aby osoba mogła zobaczyć i kontrolować cały dostęp.",
      409,
    );
  }
}

export async function listManagedProfileHandoverInvitations(user: PortalUser) {
  const { account, db } = await helperContext(user);
  const rows = await db.prepare(
    `SELECT invitation.id, invitation.profile_id, profile.full_name, invitation.email,
      invitation.status, invitation.created_at, invitation.expires_at, invitation.claimed_at
     FROM profile_handover_invitations invitation
     JOIN person_profiles profile ON profile.id = invitation.profile_id
     WHERE invitation.invited_by_account_id = ? AND profile.deleted_at IS NULL
     ORDER BY invitation.created_at DESC, invitation.id DESC
     LIMIT 50`,
  ).bind(account.id).all<{
    id: string;
    profile_id: string;
    full_name: string;
    email: string;
    status: V120HandoverStatus;
    created_at: string;
    expires_at: string;
    claimed_at: string | null;
  }>();
  return rows.results.map(mapInvitation);
}

export async function createManagedProfileHandoverInvitation(
  user: PortalUser,
  profileId: string,
  emailValue: string,
) {
  const { account, db } = await helperContext(user);
  const email = normalizedEmail(emailValue);
  if (!validEmail(email)) throw new PortalActionError("Podaj poprawny adres e-mail osoby.", 400);
  if (email === normalizedEmail(account.email)) {
    throw new PortalActionError("Podaj adres e-mail osoby, której profil przekazujesz.", 400);
  }

  const profile = await db.prepare(
    `SELECT id, full_name FROM person_profiles
     WHERE id = ? AND created_by_account_id = ? AND deleted_at IS NULL
     LIMIT 1`,
  ).bind(profileId, account.id).first<{ id: string; full_name: string }>();
  if (!profile) {
    throw new PortalActionError("Możesz przekazać tylko profil utworzony przez swoje konto.", 403);
  }
  await assertNoOrganizationAccess(db, profile.id);

  const activeClaim = await db.prepare(
    `SELECT id FROM profile_handover_invitations
     WHERE profile_id = ? AND invited_by_account_id = ? AND status = 'claiming'
     LIMIT 1`,
  ).bind(profile.id, account.id).first<{ id: string }>();
  if (activeClaim) {
    throw new PortalActionError("Ta osoba właśnie potwierdza przejęcie profilu. Nie twórz nowego linku.", 409);
  }

  const recent = await db.prepare(
    `SELECT COUNT(*) AS count FROM profile_handover_invitations
     WHERE invited_by_account_id = ? AND created_at >= datetime('now', '-1 hour')`,
  ).bind(account.id).first<{ count: number }>();
  if (Number(recent?.count ?? 0) >= MAX_INVITATIONS_PER_HOUR) {
    throw new PortalActionError("Utworzono zbyt wiele linków. Spróbuj ponownie za godzinę.", 429);
  }

  const token = randomToken();
  const tokenHash = await hashToken(token);
  const invitationId = crypto.randomUUID();
  try {
    await db.batch([
      db.prepare(
        `UPDATE profile_handover_invitations
         SET status = 'cancelled', cancelled_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
         WHERE profile_id = ? AND invited_by_account_id = ? AND status = 'pending'`,
      ).bind(profile.id, account.id),
      db.prepare(
        `INSERT INTO profile_handover_invitations
          (id, profile_id, email, token_hash, invited_by_account_id, expires_at)
         VALUES (?, ?, ?, ?, ?, datetime('now', '+${INVITATION_LIFETIME_DAYS} days'))`,
      ).bind(invitationId, profile.id, email, tokenHash, account.id),
      db.prepare(
        `INSERT INTO audit_events
          (id, profile_id, actor_account_id, action, target_id, metadata_json)
         VALUES (?, ?, ?, 'access.handover_invited', ?, ?)`,
      ).bind(
        crypto.randomUUID(),
        profile.id,
        account.id,
        invitationId,
        JSON.stringify({
          method: "single_use_capability_link",
          emailDomain: emailDomain(email),
          expiresInDays: String(INVITATION_LIFETIME_DAYS),
        }),
      ),
    ]);
  } catch (error) {
    const claiming = await db.prepare(
      `SELECT id FROM profile_handover_invitations
       WHERE profile_id = ? AND status = 'claiming' LIMIT 1`,
    ).bind(profile.id).first<{ id: string }>();
    if (claiming) {
      throw new PortalActionError("Ta osoba właśnie potwierdza przejęcie profilu. Nie twórz nowego linku.", 409);
    }
    throw error;
  }

  const invitation = await db.prepare(
    `SELECT invitation.id, invitation.profile_id, profile.full_name, invitation.email,
      invitation.status, invitation.created_at, invitation.expires_at, invitation.claimed_at
     FROM profile_handover_invitations invitation
     JOIN person_profiles profile ON profile.id = invitation.profile_id
     WHERE invitation.id = ?`,
  ).bind(invitationId).first<{
    id: string;
    profile_id: string;
    full_name: string;
    email: string;
    status: V120HandoverStatus;
    created_at: string;
    expires_at: string;
    claimed_at: string | null;
  }>();
  if (!invitation) throw new PortalActionError("Nie udało się utworzyć linku dostępu.", 503);

  return {
    invitation: mapInvitation(invitation),
    claimPath: `/konto/przejmij#${token}`,
  };
}

export async function cancelManagedProfileHandoverInvitation(user: PortalUser, invitationId: string) {
  const { account, db } = await helperContext(user);
  const invitation = await db.prepare(
    `SELECT id, profile_id FROM profile_handover_invitations
     WHERE id = ? AND invited_by_account_id = ? AND status = 'pending'`,
  ).bind(invitationId, account.id).first<{ id: string; profile_id: string }>();
  if (!invitation) throw new PortalActionError("Nie znaleziono aktywnego linku do anulowania.", 404);

  const result = await db.prepare(
    `UPDATE profile_handover_invitations
     SET status = 'cancelled', cancelled_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
     WHERE id = ? AND invited_by_account_id = ? AND status = 'pending'`,
  ).bind(invitation.id, account.id).run();
  if (!result.meta.changes) throw new PortalActionError("Link został już użyty albo anulowany.", 409);
  await recordAudit(db, account.id, invitation.profile_id, "access.handover_cancelled", invitation.id, {
    method: "helper_cancelled",
  });
}

async function invitationForToken(
  db: D1Database,
  account: PortalAccount,
  token: string,
): Promise<InvitationRow> {
  assertToken(token);
  const tokenHash = await hashToken(token);
  const email = normalizedEmail(account.email);
  const invitation = await db.prepare(
    `SELECT invitation.id, invitation.profile_id, invitation.email, invitation.status,
      invitation.invited_by_account_id, invitation.claimed_by_account_id,
      invitation.expires_at, invitation.created_at, invitation.claimed_at,
      profile.created_by_account_id AS current_owner_account_id,
      profile.full_name, inviter.display_name AS invited_by_name,
      representative.organization_name
     FROM profile_handover_invitations invitation
     JOIN person_profiles profile ON profile.id = invitation.profile_id AND profile.deleted_at IS NULL
     JOIN accounts inviter ON inviter.id = invitation.invited_by_account_id
     LEFT JOIN representative_profiles representative ON representative.account_id = inviter.id
     WHERE invitation.token_hash = ?
       AND invitation.email = ? COLLATE NOCASE
       AND (
         (
           invitation.status = 'pending'
           AND invitation.expires_at > CURRENT_TIMESTAMP
           AND profile.created_by_account_id = invitation.invited_by_account_id
         )
         OR (
           invitation.status = 'claiming'
           AND invitation.claimed_by_account_id = ?
           AND profile.created_by_account_id IN (invitation.invited_by_account_id, ?)
         )
         OR (
           invitation.status = 'claimed'
           AND invitation.claimed_by_account_id = ?
           AND profile.created_by_account_id IN (invitation.invited_by_account_id, ?)
         )
       )
     LIMIT 1`,
  ).bind(tokenHash, email, account.id, account.id, account.id, account.id).first<InvitationRow>();
  if (!invitation) {
    throw new PortalActionError(
      "Link wygasł, został użyty albo jest przypisany do innego adresu e-mail.",
      404,
    );
  }
  return invitation;
}

async function assertNoAutomaticMerge(db: D1Database, accountId: string, profileId: string) {
  const existing = await db.prepare(
    `SELECT id FROM person_profiles
     WHERE created_by_account_id = ? AND deleted_at IS NULL AND id != ?
     ORDER BY created_at LIMIT 1`,
  ).bind(accountId, profileId).first<{ id: string }>();
  if (existing) {
    throw new PortalActionError(
      "To konto ma już własny profil. AzylGo nie łączy profili automatycznie — oba pozostają bez zmian.",
      409,
    );
  }
}

export async function previewManagedProfileHandover(user: PortalUser, token: string): Promise<V120HandoverPreview> {
  const { account, db } = await selfContext(user);
  const invitation = await invitationForToken(db, account, token);
  await assertNoAutomaticMerge(db, account.id, invitation.profile_id);
  await assertNoOrganizationAccess(db, invitation.profile_id);
  return {
    profileId: invitation.profile_id,
    profileName: invitation.full_name,
    invitedByName: invitation.invited_by_name,
    organizationName: invitation.organization_name,
    email: invitation.email,
    expiresAt: invitation.expires_at,
  };
}

export async function claimManagedProfileHandover(user: PortalUser, token: string) {
  const { account, db } = await selfContext(user);
  let invitation = await invitationForToken(db, account, token);

  if (invitation.status === "claimed" && invitation.current_owner_account_id === account.id) {
    return {
      profileId: invitation.profile_id,
      profileName: invitation.full_name,
      helperAccessContinues: true as const,
    };
  }

  await assertNoAutomaticMerge(db, account.id, invitation.profile_id);
  await assertNoOrganizationAccess(db, invitation.profile_id);
  await ensureV118Schema(db);

  const onboardingConflict = await db.prepare(
    `SELECT profile_id FROM v118_profile_onboardings
     WHERE account_id = ? AND profile_id != ? LIMIT 1`,
  ).bind(account.id, invitation.profile_id).first<{ profile_id: string }>();
  if (onboardingConflict) {
    throw new PortalActionError(
      "Na tym koncie rozpoczęto już pracę z innym profilem. Profile nie zostaną połączone automatycznie.",
      409,
    );
  }

  if (invitation.status === "pending") {
    const lock = await db.prepare(
      `UPDATE profile_handover_invitations
       SET status = 'claiming', claimed_by_account_id = ?, updated_at = CURRENT_TIMESTAMP
       WHERE id = ? AND status = 'pending' AND expires_at > CURRENT_TIMESTAMP`,
    ).bind(account.id, invitation.id).run();
    if (!lock.meta.changes) throw new PortalActionError("Ten link został już użyty.", 409);
    invitation = await invitationForToken(db, account, token);
  }

  if (invitation.claimed_by_account_id !== account.id) {
    throw new PortalActionError("Ten link jest już używany przez inne konto.", 409);
  }

  let ownershipChangedThisAttempt = false;
  try {
    const lockedProfile = await db.prepare(
      `SELECT profile.created_by_account_id AS current_owner_account_id
       FROM profile_handover_invitations invitation
       JOIN person_profiles profile ON profile.id = invitation.profile_id
       WHERE invitation.id = ?
         AND invitation.status IN ('claiming', 'claimed')
         AND invitation.claimed_by_account_id = ?
         AND profile.created_by_account_id IN (invitation.invited_by_account_id, ?)
         AND profile.deleted_at IS NULL
         AND NOT EXISTS (
           SELECT 1 FROM organization_profile_access access
           WHERE access.profile_id = profile.id AND access.status = 'active'
         )
       LIMIT 1`,
    ).bind(invitation.id, account.id, account.id).first<{ current_owner_account_id: string }>();
    if (!lockedProfile) throw new PortalActionError("Profil nie jest już gotowy do przekazania.", 409);

    const representative = await db.prepare(
      `SELECT id FROM representative_profiles WHERE account_id = ? LIMIT 1`,
    ).bind(invitation.invited_by_account_id).first<{ id: string }>();
    if (!representative) throw new PortalActionError("Konto osoby pomagającej nie jest już dostępne.", 409);

    if (lockedProfile.current_owner_account_id === invitation.invited_by_account_id) {
      const ownerUpdate = await db.prepare(
        `UPDATE person_profiles
         SET created_by_account_id = ?, updated_at = CURRENT_TIMESTAMP
         WHERE id = ? AND created_by_account_id = ? AND deleted_at IS NULL
           AND NOT EXISTS (
             SELECT 1 FROM person_profiles existing
             WHERE existing.created_by_account_id = ?
               AND existing.deleted_at IS NULL
               AND existing.id != ?
           )
           AND NOT EXISTS (
             SELECT 1 FROM organization_profile_access access
             WHERE access.profile_id = person_profiles.id AND access.status = 'active'
           )`,
      ).bind(
        account.id,
        invitation.profile_id,
        invitation.invited_by_account_id,
        account.id,
        invitation.profile_id,
      ).run();
      if (!ownerUpdate.meta.changes) {
        throw new PortalActionError(
          "Profil nie może zostać przekazany. Żaden istniejący profil nie został zmieniony.",
          409,
        );
      }
      ownershipChangedThisAttempt = true;
    }

    const grantId = crypto.randomUUID();
    await db.batch([
      db.prepare(
        `INSERT INTO profile_access_grants
          (id, profile_id, representative_id, granted_by_account_id, status, activated_at)
         VALUES (?, ?, ?, ?, 'active', CURRENT_TIMESTAMP)
         ON CONFLICT(profile_id, representative_id) DO UPDATE SET
           granted_by_account_id = excluded.granted_by_account_id,
           status = 'active', activated_at = CURRENT_TIMESTAMP, revoked_at = NULL`,
      ).bind(grantId, invitation.profile_id, representative.id, account.id),
      db.prepare(
        `UPDATE profile_email_access
         SET status = 'revoked', revoked_at = COALESCE(revoked_at, CURRENT_TIMESTAMP)
         WHERE profile_id = ? AND email = ? COLLATE NOCASE AND status = 'active'`,
      ).bind(invitation.profile_id, invitation.email),
      db.prepare(
        `UPDATE v118_profile_onboardings
         SET account_id = ?, updated_at = CURRENT_TIMESTAMP
         WHERE profile_id = ? AND account_id = ?`,
      ).bind(account.id, invitation.profile_id, invitation.invited_by_account_id),
      db.prepare(
        `UPDATE profile_handover_invitations
         SET status = 'claimed', claimed_by_account_id = ?, claimed_at = COALESCE(claimed_at, CURRENT_TIMESTAMP),
           updated_at = CURRENT_TIMESTAMP
         WHERE id = ? AND status IN ('claiming', 'claimed') AND claimed_by_account_id = ?`,
      ).bind(account.id, invitation.id, account.id),
      db.prepare(
        `INSERT INTO audit_events
          (id, profile_id, actor_account_id, action, target_id, metadata_json)
         VALUES (?, ?, ?, 'profile.owner_transferred', ?, ?)`,
      ).bind(
        crypto.randomUUID(),
        invitation.profile_id,
        account.id,
        invitation.id,
        JSON.stringify({
          method: "single_use_email_handover",
          helperAccessContinues: "true",
          automaticMerge: "false",
          organizationAccessAtClaim: "none",
          recoveredInterruptedClaim: String(!ownershipChangedThisAttempt),
        }),
      ),
      db.prepare(
        `INSERT INTO audit_events
          (id, profile_id, actor_account_id, action, target_id, metadata_json)
         VALUES (?, ?, ?, 'access.handover_claimed', ?, ?)`,
      ).bind(
        crypto.randomUUID(),
        invitation.profile_id,
        account.id,
        invitation.id,
        JSON.stringify({
          emailDomain: emailDomain(invitation.email),
          helperAccessContinues: "true",
        }),
      ),
    ]);

    return {
      profileId: invitation.profile_id,
      profileName: invitation.full_name,
      helperAccessContinues: true as const,
    };
  } catch (error) {
    if (ownershipChangedThisAttempt) {
      await db.prepare(
        `UPDATE person_profiles
         SET created_by_account_id = ?, updated_at = CURRENT_TIMESTAMP
         WHERE id = ? AND created_by_account_id = ? AND deleted_at IS NULL`,
      ).bind(invitation.invited_by_account_id, invitation.profile_id, account.id).run();
    }
    throw error;
  }
}
