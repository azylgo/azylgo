import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { createDossierDocumentDownloadRoute } from "../app/api/v2/me/dossier/documents/[documentId]/download/route.ts";
import { createProfessionalDocumentDownloadRoute } from "../app/api/v2/work/dossiers/[dossierId]/documents/[documentId]/download/route.ts";
import { createProfessionalDocumentPagePreviewRoute } from "../app/api/v2/work/dossiers/[dossierId]/documents/[documentId]/pages/[pageId]/preview/route.ts";
import { DossierError } from "../db/dossier/errors.ts";
import { AZYLGO_LOCALE_VALUES } from "../lib/azylgo-locale.ts";
import { cabinetMessages } from "../shared/i18n/cabinet.ts";

const digest = "a".repeat(64);
const manifestDigest = "b".repeat(64);
const dossierId = "dossier_12345678901234567890";
const documentId = "doc_12345678901234567890";
const documentVersionId = "docv_12345678901234567890";
const key = `normalized/${dossierId}/${documentVersionId}/job_12345678/run_12345678/${digest}.pdf`;
const bytes = new TextEncoder().encode("%PDF-1.7\n% AzylGo\n%%EOF\n");

function fixture(overrides = {}) {
  let accessed;
  let getCalls = 0;
  const row = overrides.row === undefined ? {
    document_version_id: documentVersionId,
    manifest_sha256: manifestDigest,
    normalized_pdf_key: key,
    normalized_pdf_sha256: digest,
  } : overrides.row;
  const metadata = {
    sha256: digest,
    sizeBytes: String(bytes.byteLength),
    schemaVersion: "normalized-pdf-v1",
    documentVersionId,
    manifestSha256: manifestDigest,
    ...(overrides.metadata ?? {}),
  };
  const db = {
    prepare() {
      return {
        bind(receivedDocumentId, receivedDossierId) {
          assert.equal(receivedDocumentId, documentId);
          assert.equal(receivedDossierId, dossierId);
          return { first: async () => row };
        },
      };
    },
  };
  const GET = createDossierDocumentDownloadRoute({
    dossierDb: () => db,
    requireApplicantSession: async () => ({
      user: { id: "auth_12345678901234567890", email: "owner@example.test" },
      principal: {
        kind: "account",
        id: "account_12345678901234567890",
        authUserId: "auth_12345678901234567890",
        emailVerified: true,
      },
    }),
    ensureApplicantDossier: async () => ({ id: dossierId }),
    recordContentAccess: async (input) => { accessed = input; },
    dossierDerivativeBucket: () => ({
      async head(receivedKey) {
        assert.equal(receivedKey, key);
        return overrides.head === null ? null : {
          key,
          size: bytes.byteLength,
          httpMetadata: { contentType: "application/pdf" },
          customMetadata: metadata,
        };
      },
      async get(receivedKey, options) {
        getCalls += 1;
        assert.equal(receivedKey, key);
        const range = options?.range;
        const selected = range
          ? bytes.slice(range.offset, range.offset + range.length)
          : bytes;
        return {
          key,
          size: bytes.byteLength,
          body: new Blob([selected]).stream(),
          httpMetadata: { contentType: "application/pdf" },
          customMetadata: metadata,
        };
      },
    }),
  });
  return { GET, accessed: () => accessed, getCalls: () => getCalls };
}

function context(value = documentId) {
  return { params: Promise.resolve({ documentId: value }) };
}

test("an owned confirmed document downloads only its integrity-bound normalized PDF", async () => {
  const state = fixture();
  const response = await state.GET(
    new Request(`https://azylgo.pl/api/v2/me/dossier/documents/${documentId}/download`),
    context(),
  );
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "application/pdf");
  assert.equal(response.headers.get("content-disposition"), "attachment; filename=\"azylgo-document.pdf\"");
  assert.equal(response.headers.get("cache-control"), "private, no-store, max-age=0");
  assert.equal(response.headers.get("etag"), `"sha256-${digest}"`);
  assert.deepEqual(new Uint8Array(await response.arrayBuffer()), bytes);
  assert.equal(state.getCalls(), 1);
  assert.equal(state.accessed().resourceKind, "document");
  assert.equal(state.accessed().resourceId, documentId);
  assert.equal(state.accessed().accessKind, "download");
});

test("document PDFs support one bounded range and reject missing or tampered artifacts", async () => {
  const ranged = fixture();
  const rangedResponse = await ranged.GET(
    new Request(`https://azylgo.pl/api/v2/me/dossier/documents/${documentId}/download`, {
      headers: { range: "bytes=0-7" },
    }),
    context(),
  );
  assert.equal(rangedResponse.status, 206);
  assert.equal(rangedResponse.headers.get("content-range"), `bytes 0-7/${bytes.byteLength}`);
  assert.equal((await rangedResponse.arrayBuffer()).byteLength, 8);

  const missing = fixture({ row: null });
  assert.equal((await missing.GET(
    new Request(`https://azylgo.pl/api/v2/me/dossier/documents/${documentId}/download`),
    context(),
  )).status, 404);
  assert.equal(missing.getCalls(), 0);

  const tampered = fixture({ metadata: { sha256: "f".repeat(64) } });
  assert.equal((await tampered.GET(
    new Request(`https://azylgo.pl/api/v2/me/dossier/documents/${documentId}/download`),
    context(),
  )).status, 503);
  assert.equal(tampered.getCalls(), 0);
  assert.equal(tampered.accessed(), undefined);
});

test("the document viewer uses immutable page previews and translated PDF actions", async () => {
  const source = await readFile(
    new URL("../app/konto/documents/DocumentViewerScreen.tsx", import.meta.url),
    "utf8",
  );
  assert.match(source, /preview\?versionId=/);
  assert.match(source, /\/download/);
  assert.match(source, /normalizedPdfReady/);
  for (const locale of AZYLGO_LOCALE_VALUES) {
    const label = cabinetMessages(locale).actions.downloadDocument;
    assert.equal(typeof label, "string");
    assert.ok(label.trim().length >= 4, `${locale} must translate downloadDocument`);
  }
});

test("an authorized professional can preview the exact page version and download the confirmed PDF", async () => {
  const pageId = "page_12345678901234567890";
  const pageVersionId = "pagev_12345678901234567890";
  const pageKey = "dossier-page-renders/job_12345678901234567890.jpg";
  const pageBytes = Uint8Array.from([255, 216, 255, 224, 255, 217]);
  const authorityCalls = [];
  const accesses = [];
  const principal = {
    kind: "staff",
    id: "staff_12345678901234567890",
    capabilities: new Set(["dossier.read"]),
  };
  const authority = {
    principal,
    dossier: { id: dossierId, revision: 4 },
    capability: "dossier.read",
    purposeKey: "professional_workspace",
    assignmentId: "assignment_12345678901234567890",
  };
  let query = 0;
  const db = {
    prepare() {
      query += 1;
      if (query === 1) {
        return {
          bind(receivedDocumentId, receivedDossierId, receivedPageId, receivedVersionId) {
            assert.deepEqual(
              [receivedDocumentId, receivedDossierId, receivedPageId, receivedVersionId],
              [documentId, dossierId, pageId, pageVersionId],
            );
            return { first: async () => ({
              id: pageVersionId,
              version: 1,
              render_storage_key: pageKey,
              render_sha256: digest,
            }) };
          },
        };
      }
      return {
        bind(receivedDocumentId, receivedDossierId) {
          assert.deepEqual([receivedDocumentId, receivedDossierId], [documentId, dossierId]);
          return { first: async () => ({
            document_version_id: documentVersionId,
            manifest_sha256: manifestDigest,
            normalized_pdf_key: key,
            normalized_pdf_sha256: digest,
          }) };
        },
      };
    },
  };
  const bucket = {
    async head(receivedKey) {
      assert.equal(receivedKey, key);
      return {
        key,
        size: bytes.byteLength,
        httpMetadata: { contentType: "application/pdf" },
        customMetadata: {
          sha256: digest,
          sizeBytes: String(bytes.byteLength),
          schemaVersion: "normalized-pdf-v1",
          documentVersionId,
          manifestSha256: manifestDigest,
        },
      };
    },
    async get(receivedKey) {
      if (receivedKey === pageKey) {
        return {
          key: pageKey,
          size: pageBytes.byteLength,
          body: new Blob([pageBytes]).stream(),
          httpMetadata: { contentType: "image/jpeg" },
          customMetadata: { sha256: digest, sizeBytes: String(pageBytes.byteLength) },
        };
      }
      assert.equal(receivedKey, key);
      return {
        key,
        size: bytes.byteLength,
        body: new Blob([bytes]).stream(),
        httpMetadata: { contentType: "application/pdf" },
        customMetadata: { sha256: digest },
      };
    },
  };
  const dependencies = {
    dossierDb: () => db,
    requireWorkPrincipal: async () => principal,
    requireStaffDossierAuthority: async (input) => {
      authorityCalls.push(input);
      return authority;
    },
    recordContentAccess: async (input) => { accesses.push(input); },
    dossierDerivativeBucket: () => bucket,
  };
  const preview = createProfessionalDocumentPagePreviewRoute(dependencies);
  const previewResponse = await preview(
    new Request(`https://azylgo.pl/api/v2/work/dossiers/${dossierId}/documents/${documentId}/pages/${pageId}/preview?versionId=${pageVersionId}`),
    { params: Promise.resolve({ dossierId, documentId, pageId }) },
  );
  assert.equal(previewResponse.status, 200);
  assert.deepEqual(new Uint8Array(await previewResponse.arrayBuffer()), pageBytes);

  const download = createProfessionalDocumentDownloadRoute(dependencies);
  const downloadResponse = await download(
    new Request(`https://azylgo.pl/api/v2/work/dossiers/${dossierId}/documents/${documentId}/download`),
    { params: Promise.resolve({ dossierId, documentId }) },
  );
  assert.equal(downloadResponse.status, 200);
  assert.deepEqual(new Uint8Array(await downloadResponse.arrayBuffer()), bytes);
  assert.equal(authorityCalls.length, 2);
  assert.ok(authorityCalls.every((call) => call.resourceKind === "document"
    && call.resourceId === documentId && call.action === "read"));
  assert.deepEqual(accesses.map((entry) => entry.accessKind), ["preview", "download"]);
  assert.ok(accesses.every((entry) => entry.authority === authority));
});

test("professional document bytes stay unavailable when current authority is denied", async () => {
  let bucketReads = 0;
  const denied = {
    dossierDb: () => ({ prepare: () => { throw new Error("database must not be read"); } }),
    requireWorkPrincipal: async () => ({
      kind: "staff",
      id: "staff_12345678901234567890",
      capabilities: new Set(["dossier.read"]),
    }),
    requireStaffDossierAuthority: async () => {
      throw new DossierError("FORBIDDEN", "No current document authority.", 403);
    },
    recordContentAccess: async () => { throw new Error("access must not be recorded"); },
    dossierDerivativeBucket: () => ({
      async get() { bucketReads += 1; },
      async head() { bucketReads += 1; },
    }),
  };
  const preview = createProfessionalDocumentPagePreviewRoute(denied);
  const response = await preview(
    new Request(`https://azylgo.pl/api/v2/work/dossiers/${dossierId}/documents/${documentId}/pages/page_12345678901234567890/preview?versionId=pagev_12345678901234567890`),
    { params: Promise.resolve({
      dossierId,
      documentId,
      pageId: "page_12345678901234567890",
    }) },
  );
  assert.equal(response.status, 403);
  assert.equal(bucketReads, 0);
});
