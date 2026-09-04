import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { createDossierPagePreviewRoute } from "../app/api/v2/me/dossier/pages/[pageId]/preview/route.ts";

const digest = "a".repeat(64);
const bytes = Uint8Array.from([255, 216, 255, 224, 1, 2, 3, 255, 217]);

function fixture(overrides = {}) {
  let accessed;
  let bindings;
  let bucketReads = 0;
  const row = overrides.row === undefined ? {
    id: "pagev_12345678901234567890",
    version: 2,
    render_storage_key: "dossier-page-renders/job_12345678901234567890.jpg",
    render_sha256: digest,
  } : overrides.row;
  const db = {
    prepare() {
      return {
        bind(pageId, dossierId, requestedVersionId, repeatedVersionId, latestGuard) {
          assert.equal(pageId, "page_12345678901234567890");
          assert.equal(dossierId, "dossier_12345678901234567890");
          bindings = { requestedVersionId, repeatedVersionId, latestGuard };
          return { first: async () => row };
        },
      };
    },
  };
  const GET = createDossierPagePreviewRoute({
    dossierDb: () => db,
    requireApplicantSession: async () => ({
      user: { id: "auth_12345678901234567890", email: "owner@example.test" },
      principal: { kind: "account", id: "account_12345678901234567890", authUserId: "auth_12345678901234567890", emailVerified: true },
    }),
    ensureApplicantDossier: async () => ({ id: "dossier_12345678901234567890" }),
    recordContentAccess: async (input) => { accessed = input; },
    dossierDerivativeBucket: () => ({
      async get(key) {
        bucketReads += 1;
        assert.equal(key, "dossier-page-renders/job_12345678901234567890.jpg");
        return overrides.object ?? {
          size: bytes.byteLength,
          body: new Blob([bytes]).stream(),
          httpMetadata: { contentType: "image/jpeg" },
          customMetadata: { sha256: digest, sizeBytes: String(bytes.byteLength) },
        };
      },
    }),
  });
  return { GET, accessed: () => accessed, bindings: () => bindings, bucketReads: () => bucketReads };
}

function context(pageId = "page_12345678901234567890") {
  return { params: Promise.resolve({ pageId }) };
}

test("owned page preview streams only the integrity-bound latest derivative", async () => {
  const state = fixture();
  const response = await state.GET(
    new Request("https://azylgo.pl/api/v2/me/dossier/pages/page_12345678901234567890/preview?v=2"),
    context(),
  );
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "image/jpeg");
  assert.equal(response.headers.get("cache-control"), "private, no-store, max-age=0");
  assert.equal(response.headers.get("cross-origin-resource-policy"), "same-origin");
  assert.equal(response.headers.get("etag"), `"sha256-${digest}"`);
  assert.deepEqual(new Uint8Array(await response.arrayBuffer()), bytes);
  assert.equal(state.bucketReads(), 1);
  assert.deepEqual(state.bindings(), {
    requestedVersionId: null,
    repeatedVersionId: null,
    latestGuard: null,
  });
  assert.equal(state.accessed().resourceKind, "page");
  assert.equal(state.accessed().resourceId, "page_12345678901234567890");
});

test("document viewers can request the immutable page version in their manifest", async () => {
  const state = fixture();
  const pageVersionId = "pagev_12345678901234567890";
  const response = await state.GET(
    new Request(`https://azylgo.pl/api/v2/me/dossier/pages/page_12345678901234567890/preview?versionId=${pageVersionId}`),
    context(),
  );
  assert.equal(response.status, 200);
  assert.deepEqual(state.bindings(), {
    requestedVersionId: pageVersionId,
    repeatedVersionId: pageVersionId,
    latestGuard: pageVersionId,
  });
});

test("missing or integrity-mismatched page previews fail without leaking storage", async () => {
  const missing = fixture({ row: null });
  const missingResponse = await missing.GET(
    new Request("https://azylgo.pl/api/v2/me/dossier/pages/page_12345678901234567890/preview"),
    context(),
  );
  assert.equal(missingResponse.status, 404);
  assert.equal(missing.bucketReads(), 0);

  const tampered = fixture({
    object: {
      size: bytes.byteLength,
      body: new Blob([bytes]).stream(),
      httpMetadata: { contentType: "image/jpeg" },
      customMetadata: { sha256: "f".repeat(64), sizeBytes: String(bytes.byteLength) },
    },
  });
  const tamperedResponse = await tampered.GET(
    new Request("https://azylgo.pl/api/v2/me/dossier/pages/page_12345678901234567890/preview"),
    context(),
  );
  assert.equal(tamperedResponse.status, 503);
  assert.equal(tampered.accessed(), undefined);
});

test("core topology binds the private derivative bucket used by page previews", async () => {
  const [configSource, screen] = await Promise.all([
    readFile(new URL("../wrangler.jsonc", import.meta.url), "utf8"),
    readFile(new URL("../app/konto/documents/DocumentStudioScreen.tsx", import.meta.url), "utf8"),
  ]);
  const config = JSON.parse(configSource);
  assert.equal(config.r2_buckets.some((binding) => binding.binding === "DERIVATIVES"
    && binding.bucket_name === "azylgo-derivatives-eu"
    && binding.jurisdiction === "eu"), true);
  assert.match(screen, /\/preview\?v=/);
  assert.match(screen, /cabinetGet<StudioSession>/);
  assert.match(screen, /action: "confirm"/);
});
