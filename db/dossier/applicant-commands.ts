import {
  canonicalJson,
  decryptDossierText,
  dossierKeyring,
  encryptDossierJson,
  encryptDossierText,
  opaqueId,
  sha256Hex,
} from "@/lib/server/crypto/dossier-envelope";
import {
  optionalString,
  requirePositiveInteger,
  requireString,
} from "@/lib/server/http/private-api";
import { assertDossierMutable } from "@/lib/server/authorization/dossier-authority";
import { appendAudit } from "./audit";
import { parseSqlTimestamp, sqlDeadlineModifier, toSqlTimestamp } from "./clock";
import {
  intakeUploadBridge,
  prepareIntakeAssetImports,
} from "./adapter-intake-r1";
import { DossierError } from "./errors";
import { createGroundedDraftRequest } from "./grounded-drafting";
import { runIdempotent } from "./idempotency";
import type { ApplicantPrincipal, DossierRow } from "./types";
import type { PortalUser } from "@/lib/portal-auth";

type CommandContext = {
  db: D1Database;
  user: PortalUser;
  principal: ApplicantPrincipal;
  dossier: DossierRow;
  requestId: string;
  idempotencyKey: string;
  expectedRevision: number;
  path: readonly string[];
  body: Record<string, unknown>;
};

export type ApplicantCommandResult = {
  status: number;
  data: Record<string, unknown> & { dossierRevision: number };
};

function safeKey(value: string, field: string, maximum = 120) {
  if (!new RegExp(`^[a-z][a-z0-9_.:-]{0,${maximum - 1}}$`).test(value)) {
    throw new DossierError("BAD_REQUEST", `${field} is invalid.`, 400, {
      fieldErrors: { [field]: "invalid" },
    });
  }
  return value;
}

function optionalId(value: unknown, field: string) {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "string" || !/^[A-Za-z0-9:_-]{8,180}$/.test(value)) {
    throw new DossierError("BAD_REQUEST", `${field} is invalid.`, 400, {
      fieldErrors: { [field]: "invalid" },
    });
  }
  return value;
}

function requireId(value: unknown, field: string) {
  const result = optionalId(value, field);
  if (!result) throw new DossierError("BAD_REQUEST", `${field} is required.`);
  return result;
}

function stringArray(value: unknown, field: string, maximum: number) {
  if (!Array.isArray(value) || value.length < 1 || value.length > maximum) {
    throw new DossierError("BAD_REQUEST", `${field} must be a bounded non-empty list.`);
  }
  const items = value.map((item) => requireId(item, field));
  if (new Set(items).size !== items.length) {
    throw new DossierError("BAD_REQUEST", `${field} cannot contain duplicates.`);
  }
  return items;
}

function isoDate(value: unknown, field: string, dateOnly = false) {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "string") throw new DossierError("BAD_REQUEST", `${field} is invalid.`);
  if (dateOnly) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(`${value}T00:00:00Z`))) {
      throw new DossierError("BAD_REQUEST", `${field} must be an ISO date.`);
    }
    return value;
  }
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) throw new DossierError("BAD_REQUEST", `${field} must be an ISO timestamp.`);
  return new Date(timestamp).toISOString();
}

function nonNegativeInteger(value: unknown, field: string, maximum: number) {
  if (!Number.isInteger(value) || Number(value) < 0 || Number(value) > maximum) {
    throw new DossierError("BAD_REQUEST", `${field} must be a bounded non-negative integer.`);
  }
  return Number(value);
}

function casDossier(db: D1Database, dossier: DossierRow, expected: number, mutationId: string) {
  if (!Number.isInteger(expected) || expected < 1) {
    throw new DossierError("CAS_REQUIRED", "A valid dossier revision is required.", 428);
  }
  return db.prepare(`UPDATE dossiers SET revision = revision + 1,
      last_mutation_id = ?, updated_at = CURRENT_TIMESTAMP
    WHERE id = ? AND owner_account_id = ? AND revision = ? AND status = 'active'`
  ).bind(mutationId, dossier.id, dossier.owner_account_id, expected);
}

async function assertCas(
  db: D1Database,
  dossierId: string,
  expected: number,
  result: D1Result<unknown> | undefined,
) {
  if (Number(result?.meta.changes ?? 0)) return;
  const current = await db.prepare("SELECT revision, status FROM dossiers WHERE id = ?")
    .bind(dossierId).first<{ revision: number; status: string }>();
  if (!current) throw new DossierError("NOT_FOUND", "The dossier was not found.", 404);
  if (current.status !== "active") throw new DossierError("DOSSIER_LOCKED", "The dossier is locked.", 423);
  throw new DossierError(
    "PRECONDITION_FAILED",
    "The dossier changed in another request.",
    412,
    { currentVersion: current.revision, retryable: true },
  );
}

function mutationId(context: CommandContext, operation: string) {
  return `${operation}:${context.principal.id}:${context.idempotencyKey}`;
}

async function auditSuccess(
  context: CommandContext,
  operation: string,
  targetKind: string,
  targetId: string,
  metadata: Readonly<Record<string, string | number | boolean | null>> = {},
) {
  await appendAudit({
    db: context.db,
    principal: context.principal,
    dossierId: context.dossier.id,
    action: operation,
    targetKind,
    targetId,
    targetVersion: context.expectedRevision + 1,
    outcome: "succeeded",
    requestId: context.requestId,
    idempotencyKey: context.idempotencyKey,
    metadata,
  });
}

async function createUploadSession(context: CommandContext) {
  const operation = "upload_session.create";
  const expectedFileCount = nonNegativeInteger(context.body.expectedFileCount ?? 0, "expectedFileCount", 100);
  const expectedTotalBytes = nonNegativeInteger(context.body.expectedTotalBytes ?? 0, "expectedTotalBytes", 2_000_000_000);
  const bridge = await intakeUploadBridge({ user: context.user, requestId: context.idempotencyKey });
  const id = opaqueId("uplsess");
  const expiresAt = toSqlTimestamp(Date.now() + UPLOAD_SESSION_HOURS * 60 * 60 * 1000);
  const mutation = mutationId(context, operation);
  const results = await context.db.batch([
    casDossier(context.db, context.dossier, context.expectedRevision, mutation),
    context.db.prepare(`INSERT INTO dossier_upload_sessions
        (id, dossier_id, created_by_account_id, client_request_id,
         expected_file_count, expected_total_bytes, expires_at)
      SELECT ?, id, ?, ?, ?, ?, ? FROM dossiers
      WHERE id = ? AND last_mutation_id = ?`
    ).bind(
      id, context.principal.id, context.idempotencyKey, expectedFileCount,
      expectedTotalBytes, expiresAt, context.dossier.id, mutation,
    ),
  ]);
  await assertCas(context.db, context.dossier.id, context.expectedRevision, results[0]);
  await auditSuccess(context, operation, "upload_session", id, {
    expected_file_count: expectedFileCount,
    expected_total_bytes: expectedTotalBytes,
  });
  return {
    session: {
      id, status: "open", revision: 1, expiresAt,
      expectedFileCount, expectedTotalBytes,
    },
    upload: bridge,
    dossierRevision: context.expectedRevision + 1,
  };
}

async function existingImportedAssets(
  db: D1Database,
  dossierId: string,
  sourceFileIds: readonly string[],
) {
  if (!sourceFileIds.length) return [];
  const placeholders = sourceFileIds.map(() => "?").join(",");
  const rows = await db.prepare(`SELECT link.source_id, asset.id, asset.status,
      asset.declared_content_type, asset.verified_content_type, asset.size_bytes,
      asset.created_at
    FROM legacy_entity_links link JOIN source_assets asset ON asset.id = link.target_id
    WHERE link.dossier_id = ? AND link.source_system = 'intake_documents'
      AND link.source_kind = 'file' AND link.target_kind = 'source_asset'
      AND link.source_id IN (${placeholders})`
  ).bind(dossierId, ...sourceFileIds).all<{
    source_id: string; id: string; status: string; declared_content_type: string;
    verified_content_type: string | null; size_bytes: number; created_at: string;
  }>();
  return rows.results;
}

async function completeUploadSession(context: CommandContext, sessionId: string) {
  const operation = "upload_session.complete";
  const fileIds = stringArray(context.body.intakeFileIds, "intakeFileIds", 100);
  const answerRequestId = optionalId(context.body.answerRequestId, "answerRequestId") ?? null;
  const session = await context.db.prepare(`SELECT id, status, expected_file_count,
      expected_total_bytes, revision, expires_at
    FROM dossier_upload_sessions WHERE id = ? AND dossier_id = ? AND created_by_account_id = ?`
  ).bind(sessionId, context.dossier.id, context.principal.id).first<{
    id: string; status: string; expected_file_count: number; expected_total_bytes: number;
    revision: number; expires_at: string;
  }>();
  if (!session) throw new DossierError("NOT_FOUND", "The upload session was not found.", 404);
  if (session.status !== "open") throw new DossierError("CONFLICT", "The upload session is not open.", 409);
  if (parseSqlTimestamp(session.expires_at) <= Date.now()) {
    throw new DossierError("CONFLICT", "The upload session expired.", 409);
  }
  if (session.expected_file_count && session.expected_file_count !== fileIds.length) {
    throw new DossierError("CONFLICT", "The completed file count does not match the reservation.", 409);
  }
  if (answerRequestId) {
    const request = await context.db.prepare(`SELECT id FROM dossier_information_requests
      WHERE id = ? AND dossier_id = ? AND status = 'open'
        AND request_kind IN ('document','page','readable_copy')`
    ).bind(answerRequestId, context.dossier.id).first<{ id: string }>();
    if (!request) {
      throw new DossierError("NOT_FOUND", "The open document request was not found.", 404);
    }
  }

  const existing = await existingImportedAssets(context.db, context.dossier.id, fileIds);
  const existingIds = new Set(existing.map((row) => row.source_id));
  const pendingIds = fileIds.filter((id) => !existingIds.has(id));
  const imports = pendingIds.length
    ? await prepareIntakeAssetImports({
        user: context.user,
        dossierId: context.dossier.id,
        fileIds: pendingIds,
      })
    : [];
  const importedBytes = imports.reduce((total, asset) => total + asset.sizeBytes, 0)
    + existing.reduce((total, asset) => total + Number(asset.size_bytes), 0);
  if (session.expected_total_bytes && session.expected_total_bytes !== importedBytes) {
    throw new DossierError("CONFLICT", "The completed byte count does not match the reservation.", 409);
  }
  const mutation = mutationId(context, operation);
  const statements: D1PreparedStatement[] = [
    casDossier(context.db, context.dossier, context.expectedRevision, mutation),
    context.db.prepare(`UPDATE dossier_upload_sessions SET status = 'completed',
        revision = revision + 1, completed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND dossier_id = ? AND status = 'open'
        AND EXISTS (SELECT 1 FROM dossiers WHERE id = ? AND last_mutation_id = ?)`
    ).bind(sessionId, context.dossier.id, context.dossier.id, mutation),
  ];
  const requestResultIndex = answerRequestId ? statements.length : null;
  if (answerRequestId) {
    statements.push(
      context.db.prepare(`UPDATE dossier_information_requests SET
          response_upload_session_id = ?, status = 'answered_pending_review',
          answered_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP,
          revision = revision + 1
        WHERE id = ? AND dossier_id = ? AND status = 'open'
          AND request_kind IN ('document','page','readable_copy')
          AND EXISTS (SELECT 1 FROM dossiers WHERE id = ? AND last_mutation_id = ?)`
      ).bind(
        sessionId, answerRequestId, context.dossier.id,
        context.dossier.id, mutation,
      ),
      context.db.prepare(`UPDATE dossier_tasks SET status = 'open',
          assignee_kind = 'queue', assignee_id = 'applicant_support',
          completed_at = NULL, revision = revision + 1,
          updated_at = CURRENT_TIMESTAMP
        WHERE id = ? AND dossier_id = ?
          AND EXISTS (SELECT 1 FROM dossier_information_requests
            WHERE id = ? AND response_upload_session_id = ?
              AND status = 'answered_pending_review')`
      ).bind(
        `support_${context.dossier.id}`, context.dossier.id,
        answerRequestId, sessionId,
      ),
    );
  }
  const processingJobs: string[] = [];
  for (const asset of imports) {
    const processingJobId = opaqueId("job");
    processingJobs.push(processingJobId);
    statements.push(
      context.db.prepare(`INSERT INTO source_assets
          (id, dossier_id, upload_session_id, origin, storage_key,
           original_filename_encrypted, declared_content_type, verified_content_type,
           size_bytes, storage_version, status, last_mutation_id,
           uploaded_by_account_id, stored_at)
        SELECT ?, id, ?, 'intake_r1', ?, ?, ?, ?, ?, ?, 'stored', ?, ?, CURRENT_TIMESTAMP
        FROM dossiers WHERE id = ? AND last_mutation_id = ?
          AND NOT EXISTS (SELECT 1 FROM legacy_entity_links
            WHERE source_system = 'intake_documents' AND source_kind = 'file' AND source_id = ?)`
      ).bind(
        asset.id, sessionId, asset.storageKey, asset.originalFilenameEncrypted,
        asset.declaredContentType, asset.verifiedContentType, asset.sizeBytes, asset.storageVersion,
        `${mutation}:${asset.sourceFileId}`, context.principal.id,
        context.dossier.id, mutation, asset.sourceFileId,
      ),
      context.db.prepare(`INSERT OR IGNORE INTO legacy_entity_links
          (id, dossier_id, source_system, source_kind, source_id, target_kind,
           target_id, import_state, source_checksum)
        SELECT ?, id, 'intake_documents', 'file', ?, 'source_asset', ?,
          'hash_pending', NULL FROM dossiers
        WHERE id = ? AND last_mutation_id = ?
          AND EXISTS (SELECT 1 FROM source_assets WHERE id = ?)`
      ).bind(
        opaqueId("link"), asset.sourceFileId, asset.id,
        context.dossier.id, mutation, asset.id,
      ),
      context.db.prepare(`INSERT OR IGNORE INTO dossier_processing_jobs
          (id, dossier_id, source_asset_id, stage, priority, input_version)
        SELECT ?, id, ?, 'isolation', 50, ? FROM dossiers
        WHERE id = ? AND last_mutation_id = ?
          AND EXISTS (SELECT 1 FROM source_assets WHERE id = ?)`
      ).bind(
        processingJobId, asset.id, asset.storageVersion ?? "unversioned",
        context.dossier.id, mutation, asset.id,
      ),
    );
  }
  const results = await context.db.batch(statements);
  await assertCas(context.db, context.dossier.id, context.expectedRevision, results[0]);
  if (!Number(results[1]?.meta.changes ?? 0)) {
    throw new DossierError("CONFLICT", "The upload session changed before completion.", 409);
  }
  if (requestResultIndex !== null && !Number(results[requestResultIndex]?.meta.changes ?? 0)) {
    throw new DossierError("CONFLICT", "The document request changed before the upload completed.", 409);
  }
  const stored = await existingImportedAssets(context.db, context.dossier.id, fileIds);
  await auditSuccess(context, operation, "upload_session", sessionId, {
    file_count: stored.length,
    total_bytes: importedBytes,
    answered_request: Boolean(answerRequestId),
  });
  return {
    session: {
      id: sessionId,
      status: "completed",
      revision: session.revision + 1,
      completedAt: new Date().toISOString(),
    },
    assets: stored.map((row) => ({
      id: row.id,
      sourceFileId: row.source_id,
      status: row.status,
      contentType: row.verified_content_type ?? row.declared_content_type,
      sizeBytes: row.size_bytes,
      createdAt: row.created_at,
    })),
    processingJobs,
    ...(answerRequestId ? {
      request: {
        id: answerRequestId,
        status: "answered_pending_review",
        responseUploadSessionId: sessionId,
      },
    } : {}),
    dossierRevision: context.expectedRevision + 1,
  };
}

async function requestPageTransform(context: CommandContext) {
  const operation = "page.transform_requested";
  const transformOperation = optionalString(context.body, "operation", 30);
  if (transformOperation !== "rotate") {
    throw new DossierError(
      "BAD_REQUEST",
      "Only rotation of an existing isolated page is supported.",
    );
  }
  const pageId = requireId(context.body.pageId, "pageId");
  const parentPageVersionId = requireId(context.body.pageVersionId, "pageVersionId");
  const degrees = requirePositiveInteger(context.body.degrees, "degrees", 270);
  if (!new Set([90, 180, 270]).has(degrees)) {
    throw new DossierError("BAD_REQUEST", "degrees must be 90, 180, or 270.");
  }
  const asset = await context.db.prepare(`SELECT asset.id, asset.storage_version,
      asset.revision, asset.status, page.source_page_number
    FROM dossier_pages page
    JOIN source_assets asset ON asset.id = page.source_asset_id
    JOIN dossier_page_versions version ON version.page_id = page.id
    WHERE page.id = ? AND page.dossier_id = ? AND page.status = 'active'
      AND version.id = ? AND asset.status IN ('stored','verified')
      AND version.version = (SELECT MAX(latest.version)
        FROM dossier_page_versions latest WHERE latest.page_id = page.id)`
  ).bind(pageId, context.dossier.id, parentPageVersionId).first<{
    id: string;
    storage_version: string | null;
    revision: number;
    status: string;
    source_page_number: number;
  }>();
  if (!asset) {
    throw new DossierError("CONFLICT", "The page changed before rotation was requested.", 409);
  }
  const sourcePageNumber = asset.source_page_number;
  const inputVersion = canonicalJson({
    operation: "rotate",
    pageId,
    parentPageVersionId,
    degrees,
    assetVersion: asset.storage_version ?? `revision-${asset.revision}`,
  });
  const jobId = opaqueId("job");
  const mutation = mutationId(context, operation);
  const results = await context.db.batch([
    casDossier(context.db, context.dossier, context.expectedRevision, mutation),
    context.db.prepare(`INSERT OR IGNORE INTO dossier_processing_jobs
        (id, dossier_id, source_asset_id, stage, priority, input_version)
      SELECT ?, id, ?, 'render', 75, ? FROM dossiers
      WHERE id = ? AND last_mutation_id = ?`
    ).bind(jobId, asset.id, inputVersion, context.dossier.id, mutation),
  ]);
  await assertCas(context.db, context.dossier.id, context.expectedRevision, results[0]);
  const page = await context.db.prepare(`SELECT id, source_page_number, status, revision,
      created_at, updated_at FROM dossier_pages
    WHERE dossier_id = ? AND source_asset_id = ? AND source_page_number = ?`
  ).bind(context.dossier.id, asset.id, sourcePageNumber).first<Record<string, unknown>>();
  const job = await context.db.prepare(`SELECT id, stage, status, priority, revision,
      created_at, updated_at FROM dossier_processing_jobs
    WHERE source_asset_id = ? AND stage = 'render' AND input_version = ?`
  ).bind(asset.id, inputVersion).first<Record<string, unknown>>();
  if (!page || !job) throw new DossierError("STORAGE_UNAVAILABLE", "The transform request was not persisted.", 503);
  await auditSuccess(context, operation, "page", String(page.id), {
    source_page_number: sourcePageNumber,
    transform_operation: transformOperation,
    rotation_degrees: degrees,
  });
  return {
    page: {
      id: page.id, sourcePageNumber: page.source_page_number, status: page.status,
      revision: page.revision, createdAt: page.created_at, updatedAt: page.updated_at,
    },
    job: {
      id: job.id, stage: job.stage, status: job.status, priority: job.priority,
      revision: job.revision, createdAt: job.created_at, updatedAt: job.updated_at,
    },
    transform: {
      operation: transformOperation,
      parentPageVersionId,
      degrees,
    },
    processingJobs: [String(job.id)],
    dossierRevision: context.expectedRevision + 1,
  };
}

async function createDocument(context: CommandContext) {
  const operation = "document.created";
  const pageVersionIds = stringArray(context.body.pageVersionIds, "pageVersionIds", 500);
  const title = requireString(context.body, "title", 300);
  const classificationKey = safeKey(optionalString(context.body, "classificationKey", 120) ?? "unknown", "classificationKey");
  const subjectId = optionalId(context.body.subjectId, "subjectId");
  const placeholders = pageVersionIds.map(() => "?").join(",");
  const pageCount = await context.db.prepare(`SELECT COUNT(*) AS count
    FROM dossier_page_versions version JOIN dossier_pages page ON page.id = version.page_id
    WHERE page.dossier_id = ? AND version.id IN (${placeholders}) AND page.status = 'active'`
  ).bind(context.dossier.id, ...pageVersionIds).first<{ count: number }>();
  if (Number(pageCount?.count ?? 0) !== pageVersionIds.length) {
    throw new DossierError("BAD_REQUEST", "Every page version must belong to this dossier and be active.");
  }
  if (subjectId) {
    const subject = await context.db.prepare(`SELECT id FROM dossier_subjects
      WHERE id = ? AND dossier_id = ? AND status = 'active'`
    ).bind(subjectId, context.dossier.id).first<{ id: string }>();
    if (!subject) throw new DossierError("BAD_REQUEST", "subjectId is not active in this dossier.");
  }
  const documentId = opaqueId("doc");
  const versionId = opaqueId("docv");
  const keyring = await dossierKeyring();
  const titleEncrypted = await encryptDossierText(
    title,
    { dossierId: context.dossier.id, kind: "document-title", id: versionId, version: 1 },
    keyring,
  );
  const manifest = canonicalJson({ pageVersionIds });
  const manifestSha = await sha256Hex(manifest);
  const mutation = mutationId(context, operation);
  const statements: D1PreparedStatement[] = [
    casDossier(context.db, context.dossier, context.expectedRevision, mutation),
    context.db.prepare(`INSERT INTO dossier_documents
        (id, dossier_id, subject_id, created_by_account_id)
      SELECT ?, id, ?, ? FROM dossiers WHERE id = ? AND last_mutation_id = ?`
    ).bind(documentId, subjectId ?? null, context.principal.id, context.dossier.id, mutation),
    context.db.prepare(`INSERT INTO dossier_document_versions
        (id, document_id, version, title_encrypted, classification_key,
         manifest_json, manifest_sha256, created_by_account_id)
      SELECT ?, ?, 1, ?, ?, ?, ?, ? FROM dossiers
      WHERE id = ? AND last_mutation_id = ?`
    ).bind(
      versionId, documentId, titleEncrypted, classificationKey, manifest,
      manifestSha, context.principal.id, context.dossier.id, mutation,
    ),
  ];
  pageVersionIds.forEach((pageVersionId, position) => {
    statements.push(context.db.prepare(`INSERT INTO dossier_document_version_pages
        (document_version_id, page_version_id, position)
      SELECT ?, ?, ? FROM dossiers WHERE id = ? AND last_mutation_id = ?`
    ).bind(versionId, pageVersionId, position, context.dossier.id, mutation));
  });
  const results = await context.db.batch(statements);
  await assertCas(context.db, context.dossier.id, context.expectedRevision, results[0]);
  await auditSuccess(context, operation, "document", documentId, { page_count: pageVersionIds.length });
  return {
    document: {
      id: documentId, subjectId: subjectId ?? null, status: "draft", revision: 1,
      latestVersion: {
        id: versionId, version: 1, title, classificationKey,
        confirmationStatus: "draft", pageVersionIds,
      },
    },
    dossierRevision: context.expectedRevision + 1,
  };
}

type AssemblyGroupInput = {
  title: string;
  classificationKey: string;
  pageVersionIds: string[];
};

function assemblyGroups(value: unknown): AssemblyGroupInput[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > 100) {
    throw new DossierError("BAD_REQUEST", "groups must be a bounded non-empty list.");
  }
  const groups = value.map((item, index) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new DossierError("BAD_REQUEST", `groups.${index} is invalid.`);
    }
    const record = item as Record<string, unknown>;
    if (Object.keys(record).some((key) => !["title", "classificationKey", "pageVersionIds"].includes(key))) {
      throw new DossierError("BAD_REQUEST", `groups.${index} contains an unsupported field.`);
    }
    const title = typeof record.title === "string" ? record.title.normalize("NFKC").trim() : "";
    if (!title || title.length > 300
      || /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/.test(title)) {
      throw new DossierError("BAD_REQUEST", `groups.${index}.title is invalid.`);
    }
    return {
      title,
      classificationKey: safeKey(
        typeof record.classificationKey === "string" ? record.classificationKey : "unknown",
        `groups.${index}.classificationKey`,
      ),
      pageVersionIds: stringArray(record.pageVersionIds, `groups.${index}.pageVersionIds`, 500),
    };
  });
  const pageVersionIds = groups.flatMap((group) => group.pageVersionIds);
  if (pageVersionIds.length > 500 || new Set(pageVersionIds).size !== pageVersionIds.length) {
    throw new DossierError("BAD_REQUEST", "Every page must be assigned exactly once.");
  }
  return groups;
}

async function acceptDocumentAssembly(context: CommandContext, batchId: string) {
  const operation = "document_assembly.accepted";
  const groups = assemblyGroups(context.body.groups);
  const batch = await context.db.prepare(`SELECT batch.id, batch.status, batch.revision,
      batch.upload_session_id
    FROM dossier_document_assembly_batches batch
    JOIN dossier_upload_sessions session ON session.id = batch.upload_session_id
    WHERE batch.id = ? AND batch.dossier_id = ? AND session.dossier_id = ?
      AND session.status = 'completed'`
  ).bind(batchId, context.dossier.id, context.dossier.id).first<{
    id: string;
    status: string;
    revision: number;
    upload_session_id: string;
  }>();
  if (!batch) throw new DossierError("NOT_FOUND", "The document suggestion was not found.", 404);
  if (batch.status !== "open") {
    throw new DossierError("CONFLICT", "This document suggestion is no longer open.", 409);
  }
  const pages = await context.db.prepare(`SELECT page.id AS page_id,
      latest.id AS page_version_id, page.source_asset_id,
      CASE WHEN EXISTS (
        SELECT 1 FROM dossier_document_version_pages manifest_page
        JOIN dossier_document_versions document_version
          ON document_version.id = manifest_page.document_version_id
        JOIN dossier_documents document ON document.id = document_version.document_id
        WHERE manifest_page.page_version_id = latest.id
          AND document.dossier_id = page.dossier_id AND document.status = 'confirmed'
      ) THEN 1 ELSE 0 END AS already_confirmed
    FROM dossier_pages page
    JOIN source_assets asset ON asset.id = page.source_asset_id
    JOIN dossier_page_versions latest ON latest.page_id = page.id
      AND latest.version = (SELECT MAX(candidate.version)
        FROM dossier_page_versions candidate WHERE candidate.page_id = page.id)
    WHERE page.dossier_id = ? AND asset.upload_session_id = ?
      AND page.status = 'active' AND asset.status <> 'deleted'
    ORDER BY asset.created_at, asset.id, page.source_page_number, page.id`
  ).bind(context.dossier.id, batch.upload_session_id).all<{
    page_id: string;
    page_version_id: string;
    source_asset_id: string;
    already_confirmed: number;
  }>();
  if (!pages.results.length || pages.results.some((page) => Number(page.already_confirmed) !== 0)) {
    throw new DossierError("CONFLICT", "Some pages are no longer available for grouping.", 409);
  }
  const expected = new Set(pages.results.map((page) => page.page_version_id));
  const supplied = groups.flatMap((group) => group.pageVersionIds);
  if (supplied.length !== expected.size || supplied.some((id) => !expected.has(id))) {
    throw new DossierError("CONFLICT", "Every current page must be assigned exactly once.", 409);
  }
  const pageByVersion = new Map(pages.results.map((page) => [page.page_version_id, page]));
  const keyring = await dossierKeyring();
  const documents = await Promise.all(groups.map(async (group) => {
    const documentId = opaqueId("doc");
    const versionId = opaqueId("docv");
    const titleEncrypted = await encryptDossierText(group.title, {
      dossierId: context.dossier.id,
      kind: "document-title",
      id: versionId,
      version: 1,
    }, keyring);
    const manifestJson = canonicalJson({ pageVersionIds: group.pageVersionIds });
    return {
      ...group,
      documentId,
      versionId,
      titleEncrypted,
      manifestJson,
      manifestSha256: await sha256Hex(manifestJson),
      normalizedPdfJobId: opaqueId("job"),
      extractionJobIds: group.pageVersionIds.map(() => opaqueId("job")),
    };
  }));
  const mutation = mutationId(context, operation);
  const statements: D1PreparedStatement[] = [
    casDossier(context.db, context.dossier, context.expectedRevision, mutation),
    context.db.prepare(`UPDATE dossier_document_assembly_batches
      SET status = 'accepted', revision = revision + 1,
          accepted_by_account_id = ?, accepted_at = CURRENT_TIMESTAMP,
          updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND dossier_id = ? AND status = 'open' AND revision = ?
        AND EXISTS (SELECT 1 FROM dossiers WHERE id = ? AND last_mutation_id = ?)`
    ).bind(
      context.principal.id,
      batch.id,
      context.dossier.id,
      batch.revision,
      context.dossier.id,
      mutation,
    ),
    context.db.prepare(`UPDATE dossier_processing_runs
      SET status = 'cancelled', failure_code = 'USER_CONFIRMED_ASSEMBLY',
          finished_at = CURRENT_TIMESTAMP
      WHERE status = 'started' AND job_id IN (
        SELECT processing_job_id FROM dossier_document_assembly_pages WHERE batch_id = ?
      )`).bind(batch.id),
    context.db.prepare(`UPDATE dossier_processing_jobs
      SET status = 'cancelled', failure_code = 'USER_CONFIRMED_ASSEMBLY',
          lease_owner = NULL, lease_expires_at = NULL,
          revision = revision + 1, updated_at = CURRENT_TIMESTAMP
      WHERE status IN ('queued','processing','partial') AND id IN (
        SELECT processing_job_id FROM dossier_document_assembly_pages WHERE batch_id = ?
      )`).bind(batch.id),
  ];
  for (const document of documents) {
    statements.push(
      context.db.prepare(`INSERT INTO dossier_documents
          (id, dossier_id, status, created_by_account_id)
        SELECT ?, id, 'confirmed', ? FROM dossiers
        WHERE id = ? AND last_mutation_id = ?`
      ).bind(document.documentId, context.principal.id, context.dossier.id, mutation),
      context.db.prepare(`INSERT INTO dossier_document_versions
          (id, document_id, version, title_encrypted, classification_key,
           manifest_json, manifest_sha256, confirmation_status,
           confirmed_by_account_id, confirmed_at, created_by_account_id)
        SELECT ?, ?, 1, ?, ?, ?, ?, 'user_confirmed', ?, CURRENT_TIMESTAMP, ?
        FROM dossiers WHERE id = ? AND last_mutation_id = ?`
      ).bind(
        document.versionId,
        document.documentId,
        document.titleEncrypted,
        document.classificationKey,
        document.manifestJson,
        document.manifestSha256,
        context.principal.id,
        context.principal.id,
        context.dossier.id,
        mutation,
      ),
    );
    document.pageVersionIds.forEach((pageVersionId, position) => {
      const page = pageByVersion.get(pageVersionId)!;
      statements.push(
        context.db.prepare(`INSERT INTO dossier_document_version_pages
            (document_version_id, page_version_id, position)
          SELECT ?, ?, ? FROM dossiers
          WHERE id = ? AND last_mutation_id = ?
            AND EXISTS (SELECT 1 FROM dossier_page_versions version
              JOIN dossier_pages page ON page.id = version.page_id
              JOIN source_assets asset ON asset.id = page.source_asset_id
              WHERE version.id = ? AND page.id = ? AND page.dossier_id = ?
                AND asset.upload_session_id = ? AND page.status = 'active'
                AND version.version = (SELECT MAX(latest.version)
                  FROM dossier_page_versions latest WHERE latest.page_id = page.id))`
        ).bind(
          document.versionId,
          pageVersionId,
          position,
          context.dossier.id,
          mutation,
          pageVersionId,
          page.page_id,
          context.dossier.id,
          batch.upload_session_id,
        ),
        context.db.prepare(`INSERT INTO dossier_processing_jobs
            (id, dossier_id, source_asset_id, stage, priority, input_version)
          SELECT ?, id, ?, 'extraction', 70, ? FROM dossiers
          WHERE id = ? AND last_mutation_id = ?`
        ).bind(
          document.extractionJobIds[position],
          page.source_asset_id,
          canonicalJson({
            documentVersionId: document.versionId,
            operation: "extraction",
            pageVersionIds: [pageVersionId],
          }),
          context.dossier.id,
          mutation,
        ),
      );
    });
    const firstPage = pageByVersion.get(document.pageVersionIds[0])!;
    statements.push(
      context.db.prepare(`INSERT INTO dossier_processing_jobs
          (id, dossier_id, source_asset_id, stage, priority, input_version)
        SELECT ?, id, ?, 'normalized_pdf', 80, ? FROM dossiers
        WHERE id = ? AND last_mutation_id = ?`
      ).bind(
        document.normalizedPdfJobId,
        firstPage.source_asset_id,
        canonicalJson({
          documentVersionId: document.versionId,
          pageVersionIds: document.pageVersionIds,
        }),
        context.dossier.id,
        mutation,
      ),
    );
  }
  const results = await context.db.batch(statements);
  await assertCas(context.db, context.dossier.id, context.expectedRevision, results[0]);
  if (Number(results[1]?.meta.changes ?? 0) !== 1) {
    throw new DossierError("CONFLICT", "The document suggestion changed before confirmation.", 409);
  }
  await auditSuccess(context, operation, "document_assembly", batch.id, {
    document_count: documents.length,
    page_count: supplied.length,
  });
  return {
    assembly: {
      id: batch.id,
      status: "accepted",
      revision: batch.revision + 1,
    },
    documents: documents.map((document) => ({
      id: document.documentId,
      status: "confirmed",
      revision: 1,
      latestVersion: {
        id: document.versionId,
        version: 1,
        title: document.title,
        classificationKey: document.classificationKey,
        confirmationStatus: "user_confirmed",
        pageVersionIds: document.pageVersionIds,
      },
    })),
    processingJobs: documents.flatMap((document) => [
      ...document.extractionJobIds,
      document.normalizedPdfJobId,
    ]),
    dossierRevision: context.expectedRevision + 1,
  };
}

async function confirmDocument(context: CommandContext, documentId: string) {
  const operation = "document.confirmed";
  const document = await context.db.prepare(`SELECT document.status, document.revision,
      version.id AS version_id, version.version, version.title_encrypted,
      version.classification_key, version.manifest_json
    FROM dossier_documents document JOIN dossier_document_versions version
      ON version.document_id = document.id
    WHERE document.id = ? AND document.dossier_id = ?
      AND version.version = (SELECT MAX(latest.version) FROM dossier_document_versions latest
        WHERE latest.document_id = document.id)`
  ).bind(documentId, context.dossier.id).first<{
    status: string; revision: number; version_id: string; version: number;
    title_encrypted: string; classification_key: string; manifest_json: string;
  }>();
  if (!document) throw new DossierError("NOT_FOUND", "The document was not found.", 404);
  if (document.status !== "draft") throw new DossierError("CONFLICT", "Only a draft document can be confirmed.", 409);
  const pages = await context.db.prepare(`SELECT manifest_page.page_version_id,
      manifest_page.position, page.source_asset_id
    FROM dossier_document_version_pages manifest_page
    JOIN dossier_page_versions page_version ON page_version.id = manifest_page.page_version_id
    JOIN dossier_pages page ON page.id = page_version.page_id
    WHERE manifest_page.document_version_id = ? AND page.status = 'active'
    ORDER BY manifest_page.position`
  ).bind(document.version_id).all<{
    page_version_id: string;
    position: number;
    source_asset_id: string;
  }>();
  if (!pages.results.length) throw new DossierError("CONFLICT", "A document without pages cannot be confirmed.", 409);
  const firstPage = await context.db.prepare(`SELECT page.source_asset_id
    FROM dossier_page_versions version
    JOIN dossier_pages page ON page.id = version.page_id
    WHERE version.id = ? AND page.dossier_id = ? AND page.status = 'active'`
  ).bind(pages.results[0].page_version_id, context.dossier.id)
    .first<{ source_asset_id: string }>();
  if (!firstPage) throw new DossierError("CONFLICT", "The first document page is no longer active.", 409);
  const title = await decryptDossierText(document.title_encrypted, {
    dossierId: context.dossier.id,
    kind: "document-title",
    id: document.version_id,
    version: document.version,
  });
  const nextVersion = document.version + 1;
  const versionId = opaqueId("docv");
  const titleEncrypted = await encryptDossierText(title, {
    dossierId: context.dossier.id,
    kind: "document-title",
    id: versionId,
    version: nextVersion,
  });
  const manifestSha = await sha256Hex(document.manifest_json);
  const pageVersionIds = pages.results.map((page) => page.page_version_id);
  const normalizedPdfJobId = opaqueId("job");
  const normalizedPdfInputVersion = canonicalJson({ documentVersionId: versionId, pageVersionIds });
  const classificationJobIds = pages.results.map((page) => (
    `job_classification_${versionId}_${page.position}`
  ));
  const extractionJobIds = pages.results.map((page) => (
    `job_extraction_${versionId}_${page.position}`
  ));
  const mutation = mutationId(context, operation);
  const statements: D1PreparedStatement[] = [
    casDossier(context.db, context.dossier, context.expectedRevision, mutation),
    context.db.prepare(`UPDATE dossier_documents SET status = 'confirmed', revision = revision + 1,
        updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND dossier_id = ? AND status = 'draft'
        AND EXISTS (SELECT 1 FROM dossiers WHERE id = ? AND last_mutation_id = ?)`
    ).bind(documentId, context.dossier.id, context.dossier.id, mutation),
    context.db.prepare(`INSERT INTO dossier_document_versions
        (id, document_id, version, parent_version_id, title_encrypted,
         classification_key, manifest_json, manifest_sha256, confirmation_status,
         confirmed_by_account_id, confirmed_at, created_by_account_id)
      SELECT ?, ?, ?, ?, ?, ?, ?, ?, 'user_confirmed', ?, CURRENT_TIMESTAMP, ?
      FROM dossiers WHERE id = ? AND last_mutation_id = ?`
    ).bind(
      versionId, documentId, nextVersion, document.version_id, titleEncrypted,
      document.classification_key, document.manifest_json, manifestSha,
      context.principal.id, context.principal.id, context.dossier.id, mutation,
    ),
  ];
  for (const page of pages.results) {
    statements.push(context.db.prepare(`INSERT INTO dossier_document_version_pages
        (document_version_id, page_version_id, position)
      SELECT ?, ?, ? FROM dossiers WHERE id = ? AND last_mutation_id = ?`
    ).bind(versionId, page.page_version_id, page.position, context.dossier.id, mutation));
  }
  statements.push(context.db.prepare(`INSERT INTO dossier_processing_jobs
      (id, dossier_id, source_asset_id, stage, priority, input_version)
    SELECT ?, id, ?, 'normalized_pdf', 80, ? FROM dossiers
    WHERE id = ? AND last_mutation_id = ?`
  ).bind(
    normalizedPdfJobId,
    firstPage.source_asset_id,
    normalizedPdfInputVersion,
    context.dossier.id,
    mutation,
  ));
  statements.push(
    context.db.prepare(`INSERT INTO dossier_processing_jobs
        (id, dossier_id, source_asset_id, stage, priority, input_version)
      SELECT 'job_classification_' || ? || '_' || manifest_page.position,
        dossier.id, page.source_asset_id, 'classification', 60,
        '{"documentVersionId":"' || ? || '","operation":"classification","pageVersionIds":["'
          || manifest_page.page_version_id || '"]}'
      FROM dossiers dossier
      JOIN dossier_document_version_pages manifest_page
        ON manifest_page.document_version_id = ?
      JOIN dossier_page_versions page_version ON page_version.id = manifest_page.page_version_id
      JOIN dossier_pages page ON page.id = page_version.page_id
      WHERE dossier.id = ? AND dossier.last_mutation_id = ? AND page.status = 'active'`
    ).bind(versionId, versionId, versionId, context.dossier.id, mutation),
    context.db.prepare(`INSERT INTO dossier_processing_jobs
        (id, dossier_id, source_asset_id, stage, priority, input_version)
      SELECT 'job_extraction_' || ? || '_' || manifest_page.position,
        dossier.id, page.source_asset_id, 'extraction', 70,
        '{"documentVersionId":"' || ? || '","operation":"extraction","pageVersionIds":["'
          || manifest_page.page_version_id || '"]}'
      FROM dossiers dossier
      JOIN dossier_document_version_pages manifest_page
        ON manifest_page.document_version_id = ?
      JOIN dossier_page_versions page_version ON page_version.id = manifest_page.page_version_id
      JOIN dossier_pages page ON page.id = page_version.page_id
      WHERE dossier.id = ? AND dossier.last_mutation_id = ? AND page.status = 'active'`
    ).bind(versionId, versionId, versionId, context.dossier.id, mutation),
  );
  const results = await context.db.batch(statements);
  await assertCas(context.db, context.dossier.id, context.expectedRevision, results[0]);
  if (!Number(results[1]?.meta.changes ?? 0)) throw new DossierError("CONFLICT", "The document changed before confirmation.", 409);
  await auditSuccess(context, operation, "document", documentId, { document_version: nextVersion });
  return {
    document: {
      id: documentId, status: "confirmed", revision: document.revision + 1,
      latestVersion: {
        id: versionId, version: nextVersion, title,
        classificationKey: document.classification_key,
        confirmationStatus: "user_confirmed",
        pageVersionIds,
      },
    },
    processingJobs: [...classificationJobIds, ...extractionJobIds, normalizedPdfJobId],
    dossierRevision: context.expectedRevision + 1,
  };
}

async function createObservation(context: CommandContext) {
  const operation = "observation.created";
  const kind = safeKey(requireString(context.body, "observationKind", 120), "observationKind");
  const pageVersionId = requireId(context.body.pageVersionId, "pageVersionId");
  const excerpt = requireString(context.body, "excerpt", 4_000);
  if (!("value" in context.body)) throw new DossierError("BAD_REQUEST", "value is required; use null for unknown.");
  const value = context.body.value;
  const valueJson = canonicalJson(value);
  if (new TextEncoder().encode(valueJson).byteLength > 32_000) {
    throw new DossierError("BODY_TOO_LARGE", "The observation value is too large.", 413);
  }
  const subjectId = optionalId(context.body.subjectId, "subjectId");
  const startOffset = context.body.startOffset === undefined
    ? null
    : nonNegativeInteger(context.body.startOffset, "startOffset", 10_000_000);
  const endOffset = context.body.endOffset === undefined
    ? null
    : nonNegativeInteger(context.body.endOffset, "endOffset", 10_000_000);
  if ((startOffset === null) !== (endOffset === null) || (startOffset !== null && endOffset! < startOffset)) {
    throw new DossierError("BAD_REQUEST", "The source span is invalid.");
  }
  const page = await context.db.prepare(`SELECT version.id
    FROM dossier_page_versions version JOIN dossier_pages page ON page.id = version.page_id
    WHERE version.id = ? AND page.dossier_id = ? AND page.status = 'active'`
  ).bind(pageVersionId, context.dossier.id).first<{ id: string }>();
  if (!page) throw new DossierError("BAD_REQUEST", "The source page version is not active in this dossier.");
  if (subjectId) {
    const subject = await context.db.prepare(`SELECT id FROM dossier_subjects
      WHERE id = ? AND dossier_id = ? AND status = 'active'`
    ).bind(subjectId, context.dossier.id).first<{ id: string }>();
    if (!subject) throw new DossierError("BAD_REQUEST", "The subject is not active in this dossier.");
  }
  const observationId = opaqueId("obs");
  const anchorId = opaqueId("anchor");
  const keyring = await dossierKeyring();
  const valueEncrypted = await encryptDossierJson(value, {
    dossierId: context.dossier.id, kind: "observation-value", id: observationId, version: 1,
  }, keyring);
  const excerptEncrypted = await encryptDossierText(excerpt, {
    dossierId: context.dossier.id, kind: "source-excerpt", id: anchorId, version: 1,
  }, keyring);
  const excerptSha = await sha256Hex(excerpt);
  const mutation = mutationId(context, operation);
  const results = await context.db.batch([
    casDossier(context.db, context.dossier, context.expectedRevision, mutation),
    context.db.prepare(`INSERT INTO dossier_observations
        (id, dossier_id, subject_id, observation_kind, value_encrypted, source_type,
         confidence_bps, verification_status, created_by_account_id,
         confirmed_by_account_id, confirmed_at)
      SELECT ?, id, ?, ?, ?, 'user', 10000, 'user_confirmed', ?, ?, CURRENT_TIMESTAMP
      FROM dossiers WHERE id = ? AND last_mutation_id = ?`
    ).bind(
      observationId, subjectId ?? null, kind, valueEncrypted,
      context.principal.id, context.principal.id, context.dossier.id, mutation,
    ),
    context.db.prepare(`INSERT INTO dossier_source_anchors
        (id, dossier_id, target_kind, target_id, page_version_id,
         excerpt_encrypted, excerpt_sha256, start_offset, end_offset)
      SELECT ?, id, 'observation', ?, ?, ?, ?, ?, ? FROM dossiers
      WHERE id = ? AND last_mutation_id = ?`
    ).bind(
      anchorId, observationId, pageVersionId, excerptEncrypted, excerptSha,
      startOffset, endOffset, context.dossier.id, mutation,
    ),
  ]);
  await assertCas(context.db, context.dossier.id, context.expectedRevision, results[0]);
  await auditSuccess(context, operation, "observation", observationId, {
    observation_kind: kind,
    value_unknown: value === null || value === "unknown",
  });
  return {
    observation: {
      id: observationId, subjectId: subjectId ?? null, kind, sourceType: "user",
      confidenceBps: 10000, verificationStatus: "user_confirmed", revision: 1,
      value,
      provenance: {
        anchorId, pageVersionId, excerptSha256: excerptSha, startOffset, endOffset,
      },
    },
    dossierRevision: context.expectedRevision + 1,
  };
}

async function setObservationStatus(context: CommandContext, observationId: string) {
  const action = requireString(context.body, "action", 40);
  if (action !== "confirm" && action !== "reject") {
    throw new DossierError("UNSUPPORTED_OPERATION", "Use confirm or reject.", 400);
  }
  const operation = action === "confirm" ? "observation.confirmed" : "observation.rejected";
  const targetStatus = action === "confirm" ? "user_confirmed" : "rejected";
  const observation = await context.db.prepare(`SELECT id, verification_status, revision
    FROM dossier_observations WHERE id = ? AND dossier_id = ?
      AND verification_status IN ('machine_candidate','user_confirmed','rejected','conflicted')
      AND EXISTS (SELECT 1 FROM dossier_source_anchors anchor
        WHERE anchor.dossier_id = dossier_observations.dossier_id
          AND anchor.target_kind = 'observation' AND anchor.target_id = dossier_observations.id)`
  ).bind(observationId, context.dossier.id).first<{ id: string; verification_status: string; revision: number }>();
  if (!observation) throw new DossierError("NOT_FOUND", "The sourced observation was not found.", 404);
  const mutation = mutationId(context, operation);
  const results = await context.db.batch([
    casDossier(context.db, context.dossier, context.expectedRevision, mutation),
    context.db.prepare(`UPDATE dossier_observations SET verification_status = ?,
        revision = revision + 1, confirmed_by_account_id = ?,
        confirmed_at = CASE WHEN ? = 'user_confirmed' THEN CURRENT_TIMESTAMP ELSE NULL END,
        updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND dossier_id = ? AND revision = ?
        AND EXISTS (SELECT 1 FROM dossiers WHERE id = ? AND last_mutation_id = ?)`
    ).bind(
      targetStatus, context.principal.id, targetStatus, observationId,
      context.dossier.id, observation.revision, context.dossier.id, mutation,
    ),
  ]);
  await assertCas(context.db, context.dossier.id, context.expectedRevision, results[0]);
  if (!Number(results[1]?.meta.changes ?? 0)) throw new DossierError("CONFLICT", "The observation changed concurrently.", 409);
  await auditSuccess(context, operation, "observation", observationId);
  return {
    observation: { id: observationId, verificationStatus: targetStatus, revision: observation.revision + 1 },
    dossierRevision: context.expectedRevision + 1,
  };
}

async function createProceeding(context: CommandContext) {
  const operation = "proceeding.created";
  const proceedingKind = safeKey(requireString(context.body, "proceedingKind", 120), "proceedingKind");
  const stageKey = safeKey(requireString(context.body, "stageKey", 120), "stageKey");
  const basisObservationIds = stringArray(context.body.basisObservationIds, "basisObservationIds", 100);
  const placeholders = basisObservationIds.map(() => "?").join(",");
  const confirmed = await context.db.prepare(`SELECT COUNT(*) AS count FROM dossier_observations
    WHERE dossier_id = ? AND id IN (${placeholders})
      AND verification_status IN ('user_confirmed','reviewer_confirmed')
      AND EXISTS (SELECT 1 FROM dossier_source_anchors anchor
        WHERE anchor.target_kind = 'observation' AND anchor.target_id = dossier_observations.id)`
  ).bind(context.dossier.id, ...basisObservationIds).first<{ count: number }>();
  if (Number(confirmed?.count ?? 0) !== basisObservationIds.length) {
    throw new DossierError("BAD_REQUEST", "Proceedings may use only confirmed, sourced observations.");
  }
  const riskLevel = optionalString(context.body, "riskLevel", 20) ?? "normal";
  if (!new Set(["normal", "urgent", "critical"]).has(riskLevel)) {
    throw new DossierError("BAD_REQUEST", "riskLevel is invalid.");
  }
  const authority = optionalString(context.body, "authority", 500);
  const referenceNumber = optionalString(context.body, "referenceNumber", 200);
  const proceedingId = opaqueId("proc");
  const versionId = opaqueId("procv");
  const keyring = await dossierKeyring();
  const authorityEncrypted = authority
    ? await encryptDossierText(authority, {
        dossierId: context.dossier.id, kind: "proceeding-authority", id: versionId, version: 1,
      }, keyring)
    : null;
  const referenceEncrypted = referenceNumber
    ? await encryptDossierText(referenceNumber, {
        dossierId: context.dossier.id, kind: "proceeding-reference", id: versionId, version: 1,
      }, keyring)
    : null;
  const mutation = mutationId(context, operation);
  const results = await context.db.batch([
    casDossier(context.db, context.dossier, context.expectedRevision, mutation),
    context.db.prepare(`INSERT INTO dossier_proceedings
        (id, dossier_id, proceeding_kind, risk_level, created_by_account_id)
      SELECT ?, id, ?, ?, ? FROM dossiers WHERE id = ? AND last_mutation_id = ?`
    ).bind(
      proceedingId, proceedingKind, riskLevel, context.principal.id,
      context.dossier.id, mutation,
    ),
    context.db.prepare(`INSERT INTO dossier_proceeding_versions
        (id, proceeding_id, version, stage_key, authority_encrypted,
         reference_number_encrypted, basis_observation_ids_json, created_by_account_id)
      SELECT ?, ?, 1, ?, ?, ?, ?, ? FROM dossiers
      WHERE id = ? AND last_mutation_id = ?`
    ).bind(
      versionId, proceedingId, stageKey, authorityEncrypted, referenceEncrypted,
      canonicalJson(basisObservationIds), context.principal.id,
      context.dossier.id, mutation,
    ),
  ]);
  await assertCas(context.db, context.dossier.id, context.expectedRevision, results[0]);
  await auditSuccess(context, operation, "proceeding", proceedingId, {
    basis_observation_count: basisObservationIds.length,
    risk_level: riskLevel,
  });
  return {
    proceeding: {
      id: proceedingId, kind: proceedingKind, status: "candidate", riskLevel,
      revision: 1,
      latestVersion: {
        id: versionId, version: 1, stageKey, authority: authority ?? null,
        referenceNumber: referenceNumber ?? null, basisObservationIds,
      },
    },
    dossierRevision: context.expectedRevision + 1,
  };
}

async function createDeadlineCandidate(context: CommandContext) {
  const operation = "deadline.proposed";
  const proceedingId = optionalId(context.body.proceedingId, "proceedingId");
  const triggerEventId = optionalId(context.body.triggerEventId, "triggerEventId");
  const ruleVersionId = optionalId(context.body.ruleVersionId, "ruleVersionId");
  const proposedDueOn = isoDate(context.body.proposedDueOn, "proposedDueOn", true);
  const literal = optionalString(context.body, "literalDeadline", 1_000);
  if (!triggerEventId && !literal) {
    throw new DossierError("BAD_REQUEST", "A sourced trigger event or literal deadline is required.");
  }
  if (proceedingId) {
    const row = await context.db.prepare(`SELECT id FROM dossier_proceedings
      WHERE id = ? AND dossier_id = ? AND status <> 'superseded'`
    ).bind(proceedingId, context.dossier.id).first<{ id: string }>();
    if (!row) throw new DossierError("BAD_REQUEST", "The proceeding was not found in this dossier.");
  }
  if (triggerEventId) {
    const row = await context.db.prepare(`SELECT event.id FROM dossier_timeline_events event
      WHERE event.id = ? AND event.dossier_id = ? AND event.status IN ('user_confirmed','reviewer_confirmed')
        AND EXISTS (SELECT 1 FROM dossier_event_sources source WHERE source.event_id = event.id)`
    ).bind(triggerEventId, context.dossier.id).first<{ id: string }>();
    if (!row) throw new DossierError("BAD_REQUEST", "The trigger event must be confirmed and sourced.");
  }
  const uncertaintyKey = safeKey(optionalString(context.body, "uncertaintyKey", 120) ?? "unknown", "uncertaintyKey");
  const id = opaqueId("deadline");
  const literalEncrypted = literal
    ? await encryptDossierText(literal, {
        dossierId: context.dossier.id, kind: "deadline-literal", id, version: 1,
      })
    : null;
  const mutation = mutationId(context, operation);
  const results = await context.db.batch([
    casDossier(context.db, context.dossier, context.expectedRevision, mutation),
    context.db.prepare(`INSERT INTO dossier_deadline_candidates
        (id, dossier_id, proceeding_id, trigger_event_id, rule_version_id,
         proposed_due_on, literal_deadline_encrypted, uncertainty_key,
         status, required_review_level)
      SELECT ?, id, ?, ?, ?, ?, ?, ?, 'needs_review', 'R2' FROM dossiers
      WHERE id = ? AND last_mutation_id = ?`
    ).bind(
      id, proceedingId ?? null, triggerEventId ?? null, ruleVersionId ?? null,
      proposedDueOn ?? null, literalEncrypted, uncertaintyKey,
      context.dossier.id, mutation,
    ),
    context.db.prepare(`INSERT INTO dossier_review_items
        (id, dossier_id, review_kind, target_kind, target_id, required_review_level,
         priority, due_at)
      SELECT ?, id, 'deadline', 'deadline_candidate', ?, 'R2', 25, ? FROM dossiers
      WHERE id = ? AND last_mutation_id = ?`
    ).bind(
      opaqueId("review"), id,
      proposedDueOn ? `${proposedDueOn}T00:00:00.000Z` : null,
      context.dossier.id, mutation,
    ),
  ]);
  await assertCas(context.db, context.dossier.id, context.expectedRevision, results[0]);
  await auditSuccess(context, operation, "deadline_candidate", id, {
    due_known: Boolean(proposedDueOn),
    required_review_level: "R2",
  });
  return {
    deadline: {
      id, proceedingId: proceedingId ?? null, triggerEventId: triggerEventId ?? null,
      ruleVersionId: ruleVersionId ?? null, proposedDueOn: proposedDueOn ?? null,
      uncertaintyKey, status: "needs_review", requiredReviewLevel: "R2", revision: 1,
      confirmation: null,
    },
    dossierRevision: context.expectedRevision + 1,
  };
}

async function createTask(context: CommandContext) {
  const operation = "task.created";
  const taskKind = safeKey(requireString(context.body, "taskKind", 120), "taskKind");
  const title = requireString(context.body, "title", 300);
  const description = optionalString(context.body, "description", 4_000);
  const priority = optionalString(context.body, "priority", 20) ?? "normal";
  if (!new Set(["low", "normal", "high", "urgent"]).has(priority)) {
    throw new DossierError("BAD_REQUEST", "priority is invalid.");
  }
  const dueAt = isoDate(context.body.dueAt, "dueAt");
  const id = opaqueId("task");
  const keyring = await dossierKeyring();
  const titleEncrypted = await encryptDossierText(title, {
    dossierId: context.dossier.id, kind: "task-title", id, version: 1,
  }, keyring);
  const descriptionEncrypted = description
    ? await encryptDossierText(description, {
        dossierId: context.dossier.id, kind: "task-description", id, version: 1,
      }, keyring)
    : null;
  const mutation = mutationId(context, operation);
  const results = await context.db.batch([
    casDossier(context.db, context.dossier, context.expectedRevision, mutation),
    context.db.prepare(`INSERT INTO dossier_tasks
        (id, dossier_id, task_kind, title_encrypted, description_encrypted,
         assignee_kind, assignee_id, priority, due_at, created_by_kind, created_by_id)
      SELECT ?, id, ?, ?, ?, 'account', ?, ?, ?, 'account', ? FROM dossiers
      WHERE id = ? AND last_mutation_id = ?`
    ).bind(
      id, taskKind, titleEncrypted, descriptionEncrypted, context.principal.id,
      priority, dueAt ?? null, context.principal.id, context.dossier.id, mutation,
    ),
  ]);
  await assertCas(context.db, context.dossier.id, context.expectedRevision, results[0]);
  await auditSuccess(context, operation, "task", id, { task_kind: taskKind, priority });
  return {
    task: {
      id, kind: taskKind, title, description: description ?? null,
      assigneeKind: "account", assigneeId: context.principal.id,
      status: "open", priority, dueAt: dueAt ?? null, revision: 1,
    },
    dossierRevision: context.expectedRevision + 1,
  };
}

async function completeTask(context: CommandContext, taskId: string) {
  const operation = "task.completed";
  const task = await context.db.prepare(`SELECT id, revision FROM dossier_tasks
    WHERE id = ? AND dossier_id = ? AND assignee_kind = 'account' AND assignee_id = ?
      AND status IN ('open','in_progress')`
  ).bind(taskId, context.dossier.id, context.principal.id).first<{ id: string; revision: number }>();
  if (!task) throw new DossierError("NOT_FOUND", "The open task was not found.", 404);
  const mutation = mutationId(context, operation);
  const results = await context.db.batch([
    casDossier(context.db, context.dossier, context.expectedRevision, mutation),
    context.db.prepare(`UPDATE dossier_tasks SET status = 'completed', revision = revision + 1,
        completed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND dossier_id = ? AND revision = ?
        AND EXISTS (SELECT 1 FROM dossiers WHERE id = ? AND last_mutation_id = ?)`
    ).bind(taskId, context.dossier.id, task.revision, context.dossier.id, mutation),
  ]);
  await assertCas(context.db, context.dossier.id, context.expectedRevision, results[0]);
  if (!Number(results[1]?.meta.changes ?? 0)) throw new DossierError("CONFLICT", "The task changed concurrently.", 409);
  await auditSuccess(context, operation, "task", taskId);
  return {
    task: { id: taskId, status: "completed", revision: task.revision + 1 },
    dossierRevision: context.expectedRevision + 1,
  };
}

type CitationInput = { observationId: string; sourceAnchorId: string; citationKey: string };

function citations(value: unknown): CitationInput[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > 250) {
    throw new DossierError("BAD_REQUEST", "citations must be a bounded non-empty list.");
  }
  const parsed = value.map((item, position) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new DossierError("BAD_REQUEST", `citations[${position}] is invalid.`);
    }
    const record = item as Record<string, unknown>;
    return {
      observationId: requireId(record.observationId, "observationId"),
      sourceAnchorId: requireId(record.sourceAnchorId, "sourceAnchorId"),
      citationKey: safeKey(requireString(record, "citationKey", 120), "citationKey"),
    };
  });
  const pairs = parsed.map((item) => `${item.observationId}:${item.sourceAnchorId}`);
  if (new Set(pairs).size !== pairs.length) throw new DossierError("BAD_REQUEST", "citations cannot contain duplicates.");
  return parsed;
}

async function createDraftVersion(context: CommandContext) {
  const operation = "draft.version_created";
  const body = requireString(context.body, "body", 200_000);
  const languageTag = requireString(context.body, "languageTag", 35);
  if (!/^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(languageTag)) {
    throw new DossierError("BAD_REQUEST", "languageTag is invalid.");
  }
  const draftIdInput = optionalId(context.body.draftId, "draftId");
  const proceedingId = optionalId(context.body.proceedingId, "proceedingId");
  const draftKind = safeKey(requireString(context.body, "draftKind", 120), "draftKind");
  const citationItems = citations(context.body.citations);
  for (const citation of citationItems) {
    const source = await context.db.prepare(`SELECT observation.id
      FROM dossier_observations observation
      JOIN dossier_source_anchors anchor
        ON anchor.dossier_id = observation.dossier_id
       AND anchor.target_kind = 'observation' AND anchor.target_id = observation.id
      WHERE observation.id = ? AND observation.dossier_id = ?
        AND observation.verification_status IN ('user_confirmed','reviewer_confirmed')
        AND anchor.id = ?`
    ).bind(citation.observationId, context.dossier.id, citation.sourceAnchorId).first<{ id: string }>();
    if (!source) throw new DossierError("BAD_REQUEST", "Every citation must reference a confirmed observation and its immutable source anchor.");
  }
  const draftId = draftIdInput ?? opaqueId("draft");
  let draftRevision = 0;
  let nextVersion = 1;
  let parentVersionId: string | null = null;
  if (draftIdInput) {
    const existing = await context.db.prepare(`SELECT draft.revision,
        version.id AS version_id, version.version
      FROM dossier_drafts draft LEFT JOIN dossier_draft_versions version
        ON version.draft_id = draft.id AND version.version = (
          SELECT MAX(latest.version) FROM dossier_draft_versions latest WHERE latest.draft_id = draft.id)
      WHERE draft.id = ? AND draft.dossier_id = ? AND draft.status IN ('draft','review_requested')`
    ).bind(draftIdInput, context.dossier.id).first<{
      revision: number; version_id: string | null; version: number | null;
    }>();
    if (!existing) throw new DossierError("NOT_FOUND", "The editable draft was not found.", 404);
    draftRevision = existing.revision;
    nextVersion = Number(existing.version ?? 0) + 1;
    parentVersionId = existing.version_id;
  }
  const versionId = opaqueId("draftv");
  const sourceManifest = canonicalJson(citationItems);
  const sourceManifestSha = await sha256Hex(sourceManifest);
  const bodySha = await sha256Hex(body);
  const bodyEncrypted = await encryptDossierText(body, {
    dossierId: context.dossier.id, kind: "draft-body", id: versionId, version: nextVersion,
  });
  const mutation = mutationId(context, operation);
  const statements: D1PreparedStatement[] = [
    casDossier(context.db, context.dossier, context.expectedRevision, mutation),
  ];
  if (draftIdInput) {
    statements.push(context.db.prepare(`UPDATE dossier_drafts SET status = 'draft',
        revision = revision + 1, updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND dossier_id = ? AND revision = ?
        AND EXISTS (SELECT 1 FROM dossiers WHERE id = ? AND last_mutation_id = ?)`
    ).bind(draftId, context.dossier.id, draftRevision, context.dossier.id, mutation));
  } else {
    statements.push(context.db.prepare(`INSERT INTO dossier_drafts
        (id, dossier_id, proceeding_id, draft_kind, created_by_kind, created_by_id)
      SELECT ?, id, ?, ?, 'account', ? FROM dossiers
      WHERE id = ? AND last_mutation_id = ?`
    ).bind(
      draftId, proceedingId ?? null, draftKind, context.principal.id,
      context.dossier.id, mutation,
    ));
  }
  statements.push(context.db.prepare(`INSERT INTO dossier_draft_versions
      (id, draft_id, version, parent_version_id, language_tag, body_encrypted,
       body_sha256, generator_release, source_manifest_sha256,
       created_by_kind, created_by_id)
    SELECT ?, ?, ?, ?, ?, ?, ?, 'human', ?, 'account', ? FROM dossiers
    WHERE id = ? AND last_mutation_id = ?`
  ).bind(
    versionId, draftId, nextVersion, parentVersionId, languageTag, bodyEncrypted,
    bodySha, sourceManifestSha, context.principal.id, context.dossier.id, mutation,
  ));
  citationItems.forEach((citation, position) => {
    statements.push(context.db.prepare(`INSERT INTO dossier_draft_citations
        (id, draft_version_id, observation_id, source_anchor_id, citation_key, position)
      SELECT ?, ?, ?, ?, ?, ? FROM dossiers
      WHERE id = ? AND last_mutation_id = ?`
    ).bind(
      opaqueId("cite"), versionId, citation.observationId, citation.sourceAnchorId,
      citation.citationKey, position, context.dossier.id, mutation,
    ));
  });
  const results = await context.db.batch(statements);
  await assertCas(context.db, context.dossier.id, context.expectedRevision, results[0]);
  if (!Number(results[1]?.meta.changes ?? 0)) throw new DossierError("CONFLICT", "The draft changed concurrently.", 409);
  await auditSuccess(context, operation, "draft", draftId, {
    draft_version: nextVersion,
    citation_count: citationItems.length,
    generator_release: "human",
  });
  return {
    draft: {
      id: draftId, proceedingId: proceedingId ?? null, kind: draftKind,
      status: "draft", revision: draftRevision + 1,
      latestVersion: {
        id: versionId, version: nextVersion, languageTag, body,
        bodySha256: bodySha, generatorRelease: "human",
        sourceManifestSha256: sourceManifestSha, citations: citationItems,
      },
    },
    dossierRevision: context.expectedRevision + 1,
  };
}

async function generateGroundedDraft(context: CommandContext) {
  const draftKind = safeKey(requireString(context.body, "draftKind", 120), "draftKind");
  const languageTag = requireString(context.body, "languageTag", 35);
  const proceedingId = optionalId(context.body.proceedingId, "proceedingId");
  return createGroundedDraftRequest({
    db: context.db,
    dossier: context.dossier,
    principal: context.principal,
    requestId: context.requestId,
    idempotencyKey: context.idempotencyKey,
    expectedRevision: context.expectedRevision,
    draftKind,
    languageTag,
    proceedingId,
  });
}

async function requestDraftReview(context: CommandContext, draftId: string) {
  const operation = "draft.review_requested";
  const draft = await context.db.prepare(`SELECT draft.revision,
      version.id AS version_id, version.version
    FROM dossier_drafts draft
    JOIN dossier_draft_versions version ON version.draft_id = draft.id
      AND version.version = (SELECT MAX(latest.version)
        FROM dossier_draft_versions latest WHERE latest.draft_id = draft.id)
    WHERE draft.id = ? AND draft.dossier_id = ? AND draft.status = 'draft'`
  ).bind(draftId, context.dossier.id).first<{
    revision: number;
    version_id: string;
    version: number;
  }>();
  if (!draft) {
    throw new DossierError("CONFLICT", "Only a completed draft can be sent for review.", 409);
  }
  const reviewId = opaqueId("review");
  const mutation = mutationId(context, operation);
  const results = await context.db.batch([
    casDossier(context.db, context.dossier, context.expectedRevision, mutation),
    context.db.prepare(`UPDATE dossier_drafts SET status = 'review_requested',
        revision = revision + 1, updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND dossier_id = ? AND status = 'draft' AND revision = ?
        AND EXISTS (SELECT 1 FROM dossiers WHERE id = ? AND last_mutation_id = ?)`
    ).bind(
      draftId,
      context.dossier.id,
      Number(draft.revision),
      context.dossier.id,
      mutation,
    ),
    context.db.prepare(`INSERT INTO dossier_review_items
        (id, dossier_id, review_kind, target_kind, target_id, target_version,
         required_review_level, priority, status)
      SELECT ?, id, 'draft', 'draft', ?, ?, 'R2', 80, 'open'
      FROM dossiers WHERE id = ? AND last_mutation_id = ?`
    ).bind(
      reviewId,
      draftId,
      Number(draft.version),
      context.dossier.id,
      mutation,
    ),
  ]);
  await assertCas(context.db, context.dossier.id, context.expectedRevision, results[0]);
  if (Number(results[1]?.meta.changes ?? 0) !== 1
    || Number(results[2]?.meta.changes ?? 0) !== 1) {
    throw new DossierError("CONFLICT", "The draft review request could not be recorded.", 409);
  }
  await auditSuccess(context, operation, "draft", draftId, {
    draft_version: Number(draft.version),
    review_level: "R2",
  });
  return {
    draft: {
      id: draftId,
      status: "review_requested",
      revision: Number(draft.revision) + 1,
      latestVersion: { id: draft.version_id, version: Number(draft.version) },
    },
    review: {
      id: reviewId,
      kind: "draft",
      targetId: draftId,
      targetVersion: Number(draft.version),
      status: "open",
    },
    dossierRevision: context.expectedRevision + 1,
  };
}

async function createExport(context: CommandContext) {
  const operation = "export.requested";
  const exportKind = requireString(context.body, "exportKind", 80);
  if (!new Set(["case_bundle", "document_pdf", "draft_pdf", "data_portability"]).has(exportKind)) {
    throw new DossierError("BAD_REQUEST", "exportKind is invalid.");
  }
  const targetResourceKind = exportKind === "document_pdf"
    ? "document"
    : exportKind === "draft_pdf" ? "draft" : null;
  const targetResourceId = context.body.targetResourceId === undefined || context.body.targetResourceId === null
    ? null
    : requireId(context.body.targetResourceId, "targetResourceId");
  if ((targetResourceKind === null) !== (targetResourceId === null)) {
    throw new DossierError(
      "BAD_REQUEST",
      targetResourceKind
        ? "targetResourceId is required for a resource PDF."
        : "A bundle or portability export cannot target one resource.",
    );
  }
  if (targetResourceKind === "document") {
    const document = await context.db.prepare(`SELECT id FROM dossier_documents
      WHERE id = ? AND dossier_id = ? AND status <> 'removed'`
    ).bind(targetResourceId, context.dossier.id).first<{ id: string }>();
    if (!document) throw new DossierError("NOT_FOUND", "The export document was not found.", 404);
  }
  if (targetResourceKind === "draft") {
    const draft = await context.db.prepare(`SELECT id FROM dossier_drafts
      WHERE id = ? AND dossier_id = ? AND status <> 'withdrawn'`
    ).bind(targetResourceId, context.dossier.id).first<{ id: string }>();
    if (!draft) throw new DossierError("NOT_FOUND", "The export draft was not found.", 404);
  }
  const id = opaqueId("export");
  const expiresModifier = sqlDeadlineModifier(EXPORT_RETENTION_HOURS, "hours");
  const mutation = mutationId(context, operation);
  const results = await context.db.batch([
    casDossier(context.db, context.dossier, context.expectedRevision, mutation),
    context.db.prepare(`INSERT INTO dossier_exports
        (id, dossier_id, export_kind, requested_by_kind, requested_by_id, expires_at,
         target_resource_kind, target_resource_id, requested_source_revision,
         next_attempt_at)
      SELECT ?, id, ?, 'account', ?, datetime(CURRENT_TIMESTAMP, ?), ?, ?, ?, CURRENT_TIMESTAMP
      FROM dossiers WHERE id = ? AND last_mutation_id = ?`
    ).bind(
      id, exportKind, context.principal.id, expiresModifier,
      targetResourceKind, targetResourceId, context.expectedRevision + 1,
      context.dossier.id, mutation,
    ),
  ]);
  await assertCas(context.db, context.dossier.id, context.expectedRevision, results[0]);
  await auditSuccess(context, operation, "export", id, { export_kind: exportKind });
  // Report the stored deadline rather than a second local estimate, so the
  // client never shows a retention window the database does not hold.
  const storedExport = await context.db.prepare(
    "SELECT expires_at FROM dossier_exports WHERE id = ?",
  ).bind(id).first<{ expires_at: string }>();
  return {
    export: {
      id,
      kind: exportKind,
      targetResourceKind,
      targetResourceId,
      requestedSourceRevision: context.expectedRevision + 1,
      status: "queued",
      revision: 1,
      expiresAt: storedExport?.expires_at ?? null,
    },
    exportJobs: [id],
    dossierRevision: context.expectedRevision + 1,
  };
}

async function requestDossierDeletion(context: CommandContext) {
  const operation = "deletion.requested";
  const existing = await context.db.prepare(`SELECT id, status, revision
    FROM dossier_deletion_requests WHERE dossier_id = ?
      AND status IN ('requested','identity_verified','blocked_legal_hold','approved','executing')`
  ).bind(context.dossier.id).first<{ id: string; status: string; revision: number }>();
  if (existing) {
    throw new DossierError("CONFLICT", "An active deletion request already exists.", 409);
  }
  const id = opaqueId("deletion");
  const mutation = mutationId(context, operation);
  const results = await context.db.batch([
    casDossier(context.db, context.dossier, context.expectedRevision, mutation),
    context.db.prepare(`INSERT INTO dossier_deletion_requests
        (id, dossier_id, requested_by_account_id)
      SELECT ?, id, ? FROM dossiers WHERE id = ? AND last_mutation_id = ?`
    ).bind(id, context.principal.id, context.dossier.id, mutation),
  ]);
  await assertCas(context.db, context.dossier.id, context.expectedRevision, results[0]);
  if (!Number(results[1]?.meta.changes ?? 0)) {
    throw new DossierError("CONFLICT", "The deletion request could not be created.", 409);
  }
  await auditSuccess(context, operation, "deletion_request", id, { identity_verification_required: true });
  return {
    deletionRequest: {
      id,
      dossierId: context.dossier.id,
      status: "requested",
      revision: 1,
      identityVerificationRequired: true,
    },
    dossierRevision: context.expectedRevision + 1,
  };
}

type GrantScope = { resourceKind: string; resourceId: string; action: string };
const UPLOAD_SESSION_HOURS = 2;
const EXPORT_RETENTION_HOURS = 24;
const GRANT_MAXIMUM_DAYS = 90;
const GRANT_ACTIONS = new Set(["read", "comment", "request_info", "draft_review"]);
const GRANT_RESOURCES = new Set(["dossier", "document", "observation", "proceeding", "draft"]);

function grantScopes(value: unknown): GrantScope[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > 50) {
    throw new DossierError("BAD_REQUEST", "scopes must be a bounded non-empty list.");
  }
  const parsed = value.map((item) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) throw new DossierError("BAD_REQUEST", "A grant scope is invalid.");
    const record = item as Record<string, unknown>;
    const resourceKind = requireString(record, "resourceKind", 80);
    const resourceId = record.resourceId === "*" ? "*" : requireId(record.resourceId, "resourceId");
    const action = requireString(record, "action", 80);
    if (!GRANT_RESOURCES.has(resourceKind) || !GRANT_ACTIONS.has(action)) {
      throw new DossierError("BAD_REQUEST", "The requested grant scope is not allowed.");
    }
    return { resourceKind, resourceId, action };
  });
  const keys = parsed.map((scope) => `${scope.resourceKind}:${scope.resourceId}:${scope.action}`);
  if (new Set(keys).size !== keys.length) throw new DossierError("BAD_REQUEST", "Grant scopes cannot contain duplicates.");
  return parsed;
}

async function createGrant(context: CommandContext) {
  const operation = "grant.created";
  const granteeKind = requireString(context.body, "granteeKind", 20);
  if (!new Set(["account", "staff", "organization"]).has(granteeKind)) {
    throw new DossierError("BAD_REQUEST", "granteeKind is invalid.");
  }
  const granteeEmailRaw = optionalString(context.body, "granteeEmail", 254);
  const granteeEmail = granteeEmailRaw?.trim().toLowerCase() ?? null;
  if (granteeEmail && (granteeKind !== "account" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(granteeEmail))) {
    throw new DossierError("BAD_REQUEST", "granteeEmail is invalid.");
  }
  const suppliedGranteeId = optionalId(context.body.granteeId, "granteeId") ?? null;
  if (Boolean(granteeEmail) === Boolean(suppliedGranteeId)) {
    throw new DossierError("BAD_REQUEST", "Provide exactly one grant recipient identifier.");
  }
  const purposeKey = safeKey(requireString(context.body, "purposeKey", 120), "purposeKey");
  const requestedValidUntil = isoDate(context.body.validUntil, "validUntil");
  if (!requestedValidUntil
    || Date.parse(requestedValidUntil) <= Date.now()
    || Date.parse(requestedValidUntil) > Date.now() + GRANT_MAXIMUM_DAYS * 24 * 60 * 60 * 1000) {
    throw new DossierError("BAD_REQUEST", "validUntil must be within the next 90 days.");
  }
  // Every authority guard compares `valid_until` against `CURRENT_TIMESTAMP`,
  // so the client instant is normalized into the database format. See `./clock`.
  const validUntil = toSqlTimestamp(requestedValidUntil);
  const scopes = grantScopes(context.body.scopes);
  const granteeExists = granteeKind === "account"
    ? granteeEmail
      ? await context.db.prepare("SELECT id FROM accounts WHERE lower(email) = ?")
        .bind(granteeEmail).first<{ id: string }>()
      : await context.db.prepare("SELECT id FROM accounts WHERE id = ?")
        .bind(suppliedGranteeId).first<{ id: string }>()
    : granteeKind === "staff"
      ? await context.db.prepare("SELECT id FROM staff_identities WHERE id = ? AND status = 'active'")
        .bind(suppliedGranteeId).first<{ id: string }>()
      : await context.db.prepare(`SELECT id FROM dossier_professional_organizations
          WHERE id = ? AND status = 'verified'`)
        .bind(suppliedGranteeId).first<{ id: string }>();
  if (!granteeExists) {
    throw new DossierError("BAD_REQUEST", "The verified grant recipient was not found.");
  }
  const granteeId = granteeExists.id;
  const id = opaqueId("grant");
  const mutation = mutationId(context, operation);
  const statements: D1PreparedStatement[] = [
    casDossier(context.db, context.dossier, context.expectedRevision, mutation),
    context.db.prepare(`INSERT INTO dossier_grants
        (id, dossier_id, grantee_kind, grantee_id, purpose_key, status,
         granted_by_account_id, valid_until)
      SELECT ?, id, ?, ?, ?, 'active', ?, ? FROM dossiers
      WHERE id = ? AND last_mutation_id = ?`
    ).bind(
      id, granteeKind, granteeId, purposeKey, context.principal.id,
      validUntil, context.dossier.id, mutation,
    ),
  ];
  for (const scope of scopes) {
    statements.push(context.db.prepare(`INSERT INTO dossier_grant_scopes
        (grant_id, resource_kind, resource_id, action)
      SELECT ?, ?, ?, ? FROM dossiers WHERE id = ? AND last_mutation_id = ?`
    ).bind(
      id, scope.resourceKind, scope.resourceId, scope.action,
      context.dossier.id, mutation,
    ));
  }
  const results = await context.db.batch(statements);
  await assertCas(context.db, context.dossier.id, context.expectedRevision, results[0]);
  await auditSuccess(context, operation, "grant", id, {
    grantee_kind: granteeKind,
    scope_count: scopes.length,
    purpose_key: purposeKey,
  });
  return {
    grant: {
      id, granteeKind, granteeId, purposeKey, status: "active", revision: 1,
      validFrom: toSqlTimestamp(Date.now()), validUntil, scopes,
    },
    dossierRevision: context.expectedRevision + 1,
  };
}

async function revokeGrant(context: CommandContext, grantId: string) {
  const operation = "grant.revoked";
  const grant = await context.db.prepare(`SELECT id, revision FROM dossier_grants
    WHERE id = ? AND dossier_id = ? AND granted_by_account_id = ? AND status = 'active'`
  ).bind(grantId, context.dossier.id, context.principal.id).first<{ id: string; revision: number }>();
  if (!grant) throw new DossierError("NOT_FOUND", "The active grant was not found.", 404);
  const mutation = mutationId(context, operation);
  const results = await context.db.batch([
    casDossier(context.db, context.dossier, context.expectedRevision, mutation),
    context.db.prepare(`UPDATE dossier_grants SET status = 'revoked', revision = revision + 1,
        revoked_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND dossier_id = ? AND revision = ?
        AND EXISTS (SELECT 1 FROM dossiers WHERE id = ? AND last_mutation_id = ?)`
    ).bind(grantId, context.dossier.id, grant.revision, context.dossier.id, mutation),
  ]);
  await assertCas(context.db, context.dossier.id, context.expectedRevision, results[0]);
  if (!Number(results[1]?.meta.changes ?? 0)) throw new DossierError("CONFLICT", "The grant changed concurrently.", 409);
  await auditSuccess(context, operation, "grant", grantId);
  return {
    grant: { id: grantId, status: "revoked", revision: grant.revision + 1 },
    dossierRevision: context.expectedRevision + 1,
  };
}

async function markNotificationRead(context: CommandContext, notificationId: string) {
  const operation = "notification.read";
  const notification = await context.db.prepare(`SELECT id, read_at FROM dossier_notifications
    WHERE id = ? AND dossier_id = ? AND recipient_kind = 'account' AND recipient_id = ?`
  ).bind(notificationId, context.dossier.id, context.principal.id).first<{ id: string; read_at: string | null }>();
  if (!notification) throw new DossierError("NOT_FOUND", "The notification was not found.", 404);
  const mutation = mutationId(context, operation);
  const results = await context.db.batch([
    casDossier(context.db, context.dossier, context.expectedRevision, mutation),
    context.db.prepare(`UPDATE dossier_notifications SET read_at = COALESCE(read_at, CURRENT_TIMESTAMP)
      WHERE id = ? AND dossier_id = ? AND recipient_id = ?
        AND EXISTS (SELECT 1 FROM dossiers WHERE id = ? AND last_mutation_id = ?)`
    ).bind(notificationId, context.dossier.id, context.principal.id, context.dossier.id, mutation),
  ]);
  await assertCas(context.db, context.dossier.id, context.expectedRevision, results[0]);
  await auditSuccess(context, operation, "notification", notificationId);
  return {
    notification: { id: notificationId, readAt: notification.read_at ?? new Date().toISOString() },
    dossierRevision: context.expectedRevision + 1,
  };
}

async function updatePreferences(context: CommandContext) {
  const operation = "preferences.updated";
  const languageTag = requireString(context.body, "languageTag", 35);
  const secondaryRaw = context.body.secondaryLanguageTag;
  const secondaryLanguageTag = secondaryRaw === null || secondaryRaw === undefined || secondaryRaw === ""
    ? null
    : String(secondaryRaw);
  const translationMode = requireString(context.body, "translationMode", 30);
  const languagePattern = /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/;
  if (!languagePattern.test(languageTag) || (secondaryLanguageTag && !languagePattern.test(secondaryLanguageTag))) {
    throw new DossierError("BAD_REQUEST", "A language tag is invalid.");
  }
  if (!new Set(["original", "side_by_side", "translated"]).has(translationMode)) {
    throw new DossierError("BAD_REQUEST", "translationMode is invalid.");
  }
  const mutation = mutationId(context, operation);
  const results = await context.db.batch([
    casDossier(context.db, context.dossier, context.expectedRevision, mutation),
    context.db.prepare(`INSERT INTO dossier_account_preferences
        (account_id, language_tag, secondary_language_tag, translation_mode)
      SELECT ?, ?, ?, ? FROM dossiers WHERE id = ? AND last_mutation_id = ?
      ON CONFLICT(account_id) DO UPDATE SET
        language_tag = excluded.language_tag,
        secondary_language_tag = excluded.secondary_language_tag,
        translation_mode = excluded.translation_mode,
        revision = dossier_account_preferences.revision + 1,
        updated_at = CURRENT_TIMESTAMP`
    ).bind(
      context.principal.id, languageTag, secondaryLanguageTag, translationMode,
      context.dossier.id, mutation,
    ),
  ]);
  await assertCas(context.db, context.dossier.id, context.expectedRevision, results[0]);
  const row = await context.db.prepare(`SELECT language_tag, secondary_language_tag,
      translation_mode, revision, updated_at FROM dossier_account_preferences WHERE account_id = ?`
  ).bind(context.principal.id).first<{
    language_tag: string; secondary_language_tag: string | null;
    translation_mode: string; revision: number; updated_at: string;
  }>();
  if (!row) throw new DossierError("STORAGE_UNAVAILABLE", "Preferences were not persisted.", 503);
  await auditSuccess(context, operation, "account_preferences", context.principal.id, {
    language_configured: true,
    secondary_configured: Boolean(row.secondary_language_tag),
    translation_mode: row.translation_mode,
  });
  return {
    preferences: {
      languageTag: row.language_tag,
      secondaryLanguageTag: row.secondary_language_tag,
      translationMode: row.translation_mode,
      revision: row.revision,
      updatedAt: row.updated_at,
    },
    dossierRevision: context.expectedRevision + 1,
  };
}

async function execute(context: CommandContext): Promise<{
  status: number;
  data: Record<string, unknown> & { dossierRevision: number };
}> {
  assertDossierMutable(context.dossier);
  const [resource, resourceId] = context.path;
  const action = typeof context.body.action === "string" ? context.body.action : "";
  if (context.path.length === 1 && resource === "upload-sessions" && action === "create") {
    return { status: 201, data: await createUploadSession(context) };
  }
  if (context.path.length === 2 && resource === "upload-sessions" && resourceId && action === "complete") {
    return { status: 200, data: await completeUploadSession(context, resourceId) };
  }
  if (context.path.length === 1 && resource === "pages" && action === "transform") {
    return { status: 202, data: await requestPageTransform(context) };
  }
  if (context.path.length === 1 && resource === "documents" && action === "create") {
    return { status: 201, data: await createDocument(context) };
  }
  if (context.path.length === 2 && resource === "assembly-suggestions"
    && resourceId && action === "accept") {
    return { status: 201, data: await acceptDocumentAssembly(context, resourceId) };
  }
  if (context.path.length === 2 && resource === "documents" && resourceId && action === "confirm") {
    return { status: 200, data: await confirmDocument(context, resourceId) };
  }
  if (context.path.length === 1 && resource === "observations" && action === "create") {
    return { status: 201, data: await createObservation(context) };
  }
  if (context.path.length === 2 && resource === "observations" && resourceId && (action === "confirm" || action === "reject")) {
    return { status: 200, data: await setObservationStatus(context, resourceId) };
  }
  if (context.path.length === 1 && resource === "proceedings" && action === "create") {
    return { status: 201, data: await createProceeding(context) };
  }
  if (context.path.length === 1 && resource === "deadlines" && action === "create-candidate") {
    return { status: 201, data: await createDeadlineCandidate(context) };
  }
  if (context.path.length === 1 && resource === "tasks" && action === "create") {
    return { status: 201, data: await createTask(context) };
  }
  if (context.path.length === 2 && resource === "tasks" && resourceId && action === "complete") {
    return { status: 200, data: await completeTask(context, resourceId) };
  }
  if (context.path.length === 1 && resource === "drafts" && action === "create-version") {
    return { status: 201, data: await createDraftVersion(context) };
  }
  if (context.path.length === 1 && resource === "drafts" && action === "generate") {
    return { status: 202, data: await generateGroundedDraft(context) };
  }
  if (context.path.length === 2 && resource === "drafts" && resourceId
    && action === "request-review") {
    return { status: 202, data: await requestDraftReview(context, resourceId) };
  }
  if (context.path.length === 1 && resource === "exports" && action === "create") {
    return { status: 202, data: await createExport(context) };
  }
  if (context.path.length === 2 && resource === "privacy"
    && resourceId === "deletions" && action === "request") {
    return { status: 201, data: await requestDossierDeletion(context) };
  }
  if (context.path.length === 1 && resource === "grants" && action === "create") {
    return { status: 201, data: await createGrant(context) };
  }
  if (context.path.length === 2 && resource === "grants" && resourceId && action === "revoke") {
    return { status: 200, data: await revokeGrant(context, resourceId) };
  }
  if (context.path.length === 2 && resource === "notifications" && resourceId && action === "read") {
    return { status: 200, data: await markNotificationRead(context, resourceId) };
  }
  if (context.path.length === 1 && resource === "preferences" && action === "update") {
    return { status: 200, data: await updatePreferences(context) };
  }
  throw new DossierError("UNSUPPORTED_OPERATION", "The dossier command is not supported.", 404);
}

export async function executeApplicantCommand(context: CommandContext): Promise<ApplicantCommandResult> {
  const operation = `applicant:${context.path.join(":")}:${String(context.body.action ?? "")}`;
  const result = await runIdempotent({
    db: context.db,
    principal: context.principal,
    operation,
    key: context.idempotencyKey,
    request: {
      path: context.path,
      expectedRevision: context.expectedRevision,
      body: context.body,
    },
    execute: () => execute(context),
  });
  return { status: result.status, data: result.data };
}
