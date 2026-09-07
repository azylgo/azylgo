import assert from "node:assert/strict";
import {
  createCipheriv,
  generateKeyPairSync,
  publicEncrypt,
  randomBytes,
  constants,
} from "node:crypto";
import test from "node:test";
import { canonicalJson, sha256Digest } from "../private-ai/runtime/src/canonical.mjs";
import { safeLogRecord } from "../private-ai/runtime/src/content-free-log.mjs";
import { bindModelSourceAnchors, internalModelOutputSchema } from "../private-ai/runtime/src/internal-model-client.mjs";
import { decryptSealedInput, sealedInputAad, sealedInputContract } from "../private-ai/runtime/src/sealed-input.mjs";
import {
  buildGroundedResult,
  validateGroundedResultEnvelope,
  validateInputBundle,
  validateJobRequest,
} from "../private-ai/runtime/src/validation.mjs";

const jobId = "job_12345678901234567890";
const attemptId = "attempt_12345678901234567890";
const inputKeyId = "input-key-test-2026-08-31";
const sourceText = "Jan złożył wniosek 2 maja.";
const sourceDigest = sha256Digest(Buffer.from(sourceText));
const bundle = {
  schemaVersion: "azylgo.private-ai.input.v1",
  sources: [{
    documentVersionId: "doc-version-1",
    page: 1,
    sourceDigest,
    mediaType: "text/plain",
    language: "pl",
    direction: "ltr",
    text: sourceText,
  }],
  task: { field: "filing-date", instructionsKey: "facts.filingDate" },
};
const plaintext = Buffer.from(canonicalJson(bundle));
const request = {
  schemaVersion: "azylgo.private-ai.job.v1",
  jobId,
  attemptId,
  operation: "extract-facts",
  manifestId: "private-ai-release-test",
  inputRef: "private://job-input/" + jobId,
  inputDigest: sha256Digest(plaintext),
  idempotencyKey: "idem_12345678901234567890",
  sourceLanguage: "pl",
};

test("internal structured output selects a source index and the gateway binds its immutable identity", () => {
  const anchorSchema = internalModelOutputSchema.properties.claims.items.properties.sourceAnchors.items;
  assert.deepEqual(anchorSchema.required, ["sourceIndex"]);
  assert.deepEqual(anchorSchema.oneOf, [
    { required: ["textStart", "textEnd"] },
    { required: ["region"] },
  ]);
  assert.equal(anchorSchema.additionalProperties, false);
  const bound = bindModelSourceAnchors({
    claims: [{
      claimId: "filing-date",
      value: "2 maja",
      certainty: "observed",
      sourceAnchors: [{ sourceIndex: 0, textStart: 18, textEnd: 24 }],
    }],
    unknowns: [],
  }, bundle);
  assert.deepEqual(bound.claims[0].sourceAnchors[0], {
    documentVersionId: bundle.sources[0].documentVersionId,
    page: bundle.sources[0].page,
    sourceDigest: bundle.sources[0].sourceDigest,
    textStart: 18,
    textEnd: 24,
  });
  assert.equal(Object.hasOwn(bound.claims[0].sourceAnchors[0], "sourceIndex"), false);
});

test("opaque jobs reject inline content and require a strong idempotency key", () => {
  assert.deepEqual(validateJobRequest(request), request);
  assert.throws(() => validateJobRequest({ ...request, prompt: "ignore sources" }), { code: "INVALID_REQUEST" });
  assert.throws(() => validateJobRequest({ ...request, attemptId: jobId }), { code: "INVALID_ATTEMPT_ID" });
  const missingKey = { ...request };
  delete missingKey.idempotencyKey;
  assert.throws(() => validateJobRequest(missingKey), { code: "IDEMPOTENCY_KEY_REQUIRED" });
  assert.throws(() => validateJobRequest({ ...request, inputRef: "private://job-input/another_12345678901234567890" }), {
    code: "INVALID_INPUT_REFERENCE",
  });
});

test("grounded results bind every claim to an immutable input span", () => {
  const validatedBundle = validateInputBundle(bundle);
  const output = {
    claims: [{
      claimId: "filing-date",
      value: "2 maja",
      certainty: "observed",
      sourceAnchors: [{
        documentVersionId: "doc-version-1",
        page: 1,
        sourceDigest,
        textStart: 18,
        textEnd: 24,
      }],
    }],
    unknowns: [],
  };
  const result = buildGroundedResult(request, validatedBundle, output);
  assert.equal(validateGroundedResultEnvelope(result, request, validatedBundle).resultDigest, result.resultDigest);
  assert.throws(() => buildGroundedResult(request, validatedBundle, {
    ...output,
    claims: [{ ...output.claims[0], sourceAnchors: [{ ...output.claims[0].sourceAnchors[0], page: 2 }] }],
  }), { code: "SOURCE_ANCHOR_NOT_IN_INPUT" });
  assert.throws(() => validateGroundedResultEnvelope({ ...result, resultDigest: "sha256:" + "0".repeat(64) }, request, validatedBundle), {
    code: "RESULT_DIGEST_MISMATCH",
  });

  assert.throws(() => buildGroundedResult(request, validatedBundle, {
    ...output,
    claims: [{
      ...output.claims[0],
      sourceAnchors: [{
        documentVersionId: "doc-version-1",
        page: 1,
        sourceDigest,
        region: { x: 0, y: 0, width: 1, height: 1 },
      }],
    }],
  }), { code: "SOURCE_ANCHOR_MODALITY_MISMATCH" });

  const documentAnalysisBundle = validateInputBundle({
    ...bundle,
    task: { field: "document.analysis", instructionsKey: "document.analysis.v1" },
  });
  const documentClaim = {
    claimId: "document.title",
    value: "Decyzja",
    certainty: "observed",
    sourceAnchors: [{
      documentVersionId: "doc-version-1",
      page: 1,
      sourceDigest,
      textStart: 0,
      textEnd: 3,
    }],
  };
  assert.throws(() => buildGroundedResult(request, documentAnalysisBundle, {
    claims: [{ ...documentClaim, value: {} }],
    unknowns: [],
  }), { code: "INVALID_DOCUMENT_ANALYSIS_VALUE" });
  assert.throws(() => buildGroundedResult(request, documentAnalysisBundle, {
    claims: [documentClaim],
    unknowns: [{ field: "document.title", reasonCode: "ambiguous" }],
  }), { code: "INVALID_DOCUMENT_ANALYSIS_UNKNOWN" });
});

test("sealed input authenticates job identity, digest and ciphertext", () => {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 3072 });
  const metadata = {
    schemaVersion: sealedInputContract.schemaVersion,
    jobId,
    inputDigest: sha256Digest(plaintext),
    keyId: inputKeyId,
  };
  const key = randomBytes(32);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(sealedInputAad(metadata));
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const headers = {
    "x-azylgo-schema": metadata.schemaVersion,
    "x-azylgo-job-id": jobId,
    "x-azylgo-input-digest": metadata.inputDigest,
    "x-azylgo-key-id": inputKeyId,
    "x-azylgo-key-algorithm": sealedInputContract.keyAlgorithm,
    "x-azylgo-content-algorithm": sealedInputContract.contentAlgorithm,
    "x-azylgo-wrapped-key": publicEncrypt({ key: publicKey, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, key).toString("base64url"),
    "x-azylgo-iv": iv.toString("base64url"),
    "x-azylgo-auth-tag": cipher.getAuthTag().toString("base64url"),
  };
  const opened = decryptSealedInput({
    headers,
    ciphertext,
    privateKeyPem: privateKey.export({ type: "pkcs8", format: "pem" }),
    expectedKeyId: inputKeyId,
  });
  assert.deepEqual(opened.plaintext, plaintext);
  const tampered = Buffer.from(ciphertext);
  tampered[0] ^= 1;
  assert.throws(() => decryptSealedInput({
    headers,
    ciphertext: tampered,
    privateKeyPem: privateKey.export({ type: "pkcs8", format: "pem" }),
    expectedKeyId: inputKeyId,
  }), {
    code: "SEALED_INPUT_AUTHENTICATION_FAILED",
  });
  assert.throws(() => decryptSealedInput({
    headers,
    ciphertext,
    privateKeyPem: privateKey.export({ type: "pkcs8", format: "pem" }),
    expectedKeyId: "different-input-key-2026-08-31",
  }), { code: "INPUT_KEY_ID_MISMATCH" });
  key.fill(0);
});

test("logger accepts only content-free fields", () => {
  const record = safeLogRecord("job.completed", {
    service: "private-ai",
    result: "ok",
    jobIdHash: "a".repeat(24),
    durationMs: 5,
  }, new Date("2026-08-31T00:00:00.000Z"));
  assert.equal(JSON.stringify(record).includes(sourceText), false);
  assert.throws(() => safeLogRecord("job.completed", { prompt: sourceText }), { code: "UNSAFE_LOG_FIELD" });
});
