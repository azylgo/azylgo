import { dossierDb } from "@/db/dossier/database";
import { DossierError } from "@/db/dossier/errors";
import type { ApplicantPrincipal, ServicePrincipal, StaffPrincipal } from "@/db/dossier/types";
import { assertIntakeWorkspace } from "@/db/intake-r1";
import { ensureAccount, type AccountRole } from "@/db/portal";
import { getPortalUser, type PortalUser } from "@/lib/portal-auth";
import { headers } from "next/headers";

export type ApplicantSession = {
  user: PortalUser;
  principal: ApplicantPrincipal;
  intakeId: string;
};

export async function requireApplicantSession(): Promise<ApplicantSession> {
  const user = await getPortalUser();
  if (!user || !user.emailVerified) {
    throw new DossierError("AUTH_REQUIRED", "Authentication is required.", 401);
  }
  try {
    const workspace = await assertIntakeWorkspace(user);
    return {
      user,
      intakeId: workspace.intakeId,
      principal: {
        kind: "account",
        id: workspace.accountId,
        authUserId: user.authUserId,
        emailVerified: true,
      },
    };
  } catch (error) {
    if (error instanceof DossierError) throw error;
    throw new DossierError("FORBIDDEN", "A verified self-service workspace is required.", 403);
  }
}

type StaffRow = {
  id: string;
  account_id: string;
  access_subject: string;
  status: string;
};

export const EXTERNAL_PROFESSIONAL_ROLES: ReadonlySet<AccountRole> = new Set([
  "helper",
  "volunteer",
  "lawyer",
  "organization_staff",
]);

async function loadStaffPrincipal(
  db: D1Database,
  staff: StaffRow,
  authUserId: string,
): Promise<StaffPrincipal> {
  const rows = await db.prepare(`SELECT capability
    FROM staff_capability_assignments
    WHERE staff_id = ? AND status = 'active'
      AND valid_from <= CURRENT_TIMESTAMP
      AND (valid_until IS NULL OR valid_until > CURRENT_TIMESTAMP)`
  ).bind(staff.id).all<{ capability: string }>();
  return {
    kind: "staff",
    id: staff.id,
    accountId: staff.account_id,
    authUserId,
    capabilities: new Set(rows.results.map((row) => row.capability)),
  };
}

export async function requireStaffPrincipal(): Promise<StaffPrincipal> {
  const requestHeaders = await headers();
  const host = requestHeaders.get("host")?.toLowerCase().split(":", 1)[0] ?? "";
  const accessSubject = requestHeaders.get("x-azylgo-staff-subject") ?? "";
  if (host !== "staff.azylgo.pl" || !/^[A-Za-z0-9@._:-]{8,256}$/.test(accessSubject)) {
    throw new DossierError("AUTH_REQUIRED", "Verified staff access is required.", 401);
  }
  const db = dossierDb();
  const staff = await db.prepare(`SELECT id, account_id, access_subject, status
    FROM staff_identities
    WHERE access_subject = ? AND status = 'active'
    LIMIT 1`
  ).bind(accessSubject).first<StaffRow>();
  if (!staff || staff.status !== "active" || staff.access_subject !== accessSubject) {
    throw new DossierError("FORBIDDEN", "A verified staff identity is required.", 403);
  }
  return loadStaffPrincipal(db, staff, accessSubject);
}

export async function requireProfessionalPrincipal(): Promise<StaffPrincipal> {
  const user = await getPortalUser();
  if (!user || !user.emailVerified) {
    throw new DossierError("AUTH_REQUIRED", "Authentication is required.", 401);
  }
  const { account } = await ensureAccount(user);
  if (!account.roles.some((role) => EXTERNAL_PROFESSIONAL_ROLES.has(role))) {
    throw new DossierError("FORBIDDEN", "A professional portal role is required.", 403);
  }
  const db = dossierDb();
  const staff = await db.prepare(`SELECT id, account_id, access_subject, status
    FROM staff_identities
    WHERE account_id = ? AND status = 'active'
    LIMIT 1`
  ).bind(account.id).first<StaffRow>();
  if (!staff || staff.account_id !== account.id || staff.status !== "active") {
    throw new DossierError("FORBIDDEN", "An active verified professional identity is required.", 403);
  }
  return loadStaffPrincipal(db, staff, user.authUserId);
}

export async function requireWorkPrincipal(): Promise<StaffPrincipal> {
  const requestHeaders = await headers();
  const host = requestHeaders.get("host")?.toLowerCase().split(":", 1)[0] ?? "";
  return host === "staff.azylgo.pl"
    ? requireStaffPrincipal()
    : requireProfessionalPrincipal();
}

export function requireCapability(principal: StaffPrincipal | ServicePrincipal, capability: string) {
  if (!principal.capabilities.has(capability)) {
    throw new DossierError("FORBIDDEN", "The required capability is not assigned.", 403);
  }
}
