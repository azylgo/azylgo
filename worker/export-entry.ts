import { appendAudit } from "../db/dossier/audit";
import {
  canonicalJson,
  decryptDossierJson,
  decryptDossierText,
  opaqueId,
} from "../lib/server/crypto/dossier-envelope";
import {
  createDossierExportManifest,
  parseDossierExportMessage,
  type DossierExportKind,
  type DossierExportManifest,
  type DossierExportManifestFile,
} from "../lib/infra/export-contract";
import {
  createExportArchive,
  createPortablePdf,
  inspectByteStream,
  sha256Bytes,
  type ExportArchiveSource,
} from "../lib/infra/export-artifacts";
import { recordSafeTelemetry } from "../lib/infra/safe-observability";

type Metrics = { writeDataPoint(point: { blobs?: string[]; doubles?: number[]; indexes?: string[] }): void };
type InternalFetcher = { fetch(request: Request): Promise<Response> };
type ExportEnv = {
  DB: D1Database;
  DOCUMENTS: R2Bucket;
  DERIVATIVES: R2Bucket;
  EXPORTS: R2Bucket;
  NOTIFICATION_QUEUE: Queue<{ schemaVersion: 1; jobId: string }>;
  ASSET_SERVICE: InternalFetcher;
  EXPORT_METRICS?: Metrics;
  INTAKE_PII_KEY_ID?: string;
  INTAKE_PII_KEY_CURRENT?: unknown;
  INTAKE_PII_KEY_PREVIOUS_ID?: string;
  INTAKE_PII_KEY_PREVIOUS?: unknown;
};

const EXPORT_FONT_SHA256 = "ae7b7855e115a5966d8b1b3f80f254ccc117ec86f9965e202ee2940453837280";
const MAX_EXPORT_BYTES = 512 * 1024 * 1024;

type ExportRow = {
  id: string;
  dossier_id: string;
  export_kind: DossierExportKind;
  status: string;
  requested_by_kind: "account" | "staff";
  requested_by_id: string;
  requested_source_revision: number;
  target_resource_kind: "document" | "draft" | null;
  target_resource_id: string | null;
  attempt_count: number;
  lease_owner: string;
  expires_at: string;
  created_at: string;
};

type OutputArtifact = {
  body: Uint8Array | ReadableStream<Uint8Array>;
  contentType: "application/pdf" | "application/zip";
  extension: "pdf" | "zip";
  manifest: DossierExportManifest;
  knownSize?: number;
  knownSha256?: string;
  archiveCompletion?: Promise<{ sizeBytes: number; sha256: string }>;
};

class ExportFailure extends Error {
  constructor(
    readonly code: string,
    readonly retryable: boolean,
    readonly delaySeconds = 60,
  ) {
    super(code);
  }
}

function timestamp(value: string) {
  const normalized = /[zZ]|[+-]\d{2}:\d{2}$/.test(value) ? value : `${value.replace(" ", "T")}Z`;
  const parsed = new Date(normalized);
  if (!Number.isFinite(parsed.getTime())) throw new ExportFailure("INVALID_EXPORT_TIMESTAMP", false);
  return parsed.toISOString();
}

function extensionFor(contentType: string) {
  const extensions: Record<string, string> = {
    "application/pdf": "pdf",
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/tiff": "tiff",
    "image/webp": "webp",
    "text/plain": "txt",
  };
  return extensions[contentType.toLowerCase()] ?? "bin";
}

async function loadExportFont(env: ExportEnv) {
  const response = await env.ASSET_SERVICE.fetch(new Request(
    "https://azylgo.internal/legal-forms/fonts/DejaVuSans.ttf",
    { headers: { "cache-control": "no-store" } },
  ));
  const declared = Number(response.headers.get("content-length") ?? 0);
  if (!response.ok || (declared && (declared < 100_000 || declared > 1_000_000))) {
    await response.body?.cancel();
    throw new ExportFailure("EXPORT_FONT_UNAVAILABLE", true, 300);
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.byteLength < 100_000 || bytes.byteLength > 1_000_000 || sha256Bytes(bytes) !== EXPORT_FONT_SHA256) {
    throw new ExportFailure("EXPORT_FONT_INTEGRITY_FAILED", false);
  }
  return bytes;
}

async function claimExport(db: D1Database, exportId: string) {
  const leaseOwner = `exporter_${crypto.randomUUID()}`;
  const leaseExpiresAt = new Date(Date.now() + 15 * 60_000).toISOString();
  const result = await db.prepare(`UPDATE dossier_exports
      SET status = 'building', attempt_count = attempt_count + 1,
        lease_owner = ?, lease_expires_at = ?, next_attempt_at = NULL,
        revision = revision + 1, updated_at = CURRENT_TIMESTAMP
    WHERE id = ? AND datetime(expires_at) > CURRENT_TIMESTAMP AND attempt_count < 6
      AND (
        (status = 'queued' AND (next_attempt_at IS NULL OR datetime(next_attempt_at) <= CURRENT_TIMESTAMP))
        OR (status = 'building' AND (lease_expires_at IS NULL OR datetime(lease_expires_at) <= CURRENT_TIMESTAMP))
      )`
  ).bind(leaseOwner, leaseExpiresAt, exportId).run();
  if (!Number(result.meta.changes ?? 0)) return null;
  return db.prepare(`SELECT id, dossier_id, export_kind, status, requested_by_kind,
      requested_by_id, requested_source_revision, target_resource_kind, target_resource_id,
      attempt_count, lease_owner, expires_at, created_at
    FROM dossier_exports WHERE id = ? AND status = 'building' AND lease_owner = ?`
  ).bind(exportId, leaseOwner).first<ExportRow>();
}

async function releaseFailedExport(env: ExportEnv, row: ExportRow, failure: ExportFailure) {
  const exhausted = row.attempt_count >= 6;
  const retryable = failure.retryable && !exhausted && Date.parse(row.expires_at) > Date.now();
  const nextAttemptAt = retryable
    ? new Date(Date.now() + failure.delaySeconds * 1_000).toISOString()
    : null;
  await env.DB.prepare(`UPDATE dossier_exports
      SET status = ?, failure_code = ?, lease_owner = NULL, lease_expires_at = NULL,
        next_attempt_at = ?, revision = revision + 1, updated_at = CURRENT_TIMESTAMP
    WHERE id = ? AND status = 'building' AND lease_owner = ?`
  ).bind(retryable ? "queued" : "failed", failure.code, nextAttemptAt, row.id, row.lease_owner).run();
  return retryable;
}

async function assertStableDossier(db: D1Database, row: ExportRow) {
  const dossier = await db.prepare("SELECT status, revision FROM dossiers WHERE id = ?")
    .bind(row.dossier_id).first<{ status: string; revision: number }>();
  if (!dossier || dossier.status === "deleted" || dossier.status === "deletion_pending") {
    throw new ExportFailure("DOSSIER_UNAVAILABLE", false);
  }
  if (Number(dossier.revision) !== Number(row.requested_source_revision)) {
    throw new ExportFailure("EXPORT_SOURCE_CHANGED", false);
  }
}

async function documentSource(env: ExportEnv, row: ExportRow, documentId: string) {
  const document = await env.DB.prepare(`SELECT version.id, version.version,
      version.normalized_pdf_key, version.normalized_pdf_sha256
    FROM dossier_documents document JOIN dossier_document_versions version
      ON version.document_id = document.id AND version.version = (
        SELECT MAX(latest.version) FROM dossier_document_versions latest WHERE latest.document_id = document.id)
    WHERE document.id = ? AND document.dossier_id = ? AND document.status <> 'removed'`
  ).bind(documentId, row.dossier_id).first<{
    id: string; version: number; normalized_pdf_key: string | null; normalized_pdf_sha256: string | null;
  }>();
  if (!document) throw new ExportFailure("EXPORT_TARGET_NOT_FOUND", false);
  if (!document.normalized_pdf_key || !document.normalized_pdf_sha256) {
    throw new ExportFailure("EXPORT_SOURCE_NOT_READY", true, 300);
  }
  const object = await env.DERIVATIVES.get(document.normalized_pdf_key);
  if (!object?.body || object.size < 1 || !/^[0-9a-f]{64}$/.test(document.normalized_pdf_sha256)) {
    throw new ExportFailure("EXPORT_SOURCE_NOT_READY", true, 300);
  }
  return {
    manifestFile: {
      path: `documents/${document.id}.pdf`,
      contentType: "application/pdf",
      sizeBytes: object.size,
      sha256: document.normalized_pdf_sha256,
      sourceKind: "document_version",
      sourceId: document.id,
      sourceRevision: Number(document.version),
    } satisfies DossierExportManifestFile,
    body: object.body,
  };
}

async function draftSource(env: ExportEnv, row: ExportRow, draftId: string) {
  const draft = await env.DB.prepare(`SELECT draft.draft_kind, version.id, version.version,
      version.language_tag, version.body_encrypted
    FROM dossier_drafts draft JOIN dossier_draft_versions version
      ON version.draft_id = draft.id AND version.version = (
        SELECT MAX(latest.version) FROM dossier_draft_versions latest WHERE latest.draft_id = draft.id)
    WHERE draft.id = ? AND draft.dossier_id = ? AND draft.status <> 'withdrawn'`
  ).bind(draftId, row.dossier_id).first<{
    draft_kind: string; id: string; version: number; language_tag: string; body_encrypted: string;
  }>();
  if (!draft) throw new ExportFailure("EXPORT_TARGET_NOT_FOUND", false);
  const body = await decryptDossierText(draft.body_encrypted, {
    dossierId: row.dossier_id,
    kind: "draft-body",
    id: draft.id,
    version: Number(draft.version),
  });
  const bytes = await createPortablePdf({
    title: `AzylGo — ${draft.draft_kind}`,
    body,
    languageTag: draft.language_tag,
    createdAt: timestamp(row.created_at),
    fontBytes: await loadExportFont(env),
  });
  return {
    manifestFile: {
      path: `drafts/${draft.id}.pdf`,
      contentType: "application/pdf",
      sizeBytes: bytes.byteLength,
      sha256: sha256Bytes(bytes),
      sourceKind: "draft_version",
      sourceId: draft.id,
      sourceRevision: Number(draft.version),
    } satisfies DossierExportManifestFile,
    body: bytes,
  };
}

async function portableSnapshot(env: ExportEnv, row: ExportRow) {
  const [subjects, assets, documents, observations, proceedings, deadlines, events, tasks, drafts] = await Promise.all([
    env.DB.prepare(`SELECT id, subject_kind, relationship_key, pii_envelope, status, version, revision,
        confirmed_at, created_at, updated_at FROM dossier_subjects WHERE dossier_id = ? ORDER BY created_at, id`)
      .bind(row.dossier_id).all<Record<string, unknown>>(),
    env.DB.prepare(`SELECT id, origin, original_filename_encrypted, declared_content_type,
        verified_content_type, size_bytes, sha256, storage_key, storage_version, status, revision,
        stored_at, verified_at, created_at, updated_at FROM source_assets
      WHERE dossier_id = ? AND status <> 'deleted' ORDER BY created_at, id`)
      .bind(row.dossier_id).all<Record<string, unknown>>(),
    env.DB.prepare(`SELECT document.id, document.subject_id, document.status, document.revision,
        version.id AS version_id, version.version, version.title_encrypted, version.classification_key,
        version.normalized_pdf_sha256, version.confirmation_status, version.confirmed_at
      FROM dossier_documents document JOIN dossier_document_versions version
        ON version.document_id = document.id AND version.version = (
          SELECT MAX(latest.version) FROM dossier_document_versions latest WHERE latest.document_id = document.id)
      WHERE document.dossier_id = ? AND document.status <> 'removed' ORDER BY document.created_at, document.id`)
      .bind(row.dossier_id).all<Record<string, unknown>>(),
    env.DB.prepare(`SELECT id, subject_id, observation_kind, value_encrypted, source_type,
        confidence_bps, verification_status, revision, confirmed_at, created_at, updated_at
      FROM dossier_observations WHERE dossier_id = ? AND verification_status <> 'superseded'
      ORDER BY created_at, id`).bind(row.dossier_id).all<Record<string, unknown>>(),
    env.DB.prepare(`SELECT proceeding.id, proceeding.proceeding_kind, proceeding.status,
        proceeding.risk_level, proceeding.revision, version.id AS version_id, version.version,
        version.stage_key, version.authority_encrypted, version.reference_number_encrypted,
        version.basis_observation_ids_json
      FROM dossier_proceedings proceeding LEFT JOIN dossier_proceeding_versions version
        ON version.proceeding_id = proceeding.id AND version.version = (
          SELECT MAX(latest.version) FROM dossier_proceeding_versions latest WHERE latest.proceeding_id = proceeding.id)
      WHERE proceeding.dossier_id = ? AND proceeding.status <> 'superseded'
      ORDER BY proceeding.created_at, proceeding.id`).bind(row.dossier_id).all<Record<string, unknown>>(),
    env.DB.prepare(`SELECT id, proceeding_id, trigger_event_id, proposed_due_on, uncertainty_key,
        status, required_review_level, revision, created_at, updated_at
      FROM dossier_deadline_candidates WHERE dossier_id = ? AND status <> 'superseded'
      ORDER BY created_at, id`).bind(row.dossier_id).all<Record<string, unknown>>(),
    env.DB.prepare(`SELECT id, proceeding_id, event_kind, occurred_on, date_precision,
        description_encrypted, status, revision, created_at, updated_at
      FROM dossier_timeline_events WHERE dossier_id = ? AND status <> 'superseded'
      ORDER BY created_at, id`).bind(row.dossier_id).all<Record<string, unknown>>(),
    env.DB.prepare(`SELECT id, task_kind, title_encrypted, description_encrypted, assignee_kind,
        assignee_id, status, priority, due_at, revision, completed_at, created_at, updated_at
      FROM dossier_tasks WHERE dossier_id = ? ORDER BY created_at, id`)
      .bind(row.dossier_id).all<Record<string, unknown>>(),
    env.DB.prepare(`SELECT draft.id, draft.proceeding_id, draft.draft_kind, draft.status,
        draft.revision, version.id AS version_id, version.version, version.language_tag,
        version.body_encrypted, version.body_sha256, version.generator_release,
        version.source_manifest_sha256, version.created_at AS version_created_at
      FROM dossier_drafts draft JOIN dossier_draft_versions version
        ON version.draft_id = draft.id AND version.version = (
          SELECT MAX(latest.version) FROM dossier_draft_versions latest WHERE latest.draft_id = draft.id)
      WHERE draft.dossier_id = ? AND draft.status <> 'withdrawn' ORDER BY draft.created_at, draft.id`)
      .bind(row.dossier_id).all<Record<string, unknown>>(),
  ]);

  const decryptedSubjects = await Promise.all(subjects.results.map(async (item) => ({
    id: item.id,
    kind: item.subject_kind,
    relationshipKey: item.relationship_key,
    status: item.status,
    version: item.version,
    revision: item.revision,
    data: await decryptDossierJson(String(item.pii_envelope), {
      dossierId: row.dossier_id, kind: "subject", id: String(item.id), version: Number(item.version),
    }),
    confirmedAt: item.confirmed_at,
    createdAt: item.created_at,
    updatedAt: item.updated_at,
  })));
  const decryptedAssets = await Promise.all(assets.results.map(async (item) => ({
    id: item.id,
    origin: item.origin,
    originalFilename: await decryptDossierText(String(item.original_filename_encrypted), {
      dossierId: row.dossier_id, kind: "asset-filename", id: String(item.id), version: 1,
    }),
    contentType: item.verified_content_type ?? item.declared_content_type,
    sizeBytes: item.size_bytes,
    sha256: item.sha256,
    storageVersion: item.storage_version,
    status: item.status,
    revision: item.revision,
    storedAt: item.stored_at,
    verifiedAt: item.verified_at,
    createdAt: item.created_at,
    updatedAt: item.updated_at,
  })));
  const decryptedDocuments = await Promise.all(documents.results.map(async (item) => ({
    id: item.id,
    subjectId: item.subject_id,
    status: item.status,
    revision: item.revision,
    latestVersion: {
      id: item.version_id,
      version: item.version,
      title: await decryptDossierText(String(item.title_encrypted), {
        dossierId: row.dossier_id, kind: "document-title", id: String(item.version_id), version: Number(item.version),
      }),
      classificationKey: item.classification_key,
      normalizedPdfSha256: item.normalized_pdf_sha256,
      confirmationStatus: item.confirmation_status,
      confirmedAt: item.confirmed_at,
    },
  })));
  const decryptedObservations = await Promise.all(observations.results.map(async (item) => ({
    id: item.id,
    subjectId: item.subject_id,
    kind: item.observation_kind,
    value: await decryptDossierJson(String(item.value_encrypted), {
      dossierId: row.dossier_id, kind: "observation-value", id: String(item.id), version: 1,
    }),
    sourceType: item.source_type,
    confidenceBps: item.confidence_bps,
    verificationStatus: item.verification_status,
    revision: item.revision,
    confirmedAt: item.confirmed_at,
    createdAt: item.created_at,
    updatedAt: item.updated_at,
  })));
  const decryptedProceedings = await Promise.all(proceedings.results.map(async (item) => ({
    id: item.id,
    kind: item.proceeding_kind,
    status: item.status,
    riskLevel: item.risk_level,
    revision: item.revision,
    latestVersion: item.version_id ? {
      id: item.version_id,
      version: item.version,
      stageKey: item.stage_key,
      authority: item.authority_encrypted ? await decryptDossierText(String(item.authority_encrypted), {
        dossierId: row.dossier_id, kind: "proceeding-authority", id: String(item.version_id), version: Number(item.version),
      }) : null,
      referenceNumber: item.reference_number_encrypted ? await decryptDossierText(String(item.reference_number_encrypted), {
        dossierId: row.dossier_id, kind: "proceeding-reference", id: String(item.version_id), version: Number(item.version),
      }) : null,
      basisObservationIds: JSON.parse(String(item.basis_observation_ids_json ?? "[]")),
    } : null,
  })));
  const decryptedEvents = await Promise.all(events.results.map(async (item) => ({
    id: item.id,
    proceedingId: item.proceeding_id,
    kind: item.event_kind,
    occurredOn: item.occurred_on,
    datePrecision: item.date_precision,
    description: await decryptDossierText(String(item.description_encrypted), {
      dossierId: row.dossier_id, kind: "timeline-description", id: String(item.id), version: 1,
    }),
    status: item.status,
    revision: item.revision,
    createdAt: item.created_at,
    updatedAt: item.updated_at,
  })));
  const decryptedTasks = await Promise.all(tasks.results.map(async (item) => ({
    id: item.id,
    kind: item.task_kind,
    title: await decryptDossierText(String(item.title_encrypted), {
      dossierId: row.dossier_id, kind: "task-title", id: String(item.id), version: 1,
    }),
    description: item.description_encrypted ? await decryptDossierText(String(item.description_encrypted), {
      dossierId: row.dossier_id, kind: "task-description", id: String(item.id), version: 1,
    }) : null,
    assigneeKind: item.assignee_kind,
    assigneeId: item.assignee_id,
    status: item.status,
    priority: item.priority,
    dueAt: item.due_at,
    revision: item.revision,
    completedAt: item.completed_at,
    createdAt: item.created_at,
    updatedAt: item.updated_at,
  })));
  const decryptedDrafts = await Promise.all(drafts.results.map(async (item) => ({
    id: item.id,
    proceedingId: item.proceeding_id,
    kind: item.draft_kind,
    status: item.status,
    revision: item.revision,
    latestVersion: {
      id: item.version_id,
      version: item.version,
      languageTag: item.language_tag,
      body: await decryptDossierText(String(item.body_encrypted), {
        dossierId: row.dossier_id, kind: "draft-body", id: String(item.version_id), version: Number(item.version),
      }),
      bodySha256: item.body_sha256,
      generatorRelease: item.generator_release,
      sourceManifestSha256: item.source_manifest_sha256,
      createdAt: item.version_created_at,
    },
  })));

  return {
    schemaVersion: "azylgo.portable-dossier.v1",
    dossier: { id: row.dossier_id, revision: row.requested_source_revision },
    exportedAt: timestamp(row.created_at),
    subjects: decryptedSubjects,
    sourceAssets: decryptedAssets,
    documents: decryptedDocuments,
    observations: decryptedObservations,
    proceedings: decryptedProceedings,
    deadlines: deadlines.results,
    timelineEvents: decryptedEvents,
    tasks: decryptedTasks,
    drafts: decryptedDrafts,
  };
}

async function archiveArtifact(env: ExportEnv, row: ExportRow, includeOriginals: boolean) {
  const snapshotBytes = new TextEncoder().encode(`${canonicalJson(await portableSnapshot(env, row))}\n`);
  const manifestFiles: DossierExportManifestFile[] = [{
    path: "data/dossier.json",
    contentType: "application/json",
    sizeBytes: snapshotBytes.byteLength,
    sha256: sha256Bytes(snapshotBytes),
    sourceKind: "generated",
    sourceId: `snapshot_${row.id.slice("export_".length)}`,
    sourceRevision: row.requested_source_revision,
  }];
  const archiveSources: ExportArchiveSource[] = [{
    path: "data/dossier.json",
    body: snapshotBytes,
    expectedSize: snapshotBytes.byteLength,
    expectedSha256: sha256Bytes(snapshotBytes),
  }];

  if (includeOriginals) {
    const sources = await env.DB.prepare(`SELECT id, storage_key, sha256, size_bytes,
        COALESCE(verified_content_type, declared_content_type) AS content_type, revision
      FROM source_assets WHERE dossier_id = ? AND status IN ('stored','verified')
      ORDER BY created_at, id`).bind(row.dossier_id).all<{
        id: string; storage_key: string; sha256: string | null; size_bytes: number; content_type: string; revision: number;
      }>();
    for (const source of sources.results) {
      if (!source.sha256 || !/^[0-9a-f]{64}$/.test(source.sha256)) {
        throw new ExportFailure("EXPORT_SOURCE_NOT_READY", true, 300);
      }
      const object = await env.DOCUMENTS.get(source.storage_key);
      if (!object?.body || object.size !== Number(source.size_bytes)) {
        throw new ExportFailure("EXPORT_SOURCE_NOT_READY", true, 300);
      }
      const path = `originals/${source.id}.${extensionFor(source.content_type)}`;
      manifestFiles.push({
        path,
        contentType: source.content_type,
        sizeBytes: object.size,
        sha256: source.sha256,
        sourceKind: "source_asset",
        sourceId: source.id,
        sourceRevision: Number(source.revision),
      });
      archiveSources.push({
        path,
        body: object.body,
        expectedSize: object.size,
        expectedSha256: source.sha256,
      });
    }
  } else {
    const documents = await env.DB.prepare(`SELECT document.id FROM dossier_documents document
      WHERE document.dossier_id = ? AND document.status <> 'removed' ORDER BY document.created_at, document.id`)
      .bind(row.dossier_id).all<{ id: string }>();
    for (const document of documents.results) {
      const source = await documentSource(env, row, document.id);
      manifestFiles.push(source.manifestFile);
      archiveSources.push({
        path: source.manifestFile.path,
        body: source.body,
        expectedSize: source.manifestFile.sizeBytes,
        expectedSha256: source.manifestFile.sha256,
      });
    }
    const drafts = await env.DB.prepare(`SELECT id FROM dossier_drafts
      WHERE dossier_id = ? AND status <> 'withdrawn' ORDER BY created_at, id`)
      .bind(row.dossier_id).all<{ id: string }>();
    for (const draft of drafts.results) {
      const source = await draftSource(env, row, draft.id);
      manifestFiles.push(source.manifestFile);
      archiveSources.push({
        path: source.manifestFile.path,
        body: source.body,
        expectedSize: source.manifestFile.sizeBytes,
        expectedSha256: source.manifestFile.sha256,
      });
    }
  }
  const manifest = createDossierExportManifest({
    exportId: row.id,
    dossierId: row.dossier_id,
    exportKind: row.export_kind,
    sourceRevision: row.requested_source_revision,
    createdAt: timestamp(row.created_at),
    files: manifestFiles,
  });
  const manifestBytes = new TextEncoder().encode(`${canonicalJson(manifest)}\n`);
  archiveSources.push({
    path: "manifest.json",
    body: manifestBytes,
    expectedSize: manifestBytes.byteLength,
    expectedSha256: sha256Bytes(manifestBytes),
  });
  const archive = createExportArchive(archiveSources);
  return {
    body: archive.stream,
    contentType: "application/zip",
    extension: "zip",
    manifest,
    archiveCompletion: archive.completion,
  } satisfies OutputArtifact;
}

async function buildArtifact(env: ExportEnv, row: ExportRow): Promise<OutputArtifact> {
  if (row.export_kind === "document_pdf") {
    if (row.target_resource_kind !== "document" || !row.target_resource_id) {
      throw new ExportFailure("EXPORT_TARGET_INVALID", false);
    }
    const source = await documentSource(env, row, row.target_resource_id);
    const manifest = createDossierExportManifest({
      exportId: row.id,
      dossierId: row.dossier_id,
      exportKind: row.export_kind,
      sourceRevision: row.requested_source_revision,
      createdAt: timestamp(row.created_at),
      files: [{ ...source.manifestFile, path: "document.pdf" }],
    });
    return {
      body: source.body,
      contentType: "application/pdf",
      extension: "pdf",
      manifest,
      knownSize: source.manifestFile.sizeBytes,
      knownSha256: source.manifestFile.sha256,
    };
  }
  if (row.export_kind === "draft_pdf") {
    if (row.target_resource_kind !== "draft" || !row.target_resource_id) {
      throw new ExportFailure("EXPORT_TARGET_INVALID", false);
    }
    const source = await draftSource(env, row, row.target_resource_id);
    const manifest = createDossierExportManifest({
      exportId: row.id,
      dossierId: row.dossier_id,
      exportKind: row.export_kind,
      sourceRevision: row.requested_source_revision,
      createdAt: timestamp(row.created_at),
      files: [{ ...source.manifestFile, path: "draft.pdf" }],
    });
    return {
      body: source.body,
      contentType: "application/pdf",
      extension: "pdf",
      manifest,
      knownSize: source.manifestFile.sizeBytes,
      knownSha256: source.manifestFile.sha256,
    };
  }
  return archiveArtifact(env, row, row.export_kind === "data_portability");
}

async function uploadMultipart(
  bucket: R2Bucket,
  key: string,
  body: ReadableStream<Uint8Array>,
  options: R2MultipartOptions = { httpMetadata: { contentType: "application/zip" } },
  maxBytes = MAX_EXPORT_BYTES,
) {
  const upload = await bucket.createMultipartUpload(key, options);
  const parts: R2UploadedPart[] = [];
  const reader = body.getReader();
  const partSize = 8 * 1024 * 1024;
  let buffered = new Uint8Array(0);
  let receivedBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      receivedBytes += value.byteLength;
      if (receivedBytes > maxBytes) {
        await reader.cancel();
        throw new ExportFailure("EXPORT_SIZE_INVALID", false);
      }
      const combined = new Uint8Array(buffered.byteLength + value.byteLength);
      combined.set(buffered);
      combined.set(value, buffered.byteLength);
      buffered = combined;
      while (buffered.byteLength >= partSize) {
        parts.push(await upload.uploadPart(parts.length + 1, buffered.slice(0, partSize)));
        buffered = buffered.slice(partSize);
      }
    }
    if (buffered.byteLength || !parts.length) {
      parts.push(await upload.uploadPart(parts.length + 1, buffered));
    }
    return await upload.complete(parts);
  } catch (error) {
    await upload.abort();
    throw error;
  }
}

async function persistArtifact(env: ExportEnv, row: ExportRow, artifact: OutputArtifact) {
  const finalKey = `exports/${row.dossier_id}/${row.id}/artifact.${artifact.extension}`;
  let sizeBytes = artifact.knownSize;
  let sha256 = artifact.knownSha256;
  if (sizeBytes !== undefined && (sizeBytes < 1 || sizeBytes > MAX_EXPORT_BYTES)) {
    throw new ExportFailure("EXPORT_SIZE_INVALID", false);
  }
  if (artifact.body instanceof Uint8Array) {
    sizeBytes ??= artifact.body.byteLength;
    sha256 ??= sha256Bytes(artifact.body);
    await env.EXPORTS.put(finalKey, artifact.body, {
      httpMetadata: { contentType: artifact.contentType },
      customMetadata: { sha256, schemaVersion: "azylgo-export-v1" },
    });
  } else if (sizeBytes && sha256) {
    const inspected = inspectByteStream(artifact.body);
    const [stored, actual] = await Promise.all([
      uploadMultipart(env.EXPORTS, finalKey, inspected.stream, {
        httpMetadata: { contentType: artifact.contentType },
        customMetadata: { sha256, schemaVersion: "azylgo-export-v1" },
      }),
      inspected.completion,
    ]);
    if (stored.size !== sizeBytes || actual.sizeBytes !== sizeBytes || actual.sha256 !== sha256) {
      await env.EXPORTS.delete(finalKey);
      throw new ExportFailure("EXPORT_SOURCE_INTEGRITY_FAILED", false);
    }
  } else {
    const stagingKey = `exports-staging/${row.id}/${row.lease_owner}.zip`;
    if (!artifact.archiveCompletion) throw new ExportFailure("EXPORT_ARCHIVE_STATE_INVALID", false);
    try {
      const [staging, summary] = await Promise.all([
        uploadMultipart(env.EXPORTS, stagingKey, artifact.body),
        artifact.archiveCompletion,
      ]);
      if (staging.size !== summary.sizeBytes || summary.sizeBytes < 1 || summary.sizeBytes > MAX_EXPORT_BYTES) {
        throw new ExportFailure("EXPORT_STAGING_FAILED", true);
      }
      const object = await env.EXPORTS.get(stagingKey);
      if (!object?.body || object.size !== staging.size) throw new ExportFailure("EXPORT_STAGING_FAILED", true);
      sizeBytes = summary.sizeBytes;
      sha256 = summary.sha256;
      await env.EXPORTS.put(finalKey, object.body, {
        httpMetadata: { contentType: artifact.contentType },
        customMetadata: { sha256, schemaVersion: "azylgo-export-v1" },
      });
    } finally {
      await env.EXPORTS.delete(stagingKey);
    }
  }
  if (!sizeBytes || !sha256 || sizeBytes > MAX_EXPORT_BYTES) {
    await env.EXPORTS.delete(finalKey);
    throw new ExportFailure("EXPORT_SIZE_INVALID", false);
  }
  const stored = await env.EXPORTS.head(finalKey);
  if (stored?.size !== sizeBytes || stored.customMetadata?.sha256 !== sha256) {
    await env.EXPORTS.delete(finalKey);
    throw new ExportFailure("EXPORT_INTEGRITY_FAILED", false);
  }
  return { finalKey, sizeBytes, sha256 };
}

async function completeExport(env: ExportEnv, row: ExportRow, artifact: OutputArtifact) {
  const stored = await persistArtifact(env, row, artifact);
  const manifestJson = canonicalJson(artifact.manifest);
  const manifestSha256 = sha256Bytes(new TextEncoder().encode(manifestJson));
  const notificationId = opaqueId("notice");
  const notificationJobId = opaqueId("notifyjob");
  const results = await env.DB.batch([
    env.DB.prepare(`DELETE FROM dossier_export_manifests WHERE export_id = ?
      AND EXISTS (SELECT 1 FROM dossier_exports WHERE id = ? AND status = 'building' AND lease_owner = ?)`)
      .bind(row.id, row.id, row.lease_owner),
    env.DB.prepare(`DELETE FROM dossier_export_files WHERE export_id = ?
      AND EXISTS (SELECT 1 FROM dossier_exports WHERE id = ? AND status = 'building' AND lease_owner = ?)`)
      .bind(row.id, row.id, row.lease_owner),
    env.DB.prepare(`INSERT INTO dossier_export_manifests
        (id, export_id, manifest_json, manifest_sha256, source_revision)
      SELECT ?, ?, ?, ?, ? WHERE EXISTS (
        SELECT 1 FROM dossier_exports WHERE id = ? AND status = 'building' AND lease_owner = ?)`)
      .bind(opaqueId("exportmanifest"), row.id, manifestJson, manifestSha256,
        row.requested_source_revision, row.id, row.lease_owner),
    env.DB.prepare(`INSERT INTO dossier_export_files
        (id, export_id, storage_key, sha256, content_type, size_bytes)
      SELECT ?, ?, ?, ?, ?, ? WHERE EXISTS (
        SELECT 1 FROM dossier_exports WHERE id = ? AND status = 'building' AND lease_owner = ?)`)
      .bind(opaqueId("exportfile"), row.id, stored.finalKey, stored.sha256,
        artifact.contentType, stored.sizeBytes, row.id, row.lease_owner),
    env.DB.prepare(`UPDATE dossier_exports SET status = 'ready', failure_code = '',
        lease_owner = NULL, lease_expires_at = NULL, next_attempt_at = NULL,
        revision = revision + 1, completed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND status = 'building' AND lease_owner = ?`)
      .bind(row.id, row.lease_owner),
    env.DB.prepare(`INSERT INTO dossier_notifications
        (id, dossier_id, recipient_kind, recipient_id, notification_kind,
         resource_kind, resource_id, payload_json, delivery_status)
      SELECT ?, dossier_id, requested_by_kind, requested_by_id, 'export_ready',
        'export', id, '{"state":"ready"}', 'in_app' FROM dossier_exports
      WHERE id = ? AND status = 'ready'`)
      .bind(notificationId, row.id),
    env.DB.prepare(`INSERT INTO dossier_notification_delivery_jobs
        (id, notification_id, account_id, template_key)
      SELECT ?, ?, requested_by_id, 'export_ready' FROM dossier_exports
      WHERE id = ? AND status = 'ready' AND requested_by_kind = 'account'
        AND EXISTS (SELECT 1 FROM accounts WHERE accounts.id = dossier_exports.requested_by_id)`)
      .bind(notificationJobId, notificationId, row.id),
  ]);
  if (!Number(results[4]?.meta.changes ?? 0)) {
    throw new ExportFailure("EXPORT_LEASE_LOST", true);
  }
  await appendAudit({
    db: env.DB,
    principal: { kind: "service", id: "dossier-exporter" },
    dossierId: row.dossier_id,
    action: "export.ready",
    targetKind: "export",
    targetId: row.id,
    outcome: "succeeded",
    requestId: `export:${row.id}`,
    metadata: { export_kind: row.export_kind, file_count: artifact.manifest.files.length },
  });
  return Number(results[6]?.meta.changes ?? 0) ? notificationJobId : null;
}

async function enqueueNotification(env: ExportEnv, jobId: string) {
  try {
    await env.NOTIFICATION_QUEUE.send({ schemaVersion: 1, jobId });
  } catch {
    throw new ExportFailure("NOTIFICATION_DISPATCH_FAILED", true, 60);
  }
}

async function retryReadyNotification(env: ExportEnv, exportId: string) {
  const pending = await env.DB.prepare(`SELECT job.id FROM dossier_notification_delivery_jobs job
    JOIN dossier_notifications notification ON notification.id = job.notification_id
    JOIN dossier_exports export_job ON export_job.id = notification.resource_id
    WHERE export_job.id = ? AND export_job.status = 'ready'
      AND notification.notification_kind = 'export_ready'
      AND notification.resource_kind = 'export'
      AND job.status = 'queued'
    LIMIT 1`
  ).bind(exportId).first<{ id: string }>();
  if (!pending) return false;
  await enqueueNotification(env, pending.id);
  return true;
}

async function processExport(env: ExportEnv, exportId: string) {
  const row = await claimExport(env.DB, exportId);
  if (!row) {
    try {
      return await retryReadyNotification(env, exportId)
        ? { state: "ready" as const }
        : { state: "noop" as const };
    } catch (error) {
      const failure = error instanceof ExportFailure
        ? error
        : new ExportFailure("NOTIFICATION_DISPATCH_FAILED", true, 60);
      return { state: "retry" as const, delaySeconds: failure.delaySeconds };
    }
  }
  try {
    await assertStableDossier(env.DB, row);
    const artifact = await buildArtifact(env, row);
    await assertStableDossier(env.DB, row);
    const notificationJobId = await completeExport(env, row, artifact);
    if (notificationJobId) await enqueueNotification(env, notificationJobId);
    return { state: "ready" as const };
  } catch (error) {
    const failure = error instanceof ExportFailure
      ? error
      : new ExportFailure("EXPORT_DEPENDENCY_FAILED", true);
    const retryable = await releaseFailedExport(env, row, failure);
    return { state: retryable ? "retry" as const : "failed" as const, delaySeconds: failure.delaySeconds };
  }
}

export default {
  async fetch(): Promise<Response> {
    return new Response(null, { status: 404, headers: { "cache-control": "private, no-store" } });
  },
  async queue(batch: MessageBatch<unknown>, env: ExportEnv): Promise<void> {
    for (const message of batch.messages) {
      try {
        const payload = parseDossierExportMessage(message.body);
        const result = await processExport(env, payload.exportId);
        if (result.state === "retry") {
          message.retry({ delaySeconds: result.delaySeconds });
          recordSafeTelemetry(env.EXPORT_METRICS, {
            service: "processing", event: "queue", result: "retry", errorCode: "dependency",
          });
        } else {
          message.ack();
          recordSafeTelemetry(env.EXPORT_METRICS, {
            service: "processing", event: "queue", result: result.state === "ready" ? "ok" : "rejected",
          });
        }
      } catch {
        message.ack();
        recordSafeTelemetry(env.EXPORT_METRICS, {
          service: "processing", event: "queue", result: "rejected", errorCode: "invalid_request",
        });
      }
    }
  },
} satisfies ExportedHandler<ExportEnv, unknown>;
