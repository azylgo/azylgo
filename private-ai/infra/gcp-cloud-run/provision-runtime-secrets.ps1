[CmdletBinding()]
param(
  [ValidateSet("plan", "provision")]
  [string]$Action = "plan",

  [Parameter(Mandatory = $true)]
  [ValidatePattern("^[a-z][a-z0-9-]{4,28}[a-z0-9]$")]
  [string]$ProjectId,

  [Parameter(Mandatory = $true)]
  [string]$GcloudPath,

  [Parameter(Mandatory = $true)]
  [string]$GcloudConfigPath,

  [Parameter(Mandatory = $true)]
  [string]$EvidenceOut,

  [string]$ConfirmMutation = ""
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"
$PSNativeCommandUseErrorActionPreference = $false

$Hostname = "private-ai-origin.azylgo.pl"
$SchemaVersion = "azylgo.private-ai.runtime-secret-provision.v2"
$SecretDefinitions = @(
  [ordered]@{
    purpose  = "gateway_tls_ca"
    secretId = "azylgo-private-ai-gateway-tls-ca"
    fileName = "gateway-tls-ca.pem"
  },
  [ordered]@{
    purpose  = "gateway_tls_cert"
    secretId = "azylgo-private-ai-gateway-tls-cert"
    fileName = "gateway-tls-chain.pem"
  },
  [ordered]@{
    purpose  = "gateway_tls_key"
    secretId = "azylgo-private-ai-gateway-tls-key"
    fileName = "gateway-tls-key.pem"
  },
  [ordered]@{
    purpose  = "input_unwrap_key"
    secretId = "azylgo-private-ai-input-unwrap-key"
    fileName = "input-unwrap-key.pem"
  },
  [ordered]@{
    purpose  = "internal_model_token"
    secretId = "azylgo-private-ai-internal-model-token"
    fileName = "internal-model-token"
  }
)
$ControlPlaneHandoffOwnership = [ordered]@{
  workflow = ".github/workflows/bootstrap-private-ai-cloudflare-control-plane.yml"
  secretVersions = @(
    [ordered]@{
      purpose  = "tunnel_hmac"
      secretId = "azylgo-private-ai-tunnel-hmac"
    },
    [ordered]@{
      purpose  = "tunnel_token"
      secretId = "azylgo-cloudflare-tunnel-token"
    }
  )
}

$ResolvedGcloud = $null
$ResolvedGcloudConfig = $null
$EvidenceStream = $null
$TempDirectory = $null
$ProjectNumber = $null
$GcloudVersionSha256 = $null
$GcloudExecutableSha256 = $null
$ScriptSha256 = $null
$PlanDigest = $null
$ContainerStates = @()
$MaterialRecords = @{}
$CreatedVersions = @{}
$AttemptedAdds = 0
$FailureCode = $null
$Phase = "input-validation"
$StartedAtUtc = [DateTimeOffset]::UtcNow
$PreviousCloudSdkConfig = $null
$PreviousDisablePrompts = $null
$HadCloudSdkConfig = Test-Path Env:CLOUDSDK_CONFIG
$HadDisablePrompts = Test-Path Env:CLOUDSDK_CORE_DISABLE_PROMPTS

function Stop-Safely {
  param([Parameter(Mandatory = $true)][string]$Code)
  throw [InvalidOperationException]::new($Code)
}

function Get-SafeFailureCode {
  param([Parameter(Mandatory = $true)]$Exception)
  $message = [string]$Exception.Message
  if ($message -cmatch "^RUNTIME_SECRET_[A-Z0-9_]+$") {
    return $message
  }
  return "RUNTIME_SECRET_PROVISIONER_UNEXPECTED_FAILURE"
}

function ConvertTo-CompactJson {
  param([Parameter(Mandatory = $true)]$Value)
  return $Value | ConvertTo-Json -Depth 30 -Compress
}

function Get-Sha256Bytes {
  param([Parameter(Mandatory = $true)][byte[]]$Value)
  return [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($Value)).ToLowerInvariant()
}

function Get-Sha256Text {
  param([Parameter(Mandatory = $true)][string]$Value)
  $bytes = [Text.Encoding]::UTF8.GetBytes($Value)
  try {
    return Get-Sha256Bytes $bytes
  }
  finally {
    [Security.Cryptography.CryptographicOperations]::ZeroMemory($bytes)
  }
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

function Test-PathInsideDirectory {
  param(
    [Parameter(Mandatory = $true)][string]$Parent,
    [Parameter(Mandatory = $true)][string]$Candidate
  )
  $relative = [IO.Path]::GetRelativePath(
    [IO.Path]::GetFullPath($Parent),
    [IO.Path]::GetFullPath($Candidate)
  )
  return -not [IO.Path]::IsPathRooted($relative) -and
    $relative -cne ".." -and
    -not $relative.StartsWith("..$([IO.Path]::DirectorySeparatorChar)", [StringComparison]::Ordinal)
}

function Protect-PrivateDirectory {
  param([Parameter(Mandatory = $true)][string]$Path)
  if ($IsWindows) {
    $identity = [Security.Principal.WindowsIdentity]::GetCurrent().User
    if ($null -eq $identity) {
      Stop-Safely "RUNTIME_SECRET_TEMP_PERMISSIONS_FAILED"
    }
    $security = [Security.AccessControl.DirectorySecurity]::new()
    $security.SetOwner($identity)
    $security.SetAccessRuleProtection($true, $false)
    $inheritance = [Security.AccessControl.InheritanceFlags]::ContainerInherit -bor
      [Security.AccessControl.InheritanceFlags]::ObjectInherit
    $rule = [Security.AccessControl.FileSystemAccessRule]::new(
      $identity,
      [Security.AccessControl.FileSystemRights]::FullControl,
      $inheritance,
      [Security.AccessControl.PropagationFlags]::None,
      [Security.AccessControl.AccessControlType]::Allow
    )
    $security.AddAccessRule($rule) | Out-Null
    Set-Acl -LiteralPath $Path -AclObject $security
    $verified = Get-Acl -LiteralPath $Path
    if (-not $verified.AreAccessRulesProtected) {
      Stop-Safely "RUNTIME_SECRET_TEMP_PERMISSIONS_FAILED"
    }
    $foreignAllows = @($verified.Access | Where-Object {
        $_.AccessControlType -eq [Security.AccessControl.AccessControlType]::Allow -and
        $_.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value -cne $identity.Value
      })
    if ($foreignAllows.Count -ne 0) {
      Stop-Safely "RUNTIME_SECRET_TEMP_PERMISSIONS_FAILED"
    }
    return
  }
  $mode = [IO.UnixFileMode]::UserRead -bor [IO.UnixFileMode]::UserWrite -bor
    [IO.UnixFileMode]::UserExecute
  [IO.File]::SetUnixFileMode($Path, $mode)
  if ([IO.File]::GetUnixFileMode($Path) -ne $mode) {
    Stop-Safely "RUNTIME_SECRET_TEMP_PERMISSIONS_FAILED"
  }
}

function New-PrivateTempDirectory {
  $tempRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath())
  $path = Join-Path $tempRoot ("azylgo-runtime-secrets-" + [Guid]::NewGuid().ToString("N"))
  [IO.Directory]::CreateDirectory($path) | Out-Null
  try {
    Protect-PrivateDirectory $path
    return [IO.Path]::GetFullPath($path)
  }
  catch {
    if (Test-Path -LiteralPath $path) {
      [IO.Directory]::Delete($path, $true)
    }
    throw
  }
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
      -not (Test-PathInsideDirectory -Parent $tempRoot -Candidate $resolved) -or
      [IO.Path]::GetFileName($resolved) -cnotmatch "^azylgo-runtime-secrets-[a-f0-9]{32}$") {
    Stop-Safely "RUNTIME_SECRET_TEMP_DELETE_REFUSED"
  }
  [IO.Directory]::Delete($resolved, $true)
  if (Test-Path -LiteralPath $resolved) {
    Stop-Safely "RUNTIME_SECRET_TEMP_CLEANUP_FAILED"
  }
}

function Write-NewPrivateBytes {
  param(
    [Parameter(Mandatory = $true)][string]$Path,
    [Parameter(Mandatory = $true)][byte[]]$Bytes
  )
  if ($null -eq $TempDirectory -or -not (Test-PathInsideDirectory -Parent $TempDirectory -Candidate $Path)) {
    Stop-Safely "RUNTIME_SECRET_PRIVATE_FILE_PATH_INVALID"
  }
  $stream = [IO.File]::Open(
    $Path,
    [IO.FileMode]::CreateNew,
    [IO.FileAccess]::Write,
    [IO.FileShare]::None
  )
  try {
    $stream.Write($Bytes, 0, $Bytes.Length)
    $stream.Flush($true)
  }
  finally {
    $stream.Dispose()
  }
  if (-not $IsWindows) {
    $mode = [IO.UnixFileMode]::UserRead -bor [IO.UnixFileMode]::UserWrite
    [IO.File]::SetUnixFileMode($Path, $mode)
    if ([IO.File]::GetUnixFileMode($Path) -ne $mode) {
      Stop-Safely "RUNTIME_SECRET_PRIVATE_FILE_PERMISSIONS_FAILED"
    }
  }
}

function Write-NewPrivateText {
  param(
    [Parameter(Mandatory = $true)][string]$Path,
    [Parameter(Mandatory = $true)][string]$Value
  )
  $bytes = [Text.UTF8Encoding]::new($false).GetBytes($Value)
  try {
    Write-NewPrivateBytes -Path $Path -Bytes $bytes
  }
  finally {
    [Security.Cryptography.CryptographicOperations]::ZeroMemory($bytes)
  }
}

function Open-NewEvidenceStream {
  param([Parameter(Mandatory = $true)][string]$Path)
  $resolved = [IO.Path]::GetFullPath($Path)
  if (-not [IO.Path]::GetExtension($resolved).Equals(".json", [StringComparison]::OrdinalIgnoreCase)) {
    Stop-Safely "RUNTIME_SECRET_EVIDENCE_PATH_INVALID"
  }
  $parent = [IO.Path]::GetDirectoryName($resolved)
  if ([string]::IsNullOrWhiteSpace($parent)) {
    Stop-Safely "RUNTIME_SECRET_EVIDENCE_PATH_INVALID"
  }
  [IO.Directory]::CreateDirectory($parent) | Out-Null
  return [IO.File]::Open(
    $resolved,
    [IO.FileMode]::CreateNew,
    [IO.FileAccess]::Write,
    [IO.FileShare]::None
  )
}

function Write-Evidence {
  param(
    [Parameter(Mandatory = $true)][IO.FileStream]$Stream,
    [Parameter(Mandatory = $true)]$Value
  )
  $serialized = ($Value | ConvertTo-Json -Depth 30) + [Environment]::NewLine
  if ($serialized -match "-----BEGIN |-----END ") {
    Stop-Safely "RUNTIME_SECRET_EVIDENCE_CONTENT_REJECTED"
  }
  $bytes = [Text.UTF8Encoding]::new($false).GetBytes($serialized)
  try {
    $Stream.Write($bytes, 0, $bytes.Length)
    $Stream.Flush($true)
  }
  finally {
    [Security.Cryptography.CryptographicOperations]::ZeroMemory($bytes)
    $Stream.Dispose()
  }
}

function Resolve-ExactGcloud {
  if (-not [IO.Path]::IsPathRooted($GcloudPath)) {
    Stop-Safely "RUNTIME_SECRET_GCLOUD_PATH_INVALID"
  }
  $resolved = [IO.Path]::GetFullPath($GcloudPath)
  if (-not (Test-Path -LiteralPath $resolved -PathType Leaf)) {
    Stop-Safely "RUNTIME_SECRET_GCLOUD_PATH_INVALID"
  }
  $command = Get-Command -Name $resolved -CommandType Application, ExternalScript -ErrorAction SilentlyContinue |
    Select-Object -First 1
  if ($null -eq $command -or [IO.Path]::GetFullPath($command.Source) -cne $resolved) {
    Stop-Safely "RUNTIME_SECRET_GCLOUD_PATH_INVALID"
  }
  return $resolved
}

function Resolve-ExactGcloudConfig {
  if (-not [IO.Path]::IsPathRooted($GcloudConfigPath)) {
    Stop-Safely "RUNTIME_SECRET_GCLOUD_CONFIG_INVALID"
  }
  $resolved = [IO.Path]::GetFullPath($GcloudConfigPath)
  if (-not (Test-Path -LiteralPath $resolved -PathType Container)) {
    Stop-Safely "RUNTIME_SECRET_GCLOUD_CONFIG_INVALID"
  }
  return $resolved
}

function Invoke-GcloudOnce {
  param([Parameter(Mandatory = $true)][string[]]$Arguments)
  if ($null -eq $TempDirectory -or $null -eq $ResolvedGcloud) {
    Stop-Safely "RUNTIME_SECRET_GCLOUD_CONTEXT_INVALID"
  }
  $nonce = [Guid]::NewGuid().ToString("N")
  $stdoutPath = Join-Path $TempDirectory "$nonce.stdout"
  $stderrPath = Join-Path $TempDirectory "$nonce.stderr"
  try {
    & $ResolvedGcloud @Arguments 1> $stdoutPath 2> $stderrPath
    $exitCode = [int]$LASTEXITCODE
    $stdoutItem = Get-Item -LiteralPath $stdoutPath
    $stderrItem = Get-Item -LiteralPath $stderrPath
    if ($stdoutItem.Length -gt 1048576 -or $stderrItem.Length -gt 1048576) {
      Stop-Safely "RUNTIME_SECRET_GCLOUD_OUTPUT_TOO_LARGE"
    }
    return [ordered]@{
      exitCode = $exitCode
      stdout   = [IO.File]::ReadAllText($stdoutPath, [Text.Encoding]::UTF8)
    }
  }
  finally {
    if (Test-Path -LiteralPath $stdoutPath) {
      [IO.File]::Delete($stdoutPath)
    }
    if (Test-Path -LiteralPath $stderrPath) {
      [IO.File]::Delete($stderrPath)
    }
  }
}

function Invoke-RequiredGcloud {
  param(
    [Parameter(Mandatory = $true)][string[]]$Arguments,
    [Parameter(Mandatory = $true)][string]$Failure
  )
  $result = Invoke-GcloudOnce -Arguments $Arguments
  if ($result.exitCode -ne 0) {
    Stop-Safely $Failure
  }
  return $result
}

function Get-GcloudMetadata {
  $versionResult = Invoke-RequiredGcloud -Arguments @(
    "version", "--format=json", "--quiet", "--verbosity=error"
  ) -Failure "RUNTIME_SECRET_GCLOUD_VERSION_FAILED"
  $version = ConvertFrom-ExactJson $versionResult.stdout "RUNTIME_SECRET_GCLOUD_VERSION_INVALID"
  $versionProperty = $version.PSObject.Properties["Google Cloud SDK"]
  if ($null -eq $versionProperty -or [string]::IsNullOrWhiteSpace([string]$versionProperty.Value)) {
    Stop-Safely "RUNTIME_SECRET_GCLOUD_VERSION_INVALID"
  }
  return [ordered]@{
    versionSha256    = Get-Sha256Text ([string]$versionProperty.Value)
    executableSha256 = (Get-FileHash -LiteralPath $ResolvedGcloud -Algorithm SHA256).Hash.ToLowerInvariant()
  }
}

function Get-ExactProjectNumber {
  $result = Invoke-RequiredGcloud -Arguments @(
    "projects", "describe", $ProjectId, "--format=json", "--quiet", "--verbosity=error"
  ) -Failure "RUNTIME_SECRET_PROJECT_READ_FAILED"
  $project = ConvertFrom-ExactJson $result.stdout "RUNTIME_SECRET_PROJECT_READ_INVALID"
  $number = [string]$project.projectNumber
  if ([string]$project.projectId -cne $ProjectId -or
      [string]$project.lifecycleState -cne "ACTIVE" -or
      $number -cnotmatch "^[1-9][0-9]*$") {
    Stop-Safely "RUNTIME_SECRET_PROJECT_BINDING_INVALID"
  }
  return $number
}

function Get-SecretContainerState {
  param([Parameter(Mandatory = $true)]$Definition)
  $secretId = [string]$Definition.secretId
  $describeResult = Invoke-RequiredGcloud -Arguments @(
    "secrets", "describe", $secretId, "--project", $ProjectId,
    "--format=json", "--quiet", "--verbosity=error"
  ) -Failure "RUNTIME_SECRET_CONTAINER_READ_FAILED"
  $secret = ConvertFrom-ExactJson $describeResult.stdout "RUNTIME_SECRET_CONTAINER_READ_INVALID"
  $allowedNames = @(
    "projects/$ProjectId/secrets/$secretId",
    "projects/$ProjectNumber/secrets/$secretId"
  )
  if ($allowedNames -cnotcontains [string]$secret.name -or
      [string]::IsNullOrWhiteSpace([string]$secret.createTime) -or
      [string]::IsNullOrWhiteSpace([string]$secret.etag) -or
      $null -eq $secret.PSObject.Properties["replication"]) {
    Stop-Safely "RUNTIME_SECRET_CONTAINER_BINDING_INVALID"
  }
  $binding = [ordered]@{
    createTime  = [string]$secret.createTime
    etag        = [string]$secret.etag
    name        = [string]$secret.name
    replication = $secret.replication
  }
  $listResult = Invoke-RequiredGcloud -Arguments @(
    "secrets", "versions", "list", $secretId, "--project", $ProjectId,
    "--limit=2", "--format=json", "--quiet", "--verbosity=error"
  ) -Failure "RUNTIME_SECRET_VERSION_LIST_FAILED"
  $versions = @(ConvertFrom-ExactJson $listResult.stdout "RUNTIME_SECRET_VERSION_LIST_INVALID")
  if ($versions.Count -ne 0) {
    Stop-Safely "RUNTIME_SECRET_CONTAINER_NOT_EMPTY"
  }
  return [ordered]@{
    purpose                = [string]$Definition.purpose
    secretId               = $secretId
    containerMetadataSha256 = Get-Sha256Text (ConvertTo-CompactJson $binding)
  }
}

function Get-AllEmptyContainerStates {
  $states = @()
  foreach ($definition in $SecretDefinitions) {
    $states += Get-SecretContainerState $definition
  }
  return $states
}

function Assert-UnchangedEmptyContainers {
  param([Parameter(Mandatory = $true)][object[]]$Expected)
  $current = @(Get-AllEmptyContainerStates)
  if ($current.Count -ne $Expected.Count) {
    Stop-Safely "RUNTIME_SECRET_CONTAINER_SET_CHANGED"
  }
  for ($index = 0; $index -lt $Expected.Count; $index += 1) {
    if ([string]$current[$index].purpose -cne [string]$Expected[$index].purpose -or
        [string]$current[$index].secretId -cne [string]$Expected[$index].secretId -or
        [string]$current[$index].containerMetadataSha256 -cne
          [string]$Expected[$index].containerMetadataSha256) {
      Stop-Safely "RUNTIME_SECRET_CONTAINER_SET_CHANGED"
    }
  }
}

function Get-PlanContract {
  param([Parameter(Mandatory = $true)][object[]]$States)
  return [ordered]@{
    schemaVersion            = $SchemaVersion
    projectId                = $ProjectId
    projectNumber            = $ProjectNumber
    hostname                 = $Hostname
    sourceSha256             = $ScriptSha256
    gcloudVersionSha256      = $GcloudVersionSha256
    gcloudExecutableSha256   = $GcloudExecutableSha256
    requiredContainerState   = "exists-with-zero-versions"
    tls                      = [ordered]@{
      caAlgorithm      = "RSA-4096-SHA256"
      leafAlgorithm    = "RSA-3072-SHA256"
      leafSan          = @($Hostname)
      leafExtendedUse  = @("serverAuth")
      payload          = "leaf-plus-ca-pem-chain"
    }
    inputUnwrapKey           = [ordered]@{
      algorithm = "RSA-3072"
      encoding  = "PKCS8-PEM"
    }
    symmetricSecrets         = [ordered]@{
      purposes   = @("internal_model_token")
      byteLength = 32
      encoding   = "canonical-base64url-no-padding"
    }
    externalSecretOwnership  = $ControlPlaneHandoffOwnership
    secrets                  = @($States | ForEach-Object {
        [ordered]@{
          purpose                 = [string]$_.purpose
          secretId                = [string]$_.secretId
          containerMetadataSha256 = [string]$_.containerMetadataSha256
        }
      })
  }
}

function Get-ExactConfirmationPhrase {
  return "PROVISION FIVE AZYLGO PRIVATE AI BASE RUNTIME SECRET VERSIONS IN $ProjectId FOR PLAN $PlanDigest"
}

function Get-PayloadSha256 {
  param([Parameter(Mandatory = $true)][string]$Path)
  return (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()
}

function Write-CanonicalBase64UrlSecret {
  param([Parameter(Mandatory = $true)][string]$Path)
  $random = [byte[]]::new(32)
  [Security.Cryptography.RandomNumberGenerator]::Fill($random)
  try {
    $encoded = [Convert]::ToBase64String($random).TrimEnd("=").Replace("+", "-").Replace("/", "_")
    if ($encoded.Length -ne 43 -or $encoded -cnotmatch "^[A-Za-z0-9_-]{43}$") {
      Stop-Safely "RUNTIME_SECRET_BASE64URL_ENCODING_FAILED"
    }
    Write-NewPrivateText -Path $Path -Value $encoded
  }
  finally {
    [Security.Cryptography.CryptographicOperations]::ZeroMemory($random)
  }
}

function New-SecretMaterials {
  $paths = @{}
  foreach ($definition in $SecretDefinitions) {
    $paths[[string]$definition.purpose] = Join-Path $TempDirectory ([string]$definition.fileName)
  }

  $caRsa = $null
  $leafRsa = $null
  $unwrapRsa = $null
  $caCertificate = $null
  $leafCertificateWithoutKey = $null
  $leafCertificate = $null
  $chain = $null
  try {
    $caRsa = [Security.Cryptography.RSA]::Create(4096)
    $caRequest = [Security.Cryptography.X509Certificates.CertificateRequest]::new(
      "CN=AzylGo Private AI Runtime Root CA",
      $caRsa,
      [Security.Cryptography.HashAlgorithmName]::SHA256,
      [Security.Cryptography.RSASignaturePadding]::Pkcs1
    )
    $caRequest.CertificateExtensions.Add(
      [Security.Cryptography.X509Certificates.X509BasicConstraintsExtension]::new($true, $false, 0, $true)
    )
    $caUsage = [Security.Cryptography.X509Certificates.X509KeyUsageFlags]::KeyCertSign -bor
      [Security.Cryptography.X509Certificates.X509KeyUsageFlags]::CrlSign
    $caRequest.CertificateExtensions.Add(
      [Security.Cryptography.X509Certificates.X509KeyUsageExtension]::new($caUsage, $true)
    )
    $caRequest.CertificateExtensions.Add(
      [Security.Cryptography.X509Certificates.X509SubjectKeyIdentifierExtension]::new($caRequest.PublicKey, $false)
    )
    $notBefore = [DateTimeOffset]::UtcNow.AddMinutes(-5)
    $caNotAfter = $notBefore.AddYears(5)
    $caCertificate = $caRequest.CreateSelfSigned($notBefore, $caNotAfter)

    $leafRsa = [Security.Cryptography.RSA]::Create(3072)
    $leafRequest = [Security.Cryptography.X509Certificates.CertificateRequest]::new(
      "CN=$Hostname",
      $leafRsa,
      [Security.Cryptography.HashAlgorithmName]::SHA256,
      [Security.Cryptography.RSASignaturePadding]::Pkcs1
    )
    $leafRequest.CertificateExtensions.Add(
      [Security.Cryptography.X509Certificates.X509BasicConstraintsExtension]::new($false, $false, 0, $true)
    )
    $leafUsage = [Security.Cryptography.X509Certificates.X509KeyUsageFlags]::DigitalSignature -bor
      [Security.Cryptography.X509Certificates.X509KeyUsageFlags]::KeyEncipherment
    $leafRequest.CertificateExtensions.Add(
      [Security.Cryptography.X509Certificates.X509KeyUsageExtension]::new($leafUsage, $true)
    )
    $ekuOids = [Security.Cryptography.OidCollection]::new()
    $ekuOids.Add([Security.Cryptography.Oid]::new("1.3.6.1.5.5.7.3.1")) | Out-Null
    $leafRequest.CertificateExtensions.Add(
      [Security.Cryptography.X509Certificates.X509EnhancedKeyUsageExtension]::new($ekuOids, $false)
    )
    $sanBuilder = [Security.Cryptography.X509Certificates.SubjectAlternativeNameBuilder]::new()
    $sanBuilder.AddDnsName($Hostname)
    $expectedSan = $sanBuilder.Build($false)
    $leafRequest.CertificateExtensions.Add($expectedSan)
    $leafRequest.CertificateExtensions.Add(
      [Security.Cryptography.X509Certificates.X509SubjectKeyIdentifierExtension]::new($leafRequest.PublicKey, $false)
    )
    $serial = [byte[]]::new(16)
    [Security.Cryptography.RandomNumberGenerator]::Fill($serial)
    $serial[0] = $serial[0] -band 0x7F
    if (($serial | Where-Object { $_ -ne 0 }).Count -eq 0) {
      $serial[$serial.Length - 1] = 1
    }
    $leafNotAfter = $notBefore.AddDays(397)
    try {
      $leafCertificateWithoutKey = $leafRequest.Create(
        $caCertificate,
        $notBefore,
        $leafNotAfter,
        $serial
      )
    }
    finally {
      [Security.Cryptography.CryptographicOperations]::ZeroMemory($serial)
    }
    $leafCertificate = [Security.Cryptography.X509Certificates.RSACertificateExtensions]::CopyWithPrivateKey(
      $leafCertificateWithoutKey,
      $leafRsa
    )

    $actualSan = @($leafCertificate.Extensions | Where-Object { $_.Oid.Value -ceq "2.5.29.17" })
    if ($actualSan.Count -ne 1 -or
        [Convert]::ToBase64String($actualSan[0].RawData) -cne
          [Convert]::ToBase64String($expectedSan.RawData) -or
        -not $leafCertificate.MatchesHostname($Hostname, $false, $false)) {
      Stop-Safely "RUNTIME_SECRET_TLS_SAN_INVALID"
    }

    $chain = [Security.Cryptography.X509Certificates.X509Chain]::new()
    $chain.ChainPolicy.TrustMode = [Security.Cryptography.X509Certificates.X509ChainTrustMode]::CustomRootTrust
    $chain.ChainPolicy.CustomTrustStore.Add($caCertificate) | Out-Null
    $chain.ChainPolicy.RevocationMode = [Security.Cryptography.X509Certificates.X509RevocationMode]::NoCheck
    $chain.ChainPolicy.VerificationFlags = [Security.Cryptography.X509Certificates.X509VerificationFlags]::NoFlag
    if (-not $chain.Build($leafCertificate) -or $chain.ChainElements.Count -ne 2 -or
        $chain.ChainElements[0].Certificate.Thumbprint -cne $leafCertificate.Thumbprint -or
        $chain.ChainElements[1].Certificate.Thumbprint -cne $caCertificate.Thumbprint) {
      Stop-Safely "RUNTIME_SECRET_TLS_CHAIN_INVALID"
    }

    $caPem = $caCertificate.ExportCertificatePem().TrimEnd() + "`n"
    $leafPem = $leafCertificate.ExportCertificatePem().TrimEnd() + "`n"
    $chainPem = $leafPem + $caPem
    $leafKeyPem = $leafRsa.ExportPkcs8PrivateKeyPem().TrimEnd() + "`n"
    Write-NewPrivateText -Path $paths.gateway_tls_ca -Value $caPem
    Write-NewPrivateText -Path $paths.gateway_tls_cert -Value $chainPem
    Write-NewPrivateText -Path $paths.gateway_tls_key -Value $leafKeyPem

    $unwrapRsa = [Security.Cryptography.RSA]::Create(3072)
    $unwrapKeyPem = $unwrapRsa.ExportPkcs8PrivateKeyPem().TrimEnd() + "`n"
    Write-NewPrivateText -Path $paths.input_unwrap_key -Value $unwrapKeyPem
    Write-CanonicalBase64UrlSecret -Path $paths.internal_model_token

    $records = @{}
    $records.gateway_tls_ca = [ordered]@{
      path          = $paths.gateway_tls_ca
      payloadSha256 = Get-PayloadSha256 $paths.gateway_tls_ca
      metadata      = [ordered]@{
        encoding              = "PEM"
        certificateAuthority  = $true
        keyAlgorithm          = "RSA"
        keyBits               = 4096
        certificateSha256     = Get-Sha256Bytes ($caCertificate.Export(
            [Security.Cryptography.X509Certificates.X509ContentType]::Cert))
        notBeforeUtc          = $caCertificate.NotBefore.ToUniversalTime().ToString("O")
        notAfterUtc           = $caCertificate.NotAfter.ToUniversalTime().ToString("O")
      }
    }
    $records.gateway_tls_cert = [ordered]@{
      path          = $paths.gateway_tls_cert
      payloadSha256 = Get-PayloadSha256 $paths.gateway_tls_cert
      metadata      = [ordered]@{
        encoding              = "PEM-chain"
        chainCertificates     = 2
        leafCertificateSha256 = Get-Sha256Bytes ($leafCertificate.Export(
            [Security.Cryptography.X509Certificates.X509ContentType]::Cert))
        issuerCertificateSha256 = Get-Sha256Bytes ($caCertificate.Export(
            [Security.Cryptography.X509Certificates.X509ContentType]::Cert))
        san                   = @($Hostname)
        extendedKeyUsage      = @("serverAuth")
        notBeforeUtc          = $leafCertificate.NotBefore.ToUniversalTime().ToString("O")
        notAfterUtc           = $leafCertificate.NotAfter.ToUniversalTime().ToString("O")
      }
    }
    $records.gateway_tls_key = [ordered]@{
      path          = $paths.gateway_tls_key
      payloadSha256 = Get-PayloadSha256 $paths.gateway_tls_key
      metadata      = [ordered]@{
        algorithm       = "RSA"
        keyBits         = 3072
        encoding        = "PKCS8-PEM"
        publicKeySha256 = Get-Sha256Bytes ($leafRsa.ExportSubjectPublicKeyInfo())
      }
    }
    $records.input_unwrap_key = [ordered]@{
      path          = $paths.input_unwrap_key
      payloadSha256 = Get-PayloadSha256 $paths.input_unwrap_key
      metadata      = [ordered]@{
        algorithm       = "RSA"
        keyBits         = 3072
        encoding        = "PKCS8-PEM"
        publicKeySha256 = Get-Sha256Bytes ($unwrapRsa.ExportSubjectPublicKeyInfo())
      }
    }
    foreach ($purpose in @("internal_model_token")) {
      $records[$purpose] = [ordered]@{
        path          = $paths[$purpose]
        payloadSha256 = Get-PayloadSha256 $paths[$purpose]
        metadata      = [ordered]@{
          randomBytes = 32
          encoding    = "canonical-base64url-no-padding"
        }
      }
    }
    return $records
  }
  finally {
    if ($null -ne $chain) { $chain.Dispose() }
    if ($null -ne $leafCertificate) { $leafCertificate.Dispose() }
    if ($null -ne $leafCertificateWithoutKey) { $leafCertificateWithoutKey.Dispose() }
    if ($null -ne $caCertificate) { $caCertificate.Dispose() }
    if ($null -ne $unwrapRsa) { $unwrapRsa.Dispose() }
    if ($null -ne $leafRsa) { $leafRsa.Dispose() }
    if ($null -ne $caRsa) { $caRsa.Dispose() }
  }
}

function Add-OneSecretVersion {
  param(
    [Parameter(Mandatory = $true)]$Definition,
    [Parameter(Mandatory = $true)]$Material
  )
  $secretId = [string]$Definition.secretId
  $result = Invoke-RequiredGcloud -Arguments @(
    "secrets", "versions", "add", $secretId, "--project", $ProjectId,
    "--data-file=$([string]$Material.path)", "--format=json", "--quiet", "--verbosity=error"
  ) -Failure "RUNTIME_SECRET_VERSION_ADD_FAILED"
  $version = ConvertFrom-ExactJson $result.stdout "RUNTIME_SECRET_VERSION_ADD_RESPONSE_INVALID"
  $expectedName = "projects/$ProjectNumber/secrets/$secretId/versions/1"
  $alternateName = "projects/$ProjectId/secrets/$secretId/versions/1"
  if (@($expectedName, $alternateName) -cnotcontains [string]$version.name -or
      [string]$version.state -cne "ENABLED" -or
      [string]::IsNullOrWhiteSpace([string]$version.createTime)) {
    Stop-Safely "RUNTIME_SECRET_VERSION_ADD_RESPONSE_INVALID"
  }
  $metadata = [ordered]@{
    createTime = [string]$version.createTime
    name       = [string]$version.name
    state      = [string]$version.state
  }
  return [ordered]@{
    version               = "1"
    versionMetadataSha256 = Get-Sha256Text (ConvertTo-CompactJson $metadata)
  }
}

function Assert-ExactlyOneEnabledVersion {
  param([Parameter(Mandatory = $true)]$Definition)
  $secretId = [string]$Definition.secretId
  $result = Invoke-RequiredGcloud -Arguments @(
    "secrets", "versions", "list", $secretId, "--project", $ProjectId,
    "--limit=2", "--format=json", "--quiet", "--verbosity=error"
  ) -Failure "RUNTIME_SECRET_VERSION_VERIFY_FAILED"
  $versions = @(ConvertFrom-ExactJson $result.stdout "RUNTIME_SECRET_VERSION_VERIFY_INVALID")
  if ($versions.Count -ne 1) {
    Stop-Safely "RUNTIME_SECRET_VERSION_VERIFY_INVALID"
  }
  $allowedNames = @(
    "projects/$ProjectNumber/secrets/$secretId/versions/1",
    "projects/$ProjectId/secrets/$secretId/versions/1"
  )
  if ($allowedNames -cnotcontains [string]$versions[0].name -or
      [string]$versions[0].state -cne "ENABLED") {
    Stop-Safely "RUNTIME_SECRET_VERSION_VERIFY_INVALID"
  }
}

function Get-EvidenceSecretRecords {
  $records = @()
  foreach ($definition in $SecretDefinitions) {
    $purpose = [string]$definition.purpose
    $container = @($ContainerStates | Where-Object { [string]$_.purpose -ceq $purpose })
    $record = [ordered]@{
      purpose                 = $purpose
      secretId                = [string]$definition.secretId
      containerMetadataSha256 = if ($container.Count -eq 1) {
        [string]$container[0].containerMetadataSha256
      } else { $null }
    }
    if ($MaterialRecords.ContainsKey($purpose)) {
      $record.payloadSha256 = [string]$MaterialRecords[$purpose].payloadSha256
      $record.metadata = $MaterialRecords[$purpose].metadata
    }
    if ($CreatedVersions.ContainsKey($purpose)) {
      $record.version = [string]$CreatedVersions[$purpose].version
      $record.versionMetadataSha256 = [string]$CreatedVersions[$purpose].versionMetadataSha256
    }
    $records += $record
  }
  return $records
}

function New-EvidenceObject {
  param([Parameter(Mandatory = $true)][string]$Status)
  $confirmation = if ($null -ne $PlanDigest) {
    $phrase = Get-ExactConfirmationPhrase
    if ($Action -ceq "plan") {
      [ordered]@{
        exactPhrase = $phrase
        sha256      = Get-Sha256Text $phrase
      }
    }
    else {
      [ordered]@{
        matched = ($null -eq $FailureCode -or $Phase -cnotin @("confirmation", "read-only-preflight"))
        sha256  = Get-Sha256Text $phrase
      }
    }
  }
  else { $null }
  return [ordered]@{
    schemaVersion           = $SchemaVersion
    action                  = $Action
    status                  = $Status
    phase                   = $Phase
    failureCode             = $FailureCode
    projectId               = $ProjectId
    projectNumber           = $ProjectNumber
    hostname                = $Hostname
    startedAtUtc            = $StartedAtUtc.ToString("O")
    completedAtUtc          = [DateTimeOffset]::UtcNow.ToString("O")
    sourceSha256            = $ScriptSha256
    gcloudVersionSha256     = $GcloudVersionSha256
    gcloudExecutableSha256  = $GcloudExecutableSha256
    planDigest              = $PlanDigest
    confirmation            = $confirmation
    mutations               = [ordered]@{
      requested     = ($Action -ceq "provision")
      attemptedAdds = $AttemptedAdds
      addedVersions = $CreatedVersions.Count
      completed     = ($CreatedVersions.Count -eq $SecretDefinitions.Count)
      automaticRepeats = 0
    }
    tempStorage             = [ordered]@{
      directoryMode = "0700-or-current-user-only-acl"
      fileMode      = "0600-or-inherited-current-user-only-acl"
      cleaned       = ($null -eq $TempDirectory -or -not (Test-Path -LiteralPath $TempDirectory))
    }
    contentRecorded         = $false
    secretPayloadsRecorded  = $false
    providerOutputRecorded  = $false
    externalSecretOwnership = $ControlPlaneHandoffOwnership
    secrets                 = @(Get-EvidenceSecretRecords)
  }
}

try {
  $EvidenceStream = Open-NewEvidenceStream $EvidenceOut
  $ResolvedGcloud = Resolve-ExactGcloud
  $ResolvedGcloudConfig = Resolve-ExactGcloudConfig
  $ScriptSha256 = (Get-FileHash -LiteralPath $PSCommandPath -Algorithm SHA256).Hash.ToLowerInvariant()
  $TempDirectory = New-PrivateTempDirectory

  if ($HadCloudSdkConfig) { $PreviousCloudSdkConfig = $env:CLOUDSDK_CONFIG }
  if ($HadDisablePrompts) { $PreviousDisablePrompts = $env:CLOUDSDK_CORE_DISABLE_PROMPTS }
  $env:CLOUDSDK_CONFIG = $ResolvedGcloudConfig
  $env:CLOUDSDK_CORE_DISABLE_PROMPTS = "1"

  $Phase = "read-only-preflight"
  $gcloud = Get-GcloudMetadata
  $GcloudVersionSha256 = [string]$gcloud.versionSha256
  $GcloudExecutableSha256 = [string]$gcloud.executableSha256
  $ProjectNumber = Get-ExactProjectNumber
  $ContainerStates = @(Get-AllEmptyContainerStates)
  $planContract = Get-PlanContract $ContainerStates
  $PlanDigest = Get-Sha256Text (ConvertTo-CompactJson $planContract)

  if ($Action -ceq "plan") {
    if (-not [string]::IsNullOrEmpty($ConfirmMutation)) {
      Stop-Safely "RUNTIME_SECRET_CONFIRMATION_NOT_ALLOWED_FOR_PLAN"
    }
    $Phase = "planned"
  }
  else {
    $Phase = "confirmation"
    $expectedConfirmation = Get-ExactConfirmationPhrase
    if ($ConfirmMutation -cne $expectedConfirmation) {
      Stop-Safely "RUNTIME_SECRET_CONFIRMATION_MISMATCH"
    }

    $Phase = "material-generation"
    $MaterialRecords = New-SecretMaterials
    if ($MaterialRecords.Count -ne $SecretDefinitions.Count) {
      Stop-Safely "RUNTIME_SECRET_MATERIAL_SET_INVALID"
    }

    $Phase = "last-empty-check"
    Assert-UnchangedEmptyContainers $ContainerStates

    $Phase = "version-add"
    foreach ($definition in $SecretDefinitions) {
      $purpose = [string]$definition.purpose
      $AttemptedAdds += 1
      $CreatedVersions[$purpose] = Add-OneSecretVersion -Definition $definition `
        -Material $MaterialRecords[$purpose]
    }

    $Phase = "version-verification"
    foreach ($definition in $SecretDefinitions) {
      Assert-ExactlyOneEnabledVersion $definition
    }
    $Phase = "provisioned"
  }
}
catch {
  $FailureCode = Get-SafeFailureCode $_.Exception
}
finally {
  if ($HadCloudSdkConfig) { $env:CLOUDSDK_CONFIG = $PreviousCloudSdkConfig }
  else { Remove-Item Env:CLOUDSDK_CONFIG -ErrorAction SilentlyContinue }
  if ($HadDisablePrompts) { $env:CLOUDSDK_CORE_DISABLE_PROMPTS = $PreviousDisablePrompts }
  else { Remove-Item Env:CLOUDSDK_CORE_DISABLE_PROMPTS -ErrorAction SilentlyContinue }
  try {
    Remove-PrivateTempDirectory $TempDirectory
  }
  catch {
    $FailureCode = Get-SafeFailureCode $_.Exception
    $Phase = "temp-cleanup"
  }
}

if ($null -eq $EvidenceStream) {
  if ($null -ne $FailureCode) {
    Stop-Safely $FailureCode
  }
  Stop-Safely "RUNTIME_SECRET_EVIDENCE_CREATE_FAILED"
}

$status = if ($null -ne $FailureCode) { "failed" } elseif ($Action -ceq "plan") { "planned" } else { "provisioned" }
$evidence = New-EvidenceObject $status
try {
  Write-Evidence -Stream $EvidenceStream -Value $evidence
}
catch {
  if ($null -ne $EvidenceStream) { $EvidenceStream.Dispose() }
  Stop-Safely "RUNTIME_SECRET_EVIDENCE_WRITE_FAILED"
}

if ($null -ne $FailureCode) {
  Stop-Safely $FailureCode
}

Write-Output "RUNTIME_SECRET_PROVISIONER_$($status.ToUpperInvariant())"
