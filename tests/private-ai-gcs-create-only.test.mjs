import assert from "node:assert/strict";
import test from "node:test";

import {
  GcsCreateOnlyAlreadyExistsError,
  gcloudAccessToken,
  uploadGcsBytesCreateOnly,
  uploadGcsBytesCreateOnlyOrVerify,
} from "../private-ai/release/gcs-create-only.mjs";

const TOKEN = `opaque-${"x".repeat(32)}`;
const OBJECT = "gs://release-evidence/dir/child.json";

function successResponse(overrides = {}) {
  return {
    ok: true,
    status: 200,
    json: async () => ({ bucket: "release-evidence", name: "dir/child.json", generation: "42" }),
    ...overrides,
  };
}

async function rejection(operation) {
  try {
    await operation();
    assert.fail("expected rejection");
  } catch (error) {
    return error;
  }
}

test("direct GCS create-only upload sends exact bytes to the media endpoint and validates its receipt", async () => {
  const bytes = Buffer.from("{\"exact\":true}\n");
  const calls = [];
  const result = await uploadGcsBytesCreateOnly({
    bytes,
    object: OBJECT,
    accessTokenProvider: async () => TOKEN,
    fetchImpl: async (url, init) => {
      calls.push({ url: String(url), init: { ...init, headers: { ...init.headers } } });
      return successResponse();
    },
  });

  assert.deepEqual(result, {
    object: `${OBJECT}#42`,
    bucket: "release-evidence",
    name: "dir/child.json",
    generation: "42",
  });
  assert.equal(calls.length, 1);
  const call = calls[0];
  const url = new URL(call.url);
  assert.equal(url.origin, "https://storage.googleapis.com");
  assert.equal(url.pathname, "/upload/storage/v1/b/release-evidence/o");
  assert.equal(url.searchParams.get("uploadType"), "media");
  assert.equal(url.searchParams.get("ifGenerationMatch"), "0");
  assert.equal(url.searchParams.get("name"), "dir/child.json");
  assert.match(url.search, /(?:^|&)name=dir%2Fchild\.json(?:&|$)/u);
  assert.doesNotMatch(call.url, new RegExp(TOKEN, "u"));
  assert.equal(call.init.method, "POST");
  assert.equal(call.init.redirect, "error");
  assert.equal(call.init.headers.Authorization, `Bearer ${TOKEN}`);
  assert.equal(call.init.headers["Content-Type"], "application/json; charset=utf-8");
  assert.equal(call.init.body, bytes);
  assert.equal(call.init.signal instanceof AbortSignal, true);
});

test("invalid or generation-qualified GCS targets fail before token acquisition and network access", async () => {
  let tokenCalls = 0;
  let fetchCalls = 0;
  const invalid = [
    `${OBJECT}#1`,
    "gs://release-evidence/dir//child.json",
    "gs://release-evidence/dir/../child.json",
    "gs://release-evidence/dir/./child.json",
    "gs://release-evidence/dir/child.txt",
    "gs://release-evidence/dir/child.json?query=yes",
  ];
  for (const object of invalid) {
    await assert.rejects(uploadGcsBytesCreateOnly({
      bytes: Buffer.from("{}"),
      object,
      accessTokenProvider: async () => {
        tokenCalls += 1;
        return TOKEN;
      },
      fetchImpl: async () => {
        fetchCalls += 1;
        return successResponse();
      },
    }), /GCS_CREATE_ONLY_OBJECT_INVALID/u);
  }
  assert.equal(tokenCalls, 0);
  assert.equal(fetchCalls, 0);
});

test("only HTTP 412 becomes the typed already-exists result and failure bodies are never read", async () => {
  let bodyReads = 0;
  const response = (status) => ({
    ok: false,
    status,
    json: async () => {
      bodyReads += 1;
      throw new Error("server-secret-in-json");
    },
    text: async () => {
      bodyReads += 1;
      return "server-secret-in-text";
    },
  });
  const alreadyExists = await rejection(() => uploadGcsBytesCreateOnly({
    bytes: Buffer.from("{}"), object: OBJECT, accessTokenProvider: async () => TOKEN,
    fetchImpl: async () => response(412),
  }));
  assert.equal(alreadyExists instanceof GcsCreateOnlyAlreadyExistsError, true);
  assert.equal(alreadyExists.code, "GCS_CREATE_ONLY_ALREADY_EXISTS");
  assert.equal(alreadyExists.status, 412);

  const serverFailure = await rejection(() => uploadGcsBytesCreateOnly({
    bytes: Buffer.from("{}"), object: OBJECT, accessTokenProvider: async () => TOKEN,
    fetchImpl: async () => response(500),
  }));
  assert.equal(serverFailure instanceof GcsCreateOnlyAlreadyExistsError, false);
  assert.equal(serverFailure.message, "GCS_CREATE_ONLY_HTTP_500");
  assert.doesNotMatch(String(serverFailure), /server-secret|opaque-/u);
  assert.equal(bodyReads, 0);
});

test("token and transport failures are redacted and gcloud token acquisition is bounded", async () => {
  const plantedSecret = "planted-secret-that-must-not-escape";
  const tokenFailure = await rejection(() => uploadGcsBytesCreateOnly({
    bytes: Buffer.from("{}"), object: OBJECT,
    accessTokenProvider: async () => { throw new Error(plantedSecret); },
    fetchImpl: async () => successResponse(),
  }));
  assert.equal(tokenFailure.message, "GCS_ACCESS_TOKEN_UNAVAILABLE");
  assert.doesNotMatch(String(tokenFailure), new RegExp(plantedSecret, "u"));

  const fetchFailure = await rejection(() => uploadGcsBytesCreateOnly({
    bytes: Buffer.from("{}"), object: OBJECT, accessTokenProvider: async () => TOKEN,
    fetchImpl: async () => { throw new Error(plantedSecret); },
  }));
  assert.equal(fetchFailure.message, "GCS_CREATE_ONLY_TRANSPORT_FAILED");
  assert.doesNotMatch(String(fetchFailure), new RegExp(`${plantedSecret}|${TOKEN}`, "u"));

  let fetchCalled = false;
  await assert.rejects(uploadGcsBytesCreateOnly({
    bytes: Buffer.from("{}"), object: OBJECT, accessTokenProvider: async () => `${TOKEN}\nsecond-line`,
    fetchImpl: async () => {
      fetchCalled = true;
      return successResponse();
    },
  }), /GCS_ACCESS_TOKEN_INVALID/u);
  assert.equal(fetchCalled, false);

  let invocation;
  const token = gcloudAccessToken({
    timeoutMs: 1234,
    spawnImpl: (command, args, options) => {
      invocation = { command, args, options };
      return { status: 0, stdout: `${TOKEN}\r\n`, stderr: "" };
    },
  });
  assert.equal(token, TOKEN);
  assert.equal(invocation.command, "gcloud");
  assert.deepEqual(invocation.args, ["auth", "print-access-token", "--quiet"]);
  assert.equal(invocation.options.timeout, 1234);
  assert.equal(invocation.options.windowsHide, true);
  assert.throws(() => gcloudAccessToken({
    spawnImpl: () => ({ status: 1, stdout: "", stderr: plantedSecret }),
  }), (error) => error.message === "GCS_ACCESS_TOKEN_UNAVAILABLE" && !String(error).includes(plantedSecret));
});

test("one timeout bounds both response headers and success receipt parsing", async () => {
  const never = () => new Promise(() => {});
  const started = Date.now();
  await assert.rejects(uploadGcsBytesCreateOnly({
    bytes: Buffer.from("{}"), object: OBJECT, timeoutMs: 20,
    accessTokenProvider: async () => TOKEN,
    fetchImpl: never,
  }), /GCS_CREATE_ONLY_TIMEOUT/u);
  assert.ok(Date.now() - started < 1000);

  await assert.rejects(uploadGcsBytesCreateOnly({
    bytes: Buffer.from("{}"), object: OBJECT, timeoutMs: 20,
    accessTokenProvider: async () => TOKEN,
    fetchImpl: async () => successResponse({ json: never }),
  }), /GCS_CREATE_ONLY_TIMEOUT/u);
});

test("success receipts must match the exact bucket, object name, and numeric generation", async () => {
  for (const receipt of [
    { bucket: "wrong-bucket", name: "dir/child.json", generation: "42" },
    { bucket: "release-evidence", name: "other.json", generation: "42" },
    { bucket: "release-evidence", name: "dir/child.json", generation: "0" },
    { bucket: "release-evidence", name: "dir/child.json", generation: 42 },
  ]) {
    await assert.rejects(uploadGcsBytesCreateOnly({
      bytes: Buffer.from("{}"), object: OBJECT, accessTokenProvider: async () => TOKEN,
      fetchImpl: async () => successResponse({ json: async () => receipt }),
    }), /GCS_CREATE_ONLY_RECEIPT_INVALID/u);
  }
});

test("Phase B resumes a create-only 412 only after generation-pinned byte-identical readback", async () => {
  const bytes = Buffer.from("{\"exact\":true}\n");
  const calls = [];
  let tokenCalls = 0;
  const result = await uploadGcsBytesCreateOnlyOrVerify({
    bytes,
    object: OBJECT,
    accessTokenProvider: async () => {
      tokenCalls += 1;
      return TOKEN;
    },
    fetchImpl: async (url, init) => {
      const parsed = new URL(url);
      calls.push({ url: parsed, init: { ...init, headers: { ...init.headers } } });
      if (calls.length === 1) return { ok: false, status: 412 };
      if (calls.length === 2) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            bucket: "release-evidence",
            name: "dir/child.json",
            generation: "73",
            size: String(bytes.length),
          }),
        };
      }
      return {
        ok: true,
        status: 200,
        headers: { get: (name) => name === "content-length" ? String(bytes.length) : null },
        arrayBuffer: async () => bytes,
      };
    },
  });
  assert.deepEqual(result, {
    object: `${OBJECT}#73`,
    bucket: "release-evidence",
    name: "dir/child.json",
    generation: "73",
    resumed: true,
  });
  assert.equal(tokenCalls, 2);
  assert.equal(calls.length, 3);
  assert.equal(calls[0].url.pathname, "/upload/storage/v1/b/release-evidence/o");
  assert.equal(calls[1].url.pathname, "/storage/v1/b/release-evidence/o/dir%2Fchild.json");
  assert.equal(calls[1].url.searchParams.get("fields"), "bucket,name,generation,size");
  assert.equal(calls[2].url.searchParams.get("alt"), "media");
  assert.equal(calls[2].url.searchParams.get("generation"), "73");
  assert.equal(calls[2].url.searchParams.get("ifGenerationMatch"), "73");
  assert.equal(calls[1].init.redirect, "error");
  assert.equal(calls[2].init.redirect, "error");
  assert.doesNotMatch(calls.map((item) => item.url.href).join("\n"), new RegExp(TOKEN, "u"));
});

test("Phase B fails closed when a 412 object differs or cannot be generation-pinned", async () => {
  const expected = Buffer.from("{\"exact\":true}\n");
  async function run(existing, metadata = {}) {
    let call = 0;
    return uploadGcsBytesCreateOnlyOrVerify({
      bytes: expected,
      object: OBJECT,
      accessTokenProvider: async () => TOKEN,
      fetchImpl: async () => {
        call += 1;
        if (call === 1) return { ok: false, status: 412 };
        if (call === 2) return {
          ok: true,
          status: 200,
          json: async () => ({
            bucket: "release-evidence", name: "dir/child.json", generation: "73",
            size: String(expected.length), ...metadata,
          }),
        };
        return {
          ok: true,
          status: 200,
          headers: { get: () => String(existing.length) },
          arrayBuffer: async () => existing,
        };
      },
    });
  }
  await assert.rejects(run(Buffer.from("{\"other\":true}\n")),
    /GCS_CREATE_ONLY_EXISTING_BYTES_MISMATCH/u);
  await assert.rejects(run(expected, { generation: "0" }),
    /GCS_CREATE_ONLY_EXISTING_METADATA_INVALID/u);
  await assert.rejects(run(expected, { size: String(expected.length + 1) }),
    /GCS_CREATE_ONLY_EXISTING_METADATA_INVALID/u);
});
