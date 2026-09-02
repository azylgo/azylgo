# AzylGo source of truth

This file is the durable ownership map for release work. If another checkout, deployment surface or old note disagrees with it, stop treating that copy as authoritative and reconcile it against this repository.

## Canonical application

- Canonical GitHub repository: `https://github.com/azylgo/azylgo`
- Production integration branch: `main`
- Release work branch: a short-lived `codex/<slice>` created from current `origin/main`
- Machine release manifest: `/release.json`
- Cloudflare deployment configuration: `/wrangler.jsonc`
- Production application Worker: one Worker named `azylgo`

There is one core AzylGo application, one reviewed repository history and one production Worker. Feature flags and historical module names do not create separate product versions or separate production applications.

`origin/main` is the only integration base and durable Git source of truth. A
working branch stops being authoritative after integration. Release publication
uses ordinary descendant commits and a fast-forward push; synthetic parallel
history created with `git commit-tree` is forbidden.

## Production origin topology

The v1 target topology is:

- `https://azylgo.pl` is the canonical public and authenticated application origin;
- `https://www.azylgo.pl` and `https://app.azylgo.pl` are exact `308` aliases that
  redirect to the canonical origin while preserving the path and query string;
- `admin.azylgo.pl` is unbound in v1, and the apex application exposes no
  `/admin` route; that path and its descendants fail closed with the ordinary
  not-found response;
- authentication callbacks, confirmation links and product messages use the canonical HTTPS origin;
- `auth.azylgo.pl` is the authentication sending identity, restricted to
  `no-reply@auth.azylgo.pl` by the Worker `AUTH_EMAIL` binding;
- `smoke.auth.azylgo.pl` is an isolated, programmatic release-verification
  routing subdomain. It may receive only the exact temporary signed identity
  routed to the existing `azylgo` Worker and is not a second user mailbox or
  application origin;
- a `workers.dev` address is an operational endpoint, not a customer-facing origin and not a link source for e-mail.

All three public hostnames may route through the same Worker, but only the apex
is canonical and only the apex renders application UI. A release must verify
the exact redirect status, path/query preservation, callback allowlists and
canonical metadata before production sign-off.

The sole core-application production release workflow is
`.github/workflows/deploy-cloudflare-production.yml`. The checked-in v1
configuration enables Life → Law and Intake R1, while admin, review and
post-review unlock remain false. Historical or manually dispatched workflows
are not alternate production authorities.
This is also the sole active application production mutation path.

The workflow's production promotion evidence is deliberately layered. A
bounded GET-only probe checks the live apex public-auth surface without an
account, mail, cookie, redirect follow or provider navigation. A separate
mutating gate creates one build-bound, HMAC-signed identity with a five-minute
lifetime, performs a real production signup through actual Cloudflare Email
Sending and Routing, decrypts and follows the canonical verification action,
and binds the resulting session to the exact synthetic user through
`/api/auth/get-session`. It then proves the mandatory account-mode step, the
empty-role `/konto` redirect and the direct Intake server gate.

Google is the sole social provider and is started through the deployed POST
endpoint, creating exactly one OAuth state. The complete
`GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET` pair is required, and the only
registered callback is `https://azylgo.pl/api/auth/callback/google`.
The token endpoint must return exact HTTP `400 invalid_grant` for a deliberately
invalid code; the client ID is tied by SHA-256 to the start URL, whose scope,
callback and S256 PKCE are validated. Apple UI and callback registration are
unsupported. `APPLE_CLIENT_ID` and `APPLE_CLIENT_SECRET` are forbidden
production Worker secret names; promotion fails closed before any secret
mutation if either is present. Provider UI, consent and a real callback remain
outside the automated gate.

Promotion also requires cleanup evidence. The exact mail rule is removed before
the five-minute identity expires; the workflow then waits through a further
60-second late-write window before removing the transient R2 capture and
strictly scoped D1 auth and portal data, deleting that one Google OAuth state
row and restoring the runner's pre-existing rate-limit state. A failed-run path
retries route removal, quiescence and scoped cleanup. Each route prepare/cleanup
sweep can scavenge an
older expired rule only when its signed-address timestamp, SHA-256-derived
name, exact `azylgo` action, API source, priority and rule ID prove ownership;
foreign, future and ambiguous rules remain untouched, and evidence exposes only
a deletion count. Finally, the full self-mode onboarding and
initialized-workspace flow runs against the exact built Worker artifact with
ephemeral bindings as deterministic defense in depth. Alias cutover requires
all of these artifacts for the same deployed build SHA.

## Non-authoritative copies and adjacent products

- The old OpenAI Sites deployment is rollback evidence only. Its custom domains
  are detached only after the canonical Worker passes the GET-only, live auth,
  route-removal, quiescence, exact-cleanup and exact-artifact gates, and it must
  never be deployed over the Worker application.
- The former `.openai/hosting.json` and Sites packaging plugin were removed from the canonical build. `wrangler.jsonc` is the only production deployment configuration.
- `poczta.azylgo.pl` is an adjacent mail-proxy surface and remains frozen for
  v1. Its unsafe legacy workflow was deleted and must never be resurrected.
  Any future Poczta mutation requires a separately designed v1.1 workflow with
  least privilege that cannot deploy or reconfigure the `azylgo` Worker, D1, R2
  or root Proton Mail ownership.
- The workspace-level Travel or `podroz` service is a separate product. It is not a second AzylGo core implementation, must not be merged into this repository as cleanup, and must not be deleted as obsolete AzylGo code.
- Archived release notes and versioned modules remain historical evidence. They do not override the current `release.json` contract.

## Data ownership and rollback boundary

- Primary relational store: D1 database `azylgo-portal`.
- Document/object store: R2 bucket `azylgo-documents`.
- Code refactoring never authorizes deleting, truncating, renaming or recreating these production stores.
- Live release verification may create only the signed synthetic identity's
  strict minimal graph in D1 and one transient capture under
  `internal/release-smoke/v1/` in R2. Primary cleanup must remove that exact
  graph after route removal, identity expiry and the 60-second late-write
  barrier and must restore any pre-existing rate-limit rows exactly.
- The `17 * * * *` scheduled reconciler is a bounded fail-closed fallback for
  release-smoke state older than one hour. It removes exact expired marked OAuth
  rows and stale captures, deletes minimal unverified accounts, and sends
  minimal verified accounts through the existing durable 16-minute account
  deletion quiescence path for completion by a later run. Unexpected account,
  OAuth or object shape blocks deletion rather than widening scope.
- The separate `*/5 * * * *` trigger is limited to retrying durable private-AI
  result acknowledgements older than one minute. It exists so publication-before-ACK
  recovery stays inside the private runtime's 15-minute result-retention window;
  it never reruns inference or reads dossier facts.
- Every remote migration requires a recorded D1 Time Travel recovery bookmark,
  an exact approved pending-migration suffix and a reviewed rollback decision.
  Rolling application code back does not automatically reverse a D1 migration.
- Release verification must distinguish code rollback, additive forward repair and data restoration; these are separate actions with separate evidence.

Production secrets and real user data are not copied into source, test fixtures,
external review prompts or screenshots. Root-domain Proton Mail ownership is an
immutable release input: the route helper has no root DNS write/delete path and
compares protected root MX, SPF, DKIM, DMARC and Proton-verification records,
including TTL, proxy and other Cloudflare record metadata, byte for byte before,
during and after the isolated smoke route. A missing record or any drift fails
closed.

## Authority order

When release sources conflict, use this order:

1. reviewed product and safety contracts in this repository;
2. `release.json` and [the v1 release contract](../releases/v1.md);
3. canonical source and migrations in the reviewed candidate descended from current `origin/main`;
4. `wrangler.jsonc` plus the recorded Cloudflare production state;
5. historical notes, archived checkouts and non-production previews.

A production observation can reveal drift, but drift is recorded and reconciled; it does not silently turn an unknown checkout into the new source of truth.

## Startup checklist for a new chat

1. Open this canonical repository, then record branch, HEAD and working-tree status once.
2. Read this file, `docs/releases/v1.md`, `docs/HANDOFF.md` and `docs/codex-release-workflow.md` before planning or editing.
   Read [localization.md](localization.md) before changing product copy or locale behavior.
3. Confirm the requested slice and preserve concurrent uncommitted work.
4. Check the latest SQL migration and Drizzle journal before changing data contracts.
5. Do not restart from the old Sites checkout, Travel service or an archived release label.
6. Do not deploy until the integrated release gates and rollback evidence are complete.
