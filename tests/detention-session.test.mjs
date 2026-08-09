import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  decideDetentionActivityPersistence,
  detentionLeaseExpiresAt,
  evaluateDetentionLease,
  validateDetentionActivitySignal,
} from "../lib/detention-session.ts";

function lease(overrides = {}) {
  return {
    authSessionId: "session-1",
    authUserId: "user-1",
    status: "active",
    activatedAtMs: 1_000,
    lastConfirmedActivityAtMs: 1_000,
    expiresAtMs: 121_000,
    lastEventSequence: 0,
    lastEventKind: null,
    expiredAtMs: null,
    releasedAtMs: null,
    updatedAtMs: 1_000,
    ...overrides,
  };
}

test("detention lease expires at exactly two minutes", () => {
  assert.equal(detentionLeaseExpiresAt(1_000), 121_000);
  assert.equal(evaluateDetentionLease(lease(), 120_999).phase, "warning");
  assert.equal(evaluateDetentionLease(lease(), 121_000).phase, "expired");
});

test("warning begins after ninety seconds of inactivity", () => {
  assert.equal(evaluateDetentionLease(lease(), 90_999).phase, "active");
  assert.equal(evaluateDetentionLease(lease(), 91_000).phase, "warning");
  assert.equal(evaluateDetentionLease(lease(), 91_000).expiresInMs, 30_000);
});

test("production migration extends existing detention leases to two minutes", async () => {
  const migration = await readFile(
    new URL("../drizzle/0021_detention_session_two_minutes.sql", import.meta.url),
    "utf8",
  );
  assert.match(migration, /last_confirmed_activity_at_ms \+ 120000/);
  assert.match(migration, /ALTER TABLE detention_session_leases RENAME/);
  assert.match(migration, /CREATE INDEX detention_session_expiry_idx/);
});

test("only recent trusted foreground activity is accepted", () => {
  const valid = {
    sequence: 2,
    occurredAtMs: 10_000,
    eventKind: "keydown",
    foreground: true,
    visibilityState: "visible",
    trusted: true,
  };
  assert.equal(validateDetentionActivitySignal(valid, 10_000).ok, true);
  assert.equal(
    validateDetentionActivitySignal({ ...valid, trusted: false }, 10_000).ok,
    false,
  );
  assert.equal(
    validateDetentionActivitySignal({ ...valid, occurredAtMs: 4_000 }, 10_000).ok,
    false,
  );
});

test("persistence is throttled, replay-safe and cannot revive expiry", () => {
  assert.deepEqual(
    decideDetentionActivityPersistence(lease(), 1, 4_000),
    { kind: "throttled", retryAfterMs: 2_000 },
  );
  assert.deepEqual(
    decideDetentionActivityPersistence(
      lease({ lastEventSequence: 5 }),
      5,
      7_000,
    ),
    { kind: "replayed" },
  );
  assert.deepEqual(
    decideDetentionActivityPersistence(lease(), 6, 121_000),
    { kind: "expired" },
  );
});

test("server and client integration use authoritative lease and sign out", async () => {
  const [storage, auth, guard] = await Promise.all([
    readFile(new URL("../db/detention-session.ts", import.meta.url), "utf8"),
    readFile(new URL("../lib/portal-auth.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/konto/DetentionSessionGuard.tsx", import.meta.url), "utf8"),
  ]);
  assert.match(storage, /CHECK \(expires_at_ms = last_confirmed_activity_at_ms \+ 120000\)/);
  assert.match(storage, /AND expires_at_ms > \?/);
  assert.match(auth, /detentionAuthSessionExpired/);
  assert.match(auth, /auth\.api\.signOut/);
  assert.match(guard, /event\.isTrusted/);
  assert.match(guard, /document\.visibilityState !== "visible"/);
  assert.match(guard, /window\.location\.replace\("\/\?pickLanguage=1"\)/);
});

test("client retries a lone early trusted event at the server boundary", async () => {
  const guard = await readFile(
    new URL("../app/konto/DetentionSessionGuard.tsx", import.meta.url),
    "utf8",
  );
  assert.match(guard, /retryAfterMs\?: number \| null/);
  assert.match(guard, /pendingActivityRef\.current = signal/);
  assert.match(guard, /lastSentAtRef\.current = 0/);
  assert.match(guard, /payload\.retryAfterMs - RETRY_EARLY_MARGIN_MS/);
});

test("detention restore and logout propagate across tabs and BFCache", async () => {
  const guard = await readFile(
    new URL("../app/konto/DetentionSessionGuard.tsx", import.meta.url),
    "utf8",
  );
  assert.match(guard, /new BroadcastChannel\(DETENTION_CHANNEL\)/);
  assert.match(guard, /detention-session-ended/);
  assert.match(guard, /addEventListener\("pageshow"/);
  assert.match(guard, /addEventListener\("visibilitychange"/);
  assert.match(guard, /document\.visibilityState === "visible"/);
  assert.match(guard, /cache: "no-store"/);
});

test("detention API responses disable intermediary caching", async () => {
  const [metadataRoute, activityRoute] = await Promise.all([
    readFile(new URL("../app/api/portal/detention-session/route.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/api/portal/detention-session/activity/route.ts", import.meta.url), "utf8"),
  ]);
  assert.match(metadataRoute, /pragma: "no-cache"/);
  assert.match(activityRoute, /pragma: "no-cache"/);
});
