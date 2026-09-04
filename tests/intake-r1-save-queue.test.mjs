import assert from "node:assert/strict";
import test from "node:test";
import {
  buildIntakeR1State,
  emptyIntakeR1Input,
  normalizeIntakeR1Input,
} from "../lib/intake-r1.ts";
import {
  IntakeR1DraftPersistenceError,
  IntakeR1DraftSaveQueue,
} from "../lib/intake-r1-save-queue.ts";

function input(overrides = {}) {
  return normalizeIntakeR1Input({
    ...emptyIntakeR1Input(),
    location: "liberty",
    housing: "private_accommodation",
    protectionAccepted: "yes",
    returnDecision: "unknown",
    identityMethod: "manual",
    givenNames: "Amina",
    familyName: "Rahimi",
    birthDate: "1990-01-15",
    citizenships: ["AF"],
    phone: "+48123123123",
    ...overrides,
  });
}

function state(version, currentStep, draft) {
  return buildIntakeR1State({
    version,
    status: "draft",
    currentStep,
    input: draft,
    updatedAt: `2026-09-01 00:00:0${version}`,
    submittedAt: null,
    legacyImported: false,
  }, new Date("2026-09-01T00:00:00Z"));
}

function turn() {
  return new Promise((resolve) => setImmediate(resolve));
}

test("a slow first save does not block the next screen or local typing", async () => {
  let releaseFirst;
  const firstResponse = new Promise((resolve) => { releaseFirst = resolve; });
  const requests = [];
  const busy = [];
  const queue = new IntakeR1DraftSaveQueue(1, async (request) => {
    requests.push(request);
    if (requests.length === 1) return firstResponse;
    return state(request.expectedVersion + 1, request.currentStep, request.input);
  }, {
    onBusyChange: (value) => busy.push(value),
  });

  const screen = {
    step: "protection",
    controlsDisabled: false,
    draft: input(),
  };
  queue.enqueue("protection", screen.draft);

  // The PUT is deliberately unresolved. Moving to and editing the next screen
  // remains synchronous and does not depend on that network promise.
  screen.step = "identity";
  screen.draft = input({ givenNames: "Typed before the first response" });
  queue.enqueue("identity", screen.draft);
  assert.equal(requests.length, 1);
  assert.equal(screen.controlsDisabled, false);
  assert.equal(screen.draft.givenNames, "Typed before the first response");
  assert.deepEqual(busy, [true]);

  releaseFirst(state(2, "protection", requests[0].input));
  await turn();
  assert.equal(requests.length, 2);
  assert.equal(requests[1].expectedVersion, 2);
  assert.equal(requests[1].currentStep, "identity");
  assert.equal(requests[1].input.givenNames, "Typed before the first response");
  assert.equal(await queue.flush(), true);
  assert.deepEqual(busy, [true, false]);
});

test("queued snapshots are latest-only while confirmed versions stay ordered", async () => {
  let releaseFirst;
  const firstResponse = new Promise((resolve) => { releaseFirst = resolve; });
  const requests = [];
  const queue = new IntakeR1DraftSaveQueue(7, async (request) => {
    requests.push(request);
    if (requests.length === 1) return firstResponse;
    return state(request.expectedVersion + 1, request.currentStep, request.input);
  });

  queue.enqueue("protection", input({ protectionAccepted: "yes" }));
  queue.enqueue("housing", input({ housing: "open_centre" }));
  queue.enqueue("identity", input({ givenNames: "Newest full snapshot" }));
  assert.equal(requests.length, 1);

  releaseFirst(state(8, "protection", requests[0].input));
  await turn();
  assert.equal(requests.length, 2);
  assert.equal(requests[1].expectedVersion, 8);
  assert.equal(requests[1].currentStep, "identity");
  assert.equal(requests[1].input.givenNames, "Newest full snapshot");
  assert.equal(await queue.flush(), true);
  assert.equal(queue.getVersion(), 9);
});

test("final flush waits, fails closed, rebases, and retries the newest local draft", async () => {
  const remote = state(5, "protection", input({ givenNames: "Other tab" }));
  const requests = [];
  let finishRetry;
  let rebased = null;
  let visibleInput = input({ givenNames: "Still local" });
  const queue = new IntakeR1DraftSaveQueue(4, async (request) => {
    requests.push(request);
    if (requests.length === 1) {
      throw new IntakeR1DraftPersistenceError("VERSION_CONFLICT", remote);
    }
    return new Promise((resolve) => { finishRetry = () => resolve(
      state(request.expectedVersion + 1, request.currentStep, request.input),
    ); });
  }, {
    onRebased: (next) => { rebased = next; },
  });

  queue.enqueue("identity", visibleInput);
  assert.equal(await queue.flush(), false);
  assert.equal(rebased.version, 5);
  assert.equal(visibleInput.givenNames, "Still local");

  visibleInput = input({ givenNames: "Newest local value" });
  queue.enqueue("summary", visibleInput);
  let flushSettled = false;
  const flush = queue.flush().then((result) => {
    flushSettled = true;
    return result;
  });
  await turn();
  assert.equal(requests[1].expectedVersion, 5);
  assert.equal(requests[1].input.givenNames, "Newest local value");
  assert.equal(flushSettled, false);

  finishRetry();
  assert.equal(await flush, true);
  assert.equal(queue.getVersion(), 6);
});
