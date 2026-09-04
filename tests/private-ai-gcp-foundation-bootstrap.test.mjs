import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = new URL("../private-ai/infra/gcp-cloud-run/", import.meta.url);

async function source(name) {
  return readFile(new URL(name, ROOT), "utf8");
}

function powerShellFunction(value, name) {
  const start = value.indexOf(`function ${name} {`);
  assert.notEqual(start, -1, `missing PowerShell function: ${name}`);
  const opening = value.indexOf("{", start);
  let depth = 0;
  for (let index = opening; index < value.length; index += 1) {
    if (value[index] === "{") depth += 1;
    else if (value[index] === "}") {
      depth -= 1;
      if (depth === 0) return value.slice(start, index + 1);
    }
  }
  assert.fail(`unterminated PowerShell function: ${name}`);
}

test("foundation wrapper exposes offline plans, GET-only preflights and digest-confirmed applies", async () => {
  const wrapper = await source("bootstrap-foundation.ps1");
  for (const action of [
    "plan", "preflight", "provision", "rotation-plan", "rotation-preflight",
    "rotate-candidate", "activation-plan", "activation-preflight", "activate",
  ]) assert.match(wrapper, new RegExp(`"${action}"`));
  assert.match(wrapper, /ConfirmPlanDigest/);
  assert.match(wrapper, /FOUNDATION_PLAN_DIGEST_CONFIRMATION_MISMATCH/);
  assert.match(wrapper, /wrapperSha256\s*=\s*\$wrapperSha256/);
  assert.match(wrapper, /sourceSha256\s*=\s*Get-ModuleSourceDigest/);
  assert.match(wrapper, /tfvarsSha256\s*=\s*\$Inputs\.sha256/);
  assert.match(wrapper, /Get-Sha256Text \(ConvertTo-CompactJson \$contract\)/);
  assert.ok(wrapper.indexOf('if ($Action -in @("plan", "rotation-plan", "activation-plan"))')
    < wrapper.indexOf("$Tooling = Get-Tooling"));
  assert.match(wrapper, /api\s*=\s*\[ordered\]@\{[\s\S]*?readOnly\s*=\s*\$true[\s\S]*?methods\s*=\s*@\("GET"\)/);
  assert.ok(wrapper.includes('$Suffix -notmatch "^\\.[a-z0-9]+(?:[.-][a-z0-9]+)*$"'));
  const tempSuffixes = [...wrapper.matchAll(/New-PrivateTempPath "([^"]+)"/g)].map((match) => match[1]);
  assert.ok(tempSuffixes.length >= 12);
  for (const suffix of tempSuffixes) assert.match(suffix, /^\.[a-z0-9]+(?:[.-][a-z0-9]+)*$/);
});

test("compact JSON preserves singleton arrays without wrapping scalars", async () => {
  const wrapper = await source("bootstrap-foundation.ps1");
  const command = `
Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"
${powerShellFunction(wrapper, "ConvertTo-CompactJson")}
$single = [object[]]@("node")
if ((ConvertTo-CompactJson -Value $single) -cne '["node"]') { throw "singleton-array-collapsed" }
if ((ConvertTo-CompactJson -Value ([object[]]@("a", "b"))) -cne '["a","b"]') { throw "multi-array-changed" }
if ((ConvertTo-CompactJson -Value "node") -cne '"node"') { throw "scalar-wrapped" }
Write-Output "COMPACT_JSON_ARRAY_HARNESS_OK"
`;
  const result = spawnSync("pwsh", ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", command], {
    encoding: "utf8",
    timeout: 30_000,
    windowsHide: true,
    maxBuffer: 2_000_000,
  });
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.match(result.stdout, /COMPACT_JSON_ARRAY_HARNESS_OK/);
});

test("offline foundation plan accepts the reviewed disabled production inputs", async () => {
  const directory = await mkdtemp(join(tmpdir(), "azylgo-foundation-plan-"));
  const evidencePath = join(directory, "plan.json");
  try {
    const result = spawnSync("pwsh", [
      "-NoLogo",
      "-NoProfile",
      "-NonInteractive",
      "-File",
      fileURLToPath(new URL("bootstrap-foundation.ps1", ROOT)),
      "-Action",
      "plan",
      "-ProjectId",
      "azylgo-private-ai-20260831",
      "-TerraformStateBucket",
      "azylgo-private-ai-terraform-state-eu-20260901",
      "-TfvarsPath",
      fileURLToPath(new URL("foundation.production.tfvars", ROOT)),
      "-EvidenceOut",
      evidencePath,
    ], {
      encoding: "utf8",
      timeout: 30_000,
      windowsHide: true,
      maxBuffer: 2_000_000,
    });
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
    const evidence = JSON.parse(await readFile(evidencePath, "utf8"));
    assert.equal(evidence.kind, "azylgo-gcp-foundation-bootstrap-plan");
    assert.equal(evidence.result, "pass");
    assert.equal(evidence.mutationsPerformed, false);
    assert.match(evidence.planDigest, /^[a-f0-9]{64}$/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("candidate rotation plan is offline and digest-bound to exact prior and next source SHAs", async () => {
  const directory = await mkdtemp(join(tmpdir(), "azylgo-rotation-plan-"));
  const tfvarsPath = join(directory, "rotation.tfvars");
  const fromSha = "1".repeat(40);
  const otherFromSha = "2".repeat(40);
  const toSha = "3".repeat(40);
  try {
    const reviewed = await source("foundation.production.tfvars");
    const rotation = reviewed
      .replace(/provision_runtime_candidate\s+= false/, "provision_runtime_candidate   = true")
      .replace(/provision_connector_candidate\s+= false/, "provision_connector_candidate = true")
      .replace(/runtime_image_source_sha\s+= ""/, `runtime_image_source_sha                     = "${toSha}"`);
    await writeFile(tfvarsPath, rotation, "utf8");

    const run = (priorSha, evidenceName) => spawnSync("pwsh", [
      "-NoLogo", "-NoProfile", "-NonInteractive", "-File",
      fileURLToPath(new URL("bootstrap-foundation.ps1", ROOT)),
      "-Action", "rotation-plan",
      "-ProjectId", "azylgo-private-ai-20260831",
      "-TerraformStateBucket", "azylgo-private-ai-terraform-state-eu-20260901",
      "-TfvarsPath", tfvarsPath,
      "-EvidenceOut", join(directory, evidenceName),
      ...(priorSha === null ? [] : ["-RotateFromSourceSha", priorSha]),
    ], {
      encoding: "utf8",
      timeout: 30_000,
      windowsHide: true,
      maxBuffer: 2_000_000,
    });

    const first = run(fromSha, "first.json");
    assert.equal(first.status, 0, `${first.stdout}\n${first.stderr}`);
    const firstEvidence = JSON.parse(await readFile(join(directory, "first.json"), "utf8"));
    assert.equal(firstEvidence.kind, "azylgo-gcp-runtime-candidate-rotation-plan");
    assert.equal(firstEvidence.mutationsPerformed, false);
    assert.deepEqual(firstEvidence.plan.terraformGates.candidateRotation, {
      required: true,
      fromSourceSha: fromSha,
      toSourceSha: toSha,
      connector: "exact-no-op",
      runtimeStage: "isolated-evidence",
    });
    assert.equal(firstEvidence.plan.terraformGates.provisionRuntimeCandidate, true);
    assert.equal(firstEvidence.plan.terraformGates.provisionConnectorCandidate, true);
    assert.equal(firstEvidence.plan.terraformGates.activateRuntime, false);

    const second = run(otherFromSha, "second.json");
    assert.equal(second.status, 0, `${second.stdout}\n${second.stderr}`);
    const secondEvidence = JSON.parse(await readFile(join(directory, "second.json"), "utf8"));
    assert.notEqual(secondEvidence.planDigest, firstEvidence.planDigest);

    const missing = run(null, "missing.json");
    assert.notEqual(missing.status, 0);
    assert.match(missing.stderr, /FOUNDATION_ROTATION_SOURCE_BINDING_INVALID/);

    const same = run(toSha, "same.json");
    assert.notEqual(same.status, 0);
    assert.match(same.stderr, /FOUNDATION_ROTATION_INPUTS_INVALID/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("Terraform state bucket is distinct, exact europe-west4 and created only inside provision when absent", async () => {
  const wrapper = await source("bootstrap-foundation.ps1");
  assert.match(wrapper, /runtimeStateBucket\s*=\s*\$runtimeStateBucket/);
  assert.match(wrapper, /\$runtimeStateBucket -ceq \$TerraformStateBucket/);
  assert.match(wrapper, /TerraformStateBucket -notmatch "\(\?:terraform-state\|tfstate\)"/);
  assert.match(wrapper, /\$Region = "europe-west4"/);
  assert.equal((wrapper.match(/"storage", "buckets", "create"/g) ?? []).length, 1);
  const provision = wrapper.slice(wrapper.indexOf('$Mode = if ($IsActivationAction)'));
  assert.match(provision, /if \(-not \$IsActivationAction -and -not \$IsCandidateRotationAction -and[\s\S]*?\$State\.bucketStatus -eq "absent"\) \{[\s\S]*?New-ExactTerraformStateBucket/);
  assert.match(wrapper, /--default-storage-class=STANDARD/);
  assert.match(wrapper, /--uniform-bucket-level-access/);
  assert.match(wrapper, /--public-access-prevention/);
  assert.match(wrapper, /--soft-delete-duration=7d/);
  assert.match(wrapper, /"--versioning"/);
  assert.match(wrapper, /FOUNDATION_TERRAFORM_STATE_BUCKET_CONFLICT/);
  assert.doesNotMatch(wrapper, /storage", "buckets", "delete"|gcloud storage rm|gsutil rm/);
});

test("module uses a partial remote GCS backend and the wrapper never embeds backend credentials", async () => {
  const [versions, wrapper] = await Promise.all([
    source("versions.tf"),
    source("bootstrap-foundation.ps1"),
  ]);
  assert.match(versions, /backend "gcs" \{\}/);
  assert.match(wrapper, /azylgo\/private-ai\/gcp-cloud-run\/foundation\/v1/);
  assert.match(wrapper, /New-PrivateTempPath "\.gcs\.tfbackend"/);
  assert.match(wrapper, /"init", "-input=false", "-reconfigure", "-lockfile=readonly"/);
  assert.match(wrapper, /"-backend-config=\$backendFile"/);
  assert.match(wrapper, /\$env:TF_DATA_DIR = \$terraformDataDirectory/);
  assert.match(wrapper, /FOUNDATION_LOCAL_TERRAFORM_STATE_CONFLICT/);
  assert.match(wrapper, /FOUNDATION_TEMP_DIRECTORY_DELETE_REFUSED/);
  assert.match(wrapper, /ephemeralGcloudUserAccessToken\s*=\s*\$true/);
  assert.match(wrapper, /"auth", "print-access-token", "--quiet"/);
  assert.match(wrapper, /FOUNDATION_EPHEMERAL_ACCESS_TOKEN_INVALID/);
  assert.match(wrapper, /Remove-Item Env:GOOGLE_OAUTH_ACCESS_TOKEN/);
  assert.doesNotMatch(wrapper,
    /GOOGLE_APPLICATION_CREDENTIALS|GOOGLE_CREDENTIALS|--access-token-file|--credentials|service.account.key/i);
});

test("provision blocks destructive replacement and permits only exact IAM authority migrations", async () => {
  const wrapper = await source("bootstrap-foundation.ps1");
  assert.match(wrapper, /"-var=provision_resources=true"/);
  assert.match(wrapper, /"-var=activate_runtime=false"/);
  assert.match(wrapper, /\$plan\.variables\.activate_runtime\.value -ne \$expectedActivation/);
  assert.match(wrapper, /PSObject\.Properties\["provision_runtime_candidate"\]/);
  assert.match(wrapper, /PSObject\.Properties\["runtime_image_source_sha"\]/);
  assert.match(wrapper, /\$runtimeImageSourceSha -cnotmatch "\^\[a-f0-9\]\{40\}\$"/);
  assert.match(wrapper, /\$actions -contains "delete"/);
  assert.match(wrapper, /FOUNDATION_TERRAFORM_PLAN_DESTRUCTIVE_CHANGE/);
  assert.match(wrapper, /function Test-ExactPhaseBAuthorityHandoff/);
  assert.match(wrapper, /azylgo-image-builder@\$ProjectId\.iam\.gserviceaccount\.com/);
  assert.match(wrapper, /azylgo-ai-release-proof@\$ProjectId\.iam\.gserviceaccount\.com/);
  assert.match(wrapper, /builder_updates_preflight\[0\]/);
  assert.match(wrapper, /builder_executes_preflight\[0\]/);
  assert.match(wrapper, /builder_acts_as_preflight\[0\]/);
  assert.match(wrapper, /\$expectedJobName = "azylgo-private-ai-distributed-preflight"/);
  assert.match(wrapper, /\$expectedQualifiedJobName = "projects\/\$ProjectId\/locations\/\$Region\/jobs\/\$expectedJobName"/);
  assert.match(wrapper, /\$beforeJobName = \[string\]\$before\.name/);
  assert.match(wrapper, /@\(\$expectedJobName, \$expectedQualifiedJobName\) -ccontains \$beforeJobName/);
  assert.match(wrapper, /\[string\]\$after\.name -ceq \$expectedJobName/);
  assert.doesNotMatch(wrapper, /\$before\.name\s+-(?:match|like)|\$after\.name\s+-(?:match|like)/);
  assert.doesNotMatch(wrapper, /EndsWith|StartsWith\(\$expectedJobName|\$after\.name\s+-ccontains/);
  assert.match(wrapper, /FOUNDATION_PHASE_B_AUTHORITY_HANDOFF_INCOMPLETE/);
  assert.match(wrapper, /function Test-ExactGithubWifSubjectRestriction/);
  assert.match(wrapper, /github_image_release_wif\[0\]/);
  assert.match(wrapper, /github_phase_b_wif\[0\]/);
  assert.match(wrapper, /github_wif\[0\]/);
  assert.match(wrapper, /principal:\/\/\$pool\/subject\/\$\(\$allowed\[\$address\]\.legacySubject\)/);
  assert.match(wrapper, /principal:\/\/\$pool\/subject\/\$\(\$allowed\[\$address\]\.subject\)/);
  assert.match(wrapper, /legacySubject\s+=\s+"repo:azylgo\/azylgo:environment:private-ai-image-release-phase-a"/);
  assert.match(wrapper, /subject\s+=\s+"repo:azylgo@311873853\/azylgo@1319572211:environment:private-ai-image-release-phase-a"/);
  assert.match(wrapper, /private-ai-image-release-phase-a/);
  assert.match(wrapper, /private-ai-image-release-phase-b/);
  assert.match(wrapper, /environment:production/);
  assert.match(wrapper, /FOUNDATION_GITHUB_WIF_SUBJECT_RESTRICTION_INCOMPLETE/);
  assert.match(wrapper, /\$counts\.wifSubjectRestriction -notin @\(0, 3\)/);
  assert.match(wrapper, /@\(\$bucket, "b\/\$bucket"\) -ccontains \[string\]\$before\.bucket/);
  assert.match(wrapper, /\$afterRoleUnknown[\s\S]*PSObject\.Properties\["role"\]/);
  assert.match(wrapper, /\$afterRoleProperty = \$after\.PSObject\.Properties\["role"\]/);
  assert.doesNotMatch(
    powerShellFunction(wrapper, "Test-ExactPhaseBReleaseEvidenceReaderMigration"),
    /\[string\]\$after\.role/,
  );
  assert.match(wrapper, /google_project_iam_custom_role\.phase_b_release_evidence_reader\[0\]\.name/);
  assert.match(wrapper, /google_storage_bucket\.release_evidence\[0\]\.name/);
  assert.match(wrapper, /\$afterRoleKnown -or \$afterRoleDeferred/);
  assert.match(wrapper, /Test-ExactPhaseBReleaseEvidenceReaderMigration[\s\S]*-Plan \$plan/);
  assert.match(wrapper, /\$afterConditions\[0\]\.description -ceq \$expectedDescription/);
  assert.match(wrapper, /\$ExpectedProjectNumber = "291639796625"/);
  assert.match(wrapper, /"forbiddenExceptExactAuthorityMigrations"/);
  assert.match(wrapper, /exactGithubWifSubjectRestriction = \[ordered\]@\{/);
  assert.equal((wrapper.match(/serviceAccountId = "projects\/\$ProjectId\/serviceAccounts\/azylgo-(?:image-submit|ai-release-proof|cf-secret-import)@\$ProjectId\.iam\.gserviceaccount\.com"/g) ?? []).length, 3);
  assert.equal((wrapper.match(/from = "principal:\/\/iam\.googleapis\.com\/projects\/\$ExpectedProjectNumber\/locations\/global\/workloadIdentityPools\/azylgo-github-main\/subject\/repo:azylgo\/azylgo:environment:(?:private-ai-image-release-phase-a|private-ai-image-release-phase-b|production)"/g) ?? []).length, 3);
  assert.equal((wrapper.match(/to = "principal:\/\/iam\.googleapis\.com\/projects\/\$ExpectedProjectNumber\/locations\/global\/workloadIdentityPools\/azylgo-github-main\/subject\/repo:azylgo@311873853\/azylgo@1319572211:environment:(?:private-ai-image-release-phase-a|private-ai-image-release-phase-b|production)"/g) ?? []).length, 3);
  assert.match(wrapper, /\[string\]\$project\.projectNumber -cne \$ExpectedProjectNumber/);
  assert.match(wrapper, /-ProjectNumber \$State\.projectNumber/);
  assert.match(wrapper, /"show", "-json", \$PlanFile/);
  assert.match(wrapper, /"apply", "-input=false", "-lock=true", "-lock-timeout=60s"/);
  assert.match(wrapper, /"-no-color", \$planFile/);
  assert.match(wrapper, /deleteOrReplaceApplied\s*=\s*if \(\$IsCandidateRotationAction\)[\s\S]*?else \{[\s\S]*?\(\(\$TerraformPlan\.changes\.authorityHandoff \+/);
  assert.match(wrapper, /exactIamAuthorityHandoffApplied\s*=\s*\(\$TerraformPlan\.changes\.authorityHandoff -eq 3\)/);
  assert.match(wrapper, /exactGithubWifSubjectRestrictionApplied\s*=\s*\(\$TerraformPlan\.changes\.wifSubjectRestriction -eq 3\)/s);
  assert.match(wrapper, /destructiveDeleteOrReplaceApplied\s*=\s*\$false/);
  assert.doesNotMatch(wrapper, /terraform[^\r\n]*destroy|"destroy"|force-unlock|-auto-approve/);

  const migrationPlan = {
    configuration: {
      root_module: {
        resources: [{
          address: "google_storage_bucket_iam_member.phase_b_evidence_viewer",
          expressions: {
            role: { references: [
              "google_project_iam_custom_role.phase_b_release_evidence_reader[0].name",
              "google_project_iam_custom_role.phase_b_release_evidence_reader[0]",
              "google_project_iam_custom_role.phase_b_release_evidence_reader",
            ] },
            bucket: { references: [
              "google_storage_bucket.release_evidence[0].name",
              "google_storage_bucket.release_evidence[0]",
              "google_storage_bucket.release_evidence",
            ] },
          },
        }],
      },
    },
  };
  const migrationResource = {
    address: "google_storage_bucket_iam_member.phase_b_evidence_viewer[0]",
    change: {
      actions: ["delete", "create"],
      before: {
        bucket: "b/azylgo-private-ai-20260831-release-evidence-eu",
        member: "serviceAccount:azylgo-ai-release-proof@azylgo-private-ai-20260831.iam.gserviceaccount.com",
        role: "roles/storage.objectViewer",
        condition: [],
      },
      after: {
        bucket: "azylgo-private-ai-20260831-release-evidence-eu",
        member: "serviceAccount:azylgo-ai-release-proof@azylgo-private-ai-20260831.iam.gserviceaccount.com",
        condition: [{
          title: "phase-b-exact-release-evidence-prefixes",
          description: "Phase B receives generation-qualified object references and may get objects only below the immutable Phase-A and Phase-B release prefixes.",
          expression: "resource.name.startsWith(\"projects/_/buckets/azylgo-private-ai-20260831-release-evidence-eu/objects/private-ai-release/phase-a/\") || resource.name.startsWith(\"projects/_/buckets/azylgo-private-ai-20260831-release-evidence-eu/objects/private-ai-release/phase-b/\")",
        }],
      },
      after_unknown: { role: true },
    },
  };
  const directory = await mkdtemp(join(tmpdir(), "azylgo-phase-b-migration-harness-"));
  const harnessPath = join(directory, "phase-b-migration-harness.ps1");
  const harness = `
Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"
$ProjectId = "azylgo-private-ai-20260831"
${powerShellFunction(wrapper, "ConvertTo-CompactJson")}
${powerShellFunction(wrapper, "Test-ExactPhaseBReleaseEvidenceReaderMigration")}
$planJson = @'
${JSON.stringify(migrationPlan)}
'@
$resourceJson = @'
${JSON.stringify(migrationResource)}
'@
function New-Plan { return $planJson | ConvertFrom-Json -Depth 50 }
function New-Resource { return $resourceJson | ConvertFrom-Json -Depth 50 }
function Assert-Allowed {
  param($Resource, $Plan, [string]$Name)
  if (-not (Test-ExactPhaseBReleaseEvidenceReaderMigration -Resource $Resource -Actions @($Resource.change.actions) -Plan $Plan)) {
    throw "ASSERT_ALLOWED:$Name"
  }
}
function Assert-Blocked {
  param($Resource, $Plan, [string]$Name)
  if (Test-ExactPhaseBReleaseEvidenceReaderMigration -Resource $Resource -Actions @($Resource.change.actions) -Plan $Plan) {
    throw "ASSERT_BLOCKED:$Name"
  }
}
$plan = New-Plan
$resource = New-Resource
Assert-Allowed $resource $plan "provider-normalized-bucket-and-unknown-role"
$resource.change.before.bucket = "azylgo-private-ai-20260831-release-evidence-eu"
$resource.change.after | Add-Member -MemberType NoteProperty -Name role -Value "projects/azylgo-private-ai-20260831/roles/azylgoPhaseBReleaseEvidenceGet"
$resource.change.after_unknown.role = $false
Assert-Allowed $resource $plan "canonical-bucket-and-known-role"
$resource = New-Resource
$resource.change.after | Add-Member -MemberType NoteProperty -Name role -Value "projects/azylgo-private-ai-20260831/roles/azylgoPhaseBReleaseEvidenceGet"
Assert-Blocked $resource (New-Plan) "known-role-with-unknown-marker"
$resource.change.after_unknown.role = "true"
Assert-Blocked $resource (New-Plan) "known-role-with-non-boolean-marker"
$resource.change.after_unknown.PSObject.Properties.Remove("role")
Assert-Allowed $resource (New-Plan) "known-role-without-unknown-marker"
$resource = New-Resource
$resource.change.before.bucket = "b/unrelated-bucket"
Assert-Blocked $resource $plan "wrong-before-bucket"
$resource = New-Resource
$plan = New-Plan
$plan.configuration.root_module.resources[0].expressions.role.references[0] = "unexpected.role"
Assert-Blocked $resource $plan "wrong-role-reference"
$resource = New-Resource
$plan = New-Plan
$resource.change.after_unknown.role = $false
Assert-Blocked $resource $plan "unresolved-role-without-unknown-marker"
$resource = New-Resource
$resource.change.after_unknown.role = "true"
Assert-Blocked $resource (New-Plan) "unresolved-role-with-non-boolean-marker"
$resource = New-Resource
$resource.change.after_unknown.role = 1
Assert-Blocked $resource (New-Plan) "unresolved-role-with-numeric-marker"
$resource = New-Resource
$resource.change.after_unknown.PSObject.Properties.Remove("role")
Assert-Blocked $resource (New-Plan) "unresolved-role-without-marker"
$resource = New-Resource
$resource.change.after | Add-Member -MemberType NoteProperty -Name role -Value $null
Assert-Allowed $resource (New-Plan) "explicit-null-role-with-unknown-marker"
$resource = New-Resource
$resource.change.after | Add-Member -MemberType NoteProperty -Name role -Value ""
Assert-Blocked $resource (New-Plan) "empty-role-with-unknown-marker"
$resource = New-Resource
$resource.change.after | Add-Member -MemberType NoteProperty -Name role -Value "projects/azylgo-private-ai-20260831/roles/unexpected"
Assert-Blocked $resource (New-Plan) "wrong-known-role-despite-unknown-marker"
$resource = New-Resource
$resource.change.after.condition[0].description = "weaker condition"
Assert-Blocked $resource (New-Plan) "wrong-condition-description"
`;
  try {
    await writeFile(harnessPath, harness, "utf8");
    const result = spawnSync("pwsh", ["-NoLogo", "-NoProfile", "-NonInteractive", "-File", harnessPath], {
      encoding: "utf8",
      timeout: 30_000,
      windowsHide: true,
      maxBuffer: 2_000_000,
    });
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("candidate rotation accepts only the exact isolated runtime, connector and source-bound IAM transition", async () => {
  const wrapper = await source("bootstrap-foundation.ps1");
  const directory = await mkdtemp(join(tmpdir(), "azylgo-rotation-summary-"));
  const harnessPath = join(directory, "rotation-summary-harness.ps1");
  const fromSha = "1".repeat(40);
  const toSha = "2".repeat(40);
  const projectId = "azylgo-private-ai-20260831";
  const stateBucket = "azylgo-private-ai-state-eu-20260901";
  const releaseBucket = `${projectId}-release-evidence-eu`;
  const launchBucket = `${projectId}-runtime-evidence-launch-eu`;
  const manifestBucket = "azylgo-private-ai-20260831-runtime-manifest-eu";
  const artifactBucket = "azylgo-private-ai-models-eu-20260831";
  const phaseBMember = `serviceAccount:azylgo-ai-release-proof@${projectId}.iam.gserviceaccount.com`;
  const gateAMember = `serviceAccount:azylgo-ai-gate-a-evidence@${projectId}.iam.gserviceaccount.com`;
  const runtimeMember = `serviceAccount:azylgo-ai-runtime-evidence@${projectId}.iam.gserviceaccount.com`;
  const readerRole = `projects/${projectId}/roles/azylgoRuntimeEvidenceObjectReader`;
  const casRole = `projects/${projectId}/roles/azylgoRuntimeEvidenceCas`;

  const d = (ch) => ch.repeat(64);
  const imageNames = {
    gateway_runtime: "gateway-runtime", boundary_proxy: "boundary-proxy",
    secret_bootstrap: "secret-bootstrap", model_proxy: "model-proxy", ocr: "ocr",
    translation: "translation", retrieval: "retrieval", gpu_supervisor: "gpu-supervisor",
    cloudflared: "cloudflared",
  };
  const images = Object.fromEntries(Object.entries(imageNames).map(([key, name]) =>
    [key, `europe-west4-docker.pkg.dev/${projectId}/azylgo-private-ai/${name}@sha256:${d("b")}`]));
  const oldImages = Object.fromEntries(Object.entries(imageNames).map(([key, name]) =>
    [key, `europe-west4-docker.pkg.dev/${projectId}/azylgo-private-ai/${name}@sha256:${d("a")}`]));
  const artifactPaths = {
    active_manifest: "disabled", distributed_attestation: "disabled",
    ocr: "staging/models/ocr", translation: "staging/models/translation",
    retrieval: "staging/models/retrieval", gpu: "staging/models/gpu",
  };
  const gpuRuntimeEnvironment = {
    HOME: "/tmp",
    LOGNAME: "azylgo-runtime",
    USER: "azylgo-runtime",
    XDG_CACHE_HOME: "/tmp/.cache",
    TORCHINDUCTOR_CACHE_DIR: "/tmp/torchinductor",
    TRITON_CACHE_DIR: "/tmp/triton",
  };
  const manifestPath = `runtime-candidates/${toSha}/${d("c")}/model-manifest.json`;
  const profilePath = `runtime-candidates/${toSha}/${d("d")}/profile.release.json`;
  const phaseBObject = `gs://${releaseBucket}/private-ai-release/phase-b/${toSha}/proof.json#7`;
  const phaseBSha = d("e");
  const serviceContract = (address) => {
    if (address.includes('model["')) {
      const key = address.match(/model\["([^"]+)"\]/)[1];
      return { target: "specialist-adapter", artifactEnv: "AZYLGO_MODEL_PATH", artifactKey: key,
        containers: [["immediate-listening-proxy", "model_proxy"], ["secret-bootstrap", "secret_bootstrap"], ["specialist-adapter", key]] };
    }
    if (address.includes(".gpu[0]")) return { target: "gpu-supervisor", artifactEnv: "AZYLGO_GPU_MODEL_PATH", artifactKey: "gpu",
      containers: [["immediate-listening-proxy", "model_proxy"], ["secret-bootstrap", "secret_bootstrap"], ["gpu-supervisor", "gpu_supervisor"]] };
    return { target: "gateway-runtime", artifactEnv: "AZYLGO_PREFLIGHT_ATTESTATION_PATH", artifactKey: "distributed_attestation",
      containers: [["immediate-boundary-and-model-router", "boundary_proxy"], ["secret-bootstrap", "secret_bootstrap"], ["gateway-runtime", "gateway_runtime"]] };
  };
  const serviceRoot = (address, sourceSha, after = false, stage = "isolated-evidence") => {
    const spec = serviceContract(address);
    const containers = spec.containers.map(([name, imageKey]) => ({ name, image: (after ? images : oldImages)[imageKey], env: [] }));
    const target = containers.find((item) => item.name === spec.target);
    target.env = [
      { name: "AZYLGO_RUNTIME_STAGE", value: stage },
      { name: "AZYLGO_RUNTIME_ENTRYPOINT", value: "isolated-evidence-probe" },
      { name: "AZYLGO_ISOLATED_EVIDENCE_IMAGE_SOURCE_SHA", value: sourceSha },
      { name: "AZYLGO_ISOLATED_EVIDENCE_PHASE_B_OBJECT", value: after ? phaseBObject : `gs://${releaseBucket}/private-ai-release/phase-b/${fromSha}/proof.json#6` },
      { name: "AZYLGO_ISOLATED_EVIDENCE_PHASE_B_SHA256", value: after ? phaseBSha : d("f") },
      { name: "AZYLGO_MANIFEST_PATH", value: after ? `/runtime-manifest/${manifestPath}` : `/runtime-manifest/runtime-candidates/${fromSha}/${d("1")}/model-manifest.json` },
      { name: spec.artifactEnv, value: `/artifacts/${artifactPaths[spec.artifactKey]}` },
      { name: "UNCHANGED", value: "yes" },
    ];
    if (after && address.includes(".gpu[0]")) {
      target.env.push(...Object.entries(gpuRuntimeEnvironment).map(([name, value]) => ({ name, value })));
    }
    return { template: [{ service_account: `runtime@${projectId}.iam.gserviceaccount.com`, containers }] };
  };
  const jobRoot = (sourceSha, after = false) => {
    const policy = after ? d("3") : d("2");
    return { annotations: { "azylgo.pl/private-ai-policy-sha256": policy }, template: [{ template: [{
      service_account: `evidence@${projectId}.iam.gserviceaccount.com`, containers: [{
        name: "runtime-evidence", image: after ? images.gateway_runtime : oldImages.gateway_runtime,
        env: [
          { name: "AZYLGO_EVIDENCE_SOURCE_SHA", value: sourceSha },
          { name: "AZYLGO_EVIDENCE_JOB_POLICY_SHA256", value: policy },
          { name: "AZYLGO_EVIDENCE_LAUNCH_GCS_OBJECT", value: `gs://${launchBucket}/runtime-evidence-launch/${sourceSha}/launch.json` },
          { name: "AZYLGO_EVIDENCE_CANDIDATE_MANIFEST_SHA256", value: after ? d("c") : d("4") },
          { name: "AZYLGO_EVIDENCE_CANDIDATE_PROFILE_SHA256", value: after ? d("d") : d("5") },
          { name: "AZYLGO_EVIDENCE_PHASE_B_OBJECT", value: after ? phaseBObject : `gs://${releaseBucket}/private-ai-release/phase-b/${fromSha}/proof.json#6` },
          { name: "AZYLGO_EVIDENCE_PHASE_B_SHA256", value: after ? phaseBSha : d("f") },
          { name: "AZYLGO_EVIDENCE_CANDIDATE_MANIFEST_GCS_OBJECT", value: after ? `gs://${manifestBucket}/${manifestPath}` : `gs://${manifestBucket}/runtime-candidates/${fromSha}/${d("4")}/model-manifest.json` },
          { name: "AZYLGO_EVIDENCE_CANDIDATE_PROFILE_GCS_OBJECT", value: after ? `gs://${manifestBucket}/${profilePath}` : `gs://${manifestBucket}/runtime-candidates/${fromSha}/${d("5")}/profile.release.json` },
          { name: "AZYLGO_EVIDENCE_OUTPUT_GCS_OBJECT", value: `gs://${releaseBucket}/runtime-evidence/${sourceSha}/evidence.json` },
          { name: "UNCHANGED", value: "yes" },
        ],
      }],
    }] }] };
  };
  const change = (address, before, after, actions, replacePaths) => ({
    address, mode: "managed", change: {
      actions, before, after, ...(replacePaths === undefined ? {} : { replace_paths: replacePaths }),
    },
  });
  const conditionIdentity = {
    "google_storage_bucket_iam_member.phase_b_production_preflight_objects[0]":
      ["exact-s0-production-preflight-create-get", artifactBucket,
        `projects/${projectId}/roles/azylgoProductionPreflightObjects`, phaseBMember],
    "google_storage_bucket_iam_member.gate_a_evidence_release_io[0]":
      ["exact-source-bound-gate-a-evidence", releaseBucket,
        `projects/${projectId}/roles/azylgoGateAEvidenceObjectIo`, gateAMember],
    "google_storage_bucket_iam_member.gate_a_evidence_manifest_reader[0]":
      ["exact-gate-a-manifest-inputs", manifestBucket, readerRole, gateAMember],
    "google_storage_bucket_iam_member.gate_a_evidence_state_cas[0]":
      ["exact-source-bound-gate-a-synthetic-cas", stateBucket, casRole, gateAMember],
    "google_storage_bucket_iam_member.runtime_evidence_manifest_reader[0]":
      ["exact-runtime-evidence-input-objects", manifestBucket, readerRole, runtimeMember],
    "google_storage_bucket_iam_member.runtime_evidence_phase_b_reader[0]":
      ["exact-phase-b-generation-parent", releaseBucket, readerRole, runtimeMember],
    "google_storage_bucket_iam_member.runtime_evidence_launch_reader[0]":
      ["exact-runtime-evidence-launch-object", launchBucket, readerRole, runtimeMember],
    "google_storage_bucket_iam_member.phase_b_runtime_evidence_launch_reader[0]":
      ["exact-phase-b-runtime-evidence-launch-object", launchBucket, readerRole, phaseBMember],
    "google_storage_bucket_iam_member.runtime_evidence_output_writer[0]":
      ["exact-runtime-evidence-output-object", releaseBucket,
        `projects/${projectId}/roles/azylgoRuntimeEvidenceObjectWriter`, runtimeMember],
    "google_storage_bucket_iam_member.phase_b_runtime_evidence_review_reader[0]":
      ["source-bound-runtime-evidence-review", releaseBucket, readerRole, phaseBMember],
    "google_storage_bucket_iam_member.runtime_evidence_state_cas[0]":
      ["runtime-evidence-synthetic-cas-prefix", stateBucket, casRole, runtimeMember],
  };
  const descriptions = {
    "exact-s0-production-preflight-create-get": "The release controller may CAS-create or byte-exact-read only immutable activation preflight attestations for the exact runtime-image S0.",
    "exact-source-bound-gate-a-evidence": "Create and get only immutable content-free evidence below the exact S0 Gate-A prefix.",
    "exact-gate-a-manifest-inputs": "Get only the staged S0 manifest and source-bound R tooling descriptors; no object listing is allowed.",
    "exact-gate-a-artifact-locks": "Get only the four reviewed artifact-lock objects; no model bytes or object listing is allowed.",
    "exact-source-bound-gate-a-synthetic-cas": "Create, get and generation-delete only synthetic Gate-A recovery state below the exact S0 prefix.",
    "exact-runtime-evidence-input-objects": "Read only the generated manifest and immutable candidate profile; no object listing is allowed.",
    "exact-phase-b-generation-parent": "Read only the exact Phase-B object name; runtime code additionally requires its exact generation and SHA-256.",
    "exact-runtime-evidence-launch-object": "Read only the exact post-apply launch descriptor object; no listing or mutation is allowed.",
    "exact-phase-b-runtime-evidence-launch-object": "Allow the Phase-B controller to get only the exact source-bound launch descriptor before Job execution; no listing or mutation is allowed.",
    "exact-runtime-evidence-output-object": "Create and read back only the exact source-bound runtime evidence object.",
    "source-bound-runtime-evidence-review": "Get only generation-qualified Gate-A inputs below the exact S0 runtime-evidence prefix; no object listing or mutation is allowed.",
    "runtime-evidence-synthetic-cas-prefix": "Create, read and delete only synthetic execution-owned CAS evidence.",
  };
  const expressionFor = (address, sourceSha) => {
    if (address.includes("production_preflight")) return `resource.name.startsWith("projects/_/buckets/${artifactBucket}/objects/release/activation-preflight/${sourceSha}/")`;
    if (address.includes("gate_a_evidence_release_io")) return `resource.name.startsWith("projects/_/buckets/${releaseBucket}/objects/runtime-evidence/${sourceSha}/gate-a/")`;
    if (address.includes("gate_a_evidence_manifest_reader")) return `resource.name == "projects/_/buckets/${manifestBucket}/objects/runtime-candidates/${sourceSha}/${sourceSha === toSha ? d("c") : d("4")}/model-manifest.json" || resource.name.startsWith("projects/_/buckets/${manifestBucket}/objects/runtime-candidates/${sourceSha}/gate-a/")`;
    if (address.includes("artifact_lock_reader")) return ["ocr", "translation", "retrieval", "gpu"].map((key) => `resource.name == "projects/_/buckets/${artifactBucket}/objects/${sourceSha === toSha ? artifactPaths[key] : `old/${key}`}/artifact-lock.json"`).join(" || ");
    if (address.includes("gate_a_evidence_state_cas")) return `resource.name.startsWith("projects/_/buckets/${stateBucket}/objects/gate-a/${sourceSha}/")`;
    if (address.includes("runtime_evidence_manifest_reader")) return `resource.name == "projects/_/buckets/${manifestBucket}/objects/runtime-candidates/${sourceSha}/${sourceSha === toSha ? d("c") : d("4")}/model-manifest.json" || resource.name == "projects/_/buckets/${manifestBucket}/objects/runtime-candidates/${sourceSha}/${sourceSha === toSha ? d("d") : d("5")}/profile.release.json"`;
    if (address.includes("runtime_evidence_phase_b_reader")) return `resource.name == "projects/_/buckets/${releaseBucket}/objects/private-ai-release/phase-b/${sourceSha}/proof.json"`;
    if (address.includes("launch_reader")) return `resource.name == "projects/_/buckets/${launchBucket}/objects/runtime-evidence-launch/${sourceSha}/launch.json"`;
    if (address.includes("output_writer")) return `resource.name == "projects/_/buckets/${releaseBucket}/objects/runtime-evidence/${sourceSha}/evidence.json"`;
    if (address.includes("review_reader")) return `resource.name.startsWith("projects/_/buckets/${releaseBucket}/objects/runtime-evidence/${sourceSha}/")`;
    return `resource.name.startsWith("projects/_/buckets/${stateBucket}/objects/private-ai-evidence/synthetic/v1/${sourceSha}/")`;
  };
  const conditionChange = (address, identity, oldSource = fromSha, newSource = toSha) => {
    const [title, bucket, role, member] = identity;
    const value = (sourceSha, prior = false) => ({
      bucket: prior ? `b/${bucket}` : bucket, role, member,
      condition: [{
        title,
        description: descriptions[title],
        expression: expressionFor(address, sourceSha),
      }],
    });
    return { ...change(address, value(oldSource, true), value(newSource), ["delete", "create"],
      [["condition", 0, "expression"]]), change: { ...change(address, value(oldSource, true), value(newSource), ["delete", "create"], [["condition", 0, "expression"]]).change, after_unknown: { condition: [{}], etag: true, id: true } } };
  };
  const runtimeAddresses = [
    'google_cloud_run_v2_service.model["ocr"]',
    'google_cloud_run_v2_service.model["translation"]',
    'google_cloud_run_v2_service.model["retrieval"]',
    "google_cloud_run_v2_service.gpu[0]",
    "google_cloud_run_v2_service.gateway[0]",
  ];
  const basePlan = {
    variables: {
      provision_resources: { value: true },
      activate_runtime: { value: false },
      project_id: { value: projectId },
      state_bucket_name: { value: stateBucket },
      provision_runtime_candidate: { value: true },
      provision_connector_candidate: { value: true },
      runtime_image_source_sha: { value: toSha },
    },
    resource_changes: [
      ...runtimeAddresses.map((address) => ({ ...change(address, serviceRoot(address, fromSha), serviceRoot(address, toSha, true), ["update"]), change: { ...change(address, serviceRoot(address, fromSha), serviceRoot(address, toSha, true), ["update"]).change, after_unknown: {} } })),
      ({ ...change("google_cloud_run_v2_job.runtime_evidence[0]", jobRoot(fromSha), jobRoot(toSha, true), ["update"]), change: { ...change("google_cloud_run_v2_job.runtime_evidence[0]", jobRoot(fromSha), jobRoot(toSha, true), ["update"]).change, after_unknown: {} } }),
      change("google_cloud_run_v2_worker_pool.cloudflare_connector[0]", { name: "connector" }, { name: "connector" }, ["no-op"]),
      change("google_secret_manager_secret_iam_member.connector_token_access[0]", { name: "token" }, { name: "token" }, ["no-op"]),
      ...Object.entries(conditionIdentity).map(([address, identity]) => conditionChange(address, identity)),
    ],
  };
  basePlan.variables = {
    ...basePlan.variables,
    runtime_manifest_object_path: { value: manifestPath }, runtime_candidate_stage_receipt_object: { value: `gs://${manifestBucket}/runtime-candidates/${toSha}/${d("6")}/stage-candidate-receipt.json#8` },
    runtime_candidate_stage_receipt_sha256: { value: d("6") }, phase_b_evidence_object: { value: phaseBObject }, phase_b_evidence_sha256: { value: phaseBSha },
    runtime_evidence_candidate_manifest_sha256: { value: d("c") }, runtime_evidence_candidate_profile_sha256: { value: d("d") }, runtime_evidence_profile_object_path: { value: profilePath },
    runtime_review_sha: { value: "" }, runtime_promotion_sha: { value: "" }, runtime_production_manifest_object: { value: "" }, runtime_production_manifest_raw_sha256: { value: "" }, runtime_production_manifest_canonical_sha256: { value: "" }, runtime_stage_production_receipt_object: { value: "" }, runtime_stage_production_receipt_sha256: { value: "" },
    artifact_paths: { value: artifactPaths }, images: { value: images }, secret_versions: { value: {
      gateway_tls_cert: { secret_id: "azylgo-private-ai-gateway-tls-cert", version: "1" }, gateway_tls_ca: { secret_id: "azylgo-private-ai-gateway-tls-ca", version: "1" }, gateway_tls_key: { secret_id: "azylgo-private-ai-gateway-tls-key", version: "1" }, input_unwrap_key: { secret_id: "azylgo-private-ai-input-unwrap-key", version: "1" }, internal_model_token: { secret_id: "azylgo-private-ai-internal-model-token", version: "1" }, tunnel_hmac: { secret_id: "azylgo-private-ai-tunnel-hmac", version: "2" }, tunnel_token: { secret_id: "azylgo-cloudflare-tunnel-token", version: "1" },
    } },
  };
  const clone = (value) => structuredClone(value);
  const variants = { base: basePlan };
  variants.optional = clone(basePlan);
  variants.optional.resource_changes.push(conditionChange(
    "google_storage_bucket_iam_member.gate_a_evidence_artifact_lock_reader[0]",
    ["exact-gate-a-artifact-locks", artifactBucket, readerRole, gateAMember],
  ));
  variants.connectorUpdate = clone(basePlan);
  variants.connectorUpdate.resource_changes.find((item) => item.address.includes("cloudflare_connector"))
    .change.actions = ["update"];
  variants.missingRuntime = clone(basePlan);
  variants.missingRuntime.resource_changes = variants.missingRuntime.resource_changes
    .filter((item) => item.address !== "google_cloud_run_v2_service.gpu[0]");
  variants.productionStage = clone(basePlan);
  variants.productionStage.resource_changes.find((item) => item.address.includes('model["ocr"]'))
    .change.after.template[0].containers.find((item) => item.name === "specialist-adapter")
    .env.find((item) => item.name === "AZYLGO_RUNTIME_STAGE").value = "production";
  variants.broadRole = clone(basePlan);
  variants.broadRole.resource_changes.find((item) => item.address.includes("runtime_evidence_output_writer"))
    .change.after.role = "roles/owner";
  variants.broadExpression = clone(basePlan);
  variants.broadExpression.resource_changes.find((item) => item.address.includes("runtime_evidence_output_writer"))
    .change.after.condition[0].expression = `true || resource.name == "projects/_/buckets/${releaseBucket}/objects/${toSha}"`;
  variants.duplicate = clone(basePlan);
  variants.duplicate.resource_changes.push(clone(variants.duplicate.resource_changes.at(-1)));
  variants.unknownReplacement = clone(basePlan);
  variants.unknownReplacement.resource_changes.push(change(
    "google_storage_bucket_iam_member.unexpected[0]",
    { bucket: "b", role: "r", member: "m", condition: [{ title: "x", description: "x", expression: fromSha }] },
    { bucket: "b", role: "r", member: "m", condition: [{ title: "x", description: "x", expression: toSha }] },
    ["delete", "create"], [["condition", 0, "expression"]],
  ));
  variants.attackerServiceAccount = clone(basePlan);
  variants.attackerServiceAccount.resource_changes.find((item) => item.address.includes('model["ocr"]'))
    .change.after.template[0].service_account = "attacker@example.invalid";
  variants.attackerImage = clone(basePlan);
  variants.attackerImage.resource_changes.find((item) => item.address.includes('model["ocr"]'))
    .change.after.template[0].containers[2].image = "attacker.invalid/image@sha256:" + d("9");
  variants.cpuChange = clone(basePlan);
  variants.cpuChange.resource_changes.find((item) => item.address.includes('model["ocr"]'))
    .change.after.template[0].containers[2].resources = { limits: { cpu: "999" } };
  variants.unsafeUnknown = clone(basePlan);
  variants.unsafeUnknown.resource_changes.find((item) => item.address.includes('model["ocr"]'))
    .change.after_unknown = { template: [{ service_account: true }] };
  variants.invalidReplacePath = clone(basePlan);
  variants.invalidReplacePath.resource_changes.find((item) => item.address.includes("runtime_evidence_output_writer"))
    .change.replace_paths = [["condition", 99, "bogus"]];
  variants.unsafeIamUnknown = clone(basePlan);
  variants.unsafeIamUnknown.resource_changes.find((item) => item.address.includes("runtime_evidence_output_writer"))
    .change.after_unknown.member = true;
  variants.gpuRuntimeEnvironmentAlreadyPresent = clone(basePlan);
  variants.gpuRuntimeEnvironmentAlreadyPresent.resource_changes.find((item) => item.address.includes(".gpu[0]"))
    .change.before.template[0].containers.find((item) => item.name === "gpu-supervisor").env.push(
      ...Object.entries(gpuRuntimeEnvironment).map(([name, value]) => ({ name, value })),
    );
  variants.invalidGpuRuntimeEnvironment = clone(basePlan);
  variants.invalidGpuRuntimeEnvironment.resource_changes.find((item) => item.address.includes(".gpu[0]"))
    .change.after.template[0].containers.find((item) => item.name === "gpu-supervisor")
    .env.find((item) => item.name === "HOME").value = "/root";
  const activationAddress = runtimeAddresses[0];
  const activationBefore = serviceRoot(activationAddress, toSha, true);
  const activationAfter = clone(activationBefore);
  const activationTarget = activationAfter.template[0].containers.find((item) => item.name === "specialist-adapter");
  const isolatedEnvNames = new Set([
    "AZYLGO_RUNTIME_STAGE", "AZYLGO_RUNTIME_ENTRYPOINT", "AZYLGO_ISOLATED_EVIDENCE_IMAGE_SOURCE_SHA",
    "AZYLGO_ISOLATED_EVIDENCE_PHASE_B_OBJECT", "AZYLGO_ISOLATED_EVIDENCE_PHASE_B_SHA256", "AZYLGO_MANIFEST_PATH",
  ]);
  activationTarget.env = activationTarget.env.filter((item) => !isolatedEnvNames.has(item.name));
  activationTarget.env.push(
    { name: "AZYLGO_RUNTIME_STAGE", value: "production" },
    { name: "AZYLGO_RUNTIME_ENTRYPOINT", value: "application-serving" },
    { name: "AZYLGO_RUNTIME_SOURCE_SHA", value: toSha },
    { name: "AZYLGO_RUNTIME_REVIEW_SHA", value: d("7") },
    { name: "AZYLGO_RUNTIME_PROMOTION_SHA", value: d("8") },
    { name: "AZYLGO_RUNTIME_MANIFEST_RAW_SHA256", value: d("9") },
    { name: "AZYLGO_RUNTIME_STAGE_PRODUCTION_RECEIPT_OBJECT", value: `gs://${manifestBucket}/runtime-production/${toSha}/stage-production-receipt.json#10` },
    { name: "AZYLGO_RUNTIME_STAGE_PRODUCTION_RECEIPT_SHA256", value: d("0") },
    { name: "AZYLGO_MANIFEST_PATH", value: `/runtime-manifest/runtime-production/${toSha}/model-manifest.json` },
  );
  const activationFixture = {
    plan: { variables: { ...basePlan.variables,
      runtime_review_sha: { value: d("7") }, runtime_promotion_sha: { value: d("8") },
      runtime_production_manifest_object: { value: `gs://${manifestBucket}/runtime-production/${toSha}/model-manifest.json#9` },
      runtime_production_manifest_raw_sha256: { value: d("9") },
      runtime_stage_production_receipt_object: { value: `gs://${manifestBucket}/runtime-production/${toSha}/stage-production-receipt.json#10` },
      runtime_stage_production_receipt_sha256: { value: d("0") },
    } },
    resource: { ...change(activationAddress, activationBefore, activationAfter, ["update"]),
      change: { ...change(activationAddress, activationBefore, activationAfter, ["update"]).change, after_unknown: {} } },
  };
  await Promise.all([
    ...Object.entries(variants).map(([name, value]) =>
      writeFile(join(directory, `${name}.json`), JSON.stringify(value), "utf8")),
    writeFile(join(directory, "activation-review.json"), JSON.stringify(activationFixture), "utf8"),
  ]);

  const functions = [
    "Stop-Safely", "ConvertFrom-ExactJson", "ConvertTo-CompactJson", "Test-NoTruePlanUnknown",
    "Get-RequiredPlanVariableValue", "Get-RequiredObjectString", "Assert-ExactPlanSecurityVariables",
    "Copy-PlanValue", "ConvertTo-CanonicalPlanValue", "Test-SafeCloudRunAfterUnknown", "Test-NoTerraformReplacePaths", "Test-ExactIamMemberAfterUnknown",
    "Remove-CloudRunComputedProperties", "Get-CloudRunContainerMap", "Test-CloudRunScalarEnvValue",
    "Remove-CloudRunEnvNames", "Get-ServiceTransitionContract", "Test-ExactRuntimeCandidateRotationUpdate",
    "Test-ExactRuntimeActivationUpdate",
    "Test-ExactSourceBoundCandidateIamRotation",
    "Get-TerraformPlanSummary",
  ].map((name) => powerShellFunction(wrapper, name)).join("\n\n");
  const harness = `
param([Parameter(Mandatory = $true)][string]$Root)
Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"
$ModulePath = "module"
$ProjectId = "${projectId}"
$Region = "europe-west4"
$TerraformStateBucket = "azylgo-private-ai-terraform-state-eu-20260901"
$RotateFromSourceSha = "${fromSha}"
function Assert-NoTerraformPlanSecretPayloadFields { param($Value) }
function Invoke-RequiredNative {
  param([string]$Executable, [object[]]$Arguments, [string]$Failure)
  return [pscustomobject]@{ stdout = [IO.File]::ReadAllText([string]$Arguments[-1]) }
}
${functions}
function Run-Summary {
  param([string]$Name)
  $path = Join-Path $Root ($Name + ".json")
  $fixture = [IO.File]::ReadAllText($path) | ConvertFrom-Json -Depth 100
  $inputs = [pscustomobject]@{
    runtimeImageSourceSha = $fixture.variables.runtime_image_source_sha.value; runtimeManifestObjectPath = $fixture.variables.runtime_manifest_object_path.value
    runtimeCandidateStageReceiptObject = $fixture.variables.runtime_candidate_stage_receipt_object.value; runtimeCandidateStageReceiptSha256 = $fixture.variables.runtime_candidate_stage_receipt_sha256.value
    phaseBEvidenceObject = $fixture.variables.phase_b_evidence_object.value; phaseBEvidenceSha256 = $fixture.variables.phase_b_evidence_sha256.value
    runtimeEvidenceCandidateManifestSha256 = $fixture.variables.runtime_evidence_candidate_manifest_sha256.value; runtimeEvidenceCandidateProfileSha256 = $fixture.variables.runtime_evidence_candidate_profile_sha256.value
    runtimeEvidenceProfileObjectPath = $fixture.variables.runtime_evidence_profile_object_path.value; runtimeReviewSha = $fixture.variables.runtime_review_sha.value
    runtimePromotionSha = $fixture.variables.runtime_promotion_sha.value; runtimeProductionManifestObject = $fixture.variables.runtime_production_manifest_object.value
    runtimeProductionManifestRawSha256 = $fixture.variables.runtime_production_manifest_raw_sha256.value; runtimeProductionManifestCanonicalSha256 = $fixture.variables.runtime_production_manifest_canonical_sha256.value
    runtimeStageProductionReceiptObject = $fixture.variables.runtime_stage_production_receipt_object.value; runtimeStageProductionReceiptSha256 = $fixture.variables.runtime_stage_production_receipt_sha256.value
  }
  return Get-TerraformPlanSummary -Tooling ([pscustomobject]@{ terraform = "terraform" }) -PlanFile $path -RuntimeStateBucket "${stateBucket}" -ProjectNumber "291639796625" -Mode CandidateRotation -Inputs $inputs
}
function Assert-Code {
  param([string]$Name, [string]$Code)
  try { Run-Summary $Name | Out-Null; throw "ASSERT:NO_ERROR:$Name" }
  catch { if ($_.Exception.Message -cne $Code) { throw ("ASSERT:{0}:{1}" -f $Name, $_.Exception.Message) } }
}
$base = Run-Summary "base"
if ([int64]$base.changes.runtimeCandidateRotated -ne 6 -or
    [int64]$base.changes.connectorCandidateUnchanged -ne 2 -or
    [int64]$base.changes.sourceBoundIamRotation -ne 11) { throw "ASSERT:base-counts" }
$optional = Run-Summary "optional"
if ([int64]$optional.changes.sourceBoundIamRotation -ne 12) { throw "ASSERT:optional-count" }
$alreadyPresent = Run-Summary "gpuRuntimeEnvironmentAlreadyPresent"
if ([int64]$alreadyPresent.changes.runtimeCandidateRotated -ne 6) { throw "ASSERT:gpu-runtime-environment-existing" }
Assert-Code "connectorUpdate" "FOUNDATION_ROTATION_TERRAFORM_PLAN_UNEXPECTED_CHANGE"
Assert-Code "missingRuntime" "FOUNDATION_ROTATION_RUNTIME_TRANSITION_INCOMPLETE"
Assert-Code "productionStage" "FOUNDATION_ROTATION_TERRAFORM_PLAN_UNEXPECTED_CHANGE"
Assert-Code "broadRole" "FOUNDATION_ROTATION_TERRAFORM_PLAN_UNEXPECTED_CHANGE"
Assert-Code "broadExpression" "FOUNDATION_ROTATION_TERRAFORM_PLAN_UNEXPECTED_CHANGE"
Assert-Code "duplicate" "FOUNDATION_ROTATION_DUPLICATE_RESOURCE_CHANGE"
Assert-Code "unknownReplacement" "FOUNDATION_ROTATION_TERRAFORM_PLAN_UNEXPECTED_CHANGE"
Assert-Code "attackerServiceAccount" "FOUNDATION_ROTATION_TERRAFORM_PLAN_UNEXPECTED_CHANGE"
Assert-Code "attackerImage" "FOUNDATION_ROTATION_TERRAFORM_PLAN_UNEXPECTED_CHANGE"
Assert-Code "cpuChange" "FOUNDATION_ROTATION_TERRAFORM_PLAN_UNEXPECTED_CHANGE"
Assert-Code "unsafeUnknown" "FOUNDATION_ROTATION_TERRAFORM_PLAN_UNEXPECTED_CHANGE"
Assert-Code "invalidReplacePath" "FOUNDATION_ROTATION_TERRAFORM_PLAN_UNEXPECTED_CHANGE"
Assert-Code "unsafeIamUnknown" "FOUNDATION_ROTATION_TERRAFORM_PLAN_UNEXPECTED_CHANGE"
Assert-Code "invalidGpuRuntimeEnvironment" "FOUNDATION_ROTATION_TERRAFORM_PLAN_UNEXPECTED_CHANGE"
$activation = [IO.File]::ReadAllText((Join-Path $Root "activation-review.json")) | ConvertFrom-Json -Depth 100
if (-not (Test-ExactRuntimeActivationUpdate -Resource $activation.resource -Actions ([object[]]@($activation.resource.change.actions)) -RuntimeImageSourceSha "${toSha}" -Plan $activation.plan)) { throw "ASSERT:valid-activation-rejected" }
$reviewEnv = @($activation.resource.change.after.template[0].containers[2].env | Where-Object { [string]$_.name -ceq "AZYLGO_RUNTIME_REVIEW_SHA" })[0]
$reviewEnv.value = "${d("f")}"
if (Test-ExactRuntimeActivationUpdate -Resource $activation.resource -Actions ([object[]]@($activation.resource.change.actions)) -RuntimeImageSourceSha "${toSha}" -Plan $activation.plan) { throw "ASSERT:wrong-review-sha-accepted" }
Write-Output "ROTATION_SUMMARY_HARNESS_OK"
`;
  try {
    await writeFile(harnessPath, harness, "utf8");
    const result = spawnSync("pwsh", ["-NoLogo", "-NoProfile", "-NonInteractive", "-File", harnessPath, directory], {
      encoding: "utf8",
      timeout: 30_000,
      windowsHide: true,
      maxBuffer: 2_000_000,
    });
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
    assert.match(result.stdout, /ROTATION_SUMMARY_HARNESS_OK/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("activation revocation validator recognizes all 35 exact candidate-only authorities", async () => {
  const wrapper = await source("bootstrap-foundation.ps1");
  const directory = await mkdtemp(join(tmpdir(), "azylgo-activation-revocations-"));
  const fixturePath = join(directory, "revocations.json");
  const harnessPath = join(directory, "revocations-harness.ps1");
  const projectId = "azylgo-private-ai-20260831";
  const sourceSha = "a".repeat(40);
  const stateBucket = "azylgo-private-ai-state-eu-20260901";
  const releaseBucket = `${projectId}-release-evidence-eu`;
  const launchBucket = `${projectId}-runtime-evidence-launch-eu`;
  const manifestBucket = "azylgo-private-ai-20260831-runtime-manifest-eu";
  const artifactBucket = "azylgo-private-ai-models-eu-20260831";
  const phaseB = `serviceAccount:azylgo-ai-release-proof@${projectId}.iam.gserviceaccount.com`;
  const gateA = `serviceAccount:azylgo-ai-gate-a-evidence@${projectId}.iam.gserviceaccount.com`;
  const runtime = `serviceAccount:azylgo-ai-runtime-evidence@${projectId}.iam.gserviceaccount.com`;
  const reader = `projects/${projectId}/roles/azylgoRuntimeEvidenceObjectReader`;
  const manifestPath = `runtime-candidates/${sourceSha}/${"b".repeat(64)}/model-manifest.json`;
  const profilePath = `runtime-candidates/${sourceSha}/${"c".repeat(64)}/profile.release.json`;
  const phaseBObject = `gs://${releaseBucket}/private-ai-release/phase-b/${sourceSha}/proof.json#7`;
  const artifactPaths = { active_manifest: "disabled", distributed_attestation: "disabled", ocr: "models/ocr", translation: "models/translation", retrieval: "models/retrieval", gpu: "models/gpu" };
  const descriptions = {
    "exact-source-bound-gate-a-evidence": "Create and get only immutable content-free evidence below the exact S0 Gate-A prefix.",
    "exact-gate-a-manifest-inputs": "Get only the staged S0 manifest and source-bound R tooling descriptors; no object listing is allowed.",
    "exact-gate-a-artifact-locks": "Get only the four reviewed artifact-lock objects; no model bytes or object listing is allowed.",
    "exact-source-bound-gate-a-synthetic-cas": "Create, get and generation-delete only synthetic Gate-A recovery state below the exact S0 prefix.",
    "exact-gate-a-internal-token-version": "Mount only the already reviewed immutable internal model token version.",
    "exact-gate-a-hmac-version": "Mount only the reviewed immutable private-origin HMAC version.",
    "exact-runtime-evidence-input-objects": "Read only the generated manifest and immutable candidate profile; no object listing is allowed.",
    "exact-phase-b-generation-parent": "Read only the exact Phase-B object name; runtime code additionally requires its exact generation and SHA-256.",
    "exact-runtime-evidence-launch-object": "Read only the exact post-apply launch descriptor object; no listing or mutation is allowed.",
    "exact-phase-b-runtime-evidence-launch-object": "Allow the Phase-B controller to get only the exact source-bound launch descriptor before Job execution; no listing or mutation is allowed.",
    "phase-b-exact-release-evidence-prefixes": "Phase B receives generation-qualified object references and may get objects only below the immutable Phase-A and Phase-B release prefixes.",
    "exact-s0-production-preflight-create-get": "The release controller may CAS-create or byte-exact-read only immutable activation preflight attestations for the exact runtime-image S0.",
    "exact-runtime-evidence-output-object": "Create and read back only the exact source-bound runtime evidence object.",
    "source-bound-runtime-evidence-review": "Get only generation-qualified Gate-A inputs below the exact S0 runtime-evidence prefix; no object listing or mutation is allowed.",
    "runtime-evidence-synthetic-cas-prefix": "Create, read and delete only synthetic execution-owned CAS evidence.",
    "exact-runtime-evidence-hmac-version": "Access only the reviewed immutable HMAC secret version used by the candidate evidence probe.",
  };
  const item = (address, before) => ({ address, change: { actions: ["delete"], before, after: null, after_unknown: {} } });
  const condition = (title, expression) => [{ title, description: descriptions[title], expression }];
  const bucketIam = (bucket, role, member, title, expression) => ({
    bucket, role, member, ...(title ? { condition: condition(title, expression) } : {}),
  });
  const jobIam = (name, role) => ({ project: projectId, location: "europe-west4", name, role, member: phaseB });
  const serviceIam = (name) => ({ project: projectId, location: "europe-west4", name, role: "roles/run.developer", member: phaseB });
  const serviceAccountIam = (account) => ({
    service_account_id: `projects/${projectId}/serviceAccounts/${account}@${projectId}.iam.gserviceaccount.com`,
    role: "roles/iam.serviceAccountUser", member: phaseB,
  });
  const firewall = (name, priority, port) => ({
    project: projectId, name, network: `https://www.googleapis.com/compute/v1/projects/${projectId}/global/networks/azylgo-ai-cloud-run-private`, direction: "EGRESS", priority,
    destination_ranges: [name.endsWith("models") ? "10.20.0.3/32" : "10.20.0.2/32"], source_ranges: [], source_tags: [], target_service_accounts: [], deny: [],
    target_tags: ["azylgo-ai-gate-a-evidence"], allow: [{ protocol: "tcp", ports: [port] }],
  });
  const revocations = [
    item("google_project_iam_member.gate_a_evidence_observer[0]", {
      project: projectId, role: `projects/${projectId}/roles/azylgoGateAEvidenceObserver`, member: gateA,
    }),
    item("google_storage_bucket_iam_member.gate_a_evidence_release_io[0]", bucketIam(
      releaseBucket, `projects/${projectId}/roles/azylgoGateAEvidenceObjectIo`, gateA,
      "exact-source-bound-gate-a-evidence", `resource.name.startsWith("projects/_/buckets/${releaseBucket}/objects/runtime-evidence/${sourceSha}/gate-a/")`,
    )),
    item("google_storage_bucket_iam_member.gate_a_evidence_manifest_reader[0]", bucketIam(
      manifestBucket, reader, gateA, "exact-gate-a-manifest-inputs",
      `resource.name == "projects/_/buckets/${manifestBucket}/objects/${manifestPath}" || resource.name.startsWith("projects/_/buckets/${manifestBucket}/objects/runtime-candidates/${sourceSha}/gate-a/")`,
    )),
    item("google_storage_bucket_iam_member.gate_a_evidence_artifact_lock_reader[0]", bucketIam(
      artifactBucket, reader, gateA, "exact-gate-a-artifact-locks",
      ["ocr", "translation", "retrieval", "gpu"].map((key) => `resource.name == "projects/_/buckets/${artifactBucket}/objects/${artifactPaths[key]}/artifact-lock.json"`).join(" || "),
    )),
    item("google_storage_bucket_iam_member.gate_a_evidence_state_cas[0]", bucketIam(
      stateBucket, `projects/${projectId}/roles/azylgoRuntimeEvidenceCas`, gateA,
      "exact-source-bound-gate-a-synthetic-cas", `resource.name.startsWith("projects/_/buckets/${stateBucket}/objects/gate-a/${sourceSha}/")`,
    )),
    item("google_secret_manager_secret_iam_member.gate_a_evidence_internal_token[0]", {
      project: projectId, secret_id: "azylgo-private-ai-internal-model-token",
      role: "roles/secretmanager.secretAccessor", member: gateA,
      condition: condition("exact-gate-a-internal-token-version",
        "resource.name == \"projects/291639796625/secrets/azylgo-private-ai-internal-model-token/versions/1\""),
    }),
    item("google_secret_manager_secret_iam_member.gate_a_evidence_hmac[0]", {
      project: projectId, secret_id: "azylgo-private-ai-tunnel-hmac",
      role: "roles/secretmanager.secretAccessor", member: gateA,
      condition: condition("exact-gate-a-hmac-version",
        "resource.name == \"projects/291639796625/secrets/azylgo-private-ai-tunnel-hmac/versions/2\""),
    }),
    item("google_artifact_registry_repository_iam_member.gate_a_evidence_tooling_reader[0]", {
      project: projectId, location: "europe-west4", repository: "azylgo-private-ai",
      role: "roles/artifactregistry.reader", member: gateA,
    }),
    item("google_compute_firewall.gate_a_evidence_models[0]", firewall("azylgo-ai-gate-a-models", 706, "18081-18084")),
    item("google_compute_firewall.gate_a_evidence_origin[0]", firewall("azylgo-ai-gate-a-origin", 707, "8443")),
    item("google_cloud_run_v2_job_iam_member.phase_b_updates_gate_a_evidence[0]", jobIam("azylgo-private-ai-gate-a-evidence", "roles/run.developer")),
    item("google_cloud_run_v2_job_iam_member.phase_b_executes_gate_a_evidence[0]", jobIam("azylgo-private-ai-gate-a-evidence", "roles/run.invoker")),
    item("google_service_account_iam_member.phase_b_acts_as_gate_a_evidence[0]", {
      service_account_id: `projects/${projectId}/serviceAccounts/azylgo-ai-gate-a-evidence@${projectId}.iam.gserviceaccount.com`,
      role: "roles/iam.serviceAccountUser", member: phaseB,
    }),
    ...Object.entries({ ocr: "ocr", translation: "translation", retrieval: "retrieval" }).map(([key, suffix]) =>
      item(`google_cloud_run_v2_service_iam_member.phase_b_updates_gate_a_model_services["${key}"]`,
        serviceIam(`azylgo-private-ai-${suffix}`))),
    item("google_cloud_run_v2_service_iam_member.phase_b_updates_gate_a_gpu_service[0]", serviceIam("azylgo-private-ai-gpu")),
    ...Object.entries({ ocr: "ocr", translation: "translate", retrieval: "retrieval" }).map(([key, suffix]) =>
      item(`google_service_account_iam_member.phase_b_acts_as_gate_a_model_runtime["${key}"]`,
        serviceAccountIam(`azylgo-ai-run-${suffix}`))),
    item("google_service_account_iam_member.phase_b_acts_as_gate_a_gpu_runtime[0]", serviceAccountIam("azylgo-ai-run-gpu")),
    item("google_project_iam_member.runtime_evidence_monitoring[0]", {
      project: projectId, role: `projects/${projectId}/roles/azylgoRuntimeEvidenceMonitoring`, member: runtime,
    }),
    item("google_storage_bucket_iam_member.runtime_evidence_manifest_reader[0]", bucketIam(
      manifestBucket, reader, runtime, "exact-runtime-evidence-input-objects",
      `resource.name == "projects/_/buckets/${manifestBucket}/objects/${manifestPath}" || resource.name == "projects/_/buckets/${manifestBucket}/objects/${profilePath}"`)),
    item("google_storage_bucket_iam_member.runtime_evidence_phase_b_reader[0]", bucketIam(
      releaseBucket, reader, runtime, "exact-phase-b-generation-parent",
      `resource.name == "projects/_/buckets/${releaseBucket}/objects/private-ai-release/phase-b/${sourceSha}/proof.json"`)),
    item("google_storage_bucket_iam_member.runtime_evidence_launch_reader[0]", bucketIam(
      launchBucket, reader, runtime, "exact-runtime-evidence-launch-object",
      `resource.name == "projects/_/buckets/${launchBucket}/objects/runtime-evidence-launch/${sourceSha}/launch.json"`)),
    item("google_storage_bucket_iam_member.phase_b_runtime_evidence_launch_reader[0]", bucketIam(
      launchBucket, reader, phaseB, "exact-phase-b-runtime-evidence-launch-object",
      `resource.name == "projects/_/buckets/${launchBucket}/objects/runtime-evidence-launch/${sourceSha}/launch.json"`,
    )),
    item("google_storage_bucket_iam_member.phase_b_evidence_viewer[0]", bucketIam(
      releaseBucket, `projects/${projectId}/roles/azylgoPhaseBReleaseEvidenceGet`, phaseB,
      "phase-b-exact-release-evidence-prefixes",
      `resource.name.startsWith("projects/_/buckets/${releaseBucket}/objects/private-ai-release/phase-a/") || resource.name.startsWith("projects/_/buckets/${releaseBucket}/objects/private-ai-release/phase-b/")`,
    )),
    item("google_storage_bucket_iam_member.phase_b_production_preflight_objects[0]", bucketIam(
      artifactBucket, `projects/${projectId}/roles/azylgoProductionPreflightObjects`, phaseB,
      "exact-s0-production-preflight-create-get",
      `resource.name.startsWith("projects/_/buckets/${artifactBucket}/objects/release/activation-preflight/${sourceSha}/")`,
    )),
    item("google_storage_bucket_iam_member.runtime_evidence_output_writer[0]", bucketIam(
      releaseBucket, `projects/${projectId}/roles/azylgoRuntimeEvidenceObjectWriter`, runtime,
      "exact-runtime-evidence-output-object", `resource.name == "projects/_/buckets/${releaseBucket}/objects/runtime-evidence/${sourceSha}/evidence.json"`)),
    item("google_storage_bucket_iam_member.phase_b_runtime_evidence_review_reader[0]", bucketIam(
      releaseBucket, reader, phaseB, "source-bound-runtime-evidence-review",
      `resource.name.startsWith("projects/_/buckets/${releaseBucket}/objects/runtime-evidence/${sourceSha}/")`,
    )),
    item("google_storage_bucket_iam_member.runtime_evidence_state_cas[0]", bucketIam(
      stateBucket, `projects/${projectId}/roles/azylgoRuntimeEvidenceCas`, runtime,
      "runtime-evidence-synthetic-cas-prefix", `resource.name.startsWith("projects/_/buckets/${stateBucket}/objects/private-ai-evidence/synthetic/v1/${sourceSha}/")`)),
    item("google_secret_manager_secret_iam_member.runtime_evidence_hmac_access[0]", {
      project: projectId, secret_id: "azylgo-private-ai-tunnel-hmac", role: "roles/secretmanager.secretAccessor", member: runtime,
      condition: condition("exact-runtime-evidence-hmac-version", "resource.name == \"projects/291639796625/secrets/azylgo-private-ai-tunnel-hmac/versions/2\""),
    }),
    item("google_compute_firewall.runtime_evidence_private_origin[0]", {
      ...firewall("azylgo-ai-run-evidence-origin", 705, "8443"), target_tags: ["azylgo-ai-runtime-evidence"],
    }),
    item("google_cloud_run_v2_job_iam_member.phase_b_executes_runtime_evidence[0]",
      jobIam("azylgo-private-ai-runtime-evidence", "roles/run.invoker")),
    item("google_cloud_run_v2_job_iam_member.phase_b_reads_runtime_evidence[0]",
      jobIam("azylgo-private-ai-runtime-evidence", `projects/${projectId}/roles/azylgoRuntimeEvidenceRead`)),
  ];
  assert.equal(revocations.length, 35);
  const plan = { variables: {
    runtime_manifest_object_path: { value: manifestPath }, runtime_evidence_profile_object_path: { value: profilePath },
    phase_b_evidence_object: { value: phaseBObject }, artifact_paths: { value: artifactPaths },
    secret_versions: { value: {
      internal_model_token: { secret_id: "azylgo-private-ai-internal-model-token", version: "1" },
      tunnel_hmac: { secret_id: "azylgo-private-ai-tunnel-hmac", version: "2" },
    } },
  }, resource_changes: [
    { address: "google_compute_network.runtime[0]", change: { actions: ["no-op"], before: { self_link: `https://www.googleapis.com/compute/v1/projects/${projectId}/global/networks/azylgo-ai-cloud-run-private` } } },
    { address: "google_compute_address.origin[0]", change: { actions: ["no-op"], before: { address: "10.20.0.2" } } },
    { address: "google_compute_address.models[0]", change: { actions: ["no-op"], before: { address: "10.20.0.3" } } },
  ] };
  const functions = ["Stop-Safely", "Test-NoTruePlanUnknown", "Test-ExactIamCondition", "Test-NoIamCondition",
    "Get-ExactPlanResourceBeforeString", "Test-ExactFirewallRevocation", "Get-RequiredPlanVariableValue",
    "Get-RequiredObjectString", "Test-ExactCandidateAuthorityRevocation"]
    .map((name) => powerShellFunction(wrapper, name)).join("\n\n");
  const harness = `
param([Parameter(Mandatory = $true)][string]$Fixture)
Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"
$ProjectId = "${projectId}"
$Region = "europe-west4"
$ExpectedProjectNumber = "291639796625"
${functions}
$plan = @'
${JSON.stringify(plan)}
'@ | ConvertFrom-Json -Depth 100
$items = @([IO.File]::ReadAllText($Fixture) | ConvertFrom-Json -Depth 50)
if ($items.Count -ne 35) { throw "ASSERT:fixture-count" }
foreach ($entry in $items) {
  if (-not (Test-ExactCandidateAuthorityRevocation -Resource $entry -Actions ([object[]]@($entry.change.actions)) -RuntimeStateBucket "${stateBucket}" -RuntimeImageSourceSha "${sourceSha}" -Plan $plan)) {
    throw ("ASSERT:rejected:{0}" -f [string]$entry.address)
  }
}
$items[0].change.actions = @("update")
if (Test-ExactCandidateAuthorityRevocation -Resource $items[0] -Actions ([object[]]@($items[0].change.actions)) -RuntimeStateBucket "${stateBucket}" -RuntimeImageSourceSha "${sourceSha}" -Plan $plan) { throw "ASSERT:update-accepted" }
$items[0].change.actions = @("delete")
$items[0].change.before.member = "serviceAccount:attacker@example.invalid"
if (Test-ExactCandidateAuthorityRevocation -Resource $items[0] -Actions ([object[]]@($items[0].change.actions)) -RuntimeStateBucket "${stateBucket}" -RuntimeImageSourceSha "${sourceSha}" -Plan $plan) { throw "ASSERT:member-accepted" }
$hmac = @($items | Where-Object { [string]$_.address -ceq "google_secret_manager_secret_iam_member.runtime_evidence_hmac_access[0]" })[0]
$hmac.change.before.project = "unrelated-project"
if (Test-ExactCandidateAuthorityRevocation -Resource $hmac -Actions ([object[]]@($hmac.change.actions)) -RuntimeStateBucket "${stateBucket}" -RuntimeImageSourceSha "${sourceSha}" -Plan $plan) { throw "ASSERT:hmac-project-accepted" }
$releaseIo = @($items | Where-Object { [string]$_.address -ceq "google_storage_bucket_iam_member.gate_a_evidence_release_io[0]" })[0]
$releaseIo.change.before.condition[0].expression += " || true"
if (Test-ExactCandidateAuthorityRevocation -Resource $releaseIo -Actions ([object[]]@($releaseIo.change.actions)) -RuntimeStateBucket "${stateBucket}" -RuntimeImageSourceSha "${sourceSha}" -Plan $plan) { throw "ASSERT:broad-release-condition-accepted" }
$launch = @($items | Where-Object { [string]$_.address -ceq "google_storage_bucket_iam_member.runtime_evidence_launch_reader[0]" })[0]
$launch.change.before.condition[0].expression = $launch.change.before.condition[0].expression.Replace("${sourceSha}", "${"b".repeat(40)}")
if (Test-ExactCandidateAuthorityRevocation -Resource $launch -Actions ([object[]]@($launch.change.actions)) -RuntimeStateBucket "${stateBucket}" -RuntimeImageSourceSha "${sourceSha}" -Plan $plan) { throw "ASSERT:wrong-launch-source-accepted" }
$manifest = @($items | Where-Object { [string]$_.address -ceq "google_storage_bucket_iam_member.runtime_evidence_manifest_reader[0]" })[0]
$manifest.change.before.PSObject.Properties.Remove("condition")
if (Test-ExactCandidateAuthorityRevocation -Resource $manifest -Actions ([object[]]@($manifest.change.actions)) -RuntimeStateBucket "${stateBucket}" -RuntimeImageSourceSha "${sourceSha}" -Plan $plan) { throw "ASSERT:missing-manifest-condition-accepted" }
Write-Output "ACTIVATION_REVOCATION_HARNESS_OK"
`;
  try {
    await writeFile(fixturePath, JSON.stringify(revocations), "utf8");
    await writeFile(harnessPath, harness, "utf8");
    const result = spawnSync("pwsh", ["-NoLogo", "-NoProfile", "-NonInteractive", "-File", harnessPath, fixturePath], {
      encoding: "utf8", timeout: 30_000, windowsHide: true, maxBuffer: 2_000_000,
    });
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
    assert.match(result.stdout, /ACTIVATION_REVOCATION_HARNESS_OK/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("fixed create-only provision lock serializes the full body in an executable deterministic mock harness", async () => {
  const wrapper = await source("bootstrap-foundation.ps1");
  assert.match(wrapper, /\$lockName = "\$BackendPrefix\/foundation-provision\.lock"/);
  assert.match(wrapper, /"storage", "cp", \$LockFile, \$lockObject,\s*"--if-generation-match=0"/);
  assert.match(wrapper, /FOUNDATION_PROVISION_LOCK_CONFLICT/);
  assert.match(wrapper, /-not \(\$generationProperty\.Value -is \[string\]\)/);
  assert.match(wrapper, /"storage", "cp", \$generationQualifiedObject, \$LockReadbackFile, "--no-clobber", "--quiet"/);
  assert.match(wrapper, /"storage", "rm", \$Lock\.generationQualifiedObject, "--quiet"/);
  assert.match(wrapper, /function Invoke-WithFoundationProvisionLock/);
  assert.match(wrapper, /finally \{\s*if \(\$null -ne \$ownedLock\) \{\s*Release-FoundationProvisionLock/);
  assert.match(wrapper, /provisionLock = \[ordered\]@\{[\s\S]*?acquired\s*= \[bool\][\s\S]*?exactGenerationReleased\s*= \[bool\]/);
  assert.doesNotMatch(wrapper, /(?:skip|disable|bypass)[A-Za-z_-]*provision[A-Za-z_-]*lock|lock(?:Ttl|Timeout|Steal|Retry)/i);
  const evidenceLock = wrapper.slice(wrapper.lastIndexOf("provisionLock = [ordered]@{"),
    wrapper.indexOf("mutationsPerformed", wrapper.lastIndexOf("provisionLock = [ordered]@{")));
  assert.doesNotMatch(evidenceLock, /nonce|content|payload/i);
  const provisionStart = wrapper.indexOf("function Invoke-TerraformFoundationProvision");
  const mainStart = wrapper.indexOf("\ntry {", provisionStart);
  const provision = wrapper.slice(provisionStart, mainStart);
  assert.ok(provision.indexOf("Invoke-WithFoundationProvisionLock")
    < provision.indexOf('"-chdir=$ModulePath", "plan"'));
  assert.ok(provision.indexOf('"-chdir=$ModulePath", "plan"')
    < provision.indexOf('"-chdir=$ModulePath", "apply"'));
  assert.match(provision, /Remove-PrivateTempFile \$provisionLockFile\s*Remove-PrivateTempFile \$provisionLockReadbackFile\s*Remove-PrivateTempFile \$backendFile\s*Remove-PrivateTempFile \$planFile/);

  const extracted = [
    "Write-NewFoundationProvisionLockFile",
    "Acquire-FoundationProvisionLock",
    "Release-FoundationProvisionLock",
    "Invoke-WithFoundationProvisionLock",
  ].map((name) => powerShellFunction(wrapper, name)).join("\n\n");
  const directory = await mkdtemp(join(tmpdir(), "azylgo-lock-harness-"));
  const harnessPath = join(directory, "lock-harness.ps1");
  const harness = `
param([Parameter(Mandatory = $true)][string]$Root)
Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"
$BackendPrefix = "azylgo/private-ai/gcp-cloud-run/foundation/v1"
$TerraformStateBucket = "azylgo-test-terraform-state"

function Stop-Safely { param([string]$Code) throw [InvalidOperationException]::new($Code) }
function ConvertTo-CompactJson { param($Value) return $Value | ConvertTo-Json -Depth 30 -Compress }
function ConvertFrom-ExactJson {
  param([string]$Value, [string]$Failure)
  try { return $Value | ConvertFrom-Json -Depth 50 } catch { Stop-Safely $Failure }
}
function Reset-Fake {
  $script:Fake = [ordered]@{
    events = [Collections.ArrayList]::new()
    liveObject = $null
    liveName = $null
    liveBytes = $null
    liveGeneration = "900719925474099312345"
    metadataGeneration = $null
    readbackMismatch = $false
    releaseFailure = $false
    lastRelease = $null
  }
}
function Add-Event { param([string]$Value) $script:Fake.events.Add($Value) | Out-Null }
function Assert-True { param([bool]$Condition, [string]$Message) if (-not $Condition) { throw "ASSERT:$Message" } }
function Assert-Code {
  param([scriptblock]$Action, [string]$Code)
  try { & $Action | Out-Null; throw "ASSERT:NO_ERROR:$Code" }
  catch { if ($_.Exception.Message -cne $Code) { throw ("ASSERT:CODE:{0}:{1}" -f $Code, $_.Exception.Message) } }
}
function Write-BytesCreateNew {
  param([string]$Path, [byte[]]$Bytes)
  $stream = [IO.File]::Open($Path, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
  try { $stream.Write($Bytes, 0, $Bytes.Length); $stream.Flush($true) } finally { $stream.Dispose() }
}
function Invoke-BoundedNative {
  param([string]$Executable, [string[]]$Arguments)
  if ($Arguments.Count -ge 4 -and $Arguments[0] -ceq "storage" -and $Arguments[1] -ceq "cp" -and
      $Arguments[3].EndsWith("/foundation-provision.lock", [StringComparison]::Ordinal)) {
    if ($null -ne $script:Fake.liveObject) {
      Add-Event "lock-conflict"
      return [ordered]@{ exitCode = 1; stdout = ""; stderr = "412 conditionNotMet" }
    }
    $script:Fake.liveObject = [string]$Arguments[3]
    $script:Fake.liveName = "$BackendPrefix/foundation-provision.lock"
    $script:Fake.liveBytes = [IO.File]::ReadAllBytes([string]$Arguments[2])
    Add-Event "lock-create"
    return [ordered]@{ exitCode = 0; stdout = ""; stderr = "" }
  }
  throw "MOCK_UNEXPECTED_BOUNDED:$($Arguments -join '|')"
}
function Invoke-RequiredNative {
  param([string]$Executable, [string[]]$Arguments, [string]$Failure)
  if ($Arguments[0] -ceq "storage" -and $Arguments[1] -ceq "objects" -and $Arguments[2] -ceq "describe") {
    Add-Event "lock-metadata"
    $generation = if ($null -eq $script:Fake.metadataGeneration) {
      $script:Fake.liveGeneration
    } else { $script:Fake.metadataGeneration }
    $metadata = [ordered]@{ bucket = $TerraformStateBucket; name = $script:Fake.liveName; generation = $generation }
    return [ordered]@{ exitCode = 0; stdout = ($metadata | ConvertTo-Json -Compress); stderr = "" }
  }
  if ($Arguments[0] -ceq "storage" -and $Arguments[1] -ceq "cp" -and [string]$Arguments[2] -like "gs://*#*") {
    Add-Event "lock-readback"
    $expected = "$($script:Fake.liveObject)#$($script:Fake.liveGeneration)"
    if ([string]$Arguments[2] -cne $expected) { Stop-Safely "MOCK_LOCK_GENERATION_MISMATCH" }
    [byte[]]$bytes = @($script:Fake.liveBytes)
    if ($script:Fake.readbackMismatch) { $bytes[0] = $bytes[0] -bxor 1 }
    Write-BytesCreateNew -Path ([string]$Arguments[3]) -Bytes $bytes
    return [ordered]@{ exitCode = 0; stdout = ""; stderr = "" }
  }
  if ($Arguments[0] -ceq "storage" -and $Arguments[1] -ceq "rm") {
    if ($script:Fake.releaseFailure) { Add-Event "lock-release-failed"; Stop-Safely "FOUNDATION_PROVISION_LOCK_RELEASE_FAILED" }
    $expected = "$($script:Fake.liveObject)#$($script:Fake.liveGeneration)"
    if ([string]$Arguments[2] -cne $expected) { Stop-Safely "MOCK_UNQUALIFIED_OR_FOREIGN_RELEASE" }
    $script:Fake.lastRelease = [string]$Arguments[2]
    $script:Fake.liveObject = $null
    Add-Event "lock-release"
    return [ordered]@{ exitCode = 0; stdout = ""; stderr = "" }
  }
  throw "MOCK_UNEXPECTED_REQUIRED:$($Arguments -join '|')"
}

${extracted}

$tooling = [ordered]@{ gcloud = "fake-gcloud" }
$nonceA = (("a" * 64) -join "")
$nonceB = (("b" * 64) -join "")

Reset-Fake
$success = Invoke-WithFoundationProvisionLock -Tooling $tooling -LockFile (Join-Path $Root "s-lock.json") -LockReadbackFile (Join-Path $Root "s-readback.json") -Nonce $nonceA -Body {
    foreach ($event in @("plan", "apply", "output", "staging-verify", "final-promotion", "final-readback")) { Add-Event $event }
    return [ordered]@{ candidate = $true }
  }
$successOrder = $script:Fake.events -join ","
Assert-True ($successOrder -ceq "lock-create,lock-metadata,lock-readback,plan,apply,output,staging-verify,final-promotion,final-readback,lock-release") "success-order"
Assert-True ($success.provisionLock.object -ceq "gs://azylgo-test-terraform-state/azylgo/private-ai/gcp-cloud-run/foundation/v1/foundation-provision.lock#900719925474099312345") "large-generation-preserved"
Assert-True ($success.provisionLock.exactGenerationReleased -eq $true) "release-receipt"
Assert-True ((ConvertTo-Json $success -Compress) -notmatch $nonceA) "nonce-not-in-receipt"

Reset-Fake
$owned = Acquire-FoundationProvisionLock -Tooling $tooling -LockFile (Join-Path $Root "c1-lock.json") -LockReadbackFile (Join-Path $Root "c1-readback.json") -Nonce $nonceA
$script:BodyRan = $false
Assert-Code -Code "FOUNDATION_PROVISION_LOCK_CONFLICT" -Action {
  Invoke-WithFoundationProvisionLock -Tooling $tooling -LockFile (Join-Path $Root "c2-lock.json") -LockReadbackFile (Join-Path $Root "c2-readback.json") -Nonce $nonceB -Body {
      $script:BodyRan = $true
      return [ordered]@{ candidate = $true }
    }
}
Assert-True (-not $script:BodyRan) "conflict-body-ran"
Release-FoundationProvisionLock -Tooling $tooling -Lock $owned

Reset-Fake
$script:Fake.metadataGeneration = "900719925474099312346"
$script:BodyRan = $false
Assert-Code -Code "MOCK_LOCK_GENERATION_MISMATCH" -Action {
  Invoke-WithFoundationProvisionLock -Tooling $tooling -LockFile (Join-Path $Root "g-lock.json") -LockReadbackFile (Join-Path $Root "g-readback.json") -Nonce $nonceA -Body {
      $script:BodyRan = $true; return [ordered]@{ candidate = $true }
    }
}
Assert-True (-not $script:BodyRan) "wrong-generation-body-ran"

Reset-Fake
$script:Fake.readbackMismatch = $true
$script:BodyRan = $false
Assert-Code -Code "FOUNDATION_PROVISION_LOCK_READBACK_INVALID" -Action {
  Invoke-WithFoundationProvisionLock -Tooling $tooling -LockFile (Join-Path $Root "m-lock.json") -LockReadbackFile (Join-Path $Root "m-readback.json") -Nonce $nonceA -Body {
      $script:BodyRan = $true; return [ordered]@{ candidate = $true }
    }
}
Assert-True (-not $script:BodyRan) "mismatch-body-ran"

Reset-Fake
Assert-Code -Code "MOCK_BODY_FAILED" -Action {
  Invoke-WithFoundationProvisionLock -Tooling $tooling -LockFile (Join-Path $Root "b-lock.json") -LockReadbackFile (Join-Path $Root "b-readback.json") -Nonce $nonceA -Body {
      Add-Event "body-failure"; Stop-Safely "MOCK_BODY_FAILED"
    }
}
Assert-True ($script:Fake.lastRelease -ceq "gs://azylgo-test-terraform-state/azylgo/private-ai/gcp-cloud-run/foundation/v1/foundation-provision.lock#900719925474099312345") "body-failure-owned-release"

Reset-Fake
$script:Fake.releaseFailure = $true
Assert-Code -Code "FOUNDATION_PROVISION_LOCK_RELEASE_FAILED" -Action {
  Invoke-WithFoundationProvisionLock -Tooling $tooling -LockFile (Join-Path $Root "r-lock.json") -LockReadbackFile (Join-Path $Root "r-readback.json") -Nonce $nonceA -Body {
      return [ordered]@{ candidate = $true }
    }
}
Assert-True (($script:Fake.events -contains "lock-release-failed") -and $null -ne $script:Fake.liveObject) "release-failure-not-blocked"

Reset-Fake
$candidate = $false
$candidateFalse = Invoke-WithFoundationProvisionLock -Tooling $tooling -LockFile (Join-Path $Root "f-lock.json") -LockReadbackFile (Join-Path $Root "f-readback.json") -Nonce $nonceA -Body {
    Add-Event "plan"; Add-Event "apply"
    if ($candidate) { Add-Event "staging"; Add-Event "final" }
    return [ordered]@{ candidate = $candidate }
  }
Assert-True (-not ($script:Fake.events -contains "staging") -and -not ($script:Fake.events -contains "final")) "candidate-false-published"
Assert-True ($candidateFalse.provisionLock.exactGenerationReleased -eq $true) "candidate-false-lock-release"

Write-Output "LOCK_HARNESS_OK"
`;
  try {
    await writeFile(harnessPath, harness, "utf8");
    const result = spawnSync("pwsh", ["-NoLogo", "-NoProfile", "-NonInteractive", "-File", harnessPath, directory], {
      encoding: "utf8",
      timeout: 30_000,
      windowsHide: true,
      maxBuffer: 2_000_000,
    });
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
    assert.match(result.stdout, /LOCK_HARNESS_OK/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("Terraform plan secret scanner permits only paired null secret_data with exact true sensitivity markers", async () => {
  const wrapper = await source("bootstrap-foundation.ps1");
  const directory = await mkdtemp(join(tmpdir(), "azylgo-secret-plan-scanner-"));
  const harnessPath = join(directory, "secret-plan-scanner-harness.ps1");
  const harness = `
Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

${powerShellFunction(wrapper, "Stop-Safely")}
${powerShellFunction(wrapper, "Assert-NoSecretPayloadFields")}
${powerShellFunction(wrapper, "Get-ExactJsonProperty")}
${powerShellFunction(wrapper, "Assert-NoTerraformSecretValuePair")}
${powerShellFunction(wrapper, "Assert-NoTerraformPlanSecretPayloadFields")}

function Assert-PlanAccepted {
  param(
    [Parameter(Mandatory = $true)][string]$Json,
    [Parameter(Mandatory = $true)][string]$Name
  )
  try {
    Assert-NoTerraformPlanSecretPayloadFields ($Json | ConvertFrom-Json -Depth 100)
  }
  catch {
    throw "expected-safe-plan-rejected:$($Name):$($_.Exception.Message)"
  }
}

function Assert-PlanRejected {
  param([Parameter(Mandatory = $true)][string]$Json)
  $rejected = $false
  try {
    Assert-NoTerraformPlanSecretPayloadFields ($Json | ConvertFrom-Json -Depth 100)
  }
  catch {
    $rejected = $_.Exception.Message -ceq "FOUNDATION_TERRAFORM_PLAN_SECRET_PAYLOAD_FIELD"
  }
  if (-not $rejected) { throw "unsafe-plan-not-rejected:$Json" }
}

function Assert-StrictRejected {
  param([Parameter(Mandatory = $true)][string]$Json)
  $rejected = $false
  try {
    Assert-NoSecretPayloadFields ($Json | ConvertFrom-Json -Depth 100)
  }
  catch {
    $rejected = $_.Exception.Message -ceq "FOUNDATION_TERRAFORM_PLAN_SECRET_PAYLOAD_FIELD"
  }
  if (-not $rejected) { throw "strict-scanner-bypass:$Json" }
}

Assert-PlanAccepted '{"planned_values":{"root_module":{"resources":[{"values":{"secret_data":null},"sensitive_values":{"secret_data":true}}]}}}' "root-resource"
Assert-PlanAccepted '{"planned_values":{"root_module":{"child_modules":[{"resources":[{"values":{"secret_data":null},"sensitive_values":{"secret_data":true}}]}]}}}' "child-module"
Assert-PlanAccepted '{"resource_changes":[{"change":{"before":{"secret_data":null},"before_sensitive":{"secret_data":true},"after":{"nested":{"secret_data":null}},"after_sensitive":{"nested":{"secret_data":true}}}}]}' "change-pairs"
Assert-PlanAccepted '{"prior_state":{"values":{"root_module":{"resources":[{"values":{"blocks":[{"secret_data":null}]} ,"sensitive_values":{"blocks":[{"secret_data":true}]}}]}}}}' "nested-array"

foreach ($actual in @('"payload"', '""', 'false', '0', '{}', '[]')) {
  Assert-PlanRejected ('{"values":{"secret_data":__ACTUAL__},"sensitive_values":{"secret_data":true}}' -replace '__ACTUAL__', $actual)
}
Assert-PlanRejected '{"values":{"secret_data":null}}'
Assert-PlanRejected '{"sensitive_values":{"secret_data":true}}'
Assert-PlanRejected '{"values":{"secret_data":null},"sensitive_values":{"secret_data":false}}'
Assert-PlanRejected '{"values":{"secret_data":null},"sensitive_values":{"secret_data":null}}'
Assert-PlanRejected '{"values":{"secret_data":null},"sensitive_values":{"secret_data":"true"}}'
Assert-PlanRejected '{"values":{"secret_data":null},"sensitive_values":{"secret_data":1}}'
Assert-PlanRejected '{"values":{"secret_data":null},"sensitive_values":{"secret_data":{}}}'
Assert-PlanRejected '{"values":{"Secret_Data":null},"sensitive_values":{"Secret_Data":true}}'
Assert-PlanRejected '{"values":{"SECRET_DATA":null},"sensitive_values":{"SECRET_DATA":true}}'
Assert-PlanRejected '{"values":{"secret_payload":null},"sensitive_values":{"secret_payload":true}}'
Assert-PlanRejected '{"values":{"private_key_data":null},"sensitive_values":{"private_key_data":true}}'
Assert-PlanRejected '{"values":{"credentials_json":null},"sensitive_values":{"credentials_json":true}}'
Assert-PlanRejected '{"values":{"access_token":null},"sensitive_values":{"access_token":true}}'
Assert-PlanRejected '{"arbitrary":{"secret_data":null}}'
Assert-PlanRejected '{"values":{"blocks":[{"secret_data":null},{}]},"sensitive_values":{"blocks":[{}, {"secret_data":true}]}}'
Assert-PlanRejected '{"after_unknown":{"secret_data":true}}'
Assert-StrictRejected '{"secret_data":null}'
Assert-StrictRejected '{"sensitive_values":{"secret_data":true}}'
Write-Output "SECRET_PLAN_SCANNER_HARNESS_OK"
`;

  try {
    await writeFile(harnessPath, harness, "utf8");
    const result = spawnSync("pwsh", ["-NoLogo", "-NoProfile", "-NonInteractive", "-File", harnessPath], {
      encoding: "utf8",
      timeout: 30_000,
      windowsHide: true,
      maxBuffer: 2_000_000,
    });
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
    assert.match(result.stdout, /SECRET_PLAN_SCANNER_HARNESS_OK/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("candidate provision publishes one canonical same-plan launch descriptor create-only and verifies exact readback", async () => {
  const wrapper = await source("bootstrap-foundation.ps1");
  const validatorStart = wrapper.indexOf("function Get-ValidatedRuntimeEvidenceJobContract");
  const publishStart = wrapper.indexOf("function Publish-RuntimeEvidenceLaunchDescriptor");
  const reuseStart = wrapper.indexOf("function Reuse-RuntimeEvidenceLaunchDescriptor");
  const provisionStart = wrapper.indexOf("function Invoke-TerraformFoundationProvision");
  const mainStart = wrapper.indexOf("\ntry {", provisionStart);
  assert.ok(validatorStart >= 0 && publishStart > validatorStart && reuseStart > publishStart
    && provisionStart > reuseStart && mainStart > provisionStart);
  const validator = wrapper.slice(validatorStart, publishStart);
  const publisher = wrapper.slice(publishStart, reuseStart);
  const provision = wrapper.slice(provisionStart, mainStart);

  const applyIndex = provision.indexOf('"-chdir=$ModulePath", "apply"');
  const tokenBindingIndex = provision.indexOf("$env:GOOGLE_OAUTH_ACCESS_TOKEN = $accessToken");
  const rehashIndex = provision.indexOf("$postApplyPlanSha256 = (Get-FileHash -LiteralPath $planFile");
  const reuseIndex = provision.indexOf("Reuse-RuntimeEvidenceLaunchDescriptor");
  const publishIndex = provision.indexOf("Publish-RuntimeEvidenceLaunchDescriptor");
  const descriptorDeleteIndex = provision.indexOf("Remove-PrivateTempFile $launchDescriptorFile");
  const stagingReadbackDeleteIndex = provision.indexOf("Remove-PrivateTempFile $launchStagingReadbackFile");
  const finalReadbackDeleteIndex = provision.indexOf("Remove-PrivateTempFile $launchFinalReadbackFile");
  const backendDeleteIndex = provision.indexOf("Remove-PrivateTempFile $backendFile");
  const planDeleteIndex = provision.indexOf("Remove-PrivateTempFile $planFile");
  const dataDeleteIndex = provision.indexOf("Remove-PrivateTempDirectory $terraformDataDirectory");
  assert.ok(tokenBindingIndex < reuseIndex && reuseIndex < applyIndex
    && applyIndex < rehashIndex && rehashIndex < publishIndex);
  assert.ok(publishIndex < descriptorDeleteIndex && descriptorDeleteIndex < stagingReadbackDeleteIndex
    && stagingReadbackDeleteIndex < finalReadbackDeleteIndex && finalReadbackDeleteIndex < backendDeleteIndex
    && backendDeleteIndex < planDeleteIndex && planDeleteIndex < dataDeleteIndex);
  assert.match(provision, /\$postApplyPlanSha256 -cne \[string\]\$summary\.sha256/);
  assert.match(provision, /if \(-not \$isActivation -and -not \$isCandidateRotation -and[\s\S]*?\$summary\.provisionConnectorCandidate -eq \$true\) \{[\s\S]*?Reuse-RuntimeEvidenceLaunchDescriptor[\s\S]*?\}[\s\S]*?"apply"/);
  assert.match(provision, /elseif \(\$null -ne \$reusedLaunchDescriptor\) \{[\s\S]*?launchDescriptor["\]]+\s*= \$reusedLaunchDescriptor[\s\S]*?\}\s*elseif \(\$summary\.provisionRuntimeCandidate -eq \$true\) \{[\s\S]*?Publish-RuntimeEvidenceLaunchDescriptor/);
  assert.match(provision, /else \{[\s\S]*?verifiedStagingObject\s*= \$null[\s\S]*?object\s*= \$null[\s\S]*?stagingReadbackVerified\s*= \$false/);

  const outputIndex = validator.indexOf('"-chdir=$ModulePath", "output", "-json", "runtime_evidence_job_contract"');
  const writeIndex = publisher.indexOf("Write-NewCanonicalLaunchDescriptor");
  const stagingUploadIndex = publisher.indexOf('"storage", "cp", $LaunchDescriptorFile, $stagingObject');
  const stagingMetadataIndex = publisher.indexOf('"storage", "objects", "describe", $stagingObject');
  const stagingReadbackIndex = publisher.indexOf('"storage", "cp", $verifiedStagingObject, $StagingReadbackFile');
  const promotionIndex = publisher.indexOf('"storage", "cp", $verifiedStagingObject, $expectedLaunchObject');
  const finalMetadataIndex = publisher.indexOf('"storage", "objects", "describe", $expectedLaunchObject');
  const finalReadbackIndex = publisher.indexOf('"storage", "cp", $generationQualifiedLaunchObject, $FinalReadbackFile');
  assert.ok(outputIndex >= 0 && writeIndex >= 0 && writeIndex < stagingUploadIndex
    && stagingUploadIndex < stagingMetadataIndex && stagingMetadataIndex < stagingReadbackIndex
    && stagingReadbackIndex < promotionIndex && promotionIndex < finalMetadataIndex
    && finalMetadataIndex < finalReadbackIndex);
  assert.match(publisher, /"--if-generation-match=0", "--content-type=application\/json", "--quiet"/);
  assert.match(publisher, /runtime-evidence-launch\/\$\(\$Summary\.runtimeImageSourceSha\)\/staging\/\$\(\$Summary\.sha256\)\.json/);
  assert.match(publisher, /-not \(\$stagingGenerationProperty\.Value -is \[string\]\)/);
  assert.match(publisher, /\$verifiedStagingObject = "\$stagingObject#\$stagingGeneration"/);
  assert.match(publisher, /"storage", "cp", \$verifiedStagingObject, \$StagingReadbackFile, "--no-clobber", "--quiet"/);
  assert.match(publisher, /"storage", "cp", \$verifiedStagingObject, \$expectedLaunchObject,\s*"--if-generation-match=0", "--quiet"/);
  assert.match(publisher, /-not \(\$finalGenerationProperty\.Value -is \[string\]\)/);
  assert.match(publisher, /\$generationQualifiedLaunchObject = "\$expectedLaunchObject#\$finalGeneration"/);
  assert.match(publisher, /"storage", "cp", \$generationQualifiedLaunchObject, \$FinalReadbackFile, "--no-clobber", "--quiet"/);
  assert.match(publisher, /ToBase64String\(\$descriptorBytes\) -cne \[Convert\]::ToBase64String\(\$stagingReadbackBytes\)/);
  assert.match(publisher, /ToBase64String\(\$stagingReadbackBytes\) -cne \[Convert\]::ToBase64String\(\$finalReadbackBytes\)/);
  assert.match(publisher, /\$stagingReadbackSha256 -cne \$descriptorBytesSha256/);
  assert.match(publisher, /\$finalReadbackSha256 -cne \$descriptorBytesSha256/);

  const keyBlock = validator.match(/\$expectedContractKeys = @\(([\s\S]*?)\r?\n  \)/);
  assert.ok(keyBlock);
  assert.deepEqual([...keyBlock[1].matchAll(/"([A-Za-z0-9]+)"/g)].map((match) => match[1]), [
    "projectId", "region", "sourceSha", "jobName", "serviceAccount", "policySha256",
    "taskCount", "parallelism", "maxRetries", "externalTimeoutSeconds", "internalDeadlineSeconds",
    "candidatePhaseOnly", "executionAuthorityActive", "executionOverridesAllowed",
    "inertAfterActivation", "launchDescriptorObject", "launchDescriptorPublisher",
    "gatewayService", "candidateManifest", "candidateProfile", "phaseB", "outputObject",
    "casBucket", "privateOrigin", "container", "hmacSecret", "network", "stageCandidateReceipt",
  ]);
  assert.match(validator, /\$actualContractKeys\.Count -ne \$expectedContractKeys\.Count/);
  assert.match(validator, /\$actualContractKeySet -cne \$expectedContractKeySet/);
  assert.match(validator, /\$expectedServiceAccount = "azylgo-ai-runtime-evidence@\$ProjectId\.iam\.gserviceaccount\.com"/);
  assert.match(validator, /serviceAccount -is \[string\][\s\S]*?serviceAccount -cne \$expectedServiceAccount/);
  for (const [field, value] of [
    ["taskCount", 1], ["parallelism", 1], ["maxRetries", 0],
    ["externalTimeoutSeconds", 2700], ["internalDeadlineSeconds", 2400],
  ]) {
    assert.match(validator, new RegExp(`${field} -is \\[int\\][\\s\\S]*?${field} -is \\[long\\]`));
    assert.match(validator, new RegExp(`\\[int64\\]\\$contract\\.${field} -ne ${value}`));
  }
  assert.match(validator, /launchDescriptorPublisher -cne "foundation-bootstrap-same-plan-principal-v1"/);
  assert.match(validator, /executionOverridesAllowed -ne \$false/);
  assert.match(validator, /candidatePhaseOnly -ne \$true/);
  assert.match(validator, /executionAuthorityActive -ne \$true/);
  assert.match(validator, /inertAfterActivation -ne \$false/);

  assert.match(wrapper, /\$descriptor = \[ordered\]@\{\s*jobName[\s\S]*?jobPolicySha256[\s\S]*?projectId[\s\S]*?region[\s\S]*?schemaVersion[\s\S]*?sourceSha[\s\S]*?terraform/);
  assert.match(wrapper, /terraform\s*= \[ordered\]@\{\s*activateRuntime[\s\S]*?provisionResources[\s\S]*?provisionRuntimeCandidate[\s\S]*?savedPlanApplied[\s\S]*?savedPlanSha256/);
  assert.match(wrapper, /\[Text\.UTF8Encoding\]::new\(\$false\)\.GetBytes\(\$serialized \+ "`n"\)/);
  assert.match(wrapper, /\[IO\.FileMode\]::CreateNew/);
  assert.match(wrapper, /launchDescriptorPublished\s*= \[bool\]\$TerraformPlan\.launchDescriptor\.published/);
  assert.match(wrapper, /launchDescriptorReused\s*= \[bool\]\$TerraformPlan\.launchDescriptor\.reused/);
  assert.match(wrapper, /verifiedStagingObject\s*= \$TerraformPlan\.launchDescriptor\.verifiedStagingObject/);
  assert.match(wrapper, /stagingReadbackVerified\s*= \[bool\]\$TerraformPlan\.launchDescriptor\.stagingReadbackVerified/);
  assert.match(publisher, /azylgo\.private-ai\.runtime-evidence-job-contract-receipt\.v1/);
  assert.match(publisher, /runtime-candidates\/\$\(\$Summary\.runtimeImageSourceSha\)\/\$\(\$contract\.policySha256\)\/runtime-evidence-job-contract\.json/);
  assert.match(publisher, /stageCandidateReceipt\s+=\s+\$contract\.stageCandidateReceipt/);
  assert.match(publisher, /launchDescriptor = \[ordered\]@\{\s*object\s+=\s+\$generationQualifiedLaunchObject\s*rawSha256\s+=\s+\$descriptorBytesSha256/);
  assert.match(publisher, /"--if-generation-match=0", "--content-type=application\/json", "--quiet"/);
  assert.match(publisher, /\$qualifiedJobContractObject = "\$jobContractObject#\$jobContractGeneration"/);
  assert.match(wrapper, /jobContract = \[ordered\]@\{[\s\S]*?rawSha256/);
  assert.doesNotMatch(wrapper, /descriptorPayload|launchDescriptorContent|rawLaunchDescriptor|accessToken\s*=\s*\$TerraformPlan/i);
  assert.equal((wrapper.match(/"storage", "rm"/g) ?? []).length, 1);
  assert.doesNotMatch(wrapper, /"storage", "objects", "delete"|"storage", "rm", \$(?:stagingObject|verifiedStagingObject|expectedLaunchObject|generationQualifiedLaunchObject)/i);
  assert.doesNotMatch(wrapper, /gcloud[^\r\n]*(?:run jobs|jobs run)|"run", "jobs"|"jobs", "execute"/i);
});

test("candidate rotation publishes a fresh launch only after apply while ordinary connector follow-up remains reuse-only", async () => {
  const wrapper = await source("bootstrap-foundation.ps1");
  const provision = powerShellFunction(wrapper, "Invoke-TerraformFoundationProvision");
  const publisher = powerShellFunction(wrapper, "Publish-RuntimeEvidenceLaunchDescriptor");
  const reuseIndex = provision.indexOf("Reuse-RuntimeEvidenceLaunchDescriptor");
  const applyIndex = provision.indexOf('"-chdir=$ModulePath", "apply"');
  const publishIndex = provision.indexOf("Publish-RuntimeEvidenceLaunchDescriptor");
  assert.match(provision, /\$isCandidateRotation = \$Mode -ceq "CandidateRotation"/);
  assert.match(provision, /if \(-not \$isActivation -and -not \$isCandidateRotation -and[\s\S]*?Reuse-RuntimeEvidenceLaunchDescriptor/);
  assert.ok(reuseIndex >= 0 && reuseIndex < applyIndex && applyIndex < publishIndex);
  assert.ok(provision.indexOf("$postApplyPlanSha256", applyIndex) < publishIndex);

  const sourceSha = "1".repeat(40);
  const nextSha = "2".repeat(40);
  const command = `
Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"
function Stop-Safely { param([string]$Code) throw [InvalidOperationException]::new($Code) }
function Get-ValidatedRuntimeEvidenceJobContract { param($Tooling, $Summary) throw "PUBLISH_GUARD_PASSED" }
${publisher}
$valid = [pscustomobject]@{
  provisionConnectorCandidate = $true
  mode = "CandidateRotation"
  activateRuntime = $false
  rotateFromSourceSha = "${sourceSha}"
  runtimeImageSourceSha = "${nextSha}"
  changes = [pscustomobject]@{
    runtimeCandidateRotated = 6
    connectorCandidateUnchanged = 2
    sourceBoundIamRotation = 11
  }
}
try { Publish-RuntimeEvidenceLaunchDescriptor -Tooling @{} -Summary $valid -LaunchDescriptorFile x -StagingReadbackFile x -FinalReadbackFile x -JobContractFile x -JobContractReadbackFile x }
catch { if ($_.Exception.Message -cne "PUBLISH_GUARD_PASSED") { throw } }
$ordinary = $valid.PSObject.Copy()
$ordinary.mode = "Foundation"
try {
  Publish-RuntimeEvidenceLaunchDescriptor -Tooling @{} -Summary $ordinary -LaunchDescriptorFile x -StagingReadbackFile x -FinalReadbackFile x -JobContractFile x -JobContractReadbackFile x
  throw "ASSERT:ordinary-connector-published"
}
catch {
  if ($_.Exception.Message -cne "FOUNDATION_LAUNCH_DESCRIPTOR_REPUBLISH_REFUSED") { throw }
}
Write-Output "ROTATION_PUBLISH_GUARD_OK"
`;
  const result = spawnSync("pwsh", ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", command], {
    encoding: "utf8",
    timeout: 30_000,
    windowsHide: true,
    maxBuffer: 2_000_000,
  });
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.match(result.stdout, /ROTATION_PUBLISH_GUARD_OK/);
});

test("connector follow-up reuses the generation-bound Gate-A launch and job contract before apply", async () => {
  const wrapper = await source("bootstrap-foundation.ps1");
  const validator = powerShellFunction(wrapper, "Get-ValidatedRuntimeEvidenceJobContract");
  const publisher = powerShellFunction(wrapper, "Publish-RuntimeEvidenceLaunchDescriptor");
  const reuse = powerShellFunction(wrapper, "Reuse-RuntimeEvidenceLaunchDescriptor");
  const provision = powerShellFunction(wrapper, "Invoke-TerraformFoundationProvision");

  assert.match(publisher, /\$rotationPublishAllowed = \$Summary\.provisionConnectorCandidate -eq \$true[\s\S]*?CandidateRotation[\s\S]*?connectorCandidateUnchanged -eq 2[\s\S]*?FOUNDATION_LAUNCH_DESCRIPTOR_REPUBLISH_REFUSED/);
  assert.match(validator, /\$Summary\.changes\.phaseBReleaseReaderMigration/);
  assert.doesNotMatch(validator, /\$counts\.phaseBReleaseReaderMigration/);
  assert.match(wrapper, /runtimeCandidateUnchanged\s*= 0/);
  assert.match(wrapper, /\$actions\.Count -eq 1 -and \[string\]\$actions\[0\] -ceq "no-op"/);
  assert.match(wrapper, /FOUNDATION_CONNECTOR_REQUIRES_UNCHANGED_RUNTIME_CANDIDATE/);

  const reuseIndex = provision.indexOf("Reuse-RuntimeEvidenceLaunchDescriptor");
  const applyIndex = provision.indexOf('"-chdir=$ModulePath", "apply"');
  const publishIndex = provision.indexOf("Publish-RuntimeEvidenceLaunchDescriptor");
  assert.ok(reuseIndex >= 0 && reuseIndex < applyIndex && applyIndex < publishIndex);
  assert.match(reuse, /"storage", "objects", "describe", \$expectedLaunchObject/);
  assert.match(reuse, /\$qualifiedLaunchObject = "\$expectedLaunchObject#/);
  assert.match(reuse, /"storage", "cp", \$qualifiedLaunchObject, \$FinalReadbackFile, "--no-clobber"/);
  assert.match(reuse, /"storage", "objects", "describe", \$jobContractObject/);
  assert.match(reuse, /\$qualifiedJobContractObject = "\$jobContractObject#/);
  assert.match(reuse, /"storage", "cp", \$qualifiedJobContractObject, \$JobContractReadbackFile, "--no-clobber"/);
  assert.doesNotMatch(reuse, /--if-generation-match|--content-type/);
  assert.doesNotMatch(reuse, /"storage", "cp", \$(?:LaunchDescriptorFile|JobContractFile|verifiedStagingObject)/);

  assert.match(reuse, /\$gateASavedPlanSha256 = \[string\]\$launch\.terraform\.savedPlanSha256/);
  assert.match(reuse, /\$gateASavedPlanSha256 -ceq \[string\]\$Summary\.sha256/);
  assert.match(reuse, /jobPolicySha256 = \[string\]\$contract\.policySha256/);
  assert.match(reuse, /savedPlanSha256\s*= \$gateASavedPlanSha256[\s\S]*?job\s*= \$contract/);
  assert.match(reuse, /object\s*= \$qualifiedLaunchObject\s*rawSha256\s*= \$launchBytesSha256/);
  assert.match(reuse, /ToBase64String\(\$launchBytes\)[\s\S]*?ToBase64String\(\$expectedLaunchBytes\)/);
  assert.match(reuse, /ToBase64String\(\$jobContractBytes\)[\s\S]*?ToBase64String\(\$expectedJobContractBytes\)/);
  assert.match(reuse, /published\s*= \$false\s*reused\s*= \$true/);
  assert.match(reuse, /readbackVerified\s*= \$true[\s\S]*?jobContract = \[ordered\]@\{[\s\S]*?reused\s*= \$true/);
});

test("connector reuse executable harness accepts exact Gate-A bytes and rejects drift without writes", async () => {
  const wrapper = await source("bootstrap-foundation.ps1");
  const sourceSha = "a".repeat(40);
  const connectorPlanSha = "b".repeat(64);
  const gateAPlanSha = "c".repeat(64);
  const policySha = "d".repeat(64);
  const projectId = "azylgo-private-ai-20260831";
  const manifestBucket = `${projectId}-runtime-manifest-eu`;
  const launchBucket = `${projectId}-runtime-evidence-launch-eu`;
  const launchName = `runtime-evidence-launch/${sourceSha}/launch.json`;
  const launchObject = `gs://${launchBucket}/${launchName}`;
  const qualifiedLaunchObject = `${launchObject}#123`;
  const jobContractName = `runtime-candidates/${sourceSha}/${policySha}/runtime-evidence-job-contract.json`;
  const jobContractObject = `gs://${manifestBucket}/${jobContractName}`;
  const qualifiedJobContractObject = `${jobContractObject}#456`;
  const candidateManifestSha = "f".repeat(64);
  const candidateProfileSha = "1".repeat(64);
  const contract = {
    projectId,
    region: "europe-west4",
    sourceSha,
    jobName: "azylgo-private-ai-runtime-evidence",
    serviceAccount: `azylgo-ai-runtime-evidence@${projectId}.iam.gserviceaccount.com`,
    policySha256: policySha,
    taskCount: 1,
    parallelism: 1,
    maxRetries: 0,
    externalTimeoutSeconds: 2700,
    internalDeadlineSeconds: 2400,
    candidatePhaseOnly: true,
    executionAuthorityActive: true,
    executionOverridesAllowed: false,
    inertAfterActivation: false,
    launchDescriptorObject: launchObject,
    launchDescriptorPublisher: "foundation-bootstrap-same-plan-principal-v1",
    gatewayService: "azylgo-private-ai-gateway",
    candidateManifest: {
      object: `gs://${manifestBucket}/runtime-candidates/${sourceSha}/${candidateManifestSha}/model-manifest.json`,
      baseCanonicalSha256: "e".repeat(64),
      generatedCanonicalSha256: candidateManifestSha,
    },
    candidateProfile: {
      object: `gs://${manifestBucket}/runtime-candidates/${sourceSha}/${candidateProfileSha}/profile.release.json`,
      canonicalSha256: candidateProfileSha,
    },
    phaseB: {
      object: `gs://${projectId}-release-evidence-eu/private-ai/phase-b.json#21`,
      sha256: "2".repeat(64),
    },
    outputObject: `gs://${projectId}-release-evidence-eu/runtime-evidence/${sourceSha}/evidence.json`,
    casBucket: "azylgo-private-ai-runtime-state-eu",
    privateOrigin: "https://private-ai-origin.azylgo.pl:8443",
    container: {
      name: "runtime-evidence",
      image: `europe-west4-docker.pkg.dev/${projectId}/runtime/image@sha256:${"4".repeat(64)}`,
      command: ["node"],
      args: ["src/runtime-evidence-probe.mjs"],
      cpu: "1",
      memory: "1Gi",
    },
    hmacSecret: {
      secretId: "azylgo-private-ai-tunnel-hmac",
      version: "7",
      mountPath: "/runtime-secrets",
      filePath: "/runtime-secrets/tunnel_hmac_secret",
      fileMode: 256,
    },
    network: {
      egress: "ALL_TRAFFIC",
      network: "azylgo-ai-cloud-run-private",
      subnetwork: "azylgo-ai-run-runtime-eu",
      tags: ["azylgo-ai-runtime", "azylgo-ai-runtime-evidence"],
    },
    stageCandidateReceipt: {
      object: `gs://${manifestBucket}/runtime-candidates/${sourceSha}/${"5".repeat(64)}/stage-candidate-receipt.json#8`,
      sha256: "3".repeat(64),
    },
  };
  const launch = {
    jobName: contract.jobName,
    jobPolicySha256: policySha,
    projectId,
    region: "europe-west4",
    schemaVersion: "azylgo.private-ai.runtime-evidence-launch.v1",
    sourceSha,
    terraform: {
      activateRuntime: false,
      provisionResources: true,
      provisionRuntimeCandidate: true,
      savedPlanApplied: true,
      savedPlanSha256: gateAPlanSha,
    },
  };
  const launchBytes = `${JSON.stringify(launch)}\n`;
  const launchSha = createHash("sha256").update(launchBytes).digest("hex");
  const jobContract = {
    schemaVersion: "azylgo.private-ai.runtime-evidence-job-contract-receipt.v1",
    status: "verified",
    sourceSha,
    activationAllowedByThisRecordAlone: false,
    stageCandidateReceipt: contract.stageCandidateReceipt,
    terraform: {
      savedPlanSha256: gateAPlanSha,
      savedPlanApplied: true,
      provisionResources: true,
      provisionRuntimeCandidate: true,
      activateRuntime: false,
    },
    launchDescriptor: { object: qualifiedLaunchObject, rawSha256: launchSha },
    job: contract,
    contentFree: true,
  };
  const jobContractBytes = `${JSON.stringify(jobContract)}\n`;
  const jobContractSha = createHash("sha256").update(jobContractBytes).digest("hex");
  const tamperedJobContract = {
    ...jobContract,
    launchDescriptor: { ...jobContract.launchDescriptor, rawSha256: "6".repeat(64) },
  };

  const directory = await mkdtemp(join(tmpdir(), "azylgo-connector-reuse-"));
  const harnessPath = join(directory, "reuse-harness.ps1");
  await writeFile(join(directory, "contract.json"), JSON.stringify(contract), "utf8");
  await writeFile(join(directory, "launch.json"), launchBytes, "utf8");
  await writeFile(join(directory, "job-contract.json"), jobContractBytes, "utf8");
  await writeFile(join(directory, "job-contract-tampered.json"), `${JSON.stringify(tamperedJobContract)}\n`, "utf8");

  const harness = `
param([Parameter(Mandatory = $true)][string]$Root)
Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"
$ProjectId = "${projectId}"
$Region = "europe-west4"
$ModulePath = $Root
$ContractPath = Join-Path $Root "contract.json"
$LaunchFixturePath = Join-Path $Root "launch.json"
$script:JobFixturePath = Join-Path $Root "job-contract.json"
$script:Calls = @()

${powerShellFunction(wrapper, "Stop-Safely")}
${powerShellFunction(wrapper, "ConvertTo-CompactJson")}
${powerShellFunction(wrapper, "ConvertFrom-ExactJson")}
${powerShellFunction(wrapper, "Assert-NoSecretPayloadFields")}

function Invoke-RequiredNative {
  param(
    [Parameter(Mandatory = $true)][string]$Executable,
    [Parameter(Mandatory = $true)][object[]]$Arguments,
    [Parameter(Mandatory = $true)][string]$Failure
  )
  $script:Calls += ,@($Arguments)
  if ($Executable -ceq "terraform" -and $Arguments.Count -eq 4 -and
      [string]$Arguments[0] -ceq "-chdir=$ModulePath" -and
      [string]$Arguments[1] -ceq "output" -and [string]$Arguments[2] -ceq "-json" -and
      [string]$Arguments[3] -ceq "runtime_evidence_job_contract") {
    return [pscustomobject]@{ stdout = [IO.File]::ReadAllText($ContractPath) }
  }
  if ($Executable -ceq "gcloud" -and $Arguments.Count -eq 7 -and
      [string]$Arguments[0] -ceq "storage" -and [string]$Arguments[1] -ceq "objects" -and
      [string]$Arguments[2] -ceq "describe") {
    if ([string]$Arguments[3] -ceq "${launchObject}") {
      return [pscustomobject]@{ stdout = '{"generation":"123","bucket":"${launchBucket}","name":"${launchName}"}' }
    }
    if ([string]$Arguments[3] -ceq "${jobContractObject}") {
      return [pscustomobject]@{ stdout = '{"generation":"456","bucket":"${manifestBucket}","name":"${jobContractName}"}' }
    }
  }
  if ($Executable -ceq "gcloud" -and $Arguments.Count -eq 6 -and
      [string]$Arguments[0] -ceq "storage" -and [string]$Arguments[1] -ceq "cp") {
    if ([string]$Arguments[2] -ceq "${qualifiedLaunchObject}") {
      Copy-Item -LiteralPath $LaunchFixturePath -Destination ([string]$Arguments[3])
      return [pscustomobject]@{ stdout = "" }
    }
    if ([string]$Arguments[2] -ceq "${qualifiedJobContractObject}") {
      Copy-Item -LiteralPath $script:JobFixturePath -Destination ([string]$Arguments[3])
      return [pscustomobject]@{ stdout = "" }
    }
  }
  Stop-Safely $Failure
}

${powerShellFunction(wrapper, "Get-ValidatedRuntimeEvidenceJobContract")}
${powerShellFunction(wrapper, "Reuse-RuntimeEvidenceLaunchDescriptor")}

function Assert-True {
  param([bool]$Condition, [string]$Message)
  if (-not $Condition) { throw $Message }
}

$tooling = [pscustomobject]@{ terraform = "terraform"; gcloud = "gcloud" }
$summary = [pscustomobject]@{
  sha256 = "${connectorPlanSha}"
  provisionRuntimeCandidate = $true
  provisionConnectorCandidate = $true
  activateRuntime = $false
  runtimeImageSourceSha = "${sourceSha}"
  runtimeStateBucket = "azylgo-private-ai-runtime-state-eu"
  changes = [pscustomobject]@{
    runtimeCandidateExisting = 1
    runtimeCandidateUnchanged = 1
    connectorCandidateExisting = 0
    phaseBReleaseReaderMigration = 0
  }
}
$result = Reuse-RuntimeEvidenceLaunchDescriptor -Tooling $tooling -Summary $summary -FinalReadbackFile (Join-Path $Root "readback-launch.json") -JobContractReadbackFile (Join-Path $Root "readback-job.json")
Assert-True ($result.reused -eq $true -and $result.published -eq $false) "reuse-result-flags"
Assert-True ([string]$result.savedPlanSha256 -ceq "${gateAPlanSha}") "gate-a-plan-not-preserved"
Assert-True ([string]$result.object -ceq "${qualifiedLaunchObject}") "launch-generation-not-pinned"
Assert-True ([string]$result.descriptorBytesSha256 -ceq "${launchSha}") "launch-hash-mismatch"
Assert-True ([string]$result.jobContract.object -ceq "${qualifiedJobContractObject}") "job-generation-not-pinned"
Assert-True ([string]$result.jobContract.rawSha256 -ceq "${jobContractSha}") "job-hash-mismatch"
foreach ($call in $script:Calls) {
  Assert-True (-not ($call -contains "--if-generation-match=0")) "create-only-call-during-reuse"
  if ($call.Count -ge 4 -and [string]$call[0] -ceq "storage" -and [string]$call[1] -ceq "cp") {
    Assert-True ([string]$call[2] -cmatch '^gs://.+#[1-9][0-9]*$') "reuse-cp-source-not-generation-qualified"
    Assert-True ([string]$call[3] -cnotmatch '^gs://') "reuse-uploaded-cloud-object"
  }
}

$script:JobFixturePath = Join-Path $Root "job-contract-tampered.json"
$tamperRejected = $false
try {
  Reuse-RuntimeEvidenceLaunchDescriptor -Tooling $tooling -Summary $summary -FinalReadbackFile (Join-Path $Root "tampered-readback-launch.json") -JobContractReadbackFile (Join-Path $Root "tampered-readback-job.json") | Out-Null
}
catch {
  $tamperRejected = $_.Exception.Message -ceq "FOUNDATION_RUNTIME_EVIDENCE_JOB_CONTRACT_REUSE_READBACK_MISMATCH"
}
Assert-True $tamperRejected "tampered-job-contract-accepted"

$summary.changes.runtimeCandidateUnchanged = 0
$callsBeforeInvalidPlan = $script:Calls.Count
$invalidPlanRejected = $false
try {
  Reuse-RuntimeEvidenceLaunchDescriptor -Tooling $tooling -Summary $summary -FinalReadbackFile (Join-Path $Root "invalid-plan-launch.json") -JobContractReadbackFile (Join-Path $Root "invalid-plan-job.json") | Out-Null
}
catch {
  $invalidPlanRejected = $_.Exception.Message -ceq "FOUNDATION_LAUNCH_DESCRIPTOR_REUSE_PLAN_INVALID"
}
Assert-True $invalidPlanRejected "runtime-job-update-plan-accepted"
Assert-True ($script:Calls.Count -eq $callsBeforeInvalidPlan) "invalid-plan-reached-provider"
Write-Output "CONNECTOR_REUSE_HARNESS_OK"
`;

  try {
    await writeFile(harnessPath, harness, "utf8");
    const result = spawnSync("pwsh", ["-NoLogo", "-NoProfile", "-NonInteractive", "-File", harnessPath, directory], {
      encoding: "utf8",
      timeout: 30_000,
      windowsHide: true,
      maxBuffer: 2_000_000,
    });
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
    assert.match(result.stdout, /CONNECTOR_REUSE_HARNESS_OK/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("evidence and temporary files are create-new, bounded and content-free", async () => {
  const wrapper = await source("bootstrap-foundation.ps1");
  assert.match(wrapper, /\[IO\.FileMode\]::CreateNew/);
  assert.match(wrapper, /rawProviderPayloadRecorded\s*=\s*\$false/);
  assert.match(wrapper, /secretPayloadsRecorded\s*=\s*\$false/);
  assert.match(wrapper, /contentRecorded\s*=\s*\$false/);
  assert.match(wrapper, /tfvarsSha256/);
  assert.doesNotMatch(wrapper, /tfvarsContent|rawProviderPayload\s*=|stdout\s*=\s*\$.*evidence/i);
  assert.match(wrapper, /FOUNDATION_TOOL_OUTPUT_TOO_LARGE/);
  assert.match(wrapper, /FOUNDATION_TEMP_DELETE_REFUSED/);
  assert.match(wrapper, /Remove-PrivateTempFile \$backendFile[\s\S]*?Remove-PrivateTempFile \$planFile/);
  assert.match(wrapper, /Remove-PrivateTempDirectory \$terraformDataDirectory/);
  assert.match(wrapper, /secret_data[\s\S]*secret_payload[\s\S]*private_key_data/);
});

test("README records the one completed foundation apply and keeps future runs digest-confirmed", async () => {
  const readme = await source("README.md");
  assert.match(readme, /Safe first-run foundation wrapper on Windows/);
  assert.match(readme, /backend bucket is not `state_bucket_name`/);
  assert.match(readme, /-Action plan/);
  assert.match(readme, /-Action preflight/);
  assert.match(readme, /-Action provision/);
  assert.match(readme, /ConfirmPlanDigest/);
  assert.match(readme, /Every evidence file uses create-new semantics/);
  assert.match(readme, /foundation provisioned, runtime candidate disabled/i);
  assert.match(readme, /63 creates, zero updates and zero deletes/);
  assert.match(readme, /activate_runtime=false/);
  assert.match(readme, /developer\.hashicorp\.com\/terraform\/language\/backend\/gcs/);
  assert.match(readme, /docs\.cloud\.google\.com\/storage\/docs\/creating-buckets/);
});
