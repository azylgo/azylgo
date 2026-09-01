import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { IdempotencyStore } from "../private-ai/runtime/src/idempotency-store.mjs";
import { GcsGenerationCasMetadataBackend } from "../private-ai/runtime/src/metadata-backend.mjs";

const BUCKET = "azylgo-private-ai-state-eu-test";
const TOKEN = "synthetic-gcp-access-token-1234567890";

function json(value, status = 200) {
  return new Response(value === null ? null : JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function gcsFixture() {
  const objects = new Map();
  const calls = [];
  let nextGeneration = 1000n;
  const fetchImpl = async (rawUrl, init = {}) => {
    const url = new URL(rawUrl);
    const method = init.method || "GET";
    assert.equal(init.redirect, "error");
    assert.equal(init.headers.authorization, `Bearer ${TOKEN}`);
    calls.push({ method, path: url.pathname, query: Object.fromEntries(url.searchParams) });
    const uploadPath = `/upload/storage/v1/b/${BUCKET}/o`;
    const listPath = `/storage/v1/b/${BUCKET}/o`;
    if (url.pathname === uploadPath && method === "POST") {
      const name = url.searchParams.get("name");
      const expected = url.searchParams.get("ifGenerationMatch");
      const current = objects.get(name);
      if ((expected === "0" && current) || (expected !== "0" && current?.generation !== expected)) {
        return json({ error: { code: 412 } }, 412);
      }
      const text = String(init.body);
      const generation = String(nextGeneration++);
      objects.set(name, { text, generation });
      return json({ name, generation, size: String(Buffer.byteLength(text, "utf8")) });
    }
    if (url.pathname === listPath && method === "GET") {
      const prefix = url.searchParams.get("prefix") || "";
      const items = [...objects.entries()]
        .filter(([name]) => name.startsWith(prefix))
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([name, item]) => ({
          name,
          generation: item.generation,
          size: String(Buffer.byteLength(item.text, "utf8")),
        }));
      return json(items.length ? { items } : {});
    }
    if (url.pathname.startsWith(listPath + "/")) {
      const name = decodeURIComponent(url.pathname.slice((listPath + "/").length));
      const current = objects.get(name);
      if (!current) return json({ error: { code: 404 } }, 404);
      const expected = url.searchParams.get("ifGenerationMatch");
      if (expected && expected !== current.generation) return json({ error: { code: 412 } }, 412);
      if (method === "DELETE") {
        objects.delete(name);
        return new Response(null, { status: 204 });
      }
      if (url.searchParams.get("alt") === "media") {
        return new Response(current.text, { status: 200, headers: { "content-type": "application/json" } });
      }
      return json({
        name,
        generation: current.generation,
        size: String(Buffer.byteLength(current.text, "utf8")),
      });
    }
    throw new Error(`Unexpected GCS request: ${method} ${url.pathname}`);
  };
  const createBackend = () => new GcsGenerationCasMetadataBackend({
    bucket: BUCKET,
    fetchImpl,
    tokenProvider: { getToken: async () => TOKEN },
  });
  return { calls, createBackend, objects };
}

test("GCS metadata adapter uses create-only and exact generation preconditions", async () => {
  const fixture = gcsFixture();
  const backend = fixture.createBackend();
  const key = `records/${"a".repeat(64)}.json`;
  const created = await backend.create(key, { status: "accepted" });
  assert.equal(created.generation, "1000");
  assert.deepEqual((await backend.read(key, "CORRUPT")).value, { status: "accepted" });
  const updated = await backend.replace(key, created.generation, { status: "processing" });
  assert.equal(updated.generation, "1001");
  await assert.rejects(
    backend.replace(key, created.generation, { status: "failed" }),
    { code: "METADATA_CAS_CONFLICT" },
  );
  await assert.rejects(
    backend.create(key, { status: "duplicate" }),
    { code: "METADATA_CAS_CONFLICT" },
  );
  assert.equal((await backend.list("records/", "CORRUPT")).length, 1);
  assert.equal(await backend.delete(key, updated.generation), true);
  assert.equal(await backend.read(key, "CORRUPT"), null);
  const mutations = fixture.calls.filter(({ method }) => method === "POST" || method === "DELETE");
  assert.equal(mutations[0].query.ifGenerationMatch, "0");
  assert.equal(mutations[1].query.ifGenerationMatch, "1000");
  assert.equal(mutations.at(-1).query.ifGenerationMatch, "1001");
  assert.equal(JSON.stringify({ created, updated }).includes(TOKEN), false);
});

test("two runtime instances share durable metadata without sharing plaintext scratch", async (t) => {
  const fixture = gcsFixture();
  const root = await mkdtemp(join(tmpdir(), "azylgo-gcs-cas-runtime-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const left = new IdempotencyStore({
    metadataBackend: fixture.createBackend(),
    scratchDirectory: join(root, "left"),
  });
  const right = new IdempotencyStore({
    metadataBackend: fixture.createBackend(),
    scratchDirectory: join(root, "right"),
  });
  await Promise.all([left.initialize(), right.initialize()]);
  const request = {
    schemaVersion: "azylgo.private-ai.job.v1",
    jobId: "job_gcs_generation_0123456789",
    attemptId: "attempt_gcs_generation_012345",
    operation: "extract-facts",
    manifestId: "private-ai-production-test",
    inputRef: "private://job-input/job_gcs_generation_0123456789",
    inputDigest: `sha256:${"1".repeat(64)}`,
    idempotencyKey: "synthetic-secret-idempotency-key-gcs-123456",
  };
  assert.equal((await left.claim(request)).replay, false);
  assert.equal((await right.claim(request)).replay, true);
  const transitions = await Promise.allSettled([
    left.update(request.jobId, request.attemptId, ["accepted"], { status: "processing" }),
    right.update(request.jobId, request.attemptId, ["accepted"], { status: "processing" }),
  ]);
  assert.equal(transitions.filter(({ status }) => status === "fulfilled").length, 1);
  assert.equal(transitions.filter(({ status, reason }) => status === "rejected"
    && ["METADATA_CAS_CONFLICT", "JOB_STATE_CONFLICT", "JOB_LEASE_LOST"].includes(reason?.code)).length, 1);
  const persisted = [...fixture.objects.values()].map(({ text }) => text).join("\n");
  assert.equal(persisted.includes(request.idempotencyKey), false);
  assert.equal(persisted.includes("private://job-input"), false);
});

test("an active cross-instance lease blocks takeover until expiry, then CAS transfers ownership once", async (t) => {
  const fixture = gcsFixture();
  const root = await mkdtemp(join(tmpdir(), "azylgo-gcs-lease-runtime-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  let nowMs = Date.parse("2026-09-01T12:00:00.000Z");
  const common = {
    leaseTtlMs: 30_000,
    now: () => new Date(nowMs),
  };
  const left = new IdempotencyStore({
    ...common,
    instanceId: "a".repeat(64),
    metadataBackend: fixture.createBackend(),
    scratchDirectory: join(root, "left"),
  });
  const right = new IdempotencyStore({
    ...common,
    instanceId: "b".repeat(64),
    metadataBackend: fixture.createBackend(),
    scratchDirectory: join(root, "right"),
  });
  await Promise.all([left.initialize(), right.initialize()]);
  const request = {
    schemaVersion: "azylgo.private-ai.job.v1",
    jobId: "job_gcs_lease_012345678901234",
    attemptId: "attempt_gcs_lease_0123456789",
    operation: "extract-facts",
    manifestId: "private-ai-production-test",
    inputRef: "private://job-input/job_gcs_lease_012345678901234",
    inputDigest: `sha256:${"2".repeat(64)}`,
    idempotencyKey: "synthetic-secret-idempotency-key-lease-12345",
  };
  assert.equal((await left.claim(request)).owned, true);
  await left.update(request.jobId, request.attemptId, ["accepted"], { status: "processing" });
  assert.equal((await right.claim(request)).owned, false);
  nowMs += 30_001;
  const reclaimed = await right.claim(request);
  assert.equal(reclaimed.owned, true);
  assert.equal(reclaimed.record.status, "accepted");
  await assert.rejects(
    left.update(request.jobId, request.attemptId, ["accepted", "processing"], { status: "failed" }),
    { code: "JOB_LEASE_LOST" },
  );
  assert.equal((await right.update(
    request.jobId,
    request.attemptId,
    ["accepted"],
    { status: "processing" },
  )).status, "processing");
});
