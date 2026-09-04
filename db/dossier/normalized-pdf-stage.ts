import { sha256 } from "@noble/hashes/sha2.js";
import { canonicalJson } from "../../lib/server/crypto/canonical";
import {
  createDeterministicNormalizedPdf,
  NormalizedPdfImageError,
  type NormalizedPdfSourcePage,
} from "../../lib/infra/normalized-pdf";
import type { DossierProcessingJob } from "./processing-jobs";

const MAX_PAGE_BYTES = 32_000_000;
const MAX_TOTAL_PAGE_BYTES = 72_000_000;
const MAX_WORKER_PAGE_PIXELS = 20_000_000;
const MAX_CONTAINER_PAGE_PIXELS = 200_000_000;
export const NORMALIZED_PDF_MAX_OUTPUT_BYTES = 512_000_000;
const INPUT_ID = /^[A-Za-z0-9:_-]{8,180}$/;
const SHA256_HEX = /^[0-9a-f]{64}$/;
const OUTPUT_SCHEMA_VERSION = "normalized-pdf-v1";

type InputVersion = {
  documentVersionId: string;
  pageVersionIds: string[];
};

type DocumentVersionRow = {
  id: string;
  document_id: string;
  manifest_json: string;
  manifest_sha256: string;
  normalized_pdf_key: string | null;
  normalized_pdf_sha256: string | null;
  confirmation_status: string;
  document_status: string;
};

type PageRow = {
  page_version_id: string;
  position: number;
  render_storage_key: string;
  render_sha256: string;
  width_px: number;
  height_px: number;
  quality_status: string;
  source_asset_id: string;
};

export type NormalizedPdfStoredOutput = {
  key: string;
  sha256: string;
  sizeBytes: number;
};

export type NormalizedPdfValidatedPage = {
  pageVersionId: string;
  position: number;
  storageKey: string;
  sha256: string;
  sizeBytes: number;
  contentType: "image/jpeg" | "image/png";
  widthPx: number;
  heightPx: number;
};

export type LargeNormalizedPdfAssembler = (input: {
  db: D1Database;
  derivatives: R2Bucket;
  job: DossierProcessingJob;
  runId: string;
  workerId: string;
  documentVersionId: string;
  manifestSha256: string;
  pages: readonly NormalizedPdfValidatedPage[];
  now?: Date;
}) => Promise<NormalizedPdfStoredOutput>;

export class NormalizedPdfStageError extends Error {
  constructor(
    readonly code: string,
    readonly retryable: boolean,
    readonly delaySeconds = retryable ? 60 : 0,
  ) {
    super(code);
    this.name = "NormalizedPdfStageError";
  }
}

function fail(code: string, retryable: boolean, delaySeconds?: number): never {
  throw new NormalizedPdfStageError(code, retryable, delaySeconds);
}

function hex(bytes: Uint8Array) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function sha256Hex(bytes: Uint8Array | string) {
  return hex(sha256(typeof bytes === "string" ? new TextEncoder().encode(bytes) : bytes));
}

function parseInputVersion(value: string): InputVersion {
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    return fail("NORMALIZED_MANIFEST_INVALID", false);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return fail("NORMALIZED_MANIFEST_INVALID", false);
  }
  const record = parsed as Record<string, unknown>;
  if (Object.keys(record).sort().join(",") !== "documentVersionId,pageVersionIds"
    || typeof record.documentVersionId !== "string"
    || !INPUT_ID.test(record.documentVersionId)
    || !Array.isArray(record.pageVersionIds)
    || record.pageVersionIds.length < 1
    || record.pageVersionIds.length > 500
    || record.pageVersionIds.some((id) => typeof id !== "string" || !INPUT_ID.test(id))) {
    return fail("NORMALIZED_MANIFEST_INVALID", false);
  }
  const pageVersionIds = record.pageVersionIds as string[];
  if (new Set(pageVersionIds).size !== pageVersionIds.length) {
    return fail("NORMALIZED_MANIFEST_INVALID", false);
  }
  const result = { documentVersionId: record.documentVersionId, pageVersionIds };
  if (canonicalJson(result) !== value) return fail("NORMALIZED_MANIFEST_INVALID", false);
  return result;
}

function normalizeContentType(value: string | undefined) {
  return (value ?? "").split(";", 1)[0].trim().toLowerCase();
}

async function renewLease(input: {
  db: D1Database;
  jobId: string;
  runId: string;
  workerId: string;
  now?: Date;
}) {
  const now = input.now ?? new Date();
  const nowIso = now.toISOString();
  const leaseExpiresAt = new Date(now.getTime() + 300_000).toISOString();
  const result = await input.db.prepare(`UPDATE dossier_processing_jobs
    SET lease_expires_at = ?, revision = revision + 1, updated_at = ?
    WHERE id = ? AND status = 'processing' AND lease_owner = ?
      AND lease_expires_at IS NOT NULL AND lease_expires_at > ?
      AND EXISTS (SELECT 1 FROM dossier_processing_runs
        WHERE id = ? AND job_id = dossier_processing_jobs.id AND status = 'started')`
  ).bind(
    leaseExpiresAt, nowIso, input.jobId, input.workerId, nowIso, input.runId,
  ).run();
  if (!Number(result.meta.changes ?? 0)) return fail("NORMALIZED_LEASE_LOST", true, 30);
}

async function inspectSourcePage(input: {
  derivatives: R2Bucket;
  row: PageRow;
}): Promise<NormalizedPdfValidatedPage> {
  let object: R2Object | null;
  try {
    object = await input.derivatives.head(input.row.render_storage_key);
  } catch {
    return fail("NORMALIZED_SOURCE_UNAVAILABLE", true);
  }
  if (!object) return fail("NORMALIZED_SOURCE_UNAVAILABLE", true);
  if (!Number.isSafeInteger(object.size) || object.size < 1) {
    return fail("NORMALIZED_SOURCE_INVALID", false);
  }
  if (object.size > MAX_PAGE_BYTES) return fail("NORMALIZED_SOURCE_TOO_LARGE", false);
  const contentType = normalizeContentType(object.httpMetadata?.contentType);
  if (contentType !== "image/jpeg" && contentType !== "image/png") {
    return fail("NORMALIZED_SOURCE_TYPE_INVALID", false);
  }
  if (!SHA256_HEX.test(input.row.render_sha256)
    || (object.customMetadata?.sha256 && object.customMetadata.sha256 !== input.row.render_sha256)) {
    return fail("NORMALIZED_SOURCE_DIGEST_MISMATCH", false);
  }
  const widthPx = Number(input.row.width_px);
  const heightPx = Number(input.row.height_px);
  if (!Number.isSafeInteger(widthPx) || !Number.isSafeInteger(heightPx)
    || widthPx < 1 || heightPx < 1 || widthPx > 100_000 || heightPx > 100_000
    || widthPx * heightPx > MAX_CONTAINER_PAGE_PIXELS) {
    return fail("NORMALIZED_SOURCE_TOO_LARGE", false);
  }
  return {
    pageVersionId: input.row.page_version_id,
    position: Number(input.row.position),
    storageKey: input.row.render_storage_key,
    sha256: input.row.render_sha256,
    sizeBytes: object.size,
    contentType,
    widthPx,
    heightPx,
  };
}

async function readSourcePage(input: {
  derivatives: R2Bucket;
  row: PageRow;
  inspected: NormalizedPdfValidatedPage;
}): Promise<{ page: NormalizedPdfSourcePage; sizeBytes: number }> {
  let object: R2ObjectBody | null;
  try {
    object = await input.derivatives.get(input.row.render_storage_key);
  } catch {
    return fail("NORMALIZED_SOURCE_UNAVAILABLE", true);
  }
  if (!object?.body) return fail("NORMALIZED_SOURCE_UNAVAILABLE", true);
  if (!Number.isSafeInteger(object.size) || object.size < 1) {
    return fail("NORMALIZED_SOURCE_INVALID", false);
  }
  if (object.size > MAX_PAGE_BYTES || object.size !== input.inspected.sizeBytes) {
    return fail("NORMALIZED_SOURCE_TOO_LARGE", false);
  }
  const contentType = normalizeContentType(object.httpMetadata?.contentType);
  if ((contentType !== "image/jpeg" && contentType !== "image/png")
    || contentType !== input.inspected.contentType) {
    return fail("NORMALIZED_SOURCE_TYPE_INVALID", false);
  }
  if (!SHA256_HEX.test(input.row.render_sha256)
    || (object.customMetadata?.sha256 && object.customMetadata.sha256 !== input.row.render_sha256)) {
    return fail("NORMALIZED_SOURCE_DIGEST_MISMATCH", false);
  }
  const reader = object.body.getReader();
  const chunks: Uint8Array[] = [];
  const hash = sha256.create();
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > object.size || total > MAX_PAGE_BYTES) {
        await reader.cancel();
        return fail("NORMALIZED_SOURCE_TOO_LARGE", false);
      }
      hash.update(value);
      chunks.push(value);
    }
  } catch (error) {
    if (error instanceof NormalizedPdfStageError) throw error;
    return fail("NORMALIZED_SOURCE_UNAVAILABLE", true);
  }
  if (total !== object.size || hex(hash.digest()) !== input.row.render_sha256) {
    return fail("NORMALIZED_SOURCE_DIGEST_MISMATCH", false);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return {
    page: {
      pageVersionId: input.row.page_version_id,
      bytes,
      contentType,
      widthPx: Number(input.row.width_px),
      heightPx: Number(input.row.height_px),
    },
    sizeBytes: total,
  };
}

function checksumHex(checksum: ArrayBuffer | undefined) {
  return checksum ? hex(new Uint8Array(checksum)) : "";
}

function storedSize(metadata: Record<string, string> | undefined) {
  const value = Number(metadata?.sizeBytes ?? 0);
  return Number.isSafeInteger(value) && value > 0 ? value : 0;
}

function normalizeEtag(value: string | undefined) {
  return (value ?? "").trim().replace(/^"|"$/g, "").toLowerCase();
}

function assertStoredOutput(input: {
  object: R2Object | null;
  expected: NormalizedPdfStoredOutput;
  documentVersionId: string;
  manifestSha256: string;
  jobId?: string;
  runId?: string;
}) {
  const { object, expected } = input;
  if (!object) return fail("NORMALIZED_OUTPUT_UNAVAILABLE", true);
  const checksumMatches = checksumHex(object.checksums.sha256) === expected.sha256;
  const multipartEtag = object.customMetadata?.multipartEtag ?? "";
  const verifiedMultipart = object.customMetadata?.integrityProtocol === "r2-multipart-etag-v1"
    && /^[a-f0-9]{32}-[1-9][0-9]{0,3}$/.test(multipartEtag)
    && normalizeEtag(object.etag) === multipartEtag;
  if (object.key !== expected.key
    || object.size !== expected.sizeBytes
    || object.size < 1
    || object.size > NORMALIZED_PDF_MAX_OUTPUT_BYTES
    || normalizeContentType(object.httpMetadata?.contentType) !== "application/pdf"
    || object.customMetadata?.sha256 !== expected.sha256
    || object.customMetadata?.sizeBytes !== String(expected.sizeBytes)
    || object.customMetadata?.schemaVersion !== OUTPUT_SCHEMA_VERSION
    || object.customMetadata?.documentVersionId !== input.documentVersionId
    || object.customMetadata?.manifestSha256 !== input.manifestSha256
    || (input.jobId !== undefined && object.customMetadata?.jobId !== input.jobId)
    || (input.runId !== undefined && object.customMetadata?.runId !== input.runId)
    || (!checksumMatches && !verifiedMultipart)) {
    return fail("NORMALIZED_OUTPUT_INTEGRITY_FAILED", false);
  }
}

async function existingOutput(input: {
  derivatives: R2Bucket;
  document: DocumentVersionRow;
}): Promise<NormalizedPdfStoredOutput> {
  if (!input.document.normalized_pdf_key || !input.document.normalized_pdf_sha256) {
    return fail("NORMALIZED_DATABASE_INVARIANT", false);
  }
  let object: R2Object | null;
  try {
    object = await input.derivatives.head(input.document.normalized_pdf_key);
  } catch {
    return fail("NORMALIZED_OUTPUT_UNAVAILABLE", true);
  }
  const sizeBytes = storedSize(object?.customMetadata);
  const output = {
    key: input.document.normalized_pdf_key,
    sha256: input.document.normalized_pdf_sha256,
    sizeBytes,
  };
  if (!sizeBytes || !SHA256_HEX.test(output.sha256)) {
    return fail("NORMALIZED_OUTPUT_INTEGRITY_FAILED", false);
  }
  assertStoredOutput({
    object,
    expected: output,
    documentVersionId: input.document.id,
    manifestSha256: input.document.manifest_sha256,
  });
  return output;
}

async function storeOutput(input: {
  derivatives: R2Bucket;
  artifact: Awaited<ReturnType<typeof createDeterministicNormalizedPdf>>;
  dossierId: string;
  document: DocumentVersionRow;
  jobId: string;
  runId: string;
}) {
  if (![input.dossierId, input.document.id, input.jobId, input.runId].every((value) => INPUT_ID.test(value))) {
    return fail("NORMALIZED_DATABASE_INVARIANT", false);
  }
  const key = `normalized/${input.dossierId}/${input.document.id}/${input.jobId}/${input.runId}/${input.artifact.sha256}.pdf`;
  const expected = {
    key,
    sha256: input.artifact.sha256,
    sizeBytes: input.artifact.sizeBytes,
  } satisfies NormalizedPdfStoredOutput;
  let head: R2Object | null;
  try {
    head = await input.derivatives.head(key);
  } catch {
    return fail("NORMALIZED_OUTPUT_UNAVAILABLE", true);
  }
  if (head) {
    assertStoredOutput({
      object: head,
      expected,
      documentVersionId: input.document.id,
      manifestSha256: input.document.manifest_sha256,
      jobId: input.jobId,
      runId: input.runId,
    });
    return expected;
  }
  try {
    await input.derivatives.put(key, input.artifact.stream(), {
      onlyIf: { etagDoesNotMatch: "*" },
      httpMetadata: {
        contentType: "application/pdf",
        cacheControl: "private, no-store, max-age=0",
        contentDisposition: "attachment; filename=\"document.pdf\"",
      },
      customMetadata: {
        sha256: expected.sha256,
        sizeBytes: String(expected.sizeBytes),
        schemaVersion: OUTPUT_SCHEMA_VERSION,
        documentVersionId: input.document.id,
        manifestSha256: input.document.manifest_sha256,
        jobId: input.jobId,
        runId: input.runId,
      },
      sha256: input.artifact.sha256Bytes,
    });
    head = await input.derivatives.head(key);
  } catch {
    return fail("NORMALIZED_OUTPUT_UNAVAILABLE", true);
  }
  assertStoredOutput({
    object: head,
    expected,
    documentVersionId: input.document.id,
    manifestSha256: input.document.manifest_sha256,
    jobId: input.jobId,
    runId: input.runId,
  });
  return expected;
}

async function cleanupUnattachedOutput(input: {
  db: D1Database;
  derivatives: R2Bucket;
  documentVersionId: string;
  jobId: string;
  runId: string;
  output: NormalizedPdfStoredOutput;
}) {
  try {
    const version = await input.db.prepare(`SELECT normalized_pdf_key, normalized_pdf_sha256
      FROM dossier_document_versions WHERE id = ?`
    ).bind(input.documentVersionId).first<{
      normalized_pdf_key: string | null;
      normalized_pdf_sha256: string | null;
    }>();
    if (version?.normalized_pdf_key === input.output.key
      && version.normalized_pdf_sha256 === input.output.sha256) return;
    const object = await input.derivatives.head(input.output.key);
    if (!object
      || object.customMetadata?.jobId !== input.jobId
      || object.customMetadata?.runId !== input.runId
      || object.customMetadata?.sha256 !== input.output.sha256) return;
    await input.derivatives.delete(input.output.key);
  } catch {
    // Fail closed: retain a private, content-addressed object if attachment state cannot be proven.
  }
}

async function finalize(input: {
  db: D1Database;
  job: DossierProcessingJob;
  runId: string;
  workerId: string;
  processorRelease: string;
  document: DocumentVersionRow;
  pages: readonly PageRow[];
  output: NormalizedPdfStoredOutput;
  now?: Date;
}) {
  const nowIso = (input.now ?? new Date()).toISOString();
  const artifactId = `artifact_${input.job.id}`;
  const manifestId = `manifest_${input.job.id}`;
  const sourcePages = input.pages.map((page) => ({
    pageVersionId: page.page_version_id,
    position: Number(page.position),
    renderSha256: page.render_sha256,
  }));
  const manifestJson = canonicalJson({
    documentVersionId: input.document.id,
    output: {
      key: input.output.key,
      sha256: input.output.sha256,
      sizeBytes: input.output.sizeBytes,
    },
    processorRelease: input.processorRelease,
    schemaVersion: OUTPUT_SCHEMA_VERSION,
    sourceManifestSha256: input.document.manifest_sha256,
    sourcePages,
  });
  const manifestSha256 = sha256Hex(manifestJson);
  const statements = await input.db.batch([
    input.db.prepare(`UPDATE dossier_document_versions
      SET normalized_pdf_key = ?, normalized_pdf_sha256 = ?
      WHERE id = ? AND normalized_pdf_key IS NULL AND normalized_pdf_sha256 IS NULL
        AND manifest_sha256 = ?
        AND EXISTS (SELECT 1 FROM dossier_documents
          WHERE id = dossier_document_versions.document_id AND dossier_id = ? AND status = 'confirmed')
        AND EXISTS (SELECT 1 FROM dossier_processing_jobs job
          JOIN dossier_processing_runs run ON run.job_id = job.id
          WHERE job.id = ? AND job.dossier_id = ? AND job.stage = 'normalized_pdf'
            AND job.status = 'processing' AND job.lease_owner = ?
            AND job.lease_expires_at IS NOT NULL AND job.lease_expires_at > ?
            AND run.id = ? AND run.status = 'started')`
    ).bind(
      input.output.key, input.output.sha256, input.document.id,
      input.document.manifest_sha256, input.job.dossier_id,
      input.job.id, input.job.dossier_id, input.workerId, nowIso, input.runId,
    ),
    input.db.prepare(`INSERT INTO dossier_processing_artifacts
        (id, dossier_id, run_id, document_version_id, artifact_kind,
         storage_key, sha256, schema_version, manifest_json)
      SELECT ?, job.dossier_id, ?, ?, 'normalized_pdf', ?, ?, ?, ?
      FROM dossier_processing_jobs job
      JOIN dossier_processing_runs run ON run.id = ? AND run.job_id = job.id
      JOIN dossier_document_versions version ON version.id = ?
      JOIN dossier_documents document ON document.id = version.document_id
      WHERE job.id = ? AND job.status = 'processing' AND job.lease_owner = ?
        AND job.lease_expires_at IS NOT NULL AND job.lease_expires_at > ?
        AND run.status = 'started' AND document.dossier_id = job.dossier_id
        AND version.normalized_pdf_key = ? AND version.normalized_pdf_sha256 = ?
        AND NOT EXISTS (SELECT 1 FROM dossier_processing_artifacts WHERE id = ?)`
    ).bind(
      artifactId, input.runId, input.document.id, input.output.key, input.output.sha256,
      OUTPUT_SCHEMA_VERSION, manifestJson, input.runId, input.document.id,
      input.job.id, input.workerId, nowIso, input.output.key, input.output.sha256, artifactId,
    ),
    input.db.prepare(`INSERT INTO dossier_artifact_manifests
        (id, dossier_id, artifact_kind, artifact_id, manifest_json, manifest_sha256)
      SELECT ?, job.dossier_id, 'normalized_pdf', ?, ?, ?
      FROM dossier_processing_jobs job
      JOIN dossier_document_versions version ON version.id = ?
      WHERE job.id = ? AND job.status = 'processing' AND job.lease_owner = ?
        AND job.lease_expires_at IS NOT NULL AND job.lease_expires_at > ?
        AND version.normalized_pdf_key = ? AND version.normalized_pdf_sha256 = ?
        AND NOT EXISTS (SELECT 1 FROM dossier_artifact_manifests
          WHERE artifact_kind = 'normalized_pdf' AND artifact_id = ?)`
    ).bind(
      manifestId, input.document.id, manifestJson, manifestSha256,
      input.document.id, input.job.id, input.workerId, nowIso,
      input.output.key, input.output.sha256, input.document.id,
    ),
    input.db.prepare(`UPDATE dossier_processing_runs
      SET status = 'completed', failure_code = '', finished_at = ?
      WHERE id = ? AND job_id = ? AND status = 'started'
        AND EXISTS (SELECT 1 FROM dossier_processing_jobs
          WHERE id = ? AND status = 'processing' AND lease_owner = ?
            AND lease_expires_at IS NOT NULL AND lease_expires_at > ?)
        AND EXISTS (SELECT 1 FROM dossier_processing_artifacts
          WHERE id = ? AND document_version_id = ? AND storage_key = ? AND sha256 = ?)
        AND EXISTS (SELECT 1 FROM dossier_artifact_manifests
          WHERE artifact_kind = 'normalized_pdf' AND artifact_id = ? AND manifest_sha256 = ?)`
    ).bind(
      nowIso, input.runId, input.job.id, input.job.id, input.workerId, nowIso,
      artifactId, input.document.id, input.output.key, input.output.sha256,
      input.document.id, manifestSha256,
    ),
    input.db.prepare(`UPDATE dossier_processing_jobs
      SET status = 'completed', failure_code = '', lease_owner = NULL,
          lease_expires_at = NULL, revision = revision + 1,
          completed_at = ?, updated_at = ?
      WHERE id = ? AND status = 'processing' AND lease_owner = ?
        AND EXISTS (SELECT 1 FROM dossier_processing_runs
          WHERE id = ? AND job_id = dossier_processing_jobs.id AND status = 'completed')
        AND EXISTS (SELECT 1 FROM dossier_document_versions
          WHERE id = ? AND normalized_pdf_key = ? AND normalized_pdf_sha256 = ?)`
    ).bind(
      nowIso, nowIso, input.job.id, input.workerId, input.runId,
      input.document.id, input.output.key, input.output.sha256,
    ),
  ]);
  if (!Number(statements[4]?.meta.changes ?? 0)) {
    return fail("NORMALIZED_LEASE_LOST", true, 30);
  }
  return { state: Number(statements[0]?.meta.changes ?? 0) ? "completed" as const : "idempotent" as const };
}

export async function processNormalizedPdfStage(input: {
  db: D1Database;
  derivatives: R2Bucket;
  job: DossierProcessingJob;
  runId: string;
  workerId: string;
  processorRelease: string;
  now?: Date;
  largePdfAssembler?: LargeNormalizedPdfAssembler;
}) {
  if (input.job.stage !== "normalized_pdf") return fail("NORMALIZED_STAGE_INVALID", false);
  const version = parseInputVersion(input.job.input_version);
  await renewLease({ ...input, jobId: input.job.id });

  const document = await input.db.prepare(`SELECT version.id, version.document_id,
      version.manifest_json, version.manifest_sha256,
      version.normalized_pdf_key, version.normalized_pdf_sha256,
      version.confirmation_status, document.status AS document_status
    FROM dossier_document_versions version
    JOIN dossier_documents document ON document.id = version.document_id
    WHERE version.id = ? AND document.dossier_id = ?`
  ).bind(version.documentVersionId, input.job.dossier_id).first<DocumentVersionRow>();
  if (!document || document.document_status !== "confirmed"
    || !new Set(["user_confirmed", "reviewer_confirmed"]).has(document.confirmation_status)
    || !SHA256_HEX.test(document.manifest_sha256)) {
    return fail("NORMALIZED_DOCUMENT_INVALID", false);
  }
  if ((document.normalized_pdf_key === null) !== (document.normalized_pdf_sha256 === null)) {
    return fail("NORMALIZED_DATABASE_INVARIANT", false);
  }
  const expectedDocumentManifest = canonicalJson({ pageVersionIds: version.pageVersionIds });
  if (document.manifest_json !== expectedDocumentManifest
    || sha256Hex(document.manifest_json) !== document.manifest_sha256) {
    return fail("NORMALIZED_MANIFEST_INVALID", false);
  }

  const pages = await input.db.prepare(`SELECT manifest_page.page_version_id,
      manifest_page.position, page_version.render_storage_key,
      page_version.render_sha256, page_version.width_px, page_version.height_px,
      page_version.quality_status, page.source_asset_id
    FROM dossier_document_version_pages manifest_page
    JOIN dossier_page_versions page_version ON page_version.id = manifest_page.page_version_id
    JOIN dossier_pages page ON page.id = page_version.page_id
    WHERE manifest_page.document_version_id = ? AND page.status = 'active'
    ORDER BY manifest_page.position ASC`
  ).bind(document.id).all<PageRow>();
  if (pages.results.length !== version.pageVersionIds.length
    || pages.results.some((page, position) => Number(page.position) !== position
      || page.page_version_id !== version.pageVersionIds[position]
      || page.quality_status === "unusable")
    || pages.results[0]?.source_asset_id !== input.job.source_asset_id) {
    return fail("NORMALIZED_MANIFEST_INVALID", false);
  }

  if (document.normalized_pdf_key && document.normalized_pdf_sha256) {
    const output = await existingOutput({ derivatives: input.derivatives, document });
    await renewLease({ ...input, jobId: input.job.id });
    return finalize({ ...input, document, pages: pages.results, output });
  }

  const inspectedPages: NormalizedPdfValidatedPage[] = [];
  let totalBytes = 0;
  for (const row of pages.results) {
    await renewLease({ ...input, jobId: input.job.id });
    const inspected = await inspectSourcePage({ derivatives: input.derivatives, row });
    totalBytes += inspected.sizeBytes;
    if (!Number.isSafeInteger(totalBytes)) return fail("NORMALIZED_SOURCE_TOO_LARGE", false);
    inspectedPages.push(inspected);
  }

  const sourcePages: NormalizedPdfSourcePage[] = [];
  let artifact: Awaited<ReturnType<typeof createDeterministicNormalizedPdf>> | undefined;
  let stagedOutput: NormalizedPdfStoredOutput | undefined;
  try {
    const requiresContainer = totalBytes > MAX_TOTAL_PAGE_BYTES
      || inspectedPages.some((page) => page.widthPx * page.heightPx > MAX_WORKER_PAGE_PIXELS);
    if (requiresContainer) {
      if (!input.largePdfAssembler) {
        return fail("NORMALIZED_LARGE_ASSEMBLER_UNAVAILABLE", true, 60);
      }
      stagedOutput = await input.largePdfAssembler({
        db: input.db,
        derivatives: input.derivatives,
        job: input.job,
        runId: input.runId,
        workerId: input.workerId,
        documentVersionId: document.id,
        manifestSha256: document.manifest_sha256,
        pages: inspectedPages,
        now: input.now,
      });
      const stored = await input.derivatives.head(stagedOutput.key);
      assertStoredOutput({
        object: stored,
        expected: stagedOutput,
        documentVersionId: document.id,
        manifestSha256: document.manifest_sha256,
        jobId: input.job.id,
        runId: input.runId,
      });
      await renewLease({ ...input, jobId: input.job.id });
      return await finalize({ ...input, document, pages: pages.results, output: stagedOutput });
    }

    for (const [index, row] of pages.results.entries()) {
      await renewLease({ ...input, jobId: input.job.id });
      const source = await readSourcePage({
        derivatives: input.derivatives,
        row,
        inspected: inspectedPages[index],
      });
      sourcePages.push(source.page);
    }
    try {
      artifact = await createDeterministicNormalizedPdf(sourcePages);
    } catch (error) {
      if (error instanceof NormalizedPdfImageError) {
        return fail(error.code === "IMAGE_TOO_LARGE"
          ? "NORMALIZED_SOURCE_TOO_LARGE"
          : "NORMALIZED_SOURCE_INVALID", false);
      }
      throw error;
    }
    await renewLease({ ...input, jobId: input.job.id });
    stagedOutput = await storeOutput({
      derivatives: input.derivatives,
      artifact,
      dossierId: input.job.dossier_id,
      document,
      jobId: input.job.id,
      runId: input.runId,
    });
    await renewLease({ ...input, jobId: input.job.id });
    return await finalize({ ...input, document, pages: pages.results, output: stagedOutput });
  } catch (error) {
    if (stagedOutput) {
      await cleanupUnattachedOutput({
        db: input.db,
        derivatives: input.derivatives,
        documentVersionId: document.id,
        jobId: input.job.id,
        runId: input.runId,
        output: stagedOutput,
      });
    }
    throw error;
  } finally {
    if (artifact) artifact.dispose();
    else for (const page of sourcePages) page.bytes.fill(0);
  }
}
