import vinext from "vinext";
import { defineConfig } from "vite";

const LOCAL_PLACEHOLDER_DATABASE_ID =
  "00000000-0000-4000-8000-000000000000";

const isCloudflareWorkersBuild = process.env.WORKERS_CI === "1";

// macOS Seatbelt blocks FSEvents, so Codex previews need polling for HMR.
const isCodexSeatbeltSandbox = process.env.CODEX_SANDBOX === "seatbelt";

const localBindingConfig = {
  main: "./worker/index.ts",
  // The supervised agent-preview runtime currently supports this date. The
  // production Worker keeps the newer date in wrangler.jsonc below.
  compatibility_date: "2026-05-22",
  images: { binding: "IMAGES" },
  d1_databases: [
    {
      binding: "DB",
      database_name: "azylgo-local",
      database_id: LOCAL_PLACEHOLDER_DATABASE_ID,
    },
  ],
  r2_buckets: [
    {
      binding: "BUCKET",
      bucket_name: "azylgo-local-documents",
    },
    {
      binding: "DERIVATIVES",
      bucket_name: "azylgo-local-derivatives",
    },
    {
      binding: "EXPORTS",
      bucket_name: "azylgo-local-exports",
    },
  ],
  queues: {
    producers: [
      { binding: "DOCUMENT_PROCESSING_QUEUE", queue: "azylgo-local-document-processing" },
      { binding: "NOTIFICATION_QUEUE", queue: "azylgo-local-notifications" },
      { binding: "DOSSIER_EXPORT_QUEUE", queue: "azylgo-local-dossier-exports" },
      { binding: "DOSSIER_DELETION_QUEUE", queue: "azylgo-local-dossier-deletions" },
    ],
  },
};

// Workers Builds provisions account-owned resources from these draft bindings.
// Production identity still comes from wrangler.jsonc and the deployment gate.
const productionBindingConfig = {
  main: "./worker/index.ts",
  compatibility_date: "2026-08-01",
  triggers: { crons: ["17 * * * *", "*/5 * * * *"] },
  images: { binding: "IMAGES" },
  services: [
    {
      binding: "PRIVATE_AI_SERVICE",
      service: "azylgo-private-ai-eu",
    },
  ],
  workflows: [
    {
      name: "azylgo-private-ai-document-analysis",
      binding: "PRIVATE_AI_DOCUMENT_ANALYSIS",
      class_name: "PrivateAiDocumentAnalysisWorkflow",
    },
  ],
  d1_databases: [
    {
      binding: "DB",
      database_name: "azylgo-portal",
    },
  ],
  r2_buckets: [
    {
      binding: "BUCKET",
      bucket_name: "azylgo-documents",
    },
    {
      binding: "DERIVATIVES",
      bucket_name: "azylgo-derivatives-eu",
    },
    {
      binding: "EXPORTS",
      bucket_name: "azylgo-exports-eu",
    },
  ],
  queues: {
    producers: [
      { binding: "DOCUMENT_PROCESSING_QUEUE", queue: "azylgo-document-processing-eu" },
      { binding: "NOTIFICATION_QUEUE", queue: "azylgo-notifications-eu" },
      { binding: "DOSSIER_EXPORT_QUEUE", queue: "azylgo-dossier-exports-eu" },
      { binding: "DOSSIER_DELETION_QUEUE", queue: "azylgo-dossier-deletions-eu" },
    ],
  },
};

export default defineConfig(async () => {
  // Keep Wrangler and Miniflare state project-local. These are non-secret tool
  // settings; application environment belongs in ignored `.env*` files.
  process.env.WRANGLER_WRITE_LOGS ??= "false";
  process.env.WRANGLER_LOG_PATH ??= ".wrangler/logs";
  process.env.MINIFLARE_REGISTRY_PATH ??= ".wrangler/registry";

  // Wrangler snapshots its log path while the Cloudflare plugin is imported.
  const { cloudflare } = await import("@cloudflare/vite-plugin");

  return {
    server: {
      host: "0.0.0.0",
      allowedHosts: ["terminal.local"],
      ...(isCodexSeatbeltSandbox
        ? { watch: { useFsEvents: false, usePolling: true } }
        : {}),
    },
    plugins: [
      vinext(),
      cloudflare({
        viteEnvironment: { name: "rsc", childEnvironments: ["ssr"] },
        inspectorPort: false,
        remoteBindings: false,
        config: (config) => {
          Object.assign(
            config,
            isCloudflareWorkersBuild
              ? productionBindingConfig
              : localBindingConfig,
          );
        },
      }),
    ],
  };
});
