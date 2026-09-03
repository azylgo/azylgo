import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const workflowUrl = new URL(
  "../.github/workflows/bootstrap-private-ai-cloudflare-control-plane.yml",
  import.meta.url,
);
const docsUrl = new URL("../docs/private-ai-cloudflare-gcp-handoff.md", import.meta.url);

function jobSlice(source, name, nextName) {
  source = source.replace(/\r\n?/g, "\n");
  const start = source.indexOf(`\n  ${name}:\n`);
  assert.notEqual(start, -1, `${name} job is missing`);
  const end = nextName ? source.indexOf(`\n  ${nextName}:\n`, start + 1) : source.length;
  assert.notEqual(end, -1, `${nextName} job boundary is missing`);
  return source.slice(start, end);
}

test("private AI handoff is manual, main-only and action dependencies are immutable", async () => {
  const workflow = await readFile(workflowUrl, "utf8");
  assert.match(workflow, /workflow_dispatch:[\s\S]*?options:\s*\n\s+- preflight\s*\n\s+- check\s*\n\s+- provision\s*\n\s+- rollback/);
  assert.doesNotMatch(workflow.slice(0, workflow.indexOf("jobs:")), /import-hmac/);
  assert.doesNotMatch(workflow, /import_hmac:|operation: "import-hmac"/);
  assert.match(workflow, /permissions: \{\}/);
  assert.match(workflow, /GITHUB_REPOSITORY}" = "azylgo\/azylgo"/);
  assert.match(workflow, /GITHUB_REF}" = "refs\/heads\/main"/);
  assert.match(workflow, /GITHUB_EVENT_NAME}" = "workflow_dispatch"/);
  assert.doesNotMatch(workflow, /pull_request:|push:|schedule:/);
  assert.doesNotMatch(workflow, /^ {6}[A-Z][A-Z0-9_]*:\s*\$\{\{\s*runner\./m);

  const readOnly = jobSlice(workflow, "read_only", "provision");
  const provision = jobSlice(workflow, "provision", "rollback");
  const rollback = jobSlice(workflow, "rollback");
  assert.match(readOnly,
    /printf 'EVIDENCE_DIR=%s\\n' "\$\{RUNNER_TEMP\}\/azylgo-private-ai-cloudflare-gcp-evidence" >> "\$\{GITHUB_ENV\}"/);
  assert.match(provision,
    /printf 'PRIVATE_DIR=%s\\n' "\$\{RUNNER_TEMP\}\/azylgo-private-ai-cloudflare-gcp-private" >> "\$\{GITHUB_ENV\}"/);
  assert.match(rollback,
    /printf 'SOURCE_DIR=%s\\n' "\$\{RUNNER_TEMP\}\/azylgo-private-ai-cloudflare-rollback-source" >> "\$\{GITHUB_ENV\}"/);

  const actionReferences = [...workflow.matchAll(/^\s*uses:\s*([^\s#]+)/gm)].map((match) => match[1]);
  assert.ok(actionReferences.length >= 8);
  for (const reference of actionReferences) assert.match(reference, /^[^@\s]+@[a-f0-9]{40}$/);
  assert.doesNotMatch(workflow, /uses:\s*[^\s]+@v[0-9]/);
  assert.match(workflow, /concurrency:[\s\S]*cancel-in-progress: false/);
});

test("WIF identity is exact, keyless and issued only to the provision transaction", async () => {
  const workflow = await readFile(workflowUrl, "utf8");
  assert.match(workflow, /GCP_PROJECT_ID: azylgo-private-ai-20260831/);
  assert.match(workflow,
    /GCP_WIF_PROVIDER: projects\/291639796625\/locations\/global\/workloadIdentityPools\/azylgo-github-main\/providers\/azylgo-github-main/);
  assert.match(workflow,
    /GCP_SECRET_IMPORTER_SERVICE_ACCOUNT: azylgo-cf-secret-import@azylgo-private-ai-20260831\.iam\.gserviceaccount\.com/);
  assert.match(workflow, /GCP_TUNNEL_TOKEN_SECRET: azylgo-cloudflare-tunnel-token/);
  assert.match(workflow, /GCP_TUNNEL_HMAC_SECRET: azylgo-private-ai-tunnel-hmac/);
  assert.equal((workflow.match(/google-github-actions\/auth@ba79af03959ebeac9769e648f473a284504d9193/g) || []).length, 1);
  assert.equal((workflow.match(/id-token: write/g) || []).length, 1);
  assert.equal((workflow.match(/service_account: \$\{\{ env\.GCP_SECRET_IMPORTER_SERVICE_ACCOUNT \}\}/g) || []).length, 1);
  assert.doesNotMatch(workflow,
    /credentials_json|service[_ -]?account[_ -]?key|GOOGLE_APPLICATION_CREDENTIALS:\s*\$\{\{\s*secrets|private_key/i);

  const plan = jobSlice(workflow, "plan", "read_only");
  const readOnly = jobSlice(workflow, "read_only", "provision");
  const rollback = jobSlice(workflow, "rollback");
  assert.doesNotMatch(plan, /id-token: write|google-github-actions\/auth/);
  assert.doesNotMatch(readOnly, /id-token: write|google-github-actions\/auth|gcloud secrets versions add/);
  assert.doesNotMatch(rollback, /id-token: write|google-github-actions\/auth|gcloud secrets/);
  assert.match(readOnly, /permissions:\s*\n\s+contents: read/);
  assert.match(rollback, /permissions:\s*\n\s+actions: read\s*\n\s+contents: read/);
});

test("plan confirmation precedes one provision and GET-only operations have no mutation loop", async () => {
  const workflow = await readFile(workflowUrl, "utf8");
  const plan = jobSlice(workflow, "plan", "read_only");
  const provision = jobSlice(workflow, "provision");
  assert.equal((workflow.match(/manage-private-ai-cloudflare-control-plane\.mjs plan /g) || []).length, 1);
  assert.equal((workflow.match(/manage-private-ai-cloudflare-control-plane\.mjs provision /g) || []).length, 1);
  assert.equal((workflow.match(/manage-private-ai-cloudflare-control-plane\.mjs preflight /g) || []).length, 1);
  assert.equal((workflow.match(/manage-private-ai-cloudflare-control-plane\.mjs rollback /g) || []).length, 2);
  assert.match(plan, /test "\$\{CONFIRM_PLAN_DIGEST\}" = "\$\{plan_digest\}"/);
  assert.ok(plan.indexOf("CONFIRM_PLAN_DIGEST") < workflow.indexOf("google-github-actions/auth@"));
  assert.match(provision, /needs: plan/);
  assert.match(provision, /cloudflare-preflight\.json[\s\S]*api\?\.readOnly !== true/);
  assert.match(workflow, /REQUESTED_OPERATION}" = "preflight" \|\| test "\$\{REQUESTED_OPERATION\}" = "check"/);
  assert.equal((workflow.match(/^\s*while /gm) || []).length, 1);
  assert.match(workflow, /while IFS='\|' read -r secret_id version_id/);
  assert.doesNotMatch(workflow, /^\s*until\s/m);
  assert.doesNotMatch(workflow, /max-attempts|retry-count|sleep [0-9]/i);
});

test("secret payloads use private create-new files, numeric versions and always cleanup", async () => {
  const workflow = await readFile(workflowUrl, "utf8");
  assert.match(workflow, /openSync\(process\.env\.HMAC_FILE, "wx", 0o600\)/);
  assert.match(workflow, /--tunnel-token-out "\$\{token_file\}"/);
  assert.match(workflow, /--data-file="\$\{token_file\}"/);
  assert.match(workflow, /--data-file="\$\{hmac_file\}"/);
  assert.equal((workflow.match(/gcloud secrets versions add "\$\{GCP_TUNNEL_TOKEN_SECRET\}"/g) || []).length, 1);
  assert.equal((workflow.match(/gcloud secrets versions add "\$\{GCP_TUNNEL_HMAC_SECRET\}"/g) || []).length, 1);
  assert.equal((workflow.match(/gcloud secrets versions describe "\$\{hmac_version\}"/g) || []).length, 1);
  assert.match(workflow, /token_version="\$\{token_version_resource##\*\/\}"[\s\S]*\^\[1-9\]\[0-9\]\*\$/);
  assert.match(workflow, /hmac_value_sha256="\$\(sha256sum "\$\{hmac_file\}"/);
  assert.match(workflow, /test "\$\{hmac_version_state\^\^\}" = "ENABLED"/);
  assert.match(workflow, /test "\$\{token_version_state\^\^\}" = "ENABLED"/);
  assert.match(workflow, /journal_gcp_version "\$\{GCP_TUNNEL_TOKEN_SECRET\}" "\$\{token_version\}"/);
  assert.match(workflow, /journal_gcp_version "\$\{GCP_TUNNEL_HMAC_SECRET\}" "\$\{hmac_version\}"/);
  assert.match(workflow, /managedSecretBindings[\s\S]*CLOUDFLARE_HMAC_BINDING_INVALID/);
  assert.match(workflow, /if \[\[ "\$\{hmac_state\}" != "missing" \]\]; then[\s\S]*Provision is one-shot/);
  assert.match(workflow, /gcloud secrets versions disable[\s\S]*gcloud secrets versions destroy/);
  assert.match(workflow, /gcpCreatedVersions,[\s\S]*gcpCompensation,/);
  assert.match(workflow, /cloudflare-automatic-rollback\.json/);
  assert.doesNotMatch(workflow, /existing_hmac_version|EXISTING_HMAC_VERSION/);
  assert.ok((workflow.match(/if: always\(\)/g) || []).length >= 3);
  assert.ok((workflow.match(/shred -u --/g) || []).length >= 2);
  assert.doesNotMatch(workflow, /--data-file=-|echo\s+"?\$\{AZYLGO_PRIVATE_AI_TUNNEL_HMAC_VALUE\}|echo\s+"?\$\{CLOUDFLARE_API_TOKEN\}/);

  const secretExpressionLines = workflow.split(/\r?\n/).filter((line) => line.includes("${{ secrets."));
  assert.deepEqual(secretExpressionLines.map((line) => line.trim()).sort(), [
    "AZYLGO_PRIVATE_AI_TUNNEL_HMAC_VALUE: ${{ secrets.AZYLGO_PRIVATE_AI_TUNNEL_HMAC_VALUE }}",
    "AZYLGO_PRIVATE_AI_TUNNEL_HMAC_VALUE: ${{ secrets.AZYLGO_PRIVATE_AI_TUNNEL_HMAC_VALUE }}",
    "CLOUDFLARE_API_TOKEN: ${{ secrets.CLOUDFLARE_API_TOKEN }}",
    "CLOUDFLARE_API_TOKEN: ${{ secrets.CLOUDFLARE_API_TOKEN }}",
    "CLOUDFLARE_API_TOKEN: ${{ secrets.CLOUDFLARE_API_TOKEN }}",
    "CLOUDFLARE_API_TOKEN: ${{ secrets.CLOUDFLARE_API_TOKEN }}",
  ].sort());
});

test("manual rollback is bound to one exact source attempt, artifact ID, journal and confirmation", async () => {
  const workflow = await readFile(workflowUrl, "utf8");
  const rollback = jobSlice(workflow, "rollback");
  for (const input of [
    "rollback_source_run_id",
    "rollback_source_run_attempt",
    "rollback_source_sha",
    "rollback_artifact_id",
    "rollback_confirmation_digest",
  ]) assert.ok(workflow.includes(input), `${input} is missing`);
  assert.match(rollback, /if: inputs\.operation == 'rollback'/);
  assert.match(rollback, /\/actions\/runs\/" \+ process\.env\.SOURCE_RUN_ID[\s\S]*\/attempts\/" \+ process\.env\.SOURCE_RUN_ATTEMPT/);
  assert.match(rollback, /\/actions\/artifacts\/" \+ process\.env\.SOURCE_ARTIFACT_ID/);
  assert.match(rollback, /artifact\.workflow_run\?\.id[\s\S]*artifact\.workflow_run\?\.head_sha/);
  assert.match(rollback, /actions\/download-artifact@fa0a91b85d4f404e444e00e005971372dc801d16/);
  assert.match(rollback, /run-id: \$\{\{ inputs\.rollback_source_run_id \}\}/);
  assert.match(rollback, /ref: \$\{\{ inputs\.rollback_source_sha \}\}/);
  assert.match(rollback, /azylgo-private-ai-cloudflare-provision-failure/);
  assert.match(rollback, /evidence\.rollback\?\.confirmationDigest !== process\.env\.ROLLBACK_CONFIRMATION_DIGEST/);
  assert.match(rollback, /journal\.accountId !== process\.env\.CLOUDFLARE_ACCOUNT_ID/);
  assert.match(rollback, /--provision-evidence "\$\{SOURCE_DIR\}\/cloudflare-provision\.json"/);
  assert.match(rollback, /--confirm "\$\{ROLLBACK_CONFIRMATION_DIGEST\}"/);
  assert.match(rollback, /CLOUDFLARE_API_TOKEN: \$\{\{ secrets\.CLOUDFLARE_API_TOKEN \}\}/);
  assert.match(rollback, /Always upload immutable rollback or rollback-failure evidence[\s\S]*if: always\(\)/);
  assert.doesNotMatch(rollback, /^\s*(?:while|until)\s/m);
});

test("artifacts are unique, content-free and bound to source SHA, run ID and attempt", async () => {
  const workflow = await readFile(workflowUrl, "utf8");
  assert.match(workflow, /schemaVersion: "azylgo\.private-ai\.cloudflare-gcp-handoff\.v1"/);
  for (const binding of ["GITHUB_REPOSITORY", "GITHUB_REF", "GITHUB_SHA", "GITHUB_RUN_ID", "GITHUB_RUN_ATTEMPT"]) {
    assert.ok(workflow.includes(`process.env.${binding}`), `${binding} binding is missing`);
  }
  assert.match(workflow,
    /workflow: "\.github\/workflows\/bootstrap-private-ai-cloudflare-control-plane\.yml"/);
  assert.match(workflow, /private-ai-cloudflare-gcp-provision-\$\{\{ github\.run_id \}\}-\$\{\{ github\.run_attempt \}\}/);
  assert.match(workflow, /private-ai-cloudflare-gcp-rollback-\$\{\{ github\.run_id \}\}-\$\{\{ github\.run_attempt \}\}/);
  assert.match(workflow, /path: \$\{\{ runner\.temp \}\}\/azylgo-private-ai-cloudflare-gcp-evidence\//);
  assert.doesNotMatch(workflow, /path:.*azylgo-private-ai-cloudflare-gcp-private/);
  assert.match(workflow, /secretFilesRemoved: true/);
  assert.match(workflow, /valueSha256: process\.env\.HMAC_VALUE_SHA256/);
  assert.match(workflow, /state: process\.env\.HMAC_STATE/);
  assert.match(workflow, /secretPayloadsRecorded: false/);
  assert.match(workflow, /rawProviderPayloadRecorded: false/);
  assert.doesNotMatch(workflow, /tunnelTokenValue|hmacValue|rawCloudflarePayload:/i);
});

test("runbook places the exclusive transport handoff before runtime Gate A and names every exact input and output", async () => {
  const docs = await readFile(docsUrl, "utf8");
  assert.match(docs, /standalone `import-hmac` operation is retired and unreachable/);
  assert.match(docs, /`provision` is run after the foundation has reserved the private origin and before runtime Gate A/);
  assert.match(docs, /exclusive producer of the `azylgo-private-ai-tunnel-hmac` and `azylgo-cloudflare-tunnel-token` versions/);
  assert.match(docs, /provision-runtime-secrets\.ps1` owns only the five base runtime versions/);
  assert.match(docs, /only accepted Terraform inputs for `secret_versions\.tunnel_hmac` and `secret_versions\.tunnel_token`/);
  assert.match(docs, /`origin_ipv4`/);
  assert.match(docs, /`confirm_plan_digest`/);
  assert.doesNotMatch(docs, /`existing_hmac_version`/);
  assert.match(docs, /`rollback_source_run_id`/);
  assert.match(docs, /`rollback_artifact_id`/);
  assert.match(docs, /`rollback_confirmation_digest`/);
  assert.match(docs, /numeric version/);
  assert.match(docs, /POST_MUTATION_FAILURE/);
  assert.match(docs, /never contains the Cloudflare API token, Tunnel token, HMAC value/);
});
