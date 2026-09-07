# AzylGo v1 handoff

Use this handoff to continue the release; do not begin by rediscovering old checkouts or inventing a new version plan.

## Start here

1. Work only in the canonical repository `https://github.com/azylgo/azylgo`.
2. Fetch once and create a short-lived `codex/<slice>` from current `origin/main`; `main` is the only production integration base.
3. Record HEAD and `git status` once. Preserve coordinated uncommitted changes; never reset them just to obtain a clean tree.
4. Read [the source-of-truth map](architecture/source-of-truth.md), [the v1 release contract](releases/v1.md), [the localization contract](architecture/localization.md), `AGENTS.md` and `docs/codex-release-workflow.md`.
5. Continue from the current-state record below. Do not reconstruct a completed release from old chats or rerun a full gate for unchanged evidence.

## Current state

### Active post-onboarding links/upload checkpoint — 2026-09-07

- Requested outcome: post-onboarding actions remain clickable and open in a
  separate tab; multi-file document upload no longer serializes every file and
  part.
- Checkout/branch: `azylgo-post-onboarding-upload-fix` on
  `codex/post-onboarding-links-upload-speed`, based on `origin/main`
  `81458008bebec9fd34cc45f84472491b07d17185`.
- Candidate state: account-home, support-request and Life → Law actions are
  semantic links with `target="_blank"` and `rel="noopener noreferrer"`.
  Uploads use bounded concurrency of three files and three parts per file,
  preserve selected-file order at session completion, retain successful files
  when another fails, and unregister completed XHRs.
- Verification already completed: 11 focused account/upload tests passed,
  TypeScript passed after restoring the generated Cloudflare environment types,
  focused ESLint passed, and `git diff --check` passed.
- External-model review was not repeated: the recorded provider path remains
  unavailable and there is no new evidence that would justify another paid or
  unchanged attempt.
- Remaining closure condition: inspect and commit the candidate, integrate it
  through `origin/main`, run one production promotion, then verify the live
  new-tab actions and a real multi-file upload. Until that evidence exists this
  checkpoint is a verified local candidate, not a production completion claim.

- Last recorded production promotion: [Deploy AzylGo production #33285598320](https://github.com/azylgo/azylgo/actions/runs/33285598320)
- Conclusion: `success`
- Deployed source SHA: `2d5dadc72d21ff01da825fad650715c1a932ecef`
- Public version: `v1`
- Production evidence: [core release artifact](https://github.com/azylgo/azylgo/actions/runs/33285598320/artifacts/9724446392) and [alias-cutover artifact](https://github.com/azylgo/azylgo/actions/runs/33285598320/artifacts/9724455274)
- Fresh public probe after the workflow: HTTP `200`, `status: ok`,
  `buildSha: 2d5dadc72d21ff01da825fad650715c1a932ecef`,
  `Cache-Control: no-store`. The workflow separately required the exact
  `release: v1` health contract.
- Release evidence: 13 locales and 18 global catalogs passed the translation
  gate; 70 TSX files had zero raw UI-copy violations; 153 app/lib files had
  zero locale-architecture violations; the production build, typecheck, lint,
  all 620 unit tests and strict Wrangler dry-run passed. Scoped Cloudflare
  credential preflight, reviewed D1 migration handling, Worker deployment,
  live public auth, signed live mail/OAuth/onboarding smoke, synthetic-state
  cleanup, health verification and canonical alias cutover all succeeded.
- Maintenance delivered: semantic localization keys with per-key English
  fallback; explicit capability-language boundaries instead of silent language
  switching; fail-closed PR/production localization gates; the bounded release
  state machine and no-repeat rules; and eight confirmed dead implementation
  files removed without touching production data.
- The optional external-model pass was attempted once and was unavailable in
  its local provider environment. Per the no-loop rule it was not retried;
  bounded internal audits and the complete production CI were used instead.
- The preceding [run #33285347350](https://github.com/azylgo/azylgo/actions/runs/33285347350)
  stopped at 619/620 tests, before every Cloudflare or D1 mutation, because one
  legacy test loaded a newly shared catalog through a `data:` URL. Commit
  `2d5dadc72d21ff01da825fad650715c1a932ecef` corrected only that harness and
  the successful run did not reuse or rerun the failed SHA.
- Next action: none. Start the next product slice from fresh `origin/main`.
  A later docs-only handoff commit does not change the deployed application and
  is intentionally excluded from production deployment by the workflow path
  filter.

Run #33285598320 is historical deployment evidence, not a permanent uptime
claim. Rollback was not needed. Exact Worker version, D1 bookmark, migration,
protected-mail snapshots and live-smoke cleanup evidence remain in the linked
30-day artifact.

## Release identity and current boundary

- Public release: `v1`
- Package version: `1.0.0`
- Release date: `2026-08-27`
- Required schema: `0040`
- Minimum code rollback commit: `b3c18dc70192d5788d922162c9bed5f485823a33`
- Historical working branch at handoff creation: `codex/v1`; do not use it as a new integration base
- Onboarding baseline commit at handoff creation: `5a6651fdd62ff7eca54a08c7946713d585375bea`; this is not the final v1 or deployed SHA.

The initial v1 production promotion is recorded above. Every later promotion
must replace the current-state entry with its deployed commit and run evidence.
A local passing build is never deployment evidence.

For this release, production promotion has four complementary evidence layers:

1. a bounded GET-only probe of the live public auth surface that creates no
   account, mail, cookie or provider navigation;
2. a mutating live-production flow using a five-minute HMAC-signed identity at
   `smoke.auth.azylgo.pl`, actual Cloudflare Email Sending and Routing,
   canonical verification, a session bound through `/api/auth/get-session` to
   the exact synthetic user, and the mandatory account-mode onboarding gate;
3. route removal, signed-identity expiry, a 60-second late-write barrier and
   exact R2/D1/OAuth/rate-limit cleanup; and
4. the full self-mode onboarding and initialized-workspace flow on the exact
   built Worker artifact with ephemeral D1/R2 and in-memory mail capture as
   deterministic defense in depth.

The live transport terminates at a controlled Cloudflare Email Routing Worker;
it does not prove delivery to an external consumer inbox. Google is the sole
social provider: its credentials and start contract are checked live, but
provider UI, user consent, a real authorization code, callback token exchange
and account linking are not invoked. Keep these boundaries in every status,
release note and next-chat handoff.

## Product facts that must survive integration

- Registration and sign-in collect authentication data, not an account role.
  After e-mail verification and before account-specific onboarding, the user
  chooses either their own situation or helping somebody else. Own-situation
  accounts continue into mandatory Intake R1; helper accounts continue into the
  helper workspace without gaining access to another person's case.
- An empty role set is never a self account. The server may open or initialize
  Intake R1 only when the account has exactly one `applicant` role and its mode
  is `self`; `/konto` and every direct Intake R1 API call share this invariant.
- A new self-managed account must complete onboarding before `/konto`.
- Liberty/detention and procedure state are separate questions; only procedure state includes an explicit `unknown` answer.
- The account home has an explicit six-state priority contract for the two axes. Detention always keeps its urgent safety priority without deciding procedure status; at-liberty `yes`, `no` and `unknown` remain distinct.
- After submission, `/konto/sytuacja` may correct only those two axes. The write is same-origin, verified-user-only, compare-and-set, idempotent and encrypted in revision history; it must not recreate or overwrite the rest of Intake R1.
- E-mail confirmation must return the user to onboarding.
- Registration, password management, Google entry and confirmation mail must share safe account and return-path rules.
- Life → Law and Intake R1 are enabled in the one production application;
  admin, review and post-review unlock flags remain false.
- The public version is unconditional `v1`; historical `v1.13` through `v1.27` names remain only where they are history, migrations or module contracts.

## Do not do this

- Do not deploy from the old Sites project or recreate `.openai/hosting.json`; `wrangler.jsonc` is the sole production deployment configuration.
- Do not treat the workspace Travel/`podroz` service as AzylGo core or delete it during core cleanup.
- Do not create a second production Worker, database or object bucket for the same v1 application.
- Do not create a second core-application production workflow. The only core
  release authority is
  `.github/workflows/deploy-cloudflare-production.yml` using `wrangler.jsonc`.
- Keep the adjacent `poczta.azylgo.pl` mail proxy frozen during v1. Its unsafe
  legacy workflow has been removed and must never be resurrected. Any future
  Poczta change requires a separately designed v1.1 workflow with least privilege
  that cannot mutate the core Worker, D1, R2 or root Proton Mail records.
- Do not render a second UI on `app.azylgo.pl` or `www.azylgo.pl`; they are exact
  `308` aliases preserving path and query. `admin.azylgo.pl` stays unbound and
  the apex application exposes no `/admin` surface.
- Do not delete or reverse D1/R2 data as part of refactoring or an application-code rollback.
- Do not change root Proton Mail ownership while configuring transactional
  authentication mail. The release workflow may reconcile only
  `smoke.auth.azylgo.pl` and its exact temporary recipient rule. It must compare
  the protected root Proton MX, SPF, DKIM, DMARC and verification records,
  including record metadata, byte for byte before, during and after that route.
- Google is the sole production social provider. The complete
  `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` pair is mandatory; the only
  registered production callback is
  `https://azylgo.pl/api/auth/callback/google`. The live credential probe
  requires exact HTTP `400 invalid_grant` for a deliberately invalid code,
  then binds the probed client ID to the start URL by SHA-256 and requires S256
  PKCE. Apple UI and callback registration are unsupported.
  `APPLE_CLIENT_ID` and `APPLE_CLIENT_SECRET` are forbidden production Worker
  secret names; promotion fails closed before any secret mutation if either is
  present. Never report this as completed user consent or an OAuth callback
  round trip.
- Do not create a live release account with an arbitrary or external mailbox.
  The only authorized identity is the HMAC-signed, build-bound, five-minute
  address under `smoke.auth.azylgo.pl`. Remove its exact route before waiting
  for expiry plus the 60-second late-write window, then prove exact synthetic
  state cleanup. The `always()` recovery path retries route removal and cleanup;
  route prepare/cleanup may scavenge an older expired rule only when its signed
  address, SHA-256-derived name, exact Worker action, API source, priority and
  rule ID prove ownership. The hourly stale reconciler is only a bounded
  fail-closed safety net for exact expired OAuth rows, captures and strictly
  minimal synthetic account shapes. Neither path may touch foreign, future or
  ambiguous routing/OAuth state.
- Do not deploy, migrate or tag a release from a dirty or partially reviewed integration state.

## Final release handoff must add

- merged and deployed commit SHA;
- review results and complete release-gate output;
- D1 Time Travel recovery bookmark, approved pending-migration suffix and
  migration result;
- production Worker/version identifier and domain/callback preflight;
- live GET-only public-auth evidence, including its no-mutation boundary;
- exact protected Proton-record snapshots plus temporary routing-rule prepare
  and removal evidence;
- live signed-identity signup, actual Cloudflare mail capture, canonical
  verification, exact synthetic `/api/auth/get-session` binding, mandatory
  onboarding, Google credential/start evidence with S256 PKCE and exactly one created OAuth state;
- route-removal → five-minute identity-expiry → 60-second quiescence evidence,
  followed by exact R2, D1, rate-limit and that one Google OAuth-state deletion evidence;
- exact-built-artifact synthetic registration, captured confirmation,
  onboarding and account-workspace evidence;
- an explicit statement that the live Cloudflare transport was programmatic,
  while external inbox delivery, provider UI, user consent and a real OAuth
  callback code exchange remained unexercised;
- confirmation that the hourly stale-state fallback and failed-run route cleanup
  recovery remain deployed and fail closed;
- explicit rollback or forward-repair decision and any remaining risk.
