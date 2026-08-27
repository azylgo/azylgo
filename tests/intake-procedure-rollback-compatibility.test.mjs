import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

async function loadPolicy() {
  const source = await readFile(
    new URL("../lib/intake-procedure-compatibility.ts", import.meta.url),
    "utf8",
  );
  const output = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  return import("data:text/javascript;base64," + Buffer.from(output).toString("base64"));
}

test("procedure axis survives a rollback to the pre-axis Worker", async () => {
  const { resolveVersionedProcedureStatus } = await loadPolicy();

  assert.equal(resolveVersionedProcedureStatus({
    version: 1,
    protectionAccepted: "yes",
    procedureStatus: "yes",
    procedureStatusVersion: 1,
  }), "yes", "migration backfill is authoritative at its row version");

  assert.equal(resolveVersionedProcedureStatus({
    version: 2,
    protectionAccepted: null,
    procedureStatus: "unknown",
    procedureStatusVersion: 2,
  }), "unknown", "the new Worker can preserve an explicit unknown answer");

  assert.equal(resolveVersionedProcedureStatus({
    version: 3,
    protectionAccepted: "no",
    procedureStatus: "unknown",
    procedureStatusVersion: 2,
  }), "no", "a later write by the rolled-back Worker wins by row version");

  assert.equal(resolveVersionedProcedureStatus({
    version: 4,
    protectionAccepted: "yes",
    procedureStatus: "yes",
    procedureStatusVersion: 4,
  }), "yes", "the new Worker restores dual-write authority on the next save");
});

test("runtime writes the procedure marker on every row-version change", async () => {
  const source = await readFile(new URL("../db/intake-r1.ts", import.meta.url), "utf8");
  assert.match(
    source,
    /SET procedure_status_version = version[\s\S]*?procedure_status IS protection_accepted/,
  );
  assert.ok(source.includes("procedure_status_version = ?, return_decision"));
  assert.ok(source.includes("current_step = 'documents', version = ?,\n      procedure_status_version = ?"));
  assert.ok(source.includes("procedure_status_version = ?,\n      version = ?, last_mutation_id"));
  assert.ok(source.includes("procedure_status, procedure_status_version,\n    return_decision"));
  assert.match(source, /resolveVersionedProcedureStatus/);
});
