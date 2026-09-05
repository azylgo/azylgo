// Read-only snapshot/confirmation for an application-only owner hotfix.
import { readFile, writeFile, appendFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { parseActiveWorkerVersion } from './cloudflare-active-deployment.mjs';

const account = '1838cabc3da8f0c0a3cc1df697d60ec3';
const core = '87d81b73-383e-485d-90f1-d33df863455a';
const base = `https://api.cloudflare.com/client/v4/accounts/${account}/workers/scripts/azylgo`;
const fail = code => { throw new Error(code); };
const path = `${process.env.RUNNER_TEMP}/apex-hotfix-state.json`;
const candidate = process.env.GITHUB_SHA;
if (!/^[a-f0-9]{40}$/.test(candidate ?? '')) fail('HOTFIX_CANDIDATE_INVALID');
if (process.env.CLOUDFLARE_D1_DATABASE_ID !== core) fail('HOTFIX_EU_CORE_REQUIRED');

async function api(resource) {
  const response = await fetch(`${base}/${resource}`, {
    headers: {authorization:`Bearer ${process.env.CLOUDFLARE_API_TOKEN}`, accept:'application/json'},
    redirect:'error', signal:AbortSignal.timeout(20_000),
  });
  const body = await response.json();
  if (!response.ok || body.success !== true) fail(`HOTFIX_METADATA_HTTP_${response.status}`);
  return body.result;
}
async function health(expected, previousBuild = null) {
  // The control plane can report the new version before this edge serves it.
  // Only a healthy, exact previous build may propagate; unknown/degraded replies fail immediately.
  const deadline = AbortSignal.timeout(40_000);
  for (let attempt = 0; attempt < (previousBuild ? 9 : 1); attempt += 1) {
    const response = await fetch('https://azylgo.pl/healthz', {
      cache:'no-store', redirect:'error',
      signal:AbortSignal.any([deadline, AbortSignal.timeout(10_000)]),
    });
    const body = await response.json().catch(() => null);
    const observedBuild = /^[a-f0-9]{40}$/.test(body?.buildSha ?? '') ? body.buildSha : null;
    const healthy = response.status === 200 && body?.release === 'v1' && body?.status === 'ok';
    if (healthy && observedBuild === expected) return;
    if (attempt === 0 || !healthy || observedBuild !== previousBuild) {
      console.log(JSON.stringify({kind:'apex-hotfix-health', httpStatus:response.status,
        healthy, observedBuild, expectedBuild:expected, waitingForKnownPreviousBuild:healthy && observedBuild === previousBuild}));
    }
    if (!previousBuild || !healthy || observedBuild !== previousBuild || attempt === 8) fail('HOTFIX_BUILD_MISMATCH');
    await new Promise(resolve => setTimeout(resolve, 3_000));
    deadline.throwIfAborted();
  }
}
function bindingFingerprint(bindings) {
  return createHash('sha256').update(JSON.stringify(bindings
    .filter(binding => binding.name !== 'AZYLGO_BUILD_SHA')
    .map(binding => Object.fromEntries(Object.entries(binding).sort(([a],[b]) => a.localeCompare(b))))
    .sort((a,b) => a.name.localeCompare(b.name)))).digest('hex');
}
async function snapshot() {
  const [settings, deployments] = await Promise.all([api('settings'), api('deployments')]);
  const active = parseActiveWorkerVersion(deployments.deployments[0]);
  const bindings = settings.bindings;
  if (!Array.isArray(bindings)) fail('HOTFIX_BINDINGS_MISSING');
  const db = bindings.filter(b => b.type === 'd1');
  if (db.length !== 1 || db[0].name !== 'DB' || db[0].id !== core) fail('HOTFIX_DATABASE_CHANGED');
  for (const name of ['BETTER_AUTH_SECRET','GOOGLE_CLIENT_ID','GOOGLE_CLIENT_SECRET','AZYLGO_RELEASE_SMOKE_SECRET']) {
    if (!bindings.some(b => b.type === 'secret_text' && b.name === name)) fail('HOTFIX_REQUIRED_SECRET_MISSING');
  }
  for (const name of ['BUCKET','DERIVATIVES','EXPORTS']) {
    if (!bindings.some(b => b.type === 'r2_bucket' && b.name === name && b.jurisdiction === 'eu')) fail('HOTFIX_EU_STORAGE_MISSING');
  }
  return { versionId:active.versionId, bindingFingerprint:bindingFingerprint(bindings),
    buildSha:bindings.find(b => b.type === 'plain_text' && b.name === 'AZYLGO_BUILD_SHA')?.text };
}

const action = process.argv[2];
if (action === 'capture') {
  const expected = process.env.EXPECTED_BUILD_SHA;
  if (!/^[a-f0-9]{40}$/.test(expected ?? '')) fail('HOTFIX_BASELINE_INVALID');
  await health(expected);
  const state = {...await snapshot(), previousBuild:expected, candidate};
  await writeFile(path, JSON.stringify(state), {mode:0o600});
  await appendFile(process.env.GITHUB_OUTPUT, `version_id=${state.versionId}\n`);
  console.log(JSON.stringify({kind:'apex-hotfix', action, previousBuild:expected, versionId:state.versionId, userDataRead:false}));
} else if (action === 'assert' || action === 'verify') {
  const previous = JSON.parse(await readFile(path,'utf8'));
  if (previous.candidate !== candidate) fail('HOTFIX_RECEIPT_CANDIDATE_MISMATCH');
  const current = await snapshot();
  if (current.bindingFingerprint !== previous.bindingFingerprint) fail('HOTFIX_BINDINGS_DRIFT');
  if (action === 'assert') {
    if (current.versionId !== previous.versionId) fail('HOTFIX_BASELINE_CHANGED');
    await health(previous.previousBuild);
  } else {
    if (current.buildSha !== candidate) fail('HOTFIX_PUBLISHED_BINDING_BUILD_MISMATCH');
    await health(candidate, previous.previousBuild);
  }
  console.log(JSON.stringify({kind:'apex-hotfix', action, buildSha:action === 'verify' ? candidate : previous.previousBuild,
    versionId:current.versionId, existingBindingsUnchanged:true, auxiliaryWorkersPublished:false, databaseMigration:false}));
} else fail('HOTFIX_ACTION_INVALID');
