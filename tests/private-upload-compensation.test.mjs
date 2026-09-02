import assert from "node:assert/strict";
import test from "node:test";

import { compensatePrivateUpload } from "../lib/private-upload-compensation.ts";

test("a committed upload is retained when response-state loading fails", async () => {
  let deleted = false;
  const outcome = await compensatePrivateUpload(
    async () => "registered",
    async () => { deleted = true; },
  );
  assert.equal(outcome, "retained");
  assert.equal(deleted, false);
});

test("an ambiguous registration response retains the object until D1 can prove absence", async () => {
  let deleted = false;
  const outcome = await compensatePrivateUpload(
    async () => { throw new Error("ambiguous D1 response"); },
    async () => { deleted = true; },
  );
  assert.equal(outcome, "retained");
  assert.equal(deleted, false);
});

test("a rejected registration deletes the object only after authoritative absence", async () => {
  let deleted = false;
  const outcome = await compensatePrivateUpload(
    async () => "absent",
    async () => { deleted = true; },
  );
  assert.equal(outcome, "deleted");
  assert.equal(deleted, true);
});
