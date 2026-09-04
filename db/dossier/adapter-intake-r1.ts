import { getOwnedIntakeDocumentUpload, ensureIntakeDocumentDraft } from "@/db/intake-documents";
import { assertIntakeWorkspace, getIntakeR1State } from "@/db/intake-r1";
import type { PortalUser } from "@/lib/portal-auth";
import {
  dossierKeyring,
  encryptDossierJson,
  encryptDossierText,
  opaqueId,
} from "@/lib/server/crypto/dossier-envelope";
import { appendAudit } from "./audit";
import { DossierError } from "./errors";
import type { ApplicantPrincipal, DossierRow } from "./types";

export async function ensureApplicantDossier(input: {
  db: D1Database;
  user: PortalUser;
  principal: ApplicantPrincipal;
  requestId: string;
}) {
  const workspace = await assertIntakeWorkspace(input.user);
  if (workspace.accountId !== input.principal.id) {
    throw new DossierError("FORBIDDEN", "The intake workspace does not belong to this account.", 403);
  }
  const existing = await input.db.prepare(`SELECT id, owner_account_id, intake_id, status,
      revision, last_mutation_id, created_at, updated_at
    FROM dossiers WHERE owner_account_id = ? AND intake_id = ?`
  ).bind(input.principal.id, workspace.intakeId).first<DossierRow>();
  if (existing) return existing;

  const state = await getIntakeR1State(input.user);
  const dossierId = opaqueId("dos");
  const subjectId = opaqueId("sub");
  const mutationId = `bootstrap:${workspace.intakeId}`;
  const keyring = await dossierKeyring();
  const pii = await encryptDossierJson({
    givenNames: state.input.givenNames || null,
    familyName: state.input.familyName || null,
    birthDate: state.input.birthDate || null,
    citizenships: state.input.stateless ? [] : state.input.citizenships,
    stateless: state.input.stateless,
    phone: state.input.phone || null,
    tztcNumber: state.input.tztcNumber || null,
    identityMethod: state.input.identityMethod,
  }, { dossierId, kind: "subject", id: subjectId, version: 1 }, keyring);
  const results = await input.db.batch([
    input.db.prepare(`INSERT OR IGNORE INTO dossiers
        (id, owner_account_id, intake_id, last_mutation_id)
      VALUES (?, ?, ?, ?)`
    ).bind(dossierId, input.principal.id, workspace.intakeId, mutationId),
    input.db.prepare(`INSERT OR IGNORE INTO dossier_subjects
        (id, dossier_id, subject_kind, relationship_key, pii_envelope, pii_key_id,
         confirmed_by_account_id, confirmed_at)
      SELECT ?, id, 'primary', 'self', ?, ?, ?, CURRENT_TIMESTAMP
      FROM dossiers WHERE owner_account_id = ? AND intake_id = ?
        AND NOT EXISTS (
          SELECT 1 FROM dossier_subjects subject
          WHERE subject.dossier_id = dossiers.id
            AND subject.subject_kind = 'primary' AND subject.status = 'active'
        )`
    ).bind(
      subjectId, pii, keyring.currentId, input.principal.id,
      input.principal.id, workspace.intakeId,
    ),
    input.db.prepare(`INSERT OR IGNORE INTO dossier_ownership_history
        (id, dossier_id, previous_account_id, next_account_id, reason,
         operation_id, actor_account_id)
      SELECT ?, id, NULL, ?, 'intake_created', ?, ? FROM dossiers
      WHERE owner_account_id = ? AND intake_id = ?`
    ).bind(
      opaqueId("own"), input.principal.id, mutationId, input.principal.id,
      input.principal.id, workspace.intakeId,
    ),
    input.db.prepare(`INSERT OR IGNORE INTO legacy_entity_links
        (id, dossier_id, source_system, source_kind, source_id, target_kind, target_id,
         import_state)
      SELECT ?, id, 'intake_r1', 'draft', ?, 'dossier', id, 'verified'
      FROM dossiers WHERE owner_account_id = ? AND intake_id = ?`
    ).bind(
      opaqueId("link"), workspace.intakeId, input.principal.id, workspace.intakeId,
    ),
  ]);
  const dossier = await input.db.prepare(`SELECT id, owner_account_id, intake_id, status,
      revision, last_mutation_id, created_at, updated_at
    FROM dossiers WHERE owner_account_id = ? AND intake_id = ?`
  ).bind(input.principal.id, workspace.intakeId).first<DossierRow>();
  if (!dossier) {
    throw new DossierError("STORAGE_UNAVAILABLE", "The dossier could not be initialized.", 503);
  }
  if (Number(results[0]?.meta.changes ?? 0)) {
    await appendAudit({
      db: input.db,
      principal: input.principal,
      dossierId: dossier.id,
      action: "dossier.created_from_intake",
      targetKind: "dossier",
      targetId: dossier.id,
      targetVersion: dossier.revision,
      outcome: "succeeded",
      requestId: input.requestId,
      metadata: { intake_version: state.version, intake_status: state.status },
    });
  }
  return dossier;
}

export async function intakeUploadBridge(input: {
  user: PortalUser;
  requestId: string;
}) {
  const packageRow = await ensureIntakeDocumentDraft(input.user, input.requestId);
  return {
    kind: "intake_r1_bridge" as const,
    packageId: packageRow.id,
    createUrl: "/api/portal/intake/documents/uploads",
    method: "POST" as const,
    headers: { "content-type": "application/json" },
    createBody: {
      packageId: packageRow.id,
      clientUploadId: "<uuid-per-file>",
      originalFilename: "<filename>",
      contentType: "<accepted-content-type>",
      sizeBytes: "<positive-integer>",
    },
  };
}

export type ImportedIntakeAsset = {
  id: string;
  sourceFileId: string;
  storageKey: string;
  declaredContentType: string;
  verifiedContentType: string | null;
  sizeBytes: number;
  storageVersion: string | null;
  originalFilenameEncrypted: string;
};

export async function prepareIntakeAssetImports(input: {
  user: PortalUser;
  dossierId: string;
  fileIds: readonly string[];
}) {
  if (input.fileIds.length < 1 || input.fileIds.length > 100 || new Set(input.fileIds).size !== input.fileIds.length) {
    throw new DossierError("BAD_REQUEST", "intakeFileIds must contain 1 to 100 unique ids.");
  }
  const keyring = await dossierKeyring();
  const assets: ImportedIntakeAsset[] = [];
  for (const sourceFileId of input.fileIds) {
    if (!/^[A-Za-z0-9:_-]{8,160}$/.test(sourceFileId)) {
      throw new DossierError("BAD_REQUEST", "An intake file id is invalid.");
    }
    const file = await getOwnedIntakeDocumentUpload(input.user, sourceFileId);
    if (file.deleted || file.uploadStatus !== "stored" || !file.storedAt) {
      throw new DossierError("CONFLICT", "Every imported file must be completely stored.", 409);
    }
    const id = opaqueId("asset");
    assets.push({
      id,
      sourceFileId,
      storageKey: file.objectKey,
      declaredContentType: file.declaredContentType,
      verifiedContentType: file.verifiedContentType,
      sizeBytes: file.sizeBytes,
      storageVersion: file.objectVersion,
      originalFilenameEncrypted: await encryptDossierText(
        file.originalFilename,
        { dossierId: input.dossierId, kind: "asset-filename", id, version: 1 },
        keyring,
      ),
    });
  }
  return assets;
}
