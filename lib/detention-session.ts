export const DETENTION_IDLE_TIMEOUT_MS = 120_000;
export const DETENTION_WARNING_THRESHOLD_MS = 90_000;
export const DETENTION_ACTIVITY_WRITE_THROTTLE_MS = 5_000;
export const DETENTION_ACTIVITY_MAX_AGE_MS = 5_000;
export const DETENTION_ACTIVITY_FUTURE_SKEW_MS = 1_000;

export const DETENTION_SESSION_EXPIRED_CODE = "DETENTION_SESSION_EXPIRED";
export const DETENTION_SESSION_NOT_ACTIVE_CODE = "DETENTION_SESSION_NOT_ACTIVE";
export const DETENTION_SESSION_UNAVAILABLE_CODE = "DETENTION_SESSION_UNAVAILABLE";

export const DETENTION_ACTIVITY_EVENT_KINDS = [
  "pointerdown",
  "keydown",
  "touchstart",
  "input",
] as const;

export type DetentionActivityEventKind = typeof DETENTION_ACTIVITY_EVENT_KINDS[number];
export type DetentionLeaseStatus = "active" | "expired" | "released";

export type DetentionLeaseSnapshot = {
  authSessionId: string;
  authUserId: string;
  status: DetentionLeaseStatus;
  activatedAtMs: number;
  lastConfirmedActivityAtMs: number;
  expiresAtMs: number;
  lastEventSequence: number;
  lastEventKind: DetentionActivityEventKind | null;
  expiredAtMs: number | null;
  releasedAtMs: number | null;
  updatedAtMs: number;
};

export type DetentionLeasePhase = "inactive" | "active" | "warning" | "expired" | "released";

export type DetentionLeaseMetadata = {
  mode: "inactive" | "detention";
  phase: DetentionLeasePhase;
  timeoutMs: typeof DETENTION_IDLE_TIMEOUT_MS;
  warningThresholdMs: typeof DETENTION_WARNING_THRESHOLD_MS;
  activatedAtMs: number | null;
  lastConfirmedActivityAtMs: number | null;
  warningAtMs: number | null;
  expiresAtMs: number | null;
  idleForMs: number;
  warningInMs: number | null;
  expiresInMs: number | null;
};

export type DetentionActivitySignal = {
  sequence: number;
  occurredAtMs: number;
  eventKind: DetentionActivityEventKind;
  foreground: true;
  visibilityState: "visible";
  trusted: true;
};

export type DetentionActivitySignalValidation =
  | { ok: true; signal: DetentionActivitySignal }
  | {
      ok: false;
      reason:
        | "invalid_shape"
        | "invalid_sequence"
        | "invalid_event_kind"
        | "not_foreground"
        | "untrusted_event"
        | "stale_event"
        | "future_event";
    };

export type DetentionActivityPersistenceDecision =
  | { kind: "confirm" }
  | { kind: "not_active" }
  | { kind: "expired" }
  | { kind: "replayed" }
  | { kind: "throttled"; retryAfterMs: number };

function assertTimestamp(value: number, name: string) {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${name} must be a non-negative safe integer.`);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isActivityEventKind(value: unknown): value is DetentionActivityEventKind {
  return typeof value === "string"
    && DETENTION_ACTIVITY_EVENT_KINDS.some((kind) => kind === value);
}

export function detentionLeaseExpiresAt(lastConfirmedActivityAtMs: number) {
  assertTimestamp(lastConfirmedActivityAtMs, "lastConfirmedActivityAtMs");
  const expiresAtMs = lastConfirmedActivityAtMs + DETENTION_IDLE_TIMEOUT_MS;
  assertTimestamp(expiresAtMs, "expiresAtMs");
  return expiresAtMs;
}

export function evaluateDetentionLease(
  lease: DetentionLeaseSnapshot | null,
  nowMs: number,
): DetentionLeaseMetadata {
  assertTimestamp(nowMs, "nowMs");

  if (!lease) {
    return {
      mode: "inactive",
      phase: "inactive",
      timeoutMs: DETENTION_IDLE_TIMEOUT_MS,
      warningThresholdMs: DETENTION_WARNING_THRESHOLD_MS,
      activatedAtMs: null,
      lastConfirmedActivityAtMs: null,
      warningAtMs: null,
      expiresAtMs: null,
      idleForMs: 0,
      warningInMs: null,
      expiresInMs: null,
    };
  }

  const warningAtMs = lease.lastConfirmedActivityAtMs + DETENTION_WARNING_THRESHOLD_MS;
  const idleForMs = Math.max(0, nowMs - lease.lastConfirmedActivityAtMs);
  const warningInMs = Math.max(0, warningAtMs - nowMs);
  const expiresInMs = Math.max(0, lease.expiresAtMs - nowMs);
  let phase: DetentionLeasePhase;

  if (lease.status === "released") {
    phase = "released";
  } else if (lease.status === "expired" || nowMs >= lease.expiresAtMs) {
    phase = "expired";
  } else if (nowMs >= warningAtMs) {
    phase = "warning";
  } else {
    phase = "active";
  }

  return {
    mode: "detention",
    phase,
    timeoutMs: DETENTION_IDLE_TIMEOUT_MS,
    warningThresholdMs: DETENTION_WARNING_THRESHOLD_MS,
    activatedAtMs: lease.activatedAtMs,
    lastConfirmedActivityAtMs: lease.lastConfirmedActivityAtMs,
    warningAtMs,
    expiresAtMs: lease.expiresAtMs,
    idleForMs,
    warningInMs,
    expiresInMs,
  };
}

export function validateDetentionActivitySignal(
  value: unknown,
  nowMs: number,
): DetentionActivitySignalValidation {
  assertTimestamp(nowMs, "nowMs");
  if (!isRecord(value)) return { ok: false, reason: "invalid_shape" };

  const sequence = value.sequence;
  const occurredAtMs = value.occurredAtMs;
  if (!Number.isSafeInteger(sequence) || (sequence as number) <= 0) {
    return { ok: false, reason: "invalid_sequence" };
  }
  if (!Number.isSafeInteger(occurredAtMs) || (occurredAtMs as number) < 0) {
    return { ok: false, reason: "invalid_shape" };
  }
  const occurredAt = occurredAtMs as number;
  if (!isActivityEventKind(value.eventKind)) {
    return { ok: false, reason: "invalid_event_kind" };
  }
  if (value.foreground !== true || value.visibilityState !== "visible") {
    return { ok: false, reason: "not_foreground" };
  }
  if (value.trusted !== true) return { ok: false, reason: "untrusted_event" };
  if (occurredAt > nowMs + DETENTION_ACTIVITY_FUTURE_SKEW_MS) {
    return { ok: false, reason: "future_event" };
  }
  if (occurredAt < nowMs - DETENTION_ACTIVITY_MAX_AGE_MS) {
    return { ok: false, reason: "stale_event" };
  }

  return {
    ok: true,
    signal: {
      sequence: sequence as number,
      occurredAtMs: occurredAt,
      eventKind: value.eventKind,
      foreground: true,
      visibilityState: "visible",
      trusted: true,
    },
  };
}

export function decideDetentionActivityPersistence(
  lease: DetentionLeaseSnapshot | null,
  signalSequence: number,
  nowMs: number,
): DetentionActivityPersistenceDecision {
  assertTimestamp(nowMs, "nowMs");
  if (!Number.isSafeInteger(signalSequence) || signalSequence <= 0) {
    throw new RangeError("signalSequence must be a positive safe integer.");
  }
  if (!lease || lease.status === "released") return { kind: "not_active" };

  const metadata = evaluateDetentionLease(lease, nowMs);
  if (metadata.phase === "expired") return { kind: "expired" };
  if (signalSequence <= lease.lastEventSequence) return { kind: "replayed" };

  const elapsedSinceWrite = nowMs - lease.lastConfirmedActivityAtMs;
  if (elapsedSinceWrite < DETENTION_ACTIVITY_WRITE_THROTTLE_MS) {
    return {
      kind: "throttled",
      retryAfterMs: DETENTION_ACTIVITY_WRITE_THROTTLE_MS - Math.max(0, elapsedSinceWrite),
    };
  }
  return { kind: "confirm" };
}
