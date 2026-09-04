import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { unzipSync, strFromU8 } from "fflate";
import {
  createExportArchive,
  createPortablePdf,
  inspectByteStream,
  sha256Bytes,
} from "../lib/infra/export-artifacts.ts";

const font = new Uint8Array(await readFile(new URL("../public/legal-forms/fonts/DejaVuSans.ttf", import.meta.url)));

test("portable PDFs support multilingual text and are deterministic for fixed input", async () => {
  const input = {
    title: "AzylGo — тест — اختبار",
    body: "Zażółć gęślą jaźń.\nПривет.\nمرحبا.",
    languageTag: "pl",
    createdAt: "2026-08-31T12:00:00.000Z",
    fontBytes: font,
  };
  const first = await createPortablePdf(input);
  const second = await createPortablePdf(input);
  assert.equal(sha256Bytes(first), sha256Bytes(second));
  assert.ok(first.byteLength > 2_000);
  assert.equal(new TextDecoder("latin1").decode(first.slice(0, 5)), "%PDF-");
});

test("ZIP creation streams files in stable order and reports its actual hash", async () => {
  const alpha = new TextEncoder().encode("alpha");
  const beta = new TextEncoder().encode("beta");
  const { stream, completion } = createExportArchive([
    { path: "z/beta.txt", body: beta, expectedSize: beta.byteLength, expectedSha256: sha256Bytes(beta) },
    { path: "a/alpha.txt", body: alpha, expectedSize: alpha.byteLength, expectedSha256: sha256Bytes(alpha) },
  ]);
  const archive = new Uint8Array(await new Response(stream).arrayBuffer());
  const summary = await completion;
  assert.deepEqual(summary, { sizeBytes: archive.byteLength, sha256: sha256Bytes(archive) });
  const files = unzipSync(archive);
  assert.deepEqual(Object.keys(files), ["a/alpha.txt", "z/beta.txt"]);
  assert.equal(strFromU8(files["a/alpha.txt"]), "alpha");
});

test("stream inspection reports bytes and digest without buffering the consumer", async () => {
  const bytes = new TextEncoder().encode("streamed export");
  const inspected = inspectByteStream(new Blob([bytes]).stream());
  assert.deepEqual(new Uint8Array(await new Response(inspected.stream).arrayBuffer()), bytes);
  assert.deepEqual(await inspected.completion, {
    sizeBytes: bytes.byteLength,
    sha256: sha256Bytes(bytes),
  });
});

test("ZIP creation fails closed on source integrity mismatch", async () => {
  const bytes = new TextEncoder().encode("content");
  const { stream, completion } = createExportArchive([{
    path: "content.txt",
    body: bytes,
    expectedSize: bytes.byteLength,
    expectedSha256: "0".repeat(64),
  }]);
  await assert.rejects(() => new Response(stream).arrayBuffer(), /ARCHIVE_SOURCE_INTEGRITY_MISMATCH/);
  await assert.rejects(completion, /ARCHIVE_SOURCE_INTEGRITY_MISMATCH/);
});
