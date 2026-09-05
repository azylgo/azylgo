import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

const RELEASE_SHA = /^[a-f0-9]{40}$/;
const SHA256 = /^[a-f0-9]{64}$/;
const D1_ID = /^[a-f0-9-]{32,64}$/i;
const RESOURCE_ID = /^[A-Za-z0-9_-]{8,128}$/;
const ACCESS_AUD = /^[A-Za-z0-9_-]{20,128}$/;
const ACCESS_TEAM_DOMAIN = /^[a-z0-9-]+\.cloudflareaccess\.com$/;
const ZONE_ID = /^[a-f0-9]{32}$/i;

const QUEUES = Object.freeze([
  ["azylgo-document-processing-eu", "primary"],
  ["azylgo-document-processing-dlq-eu", "dead-letter"],
  ["azylgo-dossier-exports-eu", "primary"],
  ["azylgo-dossier-exports-dlq-eu", "dead-letter"],
  ["azylgo-dossier-deletions-eu", "primary"],
  ["azylgo-dossier-deletions-dlq-eu", "dead-letter"],
  ["azylgo-notifications-eu", "primary"],
  ["azylgo-notifications-dlq-eu", "dead-letter"],
]);

const RENDERED_WORKERS = Object.freeze([
  ["audit.wrangler.jsonc", "azylgo-audit-eu"],
  ["processing.wrangler.jsonc", "azylgo-processing-eu"],
  ["export.wrangler.jsonc", "azylgo-exports-eu"],
  ["deletion.wrangler.jsonc", "azylgo-deletions-eu"],
  ["maintenance.wrangler.jsonc", "azylgo-maintenance-eu"],
  ["notifications.wrangler.jsonc", "azylgo-notifications-eu"],
  ["staff.wrangler.jsonc", "azylgo-staff"],
]);

const D1_DRILL_GATES = Object.freeze([
  "schemaCreated",
  "sentinelWritten",
  "bookmarkCaptured",
  "mutationVerified",
  "timeTravelRestoreExecuted",
  "sentinelRecovered",
]);

function invariant(condition, message) {
  if (!condition) throw new Error(message);
}

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (isObject(value)) {
    return Object.fromEntries(Object.keys(value).sort()
      .map((key) => [key, canonicalize(value[key])]));
  }
  return value;
}

function canonicalJson(value) {
  return JSON.stringify(canonicalize(value));
}

function digest(value) {
  return createHash("sha256").update(canonicalJson(value)).digest("hex");
}

function exactSha256(value, label) {
  const normalized = String(value ?? "").trim().toLowerCase();
  invariant(SHA256.test(normalized), `${label} is invalid.`);
  return normalized;
}

function exactRelease(value) {
  const normalized = String(value ?? "").trim().toLowerCase();
  invariant(RELEASE_SHA.test(normalized), "Release SHA is invalid.");
  return normalized;
}

function exactCheckedAt(value) {
  const normalized = String(value ?? "").trim();
  const parsed = new Date(normalized);
  invariant(Number.isFinite(parsed.getTime()) && parsed.toISOString() === normalized,
    "Attestation checkedAt must be one exact UTC ISO timestamp.");
  return normalized;
}

function exactFalse(value, label) {
  invariant(value === false, `${label} must be false.`);
}

function sameJson(left, right) {
  return canonicalJson(left) === canonicalJson(right);
}

function exactOutputs(value) {
  invariant(isObject(value), "Cloudflare render outputs are missing.");
  const coreD1Id = String(value.AZYLGO_CORE_D1_ID ?? "").trim().toLowerCase();
  const d1Id = String(value.AZYLGO_AUDIT_D1_ID ?? "").trim().toLowerCase();
  const secretsStoreId = String(value.AZYLGO_SECRETS_STORE_ID ?? "").trim();
  const accessAud = String(value.AZYLGO_ACCESS_APPLICATION_AUD ?? "").trim();
  const accessTeamDomain = String(value.AZYLGO_ACCESS_TEAM_DOMAIN ?? "").trim().toLowerCase();
  const zoneId = String(value.AZYLGO_CLOUDFLARE_ZONE_ID ?? "").trim().toLowerCase();
  invariant(D1_ID.test(coreD1Id), "Core D1 output ID is invalid.");
  invariant(D1_ID.test(d1Id), "Audit D1 output ID is invalid.");
  invariant(RESOURCE_ID.test(secretsStoreId), "Secrets Store output ID is invalid.");
  invariant(ACCESS_AUD.test(accessAud), "Access application AUD output is invalid.");
  invariant(ACCESS_TEAM_DOMAIN.test(accessTeamDomain), "Access team domain output is invalid.");
  invariant(ZONE_ID.test(zoneId), "Cloudflare zone output ID is invalid.");
  invariant(isObject(value.queueIds), "Cloudflare Queue output IDs are missing.");
  const actualNames = Object.keys(value.queueIds).sort();
  const expectedNames = QUEUES.map(([name]) => name).sort();
  invariant(sameJson(actualNames, expectedNames), "Cloudflare Queue output IDs are incomplete.");
  const queueIds = {};
  for (const name of expectedNames) {
    const id = String(value.queueIds[name] ?? "").trim();
    invariant(RESOURCE_ID.test(id), `${name}: Queue output ID is invalid.`);
    queueIds[name] = id;
  }
  return Object.freeze({
    AZYLGO_CORE_D1_ID: coreD1Id,
    AZYLGO_AUDIT_D1_ID: d1Id,
    AZYLGO_SECRETS_STORE_ID: secretsStoreId,
    AZYLGO_ACCESS_APPLICATION_AUD: accessAud,
    AZYLGO_ACCESS_TEAM_DOMAIN: accessTeamDomain,
    AZYLGO_CLOUDFLARE_ZONE_ID: zoneId,
    queueIds: Object.freeze(queueIds),
  });
}

function exactResourceSummary(resources) {
  invariant(isObject(resources), "Cloudflare control-plane resource summary is missing.");
  invariant(sameJson(resources.applicationD1, {
    name: "azylgo-portal-eu",
    jurisdiction: "eu",
    readReplication: "disabled",
    idEnvironment: "AZYLGO_CORE_D1_ID",
    schemaVersion: "0040",
    reviewedMigrations: [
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
    ],
    authority: "existing-core-database",
  }), "Cloudflare application D1 release contract is invalid.");
  invariant(sameJson(resources.d1, { name: "azylgo-audit-eu", jurisdiction: "eu" }),
    "Cloudflare audit D1 resource summary is invalid.");
  invariant(Array.isArray(resources.r2) && resources.r2.length === 3,
    "Cloudflare R2 resource summary is incomplete.");
  const r2 = new Map(resources.r2.map((bucket) => [bucket?.name, bucket]));
  invariant(r2.size === 3, "Cloudflare R2 resource identities are ambiguous.");
  const derivatives = r2.get("azylgo-derivatives-eu");
  const exportsBucket = r2.get("azylgo-exports-eu");
  const archive = r2.get("azylgo-audit-archive-eu");
  for (const [name, bucket] of r2) {
    invariant(bucket?.name === name && bucket.jurisdiction === "eu" && bucket.publicAccess === false,
      `${name}: Cloudflare R2 resource boundary is invalid.`);
  }
  invariant(derivatives?.abortIncompleteMultipartUploadsAfterSeconds === 86_400,
    "Cloudflare derivatives multipart lifecycle is invalid.");
  invariant(!Object.hasOwn(exportsBucket ?? {}, "abortIncompleteMultipartUploadsAfterSeconds")
    && !Object.hasOwn(exportsBucket ?? {}, "objectLock"),
  "Cloudflare exports R2 resource summary has an unexpected authority.");
  invariant(archive?.objectLock === "all-prefix-indefinite",
    "Cloudflare audit archive object lock is invalid.");
  invariant(Array.isArray(resources.queues) && resources.queues.length === QUEUES.length,
    "Cloudflare Queue resource summary is incomplete.");
  invariant(sameJson(resources.queues.map(({ name, role }) => [name, role]), QUEUES),
    "Cloudflare Queue resource summary is invalid.");
  invariant(resources.access?.domain === "staff.azylgo.pl"
    && resources.access?.idp === "onetimepin"
    && resources.access?.policy === "one-exact-email-allow"
    && SHA256.test(String(resources.access?.protectedIdentityDigest ?? "")),
  "Cloudflare Access resource summary is invalid.");
  invariant(resources.certificateDnsAuthorization?.type === "CNAME"
    && resources.certificateDnsAuthorization?.authority
      === "private-ai-prerequisites.release.json"
    && resources.certificateDnsAuthorization?.sourcePath
      === "private-ai/infra/gcp-cloud-run/cloudflare-dns-authorization.json"
    && resources.certificateDnsAuthorization?.sourceSha256
      === "544fd662f12263b3391e61ceadf3998848c17c59142c2d26b80d9a446101f901"
    && resources.certificateDnsAuthorization?.proxied === false
    && resources.certificateDnsAuthorization?.validationOnly === true
    && resources.certificateDnsAuthorization?.publicOriginRouteCreated === false
    && SHA256.test(String(resources.certificateDnsAuthorization?.targetDigest ?? ""))
    && SHA256.test(String(resources.certificateDnsAuthorization?.inputDigest ?? "")),
  "Cloudflare certificate DNS authorization summary is invalid.");
  exactSha256(resources.releasePrerequisitePlanDigest,
    "Cloudflare release prerequisite plan digest");
}

function exactCheckState(evidence) {
  const current = evidence.resources?.current;
  invariant(current?.applicationD1 === "exact-existing-external",
    "Cloudflare application D1 external prerequisite is not exact-existing.");
  invariant(current?.d1 === "exact-existing", "Cloudflare audit D1 is not exact-existing.");
  invariant(Array.isArray(current.r2) && current.r2.length === 3,
    "Cloudflare current R2 state is incomplete.");
  const buckets = new Map(current.r2.map((bucket) => [bucket?.name, bucket]));
  for (const name of [
    "azylgo-derivatives-eu", "azylgo-exports-eu", "azylgo-audit-archive-eu",
  ]) {
    const bucket = buckets.get(name);
    invariant(bucket?.status === "existing" && bucket.publicAccess === "disabled",
      `${name}: Cloudflare current R2 state is not exact.`);
  }
  invariant(buckets.get("azylgo-audit-archive-eu")?.objectLock === "exact-existing",
    "Cloudflare audit archive lock is not exact-existing.");
  invariant(Array.isArray(current.queues) && current.queues.length === QUEUES.length,
    "Cloudflare current Queue state is incomplete.");
  const queues = new Map(current.queues.map((queue) => [queue?.name, queue]));
  invariant(queues.size === QUEUES.length
    && QUEUES.every(([name]) => queues.get(name)?.status === "exact-existing"),
  "Cloudflare current Queue state is not exact.");
  invariant(current.access === "exact-existing",
    "Cloudflare staff Access state is not exact-existing.");
  invariant(current.certificateDnsAuthorization === "exact-existing",
    "Cloudflare certificate DNS authorization is not exact-existing.");
  invariant(current.releasePrerequisites === "exact-existing",
    "Cloudflare release prerequisites are not exact-existing.");
  invariant(evidence.api?.readOnly === true
    && sameJson(evidence.api?.methods, ["GET"])
    && Number.isInteger(evidence.api?.requestCount)
    && evidence.api.requestCount >= 1
    && evidence.mutationsPerformed === false,
  "Cloudflare full control-plane check was not GET-only.");
}

export function verifyFullControlPlaneReleaseEvidence(evidence) {
  invariant(isObject(evidence) && evidence.schemaVersion === 1 && evidence.result === "pass",
    "Cloudflare full control-plane evidence is not a successful v1 record.");
  invariant([
    "azylgo-cloudflare-full-control-plane-check",
    "azylgo-cloudflare-full-control-plane-provision",
  ].includes(evidence.kind), "Cloudflare full control-plane evidence kind is invalid.");
  const planDigest = exactSha256(evidence.planDigest, "Cloudflare full control-plane plan digest");
  exactFalse(evidence.sensitiveValuesRecorded, "Cloudflare control-plane sensitiveValuesRecorded");
  exactFalse(evidence.protectedIdentityPlaintextRecorded,
    "Cloudflare control-plane protectedIdentityPlaintextRecorded");
  exactFalse(evidence.rawCloudflarePayloadRecorded,
    "Cloudflare control-plane rawCloudflarePayloadRecorded");
  exactResourceSummary(evidence.resources);
  if (evidence.kind === "azylgo-cloudflare-full-control-plane-check") exactCheckState(evidence);
  else {
    invariant(evidence.api?.initialPreflightReadOnly === true,
      "Cloudflare provision did not start from a GET-only preflight.");
  }
  const outputs = exactOutputs(evidence.kind === "azylgo-cloudflare-full-control-plane-check"
    ? evidence.outputs : evidence.resources.outputs);
  return Object.freeze({
    sourceKind: evidence.kind,
    planDigest,
    outputs,
    sourceDigest: digest(evidence),
  });
}

export function createRenderOutputsEvidence(controlPlaneEvidence) {
  const verified = verifyFullControlPlaneReleaseEvidence(controlPlaneEvidence);
  return Object.freeze({
    schemaVersion: 1,
    kind: "azylgo-cloudflare-full-control-plane-render-outputs",
    result: "pass",
    source: {
      kind: verified.sourceKind,
      planDigest: verified.planDigest,
      evidenceSha256: verified.sourceDigest,
    },
    outputs: verified.outputs,
    contentRecorded: false,
    sensitiveValuesRecorded: false,
    protectedIdentityPlaintextRecorded: false,
    rawCloudflarePayloadRecorded: false,
  });
}

export function verifyD1RestoreDrillEvidence(source, expectedPlanDigest) {
  invariant(isObject(source), "D1 restore-drill evidence is missing.");
  const drill = source.kind === "azylgo-cloudflare-full-control-plane-provision"
    ? source.d1RestoreDrill : source;
  invariant(drill?.schemaVersion === 1
    && drill.kind === "azylgo-cloudflare-d1-restore-drill"
    && drill.result === "pass",
  "D1 restore-drill evidence is not a successful v1 record.");
  invariant(exactSha256(drill.planDigest, "D1 restore-drill plan digest") === expectedPlanDigest,
    "D1 restore drill belongs to another Cloudflare control-plane plan.");
  invariant(drill.database?.temporary === true
    && drill.database?.productionDatabaseTouched === false
    && drill.database?.jurisdiction === "eu"
    && SHA256.test(String(drill.database?.identityDigest ?? "")),
  "D1 restore drill did not use one exact temporary EU database.");
  invariant(D1_DRILL_GATES.every((gate) => drill.gates?.[gate] === true)
    && Object.keys(drill.gates ?? {}).length === D1_DRILL_GATES.length,
  "D1 restore-drill gates are incomplete.");
  invariant(drill.cleanup?.required === true && drill.cleanup?.result === "deleted",
    "D1 restore-drill temporary database was not deleted.");
  exactFalse(drill.sensitiveValuesRecorded, "D1 restore-drill sensitiveValuesRecorded");
  exactFalse(drill.rawCloudflarePayloadRecorded, "D1 restore-drill rawCloudflarePayloadRecorded");
  return Object.freeze({
    sourceKind: drill.kind,
    planDigest: expectedPlanDigest,
    sourceDigest: digest(drill),
  });
}

function verifyEmailSendingEvidence(evidence) {
  invariant(isObject(evidence)
    && evidence.ok === true
    && evidence.status === "ready"
    && evidence.domain === "auth.azylgo.pl"
    && ["existing", "created", "re_enabled"].includes(evidence.state)
    && evidence.enabled === true
    && evidence.previewEnabled === false
    && evidence.dropSuppressedRecipients === false
    && Number.isInteger(evidence.expectedDnsRecordsVerified)
    && evidence.expectedDnsRecordsVerified >= 1
    && evidence.expectedDnsRecordsVerified <= 20
    && evidence.rootMailDnsPreserved === true
    && typeof evidence.accountScopeConfigured === "boolean",
  "Cloudflare Email Sending verification evidence is invalid.");
  return Object.freeze({
    sourceKind: "azylgo-cloudflare-email-sending-ready",
    sourceDigest: digest(evidence),
  });
}

function verifyRenderedBindingEvidence(evidence, release) {
  invariant(isObject(evidence)
    && evidence.result === "pass"
    && exactRelease(evidence.buildSha) === release
    && evidence.sourceTemplatesMutated === false
    && evidence.sensitiveValuesRecorded === false,
  "Rendered Worker binding evidence is invalid.");
  invariant(Array.isArray(evidence.order) && evidence.order.length === RENDERED_WORKERS.length,
    "Rendered Worker binding evidence is incomplete.");
  for (let index = 0; index < RENDERED_WORKERS.length; index += 1) {
    const [config, worker] = RENDERED_WORKERS[index];
    const actual = evidence.order[index];
    invariant(actual?.config === config && actual.worker === worker
      && typeof actual.main === "string" && actual.main.length >= 1 && actual.main.length <= 256
      && !actual.main.includes("..") && !path.isAbsolute(actual.main)
      && SHA256.test(String(actual.configSha256 ?? "")),
    `${config}: rendered Worker binding evidence is invalid.`);
  }
  return Object.freeze({
    sourceKind: "azylgo-full-worker-render",
    buildSha: release,
    sourceDigest: digest(evidence),
  });
}

export function assembleFullReleaseAttestation({
  release,
  checkedAt,
  controlPlaneEvidence,
  d1RestoreDrillEvidence,
  emailVerificationEvidence,
  renderedBindingEvidence,
}) {
  const exactReleaseSha = exactRelease(release);
  const exactTimestamp = exactCheckedAt(checkedAt);
  const controlPlane = verifyFullControlPlaneReleaseEvidence(controlPlaneEvidence);
  const d1RestoreDrill = verifyD1RestoreDrillEvidence(
    d1RestoreDrillEvidence,
    controlPlane.planDigest,
  );
  const emailVerification = verifyEmailSendingEvidence(emailVerificationEvidence);
  const renderedBindings = verifyRenderedBindingEvidence(renderedBindingEvidence, exactReleaseSha);
  return Object.freeze({
    schemaVersion: 1,
    kind: "azylgo-full-release-control-plane-attestation",
    release: exactReleaseSha,
    checkedAt: exactTimestamp,
    accessPolicyActive: true,
    r2PublicAccessDisabled: true,
    r2EuJurisdictionVerified: true,
    derivativesMultipartAbortLifecycleActive: true,
    applicationSchemaVersion: "0040",
    reviewedApplicationMigrations: { first: "0027", last: "0040", count: 14 },
    auditObjectLockActive: true,
    emailSenderVerified: true,
    queuesAndDlqsCreated: true,
    d1RestoreDrillPassed: true,
    serviceBindingsResolved: true,
    sources: {
      controlPlane: {
        kind: controlPlane.sourceKind,
        planDigest: controlPlane.planDigest,
        sha256: controlPlane.sourceDigest,
      },
      d1RestoreDrill: {
        kind: d1RestoreDrill.sourceKind,
        planDigest: d1RestoreDrill.planDigest,
        sha256: d1RestoreDrill.sourceDigest,
      },
      emailVerification: {
        kind: emailVerification.sourceKind,
        sha256: emailVerification.sourceDigest,
      },
      renderedBindings: {
        kind: renderedBindings.sourceKind,
        buildSha: renderedBindings.buildSha,
        sha256: renderedBindings.sourceDigest,
      },
    },
    contentRecorded: false,
    sensitiveValuesRecorded: false,
    protectedIdentityPlaintextRecorded: false,
    rawProviderPayloadRecorded: false,
  });
}

export async function writeNewJson(outputPath, value) {
  const resolved = path.resolve(String(outputPath ?? ""));
  invariant(outputPath && path.basename(resolved).endsWith(".json"), "Output must be one exact JSON file.");
  await writeFile(resolved, `${JSON.stringify(value, null, 2)}\n`, {
    encoding: "utf8",
    flag: "wx",
    mode: 0o600,
  });
  return resolved;
}

function parseArgs(args) {
  invariant(args.length >= 1 && ["render-outputs", "verify-d1-drill", "attest"].includes(args[0]),
    "Assembler action must be render-outputs, verify-d1-drill or attest.");
  const action = args[0];
  const allowedByAction = {
    "render-outputs": ["--control-plane", "--out"],
    "verify-d1-drill": ["--d1-drill", "--plan-digest", "--out"],
    attest: ["--release", "--checked-at", "--control-plane", "--d1-drill", "--email-verification",
      "--rendered-bindings", "--out"],
  };
  const allowed = new Set(allowedByAction[action]);
  const values = {};
  for (let index = 1; index < args.length; index += 2) {
    const flag = args[index];
    const value = args[index + 1];
    invariant(allowed.has(flag) && value && !value.startsWith("--"),
      "Assembler arguments are invalid.");
    invariant(values[flag] === undefined, `${flag} was provided more than once.`);
    values[flag] = value;
  }
  invariant(Object.keys(values).length === allowed.size
    && [...allowed].every((flag) => values[flag] !== undefined),
  "Assembler arguments are incomplete.");
  return { action, values };
}

async function readJson(file, label) {
  try {
    return JSON.parse(await readFile(path.resolve(file), "utf8"));
  } catch {
    throw new Error(`${label} is not one readable JSON file.`);
  }
}

export async function main(args = process.argv.slice(2)) {
  const { action, values } = parseArgs(args);
  let result;
  if (action === "render-outputs") {
    const controlPlaneEvidence = await readJson(values["--control-plane"],
      "Cloudflare full control-plane evidence");
    result = createRenderOutputsEvidence(controlPlaneEvidence);
  } else if (action === "verify-d1-drill") {
    const verified = verifyD1RestoreDrillEvidence(
      await readJson(values["--d1-drill"], "D1 restore-drill evidence"),
      exactSha256(values["--plan-digest"], "Expected D1 restore-drill plan digest"),
    );
    result = Object.freeze({
      schemaVersion: 1,
      kind: "azylgo-cloudflare-d1-restore-drill-validation",
      result: "pass",
      ...verified,
      contentRecorded: false,
      sensitiveValuesRecorded: false,
      rawCloudflarePayloadRecorded: false,
    });
  } else {
    const controlPlaneEvidence = await readJson(values["--control-plane"],
      "Cloudflare full control-plane evidence");
    const [d1RestoreDrillEvidence, emailVerificationEvidence, renderedBindingEvidence] =
      await Promise.all([
        readJson(values["--d1-drill"], "D1 restore-drill evidence"),
        readJson(values["--email-verification"], "Email Sending verification evidence"),
        readJson(values["--rendered-bindings"], "Rendered Worker binding evidence"),
      ]);
    result = assembleFullReleaseAttestation({
      release: values["--release"],
      checkedAt: values["--checked-at"],
      controlPlaneEvidence,
      d1RestoreDrillEvidence,
      emailVerificationEvidence,
      renderedBindingEvidence,
    });
  }
  await writeNewJson(values["--out"], result);
  console.log(JSON.stringify({
    ok: true,
    action,
    kind: result.kind,
    result: result.result ?? "pass",
    release: result.release ?? null,
    evidenceWritten: true,
    contentRecorded: false,
    sensitiveValuesRecorded: false,
  }));
}

const invokedDirectly = process.argv[1]
  && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
if (invokedDirectly) {
  main().catch((error) => {
    console.error(JSON.stringify({
      ok: false,
      error: error instanceof Error ? error.message : String(error),
      contentRecorded: false,
      sensitiveValuesRecorded: false,
    }));
    process.exitCode = 1;
  });
}
