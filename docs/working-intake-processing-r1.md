# Intake R1 document processing - working specification

Status: implemented backend/container boundary, not deployed. This document is limited to the current V2 path "onboarding → document upload → waiting". It adds no reviewer/admin interface, no post-review cabinet, and no legal conclusions.

## 1. Invariants

- The user remains in `WAITING` for every processor result, including `AUTO_COMPLETE`, `AUTO_PARTIAL`, `AUTO_FAILED`, and `MANUAL_REQUIRED`.
- Processing stores machine candidates only. It never writes verified facts, a document type, a legal stage, a decision, or advice.
- All document bytes, identifiers, and machine candidates stay inside the verified EU boundary.
- No Queue, global Cron, URL, log, trace attribute, or error body carries OCR text, a filename, PII, an account ID, or an object key.
- A missing PII encryption key fails closed to `MANUAL_REQUIRED/ENCRYPTION_KEY_UNAVAILABLE`.
- One stored source has exactly one idempotent job. Repeating upload `/complete` always re-reconciles that job.
- Human handling is the fallback for password PDFs, malware, unsupported/active files, empty or low-confidence pages, processor exhaustion, and any fail-closed validation error.

## 2. Persistent model in EU D1

`processing_jobs` is the source-level state. Its unique keys are `(source_kind, source_ref_id)`, non-null `file_id`, and `source_object_key`. It contains only authoritative source linkage, content type/size, locale plan, wake/run state, bounded lease/retry state, and malware purge markers.

`processing_runs` is an append-only attempt record with a hashed one-time callback credential. At most three runs are claimed. The third processor failure or expired lease ends in `MANUAL_REQUIRED/PROCESSOR_UNAVAILABLE`.

`document_pages` records page number, mechanical extraction status, basis-point confidence, OCR pack, and engine. It contains no plaintext text.

`machine_extractions` stores one `MACHINE_TEXT` candidate per page as an `ag1.*` AES-256-GCM envelope using the shared Intake PII keyring and page-specific authenticated context.

Statuses are mechanical only:

- job: `QUEUED | PROCESSING | AUTO_COMPLETE | AUTO_PARTIAL | AUTO_FAILED | MANUAL_REQUIRED | CANCELLED`;
- run: `STARTED` plus terminal job outcomes;
- page: `EMBEDDED_TEXT | OCR_PRIMARY | OCR_LANGUAGE_RETRY | EMPTY | FAILED`;
- wake: `PENDING | ACKNOWLEDGED | RETRY`.

Any incomplete page or final confidence below 7000 bps is server-forced to `MANUAL_REQUIRED`, even if a faulty container submits `AUTO_COMPLETE`. `AUTO_PARTIAL` is never left unattended in R1.

## 3. Intake-document integration

After the existing `/api/portal/intake/documents/uploads/:uploadId/complete` route has completed authoritative R2 size, metadata, ETag, magic-byte, and storage verification, it calls:

`reconcileStoredIntakeDocumentProcessing(user, fileId, request, runtime?)`

The function derives the stored file and account server-side, resolves the safe locale, ensures the idempotent `INTAKE_DOCUMENT` job, arms durable reconciliation, and wakes the private processor service. A wake failure records `RETRY`; it does not undo the already-safe upload response. Retrying `/complete` reconciles the same job.

Reusable lower-level server entry:

`reconcileIntakeProcessingSource(source, runtime?)`

Only trusted server code may call it. Never accept its authority fields from a browser body.

## 4. Exact reusable TZTC_CAPTURE contract

The later pre-onboarding TZTC photo flow must reuse this pipeline rather than add a second OCR path.

### Input and authority

After its own direct-to-R2 completion has authoritatively verified the object, the capture service constructs `TrustedIntakeProcessingSource`:

- `sourceKind: "TZTC_CAPTURE"`;
- `sourceRefId: captureId`, an opaque 8-96 character server ID;
- `fileId: null`;
- `caseId: null` before the intake case exists;
- `accountId`, derived from the authenticated, email-verified owner;
- `objectKey`, an opaque server-generated EU R2 key with no filename or identity data;
- `contentType`, verified by bytes, restricted to the Intake image/PDF allowlist;
- `sizeBytes`, verified from the stored R2 object, 1-128,000,000;
- `preferredLocale`, accepted for type compatibility but persisted as `pl` and never used for TZTC OCR selection.

The upstream capture record/object metadata must bind the same opaque `captureId`, `accountId`, verified size, verified content type, and upload nonce. Those values are checked server-side before constructing the trusted source. A browser cannot supply or override account ID, object key, verified type/size, source kind, or OCR packs.

Call `reconcileIntakeProcessingSource(trustedSource)`. Idempotency is `("TZTC_CAPTURE", captureId)`; a mismatch of object/account/type/size fails with `SOURCE_CONFLICT`.

### OCR and result semantics

TZTC always uses `primaryOcr = ["pol","eng"]` and `retryOcr = ["pol","eng"]`, regardless of device/user language. No generic user-language retry is permitted.

Read suggestions only through:

`readOwnedIntakeProcessingPageCandidates(user, "TZTC_CAPTURE", captureId)`

It re-derives ownership from the authenticated user and account, decrypts only a final `AUTO_COMPLETE/NONE` result, and returns `machineCandidate: null` for low-confidence/manual/failed output. Returned text is a suggestion for the owner to confirm; it must not be written as a verified fact automatically.

On confirmation or cancellation call:

`purgeIntakeProcessingSource("TZTC_CAPTURE", captureId, user)`

This owner-scoped operation cancels an active capture run, deletes the capture original and encrypted page candidates, then deletes pages/runs/job. It cannot target `INTAKE_DOCUMENT` jobs. The capture feature must surface purge failure and retry it; it must not silently retain a cancelled capture.

Result envelope: `{ jobId, sourceKind, sourceRefId, processingStatus, failureCode, pages[] }`. A page exposes only page/status/confidence/language/engine and an optional decrypted candidate. It exposes no legal/document classification.

## 5. Private service contracts

Main → scheduler arm, through `INTAKE_PROCESSING_SCHEDULER`:

- `POST https://intake-processing-scheduler.internal/v1/reconcile/scheduler/arm`
- exact body `{"protocolVersion":1,"command":"ARM_RECONCILE_SCHEDULER"}`
- exact accepted JSON `{"code":"ARMED","jurisdiction":"eu","alarmScheduled":true}`; any status/body/extra-key mismatch fails closed.

Main → processor service wake, through `INTAKE_PROCESSING_SERVICE`:

- `POST https://intake-processing.internal/v1/jobs/wake`
- exact body `{"protocolVersion":1,"jobId":"<opaque>"}`
- no content, filename, account, object key, or language in the wake envelope.

Scheduler → service reconcile:

- `POST https://intake-processing.internal/v1/reconcile`
- exact constant body `{"protocolVersion":1,"command":"RECONCILE"}`
- response contains aggregate counts only.

The scheduler service is `azylgo-intake-processing-reconcile-eu`; Durable Object binding/class are `INTAKE_PROCESSING_RECONCILE_SCHEDULER` / `IntakeProcessingReconcileScheduler`; its downstream binding is `INTAKE_PROCESSING_SERVICE`. The processor service is `azylgo-intake-processing-eu`. The main service binding to the scheduler is `INTAKE_PROCESSING_SCHEDULER`.

The Durable Object is obtained with `.jurisdiction("eu").getByName("intake-processing-reconcile-r1")`, verifies the instance jurisdiction, stores only constant `schedule_version`, and sets a 60-second alarm (15-second retry). There is no global Cron or public arm/health route.

## 6. Container processing contract

The active Worker entry is `worker/intake-processing-entry.ts`; the active class is `containers/intake-processing/container-class.ts`. Root dependency and lock pin `@cloudflare/containers` 0.3.7.

The dispatch contract includes the authoritative `sourceSizeBytes`, callback token, internal source/result URLs, fixed limits, and OCR plan. The container verifies both `Content-Length` and bytes received.

Preflight is fail-closed:

- reject archive magic and PDF JavaScript/actions/embedded/launch content;
- ClamAV scan before parsing;
- password-protected PDF → manual required;
- `pdfinfo -box -f 1 -l N` must yield exactly one parsed size for every declared page;
- reject over 2,000 pages or any page/image over 200 MP;
- use trustworthy embedded text when present, otherwise render each page at 300 DPI and OCR;
- retry low-confidence generic documents with the user-language plan; TZTC remains `pol+eng`;
- use UTF-16 code-unit offsets to match JavaScript validation;
- remove all per-job scratch in `finally`.

No external AI is used.

## 7. Retention/deletion key classes

Durable R2 object class:

- original only: `processing_jobs.source_object_key`; for `INTAKE_DOCUMENT` this is the same key as `intake_document_files.object_key`, not a derivative.

Not persisted to R2:

- normalized files;
- rendered page images;
- raw OCR/TSV output;
- command output;
- scratch.

Durable D1 derivative:

- encrypted `machine_extractions.encrypted_candidate` with `crypto_context`.

Malware uses the original object plus `quarantine_status/quarantine_purge_due_at/quarantine_purged_at`; reconciliation purges it within 24 hours and leaves a retryable marker on failure. Unfinished multipart upload IDs remain solely in `intake_document_files.r2_upload_id` and are handled by the Intake retention reconciler.

The same constant reconcile tick invokes bounded `reconcileIntakeRetention`; only aggregate counts, including `orphanedAccountDeletions`, leave that boundary.

## 8. Release gates still required

Code presence is not deployment approval. Production remains blocked until:

1. EU D1/R2 placement, Regional Services, and Customer Metadata Boundary EU are proven.
2. Both private services, exact bindings, DO migration, container binding, and generated types pass deploy dry-run.
3. Public routes, `workers.dev`, preview URLs, global Cron, and Queue are proven absent.
4. A digest-pinned base image and immutable Debian snapshot are approved; image/vulnerability scan, ClamAV freshness, package list, read-only filesystem, non-root uid, egress interception, and scratch cleanup pass.
5. Secrets Store current PII key is available and rotation/decrypt drills pass.
6. Post-deploy scheduler arm returns the exact response and internal reconcile health/alarms are attested. CI cannot call an internal-only endpoint directly; this is an explicit post-deploy/manual gate unless a separately approved internal deployment RPC is added.
7. Direct-R2 upload tests, processing contract tests, malware purge, bounded retry, retention/deletion, and TZTC confirm/cancel purge tests pass against the deployed bindings.
8. Product confirms how manual-required files are operationally handled. No reviewer UI is included in this release.

Until every gate passes, keep the reviewed Wrangler files as fragments and do not advertise automatic document review.
