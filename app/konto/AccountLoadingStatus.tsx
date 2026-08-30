"use client";

import { useSyncExternalStore } from "react";

import { accountLoadingR1Messages } from "../content/account-loading-r1";
import {
  AZYLGO_FALLBACK_LOCALE,
  matchAzylGoLocale,
} from "../../lib/azylgo-locale";

function subscribeToDocumentLocale(onStoreChange: () => void) {
  const observer = new MutationObserver(onStoreChange);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["lang"],
  });
  return () => observer.disconnect();
}

function documentLocale() {
  return matchAzylGoLocale(document.documentElement.lang) ?? AZYLGO_FALLBACK_LOCALE;
}

function serverLocale() {
  return AZYLGO_FALLBACK_LOCALE;
}

export default function AccountLoadingStatus() {
  const locale = useSyncExternalStore(
    subscribeToDocumentLocale,
    documentLocale,
    serverLocale,
  );

  return <span className="sr-only">{accountLoadingR1Messages(locale).status}</span>;
}
