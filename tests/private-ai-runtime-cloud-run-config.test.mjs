import assert from "node:assert/strict";
import test from "node:test";

import { validateInternalModelEndpoints } from "../private-ai/runtime/src/config.mjs";

const cloudRunEnvironment = Object.freeze({
  AZYLGO_DEPLOYMENT_PROFILE: "gcp-cloud-run-europe-west4-split-l4-v1",
  AZYLGO_INTERNAL_MODEL_HOSTS: "localhost",
  AZYLGO_OCR_ENDPOINT: "http://localhost:18081",
  AZYLGO_TRANSLATION_ENDPOINT: "http://localhost:18082",
  AZYLGO_RETRIEVAL_ENDPOINT: "http://localhost:18083",
  AZYLGO_REASONING_ENDPOINT: "http://localhost:18084",
  AZYLGO_DRAFTING_ENDPOINT: "http://localhost:18084",
});

test("Cloud Run accepts only the reviewed loopback router topology", () => {
  assert.deepEqual(validateInternalModelEndpoints(cloudRunEnvironment), {
    ocr: "http://localhost:18081",
    translation: "http://localhost:18082",
    retrieval: "http://localhost:18083",
    reasoning: "http://localhost:18084",
    drafting: "http://localhost:18084",
  });
});

test("Cloud Run rejects non-loopback hosts, IP aliases and role/port drift", () => {
  assert.throws(
    () => validateInternalModelEndpoints({
      ...cloudRunEnvironment,
      AZYLGO_INTERNAL_MODEL_HOSTS: "router.internal",
      AZYLGO_OCR_ENDPOINT: "http://router.internal:18081",
    }),
    { code: "CLOUD_RUN_LOOPBACK_ALLOWLIST_INVALID" },
  );
  assert.throws(
    () => validateInternalModelEndpoints({
      ...cloudRunEnvironment,
      AZYLGO_INTERNAL_MODEL_HOSTS: "127.0.0.1",
      AZYLGO_OCR_ENDPOINT: "http://127.0.0.1:18081",
    }),
    { code: "CLOUD_RUN_LOOPBACK_ALLOWLIST_INVALID" },
  );
  assert.throws(
    () => validateInternalModelEndpoints({
      ...cloudRunEnvironment,
      AZYLGO_TRANSLATION_ENDPOINT: "http://localhost:18081",
    }),
    { code: "CLOUD_RUN_LOOPBACK_ENDPOINT_INVALID:translation" },
  );
});

test("the existing isolated-service profile still requires four explicit internal DNS names", () => {
  const legacy = {
    AZYLGO_DEPLOYMENT_PROFILE: "gcp-g2-single-l4-24gb",
    AZYLGO_INTERNAL_MODEL_HOSTS: "ocr,translation,retrieval,gpu-supervisor",
    AZYLGO_OCR_ENDPOINT: "http://ocr:8011",
    AZYLGO_TRANSLATION_ENDPOINT: "http://translation:8012",
    AZYLGO_RETRIEVAL_ENDPOINT: "http://retrieval:8013",
    AZYLGO_REASONING_ENDPOINT: "http://gpu-supervisor:8014",
    AZYLGO_DRAFTING_ENDPOINT: "http://gpu-supervisor:8014",
  };
  assert.equal(validateInternalModelEndpoints(legacy).ocr, "http://ocr:8011");
  assert.throws(
    () => validateInternalModelEndpoints({ ...legacy, AZYLGO_INTERNAL_MODEL_HOSTS: "ocr" }),
    { code: "INTERNAL_MODEL_HOST_ALLOWLIST_INVALID" },
  );
});
