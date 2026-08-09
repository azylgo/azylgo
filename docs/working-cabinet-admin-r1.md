# Working brief: admin file-processing queue R1

## Scope

This first cabinet slice adds a separate, Polish-only `/admin` surface for the
existing Intake R1 processing fallback. The intended production entry point is
`https://admin.azylgo.pl`; local and build-time routing may still render the
same App Router path before that custom domain is approved. It does not enable the production
review flag, expose document contents, claim or resolve work, change case
status, or add a post-review user cabinet.

## User and job

- **User:** an explicitly provisioned `system_admin` whose role source is
  `admin`.
- **Context:** an Intake R1 file ended in `MANUAL_REQUIRED` and cannot proceed
  unattended.
- **Job:** see which files need human handling and understand the mechanical
  reason before a later audited review workflow is added.
- **Primary next action:** open a safe task summary from the oldest-first queue.
- **Safe escape:** return to the queue or the regular account area.

## Risk and information boundary

- Access is checked server-side in the admin layout and again inside every
  admin data function. A layout check alone is not treated as authorization.
- The dedicated hostname is defense in depth and an operational boundary, not
  authorization. Cloudflare Access may gate it later, but app role checks stay
  mandatory.
- Authentication on the admin hostname should use a host-only session cookie.
  Do not widen the session cookie to all `*.azylgo.pl` subdomains merely to
  avoid a separate sign-in.
- The dedicated `AZYLGO_ADMIN_UI_ENABLED` flag is enabled only for the
  exact admin hostname; the legacy review UI remains disabled.
- Queue DTOs may contain only an opaque job ID, mechanical source type,
  verified MIME type and size, processing failure code, run/page aggregates,
  and timestamps.
- Queue DTOs must never contain account IDs, filenames, source/file/case
  references, R2 object keys, OCR text, encrypted candidates, page boxes, or
  document contents.
- The screen does not imply a legal conclusion. It reports only a processing
  fallback reason and incomplete/low-confidence page counts.

## Pattern and states

- Reuse the workspace shell, status-label, next-action and empty-state patterns.
- **Disabled:** explain that the internal queue is not enabled.
- **Unauthenticated:** redirect to sign-in without sensitive return data.
- **Forbidden:** show a generic access-denied state and no queue data.
- **Ready:** oldest manual-required jobs first, with one visible open action.
- **Empty:** explain that no files currently require manual handling.
- **Error:** preserve the shell and offer a retry without exposing internals.
- **Not found:** use the same neutral task-unavailable state for an unknown or
  no-longer-manual job.

## Mobile, keyboard and localization

- The queue becomes a stacked reading order at 360 px with no horizontal data
  table.
- Links and controls have at least a 44 px target and visible focus.
- Status meaning is written in text and never depends on color.
- Long Polish failure labels wrap; no fixed text heights are used.
- The first admin increment is Polish-only, so copy lives in a dedicated
  Polish content module without presenting an incomplete language selector.

## Validation

- unauthenticated and non-admin access cannot reach admin data;
- only `system_admin` with `source = 'admin'` is accepted;
- feature flag false closes the surface;
- DTO/query contract excludes sensitive fields and OCR tables;
- ready, empty, error and unavailable states render coherently;
- build plus focused contract tests;
- code review against 360 px, keyboard focus and long-label behavior.

This is the smallest complete slice because it connects the existing
authoritative `MANUAL_REQUIRED` state to a protected operational surface while
postponing every mutation until claim/resolve concurrency and immutable audit
can be implemented together.
