# Working brief: integrated v1 production baseline

## Goal

Release the verified Life → Law workflows and mandatory Intake R1 onboarding as
one canonical v1 application. This note no longer describes a separate or
manual Intake deployment.

## Release boundary

- `https://azylgo.pl` is the only canonical public, account and authentication
  origin.
- `https://app.azylgo.pl` and `https://www.azylgo.pl` are exact permanent `308`
  aliases. They preserve path and query and never host a second UI.
- `admin.azylgo.pl` is unbound in v1. The canonical application has no `/admin`
  route; that path fails closed with the ordinary not-found response.
- Life → Law and Intake R1 are enabled together. Intake R1 provides mandatory
  onboarding and the independent liberty/detention × procedure
  yes/no/unknown hierarchy.
- Admin, review and post-review unlock flags remain false.
- Account-owned proof documents use a same-origin authenticated upload route
  that streams at most 10 MB directly to the existing R2 binding.
- The existing D1 database, R2 bucket, Secrets Store PII key and Worker
  authentication secret remain authoritative. This baseline creates no second
  application, Worker or data store.
- Root inbound-mail ownership remains with Proton Mail. Authentication mail may
  be sent only as `no-reply@auth.azylgo.pl`; the release workflow may reconcile
  only the isolated `smoke.auth.azylgo.pl` Email Routing subdomain and one exact
  temporary recipient rule. Protected root Proton MX, SPF, DKIM, DMARC and
  verification records, including Cloudflare record metadata, are compared
  byte for byte and any drift fails the release closed.

## Deployment and verification

There is one core-application production workflow:
`.github/workflows/deploy-cloudflare-production.yml`. It builds and deploys the
reviewed `wrangler.jsonc` configuration, applies only reviewed additive
migrations, verifies the apex, and records rollback evidence. Alias cutover is
a controlled action of that same release path after every auth, cleanup and
exact-artifact gate passes for the deployed build SHA; it is not a second
application deployment.

The adjacent `poczta.azylgo.pl` surface is frozen throughout v1. Its unsafe
legacy workflow has been removed; any future mutation requires a separately
designed v1.1 workflow with least privilege and cannot be folded into or bypass the
core application release authority.

The release checkpoint must pass the full build, tests, lint, release/config
verifiers and strict Wrangler dry run. Production evidence must include the
previous Worker version, D1 backup/bookmark and migration result, exact deployed
commit, the live bounded GET-only public-auth probe, and a separate signed
five-minute production signup using actual Cloudflare Email Sending and Routing.
The live flow must decrypt and follow the canonical verification action, bind
the secure session to the exact synthetic user through `/api/auth/get-session`,
redirect into mandatory account-mode onboarding, and keep empty-role cabinet
and Intake access closed. Google is the sole social provider. Its credential
probe binds the client ID by SHA-256 to the validated start URL and sole
callback `https://azylgo.pl/api/auth/callback/google`, requires S256 PKCE and
the complete `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET` pair, and creates
exactly one OAuth state. Apple UI and callback registration are unsupported.
`APPLE_CLIENT_ID` and `APPLE_CLIENT_SECRET` are forbidden production Worker
secret names and block promotion before any secret mutation.

The temporary recipient route is removed before the workflow waits for the
signed identity to expire and for a further 60-second late-write window. Exact
cleanup removes the R2 capture and scoped synthetic auth/portal data, deletes
that one Google OAuth state row and restores pre-existing rate limits. Failed runs retry
route removal and scoped cleanup. Route prepare/cleanup also prunes an expired
rule only when the signed address, SHA-256-derived name, exact Worker action,
API source, priority and rule ID prove ownership; foreign and future rules are
preserved. The hourly `17 * * * *` stale-state
reconciler is a bounded, fail-closed fallback for exact expired OAuth rows,
captures and minimal synthetic accounts; it does not replace primary cleanup.
The separate `*/5 * * * *` trigger performs only bounded private-AI result-ACK
recovery for already published durable receipts, within the runtime result TTL.
The complete self-mode onboarding and initialized-workspace flow on the exact
built artifact with ephemeral bindings remains deterministic defense in depth.
It does not turn the live credential/start checks into evidence of provider UI,
user consent or a real OAuth callback code exchange. Production evidence also
includes GET/POST aliases with exact `Location` values. No manual Intake
workflow or historical Sites project is release authority.
