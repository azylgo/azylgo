# AzylGo application

AzylGo is a mobile-first, multilingual-ready application for safely organizing
immigration and international-protection matters in Poland. It runs on
[vinext](https://github.com/cloudflare/vinext) and is deployable as a Cloudflare
Worker with Static Assets.

## Current release: v1

AzylGo is being integrated as one public `v1` release with package version
`1.0.0`. The repository-root [`release.json`](release.json) is the
machine-readable release identity, and `npm run verify:release` prevents it from
drifting from package metadata, compile-time health metadata or the current D1
migration journal. The initial v1 production promotion was recorded by
[workflow #139](https://github.com/azylgo/azylgo/actions/runs/33270539365)
for source SHA `2906286911d91b309fdc4980c6ff05e883567751`.
That run is historical evidence, not a permanent uptime claim; the current
deployment state and exact next start are maintained in the handoff.

Start release work with the [v1 release contract](docs/releases/v1.md), the
[source-of-truth map](docs/architecture/source-of-truth.md) and the
[next-chat handoff](docs/HANDOFF.md). Public corrections use `v1.1`, `v1.2` and
so on; the versioned notes below preserve pre-GA implementation history and do
not define the current public release number.

## Pre-GA internal history

`v1.20` adds a controlled handover for a person profile that was originally
created by a helper. The helper selects the existing profile and the person's
e-mail address, then creates a single-use capability link that expires after
seven days. The raw link token is shown only once, stored only in the URL
fragment and browser session while sign-in is completed, and represented in D1
only by its SHA-256 hash. After the person signs in with the invited e-mail and
explicitly confirms the transfer, the same profile, documents, cases, tasks and
history remain in place. The person becomes the profile owner while the original
helper receives a continuing, revocable representative grant.

The release deliberately refuses to merge or overwrite profiles automatically.
If the destination account already owns another profile, handover stops and both
profiles remain unchanged. This is a safety boundary, not a hidden duplicate
resolution mechanism. v1.20 also adds invitation cancellation, bounded creation,
audit events without raw tokens or full e-mail addresses, a protected claim
route and a D1 migration for durable invitation state. It adds no new legal rule
and does not confer an automatic right to sign or submit documents for another
person.

`v1.19` gives a person direct, revocable control over access to their profile.
The protected `/konto/dostep` screen resolves a helper's exact Account Code,
shows the account identity before confirmation, activates the mandate only
through a second explicit action, lists every active or pending access and lets
the profile owner revoke it. Digital grants created by an authenticated profile
owner become active immediately; the separate helper-initiated workflow still
requires an uploaded signed authorisation document. Lookup attempts are bounded,
full Account Codes are not written to audit metadata, and the release adds no
automatic right to sign or submit documents on the person's behalf.

The internal `v1.27` milestone combined the legal MVP into one account flow:

- a three-track legal map for protection, detention and return;
- one deterministic next task without automatic legal outcomes;
- a profile document inbox with OCR/AI candidates and mandatory review;
- a Polish change-of-address draft with KPA provenance;
- an R2/R3 review desk and a print view that never implies delivery.

`v1.18` introduced the underlying onboarding and case-reconstruction foundation:
profile document intake, document ownership and bundles, chronology,
proceeding/action candidates, human R1/R2/R3 review boundaries and the enabled
production feature gate. `v1.19` keeps that data model and adds the missing
person-controlled access surface without a schema migration.

`v1.17.1` made the public entry account-first. The landing page is an
informational product story for people who are already in Poland and need help
with an international-protection or residence matter. It explains letters,
deadlines, documents, case organization and controlled collaboration, while
all actual case work—including Navigator—starts only after registration or
sign-in. It also adds a dedicated offer for lawyers, representatives,
foundations and human-rights organizations, clarifies that AzylGo does not help
people enter Poland or operate at the border, and separates given names from
family names during registration.

`v1.17` introduced the new plain-language visual and product-story foundation
for the public landing. `v1.17.1` supersedes its temporary guest-entry model.

`v1.16` prepared the existing product for a controlled pilot. It added a
dependency-aware, no-store `/healthz` endpoint, consistent release
identification, keyboard skip navigation, visible global focus treatment,
reduced-motion support, expanded route and privacy regression coverage, and a
compact pilot operations runbook. The release adds no new legal rule and does
not weaken any authentication boundary.

`v1.13` added a public, stateless guest Navigator. It always checks immediate
safety, urgent legal action and basic needs before ordinary issue diagnosis. It
does not request identity, accept documents, call an API or persist answers in
cookies or browser storage. Saved cases, documents, interviews, deadlines,
reminders and document preparation remain authenticated surfaces.

`v1.14` adds a real no-flag language gate to the public Navigator and a complete
Arabic locale for that guest flow. The interface switches `lang` and `dir`,
mirrors directional controls, keeps answers stateless, and makes the current
Polish-only boundary for official documents and protected account modules
explicit. The full authenticated application remains Polish until its legal
and operational translations are reviewed.

`v1.15` centralizes every official legal and safety source in one reviewed
registry. Each record has an authority, review date, review owner and review
cadence. High-risk negative-decision, detention and document-analysis workflows
now have an explicit mandatory human-review policy; routine payment documents
show a separate pre-send verification gate.

## Prerequisites

- Node.js `>=22.13.0`
- Linux with `flock`, `curl`, and GNU `timeout`

## Worker lifecycle

The canonical application is built and deployed as the `azylgo` Cloudflare Worker. Edit the source under `app/`, checkpoint coherent milestones, and use the reviewed production workflow on `main`. The retired Sites project is rollback evidence only and is not part of the build.

`wrangler.jsonc` is the reviewed source template for the Cloudflare Worker. The
build produces `dist/server/wrangler.json`, and the canonical GitHub production
workflow validates and deploys that generated artifact. No secrets belong in
either configuration file.
When the production workflow sets `WORKERS_CI=1`, the Vite build emits draft
bindings for the account-owned `azylgo-portal` D1 database and
`azylgo-documents` R2 bucket. Before deployment, the workflow replaces those
drafts with the reviewed identifiers of the existing production resources; it
must not provision a second production database or bucket. Local builds use
isolated placeholder resources with the same logical binding names.

`install:ci` is intentionally a single, non-retrying `npm ci`. It refuses a concurrent install for the same project, can consume a matching trusted cache seed with `--prefer-offline` while retaining registry fallback for a missing cache object, otherwise downloads and verifies the complete vinext tarball recorded in `package-lock.json`, limits npm to one socket, and terminates a stalled install. `build` applies a short timeout and then validates the Worker artifact. These helpers target Linux and use GNU `timeout`; they are not native macOS scripts.

Scripts that need writable project-scoped npm, XDG, temporary, and Worker runtime paths use `scripts/worker-env.sh` without replacing the caller's system home. The `dev` and `start` scripts honor the caller's runtime environment and keep Wrangler logs inside the checkout. The generated `.worker-runtime/` directory is disposable and ignored by Git.

## Included Shape

- public product information and practical-help references under `app/`
- account-protected Navigator and case triage
- authenticated account, profile, case, document, interview, deadline, reminder,
  notification and team workflows
- person-controlled representative access through exact Account Code lookup,
  explicit confirmation, audit history and revocation
- secure helper-to-person handover of one existing profile through an expiring,
  one-time, hashed capability link without automatic profile merging
- `lib/auth.ts` configures Better Auth sign-in and server-side sessions
- `lib/guest-triage.ts` contains language-independent guest safety rules
- `wrangler.jsonc` is the sole production Worker and binding configuration
- `vite.config.ts` simulates the same logical D1/R2 bindings for local development
- `db/index.ts` reads the D1 binding from the Cloudflare Worker environment
- `db/schema.ts` defines the application-owned D1 model
- `examples/d1/` contains an optional D1 example surface
- `drizzle.config.ts` supports local migration generation when needed

## Authentication

Authenticated portal routes use the server-side Better Auth session from
`lib/auth.ts` and `lib/portal-auth.ts`. User identity is never accepted from a
client-supplied request header. Production requires a D1 `DB` binding and a
secret named `BETTER_AUTH_SECRET` containing at least 32 random characters.

## Diagnostic Commands

- `npm run install:ci`: perform the one bounded lockfile install
- `npm run dev`: start the Vite/Vinext development server
- `npm run check:i18n`: reject incomplete translation catalogs and UI copy outside semantic keys
- `npm run build`: build and validate the deployable Worker artifact
- `npm run whoami:cloudflare`: check the active Cloudflare account
- `npm run typegen:cloudflare`: build and regenerate types from the generated Worker configuration
- `npm run check:cloudflare`: build and validate the generated Cloudflare deployment without publishing
- `npm run typegen:cloudflare:artifact` and `npm run check:cloudflare:artifact`: reuse an already verified build without rebuilding it
- `npm run release:check`: run the translation gate first, then one build and the complete local candidate gate
- production publishing: run the reviewed `Deploy AzylGo production` workflow on `main`
- `npm run start`: start the built Vinext application
- `npm test`: build, validate, and verify the rendered development-preview metadata
- `npm run validate:artifact`: recheck an existing artifact's bindings and ESM `default.fetch` export
- `npm run db:generate`: generate Drizzle migrations after schema changes

Use build and validation commands for targeted diagnosis after a remote failure, not as part of the normal checkpoint path.

The timeout defaults can be overridden for a controlled canary with `AZYLGO_INSTALL_TIMEOUT`, `AZYLGO_INSTALL_KILL_AFTER`, `AZYLGO_BUILD_TIMEOUT`, and `AZYLGO_BUILD_KILL_AFTER`. A timeout fails the command; the helpers never retry an unchanged install or build.

## Learn More

- [vinext Documentation](https://github.com/cloudflare/vinext)
- [Drizzle D1 Guide](https://orm.drizzle.team/docs/get-started/d1-new)
