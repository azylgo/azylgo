#!/usr/bin/env node

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

import {
  buildPrivateAiPrerequisitePlan,
  loadPrivateAiPrerequisiteSpec,
  loadTrackedGcpDnsAuthorization,
  readPrivateAiPrerequisiteState,
} from "./manage-private-ai-cloudflare-prerequisites.mjs";

const SPEC_URL = new URL(
  "../infra/cloudflare/full-release-prerequisites.release.json",
  import.meta.url,
);
const TRACKED_GCP_DNS_AUTHORIZATION_URL = new URL(
  "../private-ai/infra/gcp-cloud-run/cloudflare-dns-authorization.json",
  import.meta.url,
);
const PLAN_DIGEST = /^[a-f0-9]{64}$/;

function invariant(condition, message) {
  if (!condition) throw new Error(message);
}

function stableValue(value) {
  if (Array.isArray(value)) return value.map(stableValue);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, stableValue(value[key])]));
}

function canonicalJson(value) {
  return JSON.stringify(stableValue(value));
}

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

function clone(value) {
  return structuredClone(value);
}

export function verifyFullReleasePrerequisiteSpec(spec) {
  assert.deepEqual(spec, {
    schemaVersion: "azylgo.cloudflare.full-release-external-prerequisites.v1",
    authority: "existing-private-ai-prerequisites",
    sourceSpec: "private-ai-prerequisites.release.json",
    sourceWorkflow: ".github/workflows/bootstrap-private-ai-cloudflare-prerequisites.yml",
    trackedGcpDnsAuthorization: {
      sourcePath: "private-ai/infra/gcp-cloud-run/cloudflare-dns-authorization.json",
      sourceSha256: "544fd662f12263b3391e61ceadf3998848c17c59142c2d26b80d9a446101f901",
      schemaVersion: "azylgo.gcp.cloudflare-dns-authorization.v1",
    },
    requiredState: "exact-existing",
    readOnly: true,
    resources: [
      "secrets-store-and-three-worker-hmac-secrets",
      "derivatives-r2-eu-and-multipart-lifecycle",
      "certificate-manager-validation-cname",
    ],
    forbiddenActions: [
      "create-secret",
      "rotate-secret",
      "write-r2-lifecycle",
      "create-or-delete-r2-bucket",
      "create-update-or-delete-dns-record",
      "mutate-private-ai-control-plane",
    ],
  });
  return spec;
}

export async function loadFullReleasePrerequisiteSpec() {
  const adapter = verifyFullReleasePrerequisiteSpec(
    JSON.parse(await readFile(SPEC_URL, "utf8")),
  );
  const trackedGcpDnsAuthorizationRaw = await readFile(TRACKED_GCP_DNS_AUTHORIZATION_URL);
  invariant(
    sha256(trackedGcpDnsAuthorizationRaw) === adapter.trackedGcpDnsAuthorization.sourceSha256,
    "Tracked GCP DNS authorization raw digest is not the reviewed full-release prerequisite contract.",
  );
  const trackedGcpDnsAuthorization = JSON.parse(trackedGcpDnsAuthorizationRaw.toString("utf8"));
  invariant(
    trackedGcpDnsAuthorization.schemaVersion === adapter.trackedGcpDnsAuthorization.schemaVersion,
    "Tracked GCP DNS authorization schema is not the reviewed full-release prerequisite contract.",
  );
  const sourceSpec = await loadPrivateAiPrerequisiteSpec();
  invariant(
    sourceSpec.gcpDnsAuthorization.path === adapter.trackedGcpDnsAuthorization.sourcePath,
    "Private-AI prerequisite GCP DNS source is not the reviewed tracked contract.",
  );
  const gcpDnsAuthorization = await loadTrackedGcpDnsAuthorization(sourceSpec);
  return Object.freeze({ adapter, sourceSpec, gcpDnsAuthorization });
}

export function buildFullReleasePrerequisitePlan({ spec, secretsStoreId }) {
  invariant(spec?.adapter && spec?.sourceSpec && spec?.gcpDnsAuthorization,
    "Full-release external prerequisite sources are incomplete.");
  verifyFullReleasePrerequisiteSpec(spec.adapter);
  const sourcePlan = buildPrivateAiPrerequisitePlan({
    spec: spec.sourceSpec,
    secretsStoreId,
    gcpDnsAuthorization: spec.gcpDnsAuthorization,
  });
  const base = {
    schemaVersion: "azylgo.cloudflare.full-release-external-prerequisite-plan.v1",
    authority: spec.adapter.authority,
    sourceSpec: spec.adapter.sourceSpec,
    sourceWorkflow: spec.adapter.sourceWorkflow,
    trackedGcpDnsAuthorization: clone(spec.adapter.trackedGcpDnsAuthorization),
    requiredState: spec.adapter.requiredState,
    readOnly: true,
    accountId: sourcePlan.accountId,
    secretsStoreId: sourcePlan.secretsStoreId,
    resources: clone(spec.adapter.resources),
    forbiddenActions: clone(spec.adapter.forbiddenActions),
    sourcePlan,
  };
  return Object.freeze({ ...base, planDigest: sha256(canonicalJson(base)) });
}

function planDigestIsValid(plan) {
  const base = clone(plan);
  const digest = base?.planDigest;
  delete base.planDigest;
  return PLAN_DIGEST.test(String(digest || "")) && digest === sha256(canonicalJson(base));
}

function resourceEvidence(plan) {
  return {
    authority: plan.authority,
    requiredState: plan.requiredState,
    sourcePlanDigest: plan.sourcePlan.planDigest,
    trackedGcpDnsAuthorization: clone(plan.trackedGcpDnsAuthorization),
    secretsStoreIdDigest: sha256(plan.secretsStoreId),
    secrets: plan.sourcePlan.secrets.map(({ name }) => name),
    derivatives: {
      bucket: plan.sourcePlan.r2.bucket,
      jurisdiction: plan.sourcePlan.r2.jurisdiction,
      lifecycleRuleId: plan.sourcePlan.r2.lifecycleRule.id,
    },
    certificateDnsAuthorization: {
      name: plan.sourcePlan.certificateDnsAuthorization.record.name,
      inputDigest: plan.sourcePlan.certificateDnsAuthorization.inputDigest,
      validationOnly: true,
      publicOriginRouteCreated: false,
    },
  };
}

export function fullReleasePrerequisitePlanEvidence(plan) {
  invariant(planDigestIsValid(plan), "Full-release external prerequisite plan digest is invalid.");
  return Object.freeze({
    schemaVersion: 1,
    kind: "azylgo-cloudflare-full-release-external-prerequisite-plan",
    result: "pass",
    planDigest: plan.planDigest,
    resources: resourceEvidence(plan),
    forbiddenActions: [...plan.forbiddenActions],
    api: { readOnly: true, methods: [], requestCount: 0 },
    mutationsPerformed: false,
    sensitiveValuesRecorded: false,
    rawCloudflarePayloadRecorded: false,
  });
}

export async function readFullReleasePrerequisiteState({
  plan,
  token,
  apiEmail,
  globalApiKey,
  fetchImpl = globalThis.fetch,
}) {
  invariant(planDigestIsValid(plan), "Full-release external prerequisite plan digest is invalid.");
  const source = await readPrivateAiPrerequisiteState({
    plan: plan.sourcePlan,
    token,
    apiEmail,
    globalApiKey,
    fetchImpl,
  });
  invariant(source.apiAudit.every(({ method }) => method === "GET"),
    "Existing private-AI prerequisite check was not GET-only.");
  const blockers = [...source.blockers];
  if (source.changesNeeded) blockers.push("EXTERNAL_PRIVATE_AI_PREREQUISITES_NOT_EXACT");
  return Object.freeze({
    plan,
    secrets: clone(source.secrets),
    lifecycle: source.r2.lifecycle,
    lifecycleRules: clone(source.r2.lifecycleRules ?? []),
    dns: clone(source.dns),
    publicOrigin: clone(source.publicOrigin),
    blockers: [...new Set(blockers)],
    changesNeeded: source.changesNeeded,
    apiAudit: clone(source.apiAudit),
  });
}

export function fullReleasePrerequisitePreflightEvidence(state) {
  invariant(state.apiAudit.every(({ method }) => method === "GET"),
    "Full-release external prerequisite preflight was not GET-only.");
  const exact = state.blockers.length === 0 && state.changesNeeded === false;
  return Object.freeze({
    schemaVersion: 1,
    kind: "azylgo-cloudflare-full-release-external-prerequisite-preflight",
    result: exact ? "pass" : "blocked",
    planDigest: state.plan.planDigest,
    resources: {
      ...resourceEvidence(state.plan),
      current: {
        secrets: state.secrets.map(({ name, status }) => ({ name, status })),
        derivativesLifecycle: state.lifecycle,
        certificateDnsAuthorization: state.dns.status,
        publicOrigin: state.publicOrigin.status,
      },
    },
    blockers: [...state.blockers],
    api: {
      readOnly: true,
      methods: ["GET"],
      requestCount: state.apiAudit.length,
    },
    mutationsPerformed: false,
    sensitiveValuesRecorded: false,
    rawCloudflarePayloadRecorded: false,
  });
}

export async function checkFullReleasePrerequisites({
  plan,
  token,
  apiEmail,
  globalApiKey,
  fetchImpl = globalThis.fetch,
}) {
  const evidence = fullReleasePrerequisitePreflightEvidence(
    await readFullReleasePrerequisiteState({
      plan, token, apiEmail, globalApiKey, fetchImpl,
    }),
  );
  invariant(evidence.result === "pass",
    "Existing private-AI prerequisites are not exact and active.");
  return Object.freeze({
    ...evidence,
    kind: "azylgo-cloudflare-full-release-external-prerequisite-check",
  });
}

function parseArgs(args) {
  invariant(args.length >= 1 && ["plan", "preflight", "check"].includes(args[0]),
    "External prerequisite action must be plan, preflight or check.");
  const action = args[0];
  const values = {};
  for (let index = 1; index < args.length; index += 2) {
    const flag = args[index];
    const value = args[index + 1];
    invariant(flag === "--evidence-out" && value && !value.startsWith("--")
      && values[flag] === undefined, "External prerequisite arguments are invalid.");
    values[flag] = value;
  }
  invariant(values["--evidence-out"], "--evidence-out is required.");
  return { action, values };
}

async function writeNewJson(file, value, forbiddenValues = []) {
  const serialized = `${JSON.stringify(value, null, 2)}\n`;
  for (const forbidden of forbiddenValues) {
    if (typeof forbidden === "string" && forbidden.length) {
      invariant(!serialized.includes(forbidden),
        "Refusing to write a Cloudflare authentication value into prerequisite evidence.");
    }
  }
  await writeFile(path.resolve(file), serialized, {
    encoding: "utf8",
    flag: "wx",
    mode: 0o600,
  });
}

export async function main(
  args = process.argv.slice(2),
  { environment = process.env, fetchImpl = globalThis.fetch } = {},
) {
  const { action, values } = parseArgs(args);
  const spec = await loadFullReleasePrerequisiteSpec();
  const plan = buildFullReleasePrerequisitePlan({
    spec,
    secretsStoreId: environment.AZYLGO_SECRETS_STORE_ID,
  });
  const auth = {
    token: environment.CLOUDFLARE_API_TOKEN,
    apiEmail: environment.CLOUDFLARE_EMAIL_SENDING_API_EMAIL,
    globalApiKey: environment.CLOUDFLARE_EMAIL_SENDING_GLOBAL_API_KEY,
  };
  const evidence = action === "plan"
    ? fullReleasePrerequisitePlanEvidence(plan)
    : (action === "preflight"
        ? fullReleasePrerequisitePreflightEvidence(await readFullReleasePrerequisiteState({
            plan,
            ...auth,
            fetchImpl,
          }))
        : await checkFullReleasePrerequisites({
            plan,
            ...auth,
            fetchImpl,
          }));
  await writeNewJson(values["--evidence-out"], evidence, [
    auth.token,
    auth.apiEmail,
    typeof auth.apiEmail === "string" ? auth.apiEmail.trim().toLowerCase() : "",
    auth.globalApiKey,
  ]);
  console.log(JSON.stringify({
    ok: evidence.result === "pass",
    action,
    result: evidence.result,
    planDigest: plan.planDigest,
    evidenceWritten: true,
    mutationsPerformed: false,
    sensitiveValuesRecorded: false,
  }));
  if (evidence.result !== "pass") process.exitCode = 1;
}

const invokedDirectly = process.argv[1]
  && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
if (invokedDirectly) {
  main().catch((error) => {
    console.error(JSON.stringify({
      ok: false,
      error: error instanceof Error ? error.message : String(error),
      mutationsPerformed: false,
      sensitiveValuesRecorded: false,
    }));
    process.exitCode = 1;
  });
}
