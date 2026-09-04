#!/usr/bin/env node

import { createHash, randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdir, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { deflateSync } from "node:zlib";

export const DOCUMENT_E2E_ORIGIN = "https://azylgo.pl";
export const DOCUMENT_E2E_STATE_KIND = "azylgo-production-document-analysis-private-state";
export const DOCUMENT_E2E_EVIDENCE_KIND = "azylgo-production-document-analysis-e2e";
export const DOCUMENT_E2E_CLEANUP_KIND = "azylgo-production-document-analysis-cleanup";
export const DOCUMENT_E2E_WORKFLOW_NAME = "azylgo-private-ai-document-analysis";

export const DOCUMENT_E2E_CHECKS = Object.freeze([
  "verified-account-onboarded-for-helper-workspace",
  "synthetic-png-uploaded-through-portal",
  "private-analysis-dispatched-once",
  "analysis-reached-needs-review-terminal-state",
  "source-download-matched-upload",
  "extracted-result-downloaded-and-grounded",
  "d1-document-analysis-state-cross-checked",
  "r2-source-and-extracted-objects-cross-checked",
  "durable-ocr-and-facts-receipts-verified",
  "runtime-results-acknowledged",
]);

export const DOCUMENT_E2E_CLEANUP_CHECKS = Object.freeze([
  "workflow-terminal-before-deletion",
  "source-object-absent",
  "extracted-object-absent",
  "document-analysis-rows-absent",
  "synthetic-profile-and-case-absent",
  "live-auth-account-preserved-for-parent-cleanup",
]);

const MAX_JSON_BYTES = 2 * 1024 * 1024;
const MAX_DOCUMENT_BYTES = 4 * 1024 * 1024;
const MAX_EXTRACTED_BYTES = 300_000;
const REQUEST_TIMEOUT_MS = 60_000;
const CHILD_TIMEOUT_MS = 45_000;
const DEFAULT_E2E_TIMEOUT_MS = 20 * 60_000;
const DEFAULT_CLEANUP_TIMEOUT_MS = 3 * 60_000;
const DEFAULT_POLL_INTERVAL_MS = 5_000;
const TERMINAL_WORKFLOW_STATUSES = new Set(["complete", "errored", "terminated"]);
const ACTIVE_WORKFLOW_STATUSES = new Set(["queued", "running", "paused", "waiting", "waitingForPause", "rollingBack"]);
const PRIVATE_AI_DIGEST_PATTERN = /^sha256:[a-f0-9]{64}$/;
const ID_PATTERN = /^[A-Za-z0-9-]{8,64}$/;
const WORKFLOW_TOKEN_PATTERN = /^pai_[a-f0-9]{32}$/;

function invariant(condition, message) {
  if (!condition) throw new Error(message);
}

function normalizeBuildSha(value) {
  const result = String(value || "").trim().toLowerCase();
  invariant(/^[a-f0-9]{40}$/.test(result), "The document-analysis build SHA is invalid.");
  return result;
}

function boundedInteger(value, fallback, minimum, maximum, label) {
  if (value == null || value === "") return fallback;
  const result = Number(value);
  invariant(Number.isSafeInteger(result) && result >= minimum && result <= maximum, `${label} is invalid.`);
  return result;
}

function insideRunnerTemp(value, environment, label) {
  const root = resolve(String(environment.RUNNER_TEMP || ""));
  const candidate = resolve(String(value || ""));
  invariant(isAbsolute(root) && isAbsolute(candidate), `${label} must be absolute.`);
  invariant(candidate.startsWith(root + sep), `${label} must stay inside RUNNER_TEMP.`);
  return candidate;
}

function liveStatePath(environment = process.env) {
  return insideRunnerTemp(
    environment.AZYLGO_RELEASE_SMOKE_STATE_PATH
      || `${environment.RUNNER_TEMP}/azylgo-release-private/live-auth.json`,
    environment,
    "The live auth state path",
  );
}

function e2eStatePath(environment = process.env) {
  return insideRunnerTemp(
    environment.AZYLGO_DOCUMENT_ANALYSIS_E2E_STATE_PATH
      || `${environment.RUNNER_TEMP}/azylgo-release-private/document-analysis.json`,
    environment,
    "The document-analysis state path",
  );
}

function evidencePath(kind, environment = process.env) {
  const explicit = kind === "run"
    ? environment.AZYLGO_DOCUMENT_ANALYSIS_E2E_EVIDENCE_PATH
    : environment.AZYLGO_DOCUMENT_ANALYSIS_CLEANUP_EVIDENCE_PATH;
  return insideRunnerTemp(
    explicit || `${environment.RUNNER_TEMP}/azylgo-release-evidence/document-analysis-${kind}.json`,
    environment,
    "The document-analysis evidence path",
  );
}

async function boundedFileJson(path, maxBytes, label) {
  const information = await stat(path);
  invariant(information.isFile() && information.size > 0 && information.size <= maxBytes, `${label} is invalid.`);
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch {
    throw new Error(`${label} contains invalid JSON.`);
  }
}

function assertLiveState(state) {
  invariant(
    state?.schemaVersion === 1
      && state?.kind === "azylgo-production-live-auth-private-state"
      && state?.release === "v1"
      && state?.flowPassed === true,
    "The verified live auth handoff is unavailable.",
  );
  normalizeBuildSha(state.buildSha);
  invariant(
    typeof state.email === "string"
      && /^[a-z0-9-]{16,128}@smoke\.auth\.azylgo\.pl$/i.test(state.email),
    "The synthetic live auth identity is invalid.",
  );
  invariant(
    typeof state.sessionCookie === "string"
      && /^__Secure-azylgo\.session_token=[^,;\s\u0000-\u001F\u007F]{1,4096}$/.test(state.sessionCookie),
    "The verified live auth session handoff is invalid.",
  );
  return state;
}

function assertPrivateState(state) {
  const phases = new Set([
    "prepared",
    "account-configured",
    "profile-created",
    "case-created",
    "document-uploaded",
    "analysis-dispatched",
    "analysis-terminal",
    "durable-verified",
    "verified",
  ]);
  invariant(
    state?.schemaVersion === 1
      && state?.kind === DOCUMENT_E2E_STATE_KIND
      && state?.release === "v1"
      && /^[a-f0-9]{32}$/.test(state?.marker || "")
      && phases.has(state?.phase),
    "The document-analysis private state is invalid.",
  );
  normalizeBuildSha(state.buildSha);
  for (const field of ["accountId", "profileId", "caseId", "documentId"]) {
    if (state[field] != null) invariant(ID_PATTERN.test(state[field]), `The document-analysis ${field} is invalid.`);
  }
  if (state.workflowToken != null) {
    invariant(WORKFLOW_TOKEN_PATTERN.test(state.workflowToken), "The document-analysis workflow token is invalid.");
  }
  if (state.sourceDigest != null) {
    invariant(PRIVATE_AI_DIGEST_PATTERN.test(state.sourceDigest), "The document-analysis source digest is invalid.");
  }
  if (state.sourceObjectKey != null) {
    invariant(
      state.profileId && state.caseId && state.documentId
        && state.sourceObjectKey === `case-documents/${state.profileId}/${state.caseId}/${state.documentId}`,
      "The document-analysis source object boundary is invalid.",
    );
  }
  if (state.extractedObjectKey != null) {
    invariant(
      state.documentId && state.workflowToken
        && state.extractedObjectKey === `private-ai-analysis/case/${state.documentId}/${state.workflowToken}/ocr.md`,
      "The document-analysis extracted object boundary is invalid.",
    );
  }
  return state;
}

async function readLiveState(environment = process.env) {
  return assertLiveState(await boundedFileJson(liveStatePath(environment), 32_768, "The live auth state file"));
}

async function readE2eState(environment = process.env, { optional = false } = {}) {
  const path = e2eStatePath(environment);
  try {
    return { state: assertPrivateState(await boundedFileJson(path, 32_768, "The document-analysis state file")), path };
  } catch (error) {
    if (optional && error?.code === "ENOENT") return null;
    throw error;
  }
}

async function persistPrivateState(state, path) {
  assertPrivateState(state);
  const temporary = `${path}.next`;
  await unlink(temporary).catch((error) => {
    if (error?.code !== "ENOENT") throw error;
  });
  await writeFile(temporary, JSON.stringify(state), { encoding: "utf8", mode: 0o600, flag: "wx" });
  await rename(temporary, path);
}

async function preparePrivateState(liveState, environment = process.env, entropy = randomBytes(16)) {
  assertLiveState(liveState);
  invariant(entropy instanceof Uint8Array && entropy.byteLength === 16, "The document-analysis marker entropy is invalid.");
  const state = {
    schemaVersion: 1,
    kind: DOCUMENT_E2E_STATE_KIND,
    release: "v1",
    buildSha: normalizeBuildSha(liveState.buildSha),
    marker: Buffer.from(entropy).toString("hex"),
    phase: "prepared",
    startedAt: new Date().toISOString(),
  };
  const path = e2eStatePath(environment);
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  await writeFile(path, JSON.stringify(state), { encoding: "utf8", mode: 0o600, flag: "wx" });
  return { state, path };
}

function markerValues(state) {
  assertPrivateState(state);
  return {
    profileName: `AZYLGO SYNTHETIC ${state.marker}`,
    caseTitle: `AZYLGO SYNTHETIC DOCUMENT ${state.marker}`,
    caseNumber: `SYN-${state.marker}`,
    filename: `azylgo-synthetic-${state.marker}.png`,
  };
}

async function boundedBytes(response, maxBytes, label) {
  const declared = Number(response.headers.get("content-length") || "0");
  invariant(!Number.isFinite(declared) || declared <= maxBytes, `${label} is oversized.`);
  if (!response.body) return Buffer.alloc(0);
  const reader = response.body.getReader();
  const chunks = [];
  let bytes = 0;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      invariant(bytes <= maxBytes, `${label} is oversized.`);
      chunks.push(Buffer.from(chunk.value));
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks);
}

async function boundedJson(response, maxBytes = MAX_JSON_BYTES, label = "The document-analysis response") {
  invariant(/application\/(?:json|problem\+json)/i.test(response.headers.get("content-type") || ""), `${label} is not JSON.`);
  const bytes = await boundedBytes(response, maxBytes, label);
  try {
    return JSON.parse(bytes.toString("utf8"));
  } catch {
    throw new Error(`${label} contains invalid JSON.`);
  }
}

function portalHeaders(cookie, { json = false } = {}) {
  invariant(
    typeof cookie === "string"
      && /^__Secure-azylgo\.session_token=[^,;\s\u0000-\u001F\u007F]{1,4096}$/.test(cookie),
    "The verified live auth session handoff is invalid.",
  );
  return {
    accept: json ? "application/json" : "*/*",
    "accept-language": "pl-PL,pl;q=0.9",
    "cache-control": "no-cache",
    cookie,
    origin: DOCUMENT_E2E_ORIGIN,
    "sec-fetch-site": "same-origin",
    "user-agent": "AzylGo production document-analysis verifier",
    ...(json ? { "content-type": "application/json" } : {}),
  };
}

async function portalFetch(fetchImpl, path, init = {}, timeoutMs = REQUEST_TIMEOUT_MS) {
  const url = new URL(path, DOCUMENT_E2E_ORIGIN);
  invariant(url.origin === DOCUMENT_E2E_ORIGIN, "The document-analysis request escaped the canonical origin.");
  return fetchImpl(url, {
    redirect: "manual",
    cache: "no-store",
    ...init,
    signal: AbortSignal.timeout(timeoutMs),
  });
}

async function portalJson(fetchImpl, liveState, path, { method = "GET", body, statuses = [200], timeoutMs } = {}) {
  const response = await portalFetch(fetchImpl, path, {
    method,
    headers: portalHeaders(liveState.sessionCookie, { json: body !== undefined }),
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  }, timeoutMs);
  const payload = await boundedJson(response);
  invariant(statuses.includes(response.status), `The document-analysis portal request returned HTTP ${response.status}.`);
  return payload;
}

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBytes = Buffer.from(type, "ascii");
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(crc32(Buffer.concat([typeBytes, data])));
  return Buffer.concat([length, typeBytes, data, checksum]);
}

const FONT = Object.freeze({
  " ": ["00000", "00000", "00000", "00000", "00000", "00000", "00000"],
  "-": ["00000", "00000", "00000", "11111", "00000", "00000", "00000"],
  A: ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
  B: ["11110", "10001", "10001", "11110", "10001", "10001", "11110"],
  C: ["01111", "10000", "10000", "10000", "10000", "10000", "01111"],
  D: ["11110", "10001", "10001", "10001", "10001", "10001", "11110"],
  E: ["11111", "10000", "10000", "11110", "10000", "10000", "11111"],
  F: ["11111", "10000", "10000", "11110", "10000", "10000", "10000"],
  G: ["01111", "10000", "10000", "10111", "10001", "10001", "01111"],
  H: ["10001", "10001", "10001", "11111", "10001", "10001", "10001"],
  I: ["11111", "00100", "00100", "00100", "00100", "00100", "11111"],
  J: ["00111", "00010", "00010", "00010", "10010", "10010", "01100"],
  K: ["10001", "10010", "10100", "11000", "10100", "10010", "10001"],
  L: ["10000", "10000", "10000", "10000", "10000", "10000", "11111"],
  M: ["10001", "11011", "10101", "10101", "10001", "10001", "10001"],
  N: ["10001", "11001", "10101", "10011", "10001", "10001", "10001"],
  O: ["01110", "10001", "10001", "10001", "10001", "10001", "01110"],
  P: ["11110", "10001", "10001", "11110", "10000", "10000", "10000"],
  Q: ["01110", "10001", "10001", "10001", "10101", "10010", "01101"],
  R: ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
  S: ["01111", "10000", "10000", "01110", "00001", "00001", "11110"],
  T: ["11111", "00100", "00100", "00100", "00100", "00100", "00100"],
  U: ["10001", "10001", "10001", "10001", "10001", "10001", "01110"],
  V: ["10001", "10001", "10001", "10001", "10001", "01010", "00100"],
  W: ["10001", "10001", "10001", "10101", "10101", "10101", "01010"],
  X: ["10001", "10001", "01010", "00100", "01010", "10001", "10001"],
  Y: ["10001", "10001", "01010", "00100", "00100", "00100", "00100"],
  Z: ["11111", "00001", "00010", "00100", "01000", "10000", "11111"],
  0: ["01110", "10001", "10011", "10101", "11001", "10001", "01110"],
  1: ["00100", "01100", "00100", "00100", "00100", "00100", "01110"],
  2: ["01110", "10001", "00001", "00010", "00100", "01000", "11111"],
  3: ["11110", "00001", "00001", "01110", "00001", "00001", "11110"],
  4: ["00010", "00110", "01010", "10010", "11111", "00010", "00010"],
  5: ["11111", "10000", "10000", "11110", "00001", "00001", "11110"],
  6: ["01110", "10000", "10000", "11110", "10001", "10001", "01110"],
  7: ["11111", "00001", "00010", "00100", "01000", "01000", "01000"],
  8: ["01110", "10001", "10001", "01110", "10001", "10001", "01110"],
  9: ["01110", "10001", "10001", "01111", "00001", "00001", "01110"],
});

export function createSyntheticDocumentPng() {
  const width = 1_600;
  const height = 420;
  const scale = 8;
  const lines = [
    "AZYLGO SYNTHETIC DOCUMENT",
    "RUNTIME HEALTH CHECK 2026",
    "NO REAL PERSONAL DATA",
  ];
  const pixels = Buffer.alloc((width * 3 + 1) * height, 0xff);
  for (let y = 0; y < height; y += 1) pixels[y * (width * 3 + 1)] = 0;
  const setBlack = (x, y) => {
    if (x < 0 || x >= width || y < 0 || y >= height) return;
    const offset = y * (width * 3 + 1) + 1 + x * 3;
    pixels[offset] = 0;
    pixels[offset + 1] = 0;
    pixels[offset + 2] = 0;
  };
  for (const [lineIndex, line] of lines.entries()) {
    const lineWidth = line.length * 6 * scale - scale;
    const startX = Math.floor((width - lineWidth) / 2);
    const startY = 56 + lineIndex * 120;
    for (const [characterIndex, character] of [...line].entries()) {
      const glyph = FONT[character];
      invariant(glyph, "The synthetic document font is incomplete.");
      for (let row = 0; row < glyph.length; row += 1) {
        for (let column = 0; column < glyph[row].length; column += 1) {
          if (glyph[row][column] !== "1") continue;
          for (let dy = 0; dy < scale; dy += 1) {
            for (let dx = 0; dx < scale; dx += 1) {
              setBlack(startX + (characterIndex * 6 + column) * scale + dx, startY + row * scale + dy);
            }
          }
        }
      }
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", header),
    pngChunk("IDAT", deflateSync(pixels, { level: 9 })),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
  invariant(png.length > 0 && png.length <= MAX_DOCUMENT_BYTES, "The synthetic document is outside the private-AI size boundary.");
  return png;
}

function sha256Digest(bytes) {
  return `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
}

function normalizeD1Parameter(value) {
  if (typeof value === "string") return value;
  if (typeof value === "boolean") return value ? "1" : "0";
  invariant(Number.isSafeInteger(value), "The document-analysis D1 parameter is invalid.");
  return String(value);
}

function normalizeD1Statement(statement) {
  invariant(statement && typeof statement === "object" && !Array.isArray(statement), "The document-analysis D1 statement is invalid.");
  invariant(typeof statement.sql === "string" && statement.sql.length > 0 && statement.sql.length <= 100_000, "The document-analysis D1 SQL is invalid.");
  const params = statement.params ?? [];
  invariant(Array.isArray(params) && params.length <= 100, "The document-analysis D1 parameters are invalid.");
  return { sql: statement.sql, params: params.map(normalizeD1Parameter) };
}

export function normalizeDocumentE2eD1Query(body) {
  invariant(body && typeof body === "object" && !Array.isArray(body), "The document-analysis D1 request is invalid.");
  if ("batch" in body) {
    invariant(Array.isArray(body.batch) && body.batch.length > 0 && body.batch.length <= 100, "The document-analysis D1 batch is invalid.");
    return { batch: body.batch.map(normalizeD1Statement) };
  }
  return normalizeD1Statement(body);
}

export function createDocumentE2eD1Query(environment = process.env, fetchImpl = fetch) {
  const accountId = String(environment.CLOUDFLARE_ACCOUNT_ID || "").trim();
  const databaseId = String(environment.CLOUDFLARE_D1_DATABASE_ID || "").trim();
  const token = String(environment.CLOUDFLARE_API_TOKEN || "").trim();
  invariant(/^[a-f0-9]{32}$/i.test(accountId), "The Cloudflare account ID is invalid.");
  invariant(/^[a-f0-9-]{32,64}$/i.test(databaseId), "The production D1 ID is invalid.");
  invariant(token.length >= 20 && token.length <= 2_048 && !/[\r\n\0]/.test(token), "The Cloudflare token is invalid.");
  const url = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/d1/database/${encodeURIComponent(databaseId)}/query`;
  return async (body) => {
    const response = await fetchImpl(url, {
      method: "POST",
      redirect: "error",
      headers: { accept: "application/json", authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(normalizeDocumentE2eD1Query(body)),
      signal: AbortSignal.timeout(60_000),
    });
    const payload = await boundedJson(response, 2 * 1024 * 1024, "The document-analysis D1 response");
    invariant(response.ok && payload?.success !== false, "The document-analysis D1 query failed.");
    invariant(Array.isArray(payload?.result) && payload.result.length > 0, "The document-analysis D1 result is invalid.");
    invariant(payload.result.every((entry) => entry?.success !== false), "The document-analysis D1 batch failed.");
    return payload.result;
  };
}

async function queryRows(queryD1, sql, params = []) {
  const result = await queryD1({ sql, params });
  invariant(result.length === 1 && Array.isArray(result[0]?.results), "The document-analysis D1 query shape is invalid.");
  return result[0].results;
}

function oneRow(rows, label) {
  invariant(rows.length === 1, `${label} did not return exactly one row.`);
  return rows[0];
}

function resultRows(result, index, label) {
  invariant(Array.isArray(result[index]?.results), `${label} result is invalid.`);
  return result[index].results;
}

async function readDurableSnapshot(queryD1, documentId) {
  const result = await queryD1({ batch: [
    {
      sql: `SELECT id, case_id, profile_id, object_key, original_filename, content_type, size_bytes,
        digest, object_version, uploaded_by_account_id FROM case_documents WHERE id = ? AND deleted_at IS NULL`,
      params: [documentId],
    },
    {
      sql: `SELECT document_id, case_id, status, provider, requested_by_account_id, extracted_object_key,
        extracted_object_version, extracted_digest, failure_reason, analyzed_at
        FROM case_document_analyses WHERE document_id = ?`,
      params: [documentId],
    },
    {
      sql: `SELECT kind, document_id, workflow_token, operation, attempt_number, job_id, attempt_id,
        manifest_id, input_digest, result_digest, source_digest, source_version_id,
        extracted_object_key, extracted_object_version, extracted_digest, ack_started_at,
        ack_attempts, ack_last_error, ack_terminal_at, ack_terminal_code, acked_at
        FROM private_ai_analysis_receipts WHERE kind = 'case' AND document_id = ? ORDER BY operation`,
      params: [documentId],
    },
    {
      sql: `SELECT kind, document_id, workflow_token, operation, attempt_number, job_id, attempt_id,
        manifest_id, input_digest, source_digest, source_version_id, status, error_code
        FROM private_ai_analysis_attempts WHERE kind = 'case' AND document_id = ? ORDER BY operation, attempt_number`,
      params: [documentId],
    },
    {
      sql: `SELECT object_key, workflow_token, reason, status, attempts FROM private_ai_r2_cleanup_outbox
        WHERE kind = 'case' AND document_id = ? ORDER BY object_key`,
      params: [documentId],
    },
  ] });
  invariant(result.length === 5, "The document-analysis D1 snapshot is incomplete.");
  return {
    document: oneRow(resultRows(result, 0, "The source document"), "The source document"),
    analysis: oneRow(resultRows(result, 1, "The document analysis"), "The document analysis"),
    receipts: resultRows(result, 2, "The durable receipts"),
    attempts: resultRows(result, 3, "The runtime attempts"),
    cleanup: resultRows(result, 4, "The R2 cleanup outbox"),
  };
}

function validateDurableSnapshot(snapshot, state, sourceBytes, extractedBytes) {
  const { document, analysis, receipts, attempts, cleanup } = snapshot;
  invariant(document.id === state.documentId && document.case_id === state.caseId && document.profile_id === state.profileId, "The source document identity is invalid.");
  invariant(document.uploaded_by_account_id === state.accountId, "The source document account boundary is invalid.");
  invariant(document.object_key === `case-documents/${state.profileId}/${state.caseId}/${state.documentId}`, "The source document R2 key is invalid.");
  invariant(document.original_filename === markerValues(state).filename && document.content_type === "image/png", "The source document metadata is invalid.");
  invariant(Number(document.size_bytes) === sourceBytes.length && document.digest === sha256Digest(sourceBytes), "The source document digest is invalid.");
  invariant(typeof document.object_version === "string" && document.object_version.length >= 1 && document.object_version.length <= 256, "The source document R2 version is invalid.");

  invariant(analysis.document_id === state.documentId && analysis.case_id === state.caseId, "The analysis identity is invalid.");
  invariant(analysis.status === "needs_review" && analysis.provider === "azylgo-private-ai-eu", "The analysis did not reach its safe terminal state.");
  invariant(analysis.requested_by_account_id === state.accountId && analysis.analyzed_at, "The analysis authorization state is invalid.");
  invariant(analysis.extracted_object_key === `private-ai-analysis/case/${state.documentId}/${state.workflowToken}/ocr.md`, "The extracted result R2 key is invalid.");
  invariant(typeof analysis.extracted_object_version === "string" && analysis.extracted_object_version.length >= 1 && analysis.extracted_object_version.length <= 256, "The extracted result R2 version is invalid.");
  invariant(analysis.extracted_digest === sha256Digest(extractedBytes), "The extracted result digest is invalid.");
  invariant(!analysis.failure_reason, "The successful analysis retained a failure reason.");

  invariant(receipts.length === 2, "The analysis did not publish exactly two durable receipts.");
  invariant(JSON.stringify(receipts.map((row) => row.operation).sort()) === JSON.stringify(["extract-facts", "ocr-layout"]), "The durable receipt operations are invalid.");
  for (const receipt of receipts) {
    invariant(
      receipt.kind === "case"
        && receipt.document_id === state.documentId
        && receipt.workflow_token === state.workflowToken
        && Number.isSafeInteger(Number(receipt.attempt_number))
        && Number(receipt.attempt_number) >= 1
        && Number(receipt.attempt_number) <= 3,
      "A durable receipt identity is invalid.",
    );
    invariant(
      PRIVATE_AI_DIGEST_PATTERN.test(receipt.input_digest)
        && PRIVATE_AI_DIGEST_PATTERN.test(receipt.result_digest)
        && PRIVATE_AI_DIGEST_PATTERN.test(receipt.source_digest)
        && typeof receipt.source_version_id === "string"
        && receipt.source_version_id.length >= 1
        && receipt.source_version_id.length <= 256,
      "A durable receipt artifact identity is invalid.",
    );
    invariant(
      receipt.extracted_object_key === analysis.extracted_object_key
        && receipt.extracted_object_version === analysis.extracted_object_version
        && receipt.extracted_digest === analysis.extracted_digest,
      "A durable receipt does not bind the extracted artifact.",
    );
    invariant(
      receipt.ack_started_at
        && Number(receipt.ack_attempts) >= 1
        && !receipt.ack_last_error
        && !receipt.ack_terminal_at
        && !receipt.ack_terminal_code
        && receipt.acked_at,
      "A durable runtime result was not acknowledged successfully.",
    );
  }

  invariant(attempts.length >= 2 && attempts.length <= 6, "The runtime attempt count is invalid.");
  for (const operation of ["ocr-layout", "extract-facts"]) {
    const operationAttempts = attempts.filter((row) => row.operation === operation);
    const published = operationAttempts.filter((row) => row.status === "published");
    invariant(operationAttempts.length >= 1 && operationAttempts.length <= 3 && published.length === 1, "The runtime attempt terminal state is invalid.");
    invariant(operationAttempts.every((row) => ["retryable_terminal", "published"].includes(row.status)), "The runtime attempt set contains an unsafe state.");
    const receipt = receipts.find((row) => row.operation === operation);
    invariant(receipt && published[0].job_id === receipt.job_id && published[0].attempt_id === receipt.attempt_id, "The published runtime attempt is not bound to its receipt.");
  }
  invariant(cleanup.every((row) => row.status === "done"), "The analysis left a pending R2 cleanup intent.");
  return snapshot;
}

function terminalPortalDocument(payload, state) {
  const documents = Array.isArray(payload?.documents) ? payload.documents : [];
  const matches = documents.filter((document) => document?.id === state.documentId);
  invariant(matches.length === 1, "The portal lost the synthetic document during analysis.");
  const analysis = matches[0]?.analysis;
  invariant(analysis && typeof analysis.status === "string", "The portal analysis state is missing.");
  if (["failed", "unavailable"].includes(analysis.status)) throw new Error("The production document analysis reached a failure terminal state.");
  if (analysis.status === "needs_review" && analysis.extractedTextAvailable === true) return matches[0];
  invariant(["pending", "processing"].includes(analysis.status), "The portal analysis returned an unknown state.");
  return null;
}

async function waitForPortalTerminal({ fetchImpl, liveState, state, sleepImpl, nowMs, deadlineMs, pollIntervalMs }) {
  while (nowMs() <= deadlineMs) {
    const payload = await portalJson(fetchImpl, liveState, `/api/portal/case?caseId=${encodeURIComponent(state.caseId)}`);
    const terminal = terminalPortalDocument(payload, state);
    if (terminal) return terminal;
    await sleepImpl(pollIntervalMs);
  }
  throw new Error("The production document analysis did not reach a terminal state before its deadline.");
}

async function waitForAcknowledgements({ queryD1, state, sourceBytes, extractedBytes, sleepImpl, nowMs, deadlineMs, pollIntervalMs }) {
  while (nowMs() <= deadlineMs) {
    const snapshot = await readDurableSnapshot(queryD1, state.documentId);
    if (snapshot.receipts.some((row) => row.ack_terminal_at || row.ack_terminal_code)) {
      throw new Error("A runtime result acknowledgement reached a terminal failure.");
    }
    if (snapshot.receipts.length === 2 && snapshot.receipts.every((row) => row.acked_at)) {
      return validateDurableSnapshot(snapshot, state, sourceBytes, extractedBytes);
    }
    await sleepImpl(pollIntervalMs);
  }
  throw new Error("The runtime result acknowledgements did not complete before their deadline.");
}

async function configuredAccount(queryD1, liveState) {
  const rows = await queryRows(queryD1, `SELECT a.id, a.auth_user_id,
      (SELECT COUNT(*) FROM account_roles r WHERE r.account_id = a.id AND r.source = 'self' AND r.role = 'lawyer') AS lawyer_roles,
      (SELECT COUNT(*) FROM v118_account_preferences p WHERE p.account_id = a.id AND p.preferred_locale = 'pl') AS locale_rows,
      (SELECT COUNT(*) FROM v118_representative_configurations c WHERE c.account_id = a.id
        AND c.profile_kind = 'lawyer' AND c.verification_status = 'self_declared') AS representative_rows
    FROM accounts a JOIN "user" u ON u.id = a.auth_user_id
    WHERE u.email = ? COLLATE NOCASE AND a.email = ? COLLATE NOCASE`, [liveState.email, liveState.email]);
  const row = oneRow(rows, "The synthetic configured account");
  invariant(ID_PATTERN.test(row.id) && Number(row.lawyer_roles) === 1 && Number(row.locale_rows) === 1 && Number(row.representative_rows) === 1, "The synthetic account was not onboarded exactly.");
  return row;
}

export async function runProductionDocumentAnalysisE2E({
  liveState,
  state,
  persistState = async () => {},
  fetchImpl = fetch,
  queryD1,
  getR2Object,
  sleepImpl = (milliseconds) => new Promise((resolvePromise) => setTimeout(resolvePromise, milliseconds)),
  nowMs = () => Date.now(),
  timeoutMs = DEFAULT_E2E_TIMEOUT_MS,
  pollIntervalMs = DEFAULT_POLL_INTERVAL_MS,
}) {
  assertLiveState(liveState);
  assertPrivateState(state);
  invariant(state.buildSha === normalizeBuildSha(liveState.buildSha), "The document-analysis and live-auth builds differ.");
  invariant(typeof persistState === "function" && typeof fetchImpl === "function" && typeof queryD1 === "function" && typeof getR2Object === "function", "The document-analysis verifier bindings are unavailable.");
  timeoutMs = boundedInteger(timeoutMs, DEFAULT_E2E_TIMEOUT_MS, 60_000, 30 * 60_000, "The document-analysis deadline");
  pollIntervalMs = boundedInteger(pollIntervalMs, DEFAULT_POLL_INTERVAL_MS, 100, 30_000, "The document-analysis polling interval");
  const deadlineMs = nowMs() + timeoutMs;
  const values = markerValues(state);

  const configured = await portalJson(fetchImpl, liveState, "/api/portal/onboarding", {
    method: "POST",
    body: { action: "configure_account", role: "lawyer", helperKind: "lawyer", locale: "pl" },
  });
  invariant(configured?.configured === true && configured?.role === "lawyer" && configured?.helperKind === "lawyer" && configured?.locale === "pl", "The synthetic account onboarding response is invalid.");
  const account = await configuredAccount(queryD1, liveState);
  state.accountId = account.id;
  state.phase = "account-configured";
  await persistState(state);

  const profileDashboard = await portalJson(fetchImpl, liveState, "/api/portal", {
    method: "POST",
    body: {
      action: "create_profile",
      fullName: values.profileName,
      birthDate: "2000-01-01",
      nationality: "SYNTHETIC",
      identifierKind: "NONE",
      identifierValue: "",
      currentLocation: "at_liberty",
      protectionStatus: "not_in_procedure",
    },
  });
  invariant(profileDashboard?.account?.mode === "helper" && profileDashboard?.account?.emailVerified === true, "The synthetic helper workspace is unavailable.");
  const profiles = (Array.isArray(profileDashboard?.profiles) ? profileDashboard.profiles : []).filter((profile) => profile?.fullName === values.profileName);
  state.profileId = oneRow(profiles, "The synthetic profile").id;
  invariant(ID_PATTERN.test(state.profileId), "The synthetic profile ID is invalid.");
  state.phase = "profile-created";
  await persistState(state);

  const caseDashboard = await portalJson(fetchImpl, liveState, "/api/portal", {
    method: "POST",
    body: {
      action: "create_case",
      profileId: state.profileId,
      caseType: "other",
      title: values.caseTitle,
      priority: "low",
      deadlineDate: "",
      deadlineBasis: "",
      institution: "",
      caseNumber: values.caseNumber,
      summary: "SYNTHETIC RELEASE HEALTH CHECK",
    },
  });
  const caseProfiles = (Array.isArray(caseDashboard?.profiles) ? caseDashboard.profiles : []).filter((profile) => profile?.id === state.profileId);
  const profile = oneRow(caseProfiles, "The synthetic case profile");
  const cases = (Array.isArray(profile?.cases) ? profile.cases : []).filter((item) => item?.title === values.caseTitle && item?.caseNumber === values.caseNumber);
  state.caseId = oneRow(cases, "The synthetic case").id;
  invariant(ID_PATTERN.test(state.caseId), "The synthetic case ID is invalid.");
  state.phase = "case-created";
  await persistState(state);

  const sourceBytes = createSyntheticDocumentPng();
  state.sourceDigest = sha256Digest(sourceBytes);
  const form = new FormData();
  form.set("caseId", state.caseId);
  form.set("category", "letter");
  form.set("note", `SYNTHETIC ${state.marker}`);
  form.set("requirementId", "");
  form.set("document", new File([sourceBytes], values.filename, { type: "image/png" }));
  const uploadResponse = await portalFetch(fetchImpl, "/api/portal/case/document", {
    method: "POST",
    headers: portalHeaders(liveState.sessionCookie),
    body: form,
  });
  const upload = await boundedJson(uploadResponse);
  invariant(uploadResponse.status === 200, `The synthetic document upload returned HTTP ${uploadResponse.status}.`);
  const uploaded = (Array.isArray(upload?.documents) ? upload.documents : []).filter((document) => document?.originalFilename === values.filename);
  const uploadedDocument = oneRow(uploaded, "The synthetic uploaded document");
  invariant(uploadedDocument.contentType === "image/png" && Number(uploadedDocument.sizeBytes) === sourceBytes.length, "The synthetic uploaded document metadata is invalid.");
  state.documentId = uploadedDocument.id;
  invariant(ID_PATTERN.test(state.documentId), "The synthetic document ID is invalid.");
  state.sourceObjectKey = `case-documents/${state.profileId}/${state.caseId}/${state.documentId}`;
  state.phase = "document-uploaded";
  await persistState(state);

  const sourceDownload = await portalFetch(fetchImpl, `/api/portal/case/document?documentId=${encodeURIComponent(state.documentId)}`, {
    method: "GET",
    headers: portalHeaders(liveState.sessionCookie),
  });
  invariant(sourceDownload.status === 200 && /^image\/png(?:;|$)/i.test(sourceDownload.headers.get("content-type") || ""), "The source document download failed.");
  const sourceRoundtrip = await boundedBytes(sourceDownload, MAX_DOCUMENT_BYTES, "The source document download");
  invariant(sourceRoundtrip.equals(sourceBytes), "The source document download did not match the uploaded bytes.");

  const dispatched = await portalJson(fetchImpl, liveState, "/api/portal/case/document/analysis", {
    method: "POST",
    body: { documentId: state.documentId },
    statuses: [202],
  });
  invariant(WORKFLOW_TOKEN_PATTERN.test(dispatched?.operationId || ""), "The private analysis operation ID is invalid.");
  state.workflowToken = dispatched.operationId;
  state.phase = "analysis-dispatched";
  await persistState(state);

  await waitForPortalTerminal({ fetchImpl, liveState, state, sleepImpl, nowMs, deadlineMs, pollIntervalMs });
  state.phase = "analysis-terminal";
  await persistState(state);

  const extractedResponse = await portalFetch(fetchImpl, `/api/portal/case/document/analysis?documentId=${encodeURIComponent(state.documentId)}`, {
    method: "GET",
    headers: portalHeaders(liveState.sessionCookie),
  });
  invariant(extractedResponse.status === 200 && /^text\/markdown(?:;|$)/i.test(extractedResponse.headers.get("content-type") || ""), "The extracted result download failed.");
  invariant(/private|no-store/i.test(extractedResponse.headers.get("cache-control") || ""), "The extracted result cache boundary is invalid.");
  const extractedBytes = await boundedBytes(extractedResponse, MAX_EXTRACTED_BYTES, "The extracted result");
  const extractedText = extractedBytes.toString("utf8");
  invariant(extractedText === extractedText.trim() && extractedText.length >= 6, "The extracted result is empty or non-canonical.");
  invariant(/AZYLGO|SYNTHETIC/i.test(extractedText), "The extracted result is not grounded in the synthetic document.");

  const snapshot = await waitForAcknowledgements({ queryD1, state, sourceBytes, extractedBytes, sleepImpl, nowMs, deadlineMs, pollIntervalMs });
  state.extractedObjectKey = snapshot.analysis.extracted_object_key;
  state.phase = "durable-verified";
  await persistState(state);

  const sourceR2 = await getR2Object(snapshot.document.object_key);
  const extractedR2 = await getR2Object(snapshot.analysis.extracted_object_key);
  invariant(sourceR2?.equals(sourceBytes), "The production R2 source object did not match the uploaded document.");
  invariant(extractedR2?.equals(extractedBytes), "The production R2 extracted object did not match the portal download.");

  const evidence = {
    schemaVersion: 1,
    kind: DOCUMENT_E2E_EVIDENCE_KIND,
    result: "pass",
    release: "v1",
    buildSha: state.buildSha,
    origin: DOCUMENT_E2E_ORIGIN,
    scope: "live-production-portal-to-private-ai-document-analysis",
    checks: [...DOCUMENT_E2E_CHECKS],
    source: { contentType: "image/png", maximumBytes: MAX_DOCUMENT_BYTES, withinLimit: true },
    terminalState: "needs_review",
    durableReceiptCount: snapshot.receipts.length,
    acknowledgedReceiptCount: snapshot.receipts.filter((row) => row.acked_at).length,
    productionBoundary: {
      syntheticDataOnly: true,
      realPiiUsed: false,
      responseBodiesRecorded: false,
      secretsOrTokensRecorded: false,
      cleanupRequired: true,
    },
  };
  assertProductionDocumentAnalysisEvidence(evidence, { buildSha: state.buildSha });
  state.phase = "verified";
  await persistState(state);
  return evidence;
}

export function assertProductionDocumentAnalysisEvidence(evidence, { buildSha, release = "v1" } = {}) {
  invariant(evidence?.schemaVersion === 1 && evidence?.kind === DOCUMENT_E2E_EVIDENCE_KIND, "Document-analysis evidence schema is invalid.");
  invariant(evidence?.result === "pass" && evidence?.release === release, "Document-analysis evidence did not pass.");
  invariant(evidence?.buildSha === normalizeBuildSha(buildSha) && evidence?.origin === DOCUMENT_E2E_ORIGIN, "Document-analysis evidence identity is invalid.");
  invariant(JSON.stringify(evidence?.checks) === JSON.stringify(DOCUMENT_E2E_CHECKS), "Document-analysis evidence checks are incomplete.");
  invariant(evidence?.source?.contentType === "image/png" && evidence?.source?.maximumBytes === MAX_DOCUMENT_BYTES && evidence?.source?.withinLimit === true, "Document-analysis source evidence is invalid.");
  invariant(evidence?.terminalState === "needs_review" && evidence?.durableReceiptCount === 2 && evidence?.acknowledgedReceiptCount === 2, "Document-analysis durable state evidence is invalid.");
  invariant(
    evidence?.productionBoundary?.syntheticDataOnly === true
      && evidence?.productionBoundary?.realPiiUsed === false
      && evidence?.productionBoundary?.responseBodiesRecorded === false
      && evidence?.productionBoundary?.secretsOrTokensRecorded === false
      && evidence?.productionBoundary?.cleanupRequired === true,
    "Document-analysis production boundary is invalid.",
  );
  invariant(!/@|cookie|password|token["':=]|objectKey|documentId|profileId|caseId|extractedText/i.test(JSON.stringify(evidence)), "Document-analysis evidence contains a forbidden value.");
  return true;
}

async function cloudflareApi(environment, path, { method = "GET", body, fetchImpl = fetch } = {}) {
  const accountId = String(environment.CLOUDFLARE_ACCOUNT_ID || "").trim();
  const token = String(environment.CLOUDFLARE_API_TOKEN || "").trim();
  invariant(/^[a-f0-9]{32}$/i.test(accountId), "The Cloudflare account ID is invalid.");
  invariant(token.length >= 20 && token.length <= 2_048 && !/[\r\n\0]/.test(token), "The Cloudflare token is invalid.");
  const response = await fetchImpl(`https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}${path}`, {
    method,
    redirect: "error",
    headers: { accept: "application/json", authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(60_000),
  });
  const payload = await boundedJson(response, 2 * 1024 * 1024, "The Cloudflare workflow response");
  invariant(response.ok && payload?.success === true, "The Cloudflare workflow operation failed.");
  return payload.result;
}

export function createWorkflowControl(environment = process.env, fetchImpl = fetch) {
  const base = `/workflows/${encodeURIComponent(DOCUMENT_E2E_WORKFLOW_NAME)}/instances`;
  return {
    status: async (token) => {
      invariant(WORKFLOW_TOKEN_PATTERN.test(token), "The workflow cleanup token is invalid.");
      const result = await cloudflareApi(environment, `${base}/${encodeURIComponent(token)}`, { fetchImpl });
      invariant(result && typeof result.status === "string", "The Cloudflare workflow status is invalid.");
      return result.status;
    },
    terminate: async (token) => {
      invariant(WORKFLOW_TOKEN_PATTERN.test(token), "The workflow cleanup token is invalid.");
      await cloudflareApi(environment, `${base}/${encodeURIComponent(token)}/status`, {
        method: "PATCH",
        body: { status: "terminate" },
        fetchImpl,
      });
    },
  };
}

const CHILD_ENVIRONMENT_KEYS_TO_STRIP = Object.freeze([
  "AZYLGO_RELEASE_SMOKE_SECRET",
  "AZYLGO_RELEASE_SMOKE_RECIPIENT",
  "CLOUDFLARE_API_KEY",
  "CLOUDFLARE_EMAIL",
  "CLOUDFLARE_DEPLOY_API_TOKEN",
  "CLOUDFLARE_EMAIL_SENDING_API_EMAIL",
  "CLOUDFLARE_EMAIL_SENDING_GLOBAL_API_KEY",
  "CLOUDFLARE_EMAIL_SENDING_API_TOKEN",
  "CLOUDFLARE_ZONE_API_TOKEN",
  "PRIMARY_TOKEN",
  "LEGACY_TOKEN",
  "ZONE_SECURITY_TOKEN",
  "EMAIL_SENDING_TOKEN",
  "EMAIL_SENDING_API_EMAIL",
  "EMAIL_SENDING_GLOBAL_API_KEY",
]);

export function documentE2eR2ChildEnvironment(environment = process.env) {
  const child = { ...environment };
  for (const name of CHILD_ENVIRONMENT_KEYS_TO_STRIP) delete child[name];
  return child;
}

function runChild(command, args, environment, maxBytes = 16_384) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(command, args, { cwd: process.cwd(), env: environment, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    let bytes = 0;
    let timedOut = false;
    const chunks = [];
    const collect = (chunk) => {
      bytes += chunk.byteLength;
      if (bytes <= maxBytes) chunks.push(chunk);
    };
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, CHILD_TIMEOUT_MS);
    child.stdout.on("data", collect);
    child.stderr.on("data", collect);
    child.once("error", (error) => {
      clearTimeout(timer);
      rejectPromise(error);
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      if (timedOut) return rejectPromise(new Error("The document-analysis R2 command timed out."));
      resolvePromise({ code: Number(code), oversized: bytes > maxBytes, output: Buffer.concat(chunks).toString("utf8") });
    });
  });
}

function r2Missing(result) {
  if (result.code === 0 || result.oversized) return false;
  return String(result.output || "")
    .replace(/\u001B\[[0-?]*[ -\/]*[@-~]/g, "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .some((line) => /^(?:[x✘]\s*)?(?:\[ERROR\]\s*)?The specified key does not exist\.$/i.test(line));
}

function validateR2Key(key) {
  invariant(
    typeof key === "string"
      && key.length >= 16
      && key.length <= 512
      && !key.startsWith("/")
      && !key.includes("..")
      && !/[\r\n\0]/.test(key),
    "The document-analysis R2 key is invalid.",
  );
  return key;
}

function createR2Operations(environment = process.env) {
  const bucket = String(environment.CLOUDFLARE_R2_BUCKET_NAME || "").trim();
  invariant(bucket === "azylgo-documents", "The document-analysis R2 bucket is invalid.");
  const npx = process.platform === "win32" ? "npx.cmd" : "npx";
  const childEnvironment = documentE2eR2ChildEnvironment(environment);
  const command = async (action, key, file) => {
    validateR2Key(key);
    const args = ["--no-install", "wrangler", "r2", "object", action, `${bucket}/${key}`, "--remote", "--jurisdiction", "eu", "--config", "dist/server/wrangler.json"];
    if (file && action === "get") args.push("--file", file);
    if (action === "delete") args.push("--force");
    return runChild(npx, args, childEnvironment);
  };
  return {
    get: async (key) => {
      const suffix = createHash("sha256").update(key).digest("hex").slice(0, 24);
      const file = insideRunnerTemp(`${environment.RUNNER_TEMP}/azylgo-release-private/r2-document-${suffix}`, environment, "The document-analysis R2 download path");
      await mkdir(dirname(file), { recursive: true, mode: 0o700 });
      await unlink(file).catch((error) => { if (error?.code !== "ENOENT") throw error; });
      const result = await command("get", key, file);
      if (r2Missing(result)) return null;
      invariant(result.code === 0 && !result.oversized, "The document-analysis R2 object could not be read.");
      const information = await stat(file);
      invariant(information.isFile() && information.size > 0 && information.size <= MAX_DOCUMENT_BYTES, "The document-analysis R2 object is invalid.");
      const bytes = await readFile(file);
      await unlink(file);
      return bytes;
    },
    delete: async (key) => {
      const result = await command("delete", key);
      invariant((result.code === 0 || r2Missing(result)) && !result.oversized, "The document-analysis R2 object could not be deleted.");
    },
  };
}

async function discoverCleanupState(queryD1, liveState, state) {
  const values = markerValues(state);
  const accountRows = await queryRows(queryD1, `SELECT a.id FROM accounts a JOIN "user" u ON u.id = a.auth_user_id
    WHERE u.email = ? COLLATE NOCASE AND a.email = ? COLLATE NOCASE`, [liveState.email, liveState.email]);
  invariant(accountRows.length <= 1, "Cleanup found multiple synthetic portal accounts.");
  if (accountRows.length === 0) return { account: null, profile: null, portalCase: null, document: null, analysis: null, receipts: [], outbox: [] };
  const account = accountRows[0];
  invariant(ID_PATTERN.test(account.id) && (!state.accountId || state.accountId === account.id), "Cleanup resolved the wrong synthetic account.");

  const profiles = await queryRows(queryD1, `SELECT id FROM person_profiles
    WHERE created_by_account_id = ? AND full_name = ? AND deleted_at IS NULL`, [account.id, values.profileName]);
  invariant(profiles.length <= 1, "Cleanup found multiple synthetic profiles.");
  const profile = profiles[0] ?? null;
  if (!profile) return { account, profile: null, portalCase: null, document: null, analysis: null, receipts: [], outbox: [] };
  invariant(ID_PATTERN.test(profile.id) && (!state.profileId || state.profileId === profile.id), "Cleanup resolved the wrong synthetic profile.");

  const cases = await queryRows(queryD1, `SELECT id FROM portal_cases
    WHERE profile_id = ? AND created_by_account_id = ? AND title = ? AND case_number = ?`,
  [profile.id, account.id, values.caseTitle, values.caseNumber]);
  invariant(cases.length <= 1, "Cleanup found multiple synthetic cases.");
  const portalCase = cases[0] ?? null;
  if (!portalCase) return { account, profile, portalCase: null, document: null, analysis: null, receipts: [], outbox: [] };
  invariant(ID_PATTERN.test(portalCase.id) && (!state.caseId || state.caseId === portalCase.id), "Cleanup resolved the wrong synthetic case.");

  const documents = await queryRows(queryD1, `SELECT id, object_key FROM case_documents
    WHERE case_id = ? AND profile_id = ? AND uploaded_by_account_id = ? AND original_filename = ?`,
  [portalCase.id, profile.id, account.id, values.filename]);
  invariant(documents.length <= 1, "Cleanup found multiple synthetic documents.");
  const document = documents[0] ?? null;
  if (!document) return { account, profile, portalCase, document: null, analysis: null, receipts: [], outbox: [] };
  invariant(ID_PATTERN.test(document.id) && (!state.documentId || state.documentId === document.id), "Cleanup resolved the wrong synthetic document.");
  invariant(document.object_key === `case-documents/${profile.id}/${portalCase.id}/${document.id}`, "Cleanup resolved an unsafe source object key.");

  const [analysisRows, receipts, outbox] = await Promise.all([
    queryRows(queryD1, `SELECT status, provider, extracted_object_key FROM case_document_analyses WHERE document_id = ? AND case_id = ?`, [document.id, portalCase.id]),
    queryRows(queryD1, `SELECT workflow_token, extracted_object_key FROM private_ai_analysis_receipts WHERE kind = 'case' AND document_id = ?`, [document.id]),
    queryRows(queryD1, `SELECT object_key, workflow_token FROM private_ai_r2_cleanup_outbox WHERE kind = 'case' AND document_id = ?`, [document.id]),
  ]);
  invariant(analysisRows.length <= 1 && receipts.length <= 2 && outbox.length <= 8, "Cleanup found an invalid analysis state.");
  return { account, profile, portalCase, document, analysis: analysisRows[0] ?? null, receipts, outbox };
}

function workflowTokenFromDiscovery(discovery, state) {
  const candidates = new Set();
  if (state.workflowToken) candidates.add(state.workflowToken);
  const provider = String(discovery.analysis?.provider || "");
  const match = /^private-ai:(?:pending|ocr|publishing):(pai_[a-f0-9]{32})$/.exec(provider);
  if (match) candidates.add(match[1]);
  for (const row of [...discovery.receipts, ...discovery.outbox]) {
    if (row.workflow_token) candidates.add(row.workflow_token);
  }
  invariant(candidates.size <= 1 && [...candidates].every((value) => WORKFLOW_TOKEN_PATTERN.test(value)), "Cleanup found conflicting workflow tokens.");
  return [...candidates][0] ?? null;
}

export async function quiesceDocumentAnalysisWorkflow({ discovery, state, queryD1, workflowControl, sleepImpl, nowMs, deadlineMs, pollIntervalMs }) {
  const token = workflowTokenFromDiscovery(discovery, state);
  if (!token) {
    invariant(!discovery.analysis || discovery.analysis.status !== "processing", "An active document workflow cannot be cleaned safely.");
    return { inspected: false, terminated: false, terminalStatus: "not-created" };
  }
  invariant(workflowControl && typeof workflowControl.status === "function" && typeof workflowControl.terminate === "function", "The document workflow cleanup control is unavailable.");
  let status = await workflowControl.status(token);
  invariant(ACTIVE_WORKFLOW_STATUSES.has(status) || TERMINAL_WORKFLOW_STATUSES.has(status), "The document workflow returned an unknown cleanup status.");
  let terminated = false;
  if (ACTIVE_WORKFLOW_STATUSES.has(status) && state.phase !== "verified") {
    await workflowControl.terminate(token);
    terminated = true;
  }
  let stableTerminal = 0;
  let prior = "";
  while (nowMs() <= deadlineMs && stableTerminal < 2) {
    status = await workflowControl.status(token);
    if (TERMINAL_WORKFLOW_STATUSES.has(status)) {
      stableTerminal = status === prior ? stableTerminal + 1 : 1;
      prior = status;
    } else {
      invariant(ACTIVE_WORKFLOW_STATUSES.has(status), "The document workflow returned an unknown cleanup status.");
      stableTerminal = 0;
      prior = status;
    }
    if (stableTerminal < 2) await sleepImpl(pollIntervalMs);
  }
  invariant(stableTerminal >= 2, "The document workflow did not become terminal before cleanup.");
  if (terminated && discovery.analysis?.status === "processing") {
    const result = await queryD1({
      sql: `UPDATE case_document_analyses SET status = 'unavailable', failure_reason = 'private-ai:PRIVATE_AI_RELEASE_SMOKE_TERMINATED', updated_at = CURRENT_TIMESTAMP
        WHERE document_id = ? AND case_id = ? AND status = 'processing' AND provider = ?`,
      params: [discovery.document.id, discovery.portalCase.id, discovery.analysis.provider],
    });
    invariant(result.length === 1, "The terminated document workflow could not be fenced.");
  }
  return { inspected: true, terminated, terminalStatus: status };
}

function cleanupObjectKeys(discovery, state) {
  const keys = new Set();
  if (state.sourceObjectKey) keys.add(state.sourceObjectKey);
  if (state.extractedObjectKey) keys.add(state.extractedObjectKey);
  if (discovery.document?.object_key) keys.add(discovery.document.object_key);
  if (discovery.analysis?.extracted_object_key) keys.add(discovery.analysis.extracted_object_key);
  for (const row of discovery.receipts) if (row.extracted_object_key) keys.add(row.extracted_object_key);
  for (const row of discovery.outbox) if (row.object_key) keys.add(row.object_key);
  const token = workflowTokenFromDiscovery(discovery, state);
  for (const key of keys) {
    validateR2Key(key);
    const profileId = discovery.profile?.id ?? state.profileId;
    const caseId = discovery.portalCase?.id ?? state.caseId;
    const documentId = discovery.document?.id ?? state.documentId;
    const source = profileId && caseId && documentId
      && key === `case-documents/${profileId}/${caseId}/${documentId}`;
    const extracted = documentId && token
      && key === `private-ai-analysis/case/${documentId}/${token}/ocr.md`;
    invariant(source || extracted, "Cleanup refused an object outside the exact synthetic document boundary.");
  }
  return [...keys].sort();
}

function guardStatement(conditions, params, label) {
  invariant(conditions.length > 0 && params.length <= 100, `The document-analysis ${label} guard is invalid.`);
  return {
    sql: `SELECT json_extract(CASE WHEN (${conditions.join(" AND ")}) THEN '{}' ELSE 'azylgo-document-analysis-${label}-failed' END, '$') AS guard`,
    params,
  };
}

function cleanupBatch(discovery, state) {
  const values = markerValues(state);
  const { account, profile, portalCase, document } = discovery;
  invariant(account, "The synthetic portal account disappeared before scoped cleanup.");
  const conditions = [
    `(SELECT COUNT(*) FROM accounts WHERE id = ?) = 1`,
    `(SELECT COUNT(*) FROM person_profiles WHERE created_by_account_id = ? AND full_name = ?) = CAST(? AS INTEGER)`,
  ];
  const params = [account.id, account.id, values.profileName, profile ? 1 : 0];
  if (profile) {
    conditions.push(`(SELECT COUNT(*) FROM person_profiles WHERE id = ? AND created_by_account_id = ? AND full_name = ?) = 1`);
    params.push(profile.id, account.id, values.profileName);
  }
  if (portalCase) {
    conditions.push(`(SELECT COUNT(*) FROM portal_cases WHERE id = ? AND profile_id = ? AND created_by_account_id = ? AND title = ? AND case_number = ?) = 1`);
    params.push(portalCase.id, profile.id, account.id, values.caseTitle, values.caseNumber);
  }
  if (document) {
    conditions.push(
      `(SELECT COUNT(*) FROM case_documents WHERE id = ? AND case_id = ? AND profile_id = ? AND uploaded_by_account_id = ? AND original_filename = ?) = 1`,
      `(SELECT COUNT(*) FROM case_document_analyses WHERE document_id = ? AND status = 'processing') = 0`,
    );
    params.push(document.id, portalCase.id, profile.id, account.id, values.filename, document.id);
  }
  const batch = [guardStatement(conditions, params, "precondition")];
  if (document) {
    batch.push(
      { sql: "DELETE FROM private_ai_r2_cleanup_outbox WHERE kind = 'case' AND document_id = ?", params: [document.id] },
      { sql: "DELETE FROM private_ai_analysis_receipts WHERE kind = 'case' AND document_id = ?", params: [document.id] },
      { sql: "DELETE FROM private_ai_analysis_attempts WHERE kind = 'case' AND document_id = ?", params: [document.id] },
      { sql: "DELETE FROM case_document_analyses WHERE document_id = ? AND case_id = ?", params: [document.id, portalCase.id] },
      { sql: "DELETE FROM case_documents WHERE id = ? AND case_id = ? AND profile_id = ?", params: [document.id, portalCase.id, profile.id] },
    );
  }
  if (portalCase) {
    batch.push(
      { sql: "DELETE FROM case_document_requirements WHERE case_id = ?", params: [portalCase.id] },
      { sql: "DELETE FROM organization_case_assignments WHERE case_id = ?", params: [portalCase.id] },
      { sql: "DELETE FROM profile_intake_items WHERE case_id = ?", params: [portalCase.id] },
      { sql: "DELETE FROM profile_problem_cases WHERE case_id = ?", params: [portalCase.id] },
      { sql: "DELETE FROM case_tasks WHERE case_id = ?", params: [portalCase.id] },
      { sql: "DELETE FROM case_reminders WHERE case_id = ?", params: [portalCase.id] },
      { sql: "DELETE FROM case_module_results WHERE case_id = ?", params: [portalCase.id] },
      { sql: "DELETE FROM case_interviews WHERE case_id = ?", params: [portalCase.id] },
      { sql: "DELETE FROM case_events WHERE case_id = ?", params: [portalCase.id] },
      { sql: "DELETE FROM account_notifications WHERE account_id = ?", params: [account.id] },
      { sql: "DELETE FROM portal_cases WHERE id = ? AND profile_id = ? AND created_by_account_id = ?", params: [portalCase.id, profile.id, account.id] },
    );
  }
  if (profile) {
    batch.push(
      { sql: "DELETE FROM profile_context_history WHERE profile_id = ? AND changed_by_account_id = ?", params: [profile.id, account.id] },
      { sql: "DELETE FROM audit_events WHERE actor_account_id = ?", params: [account.id] },
      { sql: "DELETE FROM v118_audit_events WHERE account_id = ?", params: [account.id] },
      { sql: "DELETE FROM person_profiles WHERE id = ? AND created_by_account_id = ? AND full_name = ?", params: [profile.id, account.id, values.profileName] },
    );
  } else {
    batch.push(
      { sql: "DELETE FROM audit_events WHERE actor_account_id = ?", params: [account.id] },
      { sql: "DELETE FROM v118_audit_events WHERE account_id = ?", params: [account.id] },
    );
  }
  batch.push(
    { sql: "DELETE FROM v118_representative_configurations WHERE account_id = ? AND profile_kind = 'lawyer'", params: [account.id] },
    { sql: "DELETE FROM v118_account_preferences WHERE account_id = ? AND preferred_locale = 'pl'", params: [account.id] },
    { sql: "DELETE FROM account_roles WHERE account_id = ? AND source = 'self' AND role = 'lawyer'", params: [account.id] },
    guardStatement([
      `(SELECT COUNT(*) FROM person_profiles WHERE created_by_account_id = ? AND full_name = ?) = 0`,
      `(SELECT COUNT(*) FROM portal_cases WHERE created_by_account_id = ? AND title = ? AND case_number = ?) = 0`,
      `(SELECT COUNT(*) FROM case_documents WHERE uploaded_by_account_id = ? AND original_filename = ?) = 0`,
      `(SELECT COUNT(*) FROM account_roles WHERE account_id = ? AND source = 'self') = 0`,
      `(SELECT COUNT(*) FROM v118_account_preferences WHERE account_id = ?) = 0`,
      `(SELECT COUNT(*) FROM v118_representative_configurations WHERE account_id = ?) = 0`,
      `(SELECT COUNT(*) FROM accounts WHERE id = ?) = 1`,
      `(SELECT COUNT(*) FROM representative_profiles WHERE account_id = ?) = 1`,
    ], [
      account.id, values.profileName,
      account.id, values.caseTitle, values.caseNumber,
      account.id, values.filename,
      account.id, account.id, account.id, account.id, account.id,
    ], "postcondition"),
  );
  return batch;
}

export async function cleanupProductionDocumentAnalysisE2E({
  liveState,
  state,
  queryD1,
  getR2Object,
  deleteR2Object,
  workflowControl,
  allowPreviouslyCleaned = false,
  sleepImpl = (milliseconds) => new Promise((resolvePromise) => setTimeout(resolvePromise, milliseconds)),
  nowMs = () => Date.now(),
  timeoutMs = DEFAULT_CLEANUP_TIMEOUT_MS,
  pollIntervalMs = 3_000,
}) {
  assertLiveState(liveState);
  assertPrivateState(state);
  invariant(typeof queryD1 === "function" && typeof getR2Object === "function" && typeof deleteR2Object === "function", "The document-analysis cleanup bindings are unavailable.");
  timeoutMs = boundedInteger(timeoutMs, DEFAULT_CLEANUP_TIMEOUT_MS, 30_000, 10 * 60_000, "The document-analysis cleanup deadline");
  pollIntervalMs = boundedInteger(pollIntervalMs, 3_000, 100, 30_000, "The document-analysis cleanup polling interval");
  const deadlineMs = nowMs() + timeoutMs;
  let discovery = await discoverCleanupState(queryD1, liveState, state);
  if (!discovery.account) {
    invariant(allowPreviouslyCleaned, "The synthetic live account disappeared before document cleanup.");
    return {
      schemaVersion: 1,
      kind: DOCUMENT_E2E_CLEANUP_KIND,
      result: "pass",
      release: "v1",
      buildSha: state.buildSha,
      cleanupState: "previously-cleaned",
      checks: [...DOCUMENT_E2E_CLEANUP_CHECKS],
      productionBoundary: { liveAuthAccountPreserved: false, sensitiveValuesRecorded: false },
    };
  }

  const workflow = await quiesceDocumentAnalysisWorkflow({ discovery, state, queryD1, workflowControl, sleepImpl, nowMs, deadlineMs, pollIntervalMs });
  if (workflow.inspected) discovery = await discoverCleanupState(queryD1, liveState, state);
  invariant(!discovery.analysis || discovery.analysis.status !== "processing", "The document workflow is still active during cleanup.");

  const keys = cleanupObjectKeys(discovery, state);
  const failures = [];
  for (const key of keys) {
    try {
      await deleteR2Object(key);
    } catch {
      failures.push(key);
    }
  }
  for (const key of keys) {
    try {
      if (await getR2Object(key) !== null) failures.push(key);
    } catch {
      failures.push(key);
    }
  }
  invariant(failures.length === 0, "The synthetic document-analysis R2 cleanup was incomplete.");

  const batch = cleanupBatch(discovery, state);
  const result = await queryD1({ batch });
  invariant(result.length === batch.length, "The synthetic document-analysis D1 cleanup was incomplete.");
  const after = await discoverCleanupState(queryD1, liveState, state);
  invariant(after.account?.id === discovery.account.id && !after.profile && !after.portalCase && !after.document, "The synthetic portal fixture remained after cleanup.");

  const evidence = {
    schemaVersion: 1,
    kind: DOCUMENT_E2E_CLEANUP_KIND,
    result: "pass",
    release: "v1",
    buildSha: state.buildSha,
    cleanupState: "clean",
    checks: [...DOCUMENT_E2E_CLEANUP_CHECKS],
    objectsDeleted: keys.length,
    d1StatementsApplied: batch.length,
    workflowTerminationRequired: workflow.terminated,
    workflowTerminalState: workflow.terminalStatus,
    fixtureReachedVerifiedState: state.phase === "verified",
    productionBoundary: { liveAuthAccountPreserved: true, sensitiveValuesRecorded: false },
  };
  assertProductionDocumentAnalysisCleanupEvidence(evidence, { buildSha: state.buildSha });
  return evidence;
}

export function assertProductionDocumentAnalysisCleanupEvidence(evidence, { buildSha } = {}) {
  invariant(evidence?.schemaVersion === 1 && evidence?.kind === DOCUMENT_E2E_CLEANUP_KIND, "Document-analysis cleanup evidence schema is invalid.");
  invariant(evidence?.result === "pass" && evidence?.release === "v1" && evidence?.buildSha === normalizeBuildSha(buildSha), "Document-analysis cleanup evidence identity is invalid.");
  invariant(evidence?.cleanupState === "clean" && JSON.stringify(evidence?.checks) === JSON.stringify(DOCUMENT_E2E_CLEANUP_CHECKS), "Document-analysis cleanup evidence is incomplete.");
  invariant(Number.isSafeInteger(evidence?.objectsDeleted) && evidence.objectsDeleted >= 0 && evidence.objectsDeleted <= 4, "Document-analysis cleanup object count is invalid.");
  invariant(Number.isSafeInteger(evidence?.d1StatementsApplied) && evidence.d1StatementsApplied >= 7 && evidence.d1StatementsApplied <= 64, "Document-analysis cleanup statement count is invalid.");
  invariant(typeof evidence?.workflowTerminationRequired === "boolean", "Document-analysis workflow cleanup evidence is invalid.");
  invariant(["not-created", ...TERMINAL_WORKFLOW_STATUSES].includes(evidence?.workflowTerminalState), "Document-analysis workflow terminal evidence is invalid.");
  invariant(typeof evidence?.fixtureReachedVerifiedState === "boolean", "Document-analysis cleanup run-state evidence is invalid.");
  if (evidence.fixtureReachedVerifiedState) {
    invariant(evidence.objectsDeleted === 2, "The verified document-analysis run did not delete exactly two objects.");
    invariant(evidence.workflowTerminalState === "complete" && evidence.workflowTerminationRequired === false, "The verified document workflow did not complete normally.");
  }
  invariant(evidence?.productionBoundary?.liveAuthAccountPreserved === true && evidence?.productionBoundary?.sensitiveValuesRecorded === false, "Document-analysis cleanup boundary is invalid.");
  invariant(!/@|cookie|password|token["':=]|objectKey|documentId|profileId|caseId/i.test(JSON.stringify(evidence)), "Document-analysis cleanup evidence contains a forbidden value.");
  return true;
}

async function writeEvidence(path, evidence) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify(evidence, null, 2) + "\n", "utf8");
}

async function cli() {
  const command = process.argv[2];
  if (command === "run") {
    const environment = process.env;
    const liveState = await readLiveState(environment);
    const privateState = await preparePrivateState(liveState, environment);
    const r2 = createR2Operations(environment);
    const queryD1 = createDocumentE2eD1Query(environment);
    let evidence = null;
    let runError = null;
    let cleanupError = null;
    try {
      evidence = await runProductionDocumentAnalysisE2E({
        liveState,
        state: privateState.state,
        persistState: (state) => persistPrivateState(state, privateState.path),
        queryD1,
        getR2Object: r2.get,
        timeoutMs: boundedInteger(environment.AZYLGO_DOCUMENT_ANALYSIS_E2E_TIMEOUT_MS, DEFAULT_E2E_TIMEOUT_MS, 60_000, 30 * 60_000, "The document-analysis deadline"),
      });
      await writeEvidence(evidencePath("run", environment), evidence);
    } catch (error) {
      runError = error;
    } finally {
      try {
        const cleanupEvidence = await cleanupProductionDocumentAnalysisE2E({
          liveState,
          state: privateState.state,
          queryD1,
          getR2Object: r2.get,
          deleteR2Object: r2.delete,
          workflowControl: createWorkflowControl(environment),
        });
        await writeEvidence(evidencePath("cleanup", environment), cleanupEvidence);
        await unlink(privateState.path);
      } catch (error) {
        cleanupError = error;
      }
    }
    if (runError && cleanupError) throw new Error("Production document-analysis verification failed and its scoped cleanup is incomplete.");
    if (runError) throw runError;
    if (cleanupError) throw cleanupError;
    console.log(JSON.stringify(evidence));
    return;
  }
  if (command === "cleanup" || command === "recover") {
    const environment = process.env;
    const privateState = await readE2eState(environment, { optional: true });
    if (!privateState) {
      console.log(JSON.stringify({
        schemaVersion: 1,
        kind: DOCUMENT_E2E_CLEANUP_KIND,
        result: "pass",
        cleanupState: "not-created",
        sensitiveValuesRecorded: false,
      }));
      return;
    }
    const liveState = await readLiveState(environment);
    const r2 = createR2Operations(environment);
    const evidence = await cleanupProductionDocumentAnalysisE2E({
      liveState,
      state: privateState.state,
      queryD1: createDocumentE2eD1Query(environment),
      getR2Object: r2.get,
      deleteR2Object: r2.delete,
      workflowControl: createWorkflowControl(environment),
      allowPreviouslyCleaned: command === "recover",
    });
    const path = command === "recover"
      ? insideRunnerTemp(`${environment.RUNNER_TEMP}/azylgo-release-evidence/document-analysis-recovery.json`, environment, "The document-analysis recovery evidence path")
      : evidencePath("cleanup", environment);
    await writeEvidence(path, command === "recover" ? { ...evidence, kind: "azylgo-production-document-analysis-recovery" } : evidence);
    await unlink(privateState.path);
    console.log(JSON.stringify(command === "recover" ? { ...evidence, kind: "azylgo-production-document-analysis-recovery" } : evidence));
    return;
  }
  throw new Error("Use run, cleanup, or recover for the production document-analysis verifier.");
}

const invoked = process.argv[1] ? pathToFileURL(resolve(process.argv[1])).href : "";
if (invoked === import.meta.url) {
  cli().catch((error) => {
    console.error(error instanceof Error ? error.message : "Production document-analysis verification failed.");
    process.exitCode = 1;
  });
}
