"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { intakeR1Messages } from "../content/intake-r1";
import type { AzylGoLocale } from "../../lib/azylgo-locale";
import styles from "./DetentionSessionGuard.module.css";

type LeasePayload = {
  lease?: {
    phase?: string;
    warningAtMs?: number | null;
    expiresAtMs?: number | null;
  };
  serverNowMs?: number;
  retryAfterMs?: number | null;
  error?: { code?: string };
};

type PendingActivity = {
  sequence: number;
  occurredAtMs: number;
  eventKind: (typeof ACTIVITY_EVENTS)[number];
  foreground: true;
  visibilityState: "visible";
  trusted: true;
};

const ACTIVITY_EVENTS = [
  "pointerdown",
  "keydown",
  "touchstart",
  "input",
] as const;
const MAX_RESPONSE_CHARS = 8_192;
const LOCAL_ACTIVITY_THROTTLE_MS = 4_500;
const RETRY_EARLY_MARGIN_MS = 100;
const DETENTION_CHANNEL = "azylgo-detention-session-v1";

function parseLeasePayload(text: string): LeasePayload | null {
  if (!text || text.length > MAX_RESPONSE_CHARS) return null;
  try {
    const value: unknown = JSON.parse(text);
    return value && typeof value === "object" && !Array.isArray(value)
      ? value as LeasePayload
      : null;
  } catch {
    return null;
  }
}

function readPendingActivity(ref: { current: PendingActivity | null }) {
  return ref.current;
}

export default function DetentionSessionGuard({
  locale,
}: {
  locale: AzylGoLocale;
}) {
  const messages = intakeR1Messages(locale).detention;
  const [warningAtMs, setWarningAtMs] = useState<number | null>(null);
  const [expiresAtMs, setExpiresAtMs] = useState<number | null>(null);
  const [serverOffsetMs, setServerOffsetMs] = useState(0);
  const [clockMs, setClockMs] = useState(0);
  const sequenceRef = useRef(0);
  const lastSentAtRef = useRef(0);
  const endingRef = useRef(false);
  const expiresAtRef = useRef<number | null>(null);
  const serverOffsetRef = useRef(0);
  const pendingActivityRef = useRef<PendingActivity | null>(null);
  const activeRef = useRef(false);
  const retryTimerRef = useRef<number | null>(null);
  const channelRef = useRef<BroadcastChannel | null>(null);

  const endSession = useCallback(async () => {
    if (endingRef.current) return;
    endingRef.current = true;
    try {
      channelRef.current?.postMessage({ type: "detention-session-ended" });
    } catch {
      // Cross-tab notification is best effort; the server lease remains authoritative.
    }
    try {
      await fetch("/api/auth/sign-out", {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
      });
    } catch {
      // The server lease is authoritative even when clearing the cookie fails.
    }
    window.location.replace("/?pickLanguage=1");
  }, []);

  const applyPayload = useCallback((payload: LeasePayload) => {
    if (
      typeof payload.serverNowMs === "number"
      && Number.isSafeInteger(payload.serverNowMs)
    ) {
      const nextOffset = payload.serverNowMs - Date.now();
      serverOffsetRef.current = nextOffset;
      setServerOffsetMs(nextOffset);
    }
    if (
      payload.lease?.phase === "expired"
      || payload.lease?.phase === "inactive"
      || payload.lease?.phase === "released"
      || payload.error?.code === "DETENTION_SESSION_EXPIRED"
      || payload.error?.code === "DETENTION_SESSION_NOT_ACTIVE"
      || payload.error?.code === "AUTH_REQUIRED"
    ) {
      void endSession();
      return;
    }
    if (
      typeof payload.lease?.expiresAtMs === "number"
      && typeof payload.lease?.warningAtMs === "number"
    ) {
      expiresAtRef.current = payload.lease.expiresAtMs;
      setExpiresAtMs(payload.lease.expiresAtMs);
      setWarningAtMs(payload.lease.warningAtMs);
    }
  }, [endSession]);

  const refreshLease = useCallback(async () => {
    try {
      const response = await fetch("/api/portal/detention-session", {
        credentials: "same-origin",
        cache: "no-store",
      });
      const payload = parseLeasePayload(await response.text());
      if (!activeRef.current) return;
      if (!payload) throw new Error("INVALID_LEASE_RESPONSE");
      applyPayload(payload);
      if (response.status === 401) void endSession();
    } catch {
      if (activeRef.current) void endSession();
    }
  }, [applyPayload, endSession]);

  useEffect(() => {
    activeRef.current = true;
    return () => {
      activeRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!("BroadcastChannel" in window)) return;
    const channel = new BroadcastChannel(DETENTION_CHANNEL);
    channelRef.current = channel;
    channel.addEventListener("message", (event: MessageEvent<unknown>) => {
      if (
        event.data
        && typeof event.data === "object"
        && (event.data as { type?: unknown }).type === "detention-session-ended"
      ) {
        void endSession();
      }
    });
    return () => {
      channelRef.current = null;
      channel.close();
    };
  }, [endSession]);

  useEffect(() => {
    const initialRefresh = window.setTimeout(() => void refreshLease(), 0);
    const handlePageShow = () => void refreshLease();
    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") void refreshLease();
    };
    window.addEventListener("pageshow", handlePageShow);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      window.clearTimeout(initialRefresh);
      window.removeEventListener("pageshow", handlePageShow);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [refreshLease]);

  useEffect(() => {
    const initialTick = window.setTimeout(() => setClockMs(Date.now()), 0);
    const interval = window.setInterval(() => {
      setClockMs(Date.now());
    }, 250);
    return () => {
      window.clearTimeout(initialTick);
      window.clearInterval(interval);
    };
  }, []);

  useEffect(() => {
    if (expiresAtMs === null) return;
    if (clockMs + serverOffsetMs >= expiresAtMs) void endSession();
  }, [clockMs, endSession, expiresAtMs, serverOffsetMs]);

  useEffect(() => {
    let cancelled = false;
    let sending = false;

    function schedulePendingActivity(delayMs: number) {
      if (cancelled || retryTimerRef.current !== null) return;
      retryTimerRef.current = window.setTimeout(() => {
        retryTimerRef.current = null;
        void sendPendingActivity();
      }, Math.max(0, Math.ceil(delayMs)));
    }

    async function sendPendingActivity() {
      if (cancelled || sending) return;
      const signal = pendingActivityRef.current;
      if (!signal) return;

      const localWait = LOCAL_ACTIVITY_THROTTLE_MS - (Date.now() - lastSentAtRef.current);
      if (lastSentAtRef.current > 0 && localWait > 0) {
        schedulePendingActivity(localWait);
        return;
      }

      pendingActivityRef.current = null;
      sending = true;
      lastSentAtRef.current = Date.now();
      try {
        const response = await fetch(
          "/api/portal/detention-session/activity",
          {
            method: "POST",
            credentials: "same-origin",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(signal),
            cache: "no-store",
          },
        );
        const payload = parseLeasePayload(await response.text());
        if (cancelled || !activeRef.current) return;
        if (!payload) throw new Error("INVALID_ACTIVITY_RESPONSE");
        applyPayload(payload);
        if (response.status === 401) {
          void endSession();
          return;
        }

        if (
          typeof payload.retryAfterMs === "number"
          && Number.isFinite(payload.retryAfterMs)
          && payload.retryAfterMs > 0
        ) {
          const pending = readPendingActivity(pendingActivityRef);
          if (!pending || pending.sequence <= signal.sequence) {
            pendingActivityRef.current = signal;
          }
          // A server-directed retry must not be delayed again by the local throttle.
          lastSentAtRef.current = 0;
          schedulePendingActivity(Math.max(25, payload.retryAfterMs - RETRY_EARLY_MARGIN_MS));
        }
      } catch {
        if (!cancelled && activeRef.current) void endSession();
      } finally {
        sending = false;
        if (pendingActivityRef.current && retryTimerRef.current === null) {
          schedulePendingActivity(0);
        }
      }
    }

    function activity(event: Event) {
      if (!event.isTrusted || document.visibilityState !== "visible") return;
      if (expiresAtRef.current === null) return;
      if (!ACTIVITY_EVENTS.some((value) => value === event.type)) return;

      const now = Date.now();
      sequenceRef.current = Math.max(sequenceRef.current + 1, now);
      pendingActivityRef.current = {
        sequence: sequenceRef.current,
        occurredAtMs: now + serverOffsetRef.current,
        eventKind: event.type as PendingActivity["eventKind"],
        foreground: true,
        visibilityState: "visible",
        trusted: true,
      };

      const localWait = lastSentAtRef.current > 0
        ? Math.max(0, LOCAL_ACTIVITY_THROTTLE_MS - (now - lastSentAtRef.current))
        : 0;
      schedulePendingActivity(localWait);
    }

    for (const name of ACTIVITY_EVENTS) {
      window.addEventListener(name, activity, { capture: true, passive: true });
    }
    return () => {
      cancelled = true;
      if (retryTimerRef.current !== null) {
        window.clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
      pendingActivityRef.current = null;
      for (const name of ACTIVITY_EVENTS) {
        window.removeEventListener(name, activity, { capture: true });
      }
    };
  }, [applyPayload, endSession]);

  if (warningAtMs === null || expiresAtMs === null) return null;
  const serverNowMs = clockMs + serverOffsetMs;
  if (serverNowMs < warningAtMs || serverNowMs >= expiresAtMs) return null;
  const seconds = Math.max(1, Math.ceil((expiresAtMs - serverNowMs) / 1_000));

  return (
    <aside className={styles.warning} role="alert" aria-live="assertive">
      <p>{messages.warning.replace("{seconds}", String(seconds))}</p>
      <button type="button">{messages.continue}</button>
    </aside>
  );
}
