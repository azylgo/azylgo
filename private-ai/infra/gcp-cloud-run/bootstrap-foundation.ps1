[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)]
  [ValidateSet("plan", "preflight", "provision")]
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
  return $Value | ConvertTo-Json -Depth 30 -Compress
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
    [Parameter(Mandatory = $true)][string]$Name
  )
  $escaped = [Text.RegularExpressions.Regex]::Escape($Name)
  $matches = [Text.RegularExpressions.Regex]::Matches(
    $Content,
    "(?m)^\s*$escaped\s*=\s*`"([^`"\r\n]+)`"\s*(?:#.*)?$"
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
  $tfvarsProject = Get-ExactTfvarString -Content $content -Name "project_id"
  $runtimeStateBucket = Get-ExactTfvarString -Content $content -Name "state_bucket_name"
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
  $contract = [ordered]@{
    schemaVersion = 1
    kind          = "azylgo-gcp-foundation-bootstrap-plan"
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
      activateRuntime     = $false
      savedPlanOnly       = $true
      deleteOrReplace     = "forbiddenExceptExactAuthorityMigrations"
      exactIamAuthorityHandoff = [ordered]@{
        allowed = $true
        from    = "azylgo-image-builder@$ProjectId.iam.gserviceaccount.com"
        to      = "azylgo-ai-release-proof@$ProjectId.iam.gserviceaccount.com"
        addresses = @(
          "google_cloud_run_v2_job_iam_member.builder_updates_preflight[0]",
          "google_cloud_run_v2_job_iam_member.builder_executes_preflight[0]",
          "google_service_account_iam_member.builder_acts_as_preflight[0]"
        )
      }
      exactGithubWifSubjectRestriction = [ordered]@{
        allowed = $true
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
  if ($Suffix -notmatch "^\.[a-z0-9.]+$") {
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

function Get-TerraformPlanSummary {
  param(
    [Parameter(Mandatory = $true)]$Tooling,
    [Parameter(Mandatory = $true)][string]$PlanFile,
    [Parameter(Mandatory = $true)][string]$RuntimeStateBucket,
    [Parameter(Mandatory = $true)][string]$ProjectNumber
  )
  $show = Invoke-RequiredNative -Executable $Tooling.terraform -Arguments @(
    "-chdir=$ModulePath", "show", "-json", $PlanFile
  ) -Failure "FOUNDATION_TERRAFORM_PLAN_READ_FAILED"
  $plan = ConvertFrom-ExactJson $show.stdout "FOUNDATION_TERRAFORM_PLAN_RESPONSE_INVALID"
  Assert-NoSecretPayloadFields $plan
  if ($plan.variables.provision_resources.value -ne $true -or
      $plan.variables.activate_runtime.value -ne $false -or
      [string]$plan.variables.project_id.value -cne $ProjectId -or
      [string]$plan.variables.state_bucket_name.value -cne $RuntimeStateBucket -or
      [string]$plan.variables.state_bucket_name.value -ceq $TerraformStateBucket) {
    Stop-Safely "FOUNDATION_TERRAFORM_PLAN_GATES_INVALID"
  }
  $candidateVariable = $plan.variables.PSObject.Properties["provision_runtime_candidate"]
  $sourceVariable = $plan.variables.PSObject.Properties["runtime_image_source_sha"]
  if ($null -eq $candidateVariable -or $null -eq $sourceVariable -or
      $null -eq $candidateVariable.Value.PSObject.Properties["value"] -or
      $null -eq $sourceVariable.Value.PSObject.Properties["value"] -or
      -not ($candidateVariable.Value.value -is [bool]) -or
      -not ($sourceVariable.Value.value -is [string])) {
    Stop-Safely "FOUNDATION_TERRAFORM_PLAN_RUNTIME_CANDIDATE_INVALID"
  }
  $provisionRuntimeCandidate = [bool]$candidateVariable.Value.value
  $runtimeImageSourceSha = [string]$sourceVariable.Value.value
  if (($provisionRuntimeCandidate -and $runtimeImageSourceSha -cnotmatch "^[a-f0-9]{40}$") -or
      (-not $provisionRuntimeCandidate -and
        $runtimeImageSourceSha -cnotmatch "^(?:|[a-f0-9]{40})$")) {
    Stop-Safely "FOUNDATION_TERRAFORM_PLAN_RUNTIME_CANDIDATE_INVALID"
  }
  $counts = [ordered]@{
    create = 0; update = 0; read = 0; noOp = 0
    authorityHandoff = 0; wifSubjectRestriction = 0
  }
  foreach ($resource in @($plan.resource_changes)) {
    $actions = @($resource.change.actions)
    if (Test-ExactPhaseBAuthorityHandoff -Resource $resource -Actions $actions) {
      $counts.authorityHandoff += 1
      continue
    }
    if (Test-ExactGithubWifSubjectRestriction -Resource $resource -Actions $actions `
        -ProjectNumber $ProjectNumber) {
      $counts.wifSubjectRestriction += 1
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
  if ($counts.authorityHandoff -notin @(0, 3)) {
    Stop-Safely "FOUNDATION_PHASE_B_AUTHORITY_HANDOFF_INCOMPLETE"
  }
  if ($counts.wifSubjectRestriction -notin @(0, 3)) {
    Stop-Safely "FOUNDATION_GITHUB_WIF_SUBJECT_RESTRICTION_INCOMPLETE"
  }
  return [ordered]@{
    sha256                    = (Get-FileHash -LiteralPath $PlanFile -Algorithm SHA256).Hash.ToLowerInvariant()
    provisionRuntimeCandidate = $provisionRuntimeCandidate
    runtimeImageSourceSha     = $runtimeImageSourceSha
    changes                   = $counts
  }
}

function Publish-RuntimeEvidenceLaunchDescriptor {
  param(
    [Parameter(Mandatory = $true)]$Tooling,
    [Parameter(Mandatory = $true)]$Summary,
    [Parameter(Mandatory = $true)][string]$LaunchDescriptorFile,
    [Parameter(Mandatory = $true)][string]$StagingReadbackFile,
    [Parameter(Mandatory = $true)][string]$FinalReadbackFile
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
    "inertAfterActivation", "launchDescriptorObject", "launchDescriptorPublisher"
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
  return [ordered]@{
    verifiedStagingObject    = $verifiedStagingObject
    object                   = $generationQualifiedLaunchObject
    descriptorBytesSha256    = $descriptorBytesSha256
    savedPlanSha256          = [string]$Summary.sha256
    published                = $true
    stagingReadbackVerified  = $true
    readbackVerified         = $true
  }
}

function Invoke-TerraformFoundationProvision {
  param(
    [Parameter(Mandatory = $true)]$Tooling,
    [Parameter(Mandatory = $true)]$Inputs,
    [Parameter(Mandatory = $true)][string]$ProjectNumber
  )
  $backendFile = New-PrivateTempPath ".gcs.tfbackend"
  $planFile = New-PrivateTempPath ".tfplan"
  $provisionLockFile = New-PrivateTempPath ".provision.lock.json"
  $provisionLockReadbackFile = New-PrivateTempPath ".provision.lock.readback.json"
  $launchDescriptorFile = New-PrivateTempPath ".launch.json"
  $launchStagingReadbackFile = New-PrivateTempPath ".launch.staging.readback.json"
  $launchFinalReadbackFile = New-PrivateTempPath ".launch.final.readback.json"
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
        Invoke-RequiredNative -Executable $Tooling.terraform -Arguments @(
          "-chdir=$ModulePath", "plan", "-input=false", "-lock=true", "-lock-timeout=60s",
          "-no-color", "-out=$planFile", "-var-file=$($Inputs.path)",
          "-var=project_id=$ProjectId", "-var=provision_resources=true", "-var=activate_runtime=false"
        ) -Failure "FOUNDATION_TERRAFORM_PLAN_FAILED" | Out-Null
        $summary = Get-TerraformPlanSummary -Tooling $Tooling -PlanFile $planFile `
          -RuntimeStateBucket $Inputs.runtimeStateBucket -ProjectNumber $ProjectNumber
        Invoke-RequiredNative -Executable $Tooling.terraform -Arguments @(
          "-chdir=$ModulePath", "apply", "-input=false", "-lock=true", "-lock-timeout=60s",
          "-no-color", $planFile
        ) -Failure "FOUNDATION_TERRAFORM_APPLY_FAILED" | Out-Null
        $postApplyPlanSha256 = (Get-FileHash -LiteralPath $planFile -Algorithm SHA256).Hash.ToLowerInvariant()
        if ($postApplyPlanSha256 -cne [string]$summary.sha256) {
          Stop-Safely "FOUNDATION_SAVED_PLAN_CHANGED_AFTER_APPLY"
        }
        if ($summary.provisionRuntimeCandidate -eq $true) {
          $summary["launchDescriptor"] = Publish-RuntimeEvidenceLaunchDescriptor -Tooling $Tooling `
            -Summary $summary -LaunchDescriptorFile $launchDescriptorFile `
            -StagingReadbackFile $launchStagingReadbackFile -FinalReadbackFile $launchFinalReadbackFile
        }
        else {
          $summary["launchDescriptor"] = [ordered]@{
            verifiedStagingObject   = $null
            object                  = $null
            descriptorBytesSha256   = $null
            savedPlanSha256         = [string]$summary.sha256
            published               = $false
            stagingReadbackVerified = $false
            readbackVerified        = $false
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

  if ($Action -eq "plan") {
    $evidence = [ordered]@{
      schemaVersion = 1
      kind          = "azylgo-gcp-foundation-bootstrap-plan"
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

  if ($Action -eq "preflight") {
    $evidence = [ordered]@{
      schemaVersion = 1
      kind          = "azylgo-gcp-foundation-bootstrap-preflight"
      result        = if ($State.bucketStatus -eq "absent") { "ready-to-provision" } else { "pass" }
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
      }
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

  $FailureCode = "FOUNDATION_PROVISION_FAILED"
  $bucketCreated = $false
  if ($State.bucketStatus -eq "absent") {
    New-ExactTerraformStateBucket -Tooling $Tooling
    $bucketCreated = $true
    $State = Get-GcpFoundationState -Tooling $Tooling
    if ($State.bucketStatus -ne "exact-existing") {
      Stop-Safely "FOUNDATION_TERRAFORM_STATE_BUCKET_DID_NOT_CONVERGE"
    }
  }
  $TerraformPlan = Invoke-TerraformFoundationProvision -Tooling $Tooling -Inputs $Inputs `
    -ProjectNumber $State.projectNumber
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
      activateRuntime     = $false
      savedPlanApplied    = $true
      deleteOrReplaceApplied = (($TerraformPlan.changes.authorityHandoff +
        $TerraformPlan.changes.wifSubjectRestriction) -gt 0)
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
      stagingReadbackVerified = [bool]$TerraformPlan.launchDescriptor.stagingReadbackVerified
      readbackVerified        = [bool]$TerraformPlan.launchDescriptor.readbackVerified
    }
    launchDescriptorPublished = [bool]$TerraformPlan.launchDescriptor.published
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
        kind          = "azylgo-gcp-foundation-bootstrap-failure"
        result        = "blocked"
        action        = $Action
        planDigest    = $PlanDigest
        code          = $code
        mutationsMayHaveOccurred = $Action -eq "provision"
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
