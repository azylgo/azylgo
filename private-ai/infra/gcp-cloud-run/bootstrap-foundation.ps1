[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)]
  [ValidateSet("plan", "preflight", "provision", "activation-plan", "activation-preflight", "activate")]
  [string]$Action,

  [Parameter(Mandatory = $true)]
  [ValidatePattern("^[a-z][a-z0-9-]{4,28}[a-z0-9]$")]
  [string]$ProjectId,

  [Parameter(Mandatory = $true)]
  [ValidatePattern("^[a-z0-9][a-z0-9._-]{1,61}[a-z0-9]$")]
  [string]$TerraformStateBucket,

  [Parameter(Mandatory = $true)]
  [string]$TfvarsPath,

  [Parameter(Mandatory = $true)]
  [string]$EvidenceOut,

  [string]$ConfirmPlanDigest = ""
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"
$PSNativeCommandUseErrorActionPreference = $false

$Region = "europe-west4"
$ExpectedProjectNumber = "291639796625"
$BackendPrefix = "azylgo/private-ai/gcp-cloud-run/foundation/v1"
$ModulePath = [IO.Path]::GetFullPath($PSScriptRoot)
$IsActivationAction = $Action -in @("activation-plan", "activation-preflight", "activate")
$ExpectedLabels = [ordered]@{
  application = "azylgo-private-ai"
  environment = "production"
  managed_by  = "foundation-bootstrap"
  purpose     = "terraform-state"
}
$PlanDigest = $null
$FailureCode = "FOUNDATION_BOOTSTRAP_INPUT_INVALID"

function Stop-Safely {
  param([Parameter(Mandatory = $true)][string]$Code)
  throw [InvalidOperationException]::new($Code)
}

function Get-Sha256Text {
  param([Parameter(Mandatory = $true)][string]$Value)
  $bytes = [Text.Encoding]::UTF8.GetBytes($Value)
  $hash = [Security.Cryptography.SHA256]::HashData($bytes)
  return [Convert]::ToHexString($hash).ToLowerInvariant()
}

function ConvertTo-CompactJson {
  param([Parameter(Mandatory = $true)]$Value)
  return ConvertTo-Json -InputObject $Value -Depth 30 -Compress
}

function Write-NewContentFreeEvidence {
  param(
    [Parameter(Mandatory = $true)][string]$Path,
    [Parameter(Mandatory = $true)]$Value
  )
  $resolved = [IO.Path]::GetFullPath($Path)
  if ([IO.Path]::GetExtension($resolved) -ne ".json") {
    Stop-Safely "FOUNDATION_EVIDENCE_PATH_INVALID"
  }
  $parent = [IO.Path]::GetDirectoryName($resolved)
  if ([string]::IsNullOrWhiteSpace($parent)) {
    Stop-Safely "FOUNDATION_EVIDENCE_PATH_INVALID"
  }
  [IO.Directory]::CreateDirectory($parent) | Out-Null
  $serialized = ($Value | ConvertTo-Json -Depth 30) + [Environment]::NewLine
  $bytes = [Text.UTF8Encoding]::new($false).GetBytes($serialized)
  $stream = [IO.File]::Open($resolved, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write,
    [IO.FileShare]::None)
  try {
    $stream.Write($bytes, 0, $bytes.Length)
    $stream.Flush($true)
  }
  finally {
    $stream.Dispose()
  }
}

function Write-NewCanonicalLaunchDescriptor {
  param(
    [Parameter(Mandatory = $true)][string]$Path,
    [Parameter(Mandatory = $true)]$Value
  )
  $serialized = ConvertTo-CompactJson $Value
  if ($serialized.Contains("`r") -or $serialized.Contains("`n")) {
    Stop-Safely "FOUNDATION_LAUNCH_DESCRIPTOR_CANONICAL_JSON_INVALID"
  }
  $bytes = [Text.UTF8Encoding]::new($false).GetBytes($serialized + "`n")
  if ($bytes.Length -lt 2 -or
      ($bytes.Length -ge 3 -and $bytes[0] -eq 0xEF -and $bytes[1] -eq 0xBB -and $bytes[2] -eq 0xBF) -or
      $bytes[$bytes.Length - 1] -ne 0x0A -or $bytes[$bytes.Length - 2] -eq 0x0D) {
    Stop-Safely "FOUNDATION_LAUNCH_DESCRIPTOR_UTF8_INVALID"
  }
  $stream = [IO.File]::Open($Path, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write,
    [IO.FileShare]::None)
  try {
    $stream.Write($bytes, 0, $bytes.Length)
    $stream.Flush($true)
  }
  finally {
    $stream.Dispose()
  }
  return (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()
}

function Write-NewFoundationProvisionLockFile {
  param(
    [Parameter(Mandatory = $true)][string]$Path,
    [Parameter(Mandatory = $true)][string]$Nonce
  )
  if ($Nonce -cnotmatch "^[a-f0-9]{64}$") {
    Stop-Safely "FOUNDATION_PROVISION_LOCK_NONCE_INVALID"
  }
  $value = [ordered]@{
    nonce         = $Nonce
    schemaVersion = "azylgo.private-ai.foundation-provision-lock.v1"
  }
  $serialized = ConvertTo-CompactJson $value
  $bytes = [Text.UTF8Encoding]::new($false).GetBytes($serialized + "`n")
  $stream = [IO.File]::Open($Path, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write,
    [IO.FileShare]::None)
  try {
    $stream.Write($bytes, 0, $bytes.Length)
    $stream.Flush($true)
  }
  finally {
    $stream.Dispose()
  }
  return (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()
}

function Acquire-FoundationProvisionLock {
  param(
    [Parameter(Mandatory = $true)]$Tooling,
    [Parameter(Mandatory = $true)][string]$LockFile,
    [Parameter(Mandatory = $true)][string]$LockReadbackFile,
    [Parameter(Mandatory = $true)][string]$Nonce
  )
  $lockName = "$BackendPrefix/foundation-provision.lock"
  $lockObject = "gs://$TerraformStateBucket/$lockName"
  $lockBytesSha256 = Write-NewFoundationProvisionLockFile -Path $LockFile -Nonce $Nonce
  $create = Invoke-BoundedNative -Executable $Tooling.gcloud -Arguments @(
    "storage", "cp", $LockFile, $lockObject,
    "--if-generation-match=0", "--content-type=application/json", "--quiet"
  )
  if ($create.exitCode -ne 0) {
    $failureSignal = "$($create.stdout)`n$($create.stderr)"
    if ($failureSignal -match "(?i)(?:\b412\b|conditionNotMet|precondition|already exists)") {
      Stop-Safely "FOUNDATION_PROVISION_LOCK_CONFLICT"
    }
    Stop-Safely "FOUNDATION_PROVISION_LOCK_ACQUIRE_FAILED"
  }
  $metadataResult = Invoke-RequiredNative -Executable $Tooling.gcloud -Arguments @(
    "storage", "objects", "describe", $lockObject, "--raw", "--format=json", "--quiet"
  ) -Failure "FOUNDATION_PROVISION_LOCK_METADATA_FAILED"
  $metadata = ConvertFrom-ExactJson $metadataResult.stdout "FOUNDATION_PROVISION_LOCK_METADATA_INVALID"
  $generationProperty = if ($null -eq $metadata) { $null } else { $metadata.PSObject.Properties["generation"] }
  if ($null -eq $metadata -or $null -eq $generationProperty -or
      -not ($generationProperty.Value -is [string]) -or
      [string]$generationProperty.Value -cnotmatch "^[1-9][0-9]*$" -or
      [string]$metadata.bucket -cne $TerraformStateBucket -or [string]$metadata.name -cne $lockName) {
    Stop-Safely "FOUNDATION_PROVISION_LOCK_METADATA_INVALID"
  }
  $generation = [string]$generationProperty.Value
  $generationQualifiedObject = "$lockObject#$generation"
  if (Test-Path -LiteralPath $LockReadbackFile) {
    Stop-Safely "FOUNDATION_PROVISION_LOCK_READBACK_PATH_CONFLICT"
  }
  Invoke-RequiredNative -Executable $Tooling.gcloud -Arguments @(
    "storage", "cp", $generationQualifiedObject, $LockReadbackFile, "--no-clobber", "--quiet"
  ) -Failure "FOUNDATION_PROVISION_LOCK_READBACK_FAILED" | Out-Null
  $lockBytes = [IO.File]::ReadAllBytes($LockFile)
  $readbackBytes = [IO.File]::ReadAllBytes($LockReadbackFile)
  $readbackSha256 = (Get-FileHash -LiteralPath $LockReadbackFile -Algorithm SHA256).Hash.ToLowerInvariant()
  $readbackValue = ConvertFrom-ExactJson ([Text.Encoding]::UTF8.GetString($readbackBytes)) `
    "FOUNDATION_PROVISION_LOCK_READBACK_INVALID"
  $readbackKeys = @($readbackValue.PSObject.Properties | ForEach-Object { $_.Name } | Sort-Object -CaseSensitive)
  if ($readbackKeys.Count -ne 2 -or $readbackKeys[0] -cne "nonce" -or $readbackKeys[1] -cne "schemaVersion" -or
      -not ($readbackValue.nonce -is [string]) -or $readbackValue.nonce -cne $Nonce -or
      -not ($readbackValue.schemaVersion -is [string]) -or
      $readbackValue.schemaVersion -cne "azylgo.private-ai.foundation-provision-lock.v1" -or
      [Convert]::ToBase64String($lockBytes) -cne [Convert]::ToBase64String($readbackBytes) -or
      $readbackSha256 -cne $lockBytesSha256) {
    Stop-Safely "FOUNDATION_PROVISION_LOCK_READBACK_INVALID"
  }
  return [ordered]@{
    object                    = $lockObject
    generationQualifiedObject = $generationQualifiedObject
    generation                = $generation
    bytesSha256               = $lockBytesSha256
    acquired                  = $true
  }
}

function Release-FoundationProvisionLock {
  param(
    [Parameter(Mandatory = $true)]$Tooling,
    [Parameter(Mandatory = $true)]$Lock
  )
  $expectedObject = "gs://$TerraformStateBucket/$BackendPrefix/foundation-provision.lock"
  if ($Lock.acquired -ne $true -or [string]$Lock.object -cne $expectedObject -or
      -not ($Lock.generation -is [string]) -or [string]$Lock.generation -cnotmatch "^[1-9][0-9]*$" -or
      [string]$Lock.generationQualifiedObject -cne "$expectedObject#$($Lock.generation)") {
    Stop-Safely "FOUNDATION_PROVISION_LOCK_RELEASE_BINDING_INVALID"
  }
  Invoke-RequiredNative -Executable $Tooling.gcloud -Arguments @(
    "storage", "rm", $Lock.generationQualifiedObject, "--quiet"
  ) -Failure "FOUNDATION_PROVISION_LOCK_RELEASE_FAILED" | Out-Null
}

function Invoke-WithFoundationProvisionLock {
  param(
    [Parameter(Mandatory = $true)]$Tooling,
    [Parameter(Mandatory = $true)][string]$LockFile,
    [Parameter(Mandatory = $true)][string]$LockReadbackFile,
    [Parameter(Mandatory = $true)][string]$Nonce,
    [Parameter(Mandatory = $true)][scriptblock]$Body
  )
  $ownedLock = $null
  $bodyResult = $null
  try {
    $ownedLock = Acquire-FoundationProvisionLock -Tooling $Tooling -LockFile $LockFile `
      -LockReadbackFile $LockReadbackFile -Nonce $Nonce
    $bodyResult = & $Body
    if ($null -eq $bodyResult -or $bodyResult -isnot [Collections.IDictionary]) {
      Stop-Safely "FOUNDATION_PROVISION_LOCK_BODY_RESULT_INVALID"
    }
  }
  finally {
    if ($null -ne $ownedLock) {
      Release-FoundationProvisionLock -Tooling $Tooling -Lock $ownedLock
    }
  }
  $bodyResult["provisionLock"] = [ordered]@{
    object                  = $ownedLock.generationQualifiedObject
    bytesSha256             = $ownedLock.bytesSha256
    acquired                = $true
    exactGenerationReleased = $true
  }
  return $bodyResult
}

function Get-ExactTfvarString {
  param(
    [Parameter(Mandatory = $true)][string]$Content,
    [Parameter(Mandatory = $true)][string]$Name,
    [switch]$AllowEmpty
  )
  $escaped = [Text.RegularExpressions.Regex]::Escape($Name)
  $valuePattern = if ($AllowEmpty) { "[^`"\r\n]*" } else { "[^`"\r\n]+" }
  $matches = [Text.RegularExpressions.Regex]::Matches(
    $Content,
    "(?m)^\s*$escaped\s*=\s*`"($valuePattern)`"\s*(?:#.*)?$"
  )
  if ($matches.Count -ne 1) {
    Stop-Safely "FOUNDATION_TFVARS_CONTRACT_INVALID"
  }
  return $matches[0].Groups[1].Value
}

function Assert-ExactTfvarBoolean {
  param(
    [Parameter(Mandatory = $true)][string]$Content,
    [Parameter(Mandatory = $true)][string]$Name,
    [Parameter(Mandatory = $true)][bool]$Expected
  )
  $escaped = [Text.RegularExpressions.Regex]::Escape($Name)
  $matches = [Text.RegularExpressions.Regex]::Matches(
    $Content,
    "(?m)^\s*$escaped\s*=\s*(true|false)\s*(?:#.*)?$"
  )
  if ($matches.Count -ne 1 -or [bool]::Parse($matches[0].Groups[1].Value) -ne $Expected) {
    Stop-Safely "FOUNDATION_TFVARS_GATES_INVALID"
  }
}

function Get-ExactTfvarBoolean {
  param(
    [Parameter(Mandatory = $true)][string]$Content,
    [Parameter(Mandatory = $true)][string]$Name
  )
  $escaped = [Text.RegularExpressions.Regex]::Escape($Name)
  $matches = [Text.RegularExpressions.Regex]::Matches(
    $Content,
    "(?m)^\s*$escaped\s*=\s*(true|false)\s*(?:#.*)?$"
  )
  if ($matches.Count -ne 1) {
    Stop-Safely "FOUNDATION_TFVARS_GATES_INVALID"
  }
  return [bool]::Parse($matches[0].Groups[1].Value)
}

function Get-ExactInputs {
  foreach ($localStateName in @("terraform.tfstate", "terraform.tfstate.backup")) {
    if (Test-Path -LiteralPath ([IO.Path]::Combine($ModulePath, $localStateName))) {
      Stop-Safely "FOUNDATION_LOCAL_TERRAFORM_STATE_CONFLICT"
    }
  }
  $item = Get-Item -LiteralPath $TfvarsPath -Force -ErrorAction Stop
  if ($item.PSIsContainer -or $item.Extension -ne ".tfvars" -or $item.Length -lt 1 -or
      $item.Length -gt 1048576 -or
      (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0)) {
    Stop-Safely "FOUNDATION_TFVARS_PATH_INVALID"
  }
  $content = [IO.File]::ReadAllText($item.FullName, [Text.Encoding]::UTF8)
  if ($content.IndexOf([char]0) -ge 0) {
    Stop-Safely "FOUNDATION_TFVARS_CONTENT_INVALID"
  }
  Assert-ExactTfvarBoolean -Content $content -Name "provision_resources" -Expected $false
  Assert-ExactTfvarBoolean -Content $content -Name "activate_runtime" -Expected $false
  $provisionRuntimeCandidate = Get-ExactTfvarBoolean -Content $content -Name "provision_runtime_candidate"
  $provisionConnectorCandidate = Get-ExactTfvarBoolean -Content $content -Name "provision_connector_candidate"
  if ($provisionConnectorCandidate -and -not $provisionRuntimeCandidate) {
    Stop-Safely "FOUNDATION_TFVARS_GATES_INVALID"
  }
  $tfvarsProject = Get-ExactTfvarString -Content $content -Name "project_id"
  $runtimeStateBucket = Get-ExactTfvarString -Content $content -Name "state_bucket_name"
  $runtimeImageSourceSha = Get-ExactTfvarString -Content $content -Name "runtime_image_source_sha" -AllowEmpty
  $runtimeReviewSha = Get-ExactTfvarString -Content $content -Name "runtime_review_sha" -AllowEmpty
  $runtimePromotionSha = Get-ExactTfvarString -Content $content -Name "runtime_promotion_sha" -AllowEmpty
  $runtimeProductionManifestObject = Get-ExactTfvarString -Content $content -Name "runtime_production_manifest_object" -AllowEmpty
  $runtimeProductionManifestRawSha256 = Get-ExactTfvarString -Content $content -Name "runtime_production_manifest_raw_sha256" -AllowEmpty
  $runtimeProductionManifestCanonicalSha256 = Get-ExactTfvarString -Content $content -Name "runtime_production_manifest_canonical_sha256" -AllowEmpty
  $runtimeStageProductionReceiptObject = Get-ExactTfvarString -Content $content -Name "runtime_stage_production_receipt_object" -AllowEmpty
  $runtimeStageProductionReceiptSha256 = Get-ExactTfvarString -Content $content -Name "runtime_stage_production_receipt_sha256" -AllowEmpty
  if ($tfvarsProject -cne $ProjectId -or $runtimeStateBucket -ceq $TerraformStateBucket) {
    Stop-Safely "FOUNDATION_TFVARS_IDENTITY_MISMATCH"
  }
  if ($TerraformStateBucket -notmatch "(?:terraform-state|tfstate)" -or
      $TerraformStateBucket -match "(?:^|[.-])goog(?:[.-]|$)" -or
      $TerraformStateBucket -match "^\d{1,3}(?:\.\d{1,3}){3}$") {
    Stop-Safely "FOUNDATION_TERRAFORM_STATE_BUCKET_INVALID"
  }
  return [ordered]@{
    path                = $item.FullName
    sha256              = (Get-FileHash -LiteralPath $item.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
    runtimeStateBucket  = $runtimeStateBucket
    provisionRuntimeCandidate = $provisionRuntimeCandidate
    provisionConnectorCandidate = $provisionConnectorCandidate
    runtimeImageSourceSha = $runtimeImageSourceSha
    runtimeReviewSha = $runtimeReviewSha
    runtimePromotionSha = $runtimePromotionSha
    runtimeProductionManifestObject = $runtimeProductionManifestObject
    runtimeProductionManifestRawSha256 = $runtimeProductionManifestRawSha256
    runtimeProductionManifestCanonicalSha256 = $runtimeProductionManifestCanonicalSha256
    runtimeStageProductionReceiptObject = $runtimeStageProductionReceiptObject
    runtimeStageProductionReceiptSha256 = $runtimeStageProductionReceiptSha256
  }
}

function Get-ModuleSourceDigest {
  $sourceFiles = @(
    Get-ChildItem -LiteralPath $ModulePath -File |
      Where-Object { $_.Extension -eq ".tf" -or $_.Name -in @(".terraform.lock.hcl", "profile.release.json") } |
      Sort-Object -Property Name
  )
  if ($sourceFiles.Count -lt 10) {
    Stop-Safely "FOUNDATION_MODULE_SOURCE_INCOMPLETE"
  }
  $records = @($sourceFiles | ForEach-Object {
    [ordered]@{
      path   = $_.Name
      sha256 = (Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
    }
  })
  return Get-Sha256Text (ConvertTo-CompactJson $records)
}

function New-FoundationPlan {
  param([Parameter(Mandatory = $true)]$Inputs)
  $wrapperSha256 = (Get-FileHash -LiteralPath $PSCommandPath -Algorithm SHA256).Hash.ToLowerInvariant()
  $planKind = if ($IsActivationAction) {
    "azylgo-gcp-runtime-activation-plan"
  }
  else {
    "azylgo-gcp-foundation-bootstrap-plan"
  }
  $contract = [ordered]@{
    schemaVersion = 1
    kind          = $planKind
    projectId     = $ProjectId
    region        = $Region
    module        = [ordered]@{
      path         = "private-ai/infra/gcp-cloud-run"
      sourceSha256 = Get-ModuleSourceDigest
      wrapperSha256 = $wrapperSha256
      tfvarsSha256 = $Inputs.sha256
    }
    terraformState = [ordered]@{
      bucket              = $TerraformStateBucket
      runtimeBucket       = $Inputs.runtimeStateBucket
      separateFromRuntime = $true
      createIfAbsentOnly  = $true
      location            = $Region
      storageClass        = "STANDARD"
      uniformAccess       = $true
      publicAccessPrevention = "enforced"
      versioning          = $true
      softDeleteSeconds   = 604800
      backend             = [ordered]@{
        type   = "gcs"
        prefix = $BackendPrefix
      }
    }
    terraformGates = [ordered]@{
      provisionResources = $true
      provisionRuntimeCandidate = $IsActivationAction -or $Inputs.provisionRuntimeCandidate
      provisionConnectorCandidate = $IsActivationAction -or $Inputs.provisionConnectorCandidate
      activateRuntime     = $IsActivationAction
      savedPlanOnly       = $true
      deleteOrReplace     = if ($IsActivationAction) {
        "forbiddenExceptExactCandidateAuthorityRevocations"
      } else {
        "forbiddenExceptExactAuthorityMigrations"
      }
      exactCandidateAuthorityRevocations = [ordered]@{
        required = $IsActivationAction
        addresses = @(
          "google_project_iam_member.runtime_evidence_monitoring[0]",
          "google_storage_bucket_iam_member.runtime_evidence_manifest_reader[0]",
          "google_storage_bucket_iam_member.runtime_evidence_phase_b_reader[0]",
          "google_storage_bucket_iam_member.runtime_evidence_launch_reader[0]",
          "google_storage_bucket_iam_member.phase_b_runtime_evidence_launch_reader[0]",
          "google_storage_bucket_iam_member.phase_b_evidence_viewer[0]",
          "google_storage_bucket_iam_member.phase_b_production_preflight_objects[0]",
          "google_storage_bucket_iam_member.runtime_evidence_output_writer[0]",
          "google_storage_bucket_iam_member.runtime_evidence_state_cas[0]",
          "google_secret_manager_secret_iam_member.runtime_evidence_hmac_access[0]",
          "google_compute_firewall.runtime_evidence_private_origin[0]",
          "google_cloud_run_v2_job_iam_member.phase_b_executes_runtime_evidence[0]",
          "google_cloud_run_v2_job_iam_member.phase_b_reads_runtime_evidence[0]"
        )
      }
      exactIamAuthorityHandoff = [ordered]@{
        allowed = -not $IsActivationAction
        from    = "azylgo-image-builder@$ProjectId.iam.gserviceaccount.com"
        to      = "azylgo-ai-release-proof@$ProjectId.iam.gserviceaccount.com"
        addresses = @(
          "google_cloud_run_v2_job_iam_member.builder_updates_preflight[0]",
          "google_cloud_run_v2_job_iam_member.builder_executes_preflight[0]",
          "google_service_account_iam_member.builder_acts_as_preflight[0]"
        )
      }
      exactGithubWifSubjectRestriction = [ordered]@{
        allowed = -not $IsActivationAction
        entries = @(
          [ordered]@{
            address = "google_service_account_iam_member.github_image_release_wif[0]"
            serviceAccountId = "projects/$ProjectId/serviceAccounts/azylgo-image-submit@$ProjectId.iam.gserviceaccount.com"
            from = "principal://iam.googleapis.com/projects/$ExpectedProjectNumber/locations/global/workloadIdentityPools/azylgo-github-main/subject/repo:azylgo/azylgo:environment:private-ai-image-release-phase-a"
            to = "principal://iam.googleapis.com/projects/$ExpectedProjectNumber/locations/global/workloadIdentityPools/azylgo-github-main/subject/repo:azylgo@311873853/azylgo@1319572211:environment:private-ai-image-release-phase-a"
          },
          [ordered]@{
            address = "google_service_account_iam_member.github_phase_b_wif[0]"
            serviceAccountId = "projects/$ProjectId/serviceAccounts/azylgo-ai-release-proof@$ProjectId.iam.gserviceaccount.com"
            from = "principal://iam.googleapis.com/projects/$ExpectedProjectNumber/locations/global/workloadIdentityPools/azylgo-github-main/subject/repo:azylgo/azylgo:environment:private-ai-image-release-phase-b"
            to = "principal://iam.googleapis.com/projects/$ExpectedProjectNumber/locations/global/workloadIdentityPools/azylgo-github-main/subject/repo:azylgo@311873853/azylgo@1319572211:environment:private-ai-image-release-phase-b"
          },
          [ordered]@{
            address = "google_service_account_iam_member.github_wif[0]"
            serviceAccountId = "projects/$ProjectId/serviceAccounts/azylgo-cf-secret-import@$ProjectId.iam.gserviceaccount.com"
            from = "principal://iam.googleapis.com/projects/$ExpectedProjectNumber/locations/global/workloadIdentityPools/azylgo-github-main/subject/repo:azylgo/azylgo:environment:production"
            to = "principal://iam.googleapis.com/projects/$ExpectedProjectNumber/locations/global/workloadIdentityPools/azylgo-github-main/subject/repo:azylgo@311873853/azylgo@1319572211:environment:production"
          }
        )
      }
      exactPhaseBReleaseEvidenceReaderMigration = [ordered]@{
        allowed     = -not $IsActivationAction
        address     = "google_storage_bucket_iam_member.phase_b_evidence_viewer[0]"
        fromRole    = "roles/storage.objectViewer"
        toRole      = "projects/$ProjectId/roles/azylgoPhaseBReleaseEvidenceGet"
        permissions = @("storage.objects.get")
        prefixes    = @("private-ai-release/phase-a/", "private-ai-release/phase-b/")
      }
    }
    secretBoundary = [ordered]@{
      payloadParametersAccepted = $false
      credentialsInBackend      = $false
      rawCliOutputInEvidence    = $false
      ephemeralGcloudUserAccessToken = $true
    }
  }
  $digest = Get-Sha256Text (ConvertTo-CompactJson $contract)
  return [ordered]@{ contract = $contract; digest = $digest }
}

function Assert-ConfirmationDigest {
  if ($ConfirmPlanDigest -cnotmatch "^[a-f0-9]{64}$" -or
      $ConfirmPlanDigest -cne $PlanDigest) {
    Stop-Safely "FOUNDATION_PLAN_DIGEST_CONFIRMATION_MISMATCH"
  }
}

function New-PrivateTempPath {
  param([Parameter(Mandatory = $true)][string]$Suffix)
  if ($Suffix -notmatch "^\.[a-z0-9]+(?:[.-][a-z0-9]+)*$") {
    Stop-Safely "FOUNDATION_TEMP_PATH_INVALID"
  }
  $root = [IO.Path]::GetFullPath([IO.Path]::GetTempPath())
  $candidate = [IO.Path]::Combine($root, "azylgo-gcp-foundation-$([Guid]::NewGuid().ToString('N'))$Suffix")
  if (Test-Path -LiteralPath $candidate) {
    Stop-Safely "FOUNDATION_TEMP_PATH_COLLISION"
  }
  return $candidate
}

function Remove-PrivateTempFile {
  param([string]$Path)
  if ([string]::IsNullOrWhiteSpace($Path) -or -not (Test-Path -LiteralPath $Path)) {
    return
  }
  $resolved = [IO.Path]::GetFullPath($Path)
  $tempRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath())
  if (-not $resolved.StartsWith($tempRoot, [StringComparison]::OrdinalIgnoreCase) -or
      [IO.Path]::GetFileName($resolved) -notmatch "^azylgo-gcp-foundation-[a-f0-9]{32}\.") {
    Stop-Safely "FOUNDATION_TEMP_DELETE_REFUSED"
  }
  Remove-Item -LiteralPath $resolved -Force
}

function New-PrivateTempDirectory {
  $path = New-PrivateTempPath ".tfdata"
  [IO.Directory]::CreateDirectory($path) | Out-Null
  return $path
}

function Remove-PrivateTempDirectory {
  param([string]$Path)
  if ([string]::IsNullOrWhiteSpace($Path) -or -not (Test-Path -LiteralPath $Path)) {
    return
  }
  $resolved = [IO.Path]::GetFullPath($Path)
  $tempRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath())
  $item = Get-Item -LiteralPath $resolved -Force
  if (-not $item.PSIsContainer -or
      -not $resolved.StartsWith($tempRoot, [StringComparison]::OrdinalIgnoreCase) -or
      [IO.Path]::GetFileName($resolved) -notmatch "^azylgo-gcp-foundation-[a-f0-9]{32}\.tfdata$") {
    Stop-Safely "FOUNDATION_TEMP_DIRECTORY_DELETE_REFUSED"
  }
  [IO.Directory]::Delete($resolved, $true)
}

function Get-ExactTool {
  param([Parameter(Mandatory = $true)][string]$Name)
  $command = Get-Command -Name $Name -CommandType Application -ErrorAction SilentlyContinue |
    Select-Object -First 1
  if ($null -eq $command -or [string]::IsNullOrWhiteSpace($command.Source)) {
    Stop-Safely "FOUNDATION_TOOLING_UNAVAILABLE"
  }
  return $command.Source
}

function Invoke-BoundedNative {
  param(
    [Parameter(Mandatory = $true)][string]$Executable,
    [Parameter(Mandatory = $true)][string[]]$Arguments
  )
  $stdoutPath = New-PrivateTempPath ".stdout"
  $stderrPath = New-PrivateTempPath ".stderr"
  try {
    & $Executable @Arguments 1> $stdoutPath 2> $stderrPath
    $exitCode = $LASTEXITCODE
    $stdoutItem = Get-Item -LiteralPath $stdoutPath
    $stderrItem = Get-Item -LiteralPath $stderrPath
    if ($stdoutItem.Length -gt 33554432 -or $stderrItem.Length -gt 1048576) {
      Stop-Safely "FOUNDATION_TOOL_OUTPUT_TOO_LARGE"
    }
    return [ordered]@{
      exitCode = [int]$exitCode
      stdout   = [IO.File]::ReadAllText($stdoutPath, [Text.Encoding]::UTF8)
      stderr   = [IO.File]::ReadAllText($stderrPath, [Text.Encoding]::UTF8)
    }
  }
  finally {
    Remove-PrivateTempFile $stdoutPath
    Remove-PrivateTempFile $stderrPath
  }
}

function Invoke-RequiredNative {
  param(
    [Parameter(Mandatory = $true)][string]$Executable,
    [Parameter(Mandatory = $true)][string[]]$Arguments,
    [Parameter(Mandatory = $true)][string]$Failure
  )
  $result = Invoke-BoundedNative -Executable $Executable -Arguments $Arguments
  if ($result.exitCode -ne 0) {
    Stop-Safely $Failure
  }
  return $result
}

function ConvertFrom-ExactJson {
  param(
    [Parameter(Mandatory = $true)][string]$Value,
    [Parameter(Mandatory = $true)][string]$Failure
  )
  try {
    return $Value | ConvertFrom-Json -Depth 50
  }
  catch {
    Stop-Safely $Failure
  }
}

function Get-Tooling {
  $terraform = Get-ExactTool "terraform"
  $gcloud = Get-ExactTool "gcloud"
  $terraformVersionResult = Invoke-RequiredNative -Executable $terraform -Arguments @("version", "-json") `
    -Failure "FOUNDATION_TERRAFORM_VERSION_FAILED"
  $terraformVersion = ConvertFrom-ExactJson $terraformVersionResult.stdout "FOUNDATION_TERRAFORM_VERSION_INVALID"
  $parsedTerraformVersion = $null
  if (-not [Version]::TryParse([string]$terraformVersion.terraform_version,
      [ref]$parsedTerraformVersion) -or
      $parsedTerraformVersion -lt [Version]"1.11.4" -or $parsedTerraformVersion -ge [Version]"2.0.0") {
    Stop-Safely "FOUNDATION_TERRAFORM_VERSION_UNSUPPORTED"
  }
  $gcloudVersionResult = Invoke-RequiredNative -Executable $gcloud -Arguments @("version", "--format=json") `
    -Failure "FOUNDATION_GCLOUD_VERSION_FAILED"
  $gcloudVersion = ConvertFrom-ExactJson $gcloudVersionResult.stdout "FOUNDATION_GCLOUD_VERSION_INVALID"
  if ([string]::IsNullOrWhiteSpace([string]$gcloudVersion."Google Cloud SDK")) {
    Stop-Safely "FOUNDATION_GCLOUD_VERSION_INVALID"
  }
  return [ordered]@{
    terraform       = $terraform
    gcloud          = $gcloud
    terraformDigest = Get-Sha256Text ([string]$terraformVersion.terraform_version)
    gcloudDigest    = Get-Sha256Text ([string]$gcloudVersion."Google Cloud SDK")
  }
}

function Test-ExactLabels {
  param($Labels)
  if ($null -eq $Labels) {
    return $false
  }
  $properties = @($Labels.PSObject.Properties)
  if ($properties.Count -ne $ExpectedLabels.Count) {
    return $false
  }
  foreach ($entry in $ExpectedLabels.GetEnumerator()) {
    $property = $Labels.PSObject.Properties[$entry.Key]
    if ($null -eq $property -or [string]$property.Value -cne [string]$entry.Value) {
      return $false
    }
  }
  return $true
}

function Get-GcpFoundationState {
  param([Parameter(Mandatory = $true)]$Tooling)
  $projectResult = Invoke-RequiredNative -Executable $Tooling.gcloud -Arguments @(
    "projects", "describe", $ProjectId, "--format=json", "--quiet"
  ) -Failure "FOUNDATION_GCP_PROJECT_READ_FAILED"
  $project = ConvertFrom-ExactJson $projectResult.stdout "FOUNDATION_GCP_PROJECT_RESPONSE_INVALID"
  if ([string]$project.projectId -cne $ProjectId -or [string]$project.lifecycleState -cne "ACTIVE" -or
      [string]$project.projectNumber -cne $ExpectedProjectNumber) {
    Stop-Safely "FOUNDATION_GCP_PROJECT_CONFLICT"
  }
  $bucketResult = Invoke-BoundedNative -Executable $Tooling.gcloud -Arguments @(
    "storage", "buckets", "describe", "gs://$TerraformStateBucket", "--raw", "--format=json", "--quiet"
  )
  if ($bucketResult.exitCode -ne 0) {
    $safeMissingSignal = "$($bucketResult.stdout)`n$($bucketResult.stderr)"
    if ($safeMissingSignal -notmatch "(?i)(?:\b404\b|not[ -]?found|does not exist)") {
      Stop-Safely "FOUNDATION_TERRAFORM_STATE_BUCKET_READ_FAILED"
    }
    return [ordered]@{
      projectNumber = [string]$project.projectNumber
      bucketStatus  = "absent"
    }
  }
  $bucket = ConvertFrom-ExactJson $bucketResult.stdout "FOUNDATION_TERRAFORM_STATE_BUCKET_RESPONSE_INVALID"
  $exact = [string]$bucket.name -ceq $TerraformStateBucket -and
    [string]$bucket.projectNumber -ceq [string]$project.projectNumber -and
    ([string]$bucket.location).ToLowerInvariant() -ceq $Region -and
    [string]$bucket.storageClass -ceq "STANDARD" -and
    $bucket.iamConfiguration.uniformBucketLevelAccess.enabled -eq $true -and
    [string]$bucket.iamConfiguration.publicAccessPrevention -ceq "enforced" -and
    $bucket.versioning.enabled -eq $true -and
    [int64]$bucket.softDeletePolicy.retentionDurationSeconds -eq 604800 -and
    (Test-ExactLabels $bucket.labels)
  if (-not $exact) {
    Stop-Safely "FOUNDATION_TERRAFORM_STATE_BUCKET_CONFLICT"
  }
  return [ordered]@{
    projectNumber = [string]$project.projectNumber
    bucketStatus  = "exact-existing"
  }
}

function Assert-ActivationRequiredApis {
  param([Parameter(Mandatory = $true)]$Tooling)
  $result = Invoke-RequiredNative -Executable $Tooling.gcloud -Arguments @(
    "services", "list", "--enabled", "--project=$ProjectId",
    "--filter=config.name=vpcaccess.googleapis.com", "--format=json", "--quiet"
  ) -Failure "ACTIVATION_REQUIRED_API_READ_FAILED"
  $parsed = ConvertFrom-ExactJson $result.stdout "ACTIVATION_REQUIRED_API_RESPONSE_INVALID"
  $services = @($parsed)
  if ($services.Count -ne 1 -or
      [string]$services[0].config.name -cne "vpcaccess.googleapis.com") {
    Stop-Safely "ACTIVATION_REQUIRED_API_NOT_ENABLED"
  }
}

function Test-ExactJsonProperties {
  param(
    [Parameter(Mandatory = $true)]$Value,
    [Parameter(Mandatory = $true)][string[]]$Names
  )
  if ($Value -isnot [Management.Automation.PSCustomObject]) {
    return $false
  }
  $actual = @($Value.PSObject.Properties.Name | Sort-Object)
  $expected = @($Names | Sort-Object)
  return (ConvertTo-CompactJson $actual) -ceq (ConvertTo-CompactJson $expected)
}

function Assert-ActivationPromotionContract {
  param(
    [Parameter(Mandatory = $true)]$Tooling,
    [Parameter(Mandatory = $true)]$Inputs
  )
  $sourceSha = [string]$Inputs.runtimeImageSourceSha
  $reviewSha = [string]$Inputs.runtimeReviewSha
  $promotionSha = [string]$Inputs.runtimePromotionSha
  $manifestObject = [string]$Inputs.runtimeProductionManifestObject
  $manifestRawSha256 = [string]$Inputs.runtimeProductionManifestRawSha256
  $manifestCanonicalSha256 = [string]$Inputs.runtimeProductionManifestCanonicalSha256
  $receiptObject = [string]$Inputs.runtimeStageProductionReceiptObject
  $receiptSha256 = [string]$Inputs.runtimeStageProductionReceiptSha256
  $bucket = "azylgo-private-ai-20260831-runtime-manifest-eu"
  $manifestPattern = "^gs://$bucket/runtime-candidates/$sourceSha/reviews/$reviewSha/promotions/$promotionSha/$manifestCanonicalSha256/model-manifest\.production\.json#[1-9][0-9]*$"
  $receiptPattern = "^gs://$bucket/runtime-candidates/$sourceSha/reviews/$reviewSha/promotions/$promotionSha/release-controller/stage-production/[1-9][0-9]*/[1-9][0-9]*/$receiptSha256/receipt\.json#[1-9][0-9]*$"
  if ($sourceSha -cnotmatch "^[a-f0-9]{40}$" -or $reviewSha -cnotmatch "^[a-f0-9]{40}$" -or
      $promotionSha -cnotmatch "^[a-f0-9]{40}$" -or $sourceSha -ceq $reviewSha -or
      $sourceSha -ceq $promotionSha -or $reviewSha -ceq $promotionSha -or
      $manifestRawSha256 -cnotmatch "^[a-f0-9]{64}$" -or
      $manifestCanonicalSha256 -cnotmatch "^[a-f0-9]{64}$" -or $receiptSha256 -cnotmatch "^[a-f0-9]{64}$" -or
      $manifestObject -cnotmatch $manifestPattern -or $receiptObject -cnotmatch $receiptPattern) {
    Stop-Safely "ACTIVATION_PROMOTION_INPUTS_INVALID"
  }
  $receiptFile = New-PrivateTempPath ".stage-production-receipt.json"
  $manifestFile = New-PrivateTempPath ".production-manifest.json"
  $preflightFile = New-PrivateTempPath ".production-preflight.json"
  try {
    Invoke-RequiredNative -Executable $Tooling.gcloud -Arguments @(
      "storage", "cp", $receiptObject, $receiptFile, "--no-clobber", "--quiet"
    ) -Failure "ACTIVATION_STAGE_PRODUCTION_RECEIPT_READ_FAILED" | Out-Null
    Invoke-RequiredNative -Executable $Tooling.gcloud -Arguments @(
      "storage", "cp", $manifestObject, $manifestFile, "--no-clobber", "--quiet"
    ) -Failure "ACTIVATION_PRODUCTION_MANIFEST_READ_FAILED" | Out-Null
    $receiptActualSha256 = (Get-FileHash -LiteralPath $receiptFile -Algorithm SHA256).Hash.ToLowerInvariant()
    $manifestActualSha256 = (Get-FileHash -LiteralPath $manifestFile -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($receiptActualSha256 -cne $receiptSha256 -or $manifestActualSha256 -cne $manifestRawSha256) {
      Stop-Safely "ACTIVATION_PROMOTION_RAW_SHA256_MISMATCH"
    }
    $receiptBytes = [IO.File]::ReadAllBytes($receiptFile)
    $manifestBytes = [IO.File]::ReadAllBytes($manifestFile)
    if ($receiptBytes.Length -lt 2 -or $receiptBytes.Length -gt 1048576 -or
        $manifestBytes.Length -lt 2 -or $manifestBytes.Length -gt 10485760 -or
        $receiptBytes[$receiptBytes.Length - 1] -ne 0x0A -or
        $manifestBytes[$manifestBytes.Length - 1] -ne 0x0A) {
      Stop-Safely "ACTIVATION_PROMOTION_CANONICAL_BYTES_INVALID"
    }
    $receipt = ConvertFrom-ExactJson ([Text.Encoding]::UTF8.GetString($receiptBytes)) `
      "ACTIVATION_STAGE_PRODUCTION_RECEIPT_JSON_INVALID"
    if (-not (Test-ExactJsonProperties $receipt @(
          "schemaVersion", "status", "sourceSha", "reviewSha", "promotionSha", "activationAllowedByThisRecordAlone",
          "request", "stageCandidateReceipt", "verificationReceipt", "promotionBundle", "production",
          "workflow", "mutations", "contentFree"
        )) -or
        [string]$receipt.schemaVersion -cne "azylgo.private-ai.runtime-stage-production-receipt.v3" -or
        [string]$receipt.status -cne "verified" -or [string]$receipt.sourceSha -cne $sourceSha -or
        [string]$receipt.reviewSha -cne $reviewSha -or
        [string]$receipt.promotionSha -cne $promotionSha -or
        [bool]$receipt.activationAllowedByThisRecordAlone -ne $false -or [bool]$receipt.contentFree -ne $true -or
        -not (Test-ExactJsonProperties $receipt.production @(
          "manifest", "profile", "boundary", "preflightAttestation", "preflightExecution", "preflightManifestInput"
        )) -or
        -not (Test-ExactJsonProperties $receipt.production.manifest @("object", "rawSha256", "canonicalSha256")) -or
        [string]$receipt.production.manifest.object -cne $manifestObject -or
        [string]$receipt.production.manifest.rawSha256 -cne $manifestRawSha256 -or
        [string]$receipt.production.manifest.canonicalSha256 -cne $manifestCanonicalSha256 -or
        -not (Test-ExactJsonProperties $receipt.workflow @(
          "repository", "ref", "eventName", "workflow", "workflowSha", "runId", "runAttempt"
        )) -or [string]$receipt.workflow.repository -cne "azylgo/azylgo" -or
        [string]$receipt.workflow.ref -cne "refs/heads/main" -or
        [string]$receipt.workflow.eventName -cne "workflow_dispatch" -or
        [string]$receipt.workflow.workflow -cne ".github/workflows/private-ai-runtime-release.yml" -or
        [string]$receipt.workflow.workflowSha -cne $promotionSha -or
        [string]$receipt.workflow.runId -cnotmatch "^[1-9][0-9]*$" -or
        [string]$receipt.workflow.runAttempt -cnotmatch "^[1-9][0-9]*$" -or
        -not (Test-ExactJsonProperties $receipt.mutations @(
          "createOrVerifyExactExisting", "objectsCreatedOrVerified", "readbackVerified",
          "oneShotPreflightExecutions", "preflightJobScrubbed"
        )) -or
        [bool]$receipt.mutations.createOrVerifyExactExisting -ne $true -or
        [int64]$receipt.mutations.objectsCreatedOrVerified -ne 7 -or
        [bool]$receipt.mutations.readbackVerified -ne $true -or
        [int64]$receipt.mutations.oneShotPreflightExecutions -ne 1 -or
        [bool]$receipt.mutations.preflightJobScrubbed -ne $true) {
      Stop-Safely "ACTIVATION_STAGE_PRODUCTION_RECEIPT_CONTRACT_INVALID"
    }
    $preflight = $receipt.production.preflightAttestation
    if (-not (Test-ExactJsonProperties $preflight @(
          "object", "rawSha256", "canonicalSha256", "deploymentDigest"
        )) -or
        -not (Test-ExactJsonProperties $receipt.production.preflightExecution @("object", "sha256")) -or
        -not (Test-ExactJsonProperties $receipt.production.preflightManifestInput @("object", "sha256")) -or
        [string]$receipt.production.preflightExecution.object -cnotmatch "^gs://$ProjectId-release-evidence-eu/private-ai-release/phase-b/$sourceSha/.+/stage-production-preflight/$reviewSha/$promotionSha/[1-9][0-9]*/[1-9][0-9]*/$manifestCanonicalSha256/execution\.json#[1-9][0-9]*$" -or
        [string]$receipt.production.preflightExecution.sha256 -cnotmatch "^[a-f0-9]{64}$" -or
        [string]$receipt.production.preflightManifestInput.object -cnotmatch "^gs://$ProjectId-release-evidence-eu/private-ai-release/phase-b/$sourceSha/.+/stage-production-preflight/$reviewSha/$promotionSha/[1-9][0-9]*/[1-9][0-9]*/$manifestCanonicalSha256/model-manifest\.production\.json#[1-9][0-9]*$" -or
        [string]$receipt.production.preflightManifestInput.sha256 -cne $manifestRawSha256) {
      Stop-Safely "ACTIVATION_PRODUCTION_PREFLIGHT_REFERENCE_INVALID"
    }
    $preflightObject = [string]$preflight.object
    $preflightRawSha256 = [string]$preflight.rawSha256
    $preflightCanonicalSha256 = [string]$preflight.canonicalSha256
    $deploymentDigest = [string]$preflight.deploymentDigest
    $preflightPattern = "^gs://azylgo-private-ai-models-eu-20260831/release/activation-preflight/$sourceSha/reviews/$reviewSha/promotions/$promotionSha/$manifestCanonicalSha256/$deploymentDigest/$preflightCanonicalSha256/preflight\.json#[1-9][0-9]*$"
    if ($preflightRawSha256 -cnotmatch "^[a-f0-9]{64}$" -or
        $preflightCanonicalSha256 -cnotmatch "^[a-f0-9]{64}$" -or
        $deploymentDigest -cnotmatch "^[a-f0-9]{64}$" -or $preflightObject -cnotmatch $preflightPattern) {
      Stop-Safely "ACTIVATION_PRODUCTION_PREFLIGHT_REFERENCE_INVALID"
    }
    Invoke-RequiredNative -Executable $Tooling.gcloud -Arguments @(
      "storage", "cp", $preflightObject, $preflightFile, "--no-clobber", "--quiet"
    ) -Failure "ACTIVATION_PRODUCTION_PREFLIGHT_READ_FAILED" | Out-Null
    $preflightActualRawSha256 = (Get-FileHash -LiteralPath $preflightFile -Algorithm SHA256).Hash.ToLowerInvariant()
    $preflightBytes = [IO.File]::ReadAllBytes($preflightFile)
    if ($preflightActualRawSha256 -cne $preflightRawSha256 -or $preflightBytes.Length -lt 3 -or
        $preflightBytes.Length -gt 1048576 -or $preflightBytes[$preflightBytes.Length - 1] -ne 0x0A) {
      Stop-Safely "ACTIVATION_PRODUCTION_PREFLIGHT_RAW_SHA256_MISMATCH"
    }
    $preflightCanonicalBytes = [byte[]]::new($preflightBytes.Length - 1)
    [Array]::Copy($preflightBytes, 0, $preflightCanonicalBytes, 0, $preflightCanonicalBytes.Length)
    $preflightActualCanonicalSha256 = [Convert]::ToHexString(
      [Security.Cryptography.SHA256]::HashData($preflightCanonicalBytes)
    ).ToLowerInvariant()
    $preflightValue = ConvertFrom-ExactJson ([Text.Encoding]::UTF8.GetString($preflightBytes)) `
      "ACTIVATION_PRODUCTION_PREFLIGHT_JSON_INVALID"
    $manifestValue = ConvertFrom-ExactJson ([Text.Encoding]::UTF8.GetString($manifestBytes)) `
      "ACTIVATION_PRODUCTION_MANIFEST_JSON_INVALID"
    if ($preflightActualCanonicalSha256 -cne $preflightCanonicalSha256 -or
        -not (Test-ExactJsonProperties $preflightValue @(
          "schemaVersion", "status", "manifestId", "manifestDigest", "modelCount", "inferenceOnly",
          "transportProfile", "deploymentProfile", "deploymentDigest"
        )) -or [string]$preflightValue.schemaVersion -cne "azylgo.private-ai.preflight.v1" -or
        [string]$preflightValue.status -cne "ok" -or
        [string]$preflightValue.manifestId -cne [string]$manifestValue.manifestId -or
        [string]$preflightValue.manifestDigest -cne $manifestCanonicalSha256 -or
        [int64]$preflightValue.modelCount -ne @($manifestValue.models).Count -or
        [bool]$preflightValue.inferenceOnly -ne $true -or
        [string]$preflightValue.transportProfile -cne "private-tunnel-hmac" -or
        [string]$preflightValue.deploymentProfile -cne [string]$manifestValue.deploymentProfile.profileId -or
        [string]$preflightValue.deploymentDigest -cne $deploymentDigest) {
      Stop-Safely "ACTIVATION_PRODUCTION_PREFLIGHT_CONTRACT_INVALID"
    }
    return [ordered]@{
      verified                       = $true
      sourceSha                      = $sourceSha
      reviewSha                      = $reviewSha
      promotionSha                   = $promotionSha
      receiptRawSha256               = $receiptSha256
      manifestRawSha256              = $manifestRawSha256
      manifestCanonicalSha256        = $manifestCanonicalSha256
      receiptGenerationQualified     = $true
      manifestGenerationQualified    = $true
      activationAllowedByReceiptAlone = $false
      preflightObject                 = $preflightObject
      preflightObjectPath             = $preflightObject.Substring(
        "gs://azylgo-private-ai-models-eu-20260831/".Length,
        $preflightObject.LastIndexOf("#") - "gs://azylgo-private-ai-models-eu-20260831/".Length
      )
      preflightRawSha256              = $preflightRawSha256
      preflightCanonicalSha256        = $preflightCanonicalSha256
      deploymentDigest                = $deploymentDigest
    }
  }
  finally {
    Remove-PrivateTempFile $receiptFile
    Remove-PrivateTempFile $manifestFile
    Remove-PrivateTempFile $preflightFile
  }
}

function New-ExactTerraformStateBucket {
  param([Parameter(Mandatory = $true)]$Tooling)
  Invoke-RequiredNative -Executable $Tooling.gcloud -Arguments @(
    "storage", "buckets", "create", "gs://$TerraformStateBucket",
    "--project=$ProjectId", "--location=$Region", "--default-storage-class=STANDARD",
    "--uniform-bucket-level-access", "--public-access-prevention", "--soft-delete-duration=7d",
    "--quiet"
  ) -Failure "FOUNDATION_TERRAFORM_STATE_BUCKET_CREATE_FAILED" | Out-Null
  $labelValue = ($ExpectedLabels.GetEnumerator() | ForEach-Object { "$($_.Key)=$($_.Value)" }) -join ","
  Invoke-RequiredNative -Executable $Tooling.gcloud -Arguments @(
    "storage", "buckets", "update", "gs://$TerraformStateBucket", "--project=$ProjectId",
    "--versioning", "--uniform-bucket-level-access", "--public-access-prevention",
    "--soft-delete-duration=7d", "--update-labels=$labelValue", "--quiet"
  ) -Failure "FOUNDATION_TERRAFORM_STATE_BUCKET_HARDEN_FAILED" | Out-Null
}

function Write-BackendConfig {
  param([Parameter(Mandatory = $true)][string]$Path)
  $content = "bucket = `"$TerraformStateBucket`"`nprefix = `"$BackendPrefix`"`n"
  $bytes = [Text.UTF8Encoding]::new($false).GetBytes($content)
  $stream = [IO.File]::Open($Path, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write,
    [IO.FileShare]::None)
  try {
    $stream.Write($bytes, 0, $bytes.Length)
    $stream.Flush($true)
  }
  finally {
    $stream.Dispose()
  }
}

function Assert-NoSecretPayloadFields {
  param($Value)
  $forbidden = @("secret_data", "secret_payload", "private_key_data", "credentials_json", "access_token")
  if ($null -eq $Value) {
    return
  }
  if ($Value -is [Collections.IEnumerable] -and $Value -isnot [string] -and
      $Value -isnot [Management.Automation.PSCustomObject]) {
    foreach ($item in $Value) {
      Assert-NoSecretPayloadFields $item
    }
    return
  }
  if ($Value -is [Management.Automation.PSCustomObject]) {
    foreach ($property in $Value.PSObject.Properties) {
      if ($forbidden -contains $property.Name.ToLowerInvariant()) {
        Stop-Safely "FOUNDATION_TERRAFORM_PLAN_SECRET_PAYLOAD_FIELD"
      }
      Assert-NoSecretPayloadFields $property.Value
    }
  }
}

function Get-ExactJsonProperty {
  param(
    $Value,
    [Parameter(Mandatory = $true)][string]$Name
  )
  if ($Value -isnot [Management.Automation.PSCustomObject]) {
    return $null
  }
  foreach ($property in $Value.PSObject.Properties) {
    if ($property.Name -ceq $Name) {
      return $property
    }
  }
  return $null
}

function Assert-NoTerraformSecretValuePair {
  param($Actual, $Sensitive)
  $forbidden = @("secret_data", "secret_payload", "private_key_data", "credentials_json", "access_token")
  $actualIsArray = $Actual -is [Collections.IEnumerable] -and $Actual -isnot [string] -and
    $Actual -isnot [Management.Automation.PSCustomObject]
  if ($actualIsArray) {
    $actualItems = @($Actual)
    $sensitiveIsArray = $Sensitive -is [Collections.IEnumerable] -and $Sensitive -isnot [string] -and
      $Sensitive -isnot [Management.Automation.PSCustomObject]
    $sensitiveItems = @()
    if ($sensitiveIsArray) {
      $sensitiveItems = @($Sensitive)
    }
    for ($index = 0; $index -lt $actualItems.Count; $index++) {
      $marker = if ($index -lt $sensitiveItems.Count) { $sensitiveItems[$index] } else { $null }
      Assert-NoTerraformSecretValuePair -Actual $actualItems[$index] -Sensitive $marker
    }
    for ($index = $actualItems.Count; $index -lt $sensitiveItems.Count; $index++) {
      Assert-NoSecretPayloadFields $sensitiveItems[$index]
    }
    if (-not $sensitiveIsArray) {
      Assert-NoSecretPayloadFields $Sensitive
    }
    return
  }
  if ($Actual -is [Management.Automation.PSCustomObject]) {
    $sensitiveObject = if ($Sensitive -is [Management.Automation.PSCustomObject]) { $Sensitive } else { $null }
    foreach ($property in $Actual.PSObject.Properties) {
      $marker = Get-ExactJsonProperty -Value $sensitiveObject -Name $property.Name
      if ($forbidden -contains $property.Name.ToLowerInvariant()) {
        if ($property.Name -cne "secret_data" -or $null -ne $property.Value -or
            $null -eq $marker -or $marker.Value -isnot [bool] -or $marker.Value -ne $true) {
          Stop-Safely "FOUNDATION_TERRAFORM_PLAN_SECRET_PAYLOAD_FIELD"
        }
        continue
      }
      $markerValue = $null
      if ($null -ne $marker) {
        $markerValue = $marker.Value
      }
      Assert-NoTerraformSecretValuePair -Actual $property.Value -Sensitive $markerValue
    }
    if ($null -eq $sensitiveObject) {
      Assert-NoSecretPayloadFields $Sensitive
    }
    else {
      foreach ($marker in $sensitiveObject.PSObject.Properties) {
        $property = Get-ExactJsonProperty -Value $Actual -Name $marker.Name
        if ($forbidden -contains $marker.Name.ToLowerInvariant()) {
          if ($marker.Name -cne "secret_data" -or $null -eq $property -or
              $null -ne $property.Value -or $marker.Value -isnot [bool] -or
              $marker.Value -ne $true) {
            Stop-Safely "FOUNDATION_TERRAFORM_PLAN_SECRET_PAYLOAD_FIELD"
          }
          continue
        }
        if ($null -eq $property) {
          Assert-NoSecretPayloadFields $marker.Value
        }
      }
    }
    return
  }
  Assert-NoSecretPayloadFields $Actual
  Assert-NoSecretPayloadFields $Sensitive
}

function Assert-NoTerraformPlanSecretPayloadFields {
  param($Value)
  $forbidden = @("secret_data", "secret_payload", "private_key_data", "credentials_json", "access_token")
  if ($null -eq $Value) {
    return
  }
  if ($Value -is [Collections.IEnumerable] -and $Value -isnot [string] -and
      $Value -isnot [Management.Automation.PSCustomObject]) {
    foreach ($item in $Value) {
      Assert-NoTerraformPlanSecretPayloadFields $item
    }
    return
  }
  if ($Value -isnot [Management.Automation.PSCustomObject]) {
    return
  }
  $handled = [Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
  foreach ($pair in @(
      [pscustomobject]@{ actual = "values"; sensitive = "sensitive_values" },
      [pscustomobject]@{ actual = "before"; sensitive = "before_sensitive" },
      [pscustomobject]@{ actual = "after"; sensitive = "after_sensitive" }
    )) {
    $actual = Get-ExactJsonProperty -Value $Value -Name $pair.actual
    $sensitive = Get-ExactJsonProperty -Value $Value -Name $pair.sensitive
    if ($null -ne $actual -and $null -ne $sensitive) {
      Assert-NoTerraformSecretValuePair -Actual $actual.Value -Sensitive $sensitive.Value
      [void]$handled.Add($pair.actual)
      [void]$handled.Add($pair.sensitive)
    }
  }
  foreach ($property in $Value.PSObject.Properties) {
    if ($handled.Contains($property.Name)) {
      continue
    }
    if ($forbidden -contains $property.Name.ToLowerInvariant()) {
      Stop-Safely "FOUNDATION_TERRAFORM_PLAN_SECRET_PAYLOAD_FIELD"
    }
    Assert-NoTerraformPlanSecretPayloadFields $property.Value
  }
}

function Test-ExactPhaseBAuthorityHandoff {
  param(
    [Parameter(Mandatory = $true)]$Resource,
    [Parameter(Mandatory = $true)][object[]]$Actions
  )
  if ($Actions.Count -ne 2 -or
      -not ($Actions -contains "delete") -or
      -not ($Actions -contains "create")) {
    return $false
  }
  $allowed = @{
    "google_cloud_run_v2_job_iam_member.builder_updates_preflight[0]" = "roles/run.developer"
    "google_cloud_run_v2_job_iam_member.builder_executes_preflight[0]" = "roles/run.invoker"
    "google_service_account_iam_member.builder_acts_as_preflight[0]" = "roles/iam.serviceAccountUser"
  }
  $address = [string]$Resource.address
  if (-not $allowed.ContainsKey($address)) {
    return $false
  }
  $before = $Resource.change.before
  $after = $Resource.change.after
  $expectedBefore = "serviceAccount:azylgo-image-builder@$ProjectId.iam.gserviceaccount.com"
  $expectedAfter = "serviceAccount:azylgo-ai-release-proof@$ProjectId.iam.gserviceaccount.com"
  if ([string]$before.member -cne $expectedBefore -or
      [string]$after.member -cne $expectedAfter -or
      [string]$before.role -cne $allowed[$address] -or
      [string]$after.role -cne $allowed[$address]) {
    return $false
  }
  if ($address.StartsWith("google_cloud_run_v2_job_iam_member.")) {
    # The Google provider may persist the same Cloud Run job either as its short
    # name or as the fully-qualified REST resource name. Accept only those two
    # exact representations; all other replacements remain forbidden.
    $expectedJobName = "azylgo-private-ai-distributed-preflight"
    $expectedQualifiedJobName = "projects/$ProjectId/locations/$Region/jobs/$expectedJobName"
    $beforeJobName = [string]$before.name
    return (
      [string]$before.project -cne "" -and
      [string]$before.project -ceq $ProjectId -and [string]$after.project -ceq $ProjectId -and
      [string]$before.location -ceq $Region -and [string]$after.location -ceq $Region -and
      @($expectedJobName, $expectedQualifiedJobName) -ccontains $beforeJobName -and
      [string]$after.name -ceq $expectedJobName
    )
  }
  $expectedServiceAccount = "projects/$ProjectId/serviceAccounts/azylgo-ai-preflight@$ProjectId.iam.gserviceaccount.com"
  return (
    [string]$before.service_account_id -ceq $expectedServiceAccount -and
    [string]$after.service_account_id -ceq $expectedServiceAccount
  )
}

function Test-ExactGithubWifSubjectRestriction {
  param(
    [Parameter(Mandatory = $true)]$Resource,
    [Parameter(Mandatory = $true)][object[]]$Actions,
    [Parameter(Mandatory = $true)][string]$ProjectNumber
  )
  if ($Actions.Count -ne 2 -or
      -not ($Actions -contains "delete") -or
      -not ($Actions -contains "create") -or
      $ProjectNumber -cnotmatch "^[1-9][0-9]{5,19}$") {
    return $false
  }
  $allowed = @{
    "google_service_account_iam_member.github_image_release_wif[0]" = [ordered]@{
      serviceAccount = "azylgo-image-submit@$ProjectId.iam.gserviceaccount.com"
      legacySubject  = "repo:azylgo/azylgo:environment:private-ai-image-release-phase-a"
      subject        = "repo:azylgo@311873853/azylgo@1319572211:environment:private-ai-image-release-phase-a"
    }
    "google_service_account_iam_member.github_phase_b_wif[0]" = [ordered]@{
      serviceAccount = "azylgo-ai-release-proof@$ProjectId.iam.gserviceaccount.com"
      legacySubject  = "repo:azylgo/azylgo:environment:private-ai-image-release-phase-b"
      subject        = "repo:azylgo@311873853/azylgo@1319572211:environment:private-ai-image-release-phase-b"
    }
    "google_service_account_iam_member.github_wif[0]" = [ordered]@{
      serviceAccount = "azylgo-cf-secret-import@$ProjectId.iam.gserviceaccount.com"
      legacySubject  = "repo:azylgo/azylgo:environment:production"
      subject        = "repo:azylgo@311873853/azylgo@1319572211:environment:production"
    }
  }
  $address = [string]$Resource.address
  if (-not $allowed.ContainsKey($address)) {
    return $false
  }
  $before = $Resource.change.before
  $after = $Resource.change.after
  $pool = "iam.googleapis.com/projects/$ProjectNumber/locations/global/workloadIdentityPools/azylgo-github-main"
  $expectedBefore = "principal://$pool/subject/$($allowed[$address].legacySubject)"
  $expectedAfter = "principal://$pool/subject/$($allowed[$address].subject)"
  $expectedServiceAccountId = "projects/$ProjectId/serviceAccounts/$($allowed[$address].serviceAccount)"
  return (
    [string]$before.member -ceq $expectedBefore -and
    [string]$after.member -ceq $expectedAfter -and
    [string]$before.role -ceq "roles/iam.workloadIdentityUser" -and
    [string]$after.role -ceq "roles/iam.workloadIdentityUser" -and
    [string]$before.service_account_id -ceq $expectedServiceAccountId -and
    [string]$after.service_account_id -ceq $expectedServiceAccountId
  )
}

function Test-ExactPhaseBReleaseEvidenceReaderMigration {
  param(
    [Parameter(Mandatory = $true)]$Resource,
    [Parameter(Mandatory = $true)][object[]]$Actions,
    [Parameter(Mandatory = $true)]$Plan
  )
  if ($Actions.Count -ne 2 -or -not ($Actions -contains "delete") -or
      -not ($Actions -contains "create") -or
      [string]$Resource.address -cne "google_storage_bucket_iam_member.phase_b_evidence_viewer[0]") {
    return $false
  }
  $before = $Resource.change.before
  $after = $Resource.change.after
  $member = "serviceAccount:azylgo-ai-release-proof@$ProjectId.iam.gserviceaccount.com"
  $bucket = "$ProjectId-release-evidence-eu"
  $expectedRole = "projects/$ProjectId/roles/azylgoPhaseBReleaseEvidenceGet"
  $expectedExpression = "resource.name.startsWith(`"projects/_/buckets/$bucket/objects/private-ai-release/phase-a/`") || resource.name.startsWith(`"projects/_/buckets/$bucket/objects/private-ai-release/phase-b/`")"
  $expectedDescription = "Phase B receives generation-qualified object references and may get objects only below the immutable Phase-A and Phase-B release prefixes."
  $configurationResources = @($Plan.configuration.root_module.resources | Where-Object {
      [string]$_.address -ceq "google_storage_bucket_iam_member.phase_b_evidence_viewer"
    })
  if ($configurationResources.Count -ne 1) {
    return $false
  }
  $expectedRoleReferences = @(
    "google_project_iam_custom_role.phase_b_release_evidence_reader[0].name",
    "google_project_iam_custom_role.phase_b_release_evidence_reader[0]",
    "google_project_iam_custom_role.phase_b_release_evidence_reader"
  )
  $expectedBucketReferences = @(
    "google_storage_bucket.release_evidence[0].name",
    "google_storage_bucket.release_evidence[0]",
    "google_storage_bucket.release_evidence"
  )
  if ((ConvertTo-CompactJson @($configurationResources[0].expressions.role.references)) -cne
      (ConvertTo-CompactJson $expectedRoleReferences) -or
      (ConvertTo-CompactJson @($configurationResources[0].expressions.bucket.references)) -cne
      (ConvertTo-CompactJson $expectedBucketReferences)) {
    return $false
  }
  $afterUnknownProperty = $Resource.change.PSObject.Properties["after_unknown"]
  $afterRoleUnknown = $false
  if ($null -ne $afterUnknownProperty -and $null -ne $afterUnknownProperty.Value) {
    $roleUnknownProperty = $afterUnknownProperty.Value.PSObject.Properties["role"]
    if ($null -ne $roleUnknownProperty -and -not ($roleUnknownProperty.Value -is [bool])) {
      return $false
    }
    $afterRoleUnknown = $null -ne $roleUnknownProperty -and [bool]$roleUnknownProperty.Value
  }
  $afterRoleProperty = $after.PSObject.Properties["role"]
  $afterRoleKnown = $null -ne $afterRoleProperty -and $afterRoleProperty.Value -is [string] -and
    [string]$afterRoleProperty.Value -ceq $expectedRole -and -not $afterRoleUnknown
  $afterRoleDeferred = ($null -eq $afterRoleProperty -or $null -eq $afterRoleProperty.Value) -and
    $afterRoleUnknown
  $afterConditions = @($after.condition)
  return (
    @($bucket, "b/$bucket") -ccontains [string]$before.bucket -and
    [string]$after.bucket -ceq $bucket -and
    [string]$before.member -ceq $member -and [string]$after.member -ceq $member -and
    [string]$before.role -ceq "roles/storage.objectViewer" -and @($before.condition).Count -eq 0 -and
    ($afterRoleKnown -or $afterRoleDeferred) -and
    $afterConditions.Count -eq 1 -and
    [string]$afterConditions[0].title -ceq "phase-b-exact-release-evidence-prefixes" -and
    [string]$afterConditions[0].expression -ceq $expectedExpression -and
    [string]$afterConditions[0].description -ceq $expectedDescription
  )
}

function Test-ExactCandidateAuthorityRevocation {
  param(
    [Parameter(Mandatory = $true)]$Resource,
    [Parameter(Mandatory = $true)][object[]]$Actions,
    [Parameter(Mandatory = $true)][string]$RuntimeStateBucket,
    [Parameter(Mandatory = $true)][string]$RuntimeImageSourceSha
  )
  if ($Actions.Count -ne 1 -or $Actions[0] -cne "delete" -or
      $null -eq $Resource.change.before -or $null -ne $Resource.change.after) {
    return $false
  }
  $address = [string]$Resource.address
  $before = $Resource.change.before
  $runtimeEvidenceMember = "serviceAccount:azylgo-ai-runtime-evidence@$ProjectId.iam.gserviceaccount.com"
  $phaseBMember = "serviceAccount:azylgo-ai-release-proof@$ProjectId.iam.gserviceaccount.com"
  $releaseEvidenceBucket = "$ProjectId-release-evidence-eu"
  $launchBucket = "$ProjectId-runtime-evidence-launch-eu"
  $jobName = "azylgo-private-ai-runtime-evidence"
  $qualifiedJobName = "projects/$ProjectId/locations/$Region/jobs/$jobName"

  switch -CaseSensitive ($address) {
    "google_project_iam_member.runtime_evidence_monitoring[0]" {
      return [string]$before.project -ceq $ProjectId -and
        [string]$before.role -ceq "projects/$ProjectId/roles/azylgoRuntimeEvidenceMonitoring" -and
        [string]$before.member -ceq $runtimeEvidenceMember
    }
    "google_storage_bucket_iam_member.runtime_evidence_manifest_reader[0]" {
      return [string]$before.bucket -ceq "azylgo-private-ai-20260831-runtime-manifest-eu" -and
        [string]$before.role -ceq "projects/$ProjectId/roles/azylgoRuntimeEvidenceObjectReader" -and
        [string]$before.member -ceq $runtimeEvidenceMember
    }
    "google_storage_bucket_iam_member.runtime_evidence_phase_b_reader[0]" {
      return [string]$before.bucket -ceq $releaseEvidenceBucket -and
        [string]$before.role -ceq "projects/$ProjectId/roles/azylgoRuntimeEvidenceObjectReader" -and
        [string]$before.member -ceq $runtimeEvidenceMember
    }
    "google_storage_bucket_iam_member.runtime_evidence_launch_reader[0]" {
      return [string]$before.bucket -ceq $launchBucket -and
        [string]$before.role -ceq "projects/$ProjectId/roles/azylgoRuntimeEvidenceObjectReader" -and
        [string]$before.member -ceq $runtimeEvidenceMember
    }
    "google_storage_bucket_iam_member.phase_b_runtime_evidence_launch_reader[0]" {
      $conditions = @($before.condition)
      return [string]$before.bucket -ceq $launchBucket -and
        [string]$before.role -ceq "projects/$ProjectId/roles/azylgoRuntimeEvidenceObjectReader" -and
        [string]$before.member -ceq $phaseBMember -and $conditions.Count -eq 1 -and
        [string]$conditions[0].title -ceq "exact-phase-b-runtime-evidence-launch-object" -and
        [string]$conditions[0].expression -cmatch "^resource\.name == `"projects/_/buckets/$([Text.RegularExpressions.Regex]::Escape($launchBucket))/objects/runtime-evidence-launch/[a-f0-9]{40}/launch\.json`"$"
    }
    "google_storage_bucket_iam_member.phase_b_evidence_viewer[0]" {
      $conditions = @($before.condition)
      $expectedExpression = "resource.name.startsWith(`"projects/_/buckets/$releaseEvidenceBucket/objects/private-ai-release/phase-a/`") || resource.name.startsWith(`"projects/_/buckets/$releaseEvidenceBucket/objects/private-ai-release/phase-b/`")"
      return [string]$before.bucket -ceq $releaseEvidenceBucket -and
        [string]$before.role -ceq "projects/$ProjectId/roles/azylgoPhaseBReleaseEvidenceGet" -and
        [string]$before.member -ceq $phaseBMember -and $conditions.Count -eq 1 -and
        [string]$conditions[0].title -ceq "phase-b-exact-release-evidence-prefixes" -and
        [string]$conditions[0].expression -ceq $expectedExpression
    }
    "google_storage_bucket_iam_member.phase_b_production_preflight_objects[0]" {
      $conditions = @($before.condition)
      $expectedExpression = "resource.name.startsWith(`"projects/_/buckets/azylgo-private-ai-models-eu-20260831/objects/release/activation-preflight/$RuntimeImageSourceSha/`")"
      return [string]$before.bucket -ceq "azylgo-private-ai-models-eu-20260831" -and
        [string]$before.role -ceq "projects/$ProjectId/roles/azylgoProductionPreflightObjects" -and
        [string]$before.member -ceq $phaseBMember -and $conditions.Count -eq 1 -and
        [string]$conditions[0].title -ceq "exact-s0-production-preflight-create-get" -and
        [string]$conditions[0].expression -ceq $expectedExpression
    }
    "google_storage_bucket_iam_member.runtime_evidence_output_writer[0]" {
      return [string]$before.bucket -ceq $releaseEvidenceBucket -and
        [string]$before.role -ceq "projects/$ProjectId/roles/azylgoRuntimeEvidenceObjectWriter" -and
        [string]$before.member -ceq $runtimeEvidenceMember
    }
    "google_storage_bucket_iam_member.runtime_evidence_state_cas[0]" {
      return [string]$before.bucket -ceq $RuntimeStateBucket -and
        [string]$before.role -ceq "projects/$ProjectId/roles/azylgoRuntimeEvidenceCas" -and
        [string]$before.member -ceq $runtimeEvidenceMember
    }
    "google_secret_manager_secret_iam_member.runtime_evidence_hmac_access[0]" {
      $expectedSecretId = "azylgo-private-ai-tunnel-hmac"
      $qualifiedSecretId = "projects/$ProjectId/secrets/$expectedSecretId"
      return @($expectedSecretId, $qualifiedSecretId) -ccontains [string]$before.secret_id -and
        [string]$before.role -ceq "roles/secretmanager.secretAccessor" -and
        [string]$before.member -ceq $runtimeEvidenceMember
    }
    "google_compute_firewall.runtime_evidence_private_origin[0]" {
      return [string]$before.project -ceq $ProjectId -and
        [string]$before.name -ceq "azylgo-ai-run-evidence-origin" -and
        [string]$before.direction -ceq "EGRESS" -and [int64]$before.priority -eq 705
    }
    "google_cloud_run_v2_job_iam_member.phase_b_executes_runtime_evidence[0]" {
      return [string]$before.project -ceq $ProjectId -and [string]$before.location -ceq $Region -and
        @($jobName, $qualifiedJobName) -ccontains [string]$before.name -and
        [string]$before.role -ceq "roles/run.invoker" -and [string]$before.member -ceq $phaseBMember
    }
    "google_cloud_run_v2_job_iam_member.phase_b_reads_runtime_evidence[0]" {
      return [string]$before.project -ceq $ProjectId -and [string]$before.location -ceq $Region -and
        @($jobName, $qualifiedJobName) -ccontains [string]$before.name -and
        [string]$before.role -ceq "projects/$ProjectId/roles/azylgoRuntimeEvidenceRead" -and
        [string]$before.member -ceq $phaseBMember
    }
    default { return $false }
  }
}

function Get-TerraformPlanSummary {
  param(
    [Parameter(Mandatory = $true)]$Tooling,
    [Parameter(Mandatory = $true)][string]$PlanFile,
    [Parameter(Mandatory = $true)][string]$RuntimeStateBucket,
    [Parameter(Mandatory = $true)][string]$ProjectNumber,
    [Parameter(Mandatory = $true)][ValidateSet("Foundation", "Activation")][string]$Mode,
    [string]$ExpectedProductionPreflightObjectPath = ""
  )
  $show = Invoke-RequiredNative -Executable $Tooling.terraform -Arguments @(
    "-chdir=$ModulePath", "show", "-json", $PlanFile
  ) -Failure "FOUNDATION_TERRAFORM_PLAN_READ_FAILED"
  $plan = ConvertFrom-ExactJson $show.stdout "FOUNDATION_TERRAFORM_PLAN_RESPONSE_INVALID"
  Assert-NoTerraformPlanSecretPayloadFields $plan
  $expectedActivation = $Mode -ceq "Activation"
  if ($plan.variables.provision_resources.value -ne $true -or
      $plan.variables.activate_runtime.value -ne $expectedActivation -or
      [string]$plan.variables.project_id.value -cne $ProjectId -or
      [string]$plan.variables.state_bucket_name.value -cne $RuntimeStateBucket -or
      [string]$plan.variables.state_bucket_name.value -ceq $TerraformStateBucket) {
    Stop-Safely "FOUNDATION_TERRAFORM_PLAN_GATES_INVALID"
  }
  $candidateVariable = $plan.variables.PSObject.Properties["provision_runtime_candidate"]
  $connectorVariable = $plan.variables.PSObject.Properties["provision_connector_candidate"]
  $sourceVariable = $plan.variables.PSObject.Properties["runtime_image_source_sha"]
  if ($null -eq $candidateVariable -or $null -eq $connectorVariable -or $null -eq $sourceVariable -or
      $null -eq $candidateVariable.Value.PSObject.Properties["value"] -or
      $null -eq $connectorVariable.Value.PSObject.Properties["value"] -or
      $null -eq $sourceVariable.Value.PSObject.Properties["value"] -or
      -not ($candidateVariable.Value.value -is [bool]) -or
      -not ($connectorVariable.Value.value -is [bool]) -or
      -not ($sourceVariable.Value.value -is [string])) {
    Stop-Safely "FOUNDATION_TERRAFORM_PLAN_RUNTIME_CANDIDATE_INVALID"
  }
  $provisionRuntimeCandidate = [bool]$candidateVariable.Value.value
  $provisionConnectorCandidate = [bool]$connectorVariable.Value.value
  $runtimeImageSourceSha = [string]$sourceVariable.Value.value
  if ($expectedActivation -and (-not $provisionRuntimeCandidate -or -not $provisionConnectorCandidate)) {
    Stop-Safely "ACTIVATION_TERRAFORM_PLAN_GATES_INVALID"
  }
  if ($expectedActivation) {
    $reviewSha = [string]$plan.variables.runtime_review_sha.value
    $promotionSha = [string]$plan.variables.runtime_promotion_sha.value
    $manifestObject = [string]$plan.variables.runtime_production_manifest_object.value
    $manifestRawSha256 = [string]$plan.variables.runtime_production_manifest_raw_sha256.value
    $manifestCanonicalSha256 = [string]$plan.variables.runtime_production_manifest_canonical_sha256.value
    $receiptObject = [string]$plan.variables.runtime_stage_production_receipt_object.value
    $receiptSha256 = [string]$plan.variables.runtime_stage_production_receipt_sha256.value
    $artifactPathsVariable = $plan.variables.PSObject.Properties["artifact_paths"]
    $artifactPaths = if ($null -eq $artifactPathsVariable -or $null -eq $artifactPathsVariable.Value -or
        $null -eq $artifactPathsVariable.Value.PSObject.Properties["value"]) {
      $null
    } else {
      $artifactPathsVariable.Value.value
    }
    $distributedAttestation = if ($null -eq $artifactPaths -or
        $null -eq $artifactPaths.PSObject.Properties["distributed_attestation"]) {
      ""
    } else {
      [string]$artifactPaths.distributed_attestation
    }
    if ($reviewSha -cnotmatch "^[a-f0-9]{40}$" -or $promotionSha -cnotmatch "^[a-f0-9]{40}$" -or
        $reviewSha -ceq $runtimeImageSourceSha -or $promotionSha -ceq $runtimeImageSourceSha -or
        $reviewSha -ceq $promotionSha -or
        $manifestRawSha256 -cnotmatch "^[a-f0-9]{64}$" -or
        $manifestCanonicalSha256 -cnotmatch "^[a-f0-9]{64}$" -or
        $receiptSha256 -cnotmatch "^[a-f0-9]{64}$" -or
        $ExpectedProductionPreflightObjectPath -cnotmatch "^release/activation-preflight/$runtimeImageSourceSha/reviews/$reviewSha/promotions/$promotionSha/$manifestCanonicalSha256/[a-f0-9]{64}/[a-f0-9]{64}/preflight\.json$" -or
        $distributedAttestation -cne $ExpectedProductionPreflightObjectPath -or
        $manifestObject -cnotmatch "^gs://azylgo-private-ai-20260831-runtime-manifest-eu/runtime-candidates/$runtimeImageSourceSha/reviews/$reviewSha/promotions/$promotionSha/$manifestCanonicalSha256/model-manifest\.production\.json#[1-9][0-9]*$" -or
        $receiptObject -cnotmatch "^gs://azylgo-private-ai-20260831-runtime-manifest-eu/runtime-candidates/$runtimeImageSourceSha/reviews/$reviewSha/promotions/$promotionSha/release-controller/stage-production/[1-9][0-9]*/[1-9][0-9]*/$receiptSha256/receipt\.json#[1-9][0-9]*$") {
      Stop-Safely "ACTIVATION_TERRAFORM_PLAN_PROMOTION_INVALID"
    }
  }
  if (($provisionRuntimeCandidate -and $runtimeImageSourceSha -cnotmatch "^[a-f0-9]{40}$") -or
      (-not $provisionRuntimeCandidate -and
        $runtimeImageSourceSha -cnotmatch "^(?:|[a-f0-9]{40})$")) {
    Stop-Safely "FOUNDATION_TERRAFORM_PLAN_RUNTIME_CANDIDATE_INVALID"
  }
  $counts = [ordered]@{
    create = 0; update = 0; read = 0; noOp = 0
    authorityHandoff = 0; wifSubjectRestriction = 0; phaseBReleaseReaderMigration = 0
    candidateAuthorityRevocation = 0
    connectorCandidateExisting = 0; runtimeCandidateExisting = 0; runtimeCandidateUnchanged = 0
  }
  foreach ($resource in @($plan.resource_changes)) {
    $actions = @($resource.change.actions)
    if ([string]$resource.address -ceq "google_cloud_run_v2_job.runtime_evidence[0]" -and
        -not ($actions -contains "create") -and -not ($actions -contains "delete") -and
        $null -ne $resource.change.after) {
      $counts.runtimeCandidateExisting += 1
      if ($actions.Count -eq 1 -and [string]$actions[0] -ceq "no-op") {
        $counts.runtimeCandidateUnchanged += 1
      }
    }
    if ([string]$resource.address -in @(
        "google_cloud_run_v2_worker_pool.cloudflare_connector[0]",
        "google_secret_manager_secret_iam_member.connector_token_access[0]"
      ) -and -not ($actions -contains "create") -and -not ($actions -contains "delete") -and
        $null -ne $resource.change.after) {
      $counts.connectorCandidateExisting += 1
    }
    if ($expectedActivation -and (Test-ExactCandidateAuthorityRevocation -Resource $resource `
        -Actions $actions -RuntimeStateBucket $RuntimeStateBucket `
        -RuntimeImageSourceSha $runtimeImageSourceSha)) {
      $counts.candidateAuthorityRevocation += 1
      continue
    }
    if (-not $expectedActivation -and (Test-ExactPhaseBAuthorityHandoff `
        -Resource $resource -Actions $actions)) {
      $counts.authorityHandoff += 1
      continue
    }
    if (-not $expectedActivation -and (Test-ExactGithubWifSubjectRestriction `
        -Resource $resource -Actions $actions -ProjectNumber $ProjectNumber)) {
      $counts.wifSubjectRestriction += 1
      continue
    }
    if (-not $expectedActivation -and (Test-ExactPhaseBReleaseEvidenceReaderMigration `
        -Resource $resource -Actions $actions -Plan $plan)) {
      $counts.phaseBReleaseReaderMigration += 1
      continue
    }
    if ($actions -contains "delete" -or
        @($actions | Where-Object { $_ -notin @("create", "update", "read", "no-op") }).Count -gt 0) {
      Stop-Safely "FOUNDATION_TERRAFORM_PLAN_DESTRUCTIVE_CHANGE"
    }
    foreach ($action in $actions) {
      if ($action -eq "no-op") { $counts.noOp += 1 }
      else { $counts[$action] += 1 }
    }
  }
  if ($expectedActivation -and $counts.candidateAuthorityRevocation -ne 13) {
    Stop-Safely "ACTIVATION_CANDIDATE_AUTHORITY_REVOCATION_INCOMPLETE"
  }
  if ($expectedActivation -and ($counts.runtimeCandidateExisting -ne 1 -or
      $counts.connectorCandidateExisting -ne 2)) {
    Stop-Safely "ACTIVATION_EXISTING_CANDIDATES_REQUIRED"
  }
  if (-not $expectedActivation -and $provisionConnectorCandidate -and
      $counts.runtimeCandidateExisting -ne 1) {
    Stop-Safely "FOUNDATION_CONNECTOR_REQUIRES_EXISTING_RUNTIME_CANDIDATE"
  }
  if (-not $expectedActivation -and $provisionConnectorCandidate -and
      $counts.runtimeCandidateUnchanged -ne 1) {
    Stop-Safely "FOUNDATION_CONNECTOR_REQUIRES_UNCHANGED_RUNTIME_CANDIDATE"
  }
  if ($counts.authorityHandoff -notin @(0, 3)) {
    Stop-Safely "FOUNDATION_PHASE_B_AUTHORITY_HANDOFF_INCOMPLETE"
  }
  if ($counts.wifSubjectRestriction -notin @(0, 3)) {
    Stop-Safely "FOUNDATION_GITHUB_WIF_SUBJECT_RESTRICTION_INCOMPLETE"
  }
  return [ordered]@{
    sha256                    = (Get-FileHash -LiteralPath $PlanFile -Algorithm SHA256).Hash.ToLowerInvariant()
    provisionRuntimeCandidate = $provisionRuntimeCandidate
    provisionConnectorCandidate = $provisionConnectorCandidate
    activateRuntime           = $expectedActivation
    runtimeImageSourceSha     = $runtimeImageSourceSha
    runtimeStateBucket        = $RuntimeStateBucket
    changes                   = $counts
  }
}

function Get-ValidatedRuntimeEvidenceJobContract {
  param(
    [Parameter(Mandatory = $true)]$Tooling,
    [Parameter(Mandatory = $true)]$Summary
  )
  if ($Summary.provisionRuntimeCandidate -ne $true -or
      [string]$Summary.runtimeImageSourceSha -cnotmatch "^[a-f0-9]{40}$" -or
      [string]$Summary.sha256 -cnotmatch "^[a-f0-9]{64}$") {
    Stop-Safely "FOUNDATION_LAUNCH_DESCRIPTOR_PLAN_BINDING_INVALID"
  }
  $outputResult = Invoke-RequiredNative -Executable $Tooling.terraform -Arguments @(
    "-chdir=$ModulePath", "output", "-json", "runtime_evidence_job_contract"
  ) -Failure "FOUNDATION_RUNTIME_EVIDENCE_OUTPUT_FAILED"
  $contract = ConvertFrom-ExactJson $outputResult.stdout "FOUNDATION_RUNTIME_EVIDENCE_OUTPUT_INVALID"
  if ($null -eq $contract) {
    Stop-Safely "FOUNDATION_RUNTIME_EVIDENCE_OUTPUT_INVALID"
  }
  $expectedContractKeys = @(
    "projectId", "region", "sourceSha", "jobName", "serviceAccount", "policySha256",
    "taskCount", "parallelism", "maxRetries", "externalTimeoutSeconds", "internalDeadlineSeconds",
    "candidatePhaseOnly", "executionAuthorityActive", "executionOverridesAllowed",
    "inertAfterActivation", "launchDescriptorObject", "launchDescriptorPublisher",
    "gatewayService", "candidateManifest", "candidateProfile", "phaseB", "outputObject",
    "casBucket", "privateOrigin", "container", "hmacSecret", "network", "stageCandidateReceipt"
  )
  $actualContractKeys = @($contract.PSObject.Properties | ForEach-Object { $_.Name })
  $expectedContractKeySet = (@($expectedContractKeys | Sort-Object -CaseSensitive) -join "`n")
  $actualContractKeySet = (@($actualContractKeys | Sort-Object -CaseSensitive) -join "`n")
  if ($actualContractKeys.Count -ne $expectedContractKeys.Count -or
      $actualContractKeySet -cne $expectedContractKeySet) {
    Stop-Safely "FOUNDATION_RUNTIME_EVIDENCE_OUTPUT_INVALID"
  }
  Assert-NoSecretPayloadFields $contract
  $expectedJobName = "azylgo-private-ai-runtime-evidence"
  $expectedServiceAccount = "azylgo-ai-runtime-evidence@$ProjectId.iam.gserviceaccount.com"
  $expectedLaunchBucket = "$ProjectId-runtime-evidence-launch-eu"
  $expectedLaunchName = "runtime-evidence-launch/$($Summary.runtimeImageSourceSha)/launch.json"
  $expectedLaunchObject = "gs://$expectedLaunchBucket/$expectedLaunchName"
  if (-not ($contract.projectId -is [string]) -or $contract.projectId -cne $ProjectId -or
      -not ($contract.region -is [string]) -or $contract.region -cne $Region -or
      -not ($contract.sourceSha -is [string]) -or
      $contract.sourceSha -cne [string]$Summary.runtimeImageSourceSha -or
      -not ($contract.jobName -is [string]) -or $contract.jobName -cne $expectedJobName -or
      -not ($contract.serviceAccount -is [string]) -or $contract.serviceAccount -cne $expectedServiceAccount -or
      -not ($contract.policySha256 -is [string]) -or $contract.policySha256 -cnotmatch "^[a-f0-9]{64}$" -or
      -not ($contract.launchDescriptorObject -is [string]) -or
      $contract.launchDescriptorObject -cne $expectedLaunchObject -or
      -not ($contract.launchDescriptorPublisher -is [string]) -or
      $contract.launchDescriptorPublisher -cne "foundation-bootstrap-same-plan-principal-v1" -or
      -not ($contract.taskCount -is [int] -or $contract.taskCount -is [long]) -or
      [int64]$contract.taskCount -ne 1 -or
      -not ($contract.parallelism -is [int] -or $contract.parallelism -is [long]) -or
      [int64]$contract.parallelism -ne 1 -or
      -not ($contract.maxRetries -is [int] -or $contract.maxRetries -is [long]) -or
      [int64]$contract.maxRetries -ne 0 -or
      -not ($contract.externalTimeoutSeconds -is [int] -or $contract.externalTimeoutSeconds -is [long]) -or
      [int64]$contract.externalTimeoutSeconds -ne 2700 -or
      -not ($contract.internalDeadlineSeconds -is [int] -or $contract.internalDeadlineSeconds -is [long]) -or
      [int64]$contract.internalDeadlineSeconds -ne 2400 -or
      -not ($contract.executionOverridesAllowed -is [bool]) -or
      $contract.executionOverridesAllowed -ne $false -or
      -not ($contract.candidatePhaseOnly -is [bool]) -or $contract.candidatePhaseOnly -ne $true -or
      -not ($contract.executionAuthorityActive -is [bool]) -or $contract.executionAuthorityActive -ne $true -or
      -not ($contract.inertAfterActivation -is [bool]) -or $contract.inertAfterActivation -ne $false) {
    Stop-Safely "FOUNDATION_RUNTIME_EVIDENCE_OUTPUT_INVALID"
  }
  if ($null -eq $Summary.changes -or
      -not ($Summary.changes.phaseBReleaseReaderMigration -is [int] -or
        $Summary.changes.phaseBReleaseReaderMigration -is [long]) -or
      [int64]$Summary.changes.phaseBReleaseReaderMigration -notin @(0, 1)) {
    Stop-Safely "FOUNDATION_PHASE_B_RELEASE_READER_MIGRATION_INCOMPLETE"
  }
  $manifestPattern = "^gs://azylgo-private-ai-20260831-runtime-manifest-eu/runtime-candidates/$($Summary.runtimeImageSourceSha)/([a-f0-9]{64})/model-manifest\.json$"
  $profilePattern = "^gs://azylgo-private-ai-20260831-runtime-manifest-eu/runtime-candidates/$($Summary.runtimeImageSourceSha)/([a-f0-9]{64})/profile\.release\.json$"
  $stageReceiptPattern = "^gs://azylgo-private-ai-20260831-runtime-manifest-eu/runtime-candidates/$($Summary.runtimeImageSourceSha)/[a-f0-9]{64}/stage-candidate-receipt\.json#[1-9][0-9]*$"
  $manifestMatch = [Text.RegularExpressions.Regex]::Match([string]$contract.candidateManifest.object, $manifestPattern)
  $profileMatch = [Text.RegularExpressions.Regex]::Match([string]$contract.candidateProfile.object, $profilePattern)
  if ([string]$contract.gatewayService -cne "azylgo-private-ai-gateway" -or
      [string]$contract.stageCandidateReceipt.object -cnotmatch $stageReceiptPattern -or
      [string]$contract.stageCandidateReceipt.sha256 -cnotmatch "^[a-f0-9]{64}$" -or
      -not $manifestMatch.Success -or
      [string]$contract.candidateManifest.baseCanonicalSha256 -cnotmatch "^[a-f0-9]{64}$" -or
      [string]$contract.candidateManifest.generatedCanonicalSha256 -cne $manifestMatch.Groups[1].Value -or
      -not $profileMatch.Success -or
      [string]$contract.candidateProfile.canonicalSha256 -cne $profileMatch.Groups[1].Value -or
      [string]$contract.phaseB.object -cnotmatch "^gs://$([Text.RegularExpressions.Regex]::Escape($ProjectId))-release-evidence-eu/.+\.json#[1-9][0-9]*$" -or
      [string]$contract.phaseB.sha256 -cnotmatch "^[a-f0-9]{64}$" -or
      [string]$contract.outputObject -cne "gs://$ProjectId-release-evidence-eu/runtime-evidence/$($Summary.runtimeImageSourceSha)/evidence.json" -or
      [string]$contract.casBucket -cne [string]$Summary.runtimeStateBucket -or
      [string]$contract.privateOrigin -cne "https://private-ai-origin.azylgo.pl:8443" -or
      [string]$contract.container.name -cne "runtime-evidence" -or
      [string]$contract.container.image -cnotmatch "^europe-west4-docker\.pkg\.dev/.+@sha256:[a-f0-9]{64}$" -or
      (ConvertTo-Json -InputObject @($contract.container.command) -Depth 30 -Compress) -cne '["node"]' -or
      (ConvertTo-Json -InputObject @($contract.container.args) -Depth 30 -Compress) -cne '["src/runtime-evidence-probe.mjs"]' -or
      [string]$contract.container.cpu -cne "1" -or [string]$contract.container.memory -cne "1Gi" -or
      [string]$contract.hmacSecret.secretId -cne "azylgo-private-ai-tunnel-hmac" -or
      [string]$contract.hmacSecret.version -cnotmatch "^[1-9][0-9]*$" -or
      [string]$contract.hmacSecret.mountPath -cne "/runtime-secrets" -or
      [string]$contract.hmacSecret.filePath -cne "/runtime-secrets/tunnel_hmac_secret" -or
      [int64]$contract.hmacSecret.fileMode -ne 256 -or
      [string]$contract.network.egress -cne "ALL_TRAFFIC" -or
      [string]$contract.network.network -cne "azylgo-ai-cloud-run-private" -or
      [string]$contract.network.subnetwork -cne "azylgo-ai-run-runtime-eu" -or
      (ConvertTo-Json -InputObject @($contract.network.tags) -Depth 30 -Compress) -cne '["azylgo-ai-runtime","azylgo-ai-runtime-evidence"]') {
    Stop-Safely "FOUNDATION_RUNTIME_EVIDENCE_OUTPUT_INVALID"
  }

  return [ordered]@{
    contract             = $contract
    expectedJobName      = $expectedJobName
    expectedLaunchBucket = $expectedLaunchBucket
    expectedLaunchName   = $expectedLaunchName
    expectedLaunchObject = $expectedLaunchObject
  }
}

function Publish-RuntimeEvidenceLaunchDescriptor {
  param(
    [Parameter(Mandatory = $true)]$Tooling,
    [Parameter(Mandatory = $true)]$Summary,
    [Parameter(Mandatory = $true)][string]$LaunchDescriptorFile,
    [Parameter(Mandatory = $true)][string]$StagingReadbackFile,
    [Parameter(Mandatory = $true)][string]$FinalReadbackFile,
    [Parameter(Mandatory = $true)][string]$JobContractFile,
    [Parameter(Mandatory = $true)][string]$JobContractReadbackFile
  )
  if ($Summary.provisionConnectorCandidate -eq $true) {
    Stop-Safely "FOUNDATION_LAUNCH_DESCRIPTOR_REPUBLISH_REFUSED"
  }
  $validated = Get-ValidatedRuntimeEvidenceJobContract -Tooling $Tooling -Summary $Summary
  $contract = $validated.contract
  $expectedJobName = [string]$validated.expectedJobName
  $expectedLaunchBucket = [string]$validated.expectedLaunchBucket
  $expectedLaunchName = [string]$validated.expectedLaunchName
  $expectedLaunchObject = [string]$validated.expectedLaunchObject

  $descriptor = [ordered]@{
    jobName         = $expectedJobName
    jobPolicySha256 = [string]$contract.policySha256
    projectId       = $ProjectId
    region          = $Region
    schemaVersion   = "azylgo.private-ai.runtime-evidence-launch.v1"
    sourceSha       = [string]$Summary.runtimeImageSourceSha
    terraform       = [ordered]@{
      activateRuntime          = $false
      provisionResources       = $true
      provisionRuntimeCandidate = $true
      savedPlanApplied         = $true
      savedPlanSha256          = [string]$Summary.sha256
    }
  }
  $descriptorBytesSha256 = Write-NewCanonicalLaunchDescriptor -Path $LaunchDescriptorFile -Value $descriptor
  $stagingName = "runtime-evidence-launch/$($Summary.runtimeImageSourceSha)/staging/$($Summary.sha256).json"
  $stagingObject = "gs://$expectedLaunchBucket/$stagingName"
  Invoke-RequiredNative -Executable $Tooling.gcloud -Arguments @(
    "storage", "cp", $LaunchDescriptorFile, $stagingObject,
    "--if-generation-match=0", "--content-type=application/json", "--quiet"
  ) -Failure "FOUNDATION_LAUNCH_STAGING_CREATE_ONLY_FAILED" | Out-Null

  $stagingMetadataResult = Invoke-RequiredNative -Executable $Tooling.gcloud -Arguments @(
    "storage", "objects", "describe", $stagingObject, "--raw", "--format=json", "--quiet"
  ) -Failure "FOUNDATION_LAUNCH_STAGING_METADATA_FAILED"
  $stagingMetadata = ConvertFrom-ExactJson $stagingMetadataResult.stdout "FOUNDATION_LAUNCH_STAGING_METADATA_INVALID"
  $stagingGenerationProperty = if ($null -eq $stagingMetadata) {
    $null
  } else {
    $stagingMetadata.PSObject.Properties["generation"]
  }
  if ($null -eq $stagingMetadata -or $null -eq $stagingGenerationProperty -or
      -not ($stagingGenerationProperty.Value -is [string]) -or
      [string]$stagingGenerationProperty.Value -cnotmatch "^[1-9][0-9]*$" -or
      [string]$stagingMetadata.bucket -cne $expectedLaunchBucket -or
      [string]$stagingMetadata.name -cne $stagingName) {
    Stop-Safely "FOUNDATION_LAUNCH_STAGING_METADATA_INVALID"
  }
  $stagingGeneration = [string]$stagingGenerationProperty.Value
  $verifiedStagingObject = "$stagingObject#$stagingGeneration"
  if (Test-Path -LiteralPath $StagingReadbackFile) {
    Stop-Safely "FOUNDATION_LAUNCH_STAGING_READBACK_PATH_CONFLICT"
  }
  Invoke-RequiredNative -Executable $Tooling.gcloud -Arguments @(
    "storage", "cp", $verifiedStagingObject, $StagingReadbackFile, "--no-clobber", "--quiet"
  ) -Failure "FOUNDATION_LAUNCH_STAGING_READBACK_FAILED" | Out-Null
  $descriptorBytes = [IO.File]::ReadAllBytes($LaunchDescriptorFile)
  $stagingReadbackBytes = [IO.File]::ReadAllBytes($StagingReadbackFile)
  $stagingReadbackSha256 = (Get-FileHash -LiteralPath $StagingReadbackFile -Algorithm SHA256).Hash.ToLowerInvariant()
  if ([Convert]::ToBase64String($descriptorBytes) -cne [Convert]::ToBase64String($stagingReadbackBytes) -or
      $stagingReadbackSha256 -cne $descriptorBytesSha256) {
    Stop-Safely "FOUNDATION_LAUNCH_STAGING_READBACK_MISMATCH"
  }

  Invoke-RequiredNative -Executable $Tooling.gcloud -Arguments @(
    "storage", "cp", $verifiedStagingObject, $expectedLaunchObject,
    "--if-generation-match=0", "--quiet"
  ) -Failure "FOUNDATION_LAUNCH_FINAL_PROMOTION_CREATE_ONLY_FAILED" | Out-Null

  $finalMetadataResult = Invoke-RequiredNative -Executable $Tooling.gcloud -Arguments @(
    "storage", "objects", "describe", $expectedLaunchObject, "--raw", "--format=json", "--quiet"
  ) -Failure "FOUNDATION_LAUNCH_FINAL_METADATA_FAILED"
  $finalMetadata = ConvertFrom-ExactJson $finalMetadataResult.stdout "FOUNDATION_LAUNCH_FINAL_METADATA_INVALID"
  $finalGenerationProperty = if ($null -eq $finalMetadata) {
    $null
  } else {
    $finalMetadata.PSObject.Properties["generation"]
  }
  if ($null -eq $finalMetadata -or $null -eq $finalGenerationProperty -or
      -not ($finalGenerationProperty.Value -is [string]) -or
      [string]$finalGenerationProperty.Value -cnotmatch "^[1-9][0-9]*$" -or
      [string]$finalMetadata.bucket -cne $expectedLaunchBucket -or
      [string]$finalMetadata.name -cne $expectedLaunchName) {
    Stop-Safely "FOUNDATION_LAUNCH_FINAL_METADATA_INVALID"
  }
  $finalGeneration = [string]$finalGenerationProperty.Value
  $generationQualifiedLaunchObject = "$expectedLaunchObject#$finalGeneration"
  if (Test-Path -LiteralPath $FinalReadbackFile) {
    Stop-Safely "FOUNDATION_LAUNCH_FINAL_READBACK_PATH_CONFLICT"
  }
  Invoke-RequiredNative -Executable $Tooling.gcloud -Arguments @(
    "storage", "cp", $generationQualifiedLaunchObject, $FinalReadbackFile, "--no-clobber", "--quiet"
  ) -Failure "FOUNDATION_LAUNCH_FINAL_READBACK_FAILED" | Out-Null
  $finalReadbackBytes = [IO.File]::ReadAllBytes($FinalReadbackFile)
  $finalReadbackSha256 = (Get-FileHash -LiteralPath $FinalReadbackFile -Algorithm SHA256).Hash.ToLowerInvariant()
  if ([Convert]::ToBase64String($descriptorBytes) -cne [Convert]::ToBase64String($finalReadbackBytes) -or
      [Convert]::ToBase64String($stagingReadbackBytes) -cne [Convert]::ToBase64String($finalReadbackBytes) -or
      $finalReadbackSha256 -cne $descriptorBytesSha256) {
    Stop-Safely "FOUNDATION_LAUNCH_FINAL_READBACK_MISMATCH"
  }

  $jobContractReceipt = [ordered]@{
    schemaVersion                   = "azylgo.private-ai.runtime-evidence-job-contract-receipt.v1"
    status                          = "verified"
    sourceSha                       = [string]$contract.sourceSha
    activationAllowedByThisRecordAlone = $false
    stageCandidateReceipt           = $contract.stageCandidateReceipt
    terraform = [ordered]@{
      savedPlanSha256          = [string]$Summary.sha256
      savedPlanApplied         = $true
      provisionResources       = $true
      provisionRuntimeCandidate = $true
      activateRuntime          = $false
    }
    launchDescriptor = [ordered]@{
      object    = $generationQualifiedLaunchObject
      rawSha256 = $descriptorBytesSha256
    }
    job         = $contract
    contentFree = $true
  }
  $jobContractBytesSha256 = Write-NewCanonicalLaunchDescriptor -Path $JobContractFile `
    -Value $jobContractReceipt
  $jobContractName = "runtime-candidates/$($Summary.runtimeImageSourceSha)/$($contract.policySha256)/runtime-evidence-job-contract.json"
  $jobContractObject = "gs://azylgo-private-ai-20260831-runtime-manifest-eu/$jobContractName"
  Invoke-RequiredNative -Executable $Tooling.gcloud -Arguments @(
    "storage", "cp", $JobContractFile, $jobContractObject,
    "--if-generation-match=0", "--content-type=application/json", "--quiet"
  ) -Failure "FOUNDATION_RUNTIME_EVIDENCE_JOB_CONTRACT_CREATE_ONLY_FAILED" | Out-Null
  $jobContractMetadataResult = Invoke-RequiredNative -Executable $Tooling.gcloud -Arguments @(
    "storage", "objects", "describe", $jobContractObject, "--raw", "--format=json", "--quiet"
  ) -Failure "FOUNDATION_RUNTIME_EVIDENCE_JOB_CONTRACT_METADATA_FAILED"
  $jobContractMetadata = ConvertFrom-ExactJson $jobContractMetadataResult.stdout `
    "FOUNDATION_RUNTIME_EVIDENCE_JOB_CONTRACT_METADATA_INVALID"
  $jobContractGeneration = if ($null -eq $jobContractMetadata) { "" } else {
    [string]$jobContractMetadata.generation
  }
  if ($jobContractGeneration -cnotmatch "^[1-9][0-9]*$" -or
      [string]$jobContractMetadata.bucket -cne "azylgo-private-ai-20260831-runtime-manifest-eu" -or
      [string]$jobContractMetadata.name -cne $jobContractName) {
    Stop-Safely "FOUNDATION_RUNTIME_EVIDENCE_JOB_CONTRACT_METADATA_INVALID"
  }
  $qualifiedJobContractObject = "$jobContractObject#$jobContractGeneration"
  Invoke-RequiredNative -Executable $Tooling.gcloud -Arguments @(
    "storage", "cp", $qualifiedJobContractObject, $JobContractReadbackFile, "--no-clobber", "--quiet"
  ) -Failure "FOUNDATION_RUNTIME_EVIDENCE_JOB_CONTRACT_READBACK_FAILED" | Out-Null
  $jobContractBytes = [IO.File]::ReadAllBytes($JobContractFile)
  $jobContractReadbackBytes = [IO.File]::ReadAllBytes($JobContractReadbackFile)
  $jobContractReadbackSha256 = (Get-FileHash -LiteralPath $JobContractReadbackFile -Algorithm SHA256).Hash.ToLowerInvariant()
  if ([Convert]::ToBase64String($jobContractBytes) -cne [Convert]::ToBase64String($jobContractReadbackBytes) -or
      $jobContractReadbackSha256 -cne $jobContractBytesSha256) {
    Stop-Safely "FOUNDATION_RUNTIME_EVIDENCE_JOB_CONTRACT_READBACK_MISMATCH"
  }
  return [ordered]@{
    verifiedStagingObject    = $verifiedStagingObject
    object                   = $generationQualifiedLaunchObject
    descriptorBytesSha256    = $descriptorBytesSha256
    savedPlanSha256          = [string]$Summary.sha256
    published                = $true
    reused                   = $false
    stagingReadbackVerified  = $true
    readbackVerified         = $true
    jobContract = [ordered]@{
      object           = $qualifiedJobContractObject
      rawSha256        = $jobContractBytesSha256
      savedPlanSha256  = [string]$Summary.sha256
      published        = $true
      reused           = $false
      readbackVerified = $true
    }
  }
}

function Reuse-RuntimeEvidenceLaunchDescriptor {
  param(
    [Parameter(Mandatory = $true)]$Tooling,
    [Parameter(Mandatory = $true)]$Summary,
    [Parameter(Mandatory = $true)][string]$FinalReadbackFile,
    [Parameter(Mandatory = $true)][string]$JobContractReadbackFile
  )
  if ($Summary.activateRuntime -ne $false -or
      $Summary.provisionRuntimeCandidate -ne $true -or
      $Summary.provisionConnectorCandidate -ne $true -or
      $null -eq $Summary.changes -or
      -not ($Summary.changes.runtimeCandidateExisting -is [int] -or
        $Summary.changes.runtimeCandidateExisting -is [long]) -or
      [int64]$Summary.changes.runtimeCandidateExisting -ne 1 -or
      -not ($Summary.changes.runtimeCandidateUnchanged -is [int] -or
        $Summary.changes.runtimeCandidateUnchanged -is [long]) -or
      [int64]$Summary.changes.runtimeCandidateUnchanged -ne 1 -or
      -not ($Summary.changes.connectorCandidateExisting -is [int] -or
        $Summary.changes.connectorCandidateExisting -is [long]) -or
      [int64]$Summary.changes.connectorCandidateExisting -notin @(0, 2)) {
    Stop-Safely "FOUNDATION_LAUNCH_DESCRIPTOR_REUSE_PLAN_INVALID"
  }

  $validated = Get-ValidatedRuntimeEvidenceJobContract -Tooling $Tooling -Summary $Summary
  $contract = $validated.contract
  $expectedJobName = [string]$validated.expectedJobName
  $expectedLaunchBucket = [string]$validated.expectedLaunchBucket
  $expectedLaunchName = [string]$validated.expectedLaunchName
  $expectedLaunchObject = [string]$validated.expectedLaunchObject

  $launchMetadataResult = Invoke-RequiredNative -Executable $Tooling.gcloud -Arguments @(
    "storage", "objects", "describe", $expectedLaunchObject, "--raw", "--format=json", "--quiet"
  ) -Failure "FOUNDATION_LAUNCH_REUSE_METADATA_FAILED"
  $launchMetadata = ConvertFrom-ExactJson $launchMetadataResult.stdout `
    "FOUNDATION_LAUNCH_REUSE_METADATA_INVALID"
  $launchGenerationProperty = if ($null -eq $launchMetadata) { $null } else {
    $launchMetadata.PSObject.Properties["generation"]
  }
  if ($null -eq $launchMetadata -or $null -eq $launchGenerationProperty -or
      -not ($launchGenerationProperty.Value -is [string]) -or
      [string]$launchGenerationProperty.Value -cnotmatch "^[1-9][0-9]*$" -or
      [string]$launchMetadata.bucket -cne $expectedLaunchBucket -or
      [string]$launchMetadata.name -cne $expectedLaunchName) {
    Stop-Safely "FOUNDATION_LAUNCH_REUSE_METADATA_INVALID"
  }
  $qualifiedLaunchObject = "$expectedLaunchObject#$([string]$launchGenerationProperty.Value)"
  if (Test-Path -LiteralPath $FinalReadbackFile) {
    Stop-Safely "FOUNDATION_LAUNCH_REUSE_READBACK_PATH_CONFLICT"
  }
  Invoke-RequiredNative -Executable $Tooling.gcloud -Arguments @(
    "storage", "cp", $qualifiedLaunchObject, $FinalReadbackFile, "--no-clobber", "--quiet"
  ) -Failure "FOUNDATION_LAUNCH_REUSE_READBACK_FAILED" | Out-Null
  $launchFile = Get-Item -LiteralPath $FinalReadbackFile -ErrorAction Stop
  if ($launchFile.Length -lt 2 -or $launchFile.Length -gt 16384) {
    Stop-Safely "FOUNDATION_LAUNCH_REUSE_READBACK_INVALID"
  }
  $launchBytes = [IO.File]::ReadAllBytes($FinalReadbackFile)
  $launchText = [Text.UTF8Encoding]::new($false, $true).GetString($launchBytes)
  $launch = ConvertFrom-ExactJson $launchText "FOUNDATION_LAUNCH_REUSE_READBACK_INVALID"
  Assert-NoSecretPayloadFields $launch
  $gateASavedPlanSha256 = [string]$launch.terraform.savedPlanSha256
  if ($gateASavedPlanSha256 -cnotmatch "^[a-f0-9]{64}$" -or
      $gateASavedPlanSha256 -ceq [string]$Summary.sha256) {
    Stop-Safely "FOUNDATION_LAUNCH_REUSE_PLAN_BINDING_INVALID"
  }
  $expectedLaunch = [ordered]@{
    jobName         = $expectedJobName
    jobPolicySha256 = [string]$contract.policySha256
    projectId       = $ProjectId
    region          = $Region
    schemaVersion   = "azylgo.private-ai.runtime-evidence-launch.v1"
    sourceSha       = [string]$Summary.runtimeImageSourceSha
    terraform       = [ordered]@{
      activateRuntime          = $false
      provisionResources       = $true
      provisionRuntimeCandidate = $true
      savedPlanApplied         = $true
      savedPlanSha256          = $gateASavedPlanSha256
    }
  }
  $expectedLaunchBytes = [Text.UTF8Encoding]::new($false).GetBytes(
    (ConvertTo-CompactJson $expectedLaunch) + "`n"
  )
  if ([Convert]::ToBase64String($launchBytes) -cne
      [Convert]::ToBase64String($expectedLaunchBytes)) {
    Stop-Safely "FOUNDATION_LAUNCH_REUSE_READBACK_MISMATCH"
  }
  $launchBytesSha256 = (Get-FileHash -LiteralPath $FinalReadbackFile -Algorithm SHA256).Hash.ToLowerInvariant()

  $jobContractBucket = "azylgo-private-ai-20260831-runtime-manifest-eu"
  $jobContractName = "runtime-candidates/$($Summary.runtimeImageSourceSha)/$($contract.policySha256)/runtime-evidence-job-contract.json"
  $jobContractObject = "gs://$jobContractBucket/$jobContractName"
  $jobContractMetadataResult = Invoke-RequiredNative -Executable $Tooling.gcloud -Arguments @(
    "storage", "objects", "describe", $jobContractObject, "--raw", "--format=json", "--quiet"
  ) -Failure "FOUNDATION_RUNTIME_EVIDENCE_JOB_CONTRACT_REUSE_METADATA_FAILED"
  $jobContractMetadata = ConvertFrom-ExactJson $jobContractMetadataResult.stdout `
    "FOUNDATION_RUNTIME_EVIDENCE_JOB_CONTRACT_REUSE_METADATA_INVALID"
  $jobContractGenerationProperty = if ($null -eq $jobContractMetadata) { $null } else {
    $jobContractMetadata.PSObject.Properties["generation"]
  }
  if ($null -eq $jobContractMetadata -or $null -eq $jobContractGenerationProperty -or
      -not ($jobContractGenerationProperty.Value -is [string]) -or
      [string]$jobContractGenerationProperty.Value -cnotmatch "^[1-9][0-9]*$" -or
      [string]$jobContractMetadata.bucket -cne $jobContractBucket -or
      [string]$jobContractMetadata.name -cne $jobContractName) {
    Stop-Safely "FOUNDATION_RUNTIME_EVIDENCE_JOB_CONTRACT_REUSE_METADATA_INVALID"
  }
  $qualifiedJobContractObject = "$jobContractObject#$([string]$jobContractGenerationProperty.Value)"
  if (Test-Path -LiteralPath $JobContractReadbackFile) {
    Stop-Safely "FOUNDATION_RUNTIME_EVIDENCE_JOB_CONTRACT_REUSE_READBACK_PATH_CONFLICT"
  }
  Invoke-RequiredNative -Executable $Tooling.gcloud -Arguments @(
    "storage", "cp", $qualifiedJobContractObject, $JobContractReadbackFile, "--no-clobber", "--quiet"
  ) -Failure "FOUNDATION_RUNTIME_EVIDENCE_JOB_CONTRACT_REUSE_READBACK_FAILED" | Out-Null
  $jobContractFile = Get-Item -LiteralPath $JobContractReadbackFile -ErrorAction Stop
  if ($jobContractFile.Length -lt 2 -or $jobContractFile.Length -gt 262144) {
    Stop-Safely "FOUNDATION_RUNTIME_EVIDENCE_JOB_CONTRACT_REUSE_READBACK_INVALID"
  }
  $jobContractBytes = [IO.File]::ReadAllBytes($JobContractReadbackFile)
  $jobContractText = [Text.UTF8Encoding]::new($false, $true).GetString($jobContractBytes)
  $jobContract = ConvertFrom-ExactJson $jobContractText `
    "FOUNDATION_RUNTIME_EVIDENCE_JOB_CONTRACT_REUSE_READBACK_INVALID"
  Assert-NoSecretPayloadFields $jobContract
  $expectedJobContract = [ordered]@{
    schemaVersion                   = "azylgo.private-ai.runtime-evidence-job-contract-receipt.v1"
    status                          = "verified"
    sourceSha                       = [string]$contract.sourceSha
    activationAllowedByThisRecordAlone = $false
    stageCandidateReceipt           = $contract.stageCandidateReceipt
    terraform = [ordered]@{
      savedPlanSha256          = $gateASavedPlanSha256
      savedPlanApplied         = $true
      provisionResources       = $true
      provisionRuntimeCandidate = $true
      activateRuntime          = $false
    }
    launchDescriptor = [ordered]@{
      object    = $qualifiedLaunchObject
      rawSha256 = $launchBytesSha256
    }
    job         = $contract
    contentFree = $true
  }
  $expectedJobContractBytes = [Text.UTF8Encoding]::new($false).GetBytes(
    (ConvertTo-CompactJson $expectedJobContract) + "`n"
  )
  if ([Convert]::ToBase64String($jobContractBytes) -cne
      [Convert]::ToBase64String($expectedJobContractBytes)) {
    Stop-Safely "FOUNDATION_RUNTIME_EVIDENCE_JOB_CONTRACT_REUSE_READBACK_MISMATCH"
  }
  $jobContractBytesSha256 = (Get-FileHash -LiteralPath $JobContractReadbackFile -Algorithm SHA256).Hash.ToLowerInvariant()

  return [ordered]@{
    verifiedStagingObject   = $null
    object                  = $qualifiedLaunchObject
    descriptorBytesSha256   = $launchBytesSha256
    savedPlanSha256         = $gateASavedPlanSha256
    published               = $false
    reused                  = $true
    stagingReadbackVerified = $false
    readbackVerified        = $true
    jobContract = [ordered]@{
      object           = $qualifiedJobContractObject
      rawSha256        = $jobContractBytesSha256
      savedPlanSha256  = $gateASavedPlanSha256
      published        = $false
      reused           = $true
      readbackVerified = $true
    }
  }
}

function Get-CheckedTerraformOutput {
  param(
    [Parameter(Mandatory = $true)]$Tooling,
    [Parameter(Mandatory = $true)][string]$Name
  )
  $result = Invoke-RequiredNative -Executable $Tooling.terraform -Arguments @(
    "-chdir=$ModulePath", "output", "-json", $Name
  ) -Failure "ACTIVATION_POST_APPLY_OUTPUT_FAILED"
  $value = ConvertFrom-ExactJson $result.stdout "ACTIVATION_POST_APPLY_OUTPUT_INVALID"
  Assert-NoSecretPayloadFields $value
  if ($null -eq $value) {
    Stop-Safely "ACTIVATION_POST_APPLY_OUTPUT_INVALID"
  }
  return $value
}

function Test-Rfc1918Ipv4 {
  param([Parameter(Mandatory = $true)][string]$Value)
  $parsed = $null
  if (-not [Net.IPAddress]::TryParse($Value, [ref]$parsed) -or
      $parsed.AddressFamily -ne [Net.Sockets.AddressFamily]::InterNetwork) {
    return $false
  }
  $bytes = $parsed.GetAddressBytes()
  return $bytes[0] -eq 10 -or
    ($bytes[0] -eq 172 -and $bytes[1] -ge 16 -and $bytes[1] -le 31) -or
    ($bytes[0] -eq 192 -and $bytes[1] -eq 168)
}

function Assert-ActivationPostApplyState {
  param([Parameter(Mandatory = $true)]$Tooling)
  $reservation = Get-CheckedTerraformOutput -Tooling $Tooling -Name "private_origin_reservation"
  $origin = Get-CheckedTerraformOutput -Tooling $Tooling -Name "private_origin"
  $runtime = Get-CheckedTerraformOutput -Tooling $Tooling -Name "runtime_candidate_contract"
  $connector = Get-CheckedTerraformOutput -Tooling $Tooling -Name "cloudflare_connector_worker_pool"
  $evidence = Get-CheckedTerraformOutput -Tooling $Tooling -Name "runtime_evidence_job_contract"
  $authority = Get-CheckedTerraformOutput -Tooling $Tooling -Name "runtime_evidence_authority_contract"
  $manifestBucket = Get-CheckedTerraformOutput -Tooling $Tooling -Name "runtime_manifest_bucket_contract"

  if ([string]$reservation.schemaVersion -cne "azylgo.private-ai.gateway-frontend-reservation.v1" -or
      -not (Test-Rfc1918Ipv4 -Value ([string]$reservation.privateIpv4)) -or
      [bool]$reservation.reserved -ne $true -or [bool]$reservation.forwardingRuleAttached -ne $true -or
      [bool]$reservation.connectorAttached -ne $true -or [bool]$reservation.userTrafficActivated -ne $true -or
      [bool]$reservation.publicRouteCreated -ne $false -or
      [string]$origin.private_ipv4 -cne [string]$reservation.privateIpv4 -or
      [string]$origin.hostname -cne "private-ai-origin.azylgo.pl" -or [int64]$origin.port -ne 8443 -or
      [string]$origin.tls_validation -cne "verify_full" -or [bool]$origin.public_route -ne $false) {
    Stop-Safely "ACTIVATION_POST_APPLY_PRIVATE_ORIGIN_INVALID"
  }
  if ([string]$runtime.schemaVersion -cne "azylgo.private-ai.cloud-run-runtime-candidate.v2" -or
      [bool]$runtime.foundationProvisioned -ne $true -or [bool]$runtime.candidateProvisioned -ne $true -or
      [bool]$runtime.connectorCandidateProvisioned -ne $true -or [bool]$runtime.connectorAttached -ne $true -or
      [bool]$runtime.trafficActivated -ne $true -or [string]$runtime.runtimeStage -cne "production" -or
      [string]$runtime.runtimeEntrypoint -cne "application-serving" -or
      [string]$runtime.imageSourceSha -cnotmatch "^[a-f0-9]{40}$" -or
      [string]$runtime.reviewSha -cnotmatch "^[a-f0-9]{40}$" -or
      [string]$runtime.promotionSha -cnotmatch "^[a-f0-9]{40}$" -or
      [string]$runtime.reviewSha -ceq [string]$runtime.imageSourceSha -or
      [string]$runtime.promotionSha -ceq [string]$runtime.imageSourceSha -or
      [string]$runtime.reviewSha -ceq [string]$runtime.promotionSha -or
      [string]$runtime.manifest.source -cne "stage-production" -or
      [string]$runtime.manifest.canonicalSha256 -cnotmatch "^[a-f0-9]{64}$" -or
      [string]$runtime.manifest.rawSha256 -cnotmatch "^[a-f0-9]{64}$" -or
      [string]$runtime.manifest.generationQualifiedObject -cnotmatch "^gs://azylgo-private-ai-20260831-runtime-manifest-eu/runtime-candidates/$([string]$runtime.imageSourceSha)/reviews/$([string]$runtime.reviewSha)/promotions/$([string]$runtime.promotionSha)/$([string]$runtime.manifest.canonicalSha256)/model-manifest\.production\.json#[1-9][0-9]*$" -or
      [string]$runtime.manifest.mountPath -cne "/runtime-manifest/$([string]$runtime.manifest.object)" -or
      [string]$runtime.stageProductionReceipt.sha256 -cnotmatch "^[a-f0-9]{64}$" -or
      [string]$runtime.stageProductionReceipt.object -cnotmatch "^gs://azylgo-private-ai-20260831-runtime-manifest-eu/runtime-candidates/$([string]$runtime.imageSourceSha)/reviews/$([string]$runtime.reviewSha)/promotions/$([string]$runtime.promotionSha)/release-controller/stage-production/[1-9][0-9]*/[1-9][0-9]*/$([string]$runtime.stageProductionReceipt.sha256)/receipt\.json#[1-9][0-9]*$" -or
      -not ($connector -is [string]) -or $connector -cne "azylgo-private-ai-cloudflared") {
    Stop-Safely "ACTIVATION_POST_APPLY_RUNTIME_INVALID"
  }
  if ([bool]$evidence.executionAuthorityActive -ne $false -or
      [bool]$evidence.inertAfterActivation -ne $true -or
      [bool]$evidence.executionOverridesAllowed -ne $false -or
      [string]$evidence.sourceSha -cne [string]$runtime.imageSourceSha) {
    Stop-Safely "ACTIVATION_POST_APPLY_EVIDENCE_AUTHORITY_INVALID"
  }
  if ([string]$authority.schemaVersion -cne "azylgo.private-ai.runtime-evidence-authority.v1" -or
      [bool]$authority.active -ne $false -or [bool]$authority.phaseBLaunchDescriptorReadActive -ne $false -or
      [bool]$authority.phaseBReleaseEvidenceReadActive -ne $false -or
      [bool]$authority.exactObjectNameCondition -ne $true -or
      (ConvertTo-CompactJson $authority.permissions) -cne '["storage.objects.get"]' -or
      [string]$authority.releaseEvidenceRole -cne "projects/$ProjectId/roles/azylgoPhaseBReleaseEvidenceGet" -or
      (ConvertTo-CompactJson $authority.releaseEvidencePrefixes) -cne '["private-ai-release/phase-a/","private-ai-release/phase-b/"]' -or
      [bool]$authority.listAllowed -ne $false -or [bool]$authority.mutationAllowed -ne $false) {
    Stop-Safely "ACTIVATION_POST_APPLY_PHASE_B_AUTHORITY_INVALID"
  }
  if ([string]$manifestBucket.schemaVersion -cne "azylgo.private-ai.runtime-manifest-bucket.v1" -or
      [string]$manifestBucket.bucket -cne "azylgo-private-ai-20260831-runtime-manifest-eu" -or
      [string]$manifestBucket.immutablePrefix -cne "runtime-candidates/" -or
      (ConvertTo-CompactJson $manifestBucket.phaseBPermissions) -cne '["storage.objects.create","storage.objects.get"]' -or
      [bool]$manifestBucket.listAllowed -ne $false -or [bool]$manifestBucket.deleteAllowed -ne $false -or
      [bool]$manifestBucket.updateAllowed -ne $false -or [bool]$manifestBucket.overwriteAllowed -ne $false -or
      [bool]$manifestBucket.bucketAdminAllowed -ne $false) {
    Stop-Safely "ACTIVATION_POST_APPLY_MANIFEST_BUCKET_INVALID"
  }
  return [ordered]@{
    validated                    = $true
    privateOriginIpv4Sha256      = Get-Sha256Text ([string]$reservation.privateIpv4)
    runtimeContractSha256        = Get-Sha256Text (ConvertTo-CompactJson $runtime)
    evidenceContractSha256       = Get-Sha256Text (ConvertTo-CompactJson $evidence)
    authorityContractSha256      = Get-Sha256Text (ConvertTo-CompactJson $authority)
    manifestBucketContractSha256 = Get-Sha256Text (ConvertTo-CompactJson $manifestBucket)
    connectorWorkerPoolSha256    = Get-Sha256Text ([string]$connector)
    candidateAuthorityInactive   = $true
    trafficActivated             = $true
  }
}

function Invoke-TerraformFoundationProvision {
  param(
    [Parameter(Mandatory = $true)]$Tooling,
    [Parameter(Mandatory = $true)]$Inputs,
    [Parameter(Mandatory = $true)][string]$ProjectNumber,
    [Parameter(Mandatory = $true)][ValidateSet("Foundation", "Activation")][string]$Mode,
    $ActivationPromotion = $null
  )
  $isActivation = $Mode -ceq "Activation"
  $expectedProductionPreflightObjectPath = if ($isActivation) {
    if ($null -eq $ActivationPromotion -or
        [string]::IsNullOrWhiteSpace([string]$ActivationPromotion.preflightObjectPath)) {
      Stop-Safely "ACTIVATION_PRODUCTION_PREFLIGHT_REFERENCE_INVALID"
    }
    [string]$ActivationPromotion.preflightObjectPath
  } else {
    ""
  }
  $backendFile = New-PrivateTempPath ".gcs.tfbackend"
  $planFile = New-PrivateTempPath ".tfplan"
  $provisionLockFile = New-PrivateTempPath ".provision.lock.json"
  $provisionLockReadbackFile = New-PrivateTempPath ".provision.lock.readback.json"
  $launchDescriptorFile = New-PrivateTempPath ".launch.json"
  $launchStagingReadbackFile = New-PrivateTempPath ".launch.staging.readback.json"
  $launchFinalReadbackFile = New-PrivateTempPath ".launch.final.readback.json"
  $jobContractFile = New-PrivateTempPath ".job-contract.json"
  $jobContractReadbackFile = New-PrivateTempPath ".job-contract.readback.json"
  $terraformDataDirectory = New-PrivateTempDirectory
  $hadTerraformDataDirectory = Test-Path Env:TF_DATA_DIR
  $previousTerraformDataDirectory = if ($hadTerraformDataDirectory) { $env:TF_DATA_DIR } else { $null }
  $hadGoogleAccessToken = Test-Path Env:GOOGLE_OAUTH_ACCESS_TOKEN
  $previousGoogleAccessToken = if ($hadGoogleAccessToken) { $env:GOOGLE_OAUTH_ACCESS_TOKEN } else { $null }
  try {
    $tokenResult = Invoke-RequiredNative -Executable $Tooling.gcloud -Arguments @(
      "auth", "print-access-token", "--quiet"
    ) -Failure "FOUNDATION_EPHEMERAL_ACCESS_TOKEN_FAILED"
    $accessToken = $tokenResult.stdout.Trim()
    if ($accessToken -notmatch "^[A-Za-z0-9._~-]{80,4096}$") {
      Stop-Safely "FOUNDATION_EPHEMERAL_ACCESS_TOKEN_INVALID"
    }
    $env:GOOGLE_OAUTH_ACCESS_TOKEN = $accessToken
    $env:TF_DATA_DIR = $terraformDataDirectory
    $provisionLockNonce = [Convert]::ToHexString(
      [Security.Cryptography.RandomNumberGenerator]::GetBytes(32)
    ).ToLowerInvariant()
    $provisionResult = Invoke-WithFoundationProvisionLock -Tooling $Tooling `
      -LockFile $provisionLockFile -LockReadbackFile $provisionLockReadbackFile `
      -Nonce $provisionLockNonce -Body {
        Write-BackendConfig $backendFile
        Invoke-RequiredNative -Executable $Tooling.terraform -Arguments @(
          "-chdir=$ModulePath", "init", "-input=false", "-reconfigure", "-lockfile=readonly",
          "-no-color", "-backend-config=$backendFile"
        ) -Failure "FOUNDATION_TERRAFORM_INIT_FAILED" | Out-Null
        Invoke-RequiredNative -Executable $Tooling.terraform -Arguments @(
          "-chdir=$ModulePath", "validate", "-no-color"
        ) -Failure "FOUNDATION_TERRAFORM_VALIDATE_FAILED" | Out-Null
        $gateArguments = if ($isActivation) {
          @(
            "-var=provision_resources=true", "-var=provision_runtime_candidate=true",
            "-var=provision_connector_candidate=true", "-var=activate_runtime=true"
          )
        }
        else {
          @("-var=provision_resources=true", "-var=activate_runtime=false")
        }
        Invoke-RequiredNative -Executable $Tooling.terraform -Arguments (@(
          "-chdir=$ModulePath", "plan", "-input=false", "-lock=true", "-lock-timeout=60s",
          "-no-color", "-out=$planFile", "-var-file=$($Inputs.path)",
          "-var=project_id=$ProjectId"
        ) + $gateArguments) -Failure "FOUNDATION_TERRAFORM_PLAN_FAILED" | Out-Null
        $summary = Get-TerraformPlanSummary -Tooling $Tooling -PlanFile $planFile `
          -RuntimeStateBucket $Inputs.runtimeStateBucket -ProjectNumber $ProjectNumber -Mode $Mode `
          -ExpectedProductionPreflightObjectPath $expectedProductionPreflightObjectPath
        $reusedLaunchDescriptor = $null
        if (-not $isActivation -and $summary.provisionConnectorCandidate -eq $true) {
          $reusedLaunchDescriptor = Reuse-RuntimeEvidenceLaunchDescriptor -Tooling $Tooling `
            -Summary $summary -FinalReadbackFile $launchFinalReadbackFile `
            -JobContractReadbackFile $jobContractReadbackFile
        }
        Invoke-RequiredNative -Executable $Tooling.terraform -Arguments @(
          "-chdir=$ModulePath", "apply", "-input=false", "-lock=true", "-lock-timeout=60s",
          "-no-color", $planFile
        ) -Failure "FOUNDATION_TERRAFORM_APPLY_FAILED" | Out-Null
        $postApplyPlanSha256 = (Get-FileHash -LiteralPath $planFile -Algorithm SHA256).Hash.ToLowerInvariant()
        if ($postApplyPlanSha256 -cne [string]$summary.sha256) {
          Stop-Safely "FOUNDATION_SAVED_PLAN_CHANGED_AFTER_APPLY"
        }
        if ($isActivation) {
          $summary["postApply"] = Assert-ActivationPostApplyState -Tooling $Tooling
          $summary["launchDescriptor"] = $null
        }
        elseif ($null -ne $reusedLaunchDescriptor) {
          $summary["launchDescriptor"] = $reusedLaunchDescriptor
        }
        elseif ($summary.provisionRuntimeCandidate -eq $true) {
          $summary["launchDescriptor"] = Publish-RuntimeEvidenceLaunchDescriptor -Tooling $Tooling `
            -Summary $summary -LaunchDescriptorFile $launchDescriptorFile `
            -StagingReadbackFile $launchStagingReadbackFile -FinalReadbackFile $launchFinalReadbackFile `
            -JobContractFile $jobContractFile -JobContractReadbackFile $jobContractReadbackFile
        }
        else {
          $summary["launchDescriptor"] = [ordered]@{
            verifiedStagingObject   = $null
            object                  = $null
            descriptorBytesSha256   = $null
            savedPlanSha256         = [string]$summary.sha256
            published               = $false
            reused                  = $false
            stagingReadbackVerified = $false
            readbackVerified        = $false
            jobContract = [ordered]@{
              object           = $null
              rawSha256        = $null
              savedPlanSha256  = [string]$summary.sha256
              published        = $false
              reused           = $false
              readbackVerified = $false
            }
          }
        }
        return $summary
      }
    return $provisionResult
  }
  finally {
    if ($hadTerraformDataDirectory) {
      $env:TF_DATA_DIR = $previousTerraformDataDirectory
    }
    else {
      Remove-Item Env:TF_DATA_DIR -ErrorAction SilentlyContinue
    }
    if ($hadGoogleAccessToken) {
      $env:GOOGLE_OAUTH_ACCESS_TOKEN = $previousGoogleAccessToken
    }
    else {
      Remove-Item Env:GOOGLE_OAUTH_ACCESS_TOKEN -ErrorAction SilentlyContinue
    }
    $accessToken = $null
    Remove-PrivateTempFile $launchDescriptorFile
    Remove-PrivateTempFile $launchStagingReadbackFile
    Remove-PrivateTempFile $launchFinalReadbackFile
    Remove-PrivateTempFile $jobContractFile
    Remove-PrivateTempFile $jobContractReadbackFile
    Remove-PrivateTempFile $provisionLockFile
    Remove-PrivateTempFile $provisionLockReadbackFile
    Remove-PrivateTempFile $backendFile
    Remove-PrivateTempFile $planFile
    Remove-PrivateTempDirectory $terraformDataDirectory
  }
}

try {
  $Inputs = Get-ExactInputs
  $Plan = New-FoundationPlan -Inputs $Inputs
  $PlanDigest = $Plan.digest

  if ($Action -in @("plan", "activation-plan")) {
    $evidence = [ordered]@{
      schemaVersion = 1
      kind          = $Plan.contract.kind
      result        = "pass"
      planDigest    = $PlanDigest
      plan          = $Plan.contract
      mutationsPerformed       = $false
      secretPayloadsRecorded   = $false
      rawProviderPayloadRecorded = $false
      contentRecorded          = $false
    }
    Write-NewContentFreeEvidence -Path $EvidenceOut -Value $evidence
    [Console]::Out.WriteLine((ConvertTo-CompactJson ([ordered]@{
      ok = $true; action = $Action; result = "pass"; planDigest = $PlanDigest
      evidenceWritten = $true; mutationsPerformed = $false
    })))
    return
  }

  Assert-ConfirmationDigest
  $FailureCode = "FOUNDATION_PREFLIGHT_FAILED"
  $Tooling = Get-Tooling
  Invoke-RequiredNative -Executable $Tooling.terraform -Arguments @(
    "-chdir=$ModulePath", "fmt", "-check", "-recursive", "-no-color"
  ) -Failure "FOUNDATION_TERRAFORM_FORMAT_INVALID" | Out-Null
  $State = Get-GcpFoundationState -Tooling $Tooling
  $ActivationPromotion = $null
  if ($IsActivationAction) {
    if ($State.bucketStatus -cne "exact-existing") {
      Stop-Safely "ACTIVATION_TERRAFORM_STATE_BUCKET_MISSING"
    }
    Assert-ActivationRequiredApis -Tooling $Tooling
    $ActivationPromotion = Assert-ActivationPromotionContract -Tooling $Tooling -Inputs $Inputs
  }

  if ($Action -in @("preflight", "activation-preflight")) {
    $evidence = [ordered]@{
      schemaVersion = 1
      kind          = if ($IsActivationAction) {
        "azylgo-gcp-runtime-activation-preflight"
      } else {
        "azylgo-gcp-foundation-bootstrap-preflight"
      }
      result        = if (-not $IsActivationAction -and $State.bucketStatus -eq "absent") {
        "ready-to-provision"
      } else {
        "pass"
      }
      planDigest    = $PlanDigest
      project       = [ordered]@{
        id           = $ProjectId
        numberSha256 = Get-Sha256Text $State.projectNumber
        active       = $true
      }
      terraformState = [ordered]@{
        bucket = $TerraformStateBucket
        status = $State.bucketStatus
        location = $Region
        backendPrefix = $BackendPrefix
      }
      tooling = [ordered]@{
        terraformVersionSha256 = $Tooling.terraformDigest
        gcloudVersionSha256    = $Tooling.gcloudDigest
      }
      api = [ordered]@{
        readOnly = $true
        methods  = @("GET")
        serverlessVpcAccessEnabled = $IsActivationAction
      }
      promotion = $ActivationPromotion
      mutationsPerformed       = $false
      secretPayloadsRecorded   = $false
      rawProviderPayloadRecorded = $false
      contentRecorded          = $false
    }
    Write-NewContentFreeEvidence -Path $EvidenceOut -Value $evidence
    [Console]::Out.WriteLine((ConvertTo-CompactJson ([ordered]@{
      ok = $true; action = $Action; result = $evidence.result; planDigest = $PlanDigest
      evidenceWritten = $true; mutationsPerformed = $false
    })))
    return
  }

  $Mode = if ($IsActivationAction) { "Activation" } else { "Foundation" }
  $FailureCode = if ($IsActivationAction) { "ACTIVATION_APPLY_FAILED" } else { "FOUNDATION_PROVISION_FAILED" }
  $bucketCreated = $false
  if (-not $IsActivationAction -and $State.bucketStatus -eq "absent") {
    New-ExactTerraformStateBucket -Tooling $Tooling
    $bucketCreated = $true
    $State = Get-GcpFoundationState -Tooling $Tooling
    if ($State.bucketStatus -ne "exact-existing") {
      Stop-Safely "FOUNDATION_TERRAFORM_STATE_BUCKET_DID_NOT_CONVERGE"
    }
  }
  $TerraformPlan = Invoke-TerraformFoundationProvision -Tooling $Tooling -Inputs $Inputs `
    -ProjectNumber $State.projectNumber -Mode $Mode -ActivationPromotion $ActivationPromotion
  if ($IsActivationAction) {
    $evidence = [ordered]@{
      schemaVersion = 1
      kind          = "azylgo-gcp-runtime-activation"
      result        = "pass"
      planDigest    = $PlanDigest
      terraformState = [ordered]@{
        bucket        = $TerraformStateBucket
        bucketCreated = $false
        exact         = $true
        location      = $Region
        backend       = "gcs"
        backendPrefix = $BackendPrefix
      }
      terraform = [ordered]@{
        savedPlanSha256              = $TerraformPlan.sha256
        changes                     = $TerraformPlan.changes
        provisionResources          = $true
        provisionRuntimeCandidate   = $true
        provisionConnectorCandidate = $true
        activateRuntime             = $true
        savedPlanApplied            = $true
        exactCandidateAuthorityRevocationsApplied =
          ($TerraformPlan.changes.candidateAuthorityRevocation -eq 13)
        destructiveDeleteOrReplaceApplied = $false
      }
      postApply = $TerraformPlan.postApply
      promotion = $ActivationPromotion
      provisionLock = [ordered]@{
        object                  = $TerraformPlan.provisionLock.object
        bytesSha256             = $TerraformPlan.provisionLock.bytesSha256
        acquired                = [bool]$TerraformPlan.provisionLock.acquired
        exactGenerationReleased = [bool]$TerraformPlan.provisionLock.exactGenerationReleased
      }
      mutationsPerformed         = $true
      secretPayloadsRecorded     = $false
      rawProviderPayloadRecorded = $false
      contentRecorded            = $false
    }
  }
  else {
    $evidence = [ordered]@{
    schemaVersion = 1
    kind          = "azylgo-gcp-foundation-bootstrap-provision"
    result        = "pass"
    planDigest    = $PlanDigest
    terraformState = [ordered]@{
      bucket        = $TerraformStateBucket
      bucketCreated = $bucketCreated
      exact         = $true
      location      = $Region
      backend       = "gcs"
      backendPrefix = $BackendPrefix
      versioning    = $true
      publicAccessPrevention = "enforced"
    }
    terraform = [ordered]@{
      savedPlanSha256 = $TerraformPlan.sha256
      changes         = $TerraformPlan.changes
      provisionResources = $true
      provisionRuntimeCandidate = [bool]$TerraformPlan.provisionRuntimeCandidate
      provisionConnectorCandidate = [bool]$TerraformPlan.provisionConnectorCandidate
      activateRuntime     = $false
      savedPlanApplied    = $true
      deleteOrReplaceApplied = (($TerraformPlan.changes.authorityHandoff +
        $TerraformPlan.changes.wifSubjectRestriction +
        $TerraformPlan.changes.phaseBReleaseReaderMigration) -gt 0)
      exactIamAuthorityHandoffApplied = ($TerraformPlan.changes.authorityHandoff -eq 3)
      exactGithubWifSubjectRestrictionApplied =
        ($TerraformPlan.changes.wifSubjectRestriction -eq 3)
      destructiveDeleteOrReplaceApplied = $false
    }
    launchDescriptor = [ordered]@{
      verifiedStagingObject   = $TerraformPlan.launchDescriptor.verifiedStagingObject
      object                  = $TerraformPlan.launchDescriptor.object
      descriptorBytesSha256   = $TerraformPlan.launchDescriptor.descriptorBytesSha256
      savedPlanSha256         = $TerraformPlan.launchDescriptor.savedPlanSha256
      published               = [bool]$TerraformPlan.launchDescriptor.published
      reused                  = [bool]$TerraformPlan.launchDescriptor.reused
      stagingReadbackVerified = [bool]$TerraformPlan.launchDescriptor.stagingReadbackVerified
      readbackVerified        = [bool]$TerraformPlan.launchDescriptor.readbackVerified
      jobContract = [ordered]@{
        object           = $TerraformPlan.launchDescriptor.jobContract.object
        rawSha256        = $TerraformPlan.launchDescriptor.jobContract.rawSha256
        savedPlanSha256  = $TerraformPlan.launchDescriptor.jobContract.savedPlanSha256
        published        = [bool]$TerraformPlan.launchDescriptor.jobContract.published
        reused           = [bool]$TerraformPlan.launchDescriptor.jobContract.reused
        readbackVerified = [bool]$TerraformPlan.launchDescriptor.jobContract.readbackVerified
      }
    }
    launchDescriptorPublished = [bool]$TerraformPlan.launchDescriptor.published
    launchDescriptorReused = [bool]$TerraformPlan.launchDescriptor.reused
    provisionLock = [ordered]@{
      object                  = $TerraformPlan.provisionLock.object
      bytesSha256             = $TerraformPlan.provisionLock.bytesSha256
      acquired                = [bool]$TerraformPlan.provisionLock.acquired
      exactGenerationReleased = [bool]$TerraformPlan.provisionLock.exactGenerationReleased
    }
    mutationsPerformed       = $true
    secretPayloadsRecorded   = $false
    rawProviderPayloadRecorded = $false
    contentRecorded          = $false
    }
  }
  Write-NewContentFreeEvidence -Path $EvidenceOut -Value $evidence
  [Console]::Out.WriteLine((ConvertTo-CompactJson ([ordered]@{
    ok = $true; action = $Action; result = "pass"; planDigest = $PlanDigest
    evidenceWritten = $true; mutationsPerformed = $true
  })))
}
catch {
  $code = if ($_.Exception.Message -match "^[A-Z][A-Z0-9_]{4,100}$") {
    $_.Exception.Message
  }
  else {
    $FailureCode
  }
  if (-not (Test-Path -LiteralPath $EvidenceOut)) {
    try {
      Write-NewContentFreeEvidence -Path $EvidenceOut -Value ([ordered]@{
        schemaVersion = 1
        kind          = if ($IsActivationAction) {
          "azylgo-gcp-runtime-activation-failure"
        } else {
          "azylgo-gcp-foundation-bootstrap-failure"
        }
        result        = "blocked"
        action        = $Action
        planDigest    = $PlanDigest
        code          = $code
        mutationsMayHaveOccurred = $Action -in @("provision", "activate")
        secretPayloadsRecorded   = $false
        rawProviderPayloadRecorded = $false
        contentRecorded          = $false
      })
    }
    catch {
      # Evidence writes are create-new and failure-safe; never expose the nested filesystem error.
    }
  }
  [Console]::Error.WriteLine((ConvertTo-CompactJson ([ordered]@{
    ok = $false; action = $Action; result = "blocked"; code = $code
    planDigest = $PlanDigest; secretPayloadsRecorded = $false
  })))
  exit 1
}
