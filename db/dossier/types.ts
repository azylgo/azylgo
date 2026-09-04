export type DossierStatus = "active" | "locked" | "deletion_pending" | "deleted";
export type ActorKind = "account" | "staff" | "service" | "system";

export type DossierRow = {
  id: string;
  owner_account_id: string;
  intake_id: string;
  status: DossierStatus;
  revision: number;
  last_mutation_id: string;
  created_at: string;
  updated_at: string;
};

export type ApplicantPrincipal = {
  kind: "account";
  id: string;
  authUserId: string;
  emailVerified: true;
};

export type StaffPrincipal = {
  kind: "staff";
  id: string;
  accountId: string;
  authUserId: string;
  capabilities: ReadonlySet<string>;
};

export type ServicePrincipal = {
  kind: "service";
  id: string;
  capabilities: ReadonlySet<string>;
};

export type DossierPrincipal = ApplicantPrincipal | StaffPrincipal | ServicePrincipal;

export type AuthorityContext = {
  principal: DossierPrincipal;
  dossier: DossierRow;
  capability: string;
  purposeKey: string;
  grantId?: string;
  assignmentId?: string;
  jitAccessId?: string;
  qualificationId?: string;
};

export type ApiMeta = {
  requestId: string;
  version?: number;
  nextCursor?: string;
};

export type StoredIdempotentResponse = {
  status: number;
  data: unknown;
};
