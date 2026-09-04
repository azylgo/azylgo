# AzylGo full-cabinet rebuild — handoff

Branch: `codex/claude-full-cabinet-rebuild`, started from `origin/main`
`9ef6d1e894f5a8a6250317017ea2c8f724d1cdb8`.

Commits on this branch:

1. `ad7ca89` — feat(dossier): land account-authorized dossier core and unified
   cabinet shell. Adapted the salvaged `azylgo-full-cabinet` implementation
   (dossier data core, `/api/v2` surfaces, unified `/konto` cabinet,
   `/profesjonalista` professional workspace, Access-protected `staff/`
   internal-operations console) onto current `main`, renumbering the
   salvaged migrations to `0027`-`0039`. Left three files unmerged and
   several loose threads (see below) — do not treat this commit alone as a
   clean state.
2. `2e34a5c` — fix(dossier): reconcile release metadata, clock safety, and
   locale capabilities. This session's work: resolved the three unmerged
   files, fixed a real compile error, fixed a real timestamp-comparison bug
   class, reconciled release metadata with the migrations, and reverted one
   over-scoped checker replacement. Full description in the commit message.

## What is complete and verified

- **No unmerged/conflicted files.** `git status` is clean relative to this
  commit; nothing has `UU`/`AA` markers.
- **Release metadata matches migrations.** `release.json` schemaVersion
  `"0039"`, `lib/release.ts` `AZYLGO_SCHEMA_VERSION = "0039"`, and
  `drizzle/meta/_journal.json` are all consistent with the 40 migration files
  on disk (`0000`-`0039`). `node scripts/verify-release.mjs` passes.
- **`db/dossier/clock.ts` (new)** documents and fixes a real bug class: D1's
  `CURRENT_TIMESTAMP` renders `YYYY-MM-DD HH:MM:SS`; comparing that as a
  string against a JS `.toISOString()` value (`...T...Z`) is not a valid
  time comparison (`"T"` sorts after `" "`). This silently broke the review
  claim lease, the four-eye approval window, and the collaboration grant
  window in `db/dossier/{staff,admin,applicant}-commands.ts`. All three are
  now fixed: deadlines are either derived inside SQL via
  `datetime(CURRENT_TIMESTAMP, ?)` or normalized with
  `toSqlTimestamp`/`parseSqlTimestamp` before being compared or stored.
  Verified by `tests/cabinet-operations-handler.test.mjs` (reviewer claim +
  four-eye governance flow) and `tests/dossier-grounded-drafting.test.mjs`.
- **A real compile error is fixed**: `db/dossier/staff-commands.ts`
  `createStaffExport` referenced an undefined `expiresAt` (a leftover from a
  variable rename to `expiresModifier`). Fixed by reading the stored
  `expires_at` back from `dossier_exports`, matching the sibling
  applicant/admin paths.
- **A real regression is fixed**: the salvage patch applied to
  `lib/i18n-capabilities.ts` had dropped the `lifeToLaw` and
  `legacyWorkspace` capability keys, which are still referenced by
  `app/api/portal/onboarding/route.ts`, `app/onboarding/AccountModeStep.tsx`,
  `lib/life-to-law.ts`, and `app/content/life-to-law-*.ts`. This was a
  `tsc --noEmit` compile failure, not just a test failure. Restored both
  keys; `verify-translations.mjs` was correspondingly loosened from "only
  `fixedPolishLegal` may ever exist" to an explicit allowlist of the three
  capabilities that are actually live on this branch.
- **`scripts/verify-locale-architecture.mjs` reverted to the committed HEAD
  version.** The salvage replacement adds a stricter reachable-UI scan
  (forbids importing `app/content/*-pl.ts` from a reachable route, forbids
  raw `Error.message` in API JSON responses) that is architecturally sound
  but currently fails with 38 violations against the still-mounted legacy
  V118/V122/V127/navigator/interview surfaces. Adopting it requires actually
  retiring those surfaces, which is out of scope for this pass — landing a
  release-gate script that immediately fails would be worse than not
  upgrading it yet.
- **Privacy policy**: `app/content/privacy-policy.ts` now provides a
  13-locale shell (`privacyPolicyShellMessages`) around the *unchanged*,
  still-Polish-only `app/content/privacy-policy-pl.ts` document (kept at its
  original name/export because the private-AI DPIA governance record
  (`private-ai/governance/dpia-and-operational-approval.2026-09-01.json`)
  references that exact file path and its content digest — renaming or
  restructuring it would silently break that approval chain).
- **Targeted checks run this session** (per instructions, not the full
  suite): `tsc --noEmit` (clean); `verify-release.mjs`,
  `verify-translations.mjs`, `verify-ui-copy.mjs`,
  `verify-locale-architecture.mjs` (all pass); and this test set, all green:
  `tests/dossier-authority-contract.test.mjs`,
  `tests/dossier-export-contract.test.mjs`,
  `tests/dossier-grounded-drafting.test.mjs`,
  `tests/dossier-grounded-drafting-ui.test.mjs`,
  `tests/dossier-migrations.test.mjs`, `tests/privacy-policy.test.mjs`,
  `tests/cabinet-operations-handler.test.mjs`,
  `tests/onboarding-v1-gate.test.mjs`,
  `tests/cabinet-i18n-catalog.test.mjs`, `tests/staff-i18n-catalog.test.mjs`,
  `tests/notification-i18n-catalog.test.mjs`,
  `tests/life-to-law-language-boundary.test.mjs`,
  `tests/account-mode-onboarding-v1.test.mjs`.

## What is known-incomplete or risky (not touched this session)

- **`npm run test:unit` has not been run end-to-end this session** (deferred
  per instructions — "do not run the full suite"). The last full run (in the
  prior session, before this reconciliation) was 1094 tests / 73 failing,
  mostly resolved by that session's own fixes; this session found and fixed
  4 more real problems (2 compile errors, 1 timestamp bug class, 1 metadata
  drift) on top of that, but did **not** re-run the entire suite to get a
  fresh total. Before any release attempt, run
  `npm run test:unit` (or the loader directly) once and triage the result.
- **A second, unrelated class of pre-existing test failures exists** in
  files this session did not touch: `tests/account-home-r2.test.mjs`,
  `tests/account-speed-contract.test.mjs`,
  `tests/intake-documents-contract.test.mjs`,
  `tests/account-mode-server-gate.test.mjs`,
  `tests/v118-onboarding-history.test.mjs`, and likely others. These assert
  against the *old* single-file shape of `app/konto/page.tsx` (e.g.
  `assert.match(account, /isIntakeR1SelfAccount\(.../)`), but the account-side
  gate now lives in `app/konto/layout.tsx` (added in `ad7ca89`), with
  `page.tsx` reduced to a thin `ApplicantCabinetRoute` delegator. The
  *behavior* these tests are protecting is still present (verified by reading
  `layout.tsx` directly — see the commit message) but the assertions read
  the wrong file. This is exactly the "source-regex test now testing an
  obsolete assumption" pattern flagged in `CLAUDE_IMPLEMENTATION_ORDER.md`.
  Fixed one instance (`tests/onboarding-v1-gate.test.mjs`) as a template; the
  rest are not yet updated. **Do not read a red result from these specific
  files as evidence of a real regression without first checking whether they
  are asserting against `app/konto/page.tsx` instead of
  `app/konto/layout.tsx`.**
- **`db/dossier/processing-jobs.ts` and `db/dossier/grounded-drafting.ts`**
  (their lease-tracking code, not the parts touched this session) and
  `db/dossier/idempotency.ts` use a *different*, internally self-consistent
  timestamp scheme: they write and read `lease_expires_at`/`expires_at` using
  only JS-derived ISO strings via a local `iso()`/`plusSeconds()` helper,
  never comparing against `CURRENT_TIMESTAMP`. This is not the same bug as
  the one fixed in `clock.ts` (no format mismatch, because both sides are
  always JS-ISO), so it was left alone rather than force it onto the new
  `clock.ts` helpers without cause. `db/dossier/idempotency.ts`'s
  `expires_at` column additionally has no consuming cleanup query in the code
  copied onto this branch (only an index exists) — it's dormant, not broken,
  but worth confirming intentional before relying on it for storage growth
  control.
- **No behavioral/integration test exists yet for a real browser-reachable
  journey through the new `/konto`, `/profesjonalista`, or staff console
  routes** beyond the unit-level command/handler tests already present
  (`tests/cabinet-*`, `tests/dossier-*`, `tests/staff-*`).
  `CLAUDE_IMPLEMENTATION_ORDER.md` explicitly warns against treating
  source-regex/mocked tests as proof of a reachable flow; that warning still
  applies to everything landed in `ad7ca89` and not yet independently
  exercised in a browser.
- **Not attempted this session** (out of scope per the task): retiring the
  dormant V118/V122/V127/navigator/interview generations (needed before
  `verify-locale-architecture.mjs`'s stricter salvage variant can be
  adopted); running `npm run build` / `npm run build:staff` /
  `wrangler deploy --dry-run` to re-confirm the artifact still assembles
  after this session's edits (it did at the end of the *previous* session,
  before these fixes; not re-verified now); full `npm run lint`.

## Exact next continuation point

1. Run `npm run test:unit` once, get a fresh failure count, and classify each
   failure as (a) the `page.tsx`-vs-`layout.tsx` assertion-location pattern
   described above — fix by pointing the read at the right file — or (b) a
   genuinely new problem.
2. Re-run `npm run build && npm run build:staff && npm run check:cloudflare:artifact && npm run check:cloudflare:staff`
   to reconfirm both Worker artifacts still assemble and pass their dry-run
   deploy validation after this session's edits.
3. Decide whether to invest in retiring the dormant legacy generations (a
   real architectural task, not a quick fix) before attempting to adopt the
   stricter `verify-locale-architecture.mjs`/`verify-translations.mjs`
   variants from the salvage repo.
4. Only after 1-2 are clean should this branch be handed to Codex for
   independent inspection/testing per `CLAUDE_IMPLEMENTATION_ORDER.md`'s
   execution contract.

No push, merge, deploy, secret access, or production/PII access occurred
this session, consistent with the task boundary.
