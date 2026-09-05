import {
  inspectIntakeProcessingImport,
  readIntakeProcessingImportPages,
  type IntakeProcessingImportMetadata,
  type IntakeProcessingImportPage,
} from "../intake-processing";
import {
  INTAKE_PROCESSING_LOW_CONFIDENCE_BPS,
  INTAKE_PROCESSING_MAX_IMAGE_PIXELS,
  intakeProcessingRenderStorageKey,
} from "../../lib/intake-processing";
import {
  canonicalJson,
  dossierKeyring,
  encryptDossierJson,
  encryptDossierText,
  sha256Hex,
} from "../../lib/server/crypto/dossier-envelope";
import {
  renewDossierProcessingLease,
  type DossierProcessingJob,
} from "./processing-jobs";
import { planDocumentAssemblyPage } from "./document-assembly";
import { ensureDocumentPackageJob } from "./document-package";

const IMPORT_PAGE_WINDOW = 10;
const MAX_RENDER_BYTES = 20_000_000;
const SHA256_HEX = /^[a-f0-9]{64}$/;

const LANGUAGE_TAGS: Readonly<Record<string, string>> = {
  pol: "pl",
  eng: "en",
  ukr: "uk",
  rus: "ru",
  bel: "be",
  fra: "fr",
  ara: "ar",
  fas: "fa",
  pus: "ps",
  urd: "ur",
  som: "so",
  amh: "am",
};

type IsolationSource = {
  sourceRefId: string;
  accountId: string;
  assetStatus: string;
  uploadSessionId: string | null;
};

export type DossierIsolationPreflight =
  | { state: "ready"; source: IsolationSource; metadata: IntakeProcessingImportMetadata }
  | { state: "pending" }
  | { state: "manual_required"; failureCode: string };

export class DossierIsolationStageError extends Error {
  constructor(readonly code: string, readonly retryable: boolean) {
    super(code);
    this.name = "DossierIsolationStageError";
  }
}

function safeFailureCode(value: string) {
  const normalized = value.toUpperCase().replace(/[^A-Z0-9_]/g, "_").slice(0, 55);
  return `INTAKE_${normalized || "PROCESSING_REJECTED"}`;
}

async function isolationSource(db: D1Database, jobId: string): Promise<IsolationSource | null> {
  return db.prepare(`SELECT link.source_id, asset.uploaded_by_account_id, asset.status,
      asset.upload_session_id
    FROM dossier_processing_jobs job
    JOIN source_assets asset ON asset.id = job.source_asset_id
      AND asset.dossier_id = job.dossier_id
    JOIN legacy_entity_links link ON link.dossier_id = job.dossier_id
      AND link.source_system = 'intake_documents'
      AND link.source_kind = 'file'
      AND link.target_kind = 'source_asset'
      AND link.target_id = asset.id
    WHERE job.id = ? AND job.stage = 'isolation'`
  ).bind(jobId).first<{
    source_id: string;
    uploaded_by_account_id: string;
    status: string;
    upload_session_id: string | null;
  }>().then((row) => row ? {
    sourceRefId: row.source_id,
    accountId: row.uploaded_by_account_id,
    assetStatus: row.status,
    uploadSessionId: row.upload_session_id,
  } : null);
}

export async function inspectDossierIsolationStage(input: {
  db: D1Database;
  jobId: string;
}): Promise<DossierIsolationPreflight> {
  const source = await isolationSource(input.db, input.jobId);
  if (!source || !["stored", "verified"].includes(source.assetStatus)) {
    return { state: "manual_required", failureCode: "ISOLATION_SOURCE_LINK_INVALID" };
  }
  const inspected = await inspectIntakeProcessingImport({
    db: input.db,
    sourceRefId: source.sourceRefId,
    accountId: source.accountId,
  });
  if (inspected.state === "missing" || inspected.state === "pending") {
    return { state: "pending" };
  }
  if (inspected.state === "rejected" || inspected.state === "invalid") {
    return { state: "manual_required", failureCode: safeFailureCode(inspected.failureCode) };
  }
  return { state: "ready", source, metadata: inspected };
}

async function stableId(prefix: string, material: string) {
  return `${prefix}_${(await sha256Hex(material)).slice(0, 40)}`;
}

function positiveMetadata(value: string | undefined, maximum: number) {
  if (!value || !/^\d+$/.test(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 && parsed <= maximum ? parsed : null;
}

async function verifiedRender(
  derivatives: R2Bucket,
  metadata: IntakeProcessingImportMetadata,
  page: IntakeProcessingImportPage,
) {
  const storageKey = intakeProcessingRenderStorageKey(
    metadata.jobId,
    metadata.runId,
    page.pageNumber,
  );
  const object = await derivatives.head(storageKey);
  const contentType = object?.httpMetadata?.contentType?.split(";", 1)[0].trim().toLowerCase();
  const sha256 = object?.customMetadata?.sha256 ?? "";
  const sizeBytes = positiveMetadata(object?.customMetadata?.sizeBytes, MAX_RENDER_BYTES);
  const widthPx = positiveMetadata(object?.customMetadata?.widthPx, 100_000);
  const heightPx = positiveMetadata(object?.customMetadata?.heightPx, 100_000);
  if (!object
    || (contentType !== "image/png" && contentType !== "image/jpeg")
    || object.customMetadata?.schemaVersion !== "intake-page-render-v1"
    || !SHA256_HEX.test(sha256)
    || sha256 !== page.checksumSha256
    || sizeBytes === null
    || object.size !== sizeBytes
    || widthPx === null
    || heightPx === null
    || widthPx * heightPx > INTAKE_PROCESSING_MAX_IMAGE_PIXELS) {
    throw new DossierIsolationStageError("INTAKE_RENDER_INVALID", false);
  }
  return { storageKey, contentType, sha256, sizeBytes, widthPx, heightPx };
}

function guardSql() {
  return `EXISTS (SELECT 1 FROM dossier_processing_jobs active_job
    JOIN dossier_processing_runs active_run ON active_run.job_id = active_job.id
    WHERE active_job.id = ? AND active_job.status = 'processing'
      AND active_job.lease_owner = ? AND active_run.id = ? AND active_run.status = 'started')`;
}

async function importPageWindow(input: {
  db: D1Database;
  derivatives: R2Bucket;
  job: DossierProcessingJob;
  runId: string;
  workerId: string;
  accountId: string;
  uploadSessionId: string | null;
  metadata: IntakeProcessingImportMetadata;
  pages: IntakeProcessingImportPage[];
}) {
  const keyring = await dossierKeyring();
  const statements: D1PreparedStatement[] = [];
  const imported: Array<{ pageNumber: number; renderSha256: string; ocrSha256: string }> = [];
  const assemblyJobIds: string[] = [];
  for (const page of input.pages) {
    const render = await verifiedRender(input.derivatives, input.metadata, page);
    const identity = `${input.metadata.jobId}:${input.metadata.runId}:${page.pageNumber}`;
    const pageId = await stableId("page", identity);
    const pageVersionId = await stableId("pagev", identity);
    const renderArtifactId = await stableId("artifact", `${identity}:render`);
    const ocrArtifactId = await stableId("artifact", `${identity}:ocr`);
    const ocrId = await stableId("ocr", identity);
    const assembly = input.uploadSessionId
      ? await planDocumentAssemblyPage({
          dossierId: input.job.dossier_id,
          uploadSessionId: input.uploadSessionId,
          pageId,
          pageVersionId,
        })
      : null;
    const ocrCanonical = canonicalJson({
      text: page.text,
      boxes: page.boxes,
      language: page.language,
      confidenceBps: page.confidenceBps,
      engine: page.engine,
      renderSha256: render.sha256,
    });
    const ocrSha256 = await sha256Hex(ocrCanonical);
    const textEncrypted = await encryptDossierText(page.text, {
      dossierId: input.job.dossier_id,
      kind: "ocr-text",
      id: ocrId,
      version: 1,
    }, keyring);
    const boxesEncrypted = await encryptDossierJson(page.boxes, {
      dossierId: input.job.dossier_id,
      kind: "ocr-boxes",
      id: ocrId,
      version: 1,
    }, keyring);
    const manifestJson = canonicalJson({
      schemaVersion: "intake-page-import-v1",
      intakeProcessingJobId: input.metadata.jobId,
      intakeProcessingRunId: input.metadata.runId,
      intakeProcessorVersion: input.metadata.processorVersion,
      pageNumber: page.pageNumber,
      sourcePageStatus: page.status,
      render: {
        storageKey: render.storageKey,
        sha256: render.sha256,
        contentType: render.contentType,
        sizeBytes: render.sizeBytes,
        widthPx: render.widthPx,
        heightPx: render.heightPx,
      },
      ocr: {
        sha256: ocrSha256,
        languageTag: page.language ? (LANGUAGE_TAGS[page.language] ?? page.language) : null,
        confidenceBps: page.confidenceBps,
        engineRelease: page.engine,
      },
    });
    const guard = [input.job.id, input.workerId, input.runId] as const;
    statements.push(
      input.db.prepare(`INSERT OR IGNORE INTO dossier_pages
          (id, dossier_id, source_asset_id, source_page_number, status)
        SELECT ?, ?, ?, ?, 'active' WHERE ${guardSql()}`
      ).bind(pageId, input.job.dossier_id, input.job.source_asset_id, page.pageNumber, ...guard),
      input.db.prepare(`INSERT OR IGNORE INTO dossier_page_versions
          (id, page_id, version, render_storage_key, render_sha256, width_px, height_px,
           transform_manifest_json, quality_status, created_by_account_id)
        SELECT ?, ?, 1, ?, ?, ?, ?, ?, ?, ? WHERE ${guardSql()}`
      ).bind(
        pageVersionId,
        pageId,
        render.storageKey,
        render.sha256,
        render.widthPx,
        render.heightPx,
        manifestJson,
        page.confidenceBps !== null && page.confidenceBps < INTAKE_PROCESSING_LOW_CONFIDENCE_BPS
          ? "warning"
          : "good",
        input.accountId,
        ...guard,
      ),
      input.db.prepare(`INSERT OR IGNORE INTO dossier_processing_artifacts
          (id, dossier_id, run_id, page_version_id, artifact_kind, storage_key,
           sha256, schema_version, manifest_json)
        SELECT ?, ?, ?, ?, 'page_render', ?, ?, 'intake-page-render-v1', ?
        WHERE ${guardSql()}`
      ).bind(
        renderArtifactId,
        input.job.dossier_id,
        input.runId,
        pageVersionId,
        render.storageKey,
        render.sha256,
        manifestJson,
        ...guard,
      ),
      input.db.prepare(`INSERT OR IGNORE INTO dossier_processing_artifacts
          (id, dossier_id, run_id, page_version_id, artifact_kind,
           sha256, schema_version, manifest_json)
        SELECT ?, ?, ?, ?, 'ocr', ?, 'intake-ocr-import-v1', ?
        WHERE ${guardSql()}`
      ).bind(
        ocrArtifactId,
        input.job.dossier_id,
        input.runId,
        pageVersionId,
        ocrSha256,
        manifestJson,
        ...guard,
      ),
      input.db.prepare(`INSERT OR IGNORE INTO dossier_ocr_artifacts
          (id, processing_artifact_id, page_version_id, language_tag,
           confidence_bps, text_encrypted, boxes_encrypted, engine_release)
        SELECT ?, ?, ?, ?, ?, ?, ?, ? WHERE ${guardSql()}`
      ).bind(
        ocrId,
        ocrArtifactId,
        pageVersionId,
        page.language ? (LANGUAGE_TAGS[page.language] ?? page.language) : null,
        page.confidenceBps,
        textEncrypted,
        boxesEncrypted,
        `${input.metadata.processorVersion}:${page.engine}`.slice(0, 160),
        ...guard,
      ),
    );
    if (assembly && input.uploadSessionId) {
      statements.push(
        input.db.prepare(`INSERT OR IGNORE INTO dossier_document_assembly_batches
            (id, dossier_id, upload_session_id)
          SELECT ?, session.dossier_id, session.id
          FROM dossier_upload_sessions session
          WHERE session.id = ? AND session.dossier_id = ? AND session.status = 'completed'
            AND ${guardSql()}`
        ).bind(
          assembly.batchId,
          input.uploadSessionId,
          input.job.dossier_id,
          ...guard,
        ),
        input.db.prepare(`INSERT OR IGNORE INTO dossier_processing_jobs
            (id, dossier_id, source_asset_id, stage, priority, input_version)
          SELECT ?, ?, ?, 'classification', 65, ?
          WHERE EXISTS (SELECT 1 FROM dossier_document_assembly_batches batch
              WHERE batch.id = ? AND batch.dossier_id = ? AND batch.status = 'open')
            AND EXISTS (SELECT 1 FROM dossier_page_versions version
              JOIN dossier_pages page ON page.id = version.page_id
              WHERE version.id = ? AND page.id = ? AND page.status = 'active')
            AND ${guardSql()}`
        ).bind(
          assembly.processingJobId,
          input.job.dossier_id,
          input.job.source_asset_id,
          assembly.inputVersion,
          assembly.batchId,
          input.job.dossier_id,
          pageVersionId,
          pageId,
          ...guard,
        ),
        input.db.prepare(`INSERT OR IGNORE INTO dossier_document_assembly_pages
            (id, batch_id, dossier_id, page_id, source_page_version_id, processing_job_id)
          SELECT ?, ?, ?, ?, ?, ?
          WHERE EXISTS (SELECT 1 FROM dossier_document_assembly_batches batch
              WHERE batch.id = ? AND batch.dossier_id = ? AND batch.status = 'open')
            AND EXISTS (SELECT 1 FROM dossier_processing_jobs job
              WHERE job.id = ? AND job.stage = 'classification')
            AND ${guardSql()}`
        ).bind(
          assembly.assemblyPageId,
          assembly.batchId,
          input.job.dossier_id,
          pageId,
          pageVersionId,
          assembly.processingJobId,
          assembly.batchId,
          input.job.dossier_id,
          assembly.processingJobId,
          ...guard,
        ),
      );
      assemblyJobIds.push(assembly.processingJobId);
    }
    imported.push({ pageNumber: page.pageNumber, renderSha256: render.sha256, ocrSha256 });
  }
  await input.db.batch(statements);
  for (const page of input.pages) {
    const identity = `${input.metadata.jobId}:${input.metadata.runId}:${page.pageNumber}`;
    const pageId = await stableId("page", identity);
    const pageVersionId = await stableId("pagev", identity);
    const ocrId = await stableId("ocr", identity);
    const persisted = await input.db.prepare(`SELECT page.id, version.id AS version_id,
        version.render_sha256, ocr.id AS ocr_id
      FROM dossier_pages page
      JOIN dossier_page_versions version ON version.page_id = page.id AND version.version = 1
      JOIN dossier_ocr_artifacts ocr ON ocr.page_version_id = version.id
      WHERE page.id = ? AND page.dossier_id = ? AND page.source_asset_id = ?
        AND page.source_page_number = ? AND version.id = ? AND ocr.id = ?`
    ).bind(
      pageId,
      input.job.dossier_id,
      input.job.source_asset_id,
      page.pageNumber,
      pageVersionId,
      ocrId,
    ).first<{ id: string; version_id: string; render_sha256: string; ocr_id: string }>();
    if (!persisted || persisted.render_sha256 !== page.checksumSha256) {
      throw new DossierIsolationStageError("ISOLATION_PERSISTENCE_FAILED", true);
    }
  }
  return { imported, assemblyJobIds };
}

export async function processDossierIsolationStage(input: {
  db: D1Database;
  derivatives: R2Bucket;
  job: DossierProcessingJob;
  runId: string;
  workerId: string;
}) {
  const preflight = await inspectDossierIsolationStage({ db: input.db, jobId: input.job.id });
  if (preflight.state === "pending") {
    throw new DossierIsolationStageError("INTAKE_PROCESSING_PENDING", true);
  }
  if (preflight.state === "manual_required") {
    throw new DossierIsolationStageError(preflight.failureCode, false);
  }
  const imported: Array<{ pageNumber: number; renderSha256: string; ocrSha256: string }> = [];
  const assemblyJobIds: string[] = [];
  let afterPageNumber = 0;
  while (imported.length < preflight.metadata.pageCount) {
    if (!await renewDossierProcessingLease({
      db: input.db,
      jobId: input.job.id,
      workerId: input.workerId,
    })) {
      throw new DossierIsolationStageError("ISOLATION_LEASE_LOST", true);
    }
    const pages = await readIntakeProcessingImportPages({
      db: input.db,
      metadata: preflight.metadata,
      afterPageNumber,
      limit: IMPORT_PAGE_WINDOW,
    });
    if (!pages.length || pages[0]!.pageNumber !== afterPageNumber + 1) {
      throw new DossierIsolationStageError("INTAKE_PROCESSING_RESULT_INCOMPLETE", false);
    }
    const window = await importPageWindow({
      ...input,
      accountId: preflight.source.accountId,
      uploadSessionId: preflight.source.uploadSessionId,
      metadata: preflight.metadata,
      pages,
    });
    imported.push(...window.imported);
    assemblyJobIds.push(...window.assemblyJobIds);
    afterPageNumber = pages.at(-1)!.pageNumber;
  }
  if (imported.length !== preflight.metadata.pageCount
    || afterPageNumber !== preflight.metadata.pageCount) {
    throw new DossierIsolationStageError("INTAKE_PROCESSING_RESULT_INCOMPLETE", false);
  }
  const importManifest = canonicalJson({
    schemaVersion: "dossier-isolation-import-v1",
    intakeProcessingJobId: preflight.metadata.jobId,
    intakeProcessingRunId: preflight.metadata.runId,
    pageCount: preflight.metadata.pageCount,
    pages: imported,
  });
  const importManifestSha256 = await sha256Hex(importManifest);
  const mutation = `isolation:${input.job.id}:${preflight.metadata.runId}`;
  const results = await input.db.batch([
    input.db.prepare(`UPDATE dossiers SET revision = revision + 1,
        last_mutation_id = ?, updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND revision = ? AND status = 'active'
        AND (SELECT COUNT(*) FROM dossier_pages page
          JOIN dossier_page_versions version ON version.page_id = page.id
          JOIN dossier_ocr_artifacts ocr ON ocr.page_version_id = version.id
          WHERE page.source_asset_id = ? AND page.status = 'active') = ?
        AND ${guardSql()}`
    ).bind(
      mutation,
      input.job.dossier_id,
      input.job.dossier_revision,
      input.job.source_asset_id,
      preflight.metadata.pageCount,
      input.job.id,
      input.workerId,
      input.runId,
    ),
    input.db.prepare(`UPDATE source_assets SET status = 'verified', revision = revision + 1,
        last_mutation_id = ?, verified_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND dossier_id = ?
        AND EXISTS (SELECT 1 FROM dossiers WHERE id = ? AND last_mutation_id = ?)`
    ).bind(mutation, input.job.source_asset_id, input.job.dossier_id, input.job.dossier_id, mutation),
    input.db.prepare(`UPDATE legacy_entity_links SET import_state = 'verified',
        source_checksum = ?, updated_at = CURRENT_TIMESTAMP
      WHERE dossier_id = ? AND source_system = 'intake_documents'
        AND source_kind = 'file' AND target_kind = 'source_asset' AND target_id = ?
        AND EXISTS (SELECT 1 FROM dossiers WHERE id = ? AND last_mutation_id = ?)`
    ).bind(
      importManifestSha256,
      input.job.dossier_id,
      input.job.source_asset_id,
      input.job.dossier_id,
      mutation,
    ),
    input.db.prepare(`UPDATE dossier_processing_jobs SET status = 'completed',
        failure_code = '', lease_owner = NULL, lease_expires_at = NULL,
        revision = revision + 1, completed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND status = 'processing' AND lease_owner = ?
        AND EXISTS (SELECT 1 FROM dossiers WHERE id = ? AND last_mutation_id = ?)`
    ).bind(input.job.id, input.workerId, input.job.dossier_id, mutation),
    input.db.prepare(`UPDATE dossier_processing_runs SET status = 'completed',
        failure_code = '', finished_at = CURRENT_TIMESTAMP
      WHERE id = ? AND job_id = ? AND status = 'started'
        AND EXISTS (SELECT 1 FROM dossiers WHERE id = ? AND last_mutation_id = ?)`
    ).bind(input.runId, input.job.id, input.job.dossier_id, mutation),
  ]);
  if (Number(results[0]?.meta.changes ?? 0) !== 1
    || Number(results[1]?.meta.changes ?? 0) !== 1
    || Number(results[2]?.meta.changes ?? 0) !== 1
    || Number(results[3]?.meta.changes ?? 0) !== 1
    || Number(results[4]?.meta.changes ?? 0) !== 1) {
    throw new DossierIsolationStageError("ISOLATION_COMMIT_CONFLICT", true);
  }
  // The package-level pass starts only after every file of this upload session
  // has been isolated, so that the manifest can account for all source pages.
  const packageJobIds = preflight.source.uploadSessionId
    ? await ensureDocumentPackageJob({
        db: input.db,
        dossierId: input.job.dossier_id,
        uploadSessionId: preflight.source.uploadSessionId,
      })
    : [];
  return {
    pageCount: preflight.metadata.pageCount,
    importManifestSha256,
    dossierRevision: input.job.dossier_revision + 1,
    processingJobs: [...assemblyJobIds, ...packageJobIds],
  };
}
