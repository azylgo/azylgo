import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  EXPECTED_ACCOUNT_ID,
  EXPECTED_D1_DATABASE_ID,
  EXPECTED_D1_DATABASE_NAME,
  EXPECTED_DATA_RESIDENCY_MODE,
  EXPECTED_MULTIPART_ABORT_SECONDS,
  EXPECTED_PROCESSING_MODE,
  EXPECTED_R2_BUCKET_NAME,
  EXPECTED_R2_CORS,
  EXPECTED_SECRETS_STORE_PERMISSION_ATTESTATION,
  REQUIRED_WORKER_SECRETS,
  TEMPORARY_NON_EU_APPROVAL,
  assertActiveWorkerDeployment,
  assertApprovalPhrase,
  assertDefaultR2Inventory,
  assertPiiSecretStoreConfig,
  assertR2CorsPolicy,
  assertR2MultipartLifecycle,
  assertSecretsStorePermissionAttestation,
  assertTemporaryD1,
  assertWorkerBindings,
  validateTemporaryProductionConfig,
} from "../scripts/verify-temporary-non-eu-production.mjs";

const BUILD_SHA = "a".repeat(40);
const STORE_ID = "2".repeat(32);
const PII_SECRET_NAME = "intake-pii-current";
const PII_KEY_ID = "temporary-20260809";

function temporaryConfig() {
  return {
    name: "azylgo",
    workers_dev: false,
    preview_urls: false,
    routes: [
      { pattern: "azylgo.pl", custom_domain: true },
      { pattern: "app.azylgo.pl", custom_domain: true },
      { pattern: "admin.azylgo.pl", custom_domain: true },
    ],
    services: [],
    images: { binding: "IMAGES" },
    vars: {
      AZYLGO_INTAKE_R1_ENABLED: "true",
      AZYLGO_REVIEW_UI_ENABLED: "false",
      AZYLGO_POST_REVIEW_UNLOCK_ENABLED: "false",
      AZYLGO_BUILD_SHA: BUILD_SHA,
      AZYLGO_DATA_RESIDENCY_MODE: EXPECTED_DATA_RESIDENCY_MODE,
      AZYLGO_PROCESSING_MODE: EXPECTED_PROCESSING_MODE,
      INTAKE_R2_ACCOUNT_ID: EXPECTED_ACCOUNT_ID,
      INTAKE_R2_BUCKET_NAME: EXPECTED_R2_BUCKET_NAME,
      INTAKE_R2_JURISDICTION: "default",
      INTAKE_PII_KEY_ID: PII_KEY_ID,
    },
    secrets_store_secrets: [{
      binding: "INTAKE_PII_KEY_CURRENT",
      store_id: STORE_ID,
      secret_name: PII_SECRET_NAME,
    }],
    d1_databases: [{
      binding: "DB",
      database_name: EXPECTED_D1_DATABASE_NAME,
      database_id: EXPECTED_D1_DATABASE_ID,
    }],
    r2_buckets: [{
      binding: "BUCKET",
      bucket_name: EXPECTED_R2_BUCKET_NAME,
    }],
  };
}

test("temporary release requires exact owner approval and Secrets Store permission attestation", () => {
  assert.equal(assertApprovalPhrase(TEMPORARY_NON_EU_APPROVAL), true);
  assert.equal(
    assertSecretsStorePermissionAttestation(
      EXPECTED_SECRETS_STORE_PERMISSION_ATTESTATION,
    ),
    true,
  );
  for (const value of ["", "true", "I_APPROVE_NON_EU_DATA_RESIDENCY"]) {
    assert.throws(() => assertApprovalPhrase(value), /exact temporary non-EU/i);
  }
  assert.throws(
    () => assertSecretsStorePermissionAttestation("true"),
    /Secrets Store Edit permission/i,
  );
});

test("temporary generated config is branded-only, default-R2 and processing-deferred", () => {
  const config = temporaryConfig();
  const result = validateTemporaryProductionConfig(config);
  assert.deepEqual(result.hostnames, ["admin.azylgo.pl", "app.azylgo.pl", "azylgo.pl"]);
  assert.equal(result.dataResidency, EXPECTED_DATA_RESIDENCY_MODE);
  assert.equal(result.processing, "deferred");
  assert.deepEqual(result.pii, {
    storeId: STORE_ID,
    secretName: PII_SECRET_NAME,
    keyId: PII_KEY_ID,
  });

  assert.throws(
    () => validateTemporaryProductionConfig({
      ...config,
      services: [{
        binding: "INTAKE_PROCESSING_SERVICE",
        service: "processor",
      }],
    }),
    /must not bind a processor or scheduler/i,
  );
  assert.throws(
    () => validateTemporaryProductionConfig({
      ...config,
      r2_buckets: [{
        binding: "BUCKET",
        bucket_name: EXPECTED_R2_BUCKET_NAME,
        jurisdiction: "eu",
      }],
    }),
    /without a jurisdiction override/i,
  );
  assert.throws(
    () => validateTemporaryProductionConfig({
      ...config,
      vars: {
        ...config.vars,
        AZYLGO_DATA_RESIDENCY_MODE: "eu",
      },
    }),
    /temporary non-EU data-residency marker/i,
  );
  assert.throws(
    () => validateTemporaryProductionConfig({
      ...config,
      vars: {
        ...config.vars,
        AZYLGO_PROCESSING_MODE: "automatic",
      },
    }),
    /processing must remain deferred/i,
  );
  assert.throws(
    () => validateTemporaryProductionConfig({
      ...config,
      d1_databases: [{
        binding: "DB",
        database_name: EXPECTED_D1_DATABASE_NAME,
        database_id: "1".repeat(36),
      }],
    }),
    /existing temporary D1 database/i,
  );
  assert.throws(
    () => validateTemporaryProductionConfig({
      ...config,
      queues: { producers: [], consumers: [] },
    }),
    /Queue bindings are not allowed/i,
  );
  assert.throws(
    () => validateTemporaryProductionConfig({
      ...config,
      triggers: { crons: [] },
    }),
    /global triggers are not allowed/i,
  );
});

test("PII encryption key is one protected Secrets Store binding", () => {
  const config = temporaryConfig();
  assert.deepEqual(assertPiiSecretStoreConfig(config), {
    storeId: STORE_ID,
    secretName: PII_SECRET_NAME,
    keyId: PII_KEY_ID,
  });
  assert.throws(
    () => assertPiiSecretStoreConfig({
      ...config,
      secrets_store_secrets: [],
    }),
    /one concrete Secrets Store binding/i,
  );
  assert.throws(
    () => assertPiiSecretStoreConfig({
      ...config,
      secrets: { required: ["INTAKE_PII_KEY_CURRENT"] },
    }),
    /never be stored in vars or ordinary Worker secrets/i,
  );
});

test("CORS covers every signed document and TZTC browser-upload header", async () => {
  const documentStorage = await readFile(
    new URL("../lib/intake-documents-storage.ts", import.meta.url),
    "utf8",
  );
  const tztcStorage = await readFile(
    new URL("../lib/intake-tztc-photo-storage.ts", import.meta.url),
    "utf8",
  );
  const signedHeaders = [
    ["x-amz-meta-upload", documentStorage],
    ["x-amz-meta-capture", tztcStorage],
    ["x-amz-meta-owner-binding", tztcStorage],
    ["x-amz-meta-upload-nonce", tztcStorage],
  ];
  for (const [header, source] of signedHeaders) {
    assert.match(source, new RegExp('"' + header + '"'));
    assert.ok(EXPECTED_R2_CORS.headers.includes(header));
  }
});

test("only the exact current default D1 and R2 resources pass", () => {
  assert.equal(assertTemporaryD1({
    uuid: EXPECTED_D1_DATABASE_ID,
    name: EXPECTED_D1_DATABASE_NAME,
  }), true);
  assert.throws(
    () => assertTemporaryD1({
      uuid: EXPECTED_D1_DATABASE_ID,
      name: EXPECTED_D1_DATABASE_NAME,
      jurisdiction: "eu",
    }),
    /exact approved temporary resource/i,
  );

  assert.equal(assertDefaultR2Inventory({
    defaultBuckets: [{
      name: EXPECTED_R2_BUCKET_NAME,
      jurisdiction: "default",
    }],
    euBuckets: [],
  }).name, EXPECTED_R2_BUCKET_NAME);
  assert.throws(
    () => assertDefaultR2Inventory({
      defaultBuckets: [{
        name: EXPECTED_R2_BUCKET_NAME,
        jurisdiction: "default",
      }],
      euBuckets: [{
        name: EXPECTED_R2_BUCKET_NAME,
        jurisdiction: "eu",
      }],
    }),
    /ambiguous temporary target/i,
  );
});

test("checked-in default R2 CORS and lifecycle policies are exact", async () => {
  const cors = JSON.parse(await readFile(
    new URL("../config/r2-temporary-non-eu-cors.json", import.meta.url),
    "utf8",
  ));
  const lifecycle = JSON.parse(await readFile(
    new URL("../config/r2-temporary-non-eu-lifecycle.json", import.meta.url),
    "utf8",
  ));
  assert.equal(assertR2CorsPolicy(cors), true);
  assert.equal(assertR2MultipartLifecycle(lifecycle), true);
  assert.deepEqual(cors.rules[0].allowed.origins, EXPECTED_R2_CORS.origins);
  assert.equal(
    lifecycle.rules[0].abortMultipartUploadsTransition.condition.maxAge,
    EXPECTED_MULTIPART_ABORT_SECONDS,
  );

  assert.throws(
    () => assertR2CorsPolicy({
      rules: [{
        ...cors.rules[0],
        allowed: {
          ...cors.rules[0].allowed,
          origins: ["*"],
        },
      }],
    }),
    /CORS policy must be exact/i,
  );
  assert.throws(
    () => assertR2MultipartLifecycle({
      rules: [{
        ...lifecycle.rules[0],
        deleteObjectsTransition: {
          condition: { type: "Age", maxAge: 86400 },
        },
      }],
    }),
    /must not delete completed objects/i,
  );
});

test("post-deploy bindings contain no processor, scheduler or ordinary PII key", () => {
  const bindings = [
    { name: "ASSETS", type: "assets" },
    { name: "IMAGES", type: "images" },
    { name: "DB", type: "d1", id: EXPECTED_D1_DATABASE_ID },
    {
      name: "BUCKET",
      type: "r2_bucket",
      bucket_name: EXPECTED_R2_BUCKET_NAME,
    },
    {
      name: "INTAKE_PII_KEY_CURRENT",
      type: "secrets_store_secret",
      store_id: STORE_ID,
      secret_name: PII_SECRET_NAME,
    },
    {
      name: "AZYLGO_INTAKE_R1_ENABLED",
      type: "plain_text",
      text: "true",
    },
    {
      name: "AZYLGO_REVIEW_UI_ENABLED",
      type: "plain_text",
      text: "false",
    },
    {
      name: "AZYLGO_POST_REVIEW_UNLOCK_ENABLED",
      type: "plain_text",
      text: "false",
    },
    {
      name: "AZYLGO_DATA_RESIDENCY_MODE",
      type: "plain_text",
      text: EXPECTED_DATA_RESIDENCY_MODE,
    },
    {
      name: "AZYLGO_PROCESSING_MODE",
      type: "plain_text",
      text: EXPECTED_PROCESSING_MODE,
    },
    {
      name: "INTAKE_R2_ACCOUNT_ID",
      type: "plain_text",
      text: EXPECTED_ACCOUNT_ID,
    },
    {
      name: "INTAKE_R2_BUCKET_NAME",
      type: "plain_text",
      text: EXPECTED_R2_BUCKET_NAME,
    },
    {
      name: "INTAKE_R2_JURISDICTION",
      type: "plain_text",
      text: "default",
    },
    {
      name: "INTAKE_PII_KEY_ID",
      type: "plain_text",
      text: PII_KEY_ID,
    },
    {
      name: "AZYLGO_BUILD_SHA",
      type: "plain_text",
      text: BUILD_SHA,
    },
  ];
  assert.equal(assertWorkerBindings({
    bindings,
    secretNames: [...REQUIRED_WORKER_SECRETS],
    expectedStoreId: STORE_ID,
    expectedSecretName: PII_SECRET_NAME,
    expectedPiiKeyId: PII_KEY_ID,
    expectedBuildSha: BUILD_SHA,
  }), true);
  assert.throws(
    () => assertWorkerBindings({
      bindings: [
        ...bindings,
        {
          name: "INTAKE_PROCESSING_SERVICE",
          type: "service",
          service: "processor",
        },
      ],
      secretNames: [...REQUIRED_WORKER_SECRETS],
      expectedStoreId: STORE_ID,
      expectedSecretName: PII_SECRET_NAME,
      expectedPiiKeyId: PII_KEY_ID,
      expectedBuildSha: BUILD_SHA,
    }),
    /background bindings are present/i,
  );
  assert.throws(
    () => assertWorkerBindings({
      bindings,
      secretNames: [...REQUIRED_WORKER_SECRETS, "INTAKE_PII_KEY_CURRENT"],
      expectedStoreId: STORE_ID,
      expectedSecretName: PII_SECRET_NAME,
      expectedPiiKeyId: PII_KEY_ID,
      expectedBuildSha: BUILD_SHA,
    }),
    /ordinary Worker secret/i,
  );
});

test("rollback capture and post-deploy checks select the newest deployment", () => {
  const result = assertActiveWorkerDeployment({
    deployments: [
      {
        created_on: "2026-08-08T10:00:00.000Z",
        versions: [{ version_id: "old", percentage: 100 }],
      },
      {
        created_on: "2026-08-09T10:00:00.000Z",
        versions: [{ version_id: "new", percentage: 100 }],
      },
    ],
    version: {
      id: "new",
      annotations: { "workers/tag": BUILD_SHA },
    },
  }, BUILD_SHA);
  assert.equal(result.versionId, "new");
});

test("temporary workflow is manual-only, exact-targeted and rollback-capable", async () => {
  const workflow = await readFile(
    new URL(
      "../.github/workflows/deploy-cloudflare-production-temporary-non-eu.yml",
      import.meta.url,
    ),
    "utf8",
  );
  assert.match(workflow, /^on:\r?\n  workflow_dispatch:/m);
  assert.doesNotMatch(workflow, /^\s+push:/m);
  assert.match(workflow, /refs\/heads\/main/);
  assert.match(workflow, /I_APPROVE_TEMPORARY_NON_EU_DATA_RESIDENCY/);
  assert.match(workflow, /account-secrets-store-edit:verified/);
  assert.match(workflow, /environment:\r?\n      name: production/);
  assert.match(workflow, /secrets\.CLOUDFLARE_API_TOKEN/);
  assert.match(workflow, /vars\.CLOUDFLARE_SECRETS_STORE_ID/);
  assert.match(workflow, /vars\.INTAKE_PII_KEY_CURRENT_SECRET_NAME/);
  assert.match(workflow, /vars\.INTAKE_PII_KEY_ID/);
  assert.match(workflow, new RegExp(EXPECTED_D1_DATABASE_ID));
  assert.match(workflow, new RegExp(EXPECTED_R2_BUCKET_NAME));
  assert.match(workflow, /config\.services = \[\]/);
  assert.match(workflow, /AZYLGO_PROCESSING_MODE: EXPECTED_PROCESSING_MODE/);
  assert.match(workflow, /INTAKE_R2_JURISDICTION: "default"/);
  assert.match(
    workflow,
    /r2 bucket cors set[\s\S]*r2-temporary-non-eu-cors\.json[\s\S]*--force/,
  );
  assert.match(
    workflow,
    /r2 bucket lifecycle set[\s\S]*r2-temporary-non-eu-lifecycle\.json[\s\S]*--force/,
  );
  assert.doesNotMatch(workflow, /--jurisdiction/);
  assert.doesNotMatch(workflow, /randomBytes|wrangler secret put/);

  const capture = workflow.indexOf("Capture active Worker version");
  const policies = workflow.indexOf("Apply exact default R2 browser-upload policies");
  const migration = workflow.indexOf("Apply reviewed additive D1 migrations");
  const deploy = workflow.indexOf("Deploy exact temporary production Worker");
  const postDeploy = workflow.indexOf("--post-deploy");
  const branded = workflow.indexOf("ensure-cloudflare-domains.mjs --verify-only");
  const rollback = workflow.indexOf("wrangler rollback");
  assert.ok(capture >= 0);
  assert.ok(policies > capture);
  assert.ok(migration > policies);
  assert.ok(deploy > migration);
  assert.ok(postDeploy > deploy);
  assert.ok(branded > postDeploy);
  assert.ok(rollback > branded);
  assert.match(workflow, /--tag "\$GITHUB_SHA"/);
  assert.match(workflow, /Temporary non-EU production approved and verified/);
});

test("strict EU workflow remains separate from the temporary release", async () => {
  const strictWorkflow = await readFile(
    new URL("../.github/workflows/deploy-cloudflare-production.yml", import.meta.url),
    "utf8",
  );
  assert.match(strictWorkflow, /verify-intake-production-gates\.mjs/);
  assert.match(strictWorkflow, /AZYLGO_CF_EU_DATA_LOCALIZATION_VERIFIED/);
  assert.doesNotMatch(strictWorkflow, /temporary-non-eu-owner-approved/);
  assert.doesNotMatch(strictWorkflow, /I_APPROVE_TEMPORARY_NON_EU_DATA_RESIDENCY/);
});
