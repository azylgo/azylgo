# Working specification: Intake R1 TZTC photo capture

Status: implementable V2 slice for the current onboarding only.

## Scope boundary

This path is allowed only for an email-verified self account whose intake is a draft with "location=LIBERTY" and "identityMethod=photo". The server checks the current intake version on every operation. DETENTION is always denied and keeps manual identity entry.

This slice does not include an admin panel, an expanded user cabinet, case management, or any post-onboarding feature. Manual entry and no-TZTC remain available.

## User and review flow

The standalone "TztcPhotoCapture" component accepts one JPEG, PNG, WebP, HEIC, or HEIF image up to 16 MiB. The browser sends the File directly to private R2; the portal Worker receives bounded JSON metadata only.

OCR output is a suggestion, never a verified fact or legal conclusion. Unknown, handwritten, unreadable, and low-confidence values remain blank. Human review is mandatory. The user must edit and separately check all six legal fields: given names, family name, birth date, TZTC number, issue date, and expiry date.

Confirm uses this order:

1. CAS-save all six corrected fields through the canonical "/api/portal/intake" endpoint.
2. Read the returned Intake R1 state.
3. Confirm the capture with that exact returned intake version and the exact six reviewed field names.

The component offers another photo, manual entry, and no-TZTC. A branch switch first cancels the capture and then persists "identityMethod=manual" or "identityMethod=no_tztc"; no-TZTC also clears all TZTC-only fields.

## API and authority

Endpoint: "/api/portal/intake/tztc-photo".

GET returns owner-only mechanical state for one opaque capture ID. Bounded same-origin POST actions are "init", "complete", "retry", "confirm", and "cancel". All client request, mutation, and capture IDs match "[A-Za-z0-9_-]{8,96}". Ownership and account ID are always derived server-side.

Responses are no-store. Errors are bounded "application/problem+json" with generic titles and stable codes. Logs contain only event and code, never IDs, object keys, OCR text, or legal fields.

## Direct private EU R2

The server creates an opaque key with no filename or PII:

    intake-r1/tztc-captures/<UUID>

The shared signer targets only "<account>.eu.r2.cloudflarestorage.com". A 15-minute conditional PUT signs content type, "if-none-match: *", capture metadata, SHA-256 owner binding, and nonce. The component validates the exact HTTPS EU R2 hostname, uses "credentials=omit" and "referrerPolicy=no-referrer", and sends the File only to that URL.

Complete is server-authoritative: R2 HEAD validates byte size, HTTP content type, and all custom metadata; a 32-byte range read validates magic. Only then does capture CAS run and OCR processing start.

## Shared OCR contract

The trusted source is:

    sourceKind: TZTC_CAPTURE
    sourceRefId: captureId
    fileId: null
    caseId: null
    accountId: server-derived account
    objectKey/contentType/sizeBytes: authoritative R2 facts

The shared pipeline stores primary locale "pl" and fixed OCR packs "pol" then "eng". Reconciliation is idempotent on "(TZTC_CAPTURE,captureId)" and mismatched owner/object/type/size is a source conflict.

Owner reads use "readOwnedIntakeProcessingPageCandidates". Only "AUTO_COMPLETE" with failure "NONE" and non-low confidence can decrypt a candidate. Partial, failed, manual, cancelled, or low-confidence results expose blanks. Raw OCR text never leaves the storage service.

## Purge and retention

Capture rows retain "account_id", "object_key", and "r2_upload_id" until physical deletion. Confirm, cancel, and integrity failure deny reads immediately and set durable purge state. Physical delete is not due before:

    max(authorization_expires_at, current_time) + 60 seconds

This prevents a still-valid presigned PUT from replaying after an early delete. Abandoned reservations are swept after their reservation boundary.

Private "/v1/reconcile" calls "reconcileDueTztcCapturePurges" and returns aggregate counts only. Each item is freshly read, processing is cancelled, unexpected multipart state is aborted, R2 is deleted, encrypted processing rows are deleted, and only then is the capture row removed. Failures remain pending and fail closed.

Confirm/cancel audit contains action fact and occurrence time only. No OCR or personal fields are audit metadata.

## Exact IntakeR1 integration hunk

"IntakeR1.tsx" is concurrently owned by the release integrator. Apply only these changes:

1. Import "TztcPhotoCapture".
2. Remove "disabled: true" from the photo identity-method choice.
3. In the identity step, render this instead of the generic six inputs only for liberty/photo:

    {input.location === "liberty" && input.identityMethod === "photo" ? (
      <TztcPhotoCapture
        locale={locale}
        state={remoteState}
        disabled={busy}
        onState={(next) => applyRemoteState(next, false)}
      />
    ) : (
      <>
        {/* existing manual/no_tztc fields unchanged */}
      </>
    )}

Keep existing Next/Back controls outside the component. Never mount it for detention. Update the obsolete test that asserts photo is disabled.

## Operations and verification

The production D1 migration must include the additive "intake_tztc_captures" table and indexes before enabling UI. Existing DB, private BUCKET, EU R2 SigV4 secrets, and a narrow origin/header CORS policy are required.

Focused suites are "tests/intake-tztc-photo-domain.test.mjs" and "tests/intake-tztc-photo-contract.test.mjs". They cover bounds, magic, authority, blank unknowns, mandatory human review, delayed-PUT purge, DDL, direct EU transport, processing order, owner confidence gate, save-before-confirm, problem responses, aggregate reconcile, syntax, UTF-8, and the narrow release boundary.
