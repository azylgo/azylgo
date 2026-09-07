import { request as httpRequest } from "node:http";
import { canonicalJson, sha256Hex } from "./canonical.mjs";
import { RuntimeError } from "./errors.mjs";

const ISOLATED_EVIDENCE_REQUEST = Object.freeze({
  schemaVersion: "azylgo.private-ai.isolated-evidence-probe.v1",
  operation: "synthetic-readiness",
});
const SYNTHETIC_TEXT = "AzylGo synthetic readiness only.";
const SYNTHETIC_PNG_BASE64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

const OUTPUT_JSON_SCHEMA = Object.freeze({
  type: "object",
  additionalProperties: false,
  required: ["claims", "unknowns"],
  properties: {
    claims: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["claimId", "value", "certainty", "sourceAnchors"],
        properties: {
          claimId: { type: "string" },
          value: {},
          certainty: { enum: ["observed", "inferred", "uncertain"] },
          sourceAnchors: {
            type: "array",
            minItems: 1,
            items: {
              type: "object",
              additionalProperties: false,
              required: ["sourceIndex"],
              properties: {
                sourceIndex: { type: "integer", minimum: 0 },
                textStart: { type: "integer", minimum: 0 },
                textEnd: { type: "integer", minimum: 1 },
                region: {
                  type: "object",
                  additionalProperties: false,
                  required: ["x", "y", "width", "height"],
                  properties: {
                    x: { type: "number", minimum: 0, maximum: 1 },
                    y: { type: "number", minimum: 0, maximum: 1 },
                    width: { type: "number", exclusiveMinimum: 0, maximum: 1 },
                    height: { type: "number", exclusiveMinimum: 0, maximum: 1 },
                  },
                },
              },
              oneOf: [
                { required: ["textStart", "textEnd"] },
                { required: ["region"] },
              ],
            },
          },
        },
      },
    },
    unknowns: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["field", "reasonCode"],
        properties: {
          field: { type: "string" },
          reasonCode: { enum: ["not-in-source", "ambiguous", "illegible", "conflicting-sources", "unsupported-language"] },
        },
      },
    },
  },
});

const SYSTEM_INSTRUCTIONS = Object.freeze({
  "extract-facts": "Extract only source-supported facts. Never infer a missing value. Return the required JSON object. In every source anchor, sourceIndex is the zero-based index of the cited item in input.sources. Include exactly one complete locator: either textStart and textEnd, or region; never both and never neither.",
  "detect-contradictions": "Label only contradictions supported by the supplied sources. Preserve testimony. Return the required JSON object. In every source anchor, sourceIndex is the zero-based index of the cited item in input.sources. Include exactly one complete locator: either textStart and textEnd, or region; never both and never neither.",
  "policy-classify": "Classify using only the supplied versioned policy sources. Do not rewrite testimony. Return the required JSON object. In every source anchor, sourceIndex is the zero-based index of the cited item in input.sources. Include exactly one complete locator: either textStart and textEnd, or region; never both and never neither.",
  draft: "Draft in Polish using only confirmed supplied observations and versioned legal sources. Omit unsupported statements. Return the required JSON object. In every source anchor, sourceIndex is the zero-based index of the cited item in input.sources. Include exactly one complete locator: either textStart and textEnd, or region; never both and never neither.",
});

function outputSchemaForBundle(bundle) {
  const schema = structuredClone(OUTPUT_JSON_SCHEMA);
  schema.properties.claims.items.properties.sourceAnchors.items.properties.sourceIndex.maximum = bundle.sources.length - 1;
  return schema;
}

export function bindModelSourceAnchors(output, bundle) {
  if (!output || typeof output !== "object" || !Array.isArray(output.claims)) return output;
  return {
    ...output,
    claims: output.claims.map((claim) => {
      if (!claim || typeof claim !== "object" || !Array.isArray(claim.sourceAnchors)) return claim;
      return {
        ...claim,
        sourceAnchors: claim.sourceAnchors.map((anchor) => {
          if (!anchor || typeof anchor !== "object" || Array.isArray(anchor)) return anchor;
          const { sourceIndex, ...locator } = anchor;
          const source = Number.isSafeInteger(sourceIndex) ? bundle.sources[sourceIndex] : undefined;
          if (!source) return locator;
          return {
            documentVersionId: source.documentVersionId,
            page: source.page,
            sourceDigest: source.sourceDigest,
            ...locator,
          };
        }),
      };
    }),
  };
}

async function boundedJson(response, maximumBytes) {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maximumBytes) throw new RuntimeError("MODEL_RESPONSE_TOO_LARGE", 502);
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body || []) {
    const bytes = Buffer.from(chunk);
    size += bytes.length;
    if (size > maximumBytes) {
      throw new RuntimeError("MODEL_RESPONSE_TOO_LARGE", 502);
    }
    chunks.push(bytes);
  }
  const text = Buffer.concat(chunks).toString("utf8");
  try { return JSON.parse(text); } catch (error) { throw new RuntimeError("MODEL_RESPONSE_INVALID_JSON", 502, { cause: error }); }
}

function internalHttpResponse(url, { method, headers, body, signal }, maximumBytes) {
  if (!Number.isSafeInteger(maximumBytes) || maximumBytes < 1) {
    throw new RuntimeError("MODEL_RESPONSE_LIMIT_INVALID", 503);
  }
  let parsed;
  try { parsed = new URL(url); } catch (error) {
    throw new RuntimeError("MODEL_ENDPOINT_UNAVAILABLE", 503, { cause: error });
  }
  if (parsed.protocol !== "http:" || parsed.username || parsed.password || parsed.hash) {
    throw new RuntimeError("MODEL_ENDPOINT_UNAVAILABLE", 503);
  }
  if (signal?.aborted) return Promise.reject(signal.reason || new RuntimeError("JOB_DEADLINE_EXCEEDED", 504));
  const requestHeaders = { ...headers };
  if (body !== undefined) {
    if (typeof body !== "string" && !Buffer.isBuffer(body)) {
      throw new RuntimeError("MODEL_REQUEST_BODY_INVALID", 503);
    }
    requestHeaders["content-length"] = String(Buffer.byteLength(body));
  }
  return new Promise((resolvePromise, rejectPromise) => {
    let settled = false;
    const settle = (callback, value) => {
      if (settled) return;
      settled = true;
      callback(value);
    };
    const request = httpRequest(parsed, {
      method,
      headers: requestHeaders,
      signal,
      agent: false,
    }, (response) => {
      const declared = Number(response.headers["content-length"]);
      if (Number.isFinite(declared) && declared > maximumBytes) {
        const error = new RuntimeError("MODEL_RESPONSE_TOO_LARGE", 502);
        settle(rejectPromise, error);
        response.destroy(error);
        request.destroy(error);
        return;
      }
      const chunks = [];
      let size = 0;
      response.on("data", (chunk) => {
        size += chunk.length;
        if (size > maximumBytes) {
          const error = new RuntimeError("MODEL_RESPONSE_TOO_LARGE", 502);
          settle(rejectPromise, error);
          response.destroy(error);
          request.destroy(error);
        } else {
          chunks.push(Buffer.from(chunk));
        }
      });
      response.once("end", () => {
        const status = response.statusCode;
        if (!Number.isInteger(status) || status < 200 || status > 599) {
          settle(rejectPromise, new RuntimeError("MODEL_ENDPOINT_UNAVAILABLE", 503));
          return;
        }
        try {
          const bytes = Buffer.concat(chunks);
          settle(resolvePromise, new Response(bytes.length > 0 ? bytes : null, {
            status,
            headers: response.headers,
          }));
        } catch (error) {
          settle(rejectPromise, new RuntimeError("MODEL_ENDPOINT_UNAVAILABLE", 503, { cause: error }));
        }
      });
      response.once("error", (error) => settle(rejectPromise, error));
      response.once("aborted", () => settle(
        rejectPromise,
        new RuntimeError("MODEL_ENDPOINT_UNAVAILABLE", 503),
      ));
    });
    request.once("error", (error) => settle(rejectPromise, error));
    request.end(body);
  });
}

function deadlineSignal(deadlineAt, externalSignal) {
  const remaining = deadlineAt - Date.now();
  if (!Number.isSafeInteger(deadlineAt) || remaining <= 0) throw new RuntimeError("JOB_DEADLINE_EXCEEDED", 504);
  const timeoutController = new AbortController();
  const timeout = setTimeout(
    () => timeoutController.abort(new RuntimeError("JOB_DEADLINE_EXCEEDED", 504)),
    Math.max(1, remaining),
  );
  return {
    signal: externalSignal
      ? AbortSignal.any([externalSignal, timeoutController.signal])
      : timeoutController.signal,
    dispose: () => clearTimeout(timeout),
  };
}

function abortedError(signal, cause) {
  if (signal.reason instanceof RuntimeError) return signal.reason;
  return new RuntimeError("JOB_DEADLINE_EXCEEDED", 504, { cause });
}

export class InternalModelClient {
  constructor(config, fetchImplementation = undefined) {
    this.config = config;
    this.fetchImplementation = fetchImplementation;
  }

  async request(url, options, maximumBytes) {
    if (this.fetchImplementation) return await this.fetchImplementation(url, options);
    return await internalHttpResponse(url, options, maximumBytes);
  }

  readinessTargets() {
    const specialist = [
      [this.config.endpoints.ocr, this.config.models["ocr-layout"]],
      [this.config.endpoints.translation, this.config.models["document-translation"]],
      [this.config.endpoints.retrieval, this.config.models["multilingual-retrieval"]],
    ].map(([origin, model]) => ({
      origin,
      path: "/health/ready",
      expected: { kind: "specialist", model },
    }));
    const gpuByOrigin = new Map();
    for (const [origin, model] of [
      [this.config.endpoints.reasoning, this.config.models["structured-reasoning"]],
      [this.config.endpoints.drafting, this.config.models["grounded-drafting"]],
    ]) {
      const models = gpuByOrigin.get(origin) || [];
      models.push(model);
      gpuByOrigin.set(origin, models);
    }
    return [
      ...specialist,
      ...[...gpuByOrigin].map(([origin, models]) => ({
        origin,
        path: "/health/ready",
        expected: { kind: "gpu", models },
      })),
    ];
  }

  readinessMatches(payload, expected) {
    if (!payload || typeof payload !== "object" || payload.ready !== true) return false;
    if (!expected) return true;
    if (expected.kind === "specialist") {
      const model = expected.model;
      return payload.schemaVersion === "azylgo.private-ai.internal-ready.v1"
        && payload.role === model.role
        && payload.modelId === model.modelId
        && payload.modelRevision === model.artifact.revision
        && payload.artifactDigest === model.artifact.sha256;
    }
    if (payload.schemaVersion !== "azylgo.private-ai.gpu-ready.v1" || !Array.isArray(payload.validatedModels)) return false;
    return expected.models.every((model) => payload.validatedModels.some((loaded) => loaded?.modelId === model.modelId
      && loaded?.modelRevision === model.artifact.revision));
  }

  async ready(origin, path, expected = undefined) {
    const deadline = deadlineSignal(Date.now() + 5000);
    try {
      const response = await this.request(origin + path, {
        method: "GET",
        headers: {
          "authorization": "Bearer " + this.config.internalToken,
          "x-azylgo-runtime-protocol": "private-ai-runtime-v1",
        },
        signal: deadline.signal,
      }, 65_536);
      if (!response.ok || response.headers.get("x-azylgo-runtime-protocol") !== "private-ai-runtime-v1"
        || !response.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
        await response.body?.cancel();
        return false;
      }
      const payload = await boundedJson(response, 65_536);
      return this.readinessMatches(payload, expected);
    } catch {
      return false;
    } finally {
      deadline.dispose();
    }
  }

  async checkReady() {
    const targets = this.readinessTargets();
    const status = await Promise.all(targets.map((target) => this.ready(target.origin, target.path, target.expected)));
    return status.every(Boolean);
  }

  async waitUntilReady() {
    const deadline = Date.now() + this.config.modelStartupTimeoutMs;
    while (Date.now() < deadline) {
      if (await this.checkReady()) return;
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
    throw new RuntimeError("MODEL_STARTUP_TIMEOUT", 503);
  }

  isolatedSpecialistRequest(role) {
    const model = this.config.models[role];
    if (!model) throw new RuntimeError("ISOLATED_EVIDENCE_MODEL_IDENTITY_INVALID", 503);
    const textSource = {
      documentVersionId: "synthetic-evidence-readiness-v1",
      page: 1,
      sourceDigest: "sha256:" + sha256Hex(SYNTHETIC_TEXT),
      mediaType: "text/plain",
      language: "pl",
      direction: "ltr",
      text: SYNTHETIC_TEXT,
    };
    const input = { schemaVersion: "azylgo.private-ai.input.v1", sources: [textSource] };
    const request = {
      schemaVersion: "azylgo.private-ai.internal-inference.v1",
      operation: ISOLATED_EVIDENCE_REQUEST.operation,
      modelId: model.modelId,
      modelRevision: model.artifact.revision,
      input,
    };
    if (role === "ocr-layout") {
      const bytes = Buffer.from(SYNTHETIC_PNG_BASE64, "base64");
      request.input = {
        schemaVersion: "azylgo.private-ai.input.v1",
        sources: [{
          documentVersionId: "synthetic-evidence-readiness-v1",
          page: 1,
          sourceDigest: "sha256:" + sha256Hex(bytes),
          mediaType: "image/png",
          language: "pl",
          direction: "ltr",
          bytesBase64: SYNTHETIC_PNG_BASE64,
        }],
      };
    }
    if (role === "document-translation") {
      request.sourceLanguage = "en";
      request.targetLanguage = "pl";
    }
    if (role === "multilingual-retrieval") {
      request.sourceLanguage = "pl";
      request.input = { ...input, task: { query: "AzylGo synthetic readiness" } };
    }
    return request;
  }

  validateIsolatedSpecialistResult(role, response) {
    const model = this.config.models[role];
    if (!response || typeof response !== "object" || Array.isArray(response)
      || canonicalJson(Object.keys(response).sort()) !== canonicalJson(["modelId", "modelRevision", "output", "schemaVersion"].sort())
      || response.schemaVersion !== "azylgo.private-ai.internal-result.v1"
      || response.modelId !== model.modelId || response.modelRevision !== model.artifact.revision
      || !response.output || typeof response.output !== "object" || Array.isArray(response.output)
      || canonicalJson(Object.keys(response.output).sort()) !== canonicalJson(["claims", "unknowns"].sort())
      || !Array.isArray(response.output.claims) || !Array.isArray(response.output.unknowns)) {
      throw new RuntimeError("ISOLATED_EVIDENCE_SPECIALIST_RESULT_INVALID:" + role, 502);
    }
    return Object.freeze({
      role,
      modelId: model.modelId,
      modelRevision: model.artifact.revision,
      syntheticResultDigest: "sha256:" + sha256Hex(canonicalJson(response.output)),
    });
  }

  validateIsolatedGpuResult(response) {
    const model = this.config.models["structured-reasoning"];
    const stage = this.config.stageValidation;
    const expectedKeys = [
      "imageSourceSha", "manifestDigest", "model", "operation", "phaseBEvidence",
      "realDossierDataAllowed", "schemaVersion", "servingAllowed", "stage", "status",
      "syntheticResultDigest",
    ];
    if (!response || typeof response !== "object" || Array.isArray(response)
      || canonicalJson(Object.keys(response).sort()) !== canonicalJson(expectedKeys.sort())
      || response.schemaVersion !== "azylgo.private-ai.gpu-isolated-evidence-result.v1"
      || response.status !== "ok" || response.operation !== ISOLATED_EVIDENCE_REQUEST.operation
      || response.stage !== "isolated-evidence" || response.servingAllowed !== false
      || response.realDossierDataAllowed !== false || response.manifestDigest !== this.config.manifestDigest
      || response.imageSourceSha !== stage.imageSourceSha
      || canonicalJson(response.phaseBEvidence) !== canonicalJson(stage.phaseBEvidence)
      || response.model?.modelId !== model.modelId
      || response.model?.modelRevision !== model.artifact.revision
      || response.model?.artifactDigest !== model.artifact.sha256
      || typeof response.model?.runtimeVersion !== "string" || response.model.runtimeVersion.length < 1
      || !/^sha256:[a-f0-9]{64}$/.test(response.syntheticResultDigest || "")) {
      throw new RuntimeError("ISOLATED_EVIDENCE_GPU_RESULT_INVALID", 502);
    }
    return Object.freeze({
      role: "gpu-shared-reasoning-drafting",
      modelId: model.modelId,
      modelRevision: model.artifact.revision,
      artifactDigest: model.artifact.sha256,
      runtimeVersion: response.model.runtimeVersion,
      syntheticResultDigest: response.syntheticResultDigest,
    });
  }

  async runIsolatedEvidenceProbe() {
    if (this.config.runtimeStage !== "isolated-evidence" || this.config.servingAllowed !== false
      || this.config.realDossierDataAllowed !== false) {
      throw new RuntimeError("ISOLATED_EVIDENCE_RUNTIME_REQUIRED", 503);
    }
    const deadlineAt = Date.now() + this.config.jobDeadlineMs;
    const abortController = new AbortController();
    const execution = { deadlineAt, signal: abortController.signal };
    const specialistTargets = [
      ["ocr-layout", this.config.endpoints.ocr],
      ["document-translation", this.config.endpoints.translation],
      ["multilingual-retrieval", this.config.endpoints.retrieval],
    ];
    const specialistPromises = specialistTargets.map(async ([role, origin]) => {
      const response = await this.post(origin, "/v1/infer", this.isolatedSpecialistRequest(role), execution);
      return this.validateIsolatedSpecialistResult(role, response);
    });
    const gpuPromise = this.post(
      this.config.endpoints.reasoning,
      "/v1/evidence-probe",
      ISOLATED_EVIDENCE_REQUEST,
      execution,
    ).then((response) => this.validateIsolatedGpuResult(response));
    const operations = [Promise.all(specialistPromises), gpuPromise];
    let specialists;
    let gpu;
    try {
      [specialists, gpu] = await Promise.all(operations);
    } catch (error) {
      abortController.abort(error);
      await Promise.allSettled(operations);
      throw error;
    }
    return Object.freeze({
      schemaVersion: "azylgo.private-ai.isolated-synthetic-sequence.v1",
      status: "ok",
      operation: ISOLATED_EVIDENCE_REQUEST.operation,
      servingAllowed: false,
      realDossierDataUsed: false,
      specialists,
      gpu,
    });
  }

  async post(origin, path, payload, execution = undefined) {
    const deadlineAt = execution?.deadlineAt ?? Date.now() + this.config.jobDeadlineMs;
    const deadline = deadlineSignal(deadlineAt, execution?.signal);
    const signal = deadline.signal;
    let response;
    try {
      response = await this.request(origin + path, {
        method: "POST",
        headers: {
          "authorization": "Bearer " + this.config.internalToken,
          "content-type": "application/json; charset=utf-8",
          "x-azylgo-runtime-protocol": "private-ai-runtime-v1",
          "x-azylgo-deadline-unix-ms": String(deadlineAt),
        },
        body: canonicalJson(payload),
        signal,
      }, this.config.maxModelResponseBytes);
      if (!response.ok) {
        await response.body?.cancel();
        if (response.status === 504) throw new RuntimeError("JOB_DEADLINE_EXCEEDED", 504);
        if (response.status === 429 || response.status === 503) throw new RuntimeError("MODEL_ENDPOINT_UNAVAILABLE", 503);
        throw new RuntimeError("MODEL_ENDPOINT_REJECTED", 502);
      }
      if (!response.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
        await response.body?.cancel();
        throw new RuntimeError("MODEL_RESPONSE_CONTENT_TYPE_INVALID", 502);
      }
      if (["/v1/infer", "/v1/evidence-probe"].includes(path)
        && response.headers.get("x-azylgo-runtime-protocol") !== "private-ai-runtime-v1") {
        await response.body?.cancel();
        throw new RuntimeError("MODEL_PROTOCOL_MISMATCH", 502);
      }
      return await boundedJson(response, this.config.maxModelResponseBytes);
    } catch (error) {
      if (signal.aborted) throw abortedError(signal, error);
      if (error instanceof RuntimeError) throw error;
      throw new RuntimeError("MODEL_ENDPOINT_UNAVAILABLE", 503, { cause: error });
    } finally {
      deadline.dispose();
    }
  }

  async specialist(operation, endpoint, model, request, bundle, execution = undefined) {
    const languages = {};
    if (request.sourceLanguage) languages.sourceLanguage = request.sourceLanguage;
    if (request.targetLanguage) languages.targetLanguage = request.targetLanguage;
    const response = await this.post(endpoint, "/v1/infer", {
      schemaVersion: "azylgo.private-ai.internal-inference.v1",
      operation,
      modelId: model.modelId,
      modelRevision: model.artifact.revision,
      ...languages,
      input: bundle,
    }, execution);
    if (response?.schemaVersion !== "azylgo.private-ai.internal-result.v1" || response.modelId !== model.modelId
      || response.modelRevision !== model.artifact.revision || response.output === undefined) {
      throw new RuntimeError("MODEL_IDENTITY_MISMATCH", 502);
    }
    return response.output;
  }

  async vllm(operation, endpoint, model, request, bundle, execution = undefined) {
    const languages = {};
    if (request.sourceLanguage) languages.sourceLanguage = request.sourceLanguage;
    if (request.targetLanguage) languages.targetLanguage = request.targetLanguage;
    const response = await this.post(endpoint, "/v1/chat/completions", {
      model: model.modelId,
      messages: [
        { role: "system", content: SYSTEM_INSTRUCTIONS[operation] },
        { role: "user", content: canonicalJson({ operation, ...languages, input: bundle }) },
      ],
      temperature: 0,
      max_tokens: this.config.maxModelTokens,
      response_format: {
        type: "json_schema",
        json_schema: { name: "azylgo_grounded_output", strict: true, schema: outputSchemaForBundle(bundle) },
      },
    }, execution);
    if (response?.model !== model.modelId || !Array.isArray(response.choices) || response.choices.length !== 1
      || typeof response.choices[0]?.message?.content !== "string") {
      throw new RuntimeError("MODEL_IDENTITY_MISMATCH", 502);
    }
    try { return bindModelSourceAnchors(JSON.parse(response.choices[0].message.content), bundle); }
    catch (error) { throw new RuntimeError("MODEL_OUTPUT_INVALID_JSON", 502, { cause: error }); }
  }

  async run(request, bundle, execution = undefined) {
    switch (request.operation) {
      case "ocr-layout":
        return this.specialist(request.operation, this.config.endpoints.ocr, this.config.models["ocr-layout"], request, bundle, execution);
      case "translate":
        return this.specialist(request.operation, this.config.endpoints.translation, this.config.models["document-translation"], request, bundle, execution);
      case "retrieve-law":
        return this.specialist(request.operation, this.config.endpoints.retrieval, this.config.models["multilingual-retrieval"], request, bundle, execution);
      case "extract-facts":
      case "detect-contradictions":
      case "policy-classify":
        return this.vllm(request.operation, this.config.endpoints.reasoning, this.config.models["structured-reasoning"], request, bundle, execution);
      case "draft":
        return this.vllm(request.operation, this.config.endpoints.drafting, this.config.models["grounded-drafting"], request, bundle, execution);
      default:
        throw new RuntimeError("INVALID_OPERATION", 422);
    }
  }
}

export const internalModelOutputSchema = OUTPUT_JSON_SCHEMA;
