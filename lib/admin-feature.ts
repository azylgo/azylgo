import { env } from "cloudflare:workers";

type AdminFeatureEnv = CloudflareEnv & {
  AZYLGO_ADMIN_UI_ENABLED?: string;
};

function enabled(value: string | undefined) {
  const normalized = value?.trim().toLowerCase();
  return normalized === "1" || normalized === "true" || normalized === "yes";
}

export function isAdminUiEnabled() {
  return enabled((env as AdminFeatureEnv).AZYLGO_ADMIN_UI_ENABLED);
}
