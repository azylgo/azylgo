"use client";

import {
  AZYLGO_LOCALE_META,
  AZYLGO_LOCALE_VALUES,
  type AzylGoLocale,
} from "../../lib/azylgo-locale";
import { staffMessages } from "../i18n/staff";
import { useStaffApp } from "./StaffAppContext";
import styles from "./StaffShell.module.css";

export function StaffLocaleSelect() {
  const { locale, setLocale } = useStaffApp();
  const copy = staffMessages(locale);
  return (
    <label className={styles.localeControl}>
      <span className="sr-only">{copy.shell.languageLabel}</span>
      <select
        aria-label={copy.shell.languageLabel}
        value={locale}
        onChange={(event) => setLocale(event.target.value as AzylGoLocale)}
      >
        {AZYLGO_LOCALE_VALUES.map((value) => (
          <option value={value} key={value}>{AZYLGO_LOCALE_META[value].selectorLabel}</option>
        ))}
      </select>
    </label>
  );
}
