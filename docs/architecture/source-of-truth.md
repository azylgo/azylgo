# AzylGo source of truth

This file is the durable ownership map for release work. If another checkout, deployment surface or old note disagrees with it, stop treating that copy as authoritative and reconcile it against this repository.

## Canonical application

- Canonical GitHub repository: `https://github.com/azylgo/azylgo`
- Production integration branch: `main`
- Active v1 release branch: `codex/v1`
- Machine release manifest: `/release.json`
- Cloudflare deployment configuration: `/wrangler.jsonc`
- Production application Worker: one Worker named `azylgo`

There is one core AzylGo application, one reviewed repository history and one production Worker. Feature flags and historical module names do not create separate product versions or separate production applications.

## Production origin topology

The v1 target topology is:

- `https://azylgo.pl` is the canonical public and authenticated application origin;
- `https://www.azylgo.pl` and `https://app.azylgo.pl` are aliases that redirect to the canonical origin while preserving the path and query string;
- authentication callbacks, confirmation links and product messages use the canonical HTTPS origin;
- a `workers.dev` address is an operational endpoint, not a customer-facing origin and not a link source for e-mail.

All three hostnames may route through the same Worker, but only the apex is canonical. A release must verify redirect status, path/query preservation, callback allowlists and canonical metadata before production sign-off.

## Non-authoritative copies and adjacent products

- The old OpenAI Sites checkout is reference and rollback material only. It is not a source for new core application work and must not be deployed over the Worker application.
- `.openai/hosting.json` remains legacy build compatibility metadata. It is not release authority and does not supersede `wrangler.jsonc` or the Cloudflare Worker deployment record.
- The workspace-level Travel or `podroz` service is a separate product. It is not a second AzylGo core implementation, must not be merged into this repository as cleanup, and must not be deleted as obsolete AzylGo code.
- Archived release notes and versioned modules remain historical evidence. They do not override the current `release.json` contract.

## Data ownership and rollback boundary

- Primary relational store: D1 database `azylgo-portal`.
- Document/object store: R2 bucket `azylgo-documents`.
- Code refactoring never authorizes deleting, truncating, renaming or recreating these production stores.
- Every remote migration requires a reviewed backup and rollback decision. Rolling application code back does not automatically reverse a D1 migration.
- Release verification must distinguish code rollback, additive forward repair and data restoration; these are separate actions with separate evidence.

Production secrets and real user data are not copied into source, test fixtures, external review prompts or screenshots. Root-domain Proton MX records are not changed to configure transactional authentication mail; any mail provider preflight must preserve existing inbound-mail ownership.

## Authority order

When release sources conflict, use this order:

1. reviewed product and safety contracts in this repository;
2. `release.json` and [the v1 release contract](../releases/v1.md);
3. canonical source and migrations on the active release branch;
4. `wrangler.jsonc` plus the recorded Cloudflare production state;
5. historical notes, archived checkouts and non-production previews.

A production observation can reveal drift, but drift is recorded and reconciled; it does not silently turn an unknown checkout into the new source of truth.

## Startup checklist for a new chat

1. Open this canonical repository, then record branch, HEAD and working-tree status once.
2. Read this file, `docs/releases/v1.md`, `docs/HANDOFF.md` and `docs/codex-release-workflow.md` before planning or editing.
3. Confirm the requested slice and preserve concurrent uncommitted work.
4. Check the latest SQL migration and Drizzle journal before changing data contracts.
5. Do not restart from the old Sites checkout, Travel service or an archived release label.
6. Do not deploy until the integrated release gates and rollback evidence are complete.
