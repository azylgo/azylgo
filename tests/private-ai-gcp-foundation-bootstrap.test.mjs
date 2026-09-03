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
  assert.match(wrapper, /ValidateSet\("plan", "preflight", "provision", "activation-plan", "activation-preflight", "activate"\)/);
  assert.match(wrapper, /ConfirmPlanDigest/);
  assert.match(wrapper, /FOUNDATION_PLAN_DIGEST_CONFIRMATION_MISMATCH/);
  assert.match(wrapper, /wrapperSha256\s*=\s*\$wrapperSha256/);
  assert.match(wrapper, /sourceSha256\s*=\s*Get-ModuleSourceDigest/);
  assert.match(wrapper, /tfvarsSha256\s*=\s*\$Inputs\.sha256/);
  assert.match(wrapper, /Get-Sha256Text \(ConvertTo-CompactJson \$contract\)/);
  assert.ok(wrapper.indexOf('if ($Action -in @("plan", "activation-plan"))') < wrapper.indexOf("$Tooling = Get-Tooling"));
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

test("Terraform state bucket is distinct, exact europe-west4 and created only inside provision when absent", async () => {
  const wrapper = await source("bootstrap-foundation.ps1");
  assert.match(wrapper, /runtimeStateBucket\s*=\s*\$runtimeStateBucket/);
  assert.match(wrapper, /\$runtimeStateBucket -ceq \$TerraformStateBucket/);
  assert.match(wrapper, /TerraformStateBucket -notmatch "\(\?:terraform-state\|tfstate\)"/);
  assert.match(wrapper, /\$Region = "europe-west4"/);
  assert.equal((wrapper.match(/"storage", "buckets", "create"/g) ?? []).length, 1);
  const provision = wrapper.slice(wrapper.indexOf('$Mode = if ($IsActivationAction)'));
  assert.match(provision, /if \(-not \$IsActivationAction -and \$State\.bucketStatus -eq "absent"\) \{[\s\S]*?New-ExactTerraformStateBucket/);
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
  assert.match(wrapper, /deleteOrReplaceApplied\s*=\s*\(\(\$TerraformPlan\.changes\.authorityHandoff \+/);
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
  assert.match(provision, /if \(-not \$isActivation -and \$summary\.provisionConnectorCandidate -eq \$true\) \{[\s\S]*?Reuse-RuntimeEvidenceLaunchDescriptor[\s\S]*?\}[\s\S]*?"apply"/);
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

test("connector follow-up reuses the generation-bound Gate-A launch and job contract before apply", async () => {
  const wrapper = await source("bootstrap-foundation.ps1");
  const validator = powerShellFunction(wrapper, "Get-ValidatedRuntimeEvidenceJobContract");
  const publisher = powerShellFunction(wrapper, "Publish-RuntimeEvidenceLaunchDescriptor");
  const reuse = powerShellFunction(wrapper, "Reuse-RuntimeEvidenceLaunchDescriptor");
  const provision = powerShellFunction(wrapper, "Invoke-TerraformFoundationProvision");

  assert.match(publisher, /provisionConnectorCandidate -eq \$true[\s\S]*?FOUNDATION_LAUNCH_DESCRIPTOR_REPUBLISH_REFUSED/);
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
