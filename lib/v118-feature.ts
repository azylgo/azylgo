import { env } from "cloudflare:workers";

type V118FeatureEnv = CloudflareEnv & {
  AZYLGO_V118_ENABLED?: string;
};

export function isV118Enabled() {
  const value = (env as V118FeatureEnv).AZYLGO_V118_ENABLED?.trim().toLowerCase();
  return value === "1" || value === "true" || value === "yes";
}
