// Shared with the already successful full-cabinet release. References only;
// secret values are never fetched or changed by this configuration step.
import { readFile, writeFile } from "node:fs/promises";

const configPath = "dist/server/wrangler.json";
const config = JSON.parse(await readFile(configPath, "utf8"));
const databaseId = String(process.env.CLOUDFLARE_D1_DATABASE_ID || "").trim();
const buildSha = String(process.env.GITHUB_SHA || "").trim().toLowerCase();
const accountId = String(process.env.CLOUDFLARE_ACCOUNT_ID || "").trim();
const workerName = String(process.env.CLOUDFLARE_WORKER_NAME || "").trim();
const token = String(process.env.CLOUDFLARE_API_TOKEN || "").trim();
const authEmailSender = String(process.env.AZYLGO_AUTH_EMAIL_SENDER || "").trim();
const piiCurrentKeyId = String(process.env.AZYLGO_PII_KEY_ID || "").trim();
const sharedSecretsStoreId = String(process.env.AZYLGO_SECRETS_STORE_ID || "").trim();
if (!/^[a-f0-9-]{32,64}$/i.test(databaseId)) {
  throw new Error("Production D1 ID is invalid.");
}
if (!/^[a-f0-9]{40}$/.test(buildSha)) {
  throw new Error("GITHUB_SHA is invalid.");
}
if (authEmailSender !== "no-reply@auth.azylgo.pl") {
  throw new Error("The v1 auth e-mail sender is invalid.");
}
if (!/^[A-Za-z0-9_-]{1,32}$/.test(piiCurrentKeyId)) {
  throw new Error("The current production PII key ID is invalid.");
}
if (!/^[A-Za-z0-9_-]{8,128}$/.test(sharedSecretsStoreId)) {
  throw new Error("The reviewed production Secrets Store ID is invalid.");
}

const settingsUrl = "https://api.cloudflare.com/client/v4/accounts/"
  + encodeURIComponent(accountId)
  + "/workers/scripts/"
  + encodeURIComponent(workerName)
  + "/settings";
const settingsResponse = await fetch(settingsUrl, {
  headers: { authorization: "Bearer " + token, accept: "application/json" },
  signal: AbortSignal.timeout(60_000),
});
const settings = await settingsResponse.json();
if (!settingsResponse.ok || settings.success === false) {
  throw new Error("Unable to read the existing production PII binding.");
}
const existingBindings = Array.isArray(settings?.result?.bindings)
  ? settings.result.bindings
  : [];
const namedBindings = (name) => existingBindings.filter((binding) => binding?.name === name);
const piiBindings = namedBindings("INTAKE_PII_KEY_CURRENT");
if (piiBindings.length !== 1 || piiBindings[0]?.type !== "secrets_store_secret") {
  throw new Error("Production must already have exactly one Secrets Store PII binding.");
}
const piiStoreId = String(piiBindings[0]?.store_id || "").trim();
const piiSecretName = String(piiBindings[0]?.secret_name || "").trim();
if (
  !/^[A-Za-z0-9_-]{1,128}$/.test(piiStoreId)
  || !/^[^\s\u0000-\u001F\u007F]{1,128}$/.test(piiSecretName)
) {
  throw new Error("The existing production PII binding reference is invalid.");
}
if (piiStoreId !== sharedSecretsStoreId) {
  throw new Error("The existing PII binding does not use the reviewed shared Secrets Store.");
}
const currentKeyIdBindings = namedBindings("INTAKE_PII_KEY_ID");
if (
  currentKeyIdBindings.length !== 1
  || currentKeyIdBindings[0]?.type !== "plain_text"
  || String(currentKeyIdBindings[0]?.text || "").trim() !== piiCurrentKeyId
) {
  throw new Error("The deployed current PII key ID does not match the protected release value.");
}

const previousKeyBindings = namedBindings("INTAKE_PII_KEY_PREVIOUS");
const previousKeyIdBindings = namedBindings("INTAKE_PII_PREVIOUS_KEY_ID");
if (previousKeyBindings.length > 1 || previousKeyIdBindings.length > 1) {
  throw new Error("Production has duplicate previous PII key rotation bindings.");
}
if (Boolean(previousKeyBindings.length) !== Boolean(previousKeyIdBindings.length)) {
  throw new Error("Previous PII key binding and key ID must already exist as one atomic pair.");
}
let previousPii;
if (previousKeyBindings.length === 1) {
  const previousKey = previousKeyBindings[0];
  const previousKeyId = previousKeyIdBindings[0];
  const previousStoreId = String(previousKey?.store_id || "").trim();
  const previousSecretName = String(previousKey?.secret_name || "").trim();
  const previousId = String(previousKeyId?.text || "").trim();
  if (
    previousKey?.type !== "secrets_store_secret"
    || previousKeyId?.type !== "plain_text"
    || !/^[A-Za-z0-9_-]{1,128}$/.test(previousStoreId)
    || !/^[^\s\u0000-\u001F\u007F]{1,128}$/.test(previousSecretName)
    || !/^[A-Za-z0-9_-]{1,32}$/.test(previousId)
    || previousId === piiCurrentKeyId
    || (previousStoreId === piiStoreId && previousSecretName === piiSecretName)
  ) {
    throw new Error("The existing previous PII key rotation pair is invalid.");
  }
  previousPii = {
    storeId: previousStoreId,
    secretName: previousSecretName,
    keyId: previousId,
  };
}

config.workers_dev = false;
config.preview_urls = false;
config.routes = [{ pattern: "azylgo.pl", custom_domain: true }];
config.vars = {
  AZYLGO_V118_ENABLED: "true",
  AZYLGO_LIFE_TO_LAW_ENABLED: "true",
  AZYLGO_INTAKE_R1_ENABLED: "true",
  AZYLGO_ADMIN_UI_ENABLED: "false",
  AZYLGO_REVIEW_UI_ENABLED: "false",
  AZYLGO_POST_REVIEW_UNLOCK_ENABLED: "false",
  AZYLGO_DOCUMENT_UPLOAD_MODE: "worker_proxy",
  AZYLGO_BUILD_SHA: buildSha,
  INTAKE_PII_KEY_ID: piiCurrentKeyId,
};
if (previousPii) {
  config.vars.INTAKE_PII_PREVIOUS_KEY_ID = previousPii.keyId;
}
for (const key of [
  "ai",
  "analytics_engine_datasets",
  "browser",
  "containers",
  "dispatch_namespaces",
  "durable_objects",
  "hyperdrive",
  "secrets",
  "send_email",
  "services",
  "vectorize",
  "workflows",
]) {
  delete config[key];
}
config.triggers = { crons: ["17 * * * *", "*/5 * * * *"] };
config.assets = { directory: "../client", binding: "ASSETS" };
config.images = { binding: "IMAGES" };
config.services = [{
  binding: "PRIVATE_AI_SERVICE",
  service: "azylgo-private-ai-eu",
}];
config.queues = {
  producers: [
    { binding: "DOCUMENT_PROCESSING_QUEUE", queue: "azylgo-document-processing-eu" },
    { binding: "NOTIFICATION_QUEUE", queue: "azylgo-notifications-eu" },
    { binding: "DOSSIER_EXPORT_QUEUE", queue: "azylgo-dossier-exports-eu" },
    { binding: "DOSSIER_DELETION_QUEUE", queue: "azylgo-dossier-deletions-eu" },
  ],
};
config.workflows = [{
  name: "azylgo-private-ai-document-analysis",
  binding: "PRIVATE_AI_DOCUMENT_ANALYSIS",
  class_name: "PrivateAiDocumentAnalysisWorkflow",
}];
config.d1_databases = [{
  binding: "DB",
  database_name: process.env.CLOUDFLARE_D1_DATABASE_NAME,
  database_id: databaseId,
  migrations_dir: "../../drizzle",
  migrations_table: "d1_migrations",
}];
config.r2_buckets = [
  {
    binding: "BUCKET",
    bucket_name: process.env.CLOUDFLARE_R2_BUCKET_NAME,
    jurisdiction: "eu",
  },
  { binding: "DERIVATIVES", bucket_name: "azylgo-derivatives-eu", jurisdiction: "eu" },
  { binding: "EXPORTS", bucket_name: "azylgo-exports-eu", jurisdiction: "eu" },
];
config.secrets_store_secrets = [
  {
    binding: "INTAKE_PII_KEY_CURRENT",
    store_id: piiStoreId,
    secret_name: piiSecretName,
  },
  {
    binding: "INTERNAL_NOTIFICATION_HMAC_SECRET",
    store_id: sharedSecretsStoreId,
    secret_name: "azylgo-internal-notification-hmac",
  },
];
if (previousPii) {
  config.secrets_store_secrets.push({
    binding: "INTAKE_PII_KEY_PREVIOUS",
    store_id: previousPii.storeId,
    secret_name: previousPii.secretName,
  });
}
config.send_email = [{
  name: "AUTH_EMAIL",
  allowed_sender_addresses: [authEmailSender],
}];
await writeFile(configPath, JSON.stringify(config, null, 2) + "\n", "utf8");
