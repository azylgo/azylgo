import { execFileSync } from 'node:child_process';

// Exact installations confirmed by recovery snapshot33963897091. Retention
// never mutates these Workers and cannot be used for arbitrary older releases.
const RETAINED = Object.freeze([
  Object.freeze({ worker: 'azylgo-audit-eu', config: 'audit.wrangler.jsonc',
    buildSha: '5f8b2b3796bba87bea081086e2ce602c268d9698',
    versionId: 'bbd8d02e-1df2-430f-9975-0fccbca2ed55' }),
  Object.freeze({ worker: 'azylgo-processing-eu', config: 'processing.wrangler.jsonc',
    buildSha: '14a5f04505fb70cce7e9b95c6440423be55f1a60',
    versionId: 'bda6b448-21db-4690-8661-0a3e05dee271' }),
]);

const RELEASE_TOOLING_ONLY = new Set([
  '.github/workflows/deploy-full-cabinet-owner-break-glass.yml',
  '.github/workflows/diagnose-cloudflare-ownership.yml',
  'scripts/cloudflare-active-deployment.mjs',
  'scripts/cloudflare-full-worker-release.mjs',
  'scripts/verify-cloudflare-data-boundary-full-release.mjs',
  'scripts/cloudflare-retained-cabinet.mjs',
]);

export function assertRetainedSourceChanges(files, worker) {
  if (!Array.isArray(files) || files.some(file => !RELEASE_TOOLING_ONLY.has(file)
      // The processor's scheduler correction does not change the audit Worker.
      && !(worker === 'azylgo-audit-eu' && file === 'infra/cloudflare/processing.wrangler.jsonc'))) {
    throw new Error('Retained cabinet runtime/configuration differs from the candidate.');
  }
}

export function retainedCabinetWorkers(environment = process.env) {
  if (environment.AZYLGO_RESUME_INTERRUPTED_CABINET !== 'true') return new Map();
  if (environment.GITHUB_WORKFLOW !== 'Owner break-glass full-cabinet production deploy') {
    throw new Error('Cabinet retention is restricted to the explicit owner recovery workflow.');
  }
  const candidate = String(environment.GITHUB_SHA || '');
  if (!/^[a-f0-9]{40}$/.test(candidate) || candidate !== environment.AZYLGO_BUILD_SHA) {
    throw new Error('Retained cabinet candidate identity is invalid.');
  }
  for (const retained of RETAINED) {
    const changed = execFileSync('git', ['diff', '--no-ext-diff', '--no-textconv', '--name-only',
      retained.buildSha, candidate, '--'], { encoding: 'utf8', timeout: 10_000, maxBuffer: 65_536 });
    assertRetainedSourceChanges(changed.trim() ? changed.trim().split(/\r?\n/) : [], retained.worker);
  }
  return new Map(RETAINED.map(record => [record.worker, record]));
}
