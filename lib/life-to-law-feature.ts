import { env } from "cloudflare:workers";

type LifeToLawFeatureEnv = CloudflareEnv & {
  AZYLGO_LIFE_TO_LAW_ENABLED?: string;
};

function enabled(value: string | undefined) {
  const normalized = value?.trim().toLowerCase();
  return normalized === "1" || normalized === "true" || normalized === "yes";
}

export function isLifeToLawEnabled() {
  return enabled((env as LifeToLawFeatureEnv).AZYLGO_LIFE_TO_LAW_ENABLED);
}
