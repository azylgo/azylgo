# Intake R1 document packages

Status: release contract for the document-only screen after Intake R1 onboarding.

## Boundary

- Document authority is derived on the server from `assertIntakeReady(user)` and is always `{ accountId, intakeId }`.
- Client requests never provide `accountId`, `intakeId`, or a legacy `profileId`.
- The authenticated account must have a verified email and a completed `intake_r1_drafts` row with `status = 'documents'`.
- This release does not create a legacy person profile, run OCR, expose reviewer/lawyer tools, or open the old cabinet.

## State machine

```text
completed Intake R1
  -> case collecting
  -> draft package V1 (initial)
  -> files initialize -> upload -> stored
  -> submit with package revision CAS
  -> package V1 submitted and immutable; case waiting
  -> optional new draft V2 (supplemental)
  -> upload more files and submit
  -> case remains waiting
```

Only one draft may exist for a case. Submitted package rows and their file membership are protected by D1 triggers. A user deletion creates a tombstone and an R2 deletion-queue item; it does not rewrite submitted membership.

## API envelope

Success:

```json
{ "ok": true, "data": {} }
```

Failure:

```json
{ "ok": false, "error": { "code": "STALE_STATE", "retryable": true } }
```

Server messages are never UI copy. The client maps stable error codes to the active language. `readIntakeDocumentApiResponse` and `parseIntakeDocumentXhrResponse` also turn a non-JSON edge `413 Payload Too Large` into `FILE_TOO_LARGE` instead of calling `JSON.parse` blindly.

All mutation routes require an exact same-origin request. Every response is private, `no-store`, JSON, and `nosniff` when it reaches the Worker.

## Endpoints

### Read state

`GET /api/portal/intake/documents`

Returns `{ state, limits }`. Limits declare the exact 128,000,000-byte file cap, 100 files and 2,000,000,000 bytes per package, accepted MIME types, `direct_r2` transport, `singlePutMaxBytes: 16777216`, and `partBytes: 8388608`.

### Create or recover a draft package

`POST /api/portal/intake/documents/packages`

```json
{ "requestId": "client-generated-idempotency-id" }
```

Returns `{ state }`. V1 has kind `initial`; every later version has kind `supplemental`.

### Reserve or recover one upload

`POST /api/portal/intake/documents/uploads`

```json
{
  "packageId": "opaque-package-id",
  "clientUploadId": "client-generated-idempotency-id",
  "originalFilename": "scan.pdf",
  "contentType": "application/pdf",
  "sizeBytes": 7340032
}
```

Returns `{ upload, state }`. `upload.parts[]` contains the exact `partNumber`, private R2 S3 `url`, signed request headers, and expected size. Each authorization is valid for 15 minutes and signs one exact object key and operation. Files up to and including 16 MiB use one `direct_put`; larger files use `direct_multipart` with 8 MiB parts. The browser may send two or three parts in parallel and must not attach cookies or other credentials to the R2 request. Reusing a `clientUploadId` with identical metadata recovers the reservation; reusing it with different metadata is a conflict.

### Upload and acknowledge a part

`PUT {upload.parts[n].url}`

The browser sends exactly the corresponding Blob slice to the presigned R2 URL with every header from the plan. A direct single PUT signs the declared content type, `If-None-Match: *`, and opaque upload metadata; a multipart part signs `application/octet-stream`. Success requires a 2xx response and the R2 `ETag` exposed by CORS.

`POST /api/portal/intake/documents/uploads/{uploadId}/parts/{partNumber}`

After R2 succeeds, the browser acknowledges only `{ "etag": "...", "sizeBytes": 8388608 }` to the same-origin API. The Worker receives this bounded JSON acknowledgement, never the document body in production.

### Refresh an interrupted upload

`POST /api/portal/intake/documents/uploads/{uploadId}/refresh`

Returns `{ upload }` with already acknowledged part numbers and fresh 15-minute URLs only for outstanding parts. The same upload reservation and `fileId` are reused. A single-PUT upload whose browser lost the R2 success response is recovered from authoritative R2 head metadata before another conditional PUT is attempted.

### Complete upload

`POST /api/portal/intake/documents/uploads/{uploadId}/complete`

Completion verifies every acknowledged part and size, completes R2 multipart upload when needed, then checks authoritative R2 head size, upload metadata, declared content type, ETag/version evidence, and leading file signature before the file becomes `stored`. A failed verification tombstones and queues deletion of the object.

### Cancel or delete

- `DELETE /api/portal/intake/documents/uploads/{uploadId}` cancels an unfinished upload.
- `DELETE /api/portal/intake/documents/files/{fileId}` tombstones a stored file.

Both enqueue recoverable object deletion. R2 deletion retries use only opaque technical identifiers and do not log filenames, email addresses, or object keys.

### Submit package

`POST /api/portal/intake/documents/packages/{packageId}/submit`

```json
{
  "requestId": "client-generated-idempotency-id",
  "expectedRevision": 4
}
```

The package must contain at least one non-deleted stored file and no unfinished non-deleted files. The revision comparison is atomic. A successful first submission changes the case to `waiting`; supplemental submissions keep it there.

## State response

```ts
type IntakeDocumentState = {
  phase: "collecting" | "waiting";
  revision: number;
  latestSubmittedVersion: number;
  firstSubmittedAt: string | null;
  lastSubmittedAt: string | null;
  draftPackage: null | {
    id: string;
    version: number;
    kind: "initial" | "supplemental";
    revision: number;
    files: Array<{
      id: string;
      originalFilename: string;
      contentType: string;
      sizeBytes: number;
      status: "initializing" | "uploading" | "stored" | "failed" | "cancelled" | "deleted";
      uploadedParts: number;
      partCount: number;
      failureCode: string;
      createdAt: string;
      storedAt: string | null;
    }>;
  };
  submittedPackages: Array<{
    id: string;
    version: number;
    kind: "initial" | "supplemental";
    submittedAt: string;
    fileCount: number;
    totalBytes: number;
  }>;
};
```

## Storage and schema

`ensureIntakeDocumentSchema()` runs before every document state/mutation entry and applies additive `CREATE ... IF NOT EXISTS` DDL through a version ledger. This makes the runtime safe even when Drizzle generation was not run for the release.

R2 object keys are random opaque values and contain no original filename, account, case, package, or version identifier. The original filename stays in D1. Objects are private.

## Production R2 configuration

Direct upload is a release requirement. Configure the `BUCKET` R2 binding and all four settings below against the same private R2 bucket in the EU jurisdiction:

- deployment variables: `INTAKE_R2_ACCOUNT_ID`, `INTAKE_R2_BUCKET_NAME`
- Worker secrets: `INTAKE_R2_S3_ACCESS_KEY_ID`, `INTAKE_R2_S3_SECRET_ACCESS_KEY`

Create a dedicated R2 S3 API credential with Object Read & Write access scoped only to this intake bucket. Never substitute a Cloudflare management API token, account API token, or global API key. Do not place either S3 credential in source code, `wrangler.jsonc` variables, logs, or client responses. Missing or malformed settings fail closed with stable `UPLOAD_CONFIGURATION_UNAVAILABLE`; production has no Worker-relay fallback.

The bucket CORS policy must allow only deployed application origins. The production entry is:

```json
[
  {
    "AllowedOrigins": ["https://azylgo.pl"],
    "AllowedMethods": ["PUT"],
    "AllowedHeaders": [
      "Content-Type",
      "If-None-Match",
      "x-amz-meta-upload"
    ],
    "ExposeHeaders": ["ETag"],
    "MaxAgeSeconds": 900
  }
]
```

Add explicit preview or staging origins only when that environment is intentionally enabled. The application CSP `connect-src` must allow exactly `https://<account-id>.eu.r2.cloudflarestorage.com`. Do not enable a public bucket URL.

Configure an R2 lifecycle rule to abort incomplete multipart uploads after 24 hours. Keep the binding on the EU-jurisdiction bucket, and apply the deployment hard gates for Regional Services/Data Localization Suite, Customer Metadata Boundary, and disabled `workers.dev` before production traffic. Signed URLs remain valid until their 15-minute expiry; exact-key signing plus `If-None-Match: *` prevents a completed single object from being overwritten through replay.
