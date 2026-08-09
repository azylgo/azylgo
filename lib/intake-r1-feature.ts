import { env } from "cloudflare:workers";

type IntakeR1FeatureEnv = CloudflareEnv & {
  AZYLGO_INTAKE_R1_ENABLED?: string;
  AZYLGO_REVIEW_UI_ENABLED?: string;
  AZYLGO_POST_REVIEW_UNLOCK_ENABLED?: string;
};

function enabled(value: string | undefined) {
  const normalized = value?.trim().toLowerCase();
  return normalized === "1" || normalized === "true" || normalized === "yes";
}

function runtimeEnv() {
  return env as IntakeR1FeatureEnv;
}

export function isIntakeR1Enabled() {
  return enabled(runtimeEnv().AZYLGO_INTAKE_R1_ENABLED);
}

export function isReviewUiEnabled() {
  return enabled(runtimeEnv().AZYLGO_REVIEW_UI_ENABLED);
}

export function isPostReviewUnlockEnabled() {
  return enabled(runtimeEnv().AZYLGO_POST_REVIEW_UNLOCK_ENABLED);
}
