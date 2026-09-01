import { createServer as createHttpsServer } from "node:https";
import { createServer as createHttpServer } from "node:http";
import { RuntimeError, errorCode, httpStatus } from "./errors.mjs";
import { decryptSealedInput } from "./sealed-input.mjs";
import { validateInputBundle, validateJobRequest } from "./validation.mjs";
import { canonicalJson } from "./canonical.mjs";
import { RequestAuthenticator } from "./request-auth.mjs";

const JOB_PATH = /^\/v1\/jobs\/([A-Za-z0-9_-]{20,120})$/;
const RESULT_PATH = /^\/v1\/jobs\/([A-Za-z0-9_-]{20,120})\/result$/;
const INPUT_PATH = /^\/v1\/job-inputs\/([A-Za-z0-9_-]{20,120})$/;
const RESULT_ACK_PATH = /^\/v1\/jobs\/([A-Za-z0-9_-]{20,120})\/result-ack$/;
const OPAQUE_ID = /^[A-Za-z0-9_-]{20,120}$/;
const ISOLATED_EVIDENCE_PATH = "/v1/evidence-probe";
const ISOLATED_EVIDENCE_OPERATION = Object.freeze({
  schemaVersion: "azylgo.private-ai.isolated-evidence-probe.v1",
  operation: "synthetic-readiness",
});

function headers(contentType = "application/json; charset=utf-8") {
  return {
    "cache-control": "private, no-store, max-age=0",
    "content-type": contentType,
    "referrer-policy": "no-referrer",
    "x-content-type-options": "nosniff",
  };
}

function jsonResponse(response, status, body, callback) {
  response.writeHead(status, headers());
  response.end(JSON.stringify(body), callback);
}

function problem(response, error) {
  jsonResponse(response, httpStatus(error), {
    schemaVersion: "azylgo.private-ai.problem.v1",
    code: errorCode(error),
  });
}

async function readBody(request, maximumBytes) {
  const declared = Number(request.headers["content-length"]);
  if (Number.isFinite(declared) && declared > maximumBytes) throw new RuntimeError("REQUEST_TOO_LARGE", 413);
  const chunks = [];
  let length = 0;
  for await (const chunk of request) {
    length += chunk.length;
    if (length > maximumBytes) throw new RuntimeError("REQUEST_TOO_LARGE", 413);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function parseJson(bytes) {
  try { return JSON.parse(bytes.toString("utf8")); }
  catch (error) { throw new RuntimeError("INVALID_JSON", 400, { cause: error }); }
}

function isJsonContentType(value) {
  return /^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(String(value || ""));
}

function exactKeys(value, keys) {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    && Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
}

export function assertIsolatedEvidenceRoute(config, method, pathname) {
  if (config.runtimeStage !== "isolated-evidence" || config.servingAllowed !== false
    || config.realDossierDataAllowed !== false) {
    throw new RuntimeError("ISOLATED_EVIDENCE_RUNTIME_REQUIRED", 503);
  }
  if (method !== "POST" || pathname !== ISOLATED_EVIDENCE_PATH) {
    throw new RuntimeError("ISOLATED_EVIDENCE_SERVING_DISABLED", 503);
  }
}

export function validateIsolatedEvidenceProbeRequest({ config, method, pathname, contentType, body }) {
  assertIsolatedEvidenceRoute(config, method, pathname);
  if (!isJsonContentType(contentType)) throw new RuntimeError("CONTENT_TYPE_REQUIRED", 415);
  const request = Buffer.isBuffer(body) ? parseJson(body) : body;
  if (!exactKeys(request, ["schemaVersion", "operation"])
    || request.schemaVersion !== ISOLATED_EVIDENCE_OPERATION.schemaVersion
    || request.operation !== ISOLATED_EVIDENCE_OPERATION.operation) {
    throw new RuntimeError("ISOLATED_EVIDENCE_PROBE_INVALID", 422);
  }
  return ISOLATED_EVIDENCE_OPERATION;
}

export function isolatedEvidenceProbeResult(config, syntheticSequence) {
  if (config.runtimeStage !== "isolated-evidence" || config.servingAllowed !== false
    || config.realDossierDataAllowed !== false || config.stageValidation?.servingAllowed !== false
    || syntheticSequence?.schemaVersion !== "azylgo.private-ai.isolated-synthetic-sequence.v1"
    || syntheticSequence.status !== "ok" || syntheticSequence.operation !== ISOLATED_EVIDENCE_OPERATION.operation
    || syntheticSequence.servingAllowed !== false || syntheticSequence.realDossierDataUsed !== false) {
    throw new RuntimeError("ISOLATED_EVIDENCE_RUNTIME_REQUIRED", 503);
  }
  return {
    schemaVersion: "azylgo.private-ai.isolated-evidence-probe-result.v1",
    status: "ok",
    operation: ISOLATED_EVIDENCE_OPERATION.operation,
    stage: "isolated-evidence",
    servingAllowed: false,
    realDossierDataAllowed: false,
    manifestId: config.manifest.manifestId,
    manifestDigest: config.manifestDigest,
    deploymentDigest: config.deploymentDigest,
    imageSourceSha: config.stageValidation.imageSourceSha,
    phaseBEvidence: { ...config.stageValidation.phaseBEvidence },
    syntheticSequence,
  };
}

export function createIsolatedEvidenceReadinessGate(modelClient) {
  if (typeof modelClient?.runIsolatedEvidenceProbe !== "function") {
    throw new RuntimeError("ISOLATED_EVIDENCE_MODEL_CLIENT_INVALID", 503);
  }
  let started = false;
  return async () => {
    if (started) throw new RuntimeError("ISOLATED_EVIDENCE_PROBE_ALREADY_STARTED", 409);
    started = true;
    return await modelClient.runIsolatedEvidenceProbe();
  };
}

export function createPrivateAiServers({ config, store, orchestrator, modelClient }) {
  const authenticator = new RequestAuthenticator({
    profile: config.transport.profile,
    allowedClientFingerprints: config.tls.allowedClientFingerprints,
    hmacSecret: config.transport.hmacSecret,
    clockSkewSeconds: config.transport.clockSkewSeconds,
    nonceTtlSeconds: config.transport.nonceTtlSeconds,
    maximumNonces: config.transport.maximumNonces,
  });
  const isolatedReadiness = config.runtimeStage === "isolated-evidence"
    ? createIsolatedEvidenceReadinessGate(modelClient)
    : null;
  const gateway = createHttpsServer({
    key: config.tls.key,
    cert: config.tls.cert,
    ca: config.tls.ca,
    requestCert: config.transport.profile === "mtls",
    rejectUnauthorized: config.transport.profile === "mtls",
    minVersion: "TLSv1.3",
  }, async (request, response) => {
    try {
      const url = new URL(request.url, "https://private-ai.internal");
      const isolatedEvidence = config.runtimeStage === "isolated-evidence";
      const inputMatch = INPUT_PATH.exec(url.pathname);
      const jobMatch = JOB_PATH.exec(url.pathname);
      const resultMatch = RESULT_PATH.exec(url.pathname);
      const resultAckMatch = RESULT_ACK_PATH.exec(url.pathname);
      if (isolatedEvidence) assertIsolatedEvidenceRoute(config, request.method, url.pathname);
      else if (config.servingAllowed !== true) throw new RuntimeError("RUNTIME_SERVING_DISABLED", 503);
      if (url.search) throw new RuntimeError("QUERY_NOT_ALLOWED", 400);
      const maximumBody = request.method === "PUT" && inputMatch
        ? config.maxSealedInputBytes
        : request.method === "POST" ? config.maxRequestBytes : 0;
      const authContext = authenticator.begin(request, request.method || "", url.pathname);
      const requestBody = await readBody(request, maximumBody);
      authenticator.finish(authContext, requestBody);
      if (isolatedEvidence) {
        validateIsolatedEvidenceProbeRequest({
          config,
          method: request.method,
          pathname: url.pathname,
          contentType: request.headers["content-type"],
          body: requestBody,
        });
        const syntheticSequence = await isolatedReadiness();
        jsonResponse(response, 200, isolatedEvidenceProbeResult(config, syntheticSequence));
        return;
      }
      if (request.method === "GET" && url.pathname === "/v1/capabilities") {
        if (!await modelClient.checkReady()) throw new RuntimeError("MODEL_RUNTIME_NOT_READY", 503);
        jsonResponse(response, 200, {
          schemaVersion: "azylgo.private-ai.capability.v1",
          protocolVersion: "private-ai-runtime-v1",
          available: true,
          mode: "inference-only",
          trainingAllowed: false,
          acceptsDossierContent: true,
          manifestId: config.manifest.manifestId,
          manifestDigest: config.manifestDigest,
          deploymentDigest: config.deploymentDigest,
          transportProfile: config.transport.profile,
          inputEncryption: {
            keyId: config.inputKeyId,
            keyAlgorithm: "RSA-OAEP-256",
            contentAlgorithm: "A256GCM",
            publicKeyJwk: config.inputPublicKeyJwk,
            maximumCiphertextBytes: config.maxSealedInputBytes,
          },
        });
        return;
      }
      if (request.method === "PUT" && inputMatch) {
        if (request.headers["content-type"] !== "application/octet-stream") throw new RuntimeError("CONTENT_TYPE_REQUIRED", 415);
        const ciphertext = requestBody;
        const { metadata, plaintext } = decryptSealedInput({
          headers: request.headers,
          ciphertext,
          privateKeyPem: config.inputUnwrapKey,
          expectedKeyId: config.inputKeyId,
        });
        let staged;
        try {
          if (metadata.jobId !== inputMatch[1]) throw new RuntimeError("JOB_BINDING_MISMATCH", 422);
          const validatedInput = validateInputBundle(parseJson(plaintext));
          if (!plaintext.equals(Buffer.from(canonicalJson(validatedInput)))) throw new RuntimeError("INPUT_NOT_CANONICAL", 422);
          staged = await store.stageInput(metadata.jobId, metadata.inputDigest, plaintext);
        } finally {
          plaintext.fill(0);
        }
        jsonResponse(response, staged.replay ? 200 : 201, {
          schemaVersion: "azylgo.private-ai.input-status.v1",
          jobId: metadata.jobId,
          inputDigest: metadata.inputDigest,
          staged: true,
        });
        return;
      }
      if (request.method === "POST" && url.pathname === "/v1/jobs") {
        if (!isJsonContentType(request.headers["content-type"])) {
          throw new RuntimeError("CONTENT_TYPE_REQUIRED", 415);
        }
        const job = validateJobRequest(parseJson(requestBody));
        if (job.manifestId !== config.manifest.manifestId) throw new RuntimeError("MANIFEST_ID_MISMATCH", 409);
        const submitted = await orchestrator.submit(job);
        jsonResponse(response, submitted.replay ? 200 : 202, submitted.status);
        return;
      }
      if (request.method === "GET" && jobMatch) {
        const record = await store.findByJobId(jobMatch[1]);
        jsonResponse(response, 200, store.statusView(record));
        return;
      }
      if (request.method === "GET" && resultMatch) {
        const record = await store.findByJobId(resultMatch[1]);
        const expired = record.status === "delivered" || record.errorCode === "RESULT_TTL_EXPIRED";
        if (record.status !== "succeeded") {
          throw new RuntimeError(expired ? "RESULT_EXPIRED" : "RESULT_NOT_READY", expired ? 410 : 409);
        }
        const result = await store.readResult(record.jobId);
        if (result.attemptId !== (record.attemptId || record.jobId)) throw new RuntimeError("RESULT_BINDING_MISMATCH", 500);
        jsonResponse(response, 200, result);
        return;
      }
      if (request.method === "POST" && resultAckMatch) {
        if (!isJsonContentType(request.headers["content-type"])) {
          throw new RuntimeError("CONTENT_TYPE_REQUIRED", 415);
        }
        const acknowledgement = parseJson(requestBody);
        const allowed = new Set(["schemaVersion", "jobId", "attemptId", "resultDigest"]);
        if (acknowledgement === null || typeof acknowledgement !== "object" || Array.isArray(acknowledgement)
          || Object.keys(acknowledgement).some((key) => !allowed.has(key))
          || acknowledgement.schemaVersion !== "azylgo.private-ai.result-ack.v1"
          || acknowledgement.jobId !== resultAckMatch[1]
          || typeof acknowledgement.attemptId !== "string" || !OPAQUE_ID.test(acknowledgement.attemptId)
          || typeof acknowledgement.resultDigest !== "string") {
          throw new RuntimeError("INVALID_RESULT_ACKNOWLEDGEMENT", 422);
        }
        const record = await store.acknowledgeResult(
          acknowledgement.jobId,
          acknowledgement.attemptId,
          acknowledgement.resultDigest,
        );
        jsonResponse(response, 200, store.statusView(record));
        return;
      }
      throw new RuntimeError("NOT_FOUND", 404);
    } catch (error) {
      problem(response, error);
    }
  });
  gateway.requestTimeout = config.jobDeadlineMs + 30_000;
  gateway.headersTimeout = 15_000;
  gateway.keepAliveTimeout = 5_000;
  gateway.maxRequestsPerSocket = 100;

  const health = createHttpServer(async (request, response) => {
    if (request.method !== "GET" || !["/health/live", "/health/ready", "/health/idle"].includes(request.url)) {
      jsonResponse(response, 404, { status: "not-found" });
      return;
    }
    if (request.url === "/health/idle") {
      try {
        const workload = await store.contentFreeWorkloadState();
        jsonResponse(response, 200, {
          status: "ok",
          mode: "inference-only",
          stage: config.runtimeStage,
          servingAllowed: config.servingAllowed,
          ...workload,
          queueDepth: orchestrator.queueDepth,
          idleSafe: workload.idleSafe && orchestrator.queueDepth === 0,
        });
      } catch {
        jsonResponse(response, 503, {
          status: "unavailable",
          mode: "inference-only",
          stage: config.runtimeStage,
          servingAllowed: config.servingAllowed,
          idleSafe: false,
        });
      }
      return;
    }
    if (request.url === "/health/ready") {
      try {
        if (!await modelClient.checkReady()) throw new RuntimeError("MODEL_RUNTIME_NOT_READY", 503);
        jsonResponse(response, 200, {
          status: "ok", mode: "inference-only", stage: config.runtimeStage, servingAllowed: config.servingAllowed,
        });
      } catch {
        jsonResponse(response, 503, {
          status: "unavailable", mode: "inference-only", stage: config.runtimeStage, servingAllowed: config.servingAllowed,
        });
      }
      return;
    }
    jsonResponse(response, 200, {
      status: "ok", mode: "inference-only", stage: config.runtimeStage, servingAllowed: config.servingAllowed,
    });
  });

  return { gateway, health };
}

export async function listen(server, port, host) {
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => {
      server.off("error", reject);
      resolve();
    });
  });
}

export async function close(server) {
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
}
