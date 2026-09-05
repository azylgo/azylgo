import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";

export const CONFIG_FILES = Object.freeze([
  "audit.wrangler.jsonc",
  "processing.wrangler.jsonc",
  "export.wrangler.jsonc",
  "deletion.wrangler.jsonc",
  "maintenance.wrangler.jsonc",
  "notifications.wrangler.jsonc",
  "staff.wrangler.jsonc",
]);

export const DOSSIER_MIGRATION_FILES = Object.freeze([
  "0027_dossier_core_and_legacy_links.sql",
  "0028_dossier_documents_and_provenance.sql",
  "0029_dossier_processing_and_candidates.sql",
  "0030_dossier_evidence_proceedings_and_deadlines.sql",
  "0031_dossier_iam_grants_and_audit.sql",
  "0032_dossier_reviews_and_collaboration.sql",
  "0033_dossier_drafts_exports_and_submissions.sql",
  "0034_dossier_privacy_retention_and_deletion.sql",
  "0035_dossier_governance_and_operations.sql",
  "0036_dossier_integrity_guards.sql",
  "0037_dossier_admin_exports_and_delivery.sql",
  "0038_dossier_document_assembly.sql",
  "0039_dossier_grounded_drafting.sql",
  "0040_dossier_document_packages_and_translation.sql",
]);

const INFRA_DIR = new URL("../infra/cloudflare/", import.meta.url);
const REPOSITORY_ROOT = new URL("../", import.meta.url);
const DRIZZLE_DIR = new URL("../drizzle/", import.meta.url);
const EXPECTED_SCHEMA_VERSION = "0040";
const PRIVATE_AI_WORKER = "azylgo-private-ai-eu";
const EXPECTED_CONFIG_IDENTITIES = Object.freeze(new Map([
  ["audit.wrangler.jsonc", ["azylgo-audit-eu", "../../worker/audit-entry.ts"]],
  ["processing.wrangler.jsonc", ["azylgo-processing-eu", "../../worker/dossier-processing-entry.ts"]],
  ["export.wrangler.jsonc", ["azylgo-exports-eu", "../../worker/export-entry.ts"]],
  ["deletion.wrangler.jsonc", ["azylgo-deletions-eu", "../../worker/deletion-entry.ts"]],
  ["maintenance.wrangler.jsonc", ["azylgo-maintenance-eu", "../../worker/maintenance-entry.ts"]],
  ["notifications.wrangler.jsonc", ["azylgo-notifications-eu", "../../worker/notifications-entry.ts"]],
  ["staff.wrangler.jsonc", ["azylgo-staff", "../../dist/staff/server/index.js"]],
]));
const RENDERABLE_PLACEHOLDERS = Object.freeze([
  "__ACCESS_APPLICATION_AUD__",
  "__ACCESS_TEAM_DOMAIN__",
  "__AUDIT_D1_ID__",
  "__CORE_D1_ID__",
  "__SECRETS_STORE_ID__",
]);
const PLACEHOLDER_PATTERN = /__[A-Z0-9_]+__/g;

function serviceBindings(config) {
  return config.services ?? [];
}

function exactService(config, binding, service) {
  assert.ok(
    serviceBindings(config).some((entry) => entry.binding === binding && entry.service === service),
    `${config.name}: ${binding} must target ${service}`,
  );
}

export async function verifyDossierMigrationState() {
  const [release, journal, names] = await Promise.all([
    readFile(new URL("release.json", REPOSITORY_ROOT), "utf8").then(JSON.parse),
    readFile(new URL("meta/_journal.json", DRIZZLE_DIR), "utf8").then(JSON.parse),
    readdir(DRIZZLE_DIR),
  ]);
  assert.equal(
    release.schemaVersion,
    EXPECTED_SCHEMA_VERSION,
    `release.json must pin schema ${EXPECTED_SCHEMA_VERSION}`,
  );
  const migrationFiles = names
    .filter((name) => /^\d{4}_.+\.sql$/.test(name))
    .sort();
  assert.equal(
    migrationFiles.at(-1),
    DOSSIER_MIGRATION_FILES.at(-1),
    `latest migration must match schema ${EXPECTED_SCHEMA_VERSION}`,
  );
  assert.deepEqual(
    migrationFiles.filter((name) => Number.parseInt(name.slice(0, 4), 10) >= 27),
    DOSSIER_MIGRATION_FILES,
    "dossier migration suffix must be the exact continuous 0027-0040 sequence",
  );
  const journalTags = (journal.entries ?? [])
    .filter((entry) => Number(entry.idx) >= 27)
    .map((entry) => `${String(entry.idx).padStart(4, "0")}_${entry.tag.slice(5)}.sql`);
  assert.deepEqual(
    journalTags,
    DOSSIER_MIGRATION_FILES,
    "Drizzle journal must record the exact continuous 0027-0040 dossier suffix",
  );
  return Object.freeze({
    schemaVersion: EXPECTED_SCHEMA_VERSION,
    firstDossierMigration: "0027",
    lastDossierMigration: EXPECTED_SCHEMA_VERSION,
    dossierMigrations: DOSSIER_MIGRATION_FILES.length,
  });
}

export async function loadFullReleaseConfigs() {
  return await Promise.all(CONFIG_FILES.map(async (name) => {
    const source = await readFile(new URL(name, INFRA_DIR), "utf8");
    return { name, source, config: JSON.parse(source) };
  }));
}

export async function verifyFullRelease() {
  const [configs, migrationState] = await Promise.all([
    loadFullReleaseConfigs(),
    verifyDossierMigrationState(),
  ]);
  assert.equal(configs.length, 7, "full release must contain exactly seven rendered Worker configs");
  assert.equal(CONFIG_FILES.includes("private-ai.wrangler.jsonc"), false,
    "private AI is an external prerequisite, not a full-release render target");

  const names = new Set();
  const observedPlaceholders = new Set();
  for (const { name, source, config } of configs) {
    const [expectedName, expectedMain] = EXPECTED_CONFIG_IDENTITIES.get(name) ?? [];
    assert.equal(config.name, expectedName, `${name}: Worker name mismatch`);
    assert.equal(config.main, expectedMain, `${name}: Worker entry point mismatch`);
    assert.equal(config.compatibility_date, "2026-08-31", `${name}: pinned compatibility date`);
    assert.equal(config.workers_dev, false, `${name}: workers.dev disabled`);
    assert.equal(config.preview_urls, false, `${name}: preview URLs disabled`);
    assert.equal(config.observability?.enabled, true, `${name}: observability enabled`);
    assert.equal("ai" in config, false, `${name}: external AI binding forbidden`);
    assert.equal(names.has(config.name), false, `${name}: duplicate Worker name`);
    names.add(config.name);
    for (const placeholder of source.match(PLACEHOLDER_PATTERN) ?? []) {
      assert.ok(RENDERABLE_PLACEHOLDERS.includes(placeholder), `${name}: unknown placeholder ${placeholder}`);
      observedPlaceholders.add(placeholder);
    }
    for (const bucket of config.r2_buckets ?? []) {
      assert.equal(bucket.jurisdiction, "eu", `${name}/${bucket.binding}: EU R2 binding required`);
    }
    for (const consumer of config.queues?.consumers ?? []) {
      assert.match(consumer.dead_letter_queue ?? "", /-dlq-eu$/, `${name}: DLQ required`);
      assert.ok(consumer.max_retries > 0, `${name}: bounded retries required`);
    }
    if (name !== "staff.wrangler.jsonc") {
      assert.equal(config.routes, undefined, `${name}: private Worker has no route`);
    }
  }
  assert.deepEqual(
    [...observedPlaceholders].sort(),
    [...RENDERABLE_PLACEHOLDERS].sort(),
    "full release must expose exactly the five reviewed render placeholders",
  );

  const staff = configs.find((entry) => entry.name === "staff.wrangler.jsonc")?.config;
  assert.deepEqual(staff.routes, [{ pattern: "staff.azylgo.pl", custom_domain: true }]);
  assert.equal(staff.vars.ACCESS_TEAM_DOMAIN, "__ACCESS_TEAM_DOMAIN__");
  assert.equal(staff.vars.ACCESS_AUD, "__ACCESS_APPLICATION_AUD__");
  assert.deepEqual(
    staff.r2_buckets.filter((bucket) => bucket.binding === "ORIGINALS"),
    [{ binding: "ORIGINALS", bucket_name: "azylgo-documents", jurisdiction: "eu", remote: true }],
    "staff must inspect originals from the existing apex upload bucket",
  );
  exactService(staff, "PRIVATE_AI_SERVICE", PRIVATE_AI_WORKER);

  const audit = configs.find((entry) => entry.name === "audit.wrangler.jsonc")?.config;
  assert.deepEqual(audit.d1_databases, [{
    binding: "AUDIT_DB",
    database_name: "azylgo-audit-eu",
    database_id: "__AUDIT_D1_ID__",
    remote: true,
  }]);
  assert.deepEqual(audit.r2_buckets, [{
    binding: "AUDIT_ARCHIVE",
    bucket_name: "azylgo-audit-archive-eu",
    jurisdiction: "eu",
    remote: true,
  }]);

  const processing = configs.find((entry) => entry.name === "processing.wrangler.jsonc")?.config;
  assert.deepEqual(
    processing.r2_buckets.filter((bucket) => bucket.binding === "BUCKET"),
    [{ binding: "BUCKET", bucket_name: "azylgo-documents", jurisdiction: "eu", remote: true }],
    "processing must read originals from the existing apex upload bucket",
  );
  assert.equal(processing.containers[0].constraints.jurisdiction, "eu");
  assert.equal(processing.containers[0].ssh.enabled, false);
  assert.equal(processing.workflows[0].class_name, "DocumentProcessingWorkflow");
  assert.deepEqual(processing.secrets_store_secrets, [
    {
      binding: "INTAKE_PII_KEY",
      store_id: "__SECRETS_STORE_ID__",
      secret_name: "azylgo-intake-pii-current",
    },
    {
      binding: "NORMALIZED_PDF_CALLBACK_HMAC",
      store_id: "__SECRETS_STORE_ID__",
      secret_name: "azylgo-normalized-pdf-callback-hmac",
    },
  ]);
  exactService(processing, "PRIVATE_AI_SERVICE", PRIVATE_AI_WORKER);

  const exporter = configs.find((entry) => entry.name === "export.wrangler.jsonc")?.config;
  assert.deepEqual(exporter.queues.consumers.map((consumer) => consumer.queue), ["azylgo-dossier-exports-eu"]);
  assert.ok(exporter.r2_buckets.some((bucket) => bucket.binding === "EXPORTS"));
  assert.deepEqual(
    exporter.r2_buckets.filter((bucket) => bucket.binding === "DOCUMENTS"),
    [{ binding: "DOCUMENTS", bucket_name: "azylgo-documents", jurisdiction: "eu", remote: true }],
    "export must read originals from the existing apex upload bucket",
  );
  assert.deepEqual(exporter.services, [{ binding: "ASSET_SERVICE", service: "azylgo" }]);
  assert.deepEqual(exporter.secrets_store_secrets, [{
    binding: "INTAKE_PII_KEY_CURRENT",
    store_id: "__SECRETS_STORE_ID__",
    secret_name: "azylgo-intake-pii-current",
  }]);

  const deletion = configs.find((entry) => entry.name === "deletion.wrangler.jsonc")?.config;
  assert.deepEqual(deletion.queues.consumers.map((consumer) => consumer.queue), ["azylgo-dossier-deletions-eu"]);
  assert.deepEqual(deletion.queues.producers, [
    { binding: "DOSSIER_DELETION_QUEUE", queue: "azylgo-dossier-deletions-eu" },
  ]);
  assert.deepEqual(
    deletion.r2_buckets.map((bucket) => bucket.binding).sort(),
    ["DERIVATIVES", "DOCUMENTS", "EXPORTS"],
  );
  assert.deepEqual(
    deletion.r2_buckets.filter((bucket) => bucket.binding === "DOCUMENTS"),
    [{ binding: "DOCUMENTS", bucket_name: "azylgo-documents", jurisdiction: "eu", remote: true }],
    "deletion must remove originals from the existing apex upload bucket",
  );

  const notifications = configs.find((entry) => entry.name === "notifications.wrangler.jsonc")?.config;
  assert.deepEqual(notifications.services, [{ binding: "NOTIFICATION_RESOLVER", service: "azylgo" }]);
  assert.deepEqual(notifications.secrets_store_secrets, [{
    binding: "INTERNAL_NOTIFICATION_HMAC_SECRET",
    store_id: "__SECRETS_STORE_ID__",
    secret_name: "azylgo-internal-notification-hmac",
  }]);

  const manifest = JSON.parse(await readFile(new URL("resource-manifest.json", INFRA_DIR), "utf8"));
  assert.equal(manifest.schemaVersion, 1);
  assert.equal(manifest.dataBoundary, "eu");
  const expectedManifestWorkers = [...EXPECTED_CONFIG_IDENTITIES.values()]
    .map(([name]) => name)
    .concat(PRIVATE_AI_WORKER)
    .sort();
  assert.deepEqual(
    manifest.workers.map((worker) => worker.name).sort(),
    expectedManifestWorkers,
    "resource manifest must contain the seven release targets plus private AI prerequisite",
  );
  for (const [workerName] of EXPECTED_CONFIG_IDENTITIES.values()) {
    const worker = manifest.workers.find((entry) => entry.name === workerName);
    assert.equal(
      worker?.public,
      workerName === "azylgo-staff",
      `${workerName}: resource manifest public policy mismatch`,
    );
  }
  const privateAi = manifest.workers.find((worker) => worker.name === PRIVATE_AI_WORKER);
  assert.deepEqual(privateAi, {
    name: PRIVATE_AI_WORKER,
    public: false,
    data: "sealed-content-gateway",
    state: "pending-attestation",
    mode: "inference-only",
    trainingAllowed: false,
    authority: "external-prerequisite",
  }, "private AI must remain a separately attested external prerequisite");
  assert.deepEqual(manifest.privateAi, {
    runtimeEgress: "default-deny",
    runtimeTransport: "workers-vpc-private-tunnel-hmac",
    dossierPayload: "sealed-only",
    modelRevisionAndDigestRequired: true,
    challengerPromotion: "synthetic-eval-only",
    realDossierEvalAllowed: false,
  }, "external private AI prerequisite must retain the fail-closed data boundary");
  assert.ok(manifest.r2.every((bucket) => bucket.jurisdiction === "eu" && bucket.publicAccess === false));
  assert.equal(manifest.r2.some((bucket) => bucket.name === "azylgo-documents"), true);
  assert.equal(manifest.r2.some((bucket) => bucket.name === "azylgo-documents-eu"), false);
  assert.deepEqual(
    manifest.r2
      .filter((bucket) => Object.hasOwn(bucket, "abortIncompleteMultipartUploadsAfterSeconds"))
      .map(({ name, abortIncompleteMultipartUploadsAfterSeconds }) => ({
        name,
        abortIncompleteMultipartUploadsAfterSeconds,
      })),
    [{
      name: "azylgo-derivatives-eu",
      abortIncompleteMultipartUploadsAfterSeconds: 86_400,
    }],
    "only the derivatives bucket must require the reviewed 24-hour incomplete multipart lifecycle",
  );
  assert.equal(
    new Set(manifest.requiredControlPlaneGates).size,
    manifest.requiredControlPlaneGates.length,
    "required control-plane gates must be unique",
  );
  assert.ok(
    manifest.requiredControlPlaneGates.includes("r2-derivatives-incomplete-multipart-abort-lifecycle"),
    "the derivatives incomplete multipart lifecycle must block production",
  );
  assert.equal(manifest.externalAi.dossierContentAllowed, false);
  assert.equal(manifest.externalAi.bindingsAllowedOnContentWorkers, false);
  assert.deepEqual(manifest.internalServiceAuth, {
    notificationResolver: "service-binding-plus-hmac",
    secretName: "azylgo-internal-notification-hmac",
    publicHostnameRejected: true,
  });
  return {
    configs: configs.length,
    gates: manifest.requiredControlPlaneGates.length,
    externalPrerequisites: 1,
    ...migrationState,
  };
}

export async function main(args = process.argv.slice(2)) {
  if (args.length !== 0 && !(args.length === 1 && args[0] === "--check")) {
    throw new Error("Usage: node scripts/verify-cloudflare-full-release.mjs [--check]");
  }
  const result = await verifyFullRelease();
  console.log(JSON.stringify({ ok: true, ...result }));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  await main();
}
