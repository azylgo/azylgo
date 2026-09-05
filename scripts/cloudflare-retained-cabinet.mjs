import { execFileSync } from 'node:child_process';

// Exact installations confirmed by snapshots33963897091 and33964718571. Retention
// never mutates these Workers and cannot be used for arbitrary older releases.
const RETAINED = Object.freeze([
  Object.freeze({ worker: 'azylgo-audit-eu', config: 'audit.wrangler.jsonc',
    buildSha: '5f8b2b3796bba87bea081086e2ce602c268d9698',
    versionId: 'bbd8d02e-1df2-430f-9975-0fccbca2ed55' }),
  Object.freeze({ worker: 'azylgo-processing-eu', config: 'processing.wrangler.jsonc',
    buildSha: '14a5f04505fb70cce7e9b95c6440423be55f1a60',
    versionId: 'bda6b448-21db-4690-8661-0a3e05dee271' }),
  Object.freeze({ worker: 'azylgo-exports-eu', config: 'export.wrangler.jsonc',
    buildSha: 'e856ae33f9aed86c808536380903544ef9cab144',
    versionId: 'a7cd6292-2b70-4ba0-9c84-8db103929f2c' }),
  Object.freeze({ worker: 'azylgo-deletions-eu', config: 'deletion.wrangler.jsonc',
    buildSha: 'e856ae33f9aed86c808536380903544ef9cab144',
    versionId: 'cf5e3503-5302-43c8-9e70-0b91e425da74' }),
  Object.freeze({ worker: 'azylgo-maintenance-eu', config: 'maintenance.wrangler.jsonc',
    buildSha: 'e856ae33f9aed86c808536380903544ef9cab144',
    versionId: '82c3e812-160f-4219-9fb4-c141c2fdf780' }),
  Object.freeze({ worker: 'azylgo-notifications-eu', config: 'notifications.wrangler.jsonc',
    buildSha: 'e856ae33f9aed86c808536380903544ef9cab144',
    versionId: '84dda463-3c2c-4f41-8ebe-ec0195812097' }),
]);

const RELEASE_TOOLING_ONLY = new Set([
  '.github/workflows/deploy-full-cabinet-owner-break-glass.yml',
  '.github/workflows/diagnose-cloudflare-ownership.yml',
  'scripts/cloudflare-active-deployment.mjs',
  'scripts/cloudflare-full-worker-release.mjs',
  'scripts/verify-cloudflare-data-boundary-full-release.mjs',
  'scripts/cloudflare-retained-cabinet.mjs',
  'scripts/arm-maintenance-scheduler.mjs',
  'scripts/verify-private-ai-main-readiness.mjs',
  'scripts/bootstrap-owner-staff-admin.mjs',
]);

// Direct imports are exclusively worker/staff-index.ts and worker/index.ts,
// respectively. Both are freshly published; none of the six retained Workers
// imports either source. Keep this exception exact, not a general runtime glob.
const FRESHLY_DEPLOYED_RUNTIME_ONLY = new Set([
  'lib/infra/staff-access.ts',
  'worker/private-ai-document-analysis-workflow.ts',
]);

export function assertRetainedSourceChanges(files, worker) {
  if (!Array.isArray(files) || files.some(file => !RELEASE_TOOLING_ONLY.has(file)
      && !FRESHLY_DEPLOYED_RUNTIME_ONLY.has(file)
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
