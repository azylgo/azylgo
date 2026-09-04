#!/usr/bin/env node

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";

import { createPinnedSvgRenderer } from "../../evals/src/fixture-renderer.mjs";
import { materializeCases, validateCorpus, validateLanguageRegistry } from "../../evals/src/harness.mjs";
import { canonicalJson, sha256Hex } from "../../runtime/src/canonical.mjs";
import { validateReleaseSpec } from "../cloud-run-images/validate-image-release-spec.mjs";
import {
  PHASE_B_EXECUTOR,
  PHASE_B_WORKFLOW,
  validatePhaseBProducerReceipt,
} from "../cloud-run-images/materialize-phase-b-producer-receipt.mjs";
import {
  validateCanonicalPhaseBChain,
  validateStageCandidateReceipt,
} from "./runtime-release-contract.mjs";

const IMPLEMENTATION_DIRECTORY = dirname(fileURLToPath(import.meta.url));
const REPOSITORY_ROOT = resolve(IMPLEMENTATION_DIRECTORY, "../../..");
const SOURCE_FILES = Object.freeze([
  "private-ai/evals/gate-a-live-runner.mjs",
  "private-ai/evals/gate-a-recovery-worker.mjs",
  "private-ai/evals/src/harness.mjs",
  "private-ai/runtime/src/canonical.mjs",
  "private-ai/runtime/src/errors.mjs",
]);
const BOOTSTRAP_FILE = "private-ai/evals/gate-a-bootstrap.mjs";
const SERVICE_TARGETS = Object.freeze([
  ["azylgo-private-ai-ocr", "specialist-adapter"],
  ["azylgo-private-ai-translation", "specialist-adapter"],
  ["azylgo-private-ai-retrieval", "specialist-adapter"],
  ["azylgo-private-ai-gpu", "gpu-supervisor"],
]);
const GIT_SHA = /^[a-f0-9]{40}$/;
const SHA256 = /^[a-f0-9]{64}$/;
const IMAGE = /^[^\s/@]+(?:\/[^\s/@]+)*@sha256:[a-f0-9]{64}$/;
const QUALIFIED_GCS = /^gs:\/\/([a-z0-9][a-z0-9._-]+)\/([A-Za-z0-9._/-]+)#([1-9][0-9]*)$/;
const VLLM_STARTUP_DIAGNOSTICS_PATH = "private-ai/release/cloud-run-images/vllm-startup-diagnostics.py";
const HARMONY_VOCAB_NAME = "o200k_base.tiktoken";
const HARMONY_VOCAB_SOURCE_URL = "https://openaipublic.blob.core.windows.net/encodings/o200k_base.tiktoken";
const HARMONY_VOCAB_SIZE_BYTES = 3_613_922;
const HARMONY_VOCAB_SHA256 = "446a9538cb6c348e3516120d7c08b09f57c36495e2acfffe59a5bf8b0cfb1a2d";
const HARMONY_VOCAB_TRANSPORT_SHA256 = "f0aa9360d18c71cedd7d63d2edbb507f6256e1a87701451a8fc93102a90e4f2f";

function fail(code) { const error = new Error(code); error.code = code; throw error; }
function rawSha256(bytes) { return createHash("sha256").update(bytes).digest("hex"); }
function digest(value) { return `sha256:${sha256Hex(canonicalJson(value))}`; }
function exactKeys(value, keys) {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    && canonicalJson(Object.keys(value).sort()) === canonicalJson([...keys].sort());
}

export function isRfc1918Ipv4(value) {
  const octets = String(value || "").split(".");
  if (octets.length !== 4 || octets.some((part) => !/^(?:0|[1-9][0-9]{0,2})$/u.test(part))) return false;
  const [first, second, third, fourth] = octets.map(Number);
  if ([first, second, third, fourth].some((part) => part < 0 || part > 255)) return false;
  return first === 10 || (first === 172 && second >= 16 && second <= 31)
    || (first === 192 && second === 168);
}

function parseArguments(values) {
  const result = {};
  for (let index = 0; index < values.length; index += 2) {
    if (!values[index]?.startsWith("--") || values[index + 1] === undefined) fail("GATE_A_PRODUCER_USAGE");
    result[values[index].slice(2)] = values[index + 1];
  }
  const required = [
    "source-sha", "phase-b-producer-object", "phase-b-producer-sha256", "stage-object", "stage-sha256",
    "output-directory", "confirm",
  ];
  if (required.some((key) => !result[key]) || result.confirm !== "RUN_PRIVATE_AI_GATE_A_CLOSED_CANARY") {
    fail("GATE_A_PRODUCER_USAGE");
  }
  return result;
}

function run(command, args, { cwd = REPOSITORY_ROOT, code = "GATE_A_COMMAND_FAILED", allowFailure = false } = {}) {
  const result = spawnSync(command, args, { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, windowsHide: true });
  if (!allowFailure && (result.error || result.status !== 0)) fail(`${code}:${command}`);
  return Object.freeze({ status: result.status, stdout: String(result.stdout || "").trim(),
    stderr: String(result.stderr || "").trim() });
}

function parseQualified(value, code) {
  const match = QUALIFIED_GCS.exec(value || "");
  if (!match || match[2].split("/").some((part) => !part || part === "." || part === "..")) fail(code);
  return Object.freeze({ bucket: match[1], name: match[2], generation: match[3], object: value });
}

export function validateOfflineHarmonyVocabSource(value, phaseBReference) {
  if (!exactKeys(value, [
    "name", "sourceUrl", "sizeBytes", "sha256", "transportObject", "transportSha256",
  ])) fail("GATE_A_HARMONY_VOCAB_SCHEMA_INVALID");
  const phaseBObject = parseQualified(phaseBReference, "GATE_A_PHASE_B_REFERENCE_INVALID");
  const transportObject = parseQualified(value.transportObject, "GATE_A_HARMONY_TRANSPORT_OBJECT_INVALID");
  const suffix = "/phase-b-evidence.json";
  if (!phaseBObject.name.endsWith(suffix)) fail("GATE_A_PHASE_B_REFERENCE_INVALID");
  const phaseBDirectory = phaseBObject.name.slice(0, -suffix.length);
  if (value.name !== HARMONY_VOCAB_NAME || value.sourceUrl !== HARMONY_VOCAB_SOURCE_URL
    || value.sizeBytes !== HARMONY_VOCAB_SIZE_BYTES || value.sha256 !== HARMONY_VOCAB_SHA256
    || value.transportSha256 !== HARMONY_VOCAB_TRANSPORT_SHA256
    || transportObject.bucket !== phaseBObject.bucket
    || transportObject.name !== `${phaseBDirectory}/runtime-tools/harmony/${HARMONY_VOCAB_SHA256}`
      + `/${HARMONY_VOCAB_NAME}.json`) fail("GATE_A_HARMONY_VOCAB_BINDING_INVALID");
  return Object.freeze({ object: value.transportObject, sha256: value.transportSha256 });
}

function workflowBinding(environment) {
  if (environment.GITHUB_REPOSITORY !== "azylgo/azylgo" || environment.GITHUB_REF !== "refs/heads/main"
    || environment.GITHUB_EVENT_NAME !== "workflow_dispatch" || !GIT_SHA.test(environment.GITHUB_SHA || "")
    || !/^[1-9][0-9]*$/.test(environment.GITHUB_RUN_ID || "")
    || !/^[1-9][0-9]*$/.test(environment.GITHUB_RUN_ATTEMPT || "")) fail("GATE_A_WORKFLOW_IDENTITY_INVALID");
  return Object.freeze({ repository: environment.GITHUB_REPOSITORY,
    ref: environment.GITHUB_REF, eventName: environment.GITHUB_EVENT_NAME,
    workflow: ".github/workflows/private-ai-runtime-evidence-review.yml", workflowSha: environment.GITHUB_SHA,
    runId: environment.GITHUB_RUN_ID, runAttempt: environment.GITHUB_RUN_ATTEMPT,
    environment: "private-ai-runtime-evidence-producer" });
}

function gitBytes(sha, path) {
  const result = spawnSync("git", ["show", `${sha}:${path}`], { cwd: REPOSITORY_ROOT, encoding: null,
    maxBuffer: 32 * 1024 * 1024, windowsHide: true });
  if (result.error || result.status !== 0) fail(`GATE_A_GIT_OBJECT_UNAVAILABLE:${path}`);
  return Buffer.from(result.stdout);
}

function gitJson(sha, path) {
  try { return JSON.parse(gitBytes(sha, path).toString("utf8")); }
  catch { fail(`GATE_A_GIT_JSON_INVALID:${path}`); }
}

async function downloadExact(reference, expectedSha256, path) {
  const bytes = await downloadBytesExact(reference, expectedSha256, path);
  try { return Object.freeze({ value: JSON.parse(bytes.toString("utf8")), bytes }); }
  catch { fail("GATE_A_INPUT_JSON_INVALID"); }
}

async function downloadBytesExact(reference, expectedSha256, path) {
  parseQualified(reference, "GATE_A_INPUT_OBJECT_NOT_QUALIFIED");
  if (!SHA256.test(expectedSha256 || "")) fail("GATE_A_INPUT_SHA_INVALID");
  run("gcloud", ["--quiet", "storage", "cp", reference, path], { code: "GATE_A_INPUT_DOWNLOAD_FAILED" });
  const bytes = await readFile(path);
  if (rawSha256(bytes) !== expectedSha256) fail("GATE_A_INPUT_SHA_MISMATCH");
  return bytes;
}

function objectWithoutGeneration(reference) {
  const parsed = parseQualified(reference, "GATE_A_INPUT_OBJECT_NOT_QUALIFIED");
  return `gs://${parsed.bucket}/${parsed.name}`;
}

function downloadedRecord(downloaded, ref) {
  return Object.freeze({ value: downloaded.value, bytes: downloaded.bytes,
    ref: Object.freeze({ object: ref.object, sha256: ref.sha256 }) });
}

async function uploadFileCreateOnlyOrVerify(path, object) {
  if (!/^gs:\/\/[a-z0-9][a-z0-9._-]+\/[A-Za-z0-9._/-]+$/.test(object || "") || object.includes("//", 5)) {
    fail("GATE_A_TOOLING_OBJECT_INVALID");
  }
  const bytes = await readFile(path);
  const created = run("gcloud", ["--quiet", "storage", "cp", path, object, "--if-generation-match=0"], {
    code: "GATE_A_TOOLING_UPLOAD_FAILED", allowFailure: true,
  });
  if (created.status !== 0 && !/(412|conditionNotMet|precondition)/i.test(created.stderr)) {
    fail("GATE_A_TOOLING_UPLOAD_FAILED");
  }
  const detail = JSON.parse(run("gcloud", ["--quiet", "storage", "objects", "describe", object, "--format=json"],
    { code: "GATE_A_TOOLING_DESCRIBE_FAILED" }).stdout);
  if (!/^[1-9][0-9]*$/.test(String(detail.generation || "")) || String(detail.size) !== String(bytes.length)) {
    fail("GATE_A_TOOLING_METADATA_INVALID");
  }
  const readbackPath = `${path}.readback`;
  await downloadBytesExact(`${object}#${detail.generation}`, rawSha256(bytes), readbackPath);
  return Object.freeze({ object: `${object}#${detail.generation}`, sha256: rawSha256(bytes) });
}

function serviceTemplate(description) {
  const candidates = [description?.spec?.template?.spec, description?.template,
    description?.template?.template, description?.template?.template?.spec]
    .filter((value) => value && typeof value === "object" && Array.isArray(value.containers));
  if (candidates.length !== 1) fail("GATE_A_SERVICE_SHAPE_UNSUPPORTED");
  return candidates[0];
}

function findContainers(description) {
  return serviceTemplate(description).containers;
}

function serviceAccount(description) {
  const values = [description?.spec?.template?.spec?.serviceAccountName, description?.template?.serviceAccount,
    description?.template?.template?.serviceAccount, description?.template?.template?.serviceAccountName]
    .filter((value) => typeof value === "string" && value);
  if (new Set(values).size !== 1) fail("GATE_A_SERVICE_ACCOUNT_AMBIGUOUS");
  return values[0];
}

function environmentMap(container) {
  const entries = Array.isArray(container?.env) ? container.env : [];
  const result = {};
  for (const entry of entries) {
    if (typeof entry?.name !== "string" || Object.hasOwn(result, entry.name)) fail("GATE_A_SERVICE_ENV_AMBIGUOUS");
    result[entry.name] = entry.value ?? { valueSource: entry.valueFrom ?? entry.valueSource };
  }
  return result;
}

function stableAnnotations(value) {
  const annotations = structuredClone(value && typeof value === "object" ? value : {});
  for (const key of [
    "run.googleapis.com/client-name", "run.googleapis.com/client-version", "run.googleapis.com/operation-id",
    "serving.knative.dev/creator", "serving.knative.dev/lastModifier",
  ]) delete annotations[key];
  return annotations;
}

function stableLabels(value) {
  const labels = structuredClone(value && typeof value === "object" ? value : {});
  delete labels["client.knative.dev/nonce"];
  delete labels["cloud.googleapis.com/location"];
  delete labels["run.googleapis.com/lastUpdatedTime"];
  return labels;
}

function normalizedBooleanControl(topLevel, annotation) {
  const hasTopLevel = topLevel !== undefined;
  const hasAnnotation = annotation !== undefined;
  if ((hasTopLevel && typeof topLevel !== "boolean")
    || (hasAnnotation && annotation !== "true" && annotation !== "false")) {
    fail("GATE_A_SERVICE_SECURITY_CONTROL_INVALID");
  }
  const annotationValue = annotation === "true";
  if (hasTopLevel && hasAnnotation && topLevel !== annotationValue) {
    fail("GATE_A_SERVICE_SECURITY_CONTROL_AMBIGUOUS");
  }
  return hasTopLevel ? topLevel : hasAnnotation ? annotationValue : false;
}

function latestReadyRevision(description) {
  const value = description?.latestReadyRevision ?? description?.status?.latestReadyRevisionName
    ?? description?.status?.latestReadyRevision;
  if (typeof value !== "string" || !/^[a-z][a-z0-9-]{2,62}-[a-z0-9-]{1,63}$/u.test(value)) {
    fail("GATE_A_SERVICE_LATEST_REVISION_INVALID");
  }
  return value;
}

function normalizedTraffic(description) {
  const entries = Array.isArray(description?.traffic) ? description.traffic : description?.status?.traffic;
  const latest = latestReadyRevision(description);
  if (!Array.isArray(entries) || entries.length !== 1) fail("GATE_A_SERVICE_TRAFFIC_AMBIGUOUS");
  const entry = entries[0];
  const isLatest = entry?.latestRevision === true || String(entry?.type || "").toUpperCase().includes("LATEST");
  const explicitRevisions = [entry?.revision, entry?.revisionName]
    .filter((value) => typeof value === "string" && value.length > 0);
  if (new Set(explicitRevisions).size > 1) fail("GATE_A_SERVICE_TRAFFIC_REVISION_AMBIGUOUS");
  const revision = explicitRevisions[0] || (isLatest ? latest : "");
  const percent = Number(entry?.percent);
  if (!revision || percent !== 100 || (entry?.tag !== undefined && entry.tag !== "")) {
    fail("GATE_A_SERVICE_TRAFFIC_INVALID");
  }
  return Object.freeze([{ revision, percent: 100, latestRevision: isLatest }]);
}

function containerSecurityShape(container) {
  const configuration = structuredClone(container);
  for (const key of ["name", "image", "command", "args", "env"]) delete configuration[key];
  return {
    name: container.name,
    image: container.image,
    command: Array.isArray(container.command) ? container.command : [],
    args: Array.isArray(container.args) ? container.args : [],
    environment: environmentMap(container),
    configuration,
  };
}

function serviceTemplateMetadata(description) {
  if (description?.spec?.template?.metadata && typeof description.spec.template.metadata === "object") {
    return description.spec.template.metadata;
  }
  const template = description?.template?.template ?? description?.template;
  if (!template || typeof template !== "object") return {};
  return template.metadata && typeof template.metadata === "object" ? template.metadata : template;
}

export function serviceSecurityShape(description, targetContainer) {
  const template = serviceTemplate(description);
  const templateMetadata = serviceTemplateMetadata(description);
  const containers = findContainers(description);
  const target = containers.filter((container) => container?.name === targetContainer);
  if (target.length !== 1 || containers.some((container) => !IMAGE.test(container?.image || ""))) {
    fail("GATE_A_SERVICE_CONTAINER_INVALID");
  }
  const annotations = description?.metadata?.annotations || description?.annotations || description?.effectiveAnnotations || {};
  const ingress = description?.ingress || annotations["run.googleapis.com/ingress"];
  if (!String(ingress || "").toLowerCase().includes("internal")) fail("GATE_A_SERVICE_INGRESS_NOT_INTERNAL");
  const templateConfiguration = structuredClone(template);
  for (const key of ["containers", "serviceAccount", "serviceAccountName", "revision"]) {
    delete templateConfiguration[key];
  }
  templateConfiguration.annotations = stableAnnotations(templateMetadata.annotations
    ?? templateConfiguration.annotations);
  templateConfiguration.labels = stableLabels(templateMetadata.labels ?? templateConfiguration.labels);
  // Terraform deletion protection is provider state rather than a Cloud Run API field. The focused exact-R
  // Terraform test and applied-plan receipt own that invariant; this live shape contains only observable controls.
  return Object.freeze({
    serviceAccount: serviceAccount(description),
    ingress: String(ingress),
    invokerIamDisabled: normalizedBooleanControl(description?.invokerIamDisabled,
      annotations["run.googleapis.com/invoker-iam-disabled"]),
    launchStage: String(description?.launchStage || ""),
    labels: stableLabels(description?.labels ?? description?.metadata?.labels),
    annotations: stableAnnotations(annotations),
    defaultUrlDisabled: normalizedBooleanControl(description?.defaultUriDisabled,
      annotations["run.googleapis.com/default-url-disabled"]),
    templateConfiguration,
    containers: containers.map(containerSecurityShape).sort((a, b) => a.name.localeCompare(b.name)),
    traffic: normalizedTraffic(description),
    latestReadyRevision: latestReadyRevision(description),
    targetContainer,
  });
}

function withCanaryEnvironment(shape, manifestPath, diagnostics = undefined) {
  const copy = structuredClone(shape);
  const target = copy.containers.find((container) => container.name === shape.targetContainer);
  target.environment.AZYLGO_RUNTIME_STAGE = "production";
  target.environment.AZYLGO_RUNTIME_ENTRYPOINT = "application-serving";
  target.environment.AZYLGO_MANIFEST_PATH = manifestPath;
  if (diagnostics) {
    target.command = ["python3"];
    target.args = [diagnostics.path];
  }
  return copy;
}

function assertIsolatedBaseline(shape, { sourceSha, stageReceipt }) {
  const target = shape.containers.find((container) => container.name === shape.targetContainer);
  const stagedManifest = parseQualified(stageReceipt?.candidate?.manifest?.object,
    "GATE_A_BASELINE_MANIFEST_REFERENCE_INVALID");
  const expectedManifestPath = `/runtime-manifest/${stagedManifest.name}`;
  const environment = target?.environment || {};
  if (environment.AZYLGO_RUNTIME_STAGE !== "isolated-evidence"
    || environment.AZYLGO_RUNTIME_ENTRYPOINT !== "isolated-evidence-probe"
    || environment.AZYLGO_MANIFEST_PATH !== expectedManifestPath
    || environment.AZYLGO_ISOLATED_EVIDENCE_IMAGE_SOURCE_SHA !== sourceSha
    || environment.AZYLGO_ISOLATED_EVIDENCE_PHASE_B_OBJECT !== stageReceipt.phaseB.object
    || environment.AZYLGO_ISOLATED_EVIDENCE_PHASE_B_SHA256 !== stageReceipt.phaseB.sha256
    || Object.hasOwn(environment, "AZYLGO_RUNTIME_REVIEW_SHA")
    || Object.hasOwn(environment, "AZYLGO_RUNTIME_PROMOTION_SHA")
    || shape.invokerIamDisabled !== true || shape.defaultUrlDisabled !== true
    || shape.traffic.length !== 1 || shape.traffic[0].latestRevision !== true
    || shape.traffic[0].revision !== shape.latestReadyRevision || shape.traffic[0].percent !== 100) {
    fail("GATE_A_SERVICE_BASELINE_NOT_ISOLATED");
  }
}

function environmentArgs(values) {
  return Object.entries(values).map(([key, value]) => {
    if (typeof value !== "string" || /[,\r\n]/.test(value)) fail("GATE_A_SERVICE_ENV_VALUE_INVALID");
    return `${key}=${value}`;
  }).join(",");
}

function gcloudList(values) {
  const delimiter = "~";
  if (values.some((value) => typeof value !== "string" || value.includes(delimiter) || /[\r\n]/.test(value))) {
    fail("GATE_A_GCLOUD_LIST_INVALID");
  }
  return `^${delimiter}^${values.join(delimiter)}`;
}

function updateService(serviceName, containerName, environment, projectId, region, options = {}) {
  const args = ["--quiet", "run", "services", "update", serviceName, "--project", projectId, "--region", region,
    "--container", containerName, `--update-env-vars=${environmentArgs(environment)}`];
  if (Array.isArray(options.removeEnvironment) && options.removeEnvironment.length > 0) {
    if (options.removeEnvironment.some((key) => !/^[A-Z][A-Z0-9_]{1,100}$/.test(key))) fail("GATE_A_ENV_REMOVE_INVALID");
    args.push(`--remove-env-vars=${options.removeEnvironment.join(",")}`);
  }
  if (options.clearCommand === true) args.push("--command=", "--args=");
  if (options.command !== undefined) {
    if (typeof options.command !== "string" || /[,\r\n]/.test(options.command)
      || !Array.isArray(options.args)) fail("GATE_A_SERVICE_COMMAND_INVALID");
    args.push("--command", options.command, `--args=${gcloudList(options.args)}`);
  }
  run("gcloud", args, { code: "GATE_A_SERVICE_UPDATE_FAILED" });
}

function describeService(serviceName, projectId, region) {
  return JSON.parse(run("gcloud", ["--quiet", "run", "services", "describe", serviceName, "--project", projectId,
    "--region", region, "--format=json"], { code: "GATE_A_SERVICE_DESCRIBE_FAILED" }).stdout);
}

function describeJob(jobName, projectId, region) {
  return JSON.parse(run("gcloud", ["--quiet", "run", "jobs", "describe", jobName, "--project", projectId,
    "--region", region, "--format=json"], { code: "GATE_A_JOB_DESCRIBE_FAILED" }).stdout);
}

export function jobExecutionShape(description, containerName = "gate-a-evidence") {
  const templateCandidates = [
    { execution: description?.spec?.template, executionSpec: description?.spec?.template?.spec,
      template: description?.spec?.template?.spec?.template?.spec },
    { execution: description?.template, executionSpec: description?.template,
      template: description?.template?.template },
    { execution: description?.template, executionSpec: description?.template,
      template: description?.template?.template?.spec },
  ].filter(({ execution, executionSpec, template }) => execution && typeof execution === "object"
    && executionSpec && typeof executionSpec === "object"
    && template && typeof template === "object" && Array.isArray(template.containers));
  if (templateCandidates.length !== 1) fail("GATE_A_JOB_SHAPE_UNSUPPORTED");
  const [{ execution, executionSpec, template }] = templateCandidates;
  const containers = template?.containers;
  const matches = Array.isArray(containers) ? containers.filter((container) => container?.name === containerName) : [];
  if (!Array.isArray(containers) || containers.length !== 1 || matches.length !== 1
    || !IMAGE.test(matches[0]?.image || "")) {
    fail("GATE_A_JOB_SHAPE_INVALID");
  }
  const command = Array.isArray(matches[0].command) ? matches[0].command : [];
  const args = Array.isArray(matches[0].args) ? matches[0].args : [];
  if (command.some((value) => typeof value !== "string" || /[,\r\n]/.test(value))
    || args.some((value) => typeof value !== "string" || /[,\r\n]/.test(value))) fail("GATE_A_JOB_COMMAND_INVALID");
  const containerConfiguration = structuredClone(matches[0]);
  for (const key of ["name", "image", "command", "args", "env"]) delete containerConfiguration[key];
  const templateConfiguration = structuredClone(template);
  for (const key of ["containers", "serviceAccount", "serviceAccountName", "maxRetries"]) {
    delete templateConfiguration[key];
  }
  templateConfiguration.annotations = stableAnnotations(templateConfiguration.annotations);
  const executionConfiguration = structuredClone(executionSpec);
  for (const key of ["parallelism", "taskCount", "task_count", "template"]) delete executionConfiguration[key];
  executionConfiguration.annotations = stableAnnotations(execution?.metadata?.annotations
    ?? executionConfiguration.annotations);
  executionConfiguration.labels = stableLabels(execution?.metadata?.labels ?? executionConfiguration.labels);
  return Object.freeze({
    labels: stableLabels(description?.labels ?? description?.metadata?.labels),
    serviceAccount: template?.serviceAccount ?? template?.serviceAccountName,
    taskCount: Number(executionSpec?.taskCount ?? executionSpec?.task_count),
    parallelism: Number(executionSpec?.parallelism),
    maxRetries: Number(template?.maxRetries),
    executionConfiguration,
    templateConfiguration,
    container: Object.freeze({ image: matches[0].image, command: Object.freeze(command), args: Object.freeze(args),
      environment: Object.freeze(environmentMap(matches[0])), configuration: containerConfiguration }),
  });
}

function exactSecretVolume(volume, { name, secretName, path }) {
  const secret = volume?.secret;
  const item = Array.isArray(secret?.items) && secret.items.length === 1 ? secret.items[0] : null;
  return exactKeys(volume, ["name", "secret"]) && volume.name === name
    && exactKeys(secret, ["items", "secretName"]) && secret.secretName === secretName
    && exactKeys(item, ["key", "mode", "path"]) && /^[1-9][0-9]*$/u.test(String(item.key || ""))
    && item.mode === 256 && item.path === path;
}

export function assertInertJobBaseline(shape, { projectId, region, expectedImage, releaseBucket }) {
  const actualRepository = String(shape?.container?.image || "").split("@sha256:")[0];
  const expectedRepository = String(expectedImage || "").split("@sha256:")[0];
  const environment = shape?.container?.environment;
  const sourceSha = environment?.AZYLGO_GATE_A_SOURCE_SHA;
  const volumes = shape?.templateConfiguration?.volumes;
  const volumeByName = new Map(Array.isArray(volumes) ? volumes.map((volume) => [volume?.name, volume]) : []);
  const expectedExecutionAnnotations = {
    "run.googleapis.com/execution-environment": "gen2",
    "run.googleapis.com/network-interfaces": JSON.stringify([{
      network: "azylgo-ai-cloud-run-private", subnetwork: "azylgo-ai-run-runtime-eu",
      tags: ["azylgo-ai-runtime", "azylgo-ai-gate-a-evidence"],
    }]),
    "run.googleapis.com/vpc-access-egress": "all-traffic",
  };
  const expectedLabels = {
    application: "azylgo-private-ai", data_class: "special-category", environment: "production",
    "goog-terraform-provisioned": "true", managed_by: "terraform", purpose: "gate-a-live-evidence",
  };
  if (!/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/u.test(projectId || "")
    || region !== "europe-west4" || releaseBucket !== "azylgo-private-ai-20260831-release-evidence-eu"
    || !IMAGE.test(expectedImage || "") || actualRepository !== expectedRepository
    || canonicalJson(shape?.labels) !== canonicalJson(expectedLabels)
    || canonicalJson(shape?.container?.command) !== canonicalJson(["/bin/sh"])
    || canonicalJson(shape?.container?.args) !== canonicalJson(["-c", "exit 64"])
    || shape?.taskCount !== 1 || shape?.parallelism !== 1 || shape?.maxRetries !== 0
    || shape?.serviceAccount !== `azylgo-ai-gate-a-evidence@${projectId}.iam.gserviceaccount.com`
    || canonicalJson(shape?.executionConfiguration) !== canonicalJson({
      annotations: expectedExecutionAnnotations, labels: {},
    })
    || !exactKeys(shape?.templateConfiguration, ["timeoutSeconds", "volumes", "annotations"])
    || shape.templateConfiguration.timeoutSeconds !== "14400"
    || !exactKeys(shape.templateConfiguration.annotations, []) || volumeByName.size !== 2
    || !exactSecretVolume(volumeByName.get("gate-a-internal-token"), {
      name: "gate-a-internal-token", secretName: "azylgo-private-ai-internal-model-token", path: "internal_model_token",
    })
    || !exactSecretVolume(volumeByName.get("gate-a-hmac"), {
      name: "gate-a-hmac", secretName: "azylgo-private-ai-tunnel-hmac", path: "tunnel_hmac_secret",
    })
    || !exactKeys(shape?.container?.configuration, ["resources", "volumeMounts"])
    || canonicalJson(shape.container.configuration.resources) !== canonicalJson({ limits: { cpu: "2", memory: "2Gi" } })
    || canonicalJson(shape.container.configuration.volumeMounts) !== canonicalJson([
      { mountPath: "/runtime-secrets/internal", name: "gate-a-internal-token" },
      { mountPath: "/runtime-secrets/hmac", name: "gate-a-hmac" },
    ])
    || !exactKeys(environment, [
      "AZYLGO_GATE_A_OUTPUT_PREFIX", "AZYLGO_GATE_A_INTERNAL_TOKEN_PATH", "AZYLGO_GATE_A_SOURCE_SHA",
      "AZYLGO_GATE_A_OUTPUT_BUCKET", "AZYLGO_GATE_A_PROJECT_ID", "AZYLGO_GATE_A_PRIVATE_ORIGIN",
      "AZYLGO_GATE_A_REGION", "AZYLGO_GATE_A_MODEL_ADDRESS", "AZYLGO_GATE_A_HMAC_PATH",
    ])
    || !GIT_SHA.test(sourceSha || "")
    || environment.AZYLGO_GATE_A_OUTPUT_PREFIX !== `runtime-evidence/${sourceSha}/gate-a/`
    || environment.AZYLGO_GATE_A_INTERNAL_TOKEN_PATH !== "/runtime-secrets/internal/internal_model_token"
    || environment.AZYLGO_GATE_A_OUTPUT_BUCKET !== releaseBucket
    || environment.AZYLGO_GATE_A_PROJECT_ID !== projectId
    || environment.AZYLGO_GATE_A_PRIVATE_ORIGIN !== "https://private-ai-origin.azylgo.pl:8443"
    || environment.AZYLGO_GATE_A_REGION !== region
    || !isRfc1918Ipv4(environment.AZYLGO_GATE_A_MODEL_ADDRESS)
    || environment.AZYLGO_GATE_A_HMAC_PATH !== "/runtime-secrets/hmac/tunnel_hmac_secret") {
    fail("GATE_A_JOB_NOT_INERT");
  }
}

export function assertJobExecutionsQuiescent(executions) {
  if (!Array.isArray(executions)) fail("GATE_A_JOB_EXECUTIONS_INVALID");
  for (const execution of executions) {
    const completionTime = execution?.status?.completionTime ?? execution?.completionTime;
    const conditions = execution?.status?.conditions ?? execution?.conditions ?? [];
    const terminalCondition = Array.isArray(conditions) && conditions.some((condition) => {
      if (condition?.type !== "Completed") return false;
      return condition.status === "True" || condition.status === "False"
        || new Set(["CONDITION_SUCCEEDED", "CONDITION_FAILED", "CONDITION_CANCELLED"]).has(condition.state);
    });
    if (!(typeof completionTime === "string" && Number.isFinite(Date.parse(completionTime))) && !terminalCondition) {
      fail("GATE_A_JOB_EXECUTION_ACTIVE");
    }
  }
}

function listJobExecutions(jobName, projectId, region) {
  const stdout = run("gcloud", ["--quiet", "run", "jobs", "executions", "list", "--job", jobName,
    "--project", projectId, "--region", region, "--format=json"], {
    code: "GATE_A_JOB_EXECUTIONS_LIST_FAILED",
  }).stdout;
  try { return JSON.parse(stdout || "[]"); }
  catch { fail("GATE_A_JOB_EXECUTIONS_INVALID"); }
}

function updateJob(jobName, shape, projectId, region) {
  if (shape.container.command.length !== 1) fail("GATE_A_JOB_COMMAND_INVALID");
  run("gcloud", ["--quiet", "run", "jobs", "update", jobName, "--project", projectId, "--region", region,
    "--tasks", String(shape.taskCount), "--parallelism", String(shape.parallelism),
    "--max-retries", String(shape.maxRetries),
    "--container", "gate-a-evidence", "--image", shape.container.image,
    "--command", shape.container.command[0], `--args=${gcloudList(shape.container.args)}`],
  { code: "GATE_A_JOB_UPDATE_FAILED" });
}

function assertOnlyCanaryChange(before, after, manifestPath, diagnostics = undefined) {
  const expected = withCanaryEnvironment(before, manifestPath, diagnostics);
  expected.latestReadyRevision = after.latestReadyRevision;
  expected.traffic = after.traffic;
  if (canonicalJson(after) !== canonicalJson(expected) || after.defaultUrlDisabled !== true
    || after.invokerIamDisabled !== true
    || after.traffic.length !== 1 || after.traffic[0].latestRevision !== true
    || after.traffic[0].revision !== after.latestReadyRevision
    || after.traffic[0].percent !== 100) {
    fail("GATE_A_SERVICE_CANARY_DRIFT");
  }
}

function restoreEnvironment(shape) {
  const environment = shape.containers.find((container) => container.name === shape.targetContainer).environment;
  const restored = {};
  for (const key of ["AZYLGO_RUNTIME_STAGE", "AZYLGO_RUNTIME_ENTRYPOINT", "AZYLGO_MANIFEST_PATH"]) {
    if (typeof environment[key] !== "string") fail("GATE_A_SERVICE_RESTORE_ENV_INVALID");
    restored[key] = environment[key];
  }
  return restored;
}

function restoreService(snapshot, projectId, region) {
  const target = snapshot.before.containers.find((container) => container.name === snapshot.containerName);
  const options = {};
  if (snapshot.containerName === "gpu-supervisor") {
    if (target.command.length === 0 && target.args.length === 0) options.clearCommand = true;
    else if (target.command.length === 1) { options.command = target.command[0]; options.args = target.args; }
    else fail("GATE_A_SERVICE_RESTORE_COMMAND_INVALID");
  }
  updateService(snapshot.serviceName, snapshot.containerName, restoreEnvironment(snapshot.before), projectId, region, options);
  const restoredRevision = serviceSecurityShape(
    describeService(snapshot.serviceName, projectId, region),
    snapshot.containerName,
  );
  const expectedRevision = structuredClone(snapshot.before);
  expectedRevision.latestReadyRevision = restoredRevision.latestReadyRevision;
  expectedRevision.traffic = restoredRevision.traffic;
  if (canonicalJson(restoredRevision) !== canonicalJson(expectedRevision)) {
    fail("GATE_A_SERVICE_RESTORE_CONFIGURATION_MISMATCH");
  }
  run("gcloud", ["--quiet", "run", "services", "update-traffic", snapshot.serviceName,
    "--project", projectId, "--region", region, "--to-latest"], {
    code: "GATE_A_SERVICE_RESTORE_TRAFFIC_FAILED",
  });
}

function assertServiceRestored(before, after) {
  const expected = structuredClone(before);
  expected.latestReadyRevision = after.latestReadyRevision;
  expected.traffic = [{ revision: after.latestReadyRevision, percent: 100, latestRevision: true }];
  if (canonicalJson(after) !== canonicalJson(expected)) fail("GATE_A_SERVICE_RESTORE_MISMATCH");
}

function imagesFromBuildSet(buildSet) {
  const images = {
    AZYLGO_RUNTIME_IMAGE: buildSet.images?.gateway_runtime?.reference,
    AZYLGO_OCR_IMAGE: buildSet.images?.ocr?.reference,
    AZYLGO_TRANSLATION_IMAGE: buildSet.images?.translation?.reference,
    AZYLGO_RETRIEVAL_IMAGE: buildSet.images?.retrieval?.reference,
    AZYLGO_GPU_SUPERVISOR_IMAGE: buildSet.images?.gpu_supervisor?.reference,
  };
  if (Object.values(images).some((value) => !IMAGE.test(value || ""))) fail("GATE_A_BUILD_SET_IMAGE_INVALID");
  return images;
}

export function materializeCanaryManifest({ isolatedManifest, sourceSha, producerSha, bindings }) {
  if (isolatedManifest?.schemaVersion !== "azylgo.private-ai.manifest.v1"
    || isolatedManifest.status !== "candidate-disabled" || isolatedManifest.activation?.allowed !== false
    || !GIT_SHA.test(sourceSha || "") || !GIT_SHA.test(producerSha || "")) fail("GATE_A_ISOLATED_MANIFEST_INVALID");
  const candidate = structuredClone(isolatedManifest);
  delete candidate.isolatedEvidence;
  const candidateDigest = digest(candidate);
  const compatibility = {
    licenseReviewDigest: digest({ status: "reviewed", modelLicenses: candidate.models.map(({ role, modelId, license }) => ({ role, modelId, license })) }),
    sbomDigest: bindings.sbomDigest,
    containerSignatureDigest: bindings.signatureDigest,
    syntheticEvalDigest: digest({ status: "pending-live-measurement", scope: "gate-a-closed-canary" }),
    noEgressTestDigest: digest({ status: "pending-live-measurement", scope: "gate-a-closed-canary" }),
    recoveryExerciseDigest: digest({ status: "pending-live-measurement", scope: "gate-a-closed-canary" }),
    dpiaApprovalDigest: bindings.governanceDigest,
    independentReviewDigest: digest({ status: "pending-protected-environment-review", independentReviewClaimed: false }),
  };
  const canary = structuredClone(candidate);
  canary.status = "production-active";
  canary.activation = { allowed: true, blockers: [], evidence: compatibility };
  canary.gateAEvidenceCanary = {
    schemaVersion: "azylgo.private-ai.gate-a-closed-canary.v1", mode: "transient-closed-synthetic",
    candidateManifestDigest: candidateDigest,
    imageSourceSha: sourceSha, producerSha, publicInbound: false, connectorAttached: false,
    realDossierDataUsed: false, activationEvidenceCompatibilityOnly: true,
    startupDiagnosticsLauncher: bindings.startupDiagnosticsLauncher,
    offlineHarmonyVocab: bindings.offlineHarmonyVocab,
  };
  return Object.freeze({ candidate: Object.freeze(candidate), canary: Object.freeze(canary), candidateDigest });
}

async function main({ environment = process.env } = {}) {
  const args = parseArguments(process.argv.slice(2));
  const workflow = workflowBinding(environment);
  const sourceSha = args["source-sha"];
  if (!GIT_SHA.test(sourceSha) || sourceSha === workflow.workflowSha) fail("GATE_A_SOURCE_SHA_INVALID");
  run("git", ["merge-base", "--is-ancestor", sourceSha, workflow.workflowSha], { code: "GATE_A_SOURCE_NOT_ANCESTOR" });

  const outputDirectory = resolve(args["output-directory"]);
  await mkdir(outputDirectory, { recursive: true, mode: 0o700 });
  const temporary = await mkdtemp(join(tmpdir(), "azylgo-gate-a-producer-"));
  const executionId = `gatea_${workflow.runId}_${workflow.runAttempt}_${workflow.workflowSha.slice(0, 12)}`;
  const spec = gitJson(sourceSha, "private-ai/release/cloud-run-images/image-release-spec.json");
  const sourceCandidate = gitJson(sourceSha, "private-ai/model-manifest.candidate.json");
  const sourceProfile = gitJson(sourceSha, "private-ai/infra/gcp-cloud-run/profile.release.json");
  const registry = gitJson(sourceSha, "private-ai/evals/language-registry.v1.json");
  const corpus = gitJson(sourceSha, "private-ai/evals/corpus.v1.json");
  const governanceBytes = gitBytes(workflow.workflowSha, "private-ai/governance/dpia-and-operational-approval.2026-09-01.json");
  await validateReleaseSpec({ spec, repositoryRoot: REPOSITORY_ROOT });
  validateLanguageRegistry(registry); validateCorpus(corpus, registry);

  let snapshots = [];
  const pendingServiceRestores = [];
  let jobMutated = false;
  let jobSnapshot;
  try {
    const producerRecord = await downloadExact(args["phase-b-producer-object"], args["phase-b-producer-sha256"],
      join(temporary, "phase-b-producer.json"));
    const stageRecord = await downloadExact(args["stage-object"], args["stage-sha256"], join(temporary, "stage.json"));
    if (producerRecord.value.imageSourceSha !== sourceSha
      || !GIT_SHA.test(producerRecord.value.producerWorkflowSha || "")) fail("GATE_A_PHASE_B_PRODUCER_INVALID");
    run("git", ["merge-base", "--is-ancestor", sourceSha, producerRecord.value.producerWorkflowSha],
      { code: "GATE_A_PHASE_B_PRODUCER_ANCESTRY_INVALID" });
    run("git", ["merge-base", "--is-ancestor", producerRecord.value.producerWorkflowSha, workflow.workflowSha],
      { code: "GATE_A_REVIEW_ANCESTRY_INVALID" });
    const producerRef = { object: args["phase-b-producer-object"], sha256: args["phase-b-producer-sha256"] };
    const stageRef = { object: args["stage-object"], sha256: args["stage-sha256"] };
    const stageProducerSha = stageRecord.value?.workflow?.workflowSha;
    if (!GIT_SHA.test(stageProducerSha || "")) fail("GATE_A_STAGE_PRODUCER_INVALID");
    run("git", ["merge-base", "--is-ancestor", sourceSha, stageProducerSha],
      { code: "GATE_A_STAGE_PRODUCER_SOURCE_ANCESTRY_INVALID" });
    run("git", ["merge-base", "--is-ancestor", stageProducerSha, workflow.workflowSha],
      { code: "GATE_A_STAGE_PRODUCER_REVIEW_ANCESTRY_INVALID" });
    validateStageCandidateReceipt(stageRecord.value, {
      sourceSha,
      producerSha: stageProducerSha,
      receiptReference: stageRef,
    });
    const buildSetRef = producerRecord.value.phaseA?.buildSet;
    const phaseARef = producerRecord.value.phaseA?.evidenceIndex;
    const phaseBRef = producerRecord.value.phaseB?.evidence;
    validatePhaseBProducerReceipt(producerRecord.value, {
      reference: producerRef,
      imageSourceSha: sourceSha,
      phaseBReference: phaseBRef,
      phaseAIndexReference: phaseARef,
      buildSetReference: buildSetRef,
      workflowBytes: gitBytes(producerRecord.value.producerWorkflowSha, PHASE_B_WORKFLOW),
      executorBytes: gitBytes(producerRecord.value.producerWorkflowSha, PHASE_B_EXECUTOR),
    });
    if (canonicalJson(stageRecord.value.phaseB) !== canonicalJson(phaseBRef)) fail("GATE_A_STAGE_PHASE_B_MISMATCH");
    const phaseARecord = await downloadExact(phaseARef.object, phaseARef.sha256, join(temporary, "phase-a.json"));
    const buildSetRecord = await downloadExact(buildSetRef.object, buildSetRef.sha256, join(temporary, "build-set.json"));
    const phaseBRecord = await downloadExact(phaseBRef.object, phaseBRef.sha256, join(temporary, "phase-b.json"));
    const isolatedRef = stageRecord.value.candidate.manifest;
    const isolatedRecord = await downloadExact(isolatedRef.object, isolatedRef.rawSha256, join(temporary, "isolated.json"));
    const diagnosticsLauncher = phaseBRecord.value.gpuProof?.startupDiagnosticsLauncher;
    const offlineHarmonyVocab = phaseBRecord.value.gpuProof?.offlineHarmonyVocab;
    if (!exactKeys(diagnosticsLauncher, ["object", "sha256", "repositoryPath"])
      || diagnosticsLauncher.repositoryPath !== VLLM_STARTUP_DIAGNOSTICS_PATH
      || !SHA256.test(diagnosticsLauncher.sha256 || "")) fail("GATE_A_DIAGNOSTICS_LAUNCHER_INVALID");
    const phaseBObject = parseQualified(phaseBRef.object, "GATE_A_PHASE_B_REFERENCE_INVALID");
    const diagnosticsObject = parseQualified(diagnosticsLauncher.object, "GATE_A_DIAGNOSTICS_LAUNCHER_OBJECT_INVALID");
    const phaseBDirectory = phaseBObject.name.replace(/\/phase-b-evidence\.json$/u, "");
    if (phaseBDirectory === phaseBObject.name || diagnosticsObject.bucket !== phaseBObject.bucket
      || diagnosticsObject.name !== `${phaseBDirectory}/runtime-tools/${diagnosticsLauncher.sha256}`
        + "/vllm-startup-diagnostics.py.json") fail("GATE_A_DIAGNOSTICS_LAUNCHER_PATH_INVALID");
    const harmonyTransportRef = validateOfflineHarmonyVocabSource(offlineHarmonyVocab, phaseBRef.object);
    const gpuRef = { object: phaseBRecord.value.gpuProof?.evidenceObject,
      sha256: phaseBRecord.value.gpuProof?.evidenceSha256 };
    const distributedRef = { object: phaseBRecord.value.distributedPreflight?.evidenceObject,
      sha256: phaseBRecord.value.distributedPreflight?.evidenceSha256 };
    const diagnosticsLauncherPath = join(temporary, "vllm-startup-diagnostics.py.json");
    const harmonyTransportPath = join(temporary, `${HARMONY_VOCAB_NAME}.json`);
    const [gpuRecord, distributedRecord, diagnosticsBytes, harmonyTransportRecord] = await Promise.all([
      downloadExact(gpuRef.object, gpuRef.sha256, join(temporary, "gpu.json")),
      downloadExact(distributedRef.object, distributedRef.sha256, join(temporary, "distributed.json")),
      downloadBytesExact(diagnosticsLauncher.object, diagnosticsLauncher.sha256, diagnosticsLauncherPath),
      downloadExact(harmonyTransportRef.object, harmonyTransportRef.sha256, harmonyTransportPath),
    ]);
    const networkRef = distributedRecord.value.phaseBInputs?.network;
    const governanceRef = distributedRecord.value.phaseBInputs?.governance;
    const networkRecord = await downloadExact(networkRef.object, networkRef.sha256, join(temporary, "network.json"));
    const bootstrapGovernanceRecord = await downloadExact(governanceRef.object, governanceRef.sha256,
      join(temporary, "bootstrap-governance.json"));
    validateCanonicalPhaseBChain({
      spec,
      candidate: sourceCandidate,
      profile: sourceProfile,
      sourceSha,
      phaseBRecord: downloadedRecord(phaseBRecord, phaseBRef),
      phaseARecord: downloadedRecord(phaseARecord, phaseARef),
      buildSetRecord: downloadedRecord(buildSetRecord, buildSetRef),
      gpuRecord: downloadedRecord(gpuRecord, gpuRef),
      distributedRecord: downloadedRecord(distributedRecord, distributedRef),
      networkRecord: downloadedRecord(networkRecord, networkRef),
      governanceRecord: downloadedRecord(bootstrapGovernanceRecord, governanceRef),
      launcherRecord: Object.freeze({ bytes: diagnosticsBytes, ref: Object.freeze({
        object: diagnosticsLauncher.object, sha256: diagnosticsLauncher.sha256,
      }) }),
      harmonyTransportRecord: downloadedRecord(harmonyTransportRecord, harmonyTransportRef),
    });
    if (!diagnosticsBytes.equals(gitBytes(producerRecord.value.producerWorkflowSha,
      diagnosticsLauncher.repositoryPath))) fail("GATE_A_DIAGNOSTICS_LAUNCHER_SOURCE_MISMATCH");
    const images = imagesFromBuildSet(buildSetRecord.value);
    const supportImages = {
      "immediate-listening-proxy": buildSetRecord.value.images?.model_proxy?.reference,
      "secret-bootstrap": buildSetRecord.value.images?.secret_bootstrap?.reference,
    };
    if (Object.values(supportImages).some((value) => !IMAGE.test(value || ""))) {
      fail("GATE_A_SUPPORT_IMAGE_INVALID");
    }
    const bindings = {
      sbomDigest: digest(Object.fromEntries(Object.entries(buildSetRecord.value.images)
        .map(([key, value]) => [key, value.sbomSha256]))),
      signatureDigest: digest(Object.fromEntries(Object.entries(buildSetRecord.value.images)
        .map(([key, value]) => [key, value.signatureBundleSha256]))),
      governanceDigest: `sha256:${rawSha256(governanceBytes)}`,
      startupDiagnosticsLauncher: diagnosticsLauncher,
      offlineHarmonyVocab,
    };
    const materialized = materializeCanaryManifest({ isolatedManifest: isolatedRecord.value,
      sourceSha, producerSha: workflow.workflowSha, bindings });
    if (canonicalJson(materialized.candidate) !== canonicalJson(sourceCandidate)) {
      fail("GATE_A_STAGED_CANDIDATE_DIFFERS_FROM_S0");
    }

    const projectId = spec.bootstrap.projectId;
    const region = spec.region;
    const jobName = "azylgo-private-ai-gate-a-evidence";
    jobSnapshot = jobExecutionShape(describeJob(jobName, projectId, region));
    assertInertJobBaseline(jobSnapshot, { projectId, region, expectedImage: images.AZYLGO_RUNTIME_IMAGE,
      releaseBucket: spec.bootstrap.releaseEvidenceBucket });
    assertJobExecutionsQuiescent(listJobExecutions(jobName, projectId, region));
    const modelAddress = jobSnapshot.container.environment.AZYLGO_GATE_A_MODEL_ADDRESS;
    if (!isRfc1918Ipv4(modelAddress)) {
      fail("GATE_A_MODEL_ADDRESS_NOT_RFC1918");
    }
    snapshots = SERVICE_TARGETS.map(([serviceName, containerName]) => {
      const before = serviceSecurityShape(describeService(serviceName, projectId, region), containerName);
      assertIsolatedBaseline(before, { sourceSha, stageReceipt: stageRecord.value });
      if (before.defaultUrlDisabled !== true) fail("GATE_A_SERVICE_DEFAULT_URL_ENABLED");
      const targetImage = serviceName === "azylgo-private-ai-ocr" ? images.AZYLGO_OCR_IMAGE
        : serviceName === "azylgo-private-ai-translation" ? images.AZYLGO_TRANSLATION_IMAGE
          : serviceName === "azylgo-private-ai-retrieval" ? images.AZYLGO_RETRIEVAL_IMAGE
            : images.AZYLGO_GPU_SUPERVISOR_IMAGE;
      const expectedImages = { ...supportImages, [containerName]: targetImage };
      if (before.containers.length !== 3 || before.containers.some((container) => expectedImages[container.name] !== container.image)) {
        fail(`GATE_A_SERVICE_IMAGE_MISMATCH:${serviceName}`);
      }
      return { serviceName, containerName, before };
    });
    const serviceBinding = snapshots.map(({ serviceName, before }) => ({ serviceName, serviceAccount: before.serviceAccount,
      ingress: before.ingress, containers: before.containers.map(({ name, image }) => ({ name, image })) }));
    const deploymentDigest = digest(serviceBinding);

    const toolingRoot = `runtime-candidates/${sourceSha}/gate-a/${workflow.workflowSha}/${executionId}`;
    const bucketRoot = `gs://azylgo-private-ai-20260831-runtime-manifest-eu/${toolingRoot}`;
    const canaryPath = join(temporary, "canary-manifest.json");
    // The reference hash is intentionally the canonical manifest digest: unlike
    // record envelopes, this executable manifest has no trailing newline.
    await writeFile(canaryPath, canonicalJson(materialized.canary), { flag: "wx", mode: 0o600 });
    const canaryReference = await uploadFileCreateOnlyOrVerify(canaryPath, `${bucketRoot}/canary-manifest.json`);
    const diagnosticsRuntimeReference = await uploadFileCreateOnlyOrVerify(diagnosticsLauncherPath,
      `${bucketRoot}/runtime-tools/${diagnosticsLauncher.sha256}/vllm-startup-diagnostics.py.json`);
    const diagnosticsRuntimePath = `/runtime-manifest/${toolingRoot}/runtime-tools/${diagnosticsLauncher.sha256}`
      + "/vllm-startup-diagnostics.py.json";
    const harmonyRuntimeReference = await uploadFileCreateOnlyOrVerify(harmonyTransportPath,
      `${bucketRoot}/runtime-tools/harmony/${offlineHarmonyVocab.sha256}/${offlineHarmonyVocab.name}.json`);
    const harmonyRuntimePath = `/runtime-manifest/${toolingRoot}/runtime-tools/harmony/${offlineHarmonyVocab.sha256}`
      + `/${offlineHarmonyVocab.name}.json`;

    const renderer = await createPinnedSvgRenderer(corpus.fixturePolicy);
    const cases = await materializeCases(corpus, registry, { renderSvgToPng: renderer });
    const artifactByRole = new Map(spec.artifacts.flatMap((artifact) => artifact.roles.map((role) => [role, artifact])));
    const artifactLockObjects = Object.fromEntries(materialized.candidate.models.map((model) => {
      const artifact = artifactByRole.get(model.role);
      if (!artifact) fail(`GATE_A_ARTIFACT_PATH_MISSING:${model.role}`);
      return [model.role, `gs://${spec.artifactStagingEvidence.bucket}/${artifact.objectPath}/artifact-lock.json`];
    }));
    const artifactLockPaths = Object.fromEntries(materialized.candidate.models.map((model) => [
      model.role, `/tmp/azylgo-gate-a/artifact-locks/${model.role}.json`,
    ]));
    const profile = materialized.candidate.deploymentProfile;
    const gpuMemory = gpuRecord.value.gpu?.totalVramMiB
      ?? gpuRecord.value.gpu?.memoryTotalMiB
      ?? gpuRecord.value.gpu?.vramMiB;
    if (!Number.isSafeInteger(gpuMemory) || gpuMemory < profile.minimumVramMiB) fail("GATE_A_GPU_MEMORY_EVIDENCE_INVALID");
    const input = {
      schemaVersion: "azylgo.private-ai.gate-a-live-input.v1", sourceSha, producerSha: workflow.workflowSha,
      executionId, candidate: materialized.candidate, canaryManifest: materialized.canary,
      canaryManifestReference: canaryReference,
      profile: { profileId: profile.profileId, platform: profile.platform, resourceType: profile.resourceType,
        region: profile.region, gpuModel: profile.gpuModel, gpuCount: profile.gpuCount, totalVramMiB: gpuMemory,
        publicInbound: false, runtimeEgress: "deny-all", containerConcurrency: profile.containerConcurrency,
        maximumInstances: profile.maximumInstances },
      images, services: { deploymentDigest, bindings: serviceBinding },
      endpoints: { ocr: `http://${modelAddress}:18081`, translation: `http://${modelAddress}:18082`,
        retrieval: `http://${modelAddress}:18083`, reasoning: `http://${modelAddress}:18084`,
        drafting: `http://${modelAddress}:18084` },
      artifactLockPaths, artifactLockObjects,
      startupDiagnosticsLauncher: { source: diagnosticsLauncher, runtime: diagnosticsRuntimeReference,
        path: diagnosticsRuntimePath },
      offlineHarmonyVocab: { source: offlineHarmonyVocab, runtime: harmonyRuntimeReference,
        path: harmonyRuntimePath },
      registry, corpus, cases,
      internalTokenPath: "/runtime-secrets/internal/internal_model_token", projectId, region,
      networkName: "azylgo-ai-cloud-run-private", subnetworkName: "azylgo-ai-run-runtime-eu",
      denyFirewallRuleName: "azylgo-ai-runtime-deny-egress",
      stateBucket: "azylgo-private-ai-state-eu-20260901",
      statePrefix: `gate-a/${sourceSha}/${workflow.workflowSha}/${executionId}`,
      releaseBucket: spec.bootstrap.releaseEvidenceBucket,
      outputPrefix: `runtime-evidence/${sourceSha}/gate-a/${workflow.workflowSha}/${executionId}`,
      denyPolicyDigest: rawSha256(gitBytes(workflow.workflowSha, "private-ai/infra/gcp-cloud-run/network.tf")),
      runnerImage: images.AZYLGO_RUNTIME_IMAGE,
    };
    const inputPath = join(temporary, "gate-a-input.json");
    await writeFile(inputPath, canonicalJson(input) + "\n", { flag: "wx", mode: 0o600 });
    const inputReference = await uploadFileCreateOnlyOrVerify(inputPath, `${bucketRoot}/gate-a-input.json`);
    const sourceReferences = {};
    for (const relativePath of SOURCE_FILES) {
      const sourcePath = resolve(REPOSITORY_ROOT, relativePath);
      const checkedOutBytes = await readFile(sourcePath);
      const committedBytes = gitBytes(workflow.workflowSha, relativePath);
      if (!checkedOutBytes.equals(committedBytes)) fail(`GATE_A_SOURCE_NOT_EXACT_R:${relativePath}`);
      sourceReferences[relativePath] = await uploadFileCreateOnlyOrVerify(sourcePath, `${bucketRoot}/${relativePath}`);
    }
    const bootstrapPath = resolve(REPOSITORY_ROOT, BOOTSTRAP_FILE);
    if (!(await readFile(bootstrapPath)).equals(gitBytes(workflow.workflowSha, BOOTSTRAP_FILE))) {
      fail("GATE_A_BOOTSTRAP_NOT_EXACT_R");
    }
    const bootstrapReference = await uploadFileCreateOnlyOrVerify(bootstrapPath, `${bucketRoot}/${BOOTSTRAP_FILE}`);
    const descriptor = {
      schemaVersion: "azylgo.private-ai.gate-a-bootstrap.v1",
      root: "/tmp/azylgo-gate-a",
      entryPath: SOURCE_FILES[0],
      inputPath: "gate-a-input.json",
      files: [
        { path: "gate-a-input.json", ...inputReference },
        ...SOURCE_FILES.map((path) => ({ path, ...sourceReferences[path] })),
      ],
    };
    const descriptorBase64 = Buffer.from(canonicalJson(descriptor)).toString("base64");
    const loader = [
      "import{createHash}from'node:crypto'", "import{writeFile}from'node:fs/promises'",
      "import{pathToFileURL}from'node:url'", `const d=JSON.parse(Buffer.from('${descriptorBase64}','base64'))`,
      `const r=${QUALIFIED_GCS}.exec('${bootstrapReference.object}')`,
      "if(!r)throw Error('GATE_A_BOOTSTRAP_REF_INVALID')",
      "const t=await fetch('http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token',{headers:{'Metadata-Flavor':'Google'}}).then(x=>x.json())",
      "const u=new URL('https://storage.googleapis.com/storage/v1/b/'+encodeURIComponent(r[1])+'/o/'+encodeURIComponent(r[2]))",
      "u.searchParams.set('alt','media')", "u.searchParams.set('generation',r[3])",
      "u.searchParams.set('ifGenerationMatch',r[3])",
      "const q=await fetch(u,{headers:{authorization:'Bearer '+t.access_token},redirect:'error'})",
      "const b=Buffer.from(await q.arrayBuffer())", "if(!q.ok)throw Error('GATE_A_BOOTSTRAP_GET_FAILED')",
      `if(createHash('sha256').update(b).digest('hex')!=='${bootstrapReference.sha256}')throw Error('GATE_A_BOOTSTRAP_SHA_MISMATCH')`,
      "const p='/tmp/azylgo-gate-a-bootstrap.mjs'", "await writeFile(p,b,{flag:'wx',mode:0o600})",
      "const m=await import(pathToFileURL(p).href)", "await m.main(d)",
    ].join(";");
    const loaderArgument = `await import('data:text/javascript;base64,${Buffer.from(loader).toString("base64")}')`;

    const manifestMountPath = `/runtime-manifest/${toolingRoot}/canary-manifest.json`;
    for (const snapshot of snapshots) {
      const diagnostics = snapshot.containerName === "gpu-supervisor"
        ? { path: diagnosticsRuntimePath } : undefined;
      const environment = {
        AZYLGO_RUNTIME_STAGE: "production", AZYLGO_RUNTIME_ENTRYPOINT: "application-serving",
        AZYLGO_MANIFEST_PATH: manifestMountPath,
      };
      // Register the compensation before the CLI call because a failed update can still have committed remotely.
      pendingServiceRestores.push(snapshot);
      updateService(snapshot.serviceName, snapshot.containerName, environment, projectId, region,
        diagnostics ? { command: "python3", args: [diagnostics.path] } : {});
      const after = serviceSecurityShape(describeService(snapshot.serviceName, projectId, region), snapshot.containerName);
      assertOnlyCanaryChange(snapshot.before, after, manifestMountPath, diagnostics);
    }

    jobMutated = true;
    run("gcloud", ["--quiet", "run", "jobs", "update", jobName, "--project", projectId, "--region", region,
      "--tasks", "1", "--parallelism", "1", "--max-retries", "0",
      "--container", "gate-a-evidence", "--image", images.AZYLGO_RUNTIME_IMAGE, "--command", "node",
      `--args=${gcloudList(["--input-type=module", "--eval", loaderArgument])}`],
    { code: "GATE_A_JOB_UPDATE_FAILED" });
    const configuredJob = jobExecutionShape(describeJob(jobName, projectId, region));
    const expectedJob = structuredClone(jobSnapshot);
    expectedJob.container.image = images.AZYLGO_RUNTIME_IMAGE;
    expectedJob.container.command = ["node"];
    expectedJob.container.args = ["--input-type=module", "--eval", loaderArgument];
    if (canonicalJson(configuredJob) !== canonicalJson(expectedJob)) fail("GATE_A_JOB_CANARY_DRIFT");
    const execution = JSON.parse(run("gcloud", ["--quiet", "run", "jobs", "execute", jobName, "--project", projectId,
      "--region", region, "--wait", "--format=json"], { code: "GATE_A_JOB_EXECUTION_FAILED" }).stdout);
    const executionName = execution?.metadata?.name || execution?.name;
    const terminal = execution?.status?.conditions || execution?.conditions || [];
    if (typeof executionName !== "string" || !terminal.some((item) => item?.type === "Completed"
      && (item.status === "True" || item.state === "CONDITION_SUCCEEDED"))) fail("GATE_A_JOB_NOT_SUCCEEDED");

    const evidence = {};
    for (const filename of ["synthetic-eval.json", "runtime-observation.json", "no-egress-observation.json",
      "recovery-observation.json"]) {
      const object = `gs://${spec.bootstrap.releaseEvidenceBucket}/${input.outputPrefix}/${filename}`;
      const detail = JSON.parse(run("gcloud", ["--quiet", "storage", "objects", "describe", object, "--format=json"],
        { code: "GATE_A_OUTPUT_DESCRIBE_FAILED" }).stdout);
      if (!/^[1-9][0-9]*$/.test(String(detail.generation || ""))) fail("GATE_A_OUTPUT_GENERATION_INVALID");
      const path = join(temporary, filename);
      run("gcloud", ["--quiet", "storage", "cp", `${object}#${detail.generation}`, path],
        { code: "GATE_A_OUTPUT_DOWNLOAD_FAILED" });
      const bytes = await readFile(path);
      evidence[filename] = { object: `${object}#${detail.generation}`, sha256: rawSha256(bytes) };
    }

    // Restoration is part of the producer receipt, so it is executed before publication below.
    updateJob(jobName, jobSnapshot, projectId, region);
    if (canonicalJson(jobExecutionShape(describeJob(jobName, projectId, region))) !== canonicalJson(jobSnapshot)) {
      fail("GATE_A_JOB_RESTORE_MISMATCH");
    }
    jobMutated = false;
    while (pendingServiceRestores.length > 0) {
      const snapshot = pendingServiceRestores.at(-1);
      restoreService(snapshot, projectId, region);
      const restored = serviceSecurityShape(describeService(snapshot.serviceName, projectId, region), snapshot.containerName);
      assertServiceRestored(snapshot.before, restored);
      pendingServiceRestores.pop();
    }

    const receipt = {
      schemaVersion: "azylgo.private-ai.gate-a-producer-receipt.v1", status: "verified",
      activationAllowedByThisRecordAlone: false, sourceSha, producerSha: workflow.workflowSha, executionId,
      workflow, producerImplementationSha256: rawSha256(gitBytes(workflow.workflowSha,
        ".github/workflows/private-ai-runtime-evidence-review.yml")),
      runner: { image: images.AZYLGO_RUNTIME_IMAGE, command: "node", implementation: sourceReferences[SOURCE_FILES[0]],
        execution: executionName },
      sourceEvidence: { phaseBProducer: { object: args["phase-b-producer-object"],
        sha256: args["phase-b-producer-sha256"] }, stageCandidateReceipt: { object: args["stage-object"],
        sha256: args["stage-sha256"] }, phaseB: phaseBRef, buildSet: buildSetRef, gpuEvidence: gpuRef,
        offlineHarmonyVocab: harmonyTransportRef },
      tooling: { input: inputReference, sources: sourceReferences, bootstrap: bootstrapReference,
        canaryManifest: canaryReference, startupDiagnosticsLauncher: diagnosticsRuntimeReference,
        offlineHarmonyVocab: harmonyRuntimeReference },
      canary: { publicInbound: false, connectorAttached: false, realDossierDataUsed: false,
        modelServicesRestored: true, jobRestoredInert: true,
        startupDiagnosticsLauncher: diagnosticsRuntimeReference, offlineHarmonyVocab: harmonyRuntimeReference },
      evidence: {
        syntheticEval: evidence["synthetic-eval.json"], runtimeObservation: evidence["runtime-observation.json"],
        noEgressObservation: evidence["no-egress-observation.json"],
        recoveryObservation: evidence["recovery-observation.json"],
      },
      contentFree: true,
    };
    const receiptBytes = Buffer.from(canonicalJson(receipt) + "\n");
    const receiptPath = join(temporary, "gate-a-producer-receipt.json");
    await writeFile(receiptPath, receiptBytes, { flag: "wx", mode: 0o600 });
    const receiptObject = `${bucketRoot}/${rawSha256(receiptBytes)}/gate-a-producer-receipt.json`;
    const receiptReference = await uploadFileCreateOnlyOrVerify(receiptPath, receiptObject);
    const result = { schemaVersion: "azylgo.private-ai.gate-a-producer-result.v1", status: "verified",
      sourceSha, producerSha: workflow.workflowSha, producerReceipt: receiptReference, evidence: receipt.evidence,
      contentFree: true };
    await writeFile(join(outputDirectory, "gate-a-producer-result.json"), canonicalJson(result) + "\n",
      { flag: "wx", mode: 0o600 });
    process.stdout.write(canonicalJson(result) + "\n");
  } finally {
    const projectId = spec.bootstrap.projectId;
    const region = spec.region;
    if (jobMutated && jobSnapshot) {
      try { updateJob("azylgo-private-ai-gate-a-evidence", jobSnapshot, projectId, region); }
      catch { /* The main path remains failed; no success receipt is emitted without verified restoration. */ }
    }
    for (const snapshot of [...pendingServiceRestores].reverse()) {
      try { restoreService(snapshot, projectId, region); }
      catch { /* The main path remains failed; no success receipt is emitted without verified restoration. */ }
    }
    await rm(temporary, { recursive: true, force: true });
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main().catch((error) => {
    const code = typeof error?.code === "string" ? error.code : String(error?.message || "GATE_A_PRODUCER_FAILED");
    process.stderr.write(canonicalJson({ schemaVersion: "azylgo.private-ai.gate-a-producer-failure.v1", code }) + "\n");
    process.exitCode = 2;
  });
}
