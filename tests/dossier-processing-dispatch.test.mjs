import assert from "node:assert/strict";
import test from "node:test";
import { dispatchDossierProcessingJobs } from "../lib/server/http/processing-dispatch.ts";

test("processing dispatch reports partial queue failure without losing persisted job ids", async () => {
  const sent = [];
  const result = await dispatchDossierProcessingJobs(
    ["job-one", "job-two", "job-one"],
    {
      DOCUMENT_PROCESSING_QUEUE: {
        async send(message) {
          sent.push(message);
          if (message.jobId === "job-two") throw new Error("queue unavailable");
        },
      },
    },
  );
  assert.deepEqual(sent, [
    { schemaVersion: 1, jobId: "job-one" },
    { schemaVersion: 1, jobId: "job-two" },
  ]);
  assert.deepEqual(result, {
    state: "retry_required",
    retryable: true,
    queuedJobIds: ["job-one"],
    failedJobIds: ["job-two"],
  });
});

test("missing queue binding produces an explicit retryable dispatch state", async () => {
  assert.deepEqual(
    await dispatchDossierProcessingJobs(["job-one"], {}),
    {
      state: "retry_required",
      retryable: true,
      queuedJobIds: [],
      failedJobIds: ["job-one"],
    },
  );
});

