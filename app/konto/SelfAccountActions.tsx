"use client";

import Link from "next/link";
import { useState } from "react";
import { selfAccountActionsMessages } from "../content/self-account-actions-r1";
import type { AzylGoLocale } from "../../lib/azylgo-locale";
import styles from "./SelfAccountActions.module.css";
import SelfAccountActionsDeletion from "./SelfAccountActionsDeletion";

export default function SelfAccountActions({ locale }: { locale: AzylGoLocale }) {
  const copy = selfAccountActionsMessages(locale);
  const [busy, setBusy] = useState(false);

  async function signOut() {
    if (busy) return;
    setBusy(true);
    try {
      await fetch("/api/auth/sign-out", {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
      });
    } finally {
      window.location.assign("/?pickLanguage=1");
    }
  }

  return (
    <details className={styles.menu}>
      <summary>{copy.account}</summary>
      <div className={styles.panel}>
        <Link className={styles.status} href="/polityka-prywatnosci" hrefLang="pl">
          <strong>{copy.privacy}</strong>
          <span aria-hidden="true">→</span>
        </Link>
        <SelfAccountActionsDeletion locale={locale} label={copy.deleteAccount} />
        <button type="button" disabled={busy} onClick={() => void signOut()}>
          {busy ? copy.signingOut : copy.signOut}
        </button>
      </div>
    </details>
  );
}
