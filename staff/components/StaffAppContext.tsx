"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  AZYLGO_FALLBACK_LOCALE,
  AZYLGO_LOCALE_META,
  matchAzylGoLocale,
  type AzylGoLocale,
} from "../../lib/azylgo-locale";
import { staffGet, staffError, type CabinetApiError, type StaffSession } from "../lib/api";

const STAFF_LOCALE_STORAGE_KEY = "azylgo.staff.locale.v1";

type SessionState =
  | { kind: "loading" }
  | { kind: "ready"; staffId: string; capabilities: ReadonlySet<string> }
  | { kind: "error"; error: CabinetApiError };

type StaffAppValue = {
  locale: AzylGoLocale;
  setLocale: (locale: AzylGoLocale) => void;
  session: SessionState;
  retrySession: () => void;
};

const StaffAppContext = createContext<StaffAppValue | null>(null);

function detectedLocale() {
  const stored = matchAzylGoLocale(window.localStorage.getItem(STAFF_LOCALE_STORAGE_KEY));
  if (stored) return stored;
  for (const language of navigator.languages) {
    const matched = matchAzylGoLocale(language);
    if (matched) return matched;
  }
  return AZYLGO_FALLBACK_LOCALE;
}

function applyDocumentLocale(locale: AzylGoLocale) {
  const meta = AZYLGO_LOCALE_META[locale];
  document.documentElement.lang = meta.htmlLang;
  document.documentElement.dir = meta.direction;
}

export function StaffAppProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<AzylGoLocale>(AZYLGO_FALLBACK_LOCALE);
  const [sessionAttempt, setSessionAttempt] = useState(0);
  const [session, setSession] = useState<SessionState>({ kind: "loading" });

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const nextLocale = detectedLocale();
      setLocaleState(nextLocale);
      applyDocumentLocale(nextLocale);
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  const setLocale = useCallback((nextLocale: AzylGoLocale) => {
    window.localStorage.setItem(STAFF_LOCALE_STORAGE_KEY, nextLocale);
    setLocaleState(nextLocale);
    applyDocumentLocale(nextLocale);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    staffGet<StaffSession>("/api/v2/internal/session", controller.signal)
      .then((response) => {
        if (controller.signal.aborted) return;
        const capabilities = Array.isArray(response.data.capabilities)
          ? response.data.capabilities.filter((value): value is string => typeof value === "string")
          : [];
        setSession({
          kind: "ready",
          staffId: response.data.staffId,
          capabilities: new Set(capabilities),
        });
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setSession({ kind: "error", error: staffError(error) });
      });
    return () => controller.abort();
  }, [sessionAttempt]);

  const retrySession = useCallback(() => setSessionAttempt((value) => value + 1), []);
  const value = useMemo<StaffAppValue>(() => ({ locale, setLocale, session, retrySession }), [locale, setLocale, session, retrySession]);

  return <StaffAppContext.Provider value={value}>{children}</StaffAppContext.Provider>;
}

export function useStaffApp() {
  const context = useContext(StaffAppContext);
  if (!context) throw new Error("STAFF_APP_CONTEXT_REQUIRED");
  return context;
}
