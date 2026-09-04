import assert from "node:assert/strict";
import test from "node:test";
import { exportDownloadName, parseSingleByteRange } from "../lib/server/http/export-download.ts";

test("export downloads accept one bounded HTTP byte range", () => {
  assert.equal(parseSingleByteRange(null, 100), undefined);
  assert.deepEqual(parseSingleByteRange("bytes=10-19", 100), { offset: 10, length: 10 });
  assert.deepEqual(parseSingleByteRange("bytes=90-", 100), { offset: 90, length: 10 });
  assert.deepEqual(parseSingleByteRange("bytes=-15", 100), { offset: 85, length: 15 });
  assert.deepEqual(parseSingleByteRange("bytes=95-200", 100), { offset: 95, length: 5 });
  assert.throws(() => parseSingleByteRange("bytes=100-101", 100), /outside the export/);
  assert.throws(() => parseSingleByteRange("bytes=0-1,4-5", 100), /invalid/);
});

test("download names are fixed by export kind and never derived from dossier data", () => {
  assert.equal(exportDownloadName("case_bundle"), "azylgo-case-bundle.zip");
  assert.equal(exportDownloadName("draft_pdf"), "azylgo-draft.pdf");
  assert.throws(() => exportDownloadName("../../secret"), /invalid/);
});

