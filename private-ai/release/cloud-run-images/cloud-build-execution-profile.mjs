import { createHash } from "node:crypto";

const SERVICE_ACCOUNT = /^[a-z][a-z0-9-]{4,28}[a-z0-9]@[a-z][a-z0-9-]{4,28}[a-z0-9]\.iam\.gserviceaccount\.com$/;
const DIGEST_IMAGE = /^(?:[a-z0-9.-]+(?::\d+)?\/)?[a-z0-9._/-]+:[A-Za-z0-9._-]+@sha256:[a-f0-9]{64}$/;

const PROFILE_KEYS = [
  "diskSizeGb",
  "evidenceWritePrecondition",
  "executorImage",
  "logging",
  "machineType",
  "projectId",
  "queueTtlSeconds",
  "region",
  "retryCount",
  "schemaVersion",
  "sourceMode",
  "timeoutSeconds",
];

function normalize(value, depth = 0) {
  if (depth > 32) throw new Error("JSON_DEPTH_EXCEEDED");
  if (value === null || typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number" && Number.isFinite(value)) return Object.is(value, -0) ? 0 : value;
  if (Array.isArray(value)) return value.map((item) => normalize(item, depth + 1));
  if (!value || typeof value !== "object" || Object.getPrototypeOf(value) !== Object.prototype) {
    throw new Error("UNSUPPORTED_JSON_VALUE");
  }
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, normalize(value[key], depth + 1)]));
}

function exactKeys(value, keys) {
  return value && typeof value === "object" && !Array.isArray(value)
    && JSON.stringify(Object.keys(value).sort()) === JSON.stringify([...keys].sort());
}

export function canonicalJson(value) {
  return JSON.stringify(normalize(value));
}

export function sha256Hex(value) {
  return createHash("sha256").update(value).digest("hex");
}

export function validateCloudBuildExecutionProfile(spec, { requireProvisioned = false } = {}) {
  const profile = spec?.cloudBuildExecution;
  if (!exactKeys(profile, PROFILE_KEYS)
    || profile.schemaVersion !== "azylgo.private-ai.cloud-build-execution-profile.v1"
    || profile.projectId !== spec?.bootstrap?.projectId
    || profile.region !== spec?.region
    || profile.machineType !== "E2_HIGHCPU_8"
    || profile.diskSizeGb !== 500
    || profile.timeoutSeconds !== 7200
    || profile.queueTtlSeconds !== 600
    || profile.retryCount !== 0
    || profile.logging !== "CLOUD_LOGGING_ONLY"
    || profile.sourceMode !== "git-archive-exact-commit"
    || profile.evidenceWritePrecondition !== "ifGenerationMatch=0") {
    throw new Error("CLOUD_BUILD_EXECUTION_PROFILE_INVALID");
  }
  if (profile.executorImage !== null && !DIGEST_IMAGE.test(profile.executorImage)) {
    throw new Error("CLOUD_BUILD_EXECUTOR_IMAGE_INVALID");
  }
  for (const key of ["cloudBuildSubmitterServiceAccount", "cloudBuildServiceAccount"]) {
    const value = spec?.bootstrap?.[key];
    if (value !== null && !SERVICE_ACCOUNT.test(value)) throw new Error("BOOTSTRAP_VALUE_INVALID:" + key);
  }
  if (spec?.bootstrap?.cloudBuildSubmitterServiceAccount
    && spec.bootstrap.cloudBuildSubmitterServiceAccount === spec.bootstrap.cloudBuildServiceAccount) {
    throw new Error("CLOUD_BUILD_SERVICE_ACCOUNTS_MUST_BE_DISTINCT");
  }
  if (requireProvisioned && (!profile.executorImage
    || !spec?.bootstrap?.cloudBuildSubmitterServiceAccount
    || !spec?.bootstrap?.cloudBuildServiceAccount)) {
    throw new Error("CLOUD_BUILD_EXECUTION_NOT_PROVISIONED");
  }
  return profile;
}

export function cloudBuildExecutionProfileDigest(spec) {
  const profile = validateCloudBuildExecutionProfile(spec);
  return sha256Hex(canonicalJson({
    ...profile,
    buildServiceAccount: spec.bootstrap.cloudBuildServiceAccount,
    submitterServiceAccount: spec.bootstrap.cloudBuildSubmitterServiceAccount,
  }));
}

export function materializeCloudBuildConfig({ spec, sourceSha }) {
  const profile = validateCloudBuildExecutionProfile(spec, { requireProvisioned: true });
  if (!/^[a-f0-9]{40}$/.test(sourceSha || "")) throw new Error("SOURCE_SHA_INVALID");
  const profileSha256 = cloudBuildExecutionProfileDigest(spec);
  return {
    steps: [{
      id: "private-ai-image-release",
      name: profile.executorImage,
      entrypoint: "sudo",
      args: [
        "-n", "-E", "--", "/usr/local/bin/node",
        "private-ai/release/cloud-run-images/run-managed-cloud-build-release.mjs",
        "--spec", "private-ai/release/cloud-run-images/image-release-spec.json",
        "--confirmed-plan", "release-confirmation/confirmed-plan.json",
        "--repository-root", "/workspace",
        "--output-directory", "/tmp/azylgo-private-ai-release-evidence",
      ],
      env: [
        `AZYLGO_CLOUD_BUILD_EXECUTION_PROFILE_SHA256=${profileSha256}`,
        "AZYLGO_CLOUD_BUILD_ID=$BUILD_ID",
        `AZYLGO_CLOUD_BUILD_PROJECT=${profile.projectId}`,
        `AZYLGO_CLOUD_BUILD_REGION=${profile.region}`,
        `GITHUB_REF=${spec.ref}`,
        `GITHUB_REPOSITORY=${spec.repository}`,
        `GITHUB_SHA=${sourceSha}`,
      ],
    }],
    options: {
      diskSizeGb: profile.diskSizeGb,
      logging: profile.logging,
      machineType: profile.machineType,
    },
    queueTtl: `${profile.queueTtlSeconds}s`,
    serviceAccount: `projects/${profile.projectId}/serviceAccounts/${spec.bootstrap.cloudBuildServiceAccount}`,
    tags: ["azylgo-private-ai-image-release", "managed-cloud-build"],
    timeout: `${profile.timeoutSeconds}s`,
  };
}
