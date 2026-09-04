import vinext from "vinext";
import { defineConfig } from "vite";

export default defineConfig(async () => {
  process.env.WRANGLER_WRITE_LOGS ??= "false";
  process.env.WRANGLER_LOG_PATH ??= ".wrangler/logs";
  process.env.MINIFLARE_REGISTRY_PATH ??= ".wrangler/registry";

  const { cloudflare } = await import("@cloudflare/vite-plugin");

  return {
    plugins: [
      vinext({
        // Vinext expects the base directory that contains app/, not app/ itself.
        appDir: "staff",
        rscOutDir: "dist/staff/server",
        ssrOutDir: "dist/staff/server/ssr",
        clientOutDir: "dist/staff/client",
      }),
      cloudflare({
        configPath: "./infra/cloudflare/staff.wrangler.jsonc",
        viteEnvironment: { name: "rsc", childEnvironments: ["ssr"] },
        inspectorPort: false,
        remoteBindings: false,
        config: {
          main: "../../worker/staff-index.ts",
          assets: {
            binding: "ASSETS",
            directory: "../../dist/staff/client",
          },
        },
      }),
      {
        name: "azylgo:staff-client-output",
        enforce: "post",
        config: () => ({
          environments: {
            client: {
              build: { outDir: "dist/staff/client" },
            },
          },
        }),
      },
    ],
  };
});
