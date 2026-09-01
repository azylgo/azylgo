#Requires -Version 7.2

param(
  [Parameter(Mandatory = $true)]
  [switch]$ExecuteSinglePaidStaging,
  [ValidateSet("staging-20260901-2")]
  [string]$AttemptId = "staging-20260901-2",
  [string]$ProjectId = "azylgo-private-ai-20260831",
  [string]$Region = "europe-west4",
  [string]$Zone = "europe-west4-c",
  [string]$GcloudPath = "gcloud",
  [string]$CloudSdkConfig = "",
  [string]$EvidencePath = ""
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"

$ExpectedProjectNumber = "291639796625"
$BucketName = "azylgo-private-ai-models-eu-20260831"
$VmName = "azylgo-model-stage-20260901"
$ServiceAccountName = "azylgo-model-stage-20260901"
$ServiceAccountEmail = "$ServiceAccountName@$ProjectId.iam.gserviceaccount.com"
$SubnetName = "azylgo-ai-eu"
$ObjectPrefix = "staging/$AttemptId/model-artifacts/v1"
$EvidenceObject = "_evidence/$AttemptId.json"
$ExpectedArtifactBytes = 29927727735
$ExpectedArtifactCount = 4
$ExpectedObjectCount = 59
$ExpectedSourceSpecSha256 = "97160b39ebbad6e1d093157302dd343cffbabd344e64f65051c855af81882a04"
$ExpectedSourceSpecFileSha256 = "5395ce48f9d26289dd3198eb65e05a042776eaaacfd334cb76c181460d7318e5"
$ExpectedStagingToolFileSha256 = "ac04e1a60f898e8add43294b47f06eb795d096aa146f8575e71c4b0f4d95beb7"
$ExpectedArtifacts = @(
  [ordered]@{
    artifactId = "openai-gpt-oss-20b-mxfp4"
    directory = "gpt-oss-20b"
    modelId = "openai/gpt-oss-20b"
    revision = "6cee5e81ee83917806bbde320786a8fb61efebee"
    fileCount = 13
    bytes = 13789263104
  },
  [ordered]@{
    artifactId = "baai-bge-m3-transformers"
    directory = "bge-m3"
    modelId = "BAAI/bge-m3"
    revision = "5617a9f61b028005a4858fdac845db406aefb181"
    fileCount = 11
    bytes = 2293331623
  },
  [ordered]@{
    artifactId = "google-madlad400-3b-mt-transformers"
    directory = "madlad400-3b-mt"
    modelId = "google/madlad400-3b-mt"
    revision = "fa184c675da0b5c9e1c8694fccd4e12e2d422094"
    fileCount = 9
    bytes = 11782656552
  },
  [ordered]@{
    artifactId = "paddleocr-vl-1-6-complete"
    directory = "paddleocr-vl-1.6"
    modelId = "PaddlePaddle/PaddleOCR-VL-1.6"
    revision = "c5630abae1d940eafe0697512a0325494b02ab42"
    fileCount = 22
    bytes = 2062476456
  }
)
$ScriptDirectory = $PSScriptRoot
$ToolPath = Join-Path $ScriptDirectory "stage_model_artifacts.py"
$SpecPath = Join-Path $ScriptDirectory "model-artifact-source-spec.json"
$MarkerPath = Join-Path ([IO.Path]::GetTempPath()) "$AttemptId-$ProjectId-attempt.json"

if (-not $ExecuteSinglePaidStaging) {
  throw "PASS_-ExecuteSinglePaidStaging_TO_AUTHORIZE_THE_ONE_PAID_RUN"
}
if ($ProjectId -ne "azylgo-private-ai-20260831") {
  throw "PROJECT_ID_NOT_ALLOWED"
}
if ($AttemptId -ne "staging-20260901-2") {
  throw "STAGING_ATTEMPT_ID_NOT_ALLOWED"
}
if ($Region -ne "europe-west4" -or $Zone -ne "europe-west4-c") {
  throw "EU_LOCATION_NOT_ALLOWED"
}
if (-not (Test-Path -LiteralPath $ToolPath -PathType Leaf) -or -not (Test-Path -LiteralPath $SpecPath -PathType Leaf)) {
  throw "STAGING_SOURCE_MISSING"
}
if (-not [string]::IsNullOrWhiteSpace($CloudSdkConfig)) {
  if (-not (Test-Path -LiteralPath $CloudSdkConfig -PathType Container)) {
    throw "CLOUD_SDK_CONFIG_INVALID"
  }
  $env:CLOUDSDK_CONFIG = $CloudSdkConfig
}
if ([string]::IsNullOrWhiteSpace($CloudSdkConfig)) {
  throw "CLOUD_SDK_CONFIG_REQUIRED"
}
$resolvedGcloud = Get-Command -Name $GcloudPath -CommandType Application -ErrorAction SilentlyContinue
if ($null -eq $resolvedGcloud) {
  throw "GCLOUD_EXECUTABLE_INVALID"
}
$GcloudPath = $resolvedGcloud.Source
if ([string]::IsNullOrWhiteSpace($EvidencePath)) {
  $EvidencePath = Join-Path $ScriptDirectory ".$AttemptId-orchestrator-evidence.json"
}
if (Test-Path -LiteralPath $MarkerPath) {
  $existingMarker = Get-Content -Raw -LiteralPath $MarkerPath | ConvertFrom-Json
  if ($existingMarker.executionStarted -eq $true) {
    throw "PAID_STAGING_ALREADY_EXECUTED"
  }
}

function Invoke-Gcloud {
  param(
    [Parameter(Mandatory = $true)][string[]]$Arguments,
    [switch]$AllowFailure
  )
  $stderrPath = Join-Path ([IO.Path]::GetTempPath()) ("azylgo-gcloud-" + [Guid]::NewGuid().ToString("N") + ".stderr")
  try {
    $output = & $GcloudPath @Arguments 2> $stderrPath
    $exitCode = $LASTEXITCODE
    $text = ($output | ForEach-Object { $_.ToString() }) -join [Environment]::NewLine
  }
  finally {
    Remove-Item -LiteralPath $stderrPath -Force -ErrorAction SilentlyContinue
  }
  if ($exitCode -ne 0 -and -not $AllowFailure) {
    throw "GCLOUD_COMMAND_FAILED"
  }
  return [pscustomobject]@{ ExitCode = $exitCode; Text = $text }
}

function Resource-Exists {
  param([Parameter(Mandatory = $true)][string[]]$Arguments)
  return (Invoke-Gcloud -Arguments $Arguments -AllowFailure).ExitCode -eq 0
}

function Write-JsonAtomic {
  param([Parameter(Mandatory = $true)][string]$Path, [Parameter(Mandatory = $true)]$Value)
  $directory = Split-Path -Parent $Path
  if (-not [string]::IsNullOrWhiteSpace($directory)) {
    [IO.Directory]::CreateDirectory($directory) | Out-Null
  }
  $temporary = "$Path.tmp"
  [IO.File]::WriteAllText($temporary, ($Value | ConvertTo-Json -Depth 20), [Text.UTF8Encoding]::new($false))
  Move-Item -LiteralPath $temporary -Destination $Path -Force
}

function Get-OptionalProperty {
  param(
    $InputObject,
    [Parameter(Mandatory = $true)][string]$Name
  )
  if ($null -eq $InputObject) {
    return $null
  }
  $property = $InputObject.PSObject.Properties[$Name]
  if ($null -eq $property) {
    return $null
  }
  return $property.Value
}

function Assert-BucketBoundary {
  param([ValidateSet("staging", "production")][string]$ExpectedState = "staging")
  $description = (Invoke-Gcloud -Arguments @(
    "storage", "buckets", "describe", "gs://$BucketName", "--project", $ProjectId, "--raw", "--format=json"
  )).Text | ConvertFrom-Json
  $location = Get-OptionalProperty -InputObject $description -Name "location"
  $projectNumber = Get-OptionalProperty -InputObject $description -Name "projectNumber"
  if ($location -ne "EU" -or [string]$projectNumber -ne $ExpectedProjectNumber) {
    throw "BUCKET_RESIDENCY_OR_OWNERSHIP_INVALID"
  }
  $iamConfiguration = Get-OptionalProperty -InputObject $description -Name "iamConfiguration"
  $uniformAccess = Get-OptionalProperty -InputObject $iamConfiguration -Name "uniformBucketLevelAccess"
  $uniformAccessEnabled = Get-OptionalProperty -InputObject $uniformAccess -Name "enabled"
  $publicAccessPrevention = Get-OptionalProperty -InputObject $iamConfiguration -Name "publicAccessPrevention"
  if ($uniformAccessEnabled -ne $true -or $publicAccessPrevention -ne "enforced") {
    throw "BUCKET_ACCESS_POLICY_INVALID"
  }
  $versioning = Get-OptionalProperty -InputObject $description -Name "versioning"
  $versioningEnabled = (Get-OptionalProperty -InputObject $versioning -Name "enabled") -eq $true
  $softDelete = Get-OptionalProperty -InputObject $description -Name "softDeletePolicy"
  $softDeleteSeconds = [string](Get-OptionalProperty -InputObject $softDelete -Name "retentionDurationSeconds")
  $retentionPolicy = Get-OptionalProperty -InputObject $description -Name "retentionPolicy"
  $retentionSeconds = [string](Get-OptionalProperty -InputObject $retentionPolicy -Name "retentionPeriod")
  if ($ExpectedState -eq "staging") {
    if ($versioningEnabled -or $softDeleteSeconds -notin @("", "0") -or -not [string]::IsNullOrEmpty($retentionSeconds)) {
      throw "BUCKET_PREEXISTING_RECOVERY_POLICY_NOT_ALLOWED"
    }
  }
  else {
    if (-not $versioningEnabled -or $softDeleteSeconds -ne "604800" -or $retentionSeconds -ne "2592000") {
      throw "BUCKET_PRODUCTION_RECOVERY_POLICY_INVALID"
    }
  }
  return $description
}

function Test-BucketIamBindingExistsOrUnknown {
  param([Parameter(Mandatory = $true)][string]$Role)
  if (-not (Resource-Exists -Arguments @(
    "storage", "buckets", "describe", "gs://$BucketName", "--project", $ProjectId
  ))) {
    return $false
  }
  $policyResult = Invoke-Gcloud -Arguments @(
    "storage", "buckets", "get-iam-policy", "gs://$BucketName", "--project", $ProjectId, "--format=json"
  ) -AllowFailure
  if ($policyResult.ExitCode -ne 0) {
    return $true
  }
  try {
    $policy = $policyResult.Text | ConvertFrom-Json
    foreach ($binding in @((Get-OptionalProperty -InputObject $policy -Name "bindings"))) {
      if ((Get-OptionalProperty -InputObject $binding -Name "role") -ne $Role) {
        continue
      }
      $members = @((Get-OptionalProperty -InputObject $binding -Name "members"))
      if ($members -contains "serviceAccount:$ServiceAccountEmail") {
        return $true
      }
    }
    return $false
  }
  catch {
    return $true
  }
}

$sourceSpecFileSha256 = (Get-FileHash -Algorithm SHA256 -LiteralPath $SpecPath).Hash.ToLowerInvariant()
$stagingToolFileSha256 = (Get-FileHash -Algorithm SHA256 -LiteralPath $ToolPath).Hash.ToLowerInvariant()
if ($sourceSpecFileSha256 -ne $ExpectedSourceSpecFileSha256 -or $stagingToolFileSha256 -ne $ExpectedStagingToolFileSha256) {
  throw "STAGING_SOURCE_FILE_DIGEST_MISMATCH"
}
$localSourceSpec = Get-Content -Raw -LiteralPath $SpecPath | ConvertFrom-Json
$expectedRelativePaths = @{}
foreach ($artifact in @($localSourceSpec.artifacts)) {
  $paths = [Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
  foreach ($component in @($artifact.components)) {
    foreach ($repositoryPath in @($component.files)) {
      $relativePath = if ([string]::IsNullOrEmpty([string]$component.pathPrefix)) {
        [string]$repositoryPath
      }
      else {
        "$($component.pathPrefix)/$repositoryPath"
      }
      if (-not $paths.Add($relativePath)) {
        throw "STAGING_SOURCE_PATH_COLLISION"
      }
    }
  }
  if (-not $paths.Add("artifact-lock.json") -or $expectedRelativePaths.ContainsKey([string]$artifact.artifactId)) {
    throw "STAGING_SOURCE_PATH_COLLISION"
  }
  $expectedRelativePaths[[string]$artifact.artifactId] = $paths
}

$toolBase64 = [Convert]::ToBase64String([IO.File]::ReadAllBytes($ToolPath))
$specBase64 = [Convert]::ToBase64String([IO.File]::ReadAllBytes($SpecPath))
$startupTemplate = @'
#!/bin/bash
set -euo pipefail
umask 077
readonly STAGE_HOME='/var/lib/azylgo-artifact-stage'
readonly SOURCE_HOME='/opt/azylgo-artifact-stage'
readonly STATUS_URL='http://metadata.google.internal/computeMetadata/v1/instance/guest-attributes/azylgo-stage/status'
result='failed'

put_status() {
  local value="$1"
  python3 - "$STATUS_URL" "$value" <<'PY'
import sys
import urllib.request
request = urllib.request.Request(
    sys.argv[1], data=sys.argv[2].encode("ascii"), method="PUT",
    headers={"Metadata-Flavor": "Google", "content-type": "text/plain"},
)
with urllib.request.urlopen(request, timeout=10) as response:
    if response.status not in (200, 201):
        raise RuntimeError("guest attribute update failed")
PY
}

cleanup() {
  local exit_code=$?
  rm -rf -- "$STAGE_HOME"
  put_status "$result" || true
  shutdown -h now || true
  exit "$exit_code"
}
trap cleanup EXIT

install -d -o root -g root -m 0700 "$STAGE_HOME" "$SOURCE_HOME"
printf '%s' '__TOOL_BASE64__' | base64 --decode > "$SOURCE_HOME/stage_model_artifacts.py"
printf '%s' '__SPEC_BASE64__' | base64 --decode > "$SOURCE_HOME/model-artifact-source-spec.json"
chmod 0500 "$SOURCE_HOME/stage_model_artifacts.py"
chmod 0400 "$SOURCE_HOME/model-artifact-source-spec.json"
put_status 'running'
timeout 21000 python3 -B "$SOURCE_HOME/stage_model_artifacts.py" \
  --spec "$SOURCE_HOME/model-artifact-source-spec.json" \
  --stage-dir "$STAGE_HOME/models" \
  --deadline-seconds 20700 \
  --gcs-bucket '__BUCKET__' \
  --gcs-prefix '__PREFIX__' \
  --gcs-evidence-object '__EVIDENCE_OBJECT__'
result='complete'
'@
$startup = $startupTemplate.Replace("__TOOL_BASE64__", $toolBase64).Replace("__SPEC_BASE64__", $specBase64)
$startup = $startup.Replace("__BUCKET__", $BucketName).Replace("__PREFIX__", $ObjectPrefix)
$startup = $startup.Replace("__EVIDENCE_OBJECT__", $EvidenceObject)
$startupPath = Join-Path ([IO.Path]::GetTempPath()) "$AttemptId-startup.sh"

$mutationStarted = $false
$success = $false
$bucketCreated = $false
$retentionApplied = $false
$iamCreatorGranted = $false
$failureCode = $null
$remoteEvidence = $null
$cleanup = [ordered]@{
  vmDeleted = $false
  diskAbsent = $false
  objectCreatorBindingRemoved = $false
  serviceAccountDeleted = $false
  partialAttemptObjectsRemoved = $false
  intendedBucketPreserved = $false
}

try {
  $project = (Invoke-Gcloud -Arguments @("projects", "describe", $ProjectId, "--format=json(projectId,projectNumber,lifecycleState)" )).Text | ConvertFrom-Json
  if ($project.projectId -ne $ProjectId -or [string]$project.projectNumber -ne $ExpectedProjectNumber -or $project.lifecycleState -ne "ACTIVE") {
    throw "PROJECT_IDENTITY_INVALID"
  }
  $billing = (Invoke-Gcloud -Arguments @("billing", "projects", "describe", $ProjectId, "--format=json(billingEnabled)" )).Text | ConvertFrom-Json
  if ($billing.billingEnabled -ne $true) {
    throw "BILLING_NOT_ENABLED"
  }
  if (Resource-Exists -Arguments @("compute", "instances", "describe", $VmName, "--project", $ProjectId, "--zone", $Zone)) {
    throw "STAGING_VM_ALREADY_EXISTS"
  }
  if (Resource-Exists -Arguments @("iam", "service-accounts", "describe", $ServiceAccountEmail, "--project", $ProjectId)) {
    throw "STAGING_SERVICE_ACCOUNT_ALREADY_EXISTS"
  }
  if (Resource-Exists -Arguments @("storage", "objects", "describe", "gs://$BucketName/$EvidenceObject", "--project", $ProjectId)) {
    throw "PAID_STAGING_ALREADY_EXECUTED"
  }

  Write-JsonAtomic -Path $MarkerPath -Value ([ordered]@{
    schemaVersion = "azylgo.private-ai.artifact-staging-attempt.v1"
    executionStarted = $true
    projectId = $ProjectId
    projectNumber = $ExpectedProjectNumber
    attemptId = $AttemptId
    startedAt = [DateTime]::UtcNow.ToString("o")
  })
  $mutationStarted = $true
  [IO.File]::WriteAllText($startupPath, $startup, [Text.UTF8Encoding]::new($false))

  Invoke-Gcloud -Arguments @(
    "services", "enable", "compute.googleapis.com", "iam.googleapis.com", "storage.googleapis.com",
    "--project", $ProjectId, "--quiet"
  ) | Out-Null

  if (-not (Resource-Exists -Arguments @("storage", "buckets", "describe", "gs://$BucketName", "--project", $ProjectId))) {
    Invoke-Gcloud -Arguments @(
      "storage", "buckets", "create", "gs://$BucketName", "--project", $ProjectId, "--location=EU",
      "--uniform-bucket-level-access", "--public-access-prevention", "--soft-delete-duration=0", "--quiet"
    ) | Out-Null
    $bucketCreated = $true
  }
  Assert-BucketBoundary -ExpectedState "staging" | Out-Null

  $attemptListing = Invoke-Gcloud -Arguments @(
    "storage", "ls", "gs://$BucketName/staging/$AttemptId/**", "--project", $ProjectId
  ) -AllowFailure
  if ($attemptListing.ExitCode -eq 0 -and -not [string]::IsNullOrWhiteSpace($attemptListing.Text)) {
    throw "STAGING_ATTEMPT_PREFIX_NOT_EMPTY"
  }

  Invoke-Gcloud -Arguments @(
    "iam", "service-accounts", "create", $ServiceAccountName, "--project", $ProjectId,
    "--display-name=AzylGo one-shot public model staging", "--quiet"
  ) | Out-Null
  Invoke-Gcloud -Arguments @(
    "storage", "buckets", "add-iam-policy-binding", "gs://$BucketName",
    "--member=serviceAccount:$ServiceAccountEmail", "--role=roles/storage.objectCreator", "--quiet"
  ) | Out-Null
  $iamCreatorGranted = $true

  Invoke-Gcloud -Arguments @(
    "compute", "instances", "create", $VmName, "--project", $ProjectId, "--zone", $Zone,
    "--machine-type=e2-standard-8", "--subnet=$SubnetName", "--network-tier=PREMIUM",
    "--image-family=debian-12", "--image-project=debian-cloud",
    "--boot-disk-size=80GB", "--boot-disk-type=pd-balanced", "--boot-disk-auto-delete",
    "--service-account=$ServiceAccountEmail", "--scopes=https://www.googleapis.com/auth/cloud-platform",
    "--shielded-secure-boot", "--shielded-vtpm", "--shielded-integrity-monitoring",
    "--maintenance-policy=MIGRATE", "--provisioning-model=STANDARD",
    "--max-run-duration=6h", "--instance-termination-action=DELETE",
    "--metadata=block-project-ssh-keys=TRUE,enable-oslogin=TRUE,enable-guest-attributes=TRUE",
    "--metadata-from-file=startup-script=$startupPath",
    "--labels=application=azylgo-private-ai,purpose=model-artifact-staging,data_class=public-models,managed_by=codex",
    "--quiet"
  ) | Out-Null

  $deadline = [DateTime]::UtcNow.AddSeconds(21300)
  $status = ""
  while ([DateTime]::UtcNow -lt $deadline) {
    $result = Invoke-Gcloud -Arguments @(
      "compute", "instances", "get-guest-attributes", $VmName, "--project", $ProjectId, "--zone", $Zone,
      "--query-path=azylgo-stage/status", "--format=value(value)"
    ) -AllowFailure
    if ($result.ExitCode -eq 0) {
      $status = $result.Text.Trim()
      if ($status -in @("complete", "failed")) { break }
    }
    Start-Sleep -Seconds 30
  }
  if ($status -ne "complete") {
    throw "STAGING_VM_DID_NOT_COMPLETE"
  }

  $evidenceText = (Invoke-Gcloud -Arguments @(
    "storage", "cat", "gs://$BucketName/$EvidenceObject", "--project", $ProjectId
  )).Text
  $remoteEvidence = $evidenceText | ConvertFrom-Json
  $remoteGcs = Get-OptionalProperty -InputObject $remoteEvidence -Name "gcs"
  if ((Get-OptionalProperty -InputObject $remoteEvidence -Name "schemaVersion") -ne "azylgo.private-ai.artifact-staging-evidence.v1" -or
    (Get-OptionalProperty -InputObject $remoteEvidence -Name "sourceSpecSha256") -ne $ExpectedSourceSpecSha256 -or
    [Int64](Get-OptionalProperty -InputObject $remoteEvidence -Name "artifactCount") -ne $ExpectedArtifactCount -or
    [Int64](Get-OptionalProperty -InputObject $remoteEvidence -Name "totalBytes") -ne $ExpectedArtifactBytes -or
    @((Get-OptionalProperty -InputObject $remoteEvidence -Name "artifacts")).Count -ne $ExpectedArtifactCount -or
    (Get-OptionalProperty -InputObject $remoteGcs -Name "bucket") -ne $BucketName -or
    (Get-OptionalProperty -InputObject $remoteGcs -Name "prefix") -ne $ObjectPrefix -or
    @((Get-OptionalProperty -InputObject $remoteGcs -Name "objects")).Count -ne $ExpectedObjectCount) {
    throw "STAGING_EVIDENCE_INVALID"
  }

  $expectedByArtifact = @{}
  foreach ($expectedArtifact in $ExpectedArtifacts) {
    $expectedByArtifact[[string]$expectedArtifact["artifactId"]] = $expectedArtifact
  }
  $seenArtifacts = [Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
  $artifactRoots = @{}
  foreach ($artifact in @((Get-OptionalProperty -InputObject $remoteEvidence -Name "artifacts"))) {
    $artifactId = [string](Get-OptionalProperty -InputObject $artifact -Name "artifactId")
    if (-not $seenArtifacts.Add($artifactId) -or -not $expectedByArtifact.ContainsKey($artifactId)) {
      throw "STAGING_ARTIFACT_IDENTITY_INVALID"
    }
    $expectedArtifact = $expectedByArtifact[$artifactId]
    $rootDigest = [string](Get-OptionalProperty -InputObject $artifact -Name "rootDigest")
    if ($rootDigest -notmatch '^[a-f0-9]{64}$' -or
      (Get-OptionalProperty -InputObject $artifact -Name "directory") -ne $expectedArtifact["directory"] -or
      (Get-OptionalProperty -InputObject $artifact -Name "modelId") -ne $expectedArtifact["modelId"] -or
      (Get-OptionalProperty -InputObject $artifact -Name "revision") -ne $expectedArtifact["revision"] -or
      [Int64](Get-OptionalProperty -InputObject $artifact -Name "fileCount") -ne [Int64]$expectedArtifact["fileCount"] -or
      [Int64](Get-OptionalProperty -InputObject $artifact -Name "bytes") -ne [Int64]$expectedArtifact["bytes"] -or
      $expectedRelativePaths[$artifactId].Count -ne ([Int64]$expectedArtifact["fileCount"] + 1)) {
      throw "STAGING_ARTIFACT_IDENTITY_INVALID"
    }
    $artifactRoots[$artifactId] = $rootDigest
  }
  if ($seenArtifacts.Count -ne $ExpectedArtifactCount) {
    throw "STAGING_ARTIFACT_IDENTITY_INVALID"
  }

  $seenObjects = [Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
  foreach ($object in @((Get-OptionalProperty -InputObject $remoteGcs -Name "objects"))) {
    $name = [string](Get-OptionalProperty -InputObject $object -Name "name")
    $generation = [string](Get-OptionalProperty -InputObject $object -Name "generation")
    $metageneration = [string](Get-OptionalProperty -InputObject $object -Name "metageneration")
    $bytes = [Int64](Get-OptionalProperty -InputObject $object -Name "bytes")
    $md5Hash = [string](Get-OptionalProperty -InputObject $object -Name "md5Hash")
    $crc32c = [string](Get-OptionalProperty -InputObject $object -Name "crc32c")
    if (-not $seenObjects.Add($name) -or $name -notlike "$ObjectPrefix/*" -or
      $generation -notmatch '^[1-9][0-9]*$' -or $metageneration -notmatch '^[1-9][0-9]*$' -or
      $bytes -lt 1 -or [string]::IsNullOrWhiteSpace($md5Hash) -or [string]::IsNullOrWhiteSpace($crc32c)) {
      throw "STAGING_OBJECT_GENERATION_INVALID"
    }
    $relativeObject = $name.Substring($ObjectPrefix.Length + 1)
    $objectParts = $relativeObject.Split('/')
    if ($objectParts.Count -lt 3) {
      throw "STAGING_OBJECT_PATH_INVALID"
    }
    $artifactId = $objectParts[0]
    $rootDigest = $objectParts[1]
    $artifactPath = [string]::Join('/', $objectParts[2..($objectParts.Count - 1)])
    if (-not $artifactRoots.ContainsKey($artifactId) -or $artifactRoots[$artifactId] -ne $rootDigest -or
      -not $expectedRelativePaths[$artifactId].Contains($artifactPath)) {
      throw "STAGING_OBJECT_PATH_INVALID"
    }
    $objectDescription = (Invoke-Gcloud -Arguments @(
      "storage", "objects", "describe", "gs://$BucketName/$name", "--project", $ProjectId, "--raw", "--format=json"
    )).Text | ConvertFrom-Json
    $metadata = Get-OptionalProperty -InputObject $objectDescription -Name "metadata"
    if ((Get-OptionalProperty -InputObject $objectDescription -Name "name") -ne $name -or
      [string](Get-OptionalProperty -InputObject $objectDescription -Name "generation") -ne $generation -or
      [string](Get-OptionalProperty -InputObject $objectDescription -Name "metageneration") -ne $metageneration -or
      [Int64](Get-OptionalProperty -InputObject $objectDescription -Name "size") -ne $bytes -or
      [string](Get-OptionalProperty -InputObject $objectDescription -Name "md5Hash") -ne $md5Hash -or
      [string](Get-OptionalProperty -InputObject $objectDescription -Name "crc32c") -ne $crc32c -or
      (Get-OptionalProperty -InputObject $metadata -Name "source-spec-sha256") -ne $ExpectedSourceSpecSha256 -or
      (Get-OptionalProperty -InputObject $metadata -Name "artifact-root-sha256") -ne $rootDigest -or
      [string](Get-OptionalProperty -InputObject $metadata -Name "sha256") -notmatch '^[a-f0-9]{64}$') {
      throw "STAGING_OBJECT_REMOTE_VERIFICATION_FAILED"
    }
  }
  if ($seenObjects.Count -ne $ExpectedObjectCount) {
    throw "STAGING_OBJECT_SET_INVALID"
  }
  foreach ($artifactId in $expectedRelativePaths.Keys) {
    foreach ($artifactPath in $expectedRelativePaths[$artifactId]) {
      $expectedName = "$ObjectPrefix/$artifactId/$($artifactRoots[$artifactId])/$artifactPath"
      if (-not $seenObjects.Contains($expectedName)) {
        throw "STAGING_OBJECT_SET_INVALID"
      }
    }
  }
  $evidenceDescription = (Invoke-Gcloud -Arguments @(
    "storage", "objects", "describe", "gs://$BucketName/$EvidenceObject", "--project", $ProjectId, "--raw", "--format=json"
  )).Text | ConvertFrom-Json
  $evidenceMetadata = Get-OptionalProperty -InputObject $evidenceDescription -Name "metadata"
  if ([string](Get-OptionalProperty -InputObject $evidenceDescription -Name "generation") -notmatch '^[1-9][0-9]*$' -or
    [string](Get-OptionalProperty -InputObject $evidenceDescription -Name "metageneration") -notmatch '^[1-9][0-9]*$' -or
    [Int64](Get-OptionalProperty -InputObject $evidenceDescription -Name "size") -lt 1 -or
    [string]::IsNullOrWhiteSpace([string](Get-OptionalProperty -InputObject $evidenceDescription -Name "md5Hash")) -or
    [string]::IsNullOrWhiteSpace([string](Get-OptionalProperty -InputObject $evidenceDescription -Name "crc32c")) -or
    (Get-OptionalProperty -InputObject $evidenceMetadata -Name "source-spec-sha256") -ne $ExpectedSourceSpecSha256 -or
    (Get-OptionalProperty -InputObject $evidenceMetadata -Name "evidence-schema") -ne "azylgo.private-ai.artifact-staging-evidence.v1") {
    throw "STAGING_EVIDENCE_GENERATION_INVALID"
  }
  $remoteEvidence.gcs | Add-Member -NotePropertyName evidenceObject -NotePropertyValue ([pscustomobject]@{
    name = $EvidenceObject
    generation = [string](Get-OptionalProperty -InputObject $evidenceDescription -Name "generation")
    metageneration = [string](Get-OptionalProperty -InputObject $evidenceDescription -Name "metageneration")
    bytes = [Int64](Get-OptionalProperty -InputObject $evidenceDescription -Name "size")
    md5Hash = [string](Get-OptionalProperty -InputObject $evidenceDescription -Name "md5Hash")
    crc32c = [string](Get-OptionalProperty -InputObject $evidenceDescription -Name "crc32c")
  })

  Invoke-Gcloud -Arguments @(
    "storage", "buckets", "update", "gs://$BucketName", "--project", $ProjectId,
    "--soft-delete-duration=7d", "--versioning", "--retention-period=30d", "--quiet"
  ) | Out-Null
  $retentionApplied = $true
  Assert-BucketBoundary -ExpectedState "production" | Out-Null
  $success = $true
}
catch {
  $failureCode = if ($_.Exception.Message -match '^[A-Z0-9_:-]{3,160}$') { $_.Exception.Message } else { "STAGING_FAILED" }
}
finally {
  if (Resource-Exists -Arguments @("compute", "instances", "describe", $VmName, "--project", $ProjectId, "--zone", $Zone)) {
    Invoke-Gcloud -Arguments @(
      "compute", "instances", "delete", $VmName, "--project", $ProjectId, "--zone", $Zone, "--delete-disks=all", "--quiet"
    ) -AllowFailure | Out-Null
  }
  for ($cleanupCheck = 0; $cleanupCheck -lt 12; $cleanupCheck++) {
    $cleanup.vmDeleted = -not (Resource-Exists -Arguments @(
      "compute", "instances", "describe", $VmName, "--project", $ProjectId, "--zone", $Zone
    ))
    $diskListing = Invoke-Gcloud -Arguments @(
      "compute", "disks", "list", "--project", $ProjectId, "--filter=name=$VmName", "--format=value(name)"
    ) -AllowFailure
    $cleanup.diskAbsent = $diskListing.ExitCode -eq 0 -and [string]::IsNullOrWhiteSpace($diskListing.Text)
    if ($cleanup.vmDeleted -and $cleanup.diskAbsent) {
      break
    }
    Start-Sleep -Seconds 5
  }

  if ($iamCreatorGranted -or (Test-BucketIamBindingExistsOrUnknown -Role "roles/storage.objectCreator")) {
    Invoke-Gcloud -Arguments @(
      "storage", "buckets", "remove-iam-policy-binding", "gs://$BucketName",
      "--member=serviceAccount:$ServiceAccountEmail", "--role=roles/storage.objectCreator", "--quiet"
    ) -AllowFailure | Out-Null
  }
  $cleanup.objectCreatorBindingRemoved = -not (Test-BucketIamBindingExistsOrUnknown -Role "roles/storage.objectCreator")
  if (Resource-Exists -Arguments @("iam", "service-accounts", "describe", $ServiceAccountEmail, "--project", $ProjectId)) {
    Invoke-Gcloud -Arguments @(
      "iam", "service-accounts", "delete", $ServiceAccountEmail, "--project", $ProjectId, "--quiet"
    ) -AllowFailure | Out-Null
  }
  for ($cleanupCheck = 0; $cleanupCheck -lt 6; $cleanupCheck++) {
    $cleanup.serviceAccountDeleted = -not (Resource-Exists -Arguments @(
      "iam", "service-accounts", "describe", $ServiceAccountEmail, "--project", $ProjectId
    ))
    if ($cleanup.serviceAccountDeleted) {
      break
    }
    Start-Sleep -Seconds 5
  }

  if (-not $success -and $mutationStarted -and -not $retentionApplied -and
    (Resource-Exists -Arguments @("storage", "buckets", "describe", "gs://$BucketName", "--project", $ProjectId))) {
    Invoke-Gcloud -Arguments @(
      "storage", "rm", "--all-versions", "gs://$BucketName/staging/$AttemptId/**", "--project", $ProjectId
    ) -AllowFailure | Out-Null
    Invoke-Gcloud -Arguments @(
      "storage", "rm", "--all-versions", "gs://$BucketName/$EvidenceObject", "--project", $ProjectId
    ) -AllowFailure | Out-Null
    $remainingAttempt = Invoke-Gcloud -Arguments @(
      "storage", "ls", "gs://$BucketName/staging/$AttemptId/**", "--project", $ProjectId
    ) -AllowFailure
    $evidenceStillExists = Resource-Exists -Arguments @(
      "storage", "objects", "describe", "gs://$BucketName/$EvidenceObject", "--project", $ProjectId
    )
    $cleanup.partialAttemptObjectsRemoved = -not $evidenceStillExists -and
      ($remainingAttempt.ExitCode -ne 0 -or [string]::IsNullOrWhiteSpace($remainingAttempt.Text))
    if ($bucketCreated -and $cleanup.partialAttemptObjectsRemoved) {
      $remainingBucketObjects = Invoke-Gcloud -Arguments @(
        "storage", "ls", "gs://$BucketName/**", "--project", $ProjectId
      ) -AllowFailure
      if ($remainingBucketObjects.ExitCode -ne 0 -or [string]::IsNullOrWhiteSpace($remainingBucketObjects.Text)) {
        Invoke-Gcloud -Arguments @(
          "storage", "buckets", "delete", "gs://$BucketName", "--project", $ProjectId, "--quiet"
        ) -AllowFailure | Out-Null
      }
    }
  }
  else {
    $cleanup.partialAttemptObjectsRemoved = $success
  }
  $cleanup.intendedBucketPreserved = Resource-Exists -Arguments @(
    "storage", "buckets", "describe", "gs://$BucketName", "--project", $ProjectId
  )
  Remove-Item -LiteralPath $startupPath -Force -ErrorAction SilentlyContinue
}

$cleanupVerified = $cleanup.vmDeleted -and $cleanup.diskAbsent -and $cleanup.serviceAccountDeleted -and
  $cleanup.objectCreatorBindingRemoved
$terminalCode = if ($success -and $cleanupVerified) {
  "OK"
}
elseif (-not $success -and -not $cleanupVerified) {
  "$failureCode`:STAGING_CLEANUP_INCOMPLETE"
}
elseif (-not $success) {
  $failureCode
}
else {
  "STAGING_CLEANUP_INCOMPLETE"
}
$finalEvidence = [ordered]@{
  schemaVersion = "azylgo.private-ai.artifact-staging-orchestrator.v2"
  status = if ($success) { "ok" } else { "failed" }
  failureCode = $failureCode
  terminalCode = $terminalCode
  projectId = $ProjectId
  projectNumber = $ExpectedProjectNumber
  region = $Region
  zone = $Zone
  bucket = $BucketName
  attemptId = $AttemptId
  bucketCreated = $bucketCreated
  retentionApplied = $retentionApplied
  evidence = $remoteEvidence
  cleanup = $cleanup
  cleanupVerified = $cleanupVerified
}
Write-JsonAtomic -Path $EvidencePath -Value $finalEvidence

if ($terminalCode -ne "OK") {
  throw $terminalCode
}
$finalEvidence | ConvertTo-Json -Depth 20
