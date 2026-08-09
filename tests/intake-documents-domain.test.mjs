import assert from "node:assert/strict";
import test from "node:test";
import {
  INTAKE_DOCUMENT_MAX_BYTES,
  INTAKE_DOCUMENT_MAX_FILES_PER_PACKAGE,
  INTAKE_DOCUMENT_MAX_PARTS,
  INTAKE_DOCUMENT_MAX_PACKAGE_BYTES,
  INTAKE_DOCUMENT_PART_BYTES,
  INTAKE_DOCUMENT_REVIEW_TARGET_HOURS,
  INTAKE_DOCUMENT_SINGLE_PUT_MAX_BYTES,
  IntakeDocumentError,
  intakeDocumentContentTypesMatch,
  intakeDocumentPartCount,
  intakeDocumentPartSize,
  normalizeIntakeDocumentContentType,
  normalizeIntakeDocumentEtag,
  preferredIntakeDocumentTransport,
  safeIntakeDocumentFilename,
  sniffIntakeDocumentContentType,
  validateIntakeDocumentUploadMetadata,
} from "../lib/intake-documents.ts";
import {
  presignIntakeDocumentR2Put,
  resolveIntakeDocumentR2Config,
} from "../lib/intake-documents-r2.ts";
import {
  IntakeDocumentClientError,
  parseIntakeDocumentApiText,
  readIntakeDocumentApiResponse,
} from "../lib/intake-documents-client.ts";

test("package limits and the review target use the approved decimal values", () => {
  assert.deepEqual(
    [INTAKE_DOCUMENT_MAX_BYTES, INTAKE_DOCUMENT_MAX_FILES_PER_PACKAGE, INTAKE_DOCUMENT_MAX_PACKAGE_BYTES, INTAKE_DOCUMENT_REVIEW_TARGET_HOURS],
    [128_000_000, 100, 2_000_000_000, 24]);
});

test("metadata accepts the exact 128 MB boundary and rejects one byte more", () => {
  assert.deepEqual(validateIntakeDocumentUploadMetadata({
    originalFilename: "bundle.pdf",
    contentType: "application/pdf",
    sizeBytes: INTAKE_DOCUMENT_MAX_BYTES,
  }), {
    originalFilename: "bundle.pdf",
    contentType: "application/pdf",
    sizeBytes: 128_000_000,
  });
  assert.throws(
    () => validateIntakeDocumentUploadMetadata({
      originalFilename: "bundle.pdf",
      contentType: "application/pdf",
      sizeBytes: INTAKE_DOCUMENT_MAX_BYTES + 1,
    }),
    (error) => error instanceof IntakeDocumentError
      && error.code === "FILE_TOO_LARGE"
      && error.status === 413,
  );
});

test("content type normalization covers every release format", () => {
  const fixtures = [
    ["a.pdf", "application/pdf", "application/pdf"],
    ["a.jpg", "image/jpg", "image/jpeg"],
    ["a.png", "image/png", "image/png"],
    ["a.webp", "image/webp", "image/webp"],
    ["a.heic", "application/octet-stream", "image/heic"],
    ["a.heif", "", "image/heif"],
  ];
  for (const [name, declared, expected] of fixtures) {
    assert.equal(normalizeIntakeDocumentContentType(name, declared), expected);
  }
  assert.equal(normalizeIntakeDocumentContentType("malware.exe", "application/x-msdownload"), null);
  assert.equal(safeIntakeDocumentFilename(" ../passport/scan.pdf\u0000"), ".._passport_scan.pdf_");
});

test("magic-byte sniffing recognizes PDF, JPEG, PNG, WebP, HEIC, and HEIF", () => {
  const bytes = (values) => Uint8Array.from(values);
  const ascii = (value) => [...Buffer.from(value, "ascii")];
  assert.equal(sniffIntakeDocumentContentType(bytes(ascii("%PDF-1.7"))), "application/pdf");
  assert.equal(sniffIntakeDocumentContentType(bytes([0xff, 0xd8, 0xff, 0xe0])), "image/jpeg");
  assert.equal(sniffIntakeDocumentContentType(bytes([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  ])), "image/png");
  assert.equal(sniffIntakeDocumentContentType(bytes([
    ...ascii("RIFF"), 0, 0, 0, 0, ...ascii("WEBP"),
  ])), "image/webp");
  assert.equal(sniffIntakeDocumentContentType(bytes([
    0, 0, 0, 24, ...ascii("ftyp"), ...ascii("heic"), 0, 0, 0, 0,
  ])), "image/heic");
  assert.equal(sniffIntakeDocumentContentType(bytes([
    0, 0, 0, 24, ...ascii("ftyp"), ...ascii("mif1"), 0, 0, 0, 0,
  ])), "image/heif");
  assert.equal(sniffIntakeDocumentContentType(bytes(ascii("not-a-document"))), null);
  assert.equal(intakeDocumentContentTypesMatch("image/heic", "image/heif"), true);
});

test("multipart math uses 8 MiB parts and never exceeds sixteen parts", () => {
  assert.equal(INTAKE_DOCUMENT_PART_BYTES, 8 * 1024 * 1024);
  assert.equal(INTAKE_DOCUMENT_MAX_PARTS, 16);
  assert.equal(intakeDocumentPartCount(1), 1);
  assert.equal(intakeDocumentPartSize(1, 1), 1);
  assert.equal(intakeDocumentPartCount(INTAKE_DOCUMENT_MAX_BYTES), 16);
  assert.equal(intakeDocumentPartSize(INTAKE_DOCUMENT_MAX_BYTES, 16), 2_170_880);
  assert.equal(intakeDocumentPartCount(8 * 1024 * 1024 + 1), 2);
  assert.equal(intakeDocumentPartSize(8 * 1024 * 1024 + 1, 2), 1);
  assert.throws(() => intakeDocumentPartSize(1, 2), /Invalid upload part number/);
});

test("R2 part confirmations are normalized but malformed values are rejected", () => {
  assert.equal(
    normalizeIntakeDocumentEtag('W/"0123456789abcdef0123456789ABCDEF"'),
    "0123456789abcdef0123456789abcdef",
  );
  assert.throws(() => normalizeIntakeDocumentEtag("not-an-etag"), (error) => (
    error instanceof IntakeDocumentError && error.code === "BAD_REQUEST"
  ));
});

test("client parser converts a plain-text edge 413 into a typed error", async () => {
  await assert.rejects(
    () => readIntakeDocumentApiResponse(new Response("Payload Too Large", { status: 413 })),
    (error) => error instanceof IntakeDocumentClientError
      && error.code === "FILE_TOO_LARGE"
      && error.status === 413,
  );
  assert.throws(
    () => parseIntakeDocumentApiText("Payload Too Large", 413),
    (error) => error instanceof IntakeDocumentClientError
      && error.code === "FILE_TOO_LARGE",
  );
});

test("client parser accepts success, problem JSON, and the rolling-deploy envelope", () => {
  assert.deepEqual(
    parseIntakeDocumentApiText('{"ok":true,"data":{"phase":"waiting"}}', 200),
    { phase: "waiting" },
  );
  assert.throws(
    () => parseIntakeDocumentApiText(
      '{"type":"about:blank","title":"State conflict","status":409,"code":"STALE_STATE","retryable":true}',
      409,
    ),
    (error) => error instanceof IntakeDocumentClientError
      && error.code === "STALE_STATE"
      && error.retryable,
  );
  assert.throws(
    () => parseIntakeDocumentApiText(
      '{"ok":false,"error":{"code":"UPLOAD_EXPIRED","retryable":true}}',
      409,
    ),
    (error) => error instanceof IntakeDocumentClientError
      && error.code === "UPLOAD_EXPIRED"
      && error.retryable,
  );
  assert.throws(
    () => parseIntakeDocumentApiText(
      '{"status":409,"code":"BACKEND_INTERNAL_DETAIL","retryable":false}',
      409,
    ),
    (error) => error instanceof IntakeDocumentClientError
      && error.code === "BAD_RESPONSE",
  );
});

test("direct and XHR parser rejects oversized JSON before parsing it", () => {
  const oversized = JSON.stringify({ ok: true, data: { value: "x".repeat(65_536) } });
  assert.throws(
    () => parseIntakeDocumentApiText(oversized, 200),
    (error) => error instanceof IntakeDocumentClientError
      && error.code === "BAD_RESPONSE"
      && error.retryable,
  );
});

test("transport switches after the exact 16 MiB single-PUT boundary", () => {
  assert.equal(INTAKE_DOCUMENT_SINGLE_PUT_MAX_BYTES, 16 * 1024 * 1024);
  assert.equal(
    preferredIntakeDocumentTransport(INTAKE_DOCUMENT_SINGLE_PUT_MAX_BYTES, true),
    "direct_put",
  );
  assert.equal(
    preferredIntakeDocumentTransport(INTAKE_DOCUMENT_SINGLE_PUT_MAX_BYTES + 1, true),
    "direct_multipart",
  );
});

test("direct R2 configuration never falls back to a management API token", () => {
  assert.throws(
    () => resolveIntakeDocumentR2Config({ CLOUDFLARE_API_TOKEN: "management-token" }),
    (error) => error instanceof IntakeDocumentError
      && error.code === "UPLOAD_CONFIGURATION_UNAVAILABLE"
      && error.status === 503,
  );
});

test("SigV4 authorizes one exact R2 key and multipart operation for fifteen minutes", async () => {
  const config = resolveIntakeDocumentR2Config({
    INTAKE_R2_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
    INTAKE_R2_BUCKET_NAME: "azylgo-intake-eu",
    INTAKE_R2_S3_ACCESS_KEY_ID: "R2SCOPEDACCESSKEY",
    INTAKE_R2_S3_SECRET_ACCESS_KEY: "scoped-secret-value-for-test-only",
  });
  const input = {
    config,
    objectKey: "intake-r1/objects/0123456789abcdef0123456789abcdef",
    headers: { "content-type": "application/octet-stream" },
    query: { partNumber: "2", uploadId: "opaque-upload-id" },
    now: new Date("2026-08-09T10:11:12.000Z"),
  };
  const signed = await presignIntakeDocumentR2Put(input);
  const url = new URL(signed.url);
  assert.equal(url.origin, "https://0123456789abcdef0123456789abcdef.eu.r2.cloudflarestorage.com");
  assert.equal(url.pathname, "/azylgo-intake-eu/intake-r1/objects/0123456789abcdef0123456789abcdef");
  assert.equal(url.searchParams.get("partNumber"), "2");
  assert.equal(url.searchParams.get("uploadId"), "opaque-upload-id");
  assert.equal(url.searchParams.get("X-Amz-Expires"), "900");
  assert.equal(url.searchParams.get("X-Amz-SignedHeaders"), "content-type;host");
  assert.match(url.searchParams.get("X-Amz-Signature") ?? "", /^[a-f0-9]{64}$/);
  assert.equal(signed.expiresAt, "2026-08-09T10:26:12.000Z");
  assert.equal(signed.headers["content-type"], "application/octet-stream");
  assert.doesNotMatch(signed.url, /scoped-secret-value/);

  const directPut = await presignIntakeDocumentR2Put({
    config,
    objectKey: input.objectKey,
    headers: {
      "content-type": "application/pdf",
      "if-none-match": "*",
      "x-amz-meta-upload": "opaque-file-id",
    },
    now: input.now,
  });
  const directPutUrl = new URL(directPut.url);
  assert.equal(
    directPutUrl.searchParams.get("X-Amz-SignedHeaders"),
    "content-type;host;if-none-match;x-amz-meta-upload",
  );
  assert.equal(directPut.headers["if-none-match"], "*");
  assert.equal(directPut.headers["x-amz-meta-upload"], "opaque-file-id");

  const otherKey = await presignIntakeDocumentR2Put({
    ...input,
    objectKey: "intake-r1/objects/fedcba9876543210fedcba9876543210",
  });
  assert.notEqual(
    new URL(otherKey.url).searchParams.get("X-Amz-Signature"),
    url.searchParams.get("X-Amz-Signature"),
  );
});

test("SigV4 uses only the explicitly selected default R2 endpoint", async () => {
  const config = resolveIntakeDocumentR2Config({
    INTAKE_R2_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
    INTAKE_R2_BUCKET_NAME: "azylgo-documents",
    INTAKE_R2_S3_ACCESS_KEY_ID: "R2SCOPEDACCESSKEY",
    INTAKE_R2_S3_SECRET_ACCESS_KEY: "scoped-secret-value-for-test-only",
    INTAKE_R2_JURISDICTION: "default",
  });
  const signed = await presignIntakeDocumentR2Put({
    config,
    objectKey: "intake-r1/objects/0123456789abcdef0123456789abcdef",
    now: new Date("2026-08-09T10:11:12.000Z"),
  });
  assert.equal(
    new URL(signed.url).origin,
    "https://0123456789abcdef0123456789abcdef.r2.cloudflarestorage.com",
  );
  assert.equal(config.jurisdiction, "default");
});

test("direct R2 rejects unknown jurisdiction labels", () => {
  assert.throws(
    () => resolveIntakeDocumentR2Config({
      INTAKE_R2_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
      INTAKE_R2_BUCKET_NAME: "azylgo-documents",
      INTAKE_R2_S3_ACCESS_KEY_ID: "R2SCOPEDACCESSKEY",
      INTAKE_R2_S3_SECRET_ACCESS_KEY: "scoped-secret-value-for-test-only",
      INTAKE_R2_JURISDICTION: "wnam",
    }),
    (error) => error instanceof IntakeDocumentError
      && error.code === "UPLOAD_CONFIGURATION_UNAVAILABLE"
      && error.status === 503,
  );
});
