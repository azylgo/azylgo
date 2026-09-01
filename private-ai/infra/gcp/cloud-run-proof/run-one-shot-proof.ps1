param(
  [Parameter(Mandatory = $true)]
  [switch]$ExecuteSinglePaidProof,
  [string]$ProjectId = "azylgo-private-ai-20260831",
  [string]$Region = "europe-west4",
  [string]$GcloudPath = "gcloud",
  [string]$CloudSdkConfig = "",
  [string]$EvidencePath = ""
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"

$JobName = "azylgo-l4-proof-20260901"
$RepositoryName = "azylgo-l4-proof-20260901"
$ServiceAccountName = "azylgo-l4-proof-20260901"
$ImageName = "gpt-oss-20b-cloud-run-proof"
$ImageTag = "candidate-20260901"
$ProofDirectory = $PSScriptRoot
$MarkerPath = Join-Path ([IO.Path]::GetTempPath()) "$JobName-$ProjectId-$Region-attempt.json"

if (-not $ExecuteSinglePaidProof) {
  throw "PASS_-ExecuteSinglePaidProof_TO_AUTHORIZE_THE_ONE_PAID_PROOF"
}
if ($ProjectId -ne "azylgo-private-ai-20260831") {
  throw "PROJECT_ID_NOT_ALLOWED"
}
if ($Region -ne "europe-west4") {
  throw "REGION_NOT_ALLOWED"
}
if (-not [string]::IsNullOrWhiteSpace($CloudSdkConfig)) {
  $env:CLOUDSDK_CONFIG = $CloudSdkConfig
}
if ([string]::IsNullOrWhiteSpace($EvidencePath)) {
  $EvidencePath = Join-Path $ProofDirectory ".last-proof-evidence.json"
}
if (Test-Path -LiteralPath $MarkerPath) {
  $existingMarker = Get-Content -Raw -LiteralPath $MarkerPath | ConvertFrom-Json
  if ($existingMarker.executionStarted -eq $true) {
    throw "PAID_PROOF_ALREADY_EXECUTED"
  }
}

function Invoke-Gcloud {
  param(
    [Parameter(Mandatory = $true)][string[]]$Arguments,
    [switch]$AllowFailure
  )
  $output = & $GcloudPath @Arguments 2>&1
  $exitCode = $LASTEXITCODE
  $text = ($output | ForEach-Object { $_.ToString() }) -join [Environment]::NewLine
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
  [IO.File]::WriteAllText($temporary, ($Value | ConvertTo-Json -Depth 12), [Text.UTF8Encoding]::new($false))
  Move-Item -LiteralPath $temporary -Destination $Path -Force
}

$ImageUrl = "$Region-docker.pkg.dev/$ProjectId/$RepositoryName/$ImageName`:$ImageTag"
$ServiceAccountEmail = "$ServiceAccountName@$ProjectId.iam.gserviceaccount.com"
$executionName = $null
$proofEvidence = $null
$proofFailure = $null
$cleanup = [ordered]@{
  jobDeleted = $false
  serviceAbsent = $false
  repositoryDeleted = $false
  serviceAccountDeleted = $false
  zeroProofResourcesVerified = $false
}
$mutationStartedAt = [DateTime]::UtcNow.ToString("o")

try {
  Invoke-Gcloud -Arguments @("services", "enable", "run.googleapis.com", "cloudbuild.googleapis.com", "--project", $ProjectId, "--quiet") | Out-Null

  if (Resource-Exists -Arguments @("run", "jobs", "describe", $JobName, "--project", $ProjectId, "--region", $Region, "--format=value(metadata.name)")) {
    throw "PROOF_JOB_ALREADY_EXISTS"
  }
  if (Resource-Exists -Arguments @("run", "services", "describe", $JobName, "--project", $ProjectId, "--region", $Region, "--format=value(metadata.name)")) {
    throw "PROOF_SERVICE_ALREADY_EXISTS"
  }
  if (Resource-Exists -Arguments @("artifacts", "repositories", "describe", $RepositoryName, "--project", $ProjectId, "--location", $Region, "--format=value(name)")) {
    throw "PROOF_REPOSITORY_ALREADY_EXISTS"
  }
  if (Resource-Exists -Arguments @("iam", "service-accounts", "describe", $ServiceAccountEmail, "--project", $ProjectId, "--format=value(email)")) {
    throw "PROOF_SERVICE_ACCOUNT_ALREADY_EXISTS"
  }

  Invoke-Gcloud -Arguments @(
    "artifacts", "repositories", "create", $RepositoryName,
    "--project", $ProjectId,
    "--location", $Region,
    "--repository-format", "docker",
    "--description", "Temporary synthetic AzylGo Cloud Run L4 proof; delete after one execution",
    "--immutable-tags",
    "--quiet"
  ) | Out-Null

  Invoke-Gcloud -Arguments @(
    "iam", "service-accounts", "create", $ServiceAccountName,
    "--project", $ProjectId,
    "--display-name", "Temporary AzylGo L4 proof identity"
  ) | Out-Null

  Invoke-Gcloud -Arguments @(
    "builds", "submit", $ProofDirectory,
    "--project", $ProjectId,
    "--region", $Region,
    "--tag", $ImageUrl,
    "--timeout", "1200s",
    "--quiet"
  ) | Out-Null

  $imageDescription = Invoke-Gcloud -Arguments @(
    "artifacts", "docker", "images", "describe", $ImageUrl,
    "--project", $ProjectId,
    "--format=value(image_summary.digest)"
  )
  $imageDigest = $imageDescription.Text.Trim()
  if ($imageDigest -notmatch "^sha256:[a-f0-9]{64}$") {
    throw "PROOF_IMAGE_DIGEST_INVALID"
  }
  $ImmutableImage = "$Region-docker.pkg.dev/$ProjectId/$RepositoryName/$ImageName@$imageDigest"

  Invoke-Gcloud -Arguments @(
    "run", "jobs", "deploy", $JobName,
    "--project", $ProjectId,
    "--region", $Region,
    "--image", $ImmutableImage,
    "--service-account", $ServiceAccountEmail,
    "--cpu", "8",
    "--memory", "32Gi",
    "--gpu", "1",
    "--gpu-type", "nvidia-l4",
    "--no-gpu-zonal-redundancy",
    "--tasks", "1",
    "--parallelism", "1",
    "--max-retries", "0",
    "--task-timeout", "30m",
    "--set-env-vars", "AZYLGO_PROOF_IMAGE_DIGEST=$imageDigest",
    "--labels", "azylgo-purpose=synthetic-gpu-proof,azylgo-one-shot=true",
    "--quiet"
  ) | Out-Null

  Write-JsonAtomic -Path $MarkerPath -Value ([ordered]@{
    schemaVersion = "azylgo.private-ai.cloud-run-gpu-proof-attempt.v1"
    executionStarted = $true
    projectId = $ProjectId
    region = $Region
    jobName = $JobName
    imageDigest = $imageDigest
    startedAt = [DateTime]::UtcNow.ToString("o")
  })

  $execution = Invoke-Gcloud -Arguments @(
    "run", "jobs", "execute", $JobName,
    "--project", $ProjectId,
    "--region", $Region,
    "--wait",
    "--format=value(metadata.name)"
  ) -AllowFailure
  $executionName = ($execution.Text -split "`r?`n" | Where-Object { $_ -match "executions/|^[a-z0-9-]+$" } | Select-Object -Last 1)
  if ([string]::IsNullOrWhiteSpace($executionName)) {
    $latest = Invoke-Gcloud -Arguments @(
      "run", "jobs", "executions", "list",
      "--job", $JobName,
      "--project", $ProjectId,
      "--region", $Region,
      "--limit", "1",
      "--sort-by=~metadata.creationTimestamp",
      "--format=value(metadata.name)"
    )
    $executionName = $latest.Text.Trim()
  }
  if ([string]::IsNullOrWhiteSpace($executionName)) {
    throw "EXECUTION_NAME_UNAVAILABLE"
  }

  $executionLeaf = ($executionName -split "/")[-1]
  $logFilter = "resource.type=`"cloud_run_job`" AND resource.labels.job_name=`"$JobName`" AND labels.`"run.googleapis.com/execution_name`"=`"$executionLeaf`" AND textPayload:`"AZYLGO_CLOUD_RUN_GPU_PROOF `""
  $logs = Invoke-Gcloud -Arguments @(
    "logging", "read",
    $logFilter,
    "--project", $ProjectId,
    "--limit", "1",
    "--order=desc",
    "--format=value(textPayload)"
  )
  $proofLine = ($logs.Text -split "`r?`n" | Where-Object { $_ -match "AZYLGO_CLOUD_RUN_GPU_PROOF \{" } | Select-Object -First 1)
  if ([string]::IsNullOrWhiteSpace($proofLine)) {
    throw "CONTENT_FREE_EVIDENCE_UNAVAILABLE"
  }
  $jsonStart = $proofLine.IndexOf("{")
  $proofEvidence = $proofLine.Substring($jsonStart) | ConvertFrom-Json
  if ($execution.ExitCode -ne 0 -and $proofEvidence.status -ne "failed") {
    throw "EXECUTION_STATUS_MISMATCH"
  }
  if ($proofEvidence.status -ne "passed") {
    throw "GPU_PROOF_FAILED"
  }
}
catch {
  $proofFailure = $_.Exception.Message
}
finally {
  if (Resource-Exists -Arguments @("run", "jobs", "describe", $JobName, "--project", $ProjectId, "--region", $Region, "--format=value(metadata.name)")) {
    Invoke-Gcloud -Arguments @("run", "jobs", "delete", $JobName, "--project", $ProjectId, "--region", $Region, "--quiet") -AllowFailure | Out-Null
  }
  $cleanup.jobDeleted = -not (Resource-Exists -Arguments @("run", "jobs", "describe", $JobName, "--project", $ProjectId, "--region", $Region, "--format=value(metadata.name)"))
  $cleanup.serviceAbsent = -not (Resource-Exists -Arguments @("run", "services", "describe", $JobName, "--project", $ProjectId, "--region", $Region, "--format=value(metadata.name)"))

  if (Resource-Exists -Arguments @("artifacts", "repositories", "describe", $RepositoryName, "--project", $ProjectId, "--location", $Region, "--format=value(name)")) {
    Invoke-Gcloud -Arguments @("artifacts", "repositories", "delete", $RepositoryName, "--project", $ProjectId, "--location", $Region, "--quiet") -AllowFailure | Out-Null
  }
  $cleanup.repositoryDeleted = -not (Resource-Exists -Arguments @("artifacts", "repositories", "describe", $RepositoryName, "--project", $ProjectId, "--location", $Region, "--format=value(name)"))

  if (Resource-Exists -Arguments @("iam", "service-accounts", "describe", $ServiceAccountEmail, "--project", $ProjectId, "--format=value(email)")) {
    Invoke-Gcloud -Arguments @("iam", "service-accounts", "delete", $ServiceAccountEmail, "--project", $ProjectId, "--quiet") -AllowFailure | Out-Null
  }
  $cleanup.serviceAccountDeleted = -not (Resource-Exists -Arguments @("iam", "service-accounts", "describe", $ServiceAccountEmail, "--project", $ProjectId, "--format=value(email)"))
  $cleanup.zeroProofResourcesVerified = (
    $cleanup.jobDeleted -and
    $cleanup.serviceAbsent -and
    $cleanup.repositoryDeleted -and
    $cleanup.serviceAccountDeleted
  )

  $record = [ordered]@{
    schemaVersion = "azylgo.private-ai.cloud-run-gpu-proof-record.v1"
    projectId = $ProjectId
    region = $Region
    jobName = $JobName
    executionName = $executionName
    mutationStartedAt = $mutationStartedAt
    recordedAt = [DateTime]::UtcNow.ToString("o")
    proof = $proofEvidence
    failureCode = $proofFailure
    cleanup = $cleanup
    providerResidue = @("Cloud Run Admin API remains enabled", "Cloud Build API remains enabled", "immutable Cloud Build history remains provider-managed")
  }
  Write-JsonAtomic -Path $EvidencePath -Value $record
}

if ($null -ne $proofFailure) {
  throw $proofFailure
}
if (-not $cleanup.zeroProofResourcesVerified) {
  throw "PROOF_RESOURCE_CLEANUP_INCOMPLETE"
}
