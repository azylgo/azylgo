import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const SCRIPT_URL = new URL(
  "../private-ai/infra/gcp-cloud-run/provision-runtime-secrets.ps1",
  import.meta.url,
);
const SCRIPT = fileURLToPath(SCRIPT_URL);
const PROJECT = "azylgo-private-ai-20260831";
const PROJECT_NUMBER = "123456789012";
const SECRET_IDS = [
  "azylgo-private-ai-gateway-tls-ca",
  "azylgo-private-ai-gateway-tls-cert",
  "azylgo-private-ai-gateway-tls-key",
  "azylgo-private-ai-input-unwrap-key",
  "azylgo-private-ai-internal-model-token",
];
const CONTROL_PLANE_OWNERSHIP = {
  workflow: ".github/workflows/bootstrap-private-ai-cloudflare-control-plane.yml",
  secretVersions: [
    { purpose: "tunnel_hmac", secretId: "azylgo-private-ai-tunnel-hmac" },
    { purpose: "tunnel_token", secretId: "azylgo-cloudflare-tunnel-token" },
  ],
};

const FAKE_GCLOUD = String.raw`
Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"
$mockArgs = @($args)
$logPath = $env:AZYLGO_FAKE_GCLOUD_LOG
if ([string]::IsNullOrWhiteSpace($logPath)) {
  throw "MOCK_LOG_REQUIRED"
}
$priorLog = if (Test-Path -LiteralPath $logPath) {
  [IO.File]::ReadAllText($logPath, [Text.Encoding]::UTF8)
} else { "" }
$safeArgs = @($mockArgs | ForEach-Object {
    if ([string]$_ -like "--data-file=*") { "--data-file=<private-temp-file>" }
    else { [string]$_ }
  })
[IO.File]::AppendAllText(
  $logPath,
  (($safeArgs -join "|") + [Environment]::NewLine),
  [Text.UTF8Encoding]::new($false)
)

function Write-MockJson {
  param([Parameter(Mandatory = $true)]$Value)
  Write-Output ($Value | ConvertTo-Json -Depth 20 -Compress)
  $global:LASTEXITCODE = 0
}

function Fail-Mock {
  param([string]$Code = "MOCK_GCLOUD_FAILURE")
  [Console]::Error.WriteLine($Code)
  $global:LASTEXITCODE = 1
}

function Assert-PrivatePath {
  param([Parameter(Mandatory = $true)][string]$Path)
  if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) {
    throw "MOCK_PRIVATE_FILE_MISSING"
  }
  $directory = Split-Path -Parent $Path
  if ([IO.Path]::GetFileName($directory) -cnotmatch "^azylgo-runtime-secrets-[a-f0-9]{32}$") {
    throw "MOCK_PRIVATE_DIRECTORY_NAME_INVALID"
  }
  if ($IsWindows) {
    $acl = Get-Acl -LiteralPath $directory
    if (-not $acl.AreAccessRulesProtected) {
      throw "MOCK_PRIVATE_DIRECTORY_ACL_INHERITED"
    }
    $ownerSid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
    $foreignAllows = @($acl.Access | Where-Object {
        $_.AccessControlType -eq [Security.AccessControl.AccessControlType]::Allow -and
        $_.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value -cne $ownerSid
      })
    if ($foreignAllows.Count -ne 0) {
      throw "MOCK_PRIVATE_DIRECTORY_ACL_TOO_BROAD"
    }
  }
  else {
    $expectedDirectoryMode = [IO.UnixFileMode]::UserRead -bor [IO.UnixFileMode]::UserWrite -bor
      [IO.UnixFileMode]::UserExecute
    $expectedFileMode = [IO.UnixFileMode]::UserRead -bor [IO.UnixFileMode]::UserWrite
    if ([IO.File]::GetUnixFileMode($directory) -ne $expectedDirectoryMode -or
        [IO.File]::GetUnixFileMode($Path) -ne $expectedFileMode) {
      throw "MOCK_PRIVATE_UNIX_MODE_INVALID"
    }
  }
}

function Get-RsaKeyBits {
  param([Parameter(Mandatory = $true)][Security.Cryptography.RSA]$Rsa)
  $parameters = $Rsa.ExportParameters($false)
  if ($null -eq $parameters.Modulus -or $parameters.Modulus.Length -eq 0) {
    throw "MOCK_RSA_PUBLIC_PARAMETERS_INVALID"
  }
  return $parameters.Modulus.Length * 8
}

function Assert-CertificateAuthority {
  param([Parameter(Mandatory = $true)][string]$Path)
  $text = [IO.File]::ReadAllText($Path, [Text.Encoding]::UTF8)
  if ([regex]::Matches($text, "-----BEGIN CERTIFICATE-----").Count -ne 1) {
    throw "MOCK_CA_PEM_INVALID"
  }
  $certificate = [Security.Cryptography.X509Certificates.X509Certificate2]::CreateFromPem($text)
  try {
    $constraints = @($certificate.Extensions | Where-Object { $_.Oid.Value -ceq "2.5.29.19" })
    if ($constraints.Count -ne 1 -or -not $constraints[0].CertificateAuthority) {
      throw "MOCK_CA_CONSTRAINT_INVALID"
    }
    $rsa = [Security.Cryptography.X509Certificates.RSACertificateExtensions]::GetRSAPublicKey($certificate)
    try {
      if ((Get-RsaKeyBits $rsa) -lt 3072) { throw "MOCK_CA_KEY_TOO_SMALL" }
    }
    finally { $rsa.Dispose() }
  }
  finally { $certificate.Dispose() }
}

function Assert-TlsChain {
  param([Parameter(Mandatory = $true)][string]$Path)
  $text = [IO.File]::ReadAllText($Path, [Text.Encoding]::UTF8)
  if ([regex]::Matches($text, "-----BEGIN CERTIFICATE-----").Count -ne 2) {
    throw "MOCK_TLS_CHAIN_LENGTH_INVALID"
  }
  $leaf = [Security.Cryptography.X509Certificates.X509Certificate2]::CreateFromPem($text)
  $caPath = Join-Path (Split-Path -Parent $Path) "gateway-tls-ca.pem"
  $ca = [Security.Cryptography.X509Certificates.X509Certificate2]::CreateFromPem(
    [IO.File]::ReadAllText($caPath, [Text.Encoding]::UTF8)
  )
  $chain = [Security.Cryptography.X509Certificates.X509Chain]::new()
  try {
    if (-not $leaf.MatchesHostname("private-ai-origin.azylgo.pl", $false, $false)) {
      throw "MOCK_TLS_SAN_INVALID"
    }
    $chain.ChainPolicy.TrustMode = [Security.Cryptography.X509Certificates.X509ChainTrustMode]::CustomRootTrust
    $chain.ChainPolicy.CustomTrustStore.Add($ca) | Out-Null
    $chain.ChainPolicy.RevocationMode = [Security.Cryptography.X509Certificates.X509RevocationMode]::NoCheck
    if (-not $chain.Build($leaf) -or $chain.ChainElements.Count -ne 2) {
      throw "MOCK_TLS_CHAIN_INVALID"
    }
  }
  finally {
    $chain.Dispose()
    $leaf.Dispose()
    $ca.Dispose()
  }
}

function Assert-RsaPrivateKey {
  param(
    [Parameter(Mandatory = $true)][string]$Path,
    [string]$CertificatePath = ""
  )
  $text = [IO.File]::ReadAllText($Path, [Text.Encoding]::UTF8)
  if ($text -cnotmatch "^-----BEGIN PRIVATE KEY-----" -or
      $text -notmatch "-----END PRIVATE KEY-----\s*$") {
    throw "MOCK_RSA_PKCS8_INVALID"
  }
  $rsa = [Security.Cryptography.RSA]::Create()
  try {
    $rsa.ImportFromPem($text)
    if ((Get-RsaKeyBits $rsa) -lt 3072) { throw "MOCK_RSA_KEY_TOO_SMALL" }
    if (-not [string]::IsNullOrEmpty($CertificatePath)) {
      $certificate = [Security.Cryptography.X509Certificates.X509Certificate2]::CreateFromPem(
        [IO.File]::ReadAllText($CertificatePath, [Text.Encoding]::UTF8)
      )
      $certificateRsa = [Security.Cryptography.X509Certificates.RSACertificateExtensions]::GetRSAPublicKey($certificate)
      try {
        $keySpki = [Convert]::ToBase64String($rsa.ExportSubjectPublicKeyInfo())
        $certificateSpki = [Convert]::ToBase64String($certificateRsa.ExportSubjectPublicKeyInfo())
        if ($keySpki -cne $certificateSpki) { throw "MOCK_TLS_KEY_PAIR_MISMATCH" }
      }
      finally {
        $certificateRsa.Dispose()
        $certificate.Dispose()
      }
    }
  }
  finally { $rsa.Dispose() }
}

function Assert-Base64Url32 {
  param([Parameter(Mandatory = $true)][string]$Path)
  $value = [IO.File]::ReadAllText($Path, [Text.Encoding]::UTF8)
  if ($value -cnotmatch "^[A-Za-z0-9_-]{43}$") {
    throw "MOCK_BASE64URL_CANONICAL_INVALID"
  }
  $base64 = $value.Replace("-", "+").Replace("_", "/") + "="
  $decoded = [Convert]::FromBase64String($base64)
  try {
    if ($decoded.Length -ne 32) { throw "MOCK_BASE64URL_LENGTH_INVALID" }
  }
  finally { [Security.Cryptography.CryptographicOperations]::ZeroMemory($decoded) }
}

if ($mockArgs.Count -ge 1 -and $mockArgs[0] -ceq "version") {
  Write-MockJson ([ordered]@{ "Google Cloud SDK" = "581.0.0" })
  return
}

if ($mockArgs.Count -ge 3 -and $mockArgs[0] -ceq "projects" -and $mockArgs[1] -ceq "describe") {
  Write-MockJson ([ordered]@{
      projectId = "${PROJECT}"
      projectNumber = "${PROJECT_NUMBER}"
      lifecycleState = "ACTIVE"
    })
  return
}

if ($mockArgs.Count -ge 3 -and $mockArgs[0] -ceq "secrets" -and $mockArgs[1] -ceq "describe") {
  $secretId = [string]$mockArgs[2]
  Write-MockJson ([ordered]@{
      name = "projects/${PROJECT_NUMBER}/secrets/$secretId"
      createTime = "2026-09-01T00:00:00Z"
      etag = "etag-$secretId"
      replication = [ordered]@{ automatic = [ordered]@{} }
    })
  return
}

if ($mockArgs.Count -ge 4 -and $mockArgs[0] -ceq "secrets" -and
    $mockArgs[1] -ceq "versions" -and $mockArgs[2] -ceq "list") {
  $secretId = [string]$mockArgs[3]
  if ([string]$env:AZYLGO_FAKE_NONEMPTY_SECRET -ceq $secretId) {
    Write-MockJson @([ordered]@{
        name = "projects/${PROJECT_NUMBER}/secrets/$secretId/versions/7"
        state = "ENABLED"
      })
    return
  }
  $escapedId = [regex]::Escape($secretId)
  if ($priorLog -match "(?m)^secrets\|versions\|add\|$escapedId\|") {
    Write-MockJson @([ordered]@{
        name = "projects/${PROJECT_NUMBER}/secrets/$secretId/versions/1"
        state = "ENABLED"
      })
  }
  else {
    Write-Output "[]"
    $global:LASTEXITCODE = 0
  }
  return
}

if ($mockArgs.Count -ge 4 -and $mockArgs[0] -ceq "secrets" -and
    $mockArgs[1] -ceq "versions" -and $mockArgs[2] -ceq "add") {
  $secretId = [string]$mockArgs[3]
  $dataArgument = @($mockArgs | Where-Object { [string]$_ -like "--data-file=*" })
  if ($dataArgument.Count -ne 1) { Fail-Mock; return }
  $dataPath = [string]$dataArgument[0].Substring("--data-file=".Length)
  try {
    Assert-PrivatePath $dataPath
    switch -CaseSensitive ($secretId) {
      "azylgo-private-ai-gateway-tls-ca" { Assert-CertificateAuthority $dataPath }
      "azylgo-private-ai-gateway-tls-cert" { Assert-TlsChain $dataPath }
      "azylgo-private-ai-gateway-tls-key" {
        Assert-RsaPrivateKey $dataPath (Join-Path (Split-Path -Parent $dataPath) "gateway-tls-chain.pem")
      }
      "azylgo-private-ai-input-unwrap-key" { Assert-RsaPrivateKey $dataPath }
      "azylgo-private-ai-internal-model-token" { Assert-Base64Url32 $dataPath }
      default { throw "MOCK_UNEXPECTED_SECRET_ID" }
    }
  }
  catch {
    Fail-Mock $_.Exception.Message
    return
  }
  if ([string]$env:AZYLGO_FAKE_FAIL_SECRET -ceq $secretId) {
    Fail-Mock
    return
  }
  Write-MockJson ([ordered]@{
      name = "projects/${PROJECT_NUMBER}/secrets/$secretId/versions/1"
      state = "ENABLED"
      createTime = "2026-09-02T00:00:00Z"
    })
  return
}

Fail-Mock
`;

async function harness() {
  const root = await mkdtemp(join(tmpdir(), "azylgo-runtime-secret-test-"));
  const config = join(root, "gcloud-config");
  const mock = join(root, "fake-gcloud.ps1");
  const log = join(root, "gcloud.log");
  await mkdir(config);
  await writeFile(mock, FAKE_GCLOUD, "utf8");
  return { root, config, mock, log };
}

function invoke(context, evidence, extra = [], environment = {}) {
  return spawnSync("pwsh", [
    "-NoLogo",
    "-NoProfile",
    "-NonInteractive",
    "-File",
    SCRIPT,
    "-ProjectId",
    PROJECT,
    "-GcloudPath",
    context.mock,
    "-GcloudConfigPath",
    context.config,
    "-EvidenceOut",
    evidence,
    ...extra,
  ], {
    encoding: "utf8",
    timeout: 120_000,
    windowsHide: true,
    maxBuffer: 2_000_000,
    env: {
      ...process.env,
      AZYLGO_FAKE_GCLOUD_LOG: context.log,
      ...environment,
    },
  });
}

async function readJson(path) {
  return JSON.parse(await readFile(path, "utf8"));
}

test("runtime secret provisioner owns exactly five base containers and excludes the control-plane handoff", async () => {
  const source = await readFile(SCRIPT_URL, "utf8");
  const definitions = source.slice(
    source.indexOf("$SecretDefinitions = @("),
    source.indexOf("$ControlPlaneHandoffOwnership ="),
  );
  assert.match(source, /\[string\]\$Action = "plan"/);
  assert.match(source, /ValidateSet\("plan", "provision"\)/);
  assert.deepEqual(
    [...definitions.matchAll(/secretId = "(azylgo-private-ai-[a-z-]+)"/g)].map((match) => match[1]),
    SECRET_IDS,
  );
  assert.doesNotMatch(definitions, /tunnel_hmac|tunnel-hmac|cloudflare-tunnel-token/);
  assert.match(source, /\$SchemaVersion = "azylgo\.private-ai\.runtime-secret-provision\.v2"/);
  assert.match(source, /workflow = "\.github\/workflows\/bootstrap-private-ai-cloudflare-control-plane\.yml"/);
  assert.match(source, /purpose  = "tunnel_hmac"[\s\S]*?secretId = "azylgo-private-ai-tunnel-hmac"/);
  assert.match(source, /purpose  = "tunnel_token"[\s\S]*?secretId = "azylgo-cloudflare-tunnel-token"/);
  assert.match(source, /PROVISION FIVE AZYLGO PRIVATE AI BASE RUNTIME SECRET VERSIONS IN \$ProjectId FOR PLAN \$PlanDigest/);
  assert.match(source, /\$ConfirmMutation -cne \$expectedConfirmation/);
  assert.match(source, /\[IO\.FileMode\]::CreateNew/);
  assert.match(source, /SetAccessRuleProtection\(\$true, \$false\)/);
  assert.match(source, /\[IO\.UnixFileMode\]::UserRead[\s\S]*?UserWrite[\s\S]*?UserExecute/);
  assert.match(source, /RandomNumberGenerator\]::Fill\(\$random\)/);
  assert.match(source, /\$random = \[byte\[\]\]::new\(32\)/);
  assert.match(source, /RSA\]::Create\(3072\)/);
  assert.match(source, /AddDnsName\(\$Hostname\)/);
  assert.match(source, /X509ChainTrustMode\]::CustomRootTrust/);
  assert.doesNotMatch(source, /Start-Sleep|while\s*\(|do\s*\{|--data-file=-/i);
});

test("default plan performs reads only and emits a create-new content-free confirmation contract", async () => {
  const context = await harness();
  try {
    const evidencePath = join(context.root, "plan.json");
    const result = invoke(context, evidencePath);
    const initialEvidence = await readFile(evidencePath, "utf8");
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}\n${initialEvidence}`);
    assert.match(result.stdout, /RUNTIME_SECRET_PROVISIONER_PLANNED/);
    const evidence = await readJson(evidencePath);
    const log = await readFile(context.log, "utf8");
    assert.equal(evidence.schemaVersion, "azylgo.private-ai.runtime-secret-provision.v2");
    assert.equal(evidence.action, "plan");
    assert.equal(evidence.status, "planned");
    assert.match(evidence.planDigest, /^[a-f0-9]{64}$/);
    assert.equal(
      evidence.confirmation.exactPhrase,
      `PROVISION FIVE AZYLGO PRIVATE AI BASE RUNTIME SECRET VERSIONS IN ${PROJECT} FOR PLAN ${evidence.planDigest}`,
    );
    assert.deepEqual(evidence.externalSecretOwnership, CONTROL_PLANE_OWNERSHIP);
    assert.deepEqual(evidence.secrets.map((entry) => entry.secretId), SECRET_IDS);
    assert.equal(evidence.mutations.requested, false);
    assert.equal(evidence.mutations.attemptedAdds, 0);
    assert.equal(evidence.secretPayloadsRecorded, false);
    assert.equal(evidence.providerOutputRecorded, false);
    assert.equal(evidence.tempStorage.cleaned, true);
    assert.doesNotMatch(log, /secrets\|versions\|add/);
    assert.equal((log.match(/secrets\|versions\|list/g) ?? []).length, 5);
    assert.doesNotMatch(log, /azylgo-private-ai-tunnel-hmac|azylgo-cloudflare-tunnel-token/);

    const collision = invoke(context, evidencePath);
    assert.notEqual(collision.status, 0);
    assert.doesNotMatch(await readFile(evidencePath, "utf8"), /RUNTIME_SECRET_EVIDENCE_CREATE_FAILED/);
  }
  finally {
    await rm(context.root, { recursive: true, force: true });
  }
});

test("a non-empty container and a non-exact phrase both stop before key generation or writes", async () => {
  const nonempty = await harness();
  const confirmation = await harness();
  try {
    const nonemptyEvidence = join(nonempty.root, "nonempty.json");
    const nonemptyResult = invoke(nonempty, nonemptyEvidence, [], {
      AZYLGO_FAKE_NONEMPTY_SECRET: SECRET_IDS[3],
    });
    assert.notEqual(nonemptyResult.status, 0);
    const nonemptyJson = await readJson(nonemptyEvidence);
    assert.equal(nonemptyJson.failureCode, "RUNTIME_SECRET_CONTAINER_NOT_EMPTY");
    assert.equal(nonemptyJson.mutations.attemptedAdds, 0);
    assert.doesNotMatch(await readFile(nonempty.log, "utf8"), /secrets\|versions\|add/);

    const planPath = join(confirmation.root, "plan.json");
    const planResult = invoke(confirmation, planPath);
    assert.equal(planResult.status, 0, `${planResult.stdout}\n${planResult.stderr}`);
    const plan = await readJson(planPath);
    const failedPath = join(confirmation.root, "wrong-confirmation.json");
    const failedResult = invoke(confirmation, failedPath, [
      "-Action",
      "provision",
      "-ConfirmMutation",
      plan.confirmation.exactPhrase.toLowerCase(),
    ]);
    assert.notEqual(failedResult.status, 0);
    const failed = await readJson(failedPath);
    assert.equal(failed.failureCode, "RUNTIME_SECRET_CONFIRMATION_MISMATCH");
    assert.equal(failed.mutations.attemptedAdds, 0);
    assert.doesNotMatch(await readFile(confirmation.log, "utf8"), /secrets\|versions\|add/);
  }
  finally {
    await Promise.all([
      rm(nonempty.root, { recursive: true, force: true }),
      rm(confirmation.root, { recursive: true, force: true }),
    ]);
  }
});

test("exactly confirmed provision generates validated material and adds one version to each container", async () => {
  const context = await harness();
  try {
    const planPath = join(context.root, "plan.json");
    const planResult = invoke(context, planPath);
    assert.equal(planResult.status, 0, `${planResult.stdout}\n${planResult.stderr}`);
    const plan = await readJson(planPath);
    const evidencePath = join(context.root, "provision.json");
    const result = invoke(context, evidencePath, [
      "-Action",
      "provision",
      "-ConfirmMutation",
      plan.confirmation.exactPhrase,
    ]);
    const evidenceText = await readFile(evidencePath, "utf8");
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}\n${evidenceText}`);
    const evidence = JSON.parse(evidenceText);
    const log = await readFile(context.log, "utf8");
    const addLines = log.split(/\r?\n/).filter((line) => line.startsWith("secrets|versions|add|"));
    assert.equal(evidence.status, "provisioned");
    assert.equal(evidence.planDigest, plan.planDigest);
    assert.equal(evidence.confirmation.matched, true);
    assert.equal(evidence.mutations.attemptedAdds, 5);
    assert.equal(evidence.mutations.addedVersions, 5);
    assert.equal(evidence.mutations.automaticRepeats, 0);
    assert.equal(evidence.tempStorage.cleaned, true);
    assert.deepEqual(evidence.externalSecretOwnership, CONTROL_PLANE_OWNERSHIP);
    assert.equal(addLines.length, 5);
    assert.deepEqual(addLines.map((line) => line.split("|")[3]), SECRET_IDS);
    assert.ok(addLines.every((line) => line.includes("--data-file=<private-temp-file>")));
    assert.deepEqual(evidence.secrets.map((entry) => entry.version), Array(5).fill("1"));
    for (const entry of evidence.secrets) {
      assert.match(entry.payloadSha256, /^[a-f0-9]{64}$/);
      assert.match(entry.containerMetadataSha256, /^[a-f0-9]{64}$/);
      assert.match(entry.versionMetadataSha256, /^[a-f0-9]{64}$/);
    }
    assert.equal(evidence.secrets[1].metadata.chainCertificates, 2);
    assert.deepEqual(evidence.secrets[1].metadata.san, ["private-ai-origin.azylgo.pl"]);
    assert.equal(evidence.secrets[3].metadata.keyBits, 3072);
    assert.equal(evidence.secrets[4].metadata.randomBytes, 32);
    assert.doesNotMatch(log, /azylgo-private-ai-tunnel-hmac|azylgo-cloudflare-tunnel-token/);
    assert.doesNotMatch(evidenceText, /-----BEGIN |-----END |private-temp-file/);
  }
  finally {
    await rm(context.root, { recursive: true, force: true });
  }
});

test("a failed add is attempted once, records prior numeric versions and never advances", async () => {
  const context = await harness();
  try {
    const planPath = join(context.root, "plan.json");
    const planResult = invoke(context, planPath);
    assert.equal(planResult.status, 0, `${planResult.stdout}\n${planResult.stderr}`);
    const plan = await readJson(planPath);
    const evidencePath = join(context.root, "partial.json");
    const result = invoke(context, evidencePath, [
      "-Action",
      "provision",
      "-ConfirmMutation",
      plan.confirmation.exactPhrase,
    ], {
      AZYLGO_FAKE_FAIL_SECRET: SECRET_IDS[2],
    });
    assert.notEqual(result.status, 0);
    const evidence = await readJson(evidencePath);
    const log = await readFile(context.log, "utf8");
    const addLines = log.split(/\r?\n/).filter((line) => line.startsWith("secrets|versions|add|"));
    assert.equal(evidence.failureCode, "RUNTIME_SECRET_VERSION_ADD_FAILED");
    assert.equal(evidence.mutations.attemptedAdds, 3);
    assert.equal(evidence.mutations.addedVersions, 2);
    assert.equal(evidence.mutations.automaticRepeats, 0);
    assert.deepEqual(addLines.map((line) => line.split("|")[3]), SECRET_IDS.slice(0, 3));
    assert.equal(addLines.filter((line) => line.includes(`|${SECRET_IDS[2]}|`)).length, 1);
    assert.equal(evidence.secrets[0].version, "1");
    assert.equal(evidence.secrets[1].version, "1");
    assert.equal(evidence.secrets[2].version, undefined);
    assert.equal(evidence.tempStorage.cleaned, true);
  }
  finally {
    await rm(context.root, { recursive: true, force: true });
  }
});
