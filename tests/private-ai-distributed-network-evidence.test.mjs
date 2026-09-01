import assert from "node:assert/strict";
import { access, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  parseArguments,
  produceDistributedNetworkEvidence,
} from "../private-ai/release/cloud-run-images/produce-distributed-network-evidence.mjs";
import { canonicalJson, sha256Hex } from "../private-ai/release/cloud-run-images/phase-evidence-contract.mjs";

const PROJECT = "azylgo-private-ai-20260831";
const PROJECT_NUMBER = "291639796625";
const REGION = "europe-west4";
const JOB = "azylgo-private-ai-distributed-preflight";
const BUCKET = "azylgo-private-ai-models-eu-20260831";
const POLICY_SHA256 = "6".repeat(64);
const NETWORK = "azylgo-ai-cloud-run-private";
const SUBNETWORK = "azylgo-ai-run-runtime-eu";
const TAG = "azylgo-ai-runtime";
const ZONE = "azylgo-ai-run-restricted-googleapis";
const ALLOW_RULE = "azylgo-ai-run-runtime-googleapis";
const DENY_RULE = "azylgo-ai-run-runtime-deny-egress";
const SERVICE_ACCOUNT = `azylgo-ai-preflight@${PROJECT}.iam.gserviceaccount.com`;
const NETWORK_LINK = `https://www.googleapis.com/compute/v1/projects/${PROJECT}/global/networks/${NETWORK}`;
const SUBNETWORK_LINK = `https://www.googleapis.com/compute/v1/projects/${PROJECT}/regions/${REGION}/subnetworks/${SUBNETWORK}`;

function clone(value) { return structuredClone(value); }

function liveResponses() {
  const allowRule = {
    name: ALLOW_RULE,
    network: NETWORK_LINK,
    direction: "EGRESS",
    priority: 700,
    disabled: false,
    destinationRanges: ["199.36.153.4/30"],
    targetTags: [TAG],
    allowed: [{ IPProtocol: "tcp", ports: ["443"] }],
  };
  const denyRule = {
    name: DENY_RULE,
    network: NETWORK_LINK,
    direction: "EGRESS",
    priority: 1000,
    disabled: false,
    destinationRanges: ["0.0.0.0/0"],
    targetTags: [TAG],
    denied: [{ IPProtocol: "all" }],
  };
  return {
    projectDescription: { projectId: PROJECT, projectNumber: PROJECT_NUMBER, lifecycleState: "ACTIVE" },
    jobDescription: {
      apiVersion: "run.googleapis.com/v1",
      kind: "Job",
      metadata: {
        name: JOB,
        namespace: PROJECT_NUMBER,
        labels: { "cloud.googleapis.com/location": REGION },
        annotations: { "azylgo.pl/private-ai-policy-sha256": POLICY_SHA256 },
      },
      spec: {
        template: {
          metadata: {
            annotations: {
              "run.googleapis.com/execution-environment": "gen2",
              "run.googleapis.com/network-interfaces": JSON.stringify([
                { network: NETWORK, subnetwork: SUBNETWORK, tags: [TAG] },
              ]),
              "run.googleapis.com/vpc-access-egress": "all-traffic",
            },
          },
          spec: {
            taskCount: 1,
            parallelism: 1,
            template: {
              spec: {
                serviceAccountName: SERVICE_ACCOUNT,
                maxRetries: 0,
                containers: [{
                  name: "distributed-preflight",
                  volumeMounts: [
                    { name: "model-artifacts", mountPath: "/models" },
                    { name: "release-evidence", mountPath: "/evidence" },
                  ],
                }],
                volumes: [
                  {
                    name: "model-artifacts",
                    csi: {
                      driver: "gcsfuse.run.googleapis.com",
                      readOnly: true,
                      volumeAttributes: { bucketName: BUCKET, mountOptions: "implicit-dirs" },
                    },
                  },
                  {
                    name: "release-evidence",
                    csi: {
                      driver: "gcsfuse.run.googleapis.com",
                      volumeAttributes: { bucketName: `${PROJECT}-release-evidence-eu`, mountOptions: "implicit-dirs" },
                    },
                  },
                ],
              },
            },
          },
        },
      },
      status: { conditions: [{ type: "Ready", status: "True" }] },
    },
    jobPolicy: {
      bindings: [{ role: "roles/run.invoker", members: [`serviceAccount:azylgo-ai-phase-b@${PROJECT}.iam.gserviceaccount.com`] }],
    },
    bucketDescription: {
      name: BUCKET,
      projectNumber: PROJECT_NUMBER,
      location: "EU",
      iamConfiguration: {
        uniformBucketLevelAccess: { enabled: true },
        publicAccessPrevention: "enforced",
      },
    },
    bucketPolicy: {
      bindings: [
        { role: "roles/storage.objectViewer", members: [`serviceAccount:${SERVICE_ACCOUNT}`] },
        { role: "roles/storage.objectViewer", members: [`serviceAccount:azylgo-ai-gpu-proof@${PROJECT}.iam.gserviceaccount.com`] },
      ],
    },
    projectPolicy: {
      bindings: [{ role: "roles/viewer", members: ["group:platform@example.invalid"] }],
    },
    network: {
      name: NETWORK,
      selfLink: NETWORK_LINK,
      autoCreateSubnetworks: false,
      routingConfig: { routingMode: "REGIONAL" },
    },
    subnetwork: {
      name: SUBNETWORK,
      selfLink: SUBNETWORK_LINK,
      network: NETWORK_LINK,
      region: `https://www.googleapis.com/compute/v1/projects/${PROJECT}/regions/${REGION}`,
      privateIpGoogleAccess: true,
      stackType: "IPV4_ONLY",
    },
    zone: {
      name: ZONE,
      dnsName: "googleapis.com.",
      visibility: "private",
      privateVisibilityConfig: { networks: [{ networkUrl: NETWORK_LINK }] },
    },
    recordSets: [
      { name: "googleapis.com.", type: "NS", ttl: 21600, rrdatas: ["ns-cloud.invalid."] },
      {
        name: "restricted.googleapis.com.",
        type: "A",
        ttl: 300,
        rrdatas: ["199.36.153.7", "199.36.153.5", "199.36.153.4", "199.36.153.6"],
      },
      { name: "*.googleapis.com.", type: "CNAME", ttl: 300, rrdatas: ["restricted.googleapis.com."] },
    ],
    allowRule,
    denyRule,
    effectiveFirewalls: {
      firewalls: [
        allowRule,
        denyRule,
        {
          name: "azylgo-ai-run-connector-googleapis",
          network: NETWORK_LINK,
          direction: "EGRESS",
          priority: 720,
          destinationRanges: ["199.36.153.4/30"],
          targetTags: ["azylgo-ai-connector"],
          allowed: [{ IPProtocol: "tcp", ports: ["443"] }],
        },
        {
          name: "implied-allow-egress",
          direction: "EGRESS",
          priority: 65535,
          destinationRanges: ["0.0.0.0/0"],
          allowed: [{ IPProtocol: "all" }],
        },
      ],
      firewallPolicys: [],
    },
  };
}

function mockGcloud(responses, calls = []) {
  return Object.assign(async (args) => {
    calls.push([...args]);
    const command = args.join(" ");
    if (command.startsWith(`projects describe ${PROJECT} `)) return clone(responses.projectDescription);
    if (command.startsWith(`run jobs describe ${JOB} `)) return clone(responses.jobDescription);
    if (command.startsWith(`run jobs get-iam-policy ${JOB} `)) return clone(responses.jobPolicy);
    if (command.startsWith(`storage buckets describe gs://${BUCKET} `)) return clone(responses.bucketDescription);
    if (command.startsWith(`storage buckets get-iam-policy gs://${BUCKET} `)) return clone(responses.bucketPolicy);
    if (command.startsWith(`projects get-iam-policy ${PROJECT} `)) return clone(responses.projectPolicy);
    if (command.startsWith(`compute networks describe ${NETWORK} `)) return clone(responses.network);
    if (command.startsWith(`compute networks subnets describe ${SUBNETWORK} `)) return clone(responses.subnetwork);
    if (command.startsWith(`dns managed-zones describe ${ZONE} `)) return clone(responses.zone);
    if (command.startsWith(`dns record-sets list --zone ${ZONE} `)) return clone(responses.recordSets);
    if (command.startsWith(`compute firewall-rules describe ${ALLOW_RULE} `)) return clone(responses.allowRule);
    if (command.startsWith(`compute firewall-rules describe ${DENY_RULE} `)) return clone(responses.denyRule);
    if (command.startsWith("compute network-firewall-policies get-effective-firewalls ")) {
      return clone(responses.effectiveFirewalls);
    }
    throw new Error("UNEXPECTED_MOCK_GCLOUD_CALL");
  }, { calls });
}

async function runProducer(directory, responses = liveResponses(), calls = []) {
  const outputPath = join(directory, "distributed-network-evidence.json");
  const result = await produceDistributedNetworkEvidence({
    project: PROJECT,
    region: REGION,
    job: JOB,
    modelBucket: BUCKET,
    networkPolicySha256: POLICY_SHA256,
    outputPath,
    runGcloud: mockGcloud(responses, calls),
  });
  return { ...result, outputPath, calls };
}

test("producer binds live read-only GCP controls and emits only the minimal content-free contract", async () => {
  const directory = await mkdtemp(join(os.tmpdir(), "azylgo-network-evidence-"));
  try {
    const result = await runProducer(directory);
    assert.deepEqual(result.evidence, {
      schemaVersion: "azylgo.private-ai.distributed-network-evidence.v1",
      status: "passed",
      region: REGION,
      publicInbound: false,
      privateGoogleApiEgress: true,
      readOnlyModelBucket: true,
      generalInternetEgressDenied: true,
      networkPolicyDigest: POLICY_SHA256,
    });
    const bytes = await readFile(result.outputPath, "utf8");
    assert.equal(bytes, canonicalJson(result.evidence) + "\n");
    assert.equal(result.evidenceSha256, sha256Hex(bytes));
    assert.doesNotMatch(bytes, new RegExp([PROJECT, JOB, BUCKET, SERVICE_ACCOUNT, "199\\.36\\.153"].join("|")));
    assert.equal(result.calls.length, 13);
    const mutationVerbs = new Set([
      "create", "delete", "update", "replace", "execute", "deploy", "cp", "mv", "rm",
      "set-iam-policy", "add-iam-policy-binding", "remove-iam-policy-binding",
    ]);
    for (const call of result.calls) {
      assert.equal(call.at(-2), "--format=json");
      assert.equal(call.at(-1), "--quiet");
      assert.equal(call.some((argument) => mutationVerbs.has(argument)), false, call.join(" "));
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("producer fails closed on every asserted live boundary and leaves no evidence file", async (t) => {
  const cases = [
    ["policy annotation", (value) => { value.jobDescription.metadata.annotations["azylgo.pl/private-ai-policy-sha256"] = "7".repeat(64); }, /NETWORK_POLICY_SHA256_MISMATCH/],
    ["all traffic", (value) => { value.jobDescription.spec.template.metadata.annotations["run.googleapis.com/vpc-access-egress"] = "private-ranges-only"; }, /DIRECT_VPC_ALL_TRAFFIC_REQUIRED/],
    ["runtime tag", (value) => { value.jobDescription.spec.template.metadata.annotations["run.googleapis.com/network-interfaces"] = JSON.stringify([{ network: NETWORK, subnetwork: SUBNETWORK, tags: [] }]); }, /DIRECT_VPC_INTERFACE_MISMATCH/],
    ["read-only mount", (value) => { value.jobDescription.spec.template.spec.template.spec.volumes[0].csi.readOnly = false; }, /MODEL_BUCKET_MOUNT_NOT_READ_ONLY/],
    ["public job IAM", (value) => { value.jobPolicy.bindings[0].members.push("allUsers"); }, /CLOUD_RUN_JOB_IAM_INVALID/],
    ["bucket controls", (value) => { value.bucketDescription.iamConfiguration.publicAccessPrevention = "inherited"; }, /MODEL_BUCKET_SECURITY_MISMATCH/],
    ["objectViewer only", (value) => { value.bucketPolicy.bindings[0].role = "roles/storage.objectAdmin"; }, /MODEL_BUCKET_IAM_NOT_OBJECT_VIEWER_ONLY/],
    ["project-level grant", (value) => { value.projectPolicy.bindings.push({ role: "roles/viewer", members: [`serviceAccount:${SERVICE_ACCOUNT}`] }); }, /MODEL_IDENTITY_HAS_PROJECT_LEVEL_IAM/],
    ["restricted DNS", (value) => { value.recordSets[2].rrdatas = ["private.googleapis.com."]; }, /RESTRICTED_GOOGLEAPIS_DNS_RECORD_MISMATCH/],
    ["restricted firewall", (value) => { value.allowRule.destinationRanges = ["0.0.0.0/0"]; }, /RESTRICTED_GOOGLEAPIS_FIREWALL_MISMATCH/],
    ["default deny", (value) => { value.denyRule.disabled = true; }, /GENERAL_EGRESS_DENY_FIREWALL_MISMATCH/],
    ["higher-priority general allow", (value) => {
      value.effectiveFirewalls.firewalls.push({
        name: "unexpected-public-egress",
        direction: "EGRESS",
        priority: 650,
        targetTags: [TAG],
        destinationRanges: ["0.0.0.0/0"],
        allowed: [{ IPProtocol: "tcp", ports: ["443"] }],
      });
    }, /UNEXPECTED_RUNTIME_EGRESS_ALLOW/],
  ];
  for (const [name, mutate, expected] of cases) {
    await t.test(name, async () => {
      const directory = await mkdtemp(join(os.tmpdir(), "azylgo-network-evidence-fail-"));
      try {
        const responses = liveResponses();
        mutate(responses);
        const outputPath = join(directory, "evidence.json");
        await assert.rejects(produceDistributedNetworkEvidence({
          project: PROJECT,
          region: REGION,
          job: JOB,
          modelBucket: BUCKET,
          networkPolicySha256: POLICY_SHA256,
          outputPath,
          runGcloud: mockGcloud(responses),
        }), expected);
        await assert.rejects(access(outputPath));
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
    });
  }
});

test("producer validates exact identifiers before gcloud and sanitizes command failures", async () => {
  const directory = await mkdtemp(join(os.tmpdir(), "azylgo-network-evidence-input-"));
  try {
    const invalid = [
      { project: "replace-project" },
      { region: "us-central1" },
      { job: "../../job" },
      { modelBucket: "disabled-until-reviewed" },
      { networkPolicySha256: "A".repeat(64) },
    ];
    for (const override of invalid) {
      let calls = 0;
      await assert.rejects(produceDistributedNetworkEvidence({
        project: PROJECT,
        region: REGION,
        job: JOB,
        modelBucket: BUCKET,
        networkPolicySha256: POLICY_SHA256,
        outputPath: join(directory, `invalid-${invalid.indexOf(override)}.json`),
        runGcloud: async () => { calls += 1; return {}; },
        ...override,
      }));
      assert.equal(calls, 0);
    }
    await assert.rejects(produceDistributedNetworkEvidence({
      project: PROJECT,
      region: REGION,
      job: JOB,
      modelBucket: BUCKET,
      networkPolicySha256: POLICY_SHA256,
      outputPath: join(directory, "command-failure.json"),
      runGcloud: async () => { throw new Error("credential super-secret payload"); },
    }), (error) => {
      assert.doesNotMatch(error.message, /credential|secret|payload/);
      assert.match(error.message, /(?:PROJECT|CLOUD_RUN_JOB)_DESCRIBE_FAILED/);
      return true;
    });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("evidence file is create-new and CLI argument parsing is exact", async () => {
  const directory = await mkdtemp(join(os.tmpdir(), "azylgo-network-evidence-create-new-"));
  try {
    const outputPath = join(directory, "evidence.json");
    await writeFile(outputPath, "existing\n", { flag: "wx" });
    await assert.rejects(produceDistributedNetworkEvidence({
      project: PROJECT,
      region: REGION,
      job: JOB,
      modelBucket: BUCKET,
      networkPolicySha256: POLICY_SHA256,
      outputPath,
      runGcloud: mockGcloud(liveResponses()),
    }), /EVIDENCE_OUTPUT_ALREADY_EXISTS/);
    assert.equal(await readFile(outputPath, "utf8"), "existing\n");

    const values = [
      "--project", PROJECT,
      "--region", REGION,
      "--job", JOB,
      "--model-bucket", BUCKET,
      "--network-policy-sha256", POLICY_SHA256,
      "--output", outputPath,
    ];
    assert.deepEqual(parseArguments(values), {
      project: PROJECT,
      region: REGION,
      job: JOB,
      "model-bucket": BUCKET,
      "network-policy-sha256": POLICY_SHA256,
      output: outputPath,
    });
    assert.throws(() => parseArguments([...values, "--extra", "value"]), /USAGE/);
    assert.throws(() => parseArguments([...values, "--project", PROJECT]), /USAGE/);
    assert.throws(() => parseArguments(values.slice(0, -1)), /USAGE/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
