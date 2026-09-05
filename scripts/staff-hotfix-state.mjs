// Companion to the existing application hotfix, not a full infrastructure release.
// Reads binding references only; never retrieves secret values or case content.
import { readFile, writeFile, appendFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { parseActiveWorkerVersion, restoreActiveWorkerVersion, createWranglerRollbackOperations } from './cloudflare-active-deployment.mjs';

const account = '1838cabc3da8f0c0a3cc1df697d60ec3';
const core = '87d81b73-383e-485d-90f1-d33df863455a';
const candidate = process.env.GITHUB_SHA;
const statePath = `${process.env.RUNNER_TEMP}/staff-hotfix-state.json`;
const configPath = '.azylgo-rendered/staff/staff.wrangler.json';
const piiNames = ['INTAKE_PII_KEY_CURRENT', 'INTAKE_PII_KEY_ID', 'INTAKE_PII_KEY_PREVIOUS', 'INTAKE_PII_PREVIOUS_KEY_ID'];
const fail = code => { throw new Error(code); };
if (!/^[a-f0-9]{40}$/.test(candidate ?? '')) fail('STAFF_HOTFIX_CANDIDATE_INVALID');

async function api(worker, resource) {
  const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/workers/scripts/${worker}/${resource}`, {
    headers: { authorization: `Bearer ${process.env.CLOUDFLARE_API_TOKEN}`, accept: 'application/json' },
    redirect: 'error', signal: AbortSignal.timeout(20_000),
  });
  const body = await response.json();
  if (!response.ok || body.success !== true) fail(`STAFF_HOTFIX_METADATA_HTTP_${response.status}`);
  return body.result;
}
function fingerprint(bindings) {
  return createHash('sha256').update(JSON.stringify(bindings.filter(b => b.name !== 'AZYLGO_BUILD_SHA')
    .map(b => Object.fromEntries(Object.entries(b).sort(([a], [z]) => a.localeCompare(z))))
    .sort((a, b) => a.name.localeCompare(b.name)))).digest('hex');
}
async function snapshot() {
  const [settings, deployments] = await Promise.all([api('azylgo-staff', 'settings'), api('azylgo-staff', 'deployments')]);
  const bindings = settings.bindings;
  if (!Array.isArray(bindings)) fail('STAFF_HOTFIX_BINDINGS_MISSING');
  const db = bindings.filter(b => b.type === 'd1');
  if (db.length !== 1 || db[0].name !== 'DB' || db[0].id !== core) fail('STAFF_HOTFIX_EU_CORE_REQUIRED');
  for (const name of ['ORIGINALS', 'DERIVATIVES', 'EXPORTS']) {
    if (!bindings.some(b => b.name === name && b.type === 'r2_bucket' && b.jurisdiction === 'eu')) fail('STAFF_HOTFIX_EU_STORAGE_REQUIRED');
  }
  return { bindings, versionId: parseActiveWorkerVersion(deployments.deployments[0]).versionId,
    buildSha: bindings.find(b => b.name === 'AZYLGO_BUILD_SHA' && b.type === 'plain_text')?.text };
}
const action = process.argv[2];
if (action === 'capture') {
  const expected = process.env.EXPECTED_STAFF_BUILD_SHA;
  if (!/^[a-f0-9]{40}$/.test(expected ?? '')) fail('STAFF_HOTFIX_BASELINE_INVALID');
  const current = await snapshot();
  if (current.buildSha !== expected) fail('STAFF_HOTFIX_BASELINE_CHANGED');
  const apex = (await api('azylgo', 'settings')).bindings;
  const pii = apex.filter(b => piiNames.includes(b.name));
  for (const [ref, id, required] of [['INTAKE_PII_KEY_CURRENT', 'INTAKE_PII_KEY_ID', true], ['INTAKE_PII_KEY_PREVIOUS', 'INTAKE_PII_PREVIOUS_KEY_ID', false]]) {
    const refs = pii.filter(b => b.name === ref), ids = pii.filter(b => b.name === id);
    if (!required && !refs.length && !ids.length) continue;
    if (refs.length !== 1 || ids.length !== 1 || refs[0].type !== 'secrets_store_secret' || ids[0].type !== 'plain_text'
      || !/^[A-Za-z0-9_-]{1,128}$/.test(refs[0].store_id ?? '') || !/^[^\s\u0000-\u001F\u007F]{1,128}$/.test(refs[0].secret_name ?? '')
      || !/^[A-Za-z0-9_-]{1,32}$/.test(ids[0].text ?? '')) fail('STAFF_HOTFIX_PII_PAIR_INVALID');
  }
  for (const existing of current.bindings.filter(b => piiNames.includes(b.name))) {
    const matching = pii.find(b => b.name === existing.name);
    if (!matching || fingerprint([existing]) !== fingerprint([matching])) fail('STAFF_HOTFIX_EXISTING_KEY_MISMATCH');
  }
  // Store only safe configuration references, never arbitrary plain-text variable values.
  const access = Object.fromEntries(['ACCESS_TEAM_DOMAIN', 'ACCESS_AUD'].map(name => [name,
    current.bindings.find(b => b.name === name && b.type === 'plain_text')?.text]));
  if (!/^[a-z0-9-]+\.cloudflareaccess\.com$/.test(access.ACCESS_TEAM_DOMAIN ?? '') || !/^[A-Za-z0-9_-]{20,128}$/.test(access.ACCESS_AUD ?? '')) fail('STAFF_HOTFIX_ACCESS_REQUIRED');
  const state = { candidate, previousBuild: expected, versionId: current.versionId, access, pii,
    previousFingerprint: fingerprint(current.bindings),
    expectedFingerprint: fingerprint([...current.bindings.filter(b => !piiNames.includes(b.name)), ...pii]) };
  await writeFile(statePath, JSON.stringify(state), { mode: 0o600 });
  await appendFile(process.env.GITHUB_OUTPUT, `version_id=${current.versionId}\n`);
  console.log(JSON.stringify({ kind: 'staff-hotfix', action, previousBuild: expected, versionId: current.versionId, userDataRead: false }));
} else {
  const state = JSON.parse(await readFile(statePath, 'utf8'));
  if (state.candidate !== candidate) fail('STAFF_HOTFIX_RECEIPT_MISMATCH');
  if (action === 'prepare') {
    let source = await readFile('infra/cloudflare/staff.wrangler.jsonc', 'utf8');
    const currentKey = state.pii.find(b => b.name === 'INTAKE_PII_KEY_CURRENT');
    source = source.replaceAll('__CORE_D1_ID__', core).replaceAll('__ACCESS_TEAM_DOMAIN__', state.access.ACCESS_TEAM_DOMAIN)
      .replaceAll('__ACCESS_APPLICATION_AUD__', state.access.ACCESS_AUD).replaceAll('__SECRETS_STORE_ID__', currentKey.store_id);
    if (/__[A-Z0-9_]+__/.test(source)) fail('STAFF_HOTFIX_UNRESOLVED_CONFIG');
    const config = JSON.parse(source);
    if (config.name !== 'azylgo-staff' || config.routes?.length !== 1 || config.routes[0].pattern !== 'staff.azylgo.pl'
      || config.routes[0].custom_domain !== true) fail('STAFF_HOTFIX_ROUTE_INVALID');
    delete config.routes; // Existing staff custom domain is retained, not rebound during upload.
    for (const name of piiNames) delete config.vars[name];
    config.vars = { ...config.vars, ...state.access, AZYLGO_BUILD_SHA: candidate,
      ...Object.fromEntries(state.pii.filter(b => b.type === 'plain_text').map(b => [b.name, b.text])) };
    config.secrets_store_secrets = state.pii.filter(b => b.type === 'secrets_store_secret')
      .map(b => ({ binding: b.name, store_id: b.store_id, secret_name: b.secret_name }));
    await mkdir('.azylgo-rendered/staff', { recursive: true });
    await writeFile(configPath, JSON.stringify(config, null, 2), { mode: 0o600, flag: 'wx' });
  } else if (action === 'assert' || action === 'verify') {
    const current = await snapshot();
    if (fingerprint(current.bindings) !== (action === 'assert' ? state.previousFingerprint : state.expectedFingerprint)) fail('STAFF_HOTFIX_UNEXPECTED_BINDING_CHANGE');
    if (action === 'assert' && current.versionId !== state.versionId) fail('STAFF_HOTFIX_BASELINE_CHANGED');
    if (current.buildSha !== (action === 'assert' ? state.previousBuild : candidate)) fail('STAFF_HOTFIX_BUILD_MISMATCH');
    console.log(JSON.stringify({ kind: 'staff-hotfix', action, buildSha: current.buildSha, versionId: current.versionId,
      existingBindingsUnchanged: true, sameExistingPiiKey: true, otherWorkersPublished: false }));
  } else if (action === 'restore') {
    const result = await restoreActiveWorkerVersion({ baselineVersionId: state.versionId, expectedBuildSha: candidate,
      expectedTag: 'v1', expectedMessage: `AzylGo v1 package 1.0.0 schema 0039 ${candidate}`,
      ...createWranglerRollbackOperations({ workerName: 'azylgo-staff', configPath,
        rollbackMessage: `Restore staff baseline after failed application hotfix ${candidate}` }) });
    console.log(JSON.stringify({ kind: 'staff-hotfix', action, ...result }));
  } else fail('STAFF_HOTFIX_ACTION_INVALID');
}
