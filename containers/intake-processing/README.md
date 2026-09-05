# Intake R1 EU document processor

This directory contains the active, buildable processor implementation and reviewed configuration fragments. Nothing here changes the live Wrangler configuration or deploys a Worker.

## Active entrypoints

- `container-class.ts` exports `IntakeProcessorContainer` and `ContainerProxy`.
- `../../worker/intake-processing-entry.ts` is the processor Worker entrypoint.
- `../../worker/intake-processing-reconcile-scheduler.ts` is the separate constant-only EU Durable Object scheduler.
- The root `package.json` and `package-lock.json` pin `@cloudflare/containers` exactly to `0.3.7`; the normal root `npm ci` therefore installs the runtime dependency.

## Container boundary

The build provides a digest-pinned Debian Bookworm slim `BASE_IMAGE` and an immutable `DEBIAN_SNAPSHOT`. That snapshot pins qpdf, Poppler, libheif, ExifTool, ClamAV, OCRmyPDF, Tesseract 5, eleven language packs `pol,eng,ukr,rus,bel,fra,ara,fas,pus,urd,amh`, and the `Latin` script model. Debian/Tesseract does not provide a Somali (`som`) language model: Somali requests use `Latin` as a transcription fallback, with confidence capped below automatic acceptance so the result requires manual review. This is not a validated Somali-specific OCR model. Rebuild after an approved ClamAV signature update.

The process runs as uid/gid `10001`, the application directory is root-owned/read-only, public Internet is disabled, and only the two intercepted hosts `intake-source.internal` and `intake-results.internal` are allowed. Each job uses a random `/scratch` directory removed in `finally`. Normalized files, rasters, OCR output, and command output are never persisted to R2. Durable machine candidates are AES-256-GCM envelopes in EU D1; plaintext OCR, filenames, and PII are not logged.

The fail-closed limits are 128 MB input, 2,000 PDF pages, 200 megapixels per page/image, 300 DPI rendering, 180 seconds per page, and 45 minutes per job. Archives and active PDF actions are rejected; password-protected PDFs, incomplete pages, and low-confidence OCR require manual handling. No external AI is called.

## Internal wake and retry

The main Worker first arms the scheduler through service binding `INTAKE_PROCESSING_SCHEDULER` using the exact constant request documented in `docs/working-intake-processing-r1.md`; it accepts only the exact response `{"code":"ARMED","jurisdiction":"eu","alarmScheduled":true}`. It then wakes `INTAKE_PROCESSING_SERVICE` with only protocol version and opaque job ID.

The separate scheduler stores only constant version state in an EU-jurisdiction Durable Object and invokes `/v1/reconcile` through its service binding. There is no Queue payload and no global Cron. Reconciliation retries stalled/ready processing, malware purge markers, multipart/retention cleanup, and orphaned account-deletion locks using aggregate responses only. Three failed processor runs end in `MANUAL_REQUIRED/PROCESSOR_UNAVAILABLE`.

## Deployment gates

Do not deploy either fragment until all of these are independently verified:

- EU D1 and R2 placement, Regional Services, and Customer Metadata Boundary EU;
- exact service and Durable Object bindings, generated types, migrations, and a successful dry-run;
- no route, `workers.dev`, preview URL, global Cron, Queue, or public scheduler endpoint;
- digest/snapshot build arguments, container image scan, ClamAV freshness, and a read-only runtime smoke test;
- post-deploy internal scheduler-arm attestation and reconcile health;
- Secrets Store PII key availability and retention/deletion drills.

Until those gates pass, upload completion remains safe: the stored document and idempotent job exist, retry is recorded, and the user stays in `WAITING`.
