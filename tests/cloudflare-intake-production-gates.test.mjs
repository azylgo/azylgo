import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  EXPECTED_DLS_ATTESTATION,
  EXPECTED_MAIN_SERVICE_BINDINGS,
  EXPECTED_MULTIPART_ABORT_SECONDS,
  EXPECTED_R2_CORS,
  EXPECTED_RECONCILE_ARM_ATTESTATION,
  REQUIRED_PII_SECRET_STORE_BINDINGS,
  REQUIRED_WORKER_SECRETS,
  assertCustomerMetadataBoundary,
  assertDataLocalizationAttestation,
  assertEuD1,
  assertEuR2Inventory,
  assertInternalWorkerSettings,
  assertPiiSecretStoreConfig,
  assertPrivateR2,
  assertR2CorsPolicy,
  assertR2MultipartLifecycle,
  assertReconcileSchedulerAttestation,
  assertRegionalServices,
  assertWorkerBindings,
  assertWorkerSubdomainDisabled,
  validateProductionConfig,
} from "../scripts/verify-intake-production-gates.mjs";

function productionConfig() {
  return {
    workers_dev: false,
    preview_urls: false,
    routes: [
      { pattern: "azylgo.pl", custom_domain: true },
      { pattern: "app.azylgo.pl", custom_domain: true },
      { pattern: "admin.azylgo.pl", custom_domain: true },
    ],
    images: { binding: "IMAGES" },
    vars: {
      AZYLGO_INTAKE_R1_ENABLED: "true",
      AZYLGO_ADMIN_UI_ENABLED: "true",
      AZYLGO_REVIEW_UI_ENABLED: "false",
      AZYLGO_POST_REVIEW_UNLOCK_ENABLED: "false",
      INTAKE_R2_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
      INTAKE_R2_BUCKET_NAME: "azylgo-documents",
      INTAKE_PII_KEY_ID: "r1-current",
    },
    services: EXPECTED_MAIN_SERVICE_BINDINGS.map((binding) => ({ ...binding })),
    secrets: { required: [...REQUIRED_WORKER_SECRETS] },
    secrets_store_secrets: [{
      binding: "INTAKE_PII_KEY_CURRENT",
      store_id: "22222222222222222222222222222222",
      secret_name: "intake-pii-current",
    }],
    d1_databases: [{
      binding: "DB",
      database_name: "azylgo-portal",
      database_id: "11111111-1111-1111-1111-111111111111",
    }],
    r2_buckets: [{
      binding: "BUCKET",
      bucket_name: "azylgo-documents",
      jurisdiction: "eu",
    }],
  };
}

test("source and generated configs are branded-only and keep review surfaces off", () => {
  const config = productionConfig();
  assert.deepEqual(validateProductionConfig(config, { requireResources: true }).hostnames, [
    "admin.azylgo.pl",
    "app.azylgo.pl",
    "azylgo.pl",
  ]);

  const deployConfig = { ...config, queues: { producers: [], consumers: [] } };
  delete deployConfig.secrets;
  assert.deepEqual(validateProductionConfig(deployConfig, {
    requireResources: true,
    requireSecretDeclarations: false,
  }).hostnames, ["admin.azylgo.pl", "app.azylgo.pl", "azylgo.pl"]);

  assert.throws(
    () => validateProductionConfig({ ...config, workers_dev: true }, { requireResources: true }),
    /workers_dev must be false/i,
  );
  assert.throws(
    () => validateProductionConfig({ ...config, preview_urls: true }, { requireResources: true }),
    /preview_urls must be false/i,
  );
  assert.throws(
    () => validateProductionConfig({
      ...config,
      vars: { ...config.vars, AZYLGO_REVIEW_UI_ENABLED: "true" },
    }, { requireResources: true }),
    /AZYLGO_REVIEW_UI_ENABLED must be false/,
  );
  assert.throws(
    () => validateProductionConfig({ ...config, services: [] }, { requireResources: true }),
    /must bind only the EU intake processor/i,
  );
  assert.throws(
    () => validateProductionConfig({ ...config, images: undefined }, { requireResources: true }),
    /must declare the IMAGES binding/i,
  );
  assert.throws(
    () => validateProductionConfig({ ...config, ai: { binding: "AI" } }, { requireResources: true }),
    /Workers AI is not allowed/i,
  );
  assert.throws(
    () => validateProductionConfig({
      ...config,
      queues: { producers: [{ binding: "INTAKE_QUEUE", queue: "intake" }], consumers: [] },
    }, { requireResources: true }),
    /Queue bindings are not allowed/i,
  );
  assert.throws(
    () => validateProductionConfig({ ...config, triggers: { crons: ["0 * * * *"] } }, { requireResources: true }),
    /Cron triggers are not allowed/i,
  );
});

test("PII key material is bound from Secrets Store and key IDs stay non-secret", () => {
  const config = productionConfig();
  assert.deepEqual(assertPiiSecretStoreConfig(config), REQUIRED_PII_SECRET_STORE_BINDINGS);
  const rotating = {
    ...config,
    vars: { ...config.vars, INTAKE_PII_PREVIOUS_KEY_ID: "r1-previous" },
    secrets_store_secrets: [
      ...config.secrets_store_secrets,
      {
        binding: "INTAKE_PII_KEY_PREVIOUS",
        store_id: "22222222222222222222222222222222",
        secret_name: "intake-pii-previous",
      },
    ],
  };
  assert.deepEqual(assertPiiSecretStoreConfig(rotating), [
    "INTAKE_PII_KEY_CURRENT",
    "INTAKE_PII_KEY_PREVIOUS",
  ]);
  assert.throws(() => assertPiiSecretStoreConfig({
    ...config,
    secrets_store_secrets: [],
  }), /INTAKE_PII_KEY_CURRENT must be one concrete Secrets Store binding/i);
  assert.throws(() => validateProductionConfig({
    ...config,
    secrets: { required: [...REQUIRED_WORKER_SECRETS, "INTAKE_PII_KEY_CURRENT"] },
  }, { requireResources: true }), /PII key material must use Secrets Store bindings/i);
  assert.throws(() => assertPiiSecretStoreConfig({
    ...config,
    vars: { ...config.vars, INTAKE_PII_KEY_ID: "invalid key id" },
  }), /non-secret key identifier/i);
});
test("the external DLS attestation is exact and cannot degrade to a boolean", () => {
  assert.equal(assertDataLocalizationAttestation(EXPECTED_DLS_ATTESTATION), true);
  for (const value of ["", "true", "eu", "regional-services-eu"]) {
    assert.throws(() => assertDataLocalizationAttestation(value), /has not attested Enterprise DLS/i);
  }
});

test("the EU reconciliation alarm requires a separate exact operator attestation", () => {
  assert.equal(assertReconcileSchedulerAttestation(EXPECTED_RECONCILE_ARM_ATTESTATION), true);
  assert.throws(() => assertReconcileSchedulerAttestation("true"), /manually armed and health-verified/i);
});

test("internal processor and EU alarm scheduler bindings are exact and constant-only", () => {
  const input = {
    processorBindings: [
      { name: "INTAKE_PROCESSOR", type: "durable_object_namespace", class_name: "IntakeProcessorContainer" },
      { name: "DB", type: "d1", id: "11111111-1111-1111-1111-111111111111" },
      { name: "BUCKET", type: "r2_bucket", bucket_name: "azylgo-documents" },
      {
        name: "INTAKE_PII_KEY_CURRENT",
        type: "secrets_store_secret",
        store_id: "22222222222222222222222222222222",
        secret_name: "intake-pii-current",
      },
      { name: "INTAKE_PII_KEY_ID", type: "plain_text", text: "r1-current" },
      { name: "INTAKE_PROCESSOR_VERSION", type: "plain_text", text: "intake-r1" },
    ],
    schedulerBindings: [
      {
        name: "INTAKE_PROCESSING_RECONCILE_SCHEDULER",
        type: "durable_object_namespace",
        class_name: "IntakeProcessingReconcileScheduler",
      },
      {
        name: "INTAKE_PROCESSING_SERVICE",
        type: "service",
        service: "azylgo-intake-processing-eu",
      },
    ],
    databaseId: "11111111-1111-1111-1111-111111111111",
    bucketName: "azylgo-documents",
    secretStoreId: "22222222222222222222222222222222",
    piiCurrentSecretName: "intake-pii-current",
    piiKeyId: "r1-current",
  };
  assert.equal(assertInternalWorkerSettings(input), true);
  assert.throws(() => assertInternalWorkerSettings({
    ...input,
    schedulerBindings: [...input.schedulerBindings, { name: "DB", type: "d1" }],
  }), /constant-only reconciliation scheduler/i);
  assert.throws(() => assertInternalWorkerSettings({
    ...input,
    processorBindings: [...input.processorBindings, { name: "AI", type: "ai" }],
  }), /EU processor bindings are not the exact reviewed set/i);
});
test("existing D1 and R2 resources must be uniquely EU and the bucket private", () => {
  assert.equal(assertEuD1({
    uuid: "11111111-1111-1111-1111-111111111111",
    name: "azylgo-portal",
    jurisdiction: "eu",
  }, {
    databaseId: "11111111-1111-1111-1111-111111111111",
    databaseName: "azylgo-portal",
  }), true);
  assert.throws(() => assertEuD1({
    uuid: "11111111-1111-1111-1111-111111111111",
    name: "azylgo-portal",
  }, {
    databaseId: "11111111-1111-1111-1111-111111111111",
    databaseName: "azylgo-portal",
  }), /not the expected EU-jurisdiction resource/i);

  assert.equal(assertEuR2Inventory({
    euBuckets: [{ name: "azylgo-documents", jurisdiction: "eu" }],
    defaultBuckets: [],
  }, "azylgo-documents").jurisdiction, "eu");
  assert.throws(() => assertEuR2Inventory({
    euBuckets: [{ name: "azylgo-documents", jurisdiction: "eu" }],
    defaultBuckets: [{ name: "azylgo-documents", jurisdiction: "default" }],
  }, "azylgo-documents"), /same-named default-jurisdiction/i);

  assert.equal(assertPrivateR2({
    managedDomain: { enabled: false },
    customDomains: [{ domain: "disabled.example", enabled: false }],
  }), true);
  assert.throws(() => assertPrivateR2({
    managedDomain: { enabled: true },
    customDomains: [],
  }), /r2\.dev public domain must be disabled/i);

  const cors = { rules: [{
    allowed: {
      origins: [...EXPECTED_R2_CORS.origins],
      methods: ["PUT"],
      headers: ["Content-Type", "If-None-Match", "x-amz-meta-upload"],
    },
    exposeHeaders: ["ETag"],
    maxAgeSeconds: 900,
  }] };
  assert.equal(assertR2CorsPolicy(cors), true);
  assert.throws(() => assertR2CorsPolicy({
    rules: [{ ...cors.rules[0], allowed: { ...cors.rules[0].allowed, origins: ["*"] } }],
  }), /CORS policy must be exact/i);

  const lifecycle = { rules: [{
    enabled: true,
    conditions: { prefix: "" },
    abortMultipartUploadsTransition: {
      condition: { type: "Age", maxAge: EXPECTED_MULTIPART_ABORT_SECONDS },
    },
  }] };
  assert.equal(assertR2MultipartLifecycle(lifecycle), true);
  assert.throws(() => assertR2MultipartLifecycle({
    rules: [{ ...lifecycle.rules[0], conditions: { prefix: "partial/" } }],
  }), /exactly 24 hours/i);
});

test("regional execution, CMB, bindings and fallback routes fail closed", () => {
  assert.equal(assertRegionalServices("azylgo.pl", {
    hostname: "azylgo.pl",
    region_key: "eu",
  }), true);
  assert.throws(() => assertRegionalServices("azylgo.pl", {
    hostname: "azylgo.pl",
    region_key: "us",
  }), /not verified as a Regional Services EU hostname/i);

  assert.equal(assertCustomerMetadataBoundary({
    regions: "eu",
    allow_out_of_region_access: false,
  }), true);
  assert.throws(() => assertCustomerMetadataBoundary({
    regions: "eu",
    allow_out_of_region_access: true,
  }), /out-of-region access disabled/i);

  assert.equal(assertWorkerSubdomainDisabled({
    enabled: false,
    previews_enabled: false,
  }), true);
  assert.throws(() => assertWorkerSubdomainDisabled({
    enabled: true,
    previews_enabled: false,
  }), /workers\.dev and Worker preview URLs/i);

  const bindings = [
    { name: "ASSETS", type: "assets" },
    { name: "IMAGES", type: "images" },
    { name: "DB", type: "d1" },
    { name: "BUCKET", type: "r2_bucket" },
    {
      name: "INTAKE_PROCESSING_SCHEDULER",
      type: "service",
      service: "azylgo-intake-processing-reconcile-eu",
    },
    {
      name: "INTAKE_PROCESSING_SERVICE",
      type: "service",
      service: "azylgo-intake-processing-eu",
    },
    {
      name: "INTAKE_PII_KEY_CURRENT",
      type: "secrets_store_secret",
      store_id: "22222222222222222222222222222222",
      secret_name: "intake-pii-current",
    },
    { name: "AZYLGO_INTAKE_R1_ENABLED", type: "plain_text", text: "true" },
    { name: "AZYLGO_ADMIN_UI_ENABLED", type: "plain_text", text: "true" },
    { name: "AZYLGO_REVIEW_UI_ENABLED", type: "plain_text", text: "false" },
    { name: "AZYLGO_POST_REVIEW_UNLOCK_ENABLED", type: "plain_text", text: "false" },
  ];
  assert.equal(assertWorkerBindings({
    bindings,
    secretNames: [...REQUIRED_WORKER_SECRETS],
    expectedPiiCurrent: {
      storeId: "22222222222222222222222222222222",
      secretName: "intake-pii-current",
    },
  }), true);
  assert.throws(() => assertWorkerBindings({
    bindings: [...bindings, { name: "INTAKE_QUEUE", type: "queue" }],
    secretNames: [...REQUIRED_WORKER_SECRETS],
  }), /Queue bindings are present/i);
  assert.throws(() => assertWorkerBindings({
    bindings: bindings.map((binding) => binding.name === "INTAKE_PII_KEY_CURRENT"
      ? { ...binding, type: "secret_text" }
      : binding),
    secretNames: [...REQUIRED_WORKER_SECRETS, "INTAKE_PII_KEY_CURRENT"],
  }), /production bindings are missing|ordinary Worker secret/i);
});

test("production workflow audits existing resources and never provisions secrets or fallback URLs", async () => {
  const workflow = await readFile(
    new URL("../.github/workflows/deploy-intake-r1-production.yml", import.meta.url),
    "utf8",
  );
  assert.match(workflow, /url: https:\/\/azylgo\.pl/);
  assert.match(workflow, /vars\.CLOUDFLARE_D1_DATABASE_ID/);
  assert.match(workflow, /vars\.AZYLGO_CF_EU_DATA_LOCALIZATION_VERIFIED/);
  assert.match(workflow, /vars\.AZYLGO_RECONCILE_SCHEDULER_ARM_VERIFIED/);
  assert.match(workflow, /verify-intake-production-gates\.mjs --config dist\/server\/wrangler\.json/);
  assert.match(workflow, /verify-intake-production-gates\.mjs --post-deploy/);
  assert.match(workflow, /ensure-cloudflare-domains\.mjs --verify-only/);
  assert.match(workflow, /secrets\.CLOUDFLARE_AUDIT_TOKEN/);
  assert.match(workflow, /secrets\.CLOUDFLARE_DEPLOY_TOKEN/);
  assert.match(workflow, /Audit and deployment credentials must be distinct/);
  assert.match(workflow, /delete config\.ai/);
  assert.match(workflow, /delete config\.secrets/);
  assert.match(workflow, /INTAKE_PII_KEY_PREVIOUS_SECRET_NAME/);
  assert.match(workflow, /INTAKE_PII_PREVIOUS_KEY_ID/);
  assert.doesNotMatch(workflow, /config\.secrets\s*=/);
  const migration = workflow.indexOf("Apply additive D1 migrations before code deployment");
  const deploy = workflow.indexOf("Deploy Worker with complete production bindings");
  assert.ok(migration >= 0 && deploy > migration);
  assert.doesNotMatch(workflow, /Reconcile Cloudflare D1 and R2|randomBytes|method:\s*"POST"[^]*d1\/database/);
  assert.doesNotMatch(workflow, /ensure-cloudflare-workers-dev\.mjs|viachaslaupanasiuk95\.workers\.dev/);
  assert.doesNotMatch(workflow, /continue-on-error:\s*true/);
  assert.doesNotMatch(workflow, /CLOUDFLARE_API_TOKEN=.*GITHUB_ENV/);
});

test("preflight checks exact R2 CORS, 24-hour multipart cleanup and CSP endpoint", async () => {
  const verifier = await readFile(
    new URL("../scripts/verify-intake-production-gates.mjs", import.meta.url),
    "utf8",
  );
  assert.match(verifier, /\$\{bucketApiPath\}\/cors/);
  assert.match(verifier, /\$\{bucketApiPath\}\/lifecycle/);
  assert.match(verifier, /EXPECTED_MULTIPART_ABORT_SECONDS = 24 \* 60 \* 60/);

  const worker = await readFile(new URL("../worker/index.ts", import.meta.url), "utf8");
  assert.match(worker, /R2_ACCOUNT_ID_PATTERN = \/\^\[a-f0-9\]\{32\}\$\/i/);
  assert.match(worker, /intakeR2Jurisdiction: unknown = "eu"/);
  assert.match(worker, /jurisdiction === "eu" \|\| jurisdiction === "default"/);
  assert.match(worker, /const regionalLabel = jurisdiction === "eu" \? "\.eu" : ""/);
  assert.match(worker, /https:\/\/\$\{accountId\}\$\{regionalLabel\}\.r2\.cloudflarestorage\.com/);
  assert.match(worker, /contentSecurityPolicy\(env\.INTAKE_R2_ACCOUNT_ID, env\.INTAKE_R2_JURISDICTION\)/);
  assert.doesNotMatch(worker, /connect-src[^\n]*\*/);
});
test("checked-in Wrangler config declares branded routes and secret names without values", async () => {
  const config = JSON.parse(await readFile(new URL("../config/wrangler.intake-r1.jsonc", import.meta.url), "utf8"));
  validateProductionConfig(config);
  for (const name of REQUIRED_WORKER_SECRETS) {
    assert.ok(config.secrets.required.includes(name));
    assert.equal(Object.hasOwn(config.vars, name), false);
  }
  assert.equal(config.d1_databases, undefined);
  assert.equal(config.r2_buckets, undefined);
  assert.equal(config.ai, undefined);
  assert.equal(config.secrets.required.includes("INTAKE_PII_KEY_CURRENT"), false);
  assert.equal(config.secrets_store_secrets, undefined);
});
