#!/usr/bin/env node

import { spawn } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { canonicalJson, sha256Hex } from "./phase-evidence-contract.mjs";

const PROJECT = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/;
const JOB = /^[a-z][a-z0-9-]{0,47}[a-z0-9]$/;
const BUCKET = /^[a-z0-9][a-z0-9._-]{1,61}[a-z0-9]$/;
const SHA256 = /^[a-f0-9]{64}$/;
const PROJECT_NUMBER = /^[1-9][0-9]{5,29}$/;
const REQUIRED_REGION = "europe-west4";
const REQUIRED_NETWORK = "azylgo-ai-cloud-run-private";
const REQUIRED_SUBNETWORK = "azylgo-ai-run-runtime-eu";
const REQUIRED_NETWORK_TAG = "azylgo-ai-runtime";
const REQUIRED_DNS_ZONE = "azylgo-ai-run-restricted-googleapis";
const RESTRICTED_GOOGLEAPIS_RULE = "azylgo-ai-run-runtime-googleapis";
const DEFAULT_DENY_RULE = "azylgo-ai-run-runtime-deny-egress";
const RESTRICTED_GOOGLEAPIS_RANGE = "199.36.153.4/30";
const RESTRICTED_GOOGLEAPIS_ADDRESSES = [
  "199.36.153.4", "199.36.153.5", "199.36.153.6", "199.36.153.7",
];
const PUBLIC_MEMBERS = new Set(["allUsers", "allAuthenticatedUsers"]);

function fail(code) { throw new Error(code); }

function sortedStrings(value) {
  return Array.isArray(value) && value.every((item) => typeof item === "string")
    ? [...value].sort((left, right) => left.localeCompare(right, "en"))
    : null;
}

function sameStrings(actual, expected) {
  const normalized = sortedStrings(actual);
  return normalized !== null && canonicalJson(normalized) === canonicalJson([...expected].sort());
}

function resourceLeaf(value) {
  if (typeof value !== "string" || !value) return null;
  return value.replace(/\/+$/, "").split("/").at(-1) || null;
}

function bindings(policy, code) {
  if (!policy || typeof policy !== "object" || Array.isArray(policy)
    || (policy.bindings !== undefined && !Array.isArray(policy.bindings))) fail(code);
  return policy.bindings || [];
}

function assertNoPublicMembers(policy, code) {
  for (const binding of bindings(policy, code)) {
    if (!Array.isArray(binding?.members)) fail(code);
    if (binding.members.some((member) => PUBLIC_MEMBERS.has(member))) fail(code);
  }
}

function jobTaskTemplate(job) {
  const outer = job?.template || job?.spec?.template?.spec;
  return outer?.template?.spec || outer?.template || outer?.spec?.template?.spec || null;
}

function jobAnnotations(job) {
  return job?.annotations || job?.effectiveAnnotations || job?.metadata?.annotations || {};
}

function vpcAccess(job, task) {
  if (task?.vpcAccess) return task.vpcAccess;
  const annotations = job?.spec?.template?.metadata?.annotations || {};
  let networkInterfaces;
  try {
    networkInterfaces = JSON.parse(annotations["run.googleapis.com/network-interfaces"] || "");
  } catch {
    fail("DIRECT_VPC_INTERFACE_MISMATCH");
  }
  return {
    connector: annotations["run.googleapis.com/vpc-access-connector"],
    egress: annotations["run.googleapis.com/vpc-access-egress"] === "all-traffic"
      ? "ALL_TRAFFIC"
      : annotations["run.googleapis.com/vpc-access-egress"],
    networkInterfaces,
  };
}

function volumeBucket(volume) {
  if (volume?.gcs?.bucket) return volume.gcs.bucket;
  if (volume?.csi?.driver === "gcsfuse.run.googleapis.com") return volume.csi?.volumeAttributes?.bucketName;
  return null;
}

function volumeReadOnly(volume) {
  return volume?.gcs?.readOnly === true
    || (volume?.csi?.driver === "gcsfuse.run.googleapis.com" && volume.csi?.readOnly === true);
}

function assertJobReady(job) {
  if (Array.isArray(job?.status?.conditions)) {
    if (!job.status.conditions.some((condition) => condition?.type === "Ready" && condition?.status === "True")) {
      fail("CLOUD_RUN_JOB_NOT_READY");
    }
    return;
  }
  if (job?.terminalCondition && job.terminalCondition.state !== "CONDITION_SUCCEEDED") {
    fail("CLOUD_RUN_JOB_NOT_READY");
  }
}

function assertJob({ job, project, projectNumber, region, jobName, modelBucket, networkPolicySha256 }) {
  const expectedFullName = `projects/${project}/locations/${region}/jobs/${jobName}`;
  const v1Identity = job?.apiVersion === "run.googleapis.com/v1" && job?.kind === "Job"
    && job?.metadata?.name === jobName && String(job?.metadata?.namespace || "") === String(projectNumber)
    && job?.metadata?.labels?.["cloud.googleapis.com/location"] === region;
  if (!job || typeof job !== "object" || Array.isArray(job)
    || !(job.name === jobName || job.name === expectedFullName
      || String(job.name || "").endsWith(`/${expectedFullName}`) || v1Identity)) {
    fail("CLOUD_RUN_JOB_IDENTITY_MISMATCH");
  }
  if (jobAnnotations(job)["azylgo.pl/private-ai-policy-sha256"] !== networkPolicySha256) {
    fail("NETWORK_POLICY_SHA256_MISMATCH");
  }
  const outer = job.template || job.spec?.template?.spec;
  const task = jobTaskTemplate(job);
  const expectedServiceAccount = `azylgo-ai-preflight@${project}.iam.gserviceaccount.com`;
  if (!outer || !task || (task.serviceAccount || task.serviceAccountName) !== expectedServiceAccount) {
    fail("PREFLIGHT_SERVICE_ACCOUNT_MISMATCH");
  }
  assertJobReady(job);

  const access = vpcAccess(job, task);
  const interfaces = access?.networkInterfaces;
  if (!access || (access.connector !== undefined && access.connector !== "") || access.egress !== "ALL_TRAFFIC"
    || !Array.isArray(interfaces) || interfaces.length !== 1) fail("DIRECT_VPC_ALL_TRAFFIC_REQUIRED");
  const networkInterface = interfaces[0];
  if (resourceLeaf(networkInterface?.network) !== REQUIRED_NETWORK
    || resourceLeaf(networkInterface?.subnetwork) !== REQUIRED_SUBNETWORK
    || !sameStrings(networkInterface?.tags, [REQUIRED_NETWORK_TAG])) fail("DIRECT_VPC_INTERFACE_MISMATCH");

  const volumes = Array.isArray(task.volumes) ? task.volumes : [];
  const modelVolumes = volumes.filter((volume) => volumeBucket(volume) === modelBucket);
  if (modelVolumes.length !== 1 || modelVolumes[0].name !== "model-artifacts"
    || !volumeReadOnly(modelVolumes[0])) fail("MODEL_BUCKET_MOUNT_NOT_READ_ONLY");
  const containers = Array.isArray(task.containers) ? task.containers : [];
  const preflight = containers.find((container) => container?.name === "distributed-preflight");
  const mounts = Array.isArray(preflight?.volumeMounts) ? preflight.volumeMounts : [];
  if (!preflight || !mounts.some((mount) => mount?.name === modelVolumes[0].name && mount?.mountPath === "/models")
    || mounts.some((mount) => mount?.mountPath === "/models" && mount?.name !== modelVolumes[0].name)) {
    fail("MODEL_BUCKET_MOUNT_PATH_MISMATCH");
  }
  if (job.uri !== undefined || job.urls !== undefined || task.ingress !== undefined) fail("PUBLIC_INBOUND_SURFACE_PRESENT");
  return { expectedServiceAccount };
}

function assertProjectAndBucket({ projectDescription, bucketDescription, project, modelBucket }) {
  if (projectDescription?.projectId !== project || !PROJECT_NUMBER.test(String(projectDescription?.projectNumber || ""))) {
    fail("PROJECT_IDENTITY_MISMATCH");
  }
  if (!(bucketDescription?.name === modelBucket || bucketDescription?.id === modelBucket)
    || String(bucketDescription?.projectNumber || "") !== String(projectDescription.projectNumber)
    || bucketDescription?.location !== "EU"
    || bucketDescription?.iamConfiguration?.uniformBucketLevelAccess?.enabled !== true
    || bucketDescription?.iamConfiguration?.publicAccessPrevention !== "enforced") {
    fail("MODEL_BUCKET_SECURITY_MISMATCH");
  }
}

function assertModelBucketIam({ bucketPolicy, projectPolicy, serviceAccount }) {
  assertNoPublicMembers(bucketPolicy, "MODEL_BUCKET_IAM_INVALID");
  const principal = `serviceAccount:${serviceAccount}`;
  const directBindings = bindings(bucketPolicy, "MODEL_BUCKET_IAM_INVALID")
    .filter((binding) => binding.members.includes(principal));
  if (directBindings.length !== 1 || directBindings[0].role !== "roles/storage.objectViewer"
    || directBindings[0].condition !== undefined) fail("MODEL_BUCKET_IAM_NOT_OBJECT_VIEWER_ONLY");
  if (bindings(projectPolicy, "PROJECT_IAM_INVALID")
    .some((binding) => Array.isArray(binding?.members) && binding.members.includes(principal))) {
    fail("MODEL_IDENTITY_HAS_PROJECT_LEVEL_IAM");
  }
}

function assertNetwork({ network, subnetwork, project, region }) {
  if (network?.name !== REQUIRED_NETWORK || network?.autoCreateSubnetworks !== false
    || resourceLeaf(network?.selfLink) !== REQUIRED_NETWORK) fail("RUNTIME_NETWORK_MISMATCH");
  if (subnetwork?.name !== REQUIRED_SUBNETWORK || resourceLeaf(subnetwork?.region) !== region
    || resourceLeaf(subnetwork?.network) !== REQUIRED_NETWORK || subnetwork?.privateIpGoogleAccess !== true
    || (subnetwork.stackType !== undefined && subnetwork.stackType !== "IPV4_ONLY")) {
    fail("RUNTIME_SUBNETWORK_MISMATCH");
  }
  const projectSegment = `/projects/${project}/`;
  if (typeof network.selfLink !== "string" || !network.selfLink.includes(projectSegment)
    || typeof subnetwork.selfLink !== "string" || !subnetwork.selfLink.includes(projectSegment)) {
    fail("RUNTIME_NETWORK_PROJECT_MISMATCH");
  }
}

function assertRestrictedDns({ zone, recordSets }) {
  const visibleNetworks = zone?.privateVisibilityConfig?.networks;
  if (zone?.name !== REQUIRED_DNS_ZONE || zone?.dnsName !== "googleapis.com." || zone?.visibility !== "private"
    || !Array.isArray(visibleNetworks) || visibleNetworks.length !== 1
    || resourceLeaf(visibleNetworks[0]?.networkUrl) !== REQUIRED_NETWORK || !Array.isArray(recordSets)) {
    fail("RESTRICTED_GOOGLEAPIS_DNS_ZONE_MISMATCH");
  }
  const restricted = recordSets.filter((record) => record?.name === "restricted.googleapis.com." && record?.type === "A");
  const wildcard = recordSets.filter((record) => record?.name === "*.googleapis.com." && record?.type === "CNAME");
  if (restricted.length !== 1 || Number(restricted[0].ttl) !== 300
    || !sameStrings(restricted[0].rrdatas, RESTRICTED_GOOGLEAPIS_ADDRESSES)
    || wildcard.length !== 1 || Number(wildcard[0].ttl) !== 300
    || !sameStrings(wildcard[0].rrdatas, ["restricted.googleapis.com."])) {
    fail("RESTRICTED_GOOGLEAPIS_DNS_RECORD_MISMATCH");
  }
}

function ruleProtocol(rule) { return String(rule?.IPProtocol || rule?.ipProtocol || "").toLowerCase(); }

function assertRequiredFirewallRules({ allowRule, denyRule }) {
  const allow = Array.isArray(allowRule?.allowed) ? allowRule.allowed : [];
  if (allowRule?.name !== RESTRICTED_GOOGLEAPIS_RULE || allowRule?.direction !== "EGRESS"
    || Number(allowRule?.priority) !== 700 || allowRule?.disabled === true
    || resourceLeaf(allowRule?.network) !== REQUIRED_NETWORK
    || !sameStrings(allowRule?.targetTags, [REQUIRED_NETWORK_TAG])
    || !sameStrings(allowRule?.destinationRanges, [RESTRICTED_GOOGLEAPIS_RANGE])
    || allow.length !== 1 || ruleProtocol(allow[0]) !== "tcp" || !sameStrings(allow[0].ports, ["443"])
    || (Array.isArray(allowRule.denied) && allowRule.denied.length > 0)) {
    fail("RESTRICTED_GOOGLEAPIS_FIREWALL_MISMATCH");
  }
  const denied = Array.isArray(denyRule?.denied) ? denyRule.denied : [];
  if (denyRule?.name !== DEFAULT_DENY_RULE || denyRule?.direction !== "EGRESS"
    || Number(denyRule?.priority) !== 1000 || denyRule?.disabled === true
    || resourceLeaf(denyRule?.network) !== REQUIRED_NETWORK
    || !sameStrings(denyRule?.targetTags, [REQUIRED_NETWORK_TAG])
    || !sameStrings(denyRule?.destinationRanges, ["0.0.0.0/0"])
    || denied.length !== 1 || ruleProtocol(denied[0]) !== "all"
    || (Array.isArray(denied[0].ports) && denied[0].ports.length > 0)
    || (Array.isArray(denyRule.allowed) && denyRule.allowed.length > 0)) {
    fail("GENERAL_EGRESS_DENY_FIREWALL_MISMATCH");
  }
}

function effectiveFirewallRules(value) {
  if (Array.isArray(value)) return value;
  if (!value || typeof value !== "object") fail("EFFECTIVE_FIREWALL_RESPONSE_INVALID");
  const result = [];
  if (value.firewalls !== undefined) {
    if (!Array.isArray(value.firewalls)) fail("EFFECTIVE_FIREWALL_RESPONSE_INVALID");
    result.push(...value.firewalls);
  }
  if (value.firewallPolicys !== undefined) {
    if (!Array.isArray(value.firewallPolicys)) fail("EFFECTIVE_FIREWALL_RESPONSE_INVALID");
    for (const policy of value.firewallPolicys) {
      if (!Array.isArray(policy?.rules)) fail("EFFECTIVE_FIREWALL_RESPONSE_INVALID");
      result.push(...policy.rules.map((rule) => ({ ...rule, firewallPolicyName: policy.name })));
    }
  }
  if (result.length === 0) fail("EFFECTIVE_FIREWALL_RESPONSE_INVALID");
  return result;
}

function asStringList(value) {
  if (value === undefined || value === null || value === "") return [];
  if (Array.isArray(value) && value.every((item) => typeof item === "string")) return value;
  if (typeof value === "string") return value.split(",").map((item) => item.trim()).filter(Boolean);
  fail("EFFECTIVE_FIREWALL_RESPONSE_INVALID");
}

function effectiveAction(rule) {
  if (typeof rule?.action === "string") return rule.action.toUpperCase();
  if (Array.isArray(rule?.allowed) && rule.allowed.length > 0) return "ALLOW";
  if (Array.isArray(rule?.denied) && rule.denied.length > 0) return "DENY";
  return "";
}

function ruleAppliesToRuntime(rule, serviceAccount) {
  const targetTags = asStringList(rule?.targetTags ?? rule?.target_tags);
  if (targetTags.length > 0) return targetTags.includes(REQUIRED_NETWORK_TAG);
  const serviceAccounts = asStringList(
    rule?.targetServiceAccounts ?? rule?.target_service_accounts ?? rule?.target_svc_acct,
  ).map((value) => value.replace(/^serviceAccount:/, ""));
  if (serviceAccounts.length > 0) return serviceAccounts.includes(serviceAccount);
  const secureTags = rule?.targetSecureTags ?? rule?.target_secure_tags;
  if (Array.isArray(secureTags) && secureTags.length > 0) return false;
  return true;
}

function assertEffectiveFirewallPolicy({ effectiveFirewalls, serviceAccount }) {
  const rules = effectiveFirewallRules(effectiveFirewalls);
  const names = new Set(rules.map((rule) => rule?.name || rule?.ruleName).filter(Boolean));
  if (!names.has(RESTRICTED_GOOGLEAPIS_RULE) || !names.has(DEFAULT_DENY_RULE)) {
    fail("REQUIRED_FIREWALL_NOT_EFFECTIVE");
  }
  for (const rule of rules) {
    if (rule?.disabled === true || String(rule?.direction || "").toUpperCase() !== "EGRESS"
      || Number(rule?.priority) >= 1000 || effectiveAction(rule) !== "ALLOW"
      || !ruleAppliesToRuntime(rule, serviceAccount)) continue;
    const name = rule.name || rule.ruleName;
    const ranges = asStringList(rule.destinationRanges ?? rule.ipRanges ?? rule.ip_ranges ?? rule.match?.destIpRanges);
    if (name !== RESTRICTED_GOOGLEAPIS_RULE || Number(rule.priority) !== 700
      || !sameStrings(ranges, [RESTRICTED_GOOGLEAPIS_RANGE])) {
      fail("UNEXPECTED_RUNTIME_EGRESS_ALLOW");
    }
  }
}

function validateInputs({ project, region, job, modelBucket, networkPolicySha256, outputPath }) {
  if (!PROJECT.test(project || "") || /replace|disabled/i.test(project)) fail("PROJECT_INVALID");
  if (region !== REQUIRED_REGION) fail("REGION_INVALID");
  if (!JOB.test(job || "") || /replace|disabled/i.test(job)) fail("JOB_INVALID");
  if (!BUCKET.test(modelBucket || "") || /replace|disabled/i.test(modelBucket)) fail("MODEL_BUCKET_INVALID");
  if (!SHA256.test(networkPolicySha256 || "")) fail("NETWORK_POLICY_SHA256_INVALID");
  if (typeof outputPath !== "string" || !outputPath || outputPath.includes("\0")) fail("OUTPUT_PATH_INVALID");
}

export function runGcloudReadOnly(args) {
  const command = process.env.AZYLGO_GCLOUD || "gcloud";
  const windowsCommand = process.platform === "win32";
  if (windowsCommand && (!/^(?:gcloud(?:\.cmd)?|[A-Za-z]:\\[^"%*!^&|<>\r\n]+\.cmd)$/i.test(command))) {
    fail("GCLOUD_COMMAND_INVALID");
  }
  const executable = windowsCommand ? (process.env.ComSpec || "cmd.exe") : command;
  const commandArgs = windowsCommand ? ["/d", "/s", "/c", command, ...args] : args;
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(executable, commandArgs, {
      env: process.env,
      stdio: ["ignore", "pipe", "ignore"],
      windowsHide: true,
    });
    const chunks = [];
    let bytes = 0;
    let settled = false;
    const reject = () => {
      if (settled) return;
      settled = true;
      rejectPromise(new Error("GCLOUD_READ_FAILED"));
    };
    child.stdout.on("data", (chunk) => {
      bytes += chunk.length;
      if (bytes > 16 * 1024 * 1024) {
        child.kill();
        reject();
        return;
      }
      chunks.push(chunk);
    });
    child.once("error", reject);
    child.once("close", (code) => {
      if (settled) return;
      if (code !== 0) {
        reject();
        return;
      }
      settled = true;
      resolvePromise(Buffer.concat(chunks).toString("utf8"));
    });
  });
}

async function readGcloudJson(runGcloud, args, code) {
  try {
    const raw = await runGcloud(args);
    const parsed = typeof raw === "string" || Buffer.isBuffer(raw) ? JSON.parse(String(raw)) : raw;
    if (parsed === null || typeof parsed !== "object") fail(code);
    return parsed;
  } catch {
    fail(code);
  }
}

export async function produceDistributedNetworkEvidence({
  project,
  region,
  job,
  modelBucket,
  networkPolicySha256,
  outputPath,
  runGcloud = runGcloudReadOnly,
}) {
  validateInputs({ project, region, job, modelBucket, networkPolicySha256, outputPath });
  const format = ["--format=json", "--quiet"];
  const [projectDescription, jobDescription] = await Promise.all([
    readGcloudJson(runGcloud, ["projects", "describe", project, ...format], "PROJECT_DESCRIBE_FAILED"),
    readGcloudJson(runGcloud, ["run", "jobs", "describe", job, "--project", project, "--region", region, ...format],
      "CLOUD_RUN_JOB_DESCRIBE_FAILED"),
  ]);
  const { expectedServiceAccount } = assertJob({
    job: jobDescription,
    project,
    projectNumber: projectDescription.projectNumber,
    region,
    jobName: job,
    modelBucket,
    networkPolicySha256,
  });
  const [
    jobPolicy, bucketDescription, bucketPolicy, projectPolicy, network, subnetwork, zone, recordSets,
    allowRule, denyRule, effectiveFirewalls,
  ] = await Promise.all([
    readGcloudJson(runGcloud,
      ["run", "jobs", "get-iam-policy", job, "--project", project, "--region", region, ...format],
      "CLOUD_RUN_JOB_IAM_READ_FAILED"),
    readGcloudJson(runGcloud, [
      "storage", "buckets", "describe", `gs://${modelBucket}`, "--project", project, "--raw", ...format,
    ],
      "MODEL_BUCKET_DESCRIBE_FAILED"),
    readGcloudJson(runGcloud,
      ["storage", "buckets", "get-iam-policy", `gs://${modelBucket}`, "--project", project, ...format],
      "MODEL_BUCKET_IAM_READ_FAILED"),
    readGcloudJson(runGcloud, ["projects", "get-iam-policy", project, ...format], "PROJECT_IAM_READ_FAILED"),
    readGcloudJson(runGcloud,
      ["compute", "networks", "describe", REQUIRED_NETWORK, "--project", project, ...format],
      "RUNTIME_NETWORK_DESCRIBE_FAILED"),
    readGcloudJson(runGcloud,
      ["compute", "networks", "subnets", "describe", REQUIRED_SUBNETWORK, "--project", project, "--region", region, ...format],
      "RUNTIME_SUBNETWORK_DESCRIBE_FAILED"),
    readGcloudJson(runGcloud,
      ["dns", "managed-zones", "describe", REQUIRED_DNS_ZONE, "--project", project, ...format],
      "RESTRICTED_DNS_ZONE_DESCRIBE_FAILED"),
    readGcloudJson(runGcloud,
      ["dns", "record-sets", "list", "--zone", REQUIRED_DNS_ZONE, "--project", project, ...format],
      "RESTRICTED_DNS_RECORDS_LIST_FAILED"),
    readGcloudJson(runGcloud,
      ["compute", "firewall-rules", "describe", RESTRICTED_GOOGLEAPIS_RULE, "--project", project, ...format],
      "RESTRICTED_FIREWALL_DESCRIBE_FAILED"),
    readGcloudJson(runGcloud,
      ["compute", "firewall-rules", "describe", DEFAULT_DENY_RULE, "--project", project, ...format],
      "DENY_FIREWALL_DESCRIBE_FAILED"),
    readGcloudJson(runGcloud, [
      "compute", "network-firewall-policies", "get-effective-firewalls",
      `--network=${REQUIRED_NETWORK}`, `--region=${region}`, "--project", project, ...format,
    ], "EFFECTIVE_FIREWALL_READ_FAILED"),
  ]);

  assertNoPublicMembers(jobPolicy, "CLOUD_RUN_JOB_IAM_INVALID");
  assertProjectAndBucket({ projectDescription, bucketDescription, project, modelBucket });
  assertModelBucketIam({ bucketPolicy, projectPolicy, serviceAccount: expectedServiceAccount });
  assertNetwork({ network, subnetwork, project, region });
  assertRestrictedDns({ zone, recordSets });
  assertRequiredFirewallRules({ allowRule, denyRule });
  assertEffectiveFirewallPolicy({ effectiveFirewalls, serviceAccount: expectedServiceAccount });

  const evidence = {
    schemaVersion: "azylgo.private-ai.distributed-network-evidence.v1",
    status: "passed",
    region,
    publicInbound: false,
    privateGoogleApiEgress: true,
    readOnlyModelBucket: true,
    generalInternetEgressDenied: true,
    networkPolicyDigest: networkPolicySha256,
  };
  const serialized = canonicalJson(evidence) + "\n";
  try {
    await writeFile(resolve(outputPath), serialized, { flag: "wx", mode: 0o600 });
  } catch (error) {
    fail(error?.code === "EEXIST" ? "EVIDENCE_OUTPUT_ALREADY_EXISTS" : "EVIDENCE_OUTPUT_WRITE_FAILED");
  }
  return { evidence, evidenceSha256: sha256Hex(serialized) };
}

export function parseArguments(values) {
  const result = {};
  const allowed = new Set(["project", "region", "job", "model-bucket", "network-policy-sha256", "output"]);
  for (let index = 0; index < values.length; index += 2) {
    const flag = values[index];
    const value = values[index + 1];
    const key = flag?.startsWith("--") ? flag.slice(2) : "";
    if (!allowed.has(key) || value === undefined || Object.hasOwn(result, key)) fail("USAGE");
    result[key] = value;
  }
  if (Object.keys(result).length !== allowed.size) fail("USAGE");
  return result;
}

async function main() {
  const args = parseArguments(process.argv.slice(2));
  const result = await produceDistributedNetworkEvidence({
    project: args.project,
    region: args.region,
    job: args.job,
    modelBucket: args["model-bucket"],
    networkPolicySha256: args["network-policy-sha256"],
    outputPath: args.output,
  });
  process.stdout.write(canonicalJson({
    schemaVersion: result.evidence.schemaVersion,
    status: result.evidence.status,
    evidenceSha256: result.evidenceSha256,
  }) + "\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    process.stderr.write(canonicalJson({
      status: "failed",
      code: error instanceof Error ? error.message : "UNKNOWN",
    }) + "\n");
    process.exitCode = 2;
  });
}
