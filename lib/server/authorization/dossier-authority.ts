import type { AuthorityContext, DossierRow, StaffPrincipal } from "@/db/dossier/types";
import { DossierError } from "@/db/dossier/errors";
import { requireCapability } from "./principal";

export const DOSSIER_CAPABILITIES = {
  read: "dossier.read",
  review: "dossier.review",
  deadlineConfirm: "deadline.confirm",
  draftReview: "draft.review",
  export: "dossier.export",
  grantAdmin: "dossier.grant.admin",
  ops: "operations.manage",
  staffAdmin: "staff.manage",
  governance: "governance.manage",
  audit: "audit.read",
  privacy: "privacy.manage",
} as const;

export async function ownedDossier(
  db: D1Database,
  accountId: string,
  dossierId?: string,
) {
  const row = dossierId
    ? await db.prepare(`SELECT id, owner_account_id, intake_id, status, revision,
        last_mutation_id, created_at, updated_at
      FROM dossiers WHERE id = ? AND owner_account_id = ?`
      ).bind(dossierId, accountId).first<DossierRow>()
    : await db.prepare(`SELECT id, owner_account_id, intake_id, status, revision,
        last_mutation_id, created_at, updated_at
      FROM dossiers WHERE owner_account_id = ?`
      ).bind(accountId).first<DossierRow>();
  if (!row || row.status === "deleted") {
    throw new DossierError("NOT_FOUND", "The dossier was not found.", 404);
  }
  return row;
}

export function assertDossierMutable(dossier: DossierRow) {
  if (dossier.status !== "active") {
    throw new DossierError("DOSSIER_LOCKED", "The dossier cannot be changed in its current state.", 423);
  }
}

type AuthorityRow = {
  assignment_id: string | null;
  grant_id: string | null;
  jit_access_id: string | null;
};

export async function requireStaffDossierAuthority(input: {
  db: D1Database;
  principal: StaffPrincipal;
  dossierId: string;
  capability: string;
  purposeKey: string;
  resourceKind: string;
  resourceId?: string;
  action: string;
  qualificationLevel?: "R1" | "R2" | "R3";
}): Promise<AuthorityContext> {
  requireCapability(input.principal, input.capability);
  const dossier = await input.db.prepare(`SELECT id, owner_account_id, intake_id, status,
      revision, last_mutation_id, created_at, updated_at
    FROM dossiers WHERE id = ? AND status <> 'deleted'`
  ).bind(input.dossierId).first<DossierRow>();
  if (!dossier) throw new DossierError("NOT_FOUND", "The dossier was not found.", 404);

  const resourceId = input.resourceId ?? "*";
  const authority = await input.db.prepare(`SELECT
      (SELECT id FROM dossier_queue_assignments
       WHERE dossier_id = ? AND staff_id = ? AND status = 'active'
         AND (valid_until IS NULL OR valid_until > CURRENT_TIMESTAMP)
       ORDER BY created_at DESC LIMIT 1) AS assignment_id,
      (SELECT grant.id FROM dossier_grants grant
       JOIN dossier_grant_scopes scope ON scope.grant_id = grant.id
       WHERE grant.dossier_id = ?
         AND (
           (grant.grantee_kind = 'staff' AND grant.grantee_id = ?)
           OR (grant.grantee_kind = 'organization' AND EXISTS (
             SELECT 1 FROM dossier_professional_organization_memberships membership
             JOIN dossier_professional_organizations organization
               ON organization.id = membership.organization_id
             WHERE membership.organization_id = grant.grantee_id
               AND membership.staff_id = ? AND membership.status = 'active'
               AND (membership.valid_until IS NULL OR membership.valid_until > CURRENT_TIMESTAMP)
               AND organization.status = 'verified'
           ))
         )
         AND grant.status = 'active' AND grant.valid_from <= CURRENT_TIMESTAMP
         AND grant.valid_until > CURRENT_TIMESTAMP
         AND scope.resource_kind IN (?, '*')
         AND scope.resource_id IN (?, '*') AND scope.action IN (?, '*')
       ORDER BY grant.created_at DESC LIMIT 1) AS grant_id,
      (SELECT id FROM dossier_jit_access
       WHERE dossier_id = ? AND staff_id = ? AND status = 'approved'
         AND valid_until > CURRENT_TIMESTAMP
         AND requested_resource_kind IN (?, '*')
         AND requested_resource_id IN (?, '*')
       ORDER BY approved_at DESC LIMIT 1) AS jit_access_id`
  ).bind(
    dossier.id, input.principal.id,
    dossier.id, input.principal.id, input.principal.id,
    input.resourceKind, resourceId, input.action,
    dossier.id, input.principal.id, input.resourceKind, resourceId,
  ).first<AuthorityRow>();
  if (!authority || (!authority.assignment_id && !authority.grant_id && !authority.jit_access_id)) {
    throw new DossierError("FORBIDDEN", "No active dossier assignment, grant, or JIT access exists.", 403);
  }

  let qualificationId: string | undefined;
  if (input.qualificationLevel) {
    const allowedLevels = input.qualificationLevel === "R3"
      ? ["R3"]
      : input.qualificationLevel === "R2"
        ? ["R2", "R3"]
        : ["R1", "R2", "R3"];
    const placeholders = allowedLevels.map(() => "?").join(",");
    const qualification = await input.db.prepare(`SELECT id FROM professional_qualifications
      WHERE staff_id = ? AND status = 'verified' AND review_level IN (${placeholders})
        AND (valid_until IS NULL OR valid_until > CURRENT_TIMESTAMP)
      ORDER BY CASE review_level WHEN 'R3' THEN 0 ELSE 1 END, verified_at DESC LIMIT 1`
    ).bind(input.principal.id, ...allowedLevels).first<{ id: string }>();
    if (!qualification) {
      throw new DossierError("QUALIFICATION_REQUIRED", "A current professional qualification is required.", 403);
    }
    qualificationId = qualification.id;
  }

  return {
    principal: input.principal,
    dossier,
    capability: input.capability,
    purposeKey: input.purposeKey,
    ...(authority.grant_id ? { grantId: authority.grant_id } : {}),
    ...(authority.assignment_id ? { assignmentId: authority.assignment_id } : {}),
    ...(authority.jit_access_id ? { jitAccessId: authority.jit_access_id } : {}),
    ...(qualificationId ? { qualificationId } : {}),
  };
}
