import { sha256 } from "@noble/hashes/sha2.js";
import { canonicalJson } from "../../lib/server/crypto/canonical";
import type { DossierProcessingJob } from "./processing-jobs";
import { renewDossierProcessingLease } from "./processing-jobs";

const INPUT_ID = /^[A-Za-z0-9:_-]{8,180}$/;
const SHA256_HEX = /^[0-9a-f]{64}$/;
const MAX_INPUT_BYTES = 20_000_000;
const MAX_OUTPUT_BYTES = 19_500_000;
const OUTPUT_CONTENT_TYPE = "image/jpeg";
const OUTPUT_QUALITIES = [90, 82, 74] as const;
const SCHEMA_VERSION = "dossier-page-rotate-v1";

type RotationDegrees = 90 | 180 | 270;

type RotationInput = {
  operation: "rotate";
  pageId: string;
  parentPageVersionId: string;
  degrees: RotationDegrees;
  assetVersion: string;
};

type ParentPage = {
  id: string;
  page_id: string;
  version: number;
  render_storage_key: string;
  render_sha256: string;
  width_px: number;
  height_px: number;
  transform_manifest_json: string;
  quality_status: "unknown" | "good" | "warning" | "unusable";
  source_asset_id: string;
  asset_version: string;
};

type StoredRender = {
  key: string;
  sha256: string;
  sha256Bytes: Uint8Array;
  sizeBytes: number;
  widthPx: number;
  heightPx: number;
};

export class DossierRenderStageError extends Error {
  constructor(
    readonly code: string,
    readonly retryable: boolean,
    readonly delaySeconds = retryable ? 60 : 0,
  ) {
    super(code);
    this.name = "DossierRenderStageError";
  }
}

function fail(code: string, retryable: boolean, delaySeconds?: number): never {
  throw new DossierRenderStageError(code, retryable, delaySeconds);
}

function hex(bytes: Uint8Array) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function digest(value: Uint8Array | string) {
  return sha256(typeof value === "string" ? new TextEncoder().encode(value) : value);
}

function stableId(prefix: string, material: string) {
  return `${prefix}_${hex(digest(material)).slice(0, 40)}`;
}

function normalizeContentType(value: string | undefined) {
  return (value ?? "").split(";", 1)[0].trim().toLowerCase();
}

function parseInputVersion(value: string): RotationInput {
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    return fail("RENDER_INPUT_INVALID", false);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return fail("RENDER_INPUT_INVALID", false);
  }
  const record = parsed as Record<string, unknown>;
  if (Object.keys(record).sort().join(",")
      !== "assetVersion,degrees,operation,pageId,parentPageVersionId"
    || record.operation !== "rotate"
    || typeof record.pageId !== "string"
    || !INPUT_ID.test(record.pageId)
    || typeof record.parentPageVersionId !== "string"
    || !INPUT_ID.test(record.parentPageVersionId)
    || !new Set([90, 180, 270]).has(Number(record.degrees))
    || !Number.isInteger(record.degrees)
    || typeof record.assetVersion !== "string"
    || record.assetVersion.length < 1
    || record.assetVersion.length > 512) {
    return fail("RENDER_INPUT_INVALID", false);
  }
  const result: RotationInput = {
    operation: "rotate",
    pageId: record.pageId,
    parentPageVersionId: record.parentPageVersionId,
    degrees: record.degrees as RotationDegrees,
    assetVersion: record.assetVersion,
  };
  if (canonicalJson(result) !== value) return fail("RENDER_INPUT_INVALID", false);
  return result;
}

function byteStream(bytes: Uint8Array) {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
}

async function boundedBytes(stream: ReadableStream<Uint8Array>, maximum: number) {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maximum) {
        await reader.cancel();
        return fail("RENDER_OUTPUT_TOO_LARGE", false);
      }
      chunks.push(value);
    }
  } catch (error) {
    if (error instanceof DossierRenderStageError) throw error;
    return fail("RENDER_SERVICE_UNAVAILABLE", true);
  }
  if (total < 1) return fail("RENDER_OUTPUT_INVALID", false);
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

async function readParent(input: {
  db: D1Database;
  job: DossierProcessingJob;
  version: RotationInput;
}) {
  const row = await input.db.prepare(`SELECT parent.id, parent.page_id, parent.version,
      parent.render_storage_key, parent.render_sha256, parent.width_px, parent.height_px,
      parent.transform_manifest_json, parent.quality_status, page.source_asset_id,
      COALESCE(asset.storage_version, 'revision-' || asset.revision) AS asset_version
    FROM dossier_page_versions parent
    JOIN dossier_pages page ON page.id = parent.page_id
    JOIN source_assets asset ON asset.id = page.source_asset_id
    WHERE parent.id = ? AND parent.page_id = ? AND page.dossier_id = ?
      AND page.source_asset_id = ? AND page.status = 'active'
      AND asset.dossier_id = page.dossier_id AND asset.status IN ('stored','verified')
      AND parent.version = (SELECT MAX(latest.version)
        FROM dossier_page_versions latest WHERE latest.page_id = page.id)`
  ).bind(
    input.version.parentPageVersionId,
    input.version.pageId,
    input.job.dossier_id,
    input.job.source_asset_id,
  ).first<ParentPage>();
  if (!row) return fail("RENDER_PARENT_STALE", false);
  if (row.asset_version !== input.version.assetVersion
    || !SHA256_HEX.test(row.render_sha256)
    || !Number.isSafeInteger(row.version)
    || row.version < 1
    || !Number.isSafeInteger(row.width_px)
    || !Number.isSafeInteger(row.height_px)
    || row.width_px < 1
    || row.height_px < 1
    || row.width_px > 100_000
    || row.height_px > 100_000
    || row.quality_status === "unusable") {
    return fail("RENDER_PARENT_INVALID", false);
  }
  return row;
}

async function readSource(input: { derivatives: R2Bucket; parent: ParentPage }) {
  let object: R2ObjectBody | null;
  try {
    object = await input.derivatives.get(input.parent.render_storage_key);
  } catch {
    return fail("RENDER_SOURCE_UNAVAILABLE", true);
  }
  if (!object?.body) return fail("RENDER_SOURCE_UNAVAILABLE", true);
  if (!Number.isSafeInteger(object.size) || object.size < 1) {
    return fail("RENDER_SOURCE_INVALID", false);
  }
  if (object.size > MAX_INPUT_BYTES) return fail("RENDER_SOURCE_TOO_LARGE", false);
  const contentType = normalizeContentType(object.httpMetadata?.contentType);
  if (contentType !== "image/jpeg" && contentType !== "image/png") {
    return fail("RENDER_SOURCE_TYPE_INVALID", false);
  }
  if (object.customMetadata?.sha256
    && object.customMetadata.sha256 !== input.parent.render_sha256) {
    return fail("RENDER_SOURCE_DIGEST_MISMATCH", false);
  }
  const bytes = await boundedBytes(object.body, Math.min(MAX_INPUT_BYTES, object.size));
  if (bytes.byteLength !== object.size || hex(digest(bytes)) !== input.parent.render_sha256) {
    bytes.fill(0);
    return fail("RENDER_SOURCE_DIGEST_MISMATCH", false);
  }
  return bytes;
}

function checksumHex(value: ArrayBuffer | undefined) {
  return value ? hex(new Uint8Array(value)) : "";
}

function expectedDimensions(parent: ParentPage, degrees: RotationDegrees) {
  return degrees === 180
    ? { widthPx: parent.width_px, heightPx: parent.height_px }
    : { widthPx: parent.height_px, heightPx: parent.width_px };
}

function assertStoredOutput(input: {
  object: R2Object | null;
  key: string;
  jobId: string;
  parent: ParentPage;
  degrees: RotationDegrees;
  dimensions: { widthPx: number; heightPx: number };
}) {
  const object = input.object;
  const sha = object?.customMetadata?.sha256 ?? "";
  const size = Number(object?.customMetadata?.sizeBytes ?? 0);
  if (!object
    || object.key !== input.key
    || !Number.isSafeInteger(object.size)
    || object.size < 1
    || object.size > MAX_OUTPUT_BYTES
    || object.size !== size
    || normalizeContentType(object.httpMetadata?.contentType) !== OUTPUT_CONTENT_TYPE
    || object.customMetadata?.schemaVersion !== SCHEMA_VERSION
    || object.customMetadata?.jobId !== input.jobId
    || object.customMetadata?.parentPageVersionId !== input.parent.id
    || object.customMetadata?.parentRenderSha256 !== input.parent.render_sha256
    || object.customMetadata?.degrees !== String(input.degrees)
    || object.customMetadata?.widthPx !== String(input.dimensions.widthPx)
    || object.customMetadata?.heightPx !== String(input.dimensions.heightPx)
    || !SHA256_HEX.test(sha)
    || checksumHex(object.checksums.sha256) !== sha) {
    return fail("RENDER_OUTPUT_INTEGRITY_FAILED", false);
  }
  return {
    key: input.key,
    sha256: sha,
    sha256Bytes: new Uint8Array(object.checksums.sha256!),
    sizeBytes: object.size,
    ...input.dimensions,
  } satisfies StoredRender;
}

async function existingOutput(input: {
  derivatives: R2Bucket;
  job: DossierProcessingJob;
  parent: ParentPage;
  version: RotationInput;
}) {
  const key = `dossier-page-renders/${input.job.id}.jpg`;
  let object: R2Object | null;
  try {
    object = await input.derivatives.head(key);
  } catch {
    return fail("RENDER_OUTPUT_UNAVAILABLE", true);
  }
  if (!object) return null;
  return assertStoredOutput({
    object,
    key,
    jobId: input.job.id,
    parent: input.parent,
    degrees: input.version.degrees,
    dimensions: expectedDimensions(input.parent, input.version.degrees),
  });
}

async function createOutput(input: {
  images: ImagesBinding;
  derivatives: R2Bucket;
  job: DossierProcessingJob;
  parent: ParentPage;
  version: RotationInput;
  source: Uint8Array;
}) {
  const prior = await existingOutput(input);
  if (prior) return prior;
  let output: Uint8Array | null = null;
  try {
    for (const quality of OUTPUT_QUALITIES) {
      const transformed = await input.images
        .input(byteStream(input.source))
        .transform({ rotate: input.version.degrees })
        .output({ format: OUTPUT_CONTENT_TYPE, quality, background: "#ffffff" });
      if (normalizeContentType(transformed.contentType()) !== OUTPUT_CONTENT_TYPE) {
        return fail("RENDER_OUTPUT_INVALID", false);
      }
      try {
        output = await boundedBytes(transformed.image(), MAX_OUTPUT_BYTES);
        break;
      } catch (error) {
        if (!(error instanceof DossierRenderStageError)
          || error.code !== "RENDER_OUTPUT_TOO_LARGE") throw error;
      }
    }
    if (!output) return fail("RENDER_OUTPUT_TOO_LARGE", false);
    const info = await input.images.info(byteStream(output));
    const dimensions = expectedDimensions(input.parent, input.version.degrees);
    if (info.format !== OUTPUT_CONTENT_TYPE
      || !("width" in info)
      || info.width !== dimensions.widthPx
      || info.height !== dimensions.heightPx
      || info.fileSize !== output.byteLength) {
      output.fill(0);
      return fail("RENDER_OUTPUT_INVALID", false);
    }
  } catch (error) {
    if (error instanceof DossierRenderStageError) throw error;
    const code = typeof error === "object" && error !== null && "code" in error
      ? Number((error as { code: unknown }).code)
      : 0;
    return fail(code === 9412 ? "RENDER_SOURCE_INVALID" : "RENDER_SERVICE_UNAVAILABLE", code !== 9412);
  }
  if (!output) return fail("RENDER_OUTPUT_INVALID", false);
  const sha256Bytes = digest(output);
  const sha256 = hex(sha256Bytes);
  const dimensions = expectedDimensions(input.parent, input.version.degrees);
  const stored: StoredRender = {
    key: `dossier-page-renders/${input.job.id}.jpg`,
    sha256,
    sha256Bytes,
    sizeBytes: output.byteLength,
    ...dimensions,
  };
  let object: R2Object | null;
  try {
    await input.derivatives.put(stored.key, output, {
      onlyIf: { etagDoesNotMatch: "*" },
      httpMetadata: {
        contentType: OUTPUT_CONTENT_TYPE,
        cacheControl: "private, no-store, max-age=0",
      },
      customMetadata: {
        sha256: stored.sha256,
        sizeBytes: String(stored.sizeBytes),
        schemaVersion: SCHEMA_VERSION,
        jobId: input.job.id,
        parentPageVersionId: input.parent.id,
        parentRenderSha256: input.parent.render_sha256,
        degrees: String(input.version.degrees),
        widthPx: String(stored.widthPx),
        heightPx: String(stored.heightPx),
      },
      sha256: stored.sha256Bytes,
    });
    object = await input.derivatives.head(stored.key);
  } catch {
    output.fill(0);
    return fail("RENDER_OUTPUT_UNAVAILABLE", true);
  }
  output.fill(0);
  return assertStoredOutput({
    object,
    key: stored.key,
    jobId: input.job.id,
    parent: input.parent,
    degrees: input.version.degrees,
    dimensions,
  });
}

function activeJobGuard() {
  return `EXISTS (SELECT 1 FROM dossier_processing_jobs active_job
    JOIN dossier_processing_runs active_run ON active_run.job_id = active_job.id
    WHERE active_job.id = ? AND active_job.status = 'processing'
      AND active_job.lease_owner = ? AND active_job.lease_expires_at IS NOT NULL
      AND active_job.lease_expires_at > ? AND active_run.id = ?
      AND active_run.status = 'started')`;
}

async function finalize(input: {
  db: D1Database;
  job: DossierProcessingJob;
  runId: string;
  workerId: string;
  processorRelease: string;
  version: RotationInput;
  parent: ParentPage;
  output: StoredRender;
  now?: Date;
}) {
  const nowIso = (input.now ?? new Date()).toISOString();
  const pageVersionId = stableId("pagev", `${input.job.id}:page-version`);
  const artifactId = stableId("artifact", `${input.job.id}:page-render`);
  const manifestId = stableId("manifest", `${input.job.id}:page-version`);
  const parentManifestSha256 = hex(digest(input.parent.transform_manifest_json));
  const transformManifestJson = canonicalJson({
    assetVersion: input.version.assetVersion,
    degrees: input.version.degrees,
    jobId: input.job.id,
    operation: "rotate",
    output: {
      contentType: OUTPUT_CONTENT_TYPE,
      heightPx: input.output.heightPx,
      renderSha256: input.output.sha256,
      sizeBytes: input.output.sizeBytes,
      storageKey: input.output.key,
      widthPx: input.output.widthPx,
    },
    parent: {
      pageVersionId: input.parent.id,
      renderSha256: input.parent.render_sha256,
      transformManifestSha256: parentManifestSha256,
    },
    processorRelease: input.processorRelease,
    schemaVersion: SCHEMA_VERSION,
  });
  const manifestSha256 = hex(digest(transformManifestJson));
  const mutation = `render:${input.job.id}:${manifestSha256.slice(0, 24)}`;
  const guard = [input.job.id, input.workerId, nowIso, input.runId] as const;
  const results = await input.db.batch([
    input.db.prepare(`UPDATE dossiers SET revision = revision + 1,
        last_mutation_id = ?, updated_at = ?
      WHERE id = ? AND revision = ? AND status = 'active'
        AND ${activeJobGuard()}
        AND EXISTS (SELECT 1 FROM dossier_page_versions parent
          JOIN dossier_pages page ON page.id = parent.page_id
          JOIN source_assets asset ON asset.id = page.source_asset_id
          WHERE parent.id = ? AND parent.page_id = ? AND parent.version = ?
            AND page.dossier_id = dossiers.id AND page.source_asset_id = ?
            AND page.status = 'active' AND asset.status IN ('stored','verified')
            AND COALESCE(asset.storage_version, 'revision-' || asset.revision) = ?
            AND parent.version = (SELECT MAX(latest.version)
              FROM dossier_page_versions latest WHERE latest.page_id = page.id))
        AND NOT EXISTS (SELECT 1 FROM dossier_page_versions WHERE id = ?)
        AND NOT EXISTS (SELECT 1 FROM dossier_processing_artifacts WHERE id = ?)
        AND NOT EXISTS (SELECT 1 FROM dossier_artifact_manifests WHERE id = ?)`
    ).bind(
      mutation, nowIso, input.job.dossier_id, input.job.dossier_revision,
      ...guard,
      input.parent.id, input.version.pageId, input.parent.version,
      input.job.source_asset_id, input.version.assetVersion,
      pageVersionId, artifactId, manifestId,
    ),
    input.db.prepare(`UPDATE dossier_pages SET revision = revision + 1, updated_at = ?
      WHERE id = ? AND dossier_id = ? AND status = 'active'
        AND EXISTS (SELECT 1 FROM dossiers WHERE id = ? AND last_mutation_id = ?)`
    ).bind(
      nowIso, input.version.pageId, input.job.dossier_id, input.job.dossier_id, mutation,
    ),
    input.db.prepare(`INSERT INTO dossier_page_versions
        (id, page_id, version, parent_version_id, render_storage_key,
         render_sha256, width_px, height_px, transform_manifest_json,
         quality_status, created_by_account_id)
      SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL FROM dossiers
      WHERE id = ? AND last_mutation_id = ?`
    ).bind(
      pageVersionId, input.version.pageId, input.parent.version + 1, input.parent.id,
      input.output.key, input.output.sha256, input.output.widthPx, input.output.heightPx,
      transformManifestJson, input.parent.quality_status,
      input.job.dossier_id, mutation,
    ),
    input.db.prepare(`INSERT INTO dossier_processing_artifacts
        (id, dossier_id, run_id, page_version_id, artifact_kind, storage_key,
         sha256, schema_version, manifest_json)
      SELECT ?, id, ?, ?, 'page_render', ?, ?, ?, ? FROM dossiers
      WHERE id = ? AND last_mutation_id = ?
        AND EXISTS (SELECT 1 FROM dossier_page_versions WHERE id = ?)`
    ).bind(
      artifactId, input.runId, pageVersionId, input.output.key, input.output.sha256,
      SCHEMA_VERSION, transformManifestJson, input.job.dossier_id, mutation, pageVersionId,
    ),
    input.db.prepare(`INSERT INTO dossier_artifact_manifests
        (id, dossier_id, artifact_kind, artifact_id, manifest_json, manifest_sha256)
      SELECT ?, id, 'page_version', ?, ?, ? FROM dossiers
      WHERE id = ? AND last_mutation_id = ?
        AND EXISTS (SELECT 1 FROM dossier_page_versions WHERE id = ?)`
    ).bind(
      manifestId, pageVersionId, transformManifestJson, manifestSha256,
      input.job.dossier_id, mutation, pageVersionId,
    ),
    input.db.prepare(`UPDATE dossier_processing_runs
      SET status = 'completed', failure_code = '', finished_at = ?
      WHERE id = ? AND job_id = ? AND status = 'started'
        AND EXISTS (SELECT 1 FROM dossier_processing_artifacts
          WHERE id = ? AND page_version_id = ? AND sha256 = ?)
        AND EXISTS (SELECT 1 FROM dossier_artifact_manifests
          WHERE id = ? AND artifact_id = ? AND manifest_sha256 = ?)`
    ).bind(
      nowIso, input.runId, input.job.id,
      artifactId, pageVersionId, input.output.sha256,
      manifestId, pageVersionId, manifestSha256,
    ),
    input.db.prepare(`UPDATE dossier_processing_jobs
      SET status = 'completed', failure_code = '', lease_owner = NULL,
          lease_expires_at = NULL, revision = revision + 1,
          completed_at = ?, updated_at = ?
      WHERE id = ? AND status = 'processing' AND lease_owner = ?
        AND EXISTS (SELECT 1 FROM dossier_processing_runs
          WHERE id = ? AND job_id = dossier_processing_jobs.id AND status = 'completed')`
    ).bind(nowIso, nowIso, input.job.id, input.workerId, input.runId),
  ]);
  if (results.some((result) => Number(result?.meta.changes ?? 0) !== 1)) {
    return fail("RENDER_COMMIT_CONFLICT", true, 30);
  }
  return {
    state: "completed" as const,
    pageVersionId,
    version: input.parent.version + 1,
    renderSha256: input.output.sha256,
    dossierRevision: input.job.dossier_revision + 1,
  };
}

export async function processDossierRenderStage(input: {
  db: D1Database;
  images: ImagesBinding;
  derivatives: R2Bucket;
  job: DossierProcessingJob;
  runId: string;
  workerId: string;
  processorRelease: string;
  now?: Date;
}) {
  if (input.job.stage !== "render") return fail("RENDER_STAGE_INVALID", false);
  const version = parseInputVersion(input.job.input_version);
  const parent = await readParent({ db: input.db, job: input.job, version });
  if (!await renewDossierProcessingLease({
    db: input.db,
    jobId: input.job.id,
    workerId: input.workerId,
    now: input.now,
  })) {
    return fail("RENDER_LEASE_LOST", true, 30);
  }
  const source = await readSource({ derivatives: input.derivatives, parent });
  try {
    const output = await createOutput({
      images: input.images,
      derivatives: input.derivatives,
      job: input.job,
      parent,
      version,
      source,
    });
    if (!await renewDossierProcessingLease({
      db: input.db,
      jobId: input.job.id,
      workerId: input.workerId,
      now: input.now,
    })) {
      return fail("RENDER_LEASE_LOST", true, 30);
    }
    return finalize({ ...input, version, parent, output });
  } finally {
    source.fill(0);
  }
}
