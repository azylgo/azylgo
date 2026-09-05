"use client";

import Link from "next/link";
import type { AzylGoLocale } from "../../lib/azylgo-locale";
import { cabinetMessages } from "../../shared/i18n/cabinet";
import { accountChromeMessages } from "../content/account-chrome-r1";
import { selfAccountActionsMessages } from "../content/self-account-actions-r1";
import AccountLocaleSelect from "./AccountLocaleSelect";
import SelfAccountActionsDeletion from "./SelfAccountActionsDeletion";
import styles from "../../shared/ui/CabinetResourceScreen.module.css";

export default function AccountSettingsScreen({ locale }: { locale: AzylGoLocale }) {
  const copy = cabinetMessages(locale);
  const chrome = accountChromeMessages(locale);
  const actions = selfAccountActionsMessages(locale);
  return (
    <div className={styles.page}>
      <header className={styles.intro}><h1>{copy.nav.settings}</h1></header>
      <section className={styles.detail}>
        <h2>{chrome.languageLabel}</h2>
        <AccountLocaleSelect locale={locale} />
      </section>
      <section className={styles.detail}>
        <h2>{copy.nav.collaboration}</h2>
        <Link className="button button-secondary" href="/konto/wspolpraca">{copy.nav.collaboration}</Link>
      </section>
      <section className={styles.detail}>
        <h2>{copy.applicantRoutes.privacy.title}</h2>
        <p><Link className="button button-secondary" href="/polityka-prywatnosci" hrefLang="pl">{actions.privacy}</Link></p>
        <p><Link className="button button-secondary" href="/konto/eksporty">{copy.applicantRoutes.exports.title}</Link></p>
        <SelfAccountActionsDeletion locale={locale} label={actions.deleteAccount} />
      </section>
    </div>
  );
}
