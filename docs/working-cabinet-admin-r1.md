# Retired brief: admin file-processing queue R1

Status: **not part of v1; public surface removed**.

The earlier prototype proposed a dedicated administrative hostname and a
read-only manual-processing queue. That proposal is retained here only as
historical context. It is not an active product or deployment contract.

## v1 decision

- `admin.azylgo.pl` is not bound to DNS, a Worker custom domain or an
  authentication callback.
- The canonical application exposes no `/admin` App Router surface. Requests to
  `/admin` and descendants receive the normal not-found response.
- `AZYLGO_ADMIN_UI_ENABLED`, the legacy review flag and post-review unlock stay
  false in the production configuration.
- No landing page, account page, e-mail or alias links to an administrative
  surface.
- The retired queue helpers and public review routes are deleted from the v1
  source and production bundle; there is no dormant serving path to reactivate.

## Future boundary

An internal review surface may be designed later only as a new, separately
reviewed release slice. It must define an operational owner, Cloudflare Access
or an equivalent edge boundary, server-side authorization on every data call,
immutable audit, claim/resolve concurrency, privacy-safe DTOs and production
rollback. Rebinding the retired hostname or restoring the deleted route is not
an acceptable shortcut.
