"use client";

import { useId, useState } from "react";
import {
  AZYLGO_LOCALE_META,
  AZYLGO_LOCALE_VALUES,
  type AzylGoLocale,
} from "../../lib/azylgo-locale";
import { accountChromeMessages } from "../content/account-chrome-r1";
import styles from "./AccountLocaleSelect.module.css";

export default function AccountLocaleSelect({ locale }: { locale: AzylGoLocale }) {
  const copy = accountChromeMessages(locale);
  const statusId = useId();
  const [selected, setSelected] = useState(locale);
  const [state, setState] = useState<"idle" | "saving" | "failed">("idle");

  async function changeLocale(nextLocale: AzylGoLocale) {
    if (state === "saving" || nextLocale === locale) return;
    setSelected(nextLocale);
    setState("saving");
    try {
      const response = await fetch("/rejestracja/locale", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ locale: nextLocale }),
        cache: "no-store",
      });
      const stored = response.headers.get("x-azylgo-account-locale-stored") === "1";
      if (response.body) await response.body.cancel();
      if (!response.ok || !stored) throw new Error("LOCALE_NOT_STORED");
      window.location.reload();
    } catch {
      setSelected(locale);
      setState("failed");
    }
  }

  const status = state === "saving"
    ? copy.languageSaving
    : state === "failed"
      ? copy.languageSaveFailed
      : "";

  return (
    <div className={styles.control} aria-busy={state === "saving"}>
      <label>
        <span className="sr-only">{copy.languageLabel}</span>
        <select
          aria-describedby={status ? statusId : undefined}
          disabled={state === "saving"}
          value={selected}
          onChange={(event) => void changeLocale(event.target.value as AzylGoLocale)}
        >
          {AZYLGO_LOCALE_VALUES.map((value) => (
            <option value={value} key={value}>{AZYLGO_LOCALE_META[value].selectorLabel}</option>
          ))}
        </select>
      </label>
      {status && (
        <span
          className={state === "failed" ? styles.error : styles.status}
          id={statusId}
          role={state === "failed" ? "alert" : "status"}
        >
          {status}
        </span>
      )}
    </div>
  );
}
