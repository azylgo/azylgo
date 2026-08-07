"use client";

import Link from "next/link";
import { useState } from "react";
import { authMessages } from "../content/auth-locales";
import {
  V118_LOCALE_META,
  V118_LOCALE_VALUES,
  type V118Locale,
} from "../../lib/v118-locale";
import AuthForm from "./AuthForm";
import styles from "./AuthExperience.module.css";

type SelfServiceRole = "applicant" | "helper" | "lawyer";

export default function AuthExperience({
  mode,
  returnTo = "/konto",
  initialRole = "applicant",
  fixedRole,
  initialLocale = "pl",
}: {
  mode: "sign-in" | "sign-up";
  returnTo?: string;
  initialRole?: SelfServiceRole;
  fixedRole?: SelfServiceRole;
  initialLocale?: V118Locale;
}) {
  const [locale, setLocale] = useState<V118Locale>(initialLocale);
  const messages = authMessages(locale);
  const meta = V118_LOCALE_META[locale];
  const intro = mode === "sign-up" ? messages.registration : messages.login;

  return (
    <main className="auth-page" dir={meta.direction} lang={meta.htmlLang}>
      <header className="auth-header">
        <Link href="/" aria-label="AzylGo"><img src="/azylgo-logo.svg" alt="AzylGo" /></Link>
        <label className={styles.languageSelect}>
          <span className="sr-only">{messages.languageShort} · Language</span>
          <select value={locale} onChange={(event) => setLocale(event.target.value as V118Locale)}>
            {V118_LOCALE_VALUES.map((value) => (
              <option value={value} key={value}>{V118_LOCALE_META[value].label}</option>
            ))}
          </select>
        </label>
      </header>
      <section className="auth-card auth-card-wide">
        <div className="auth-intro">
          <p className="navigator-eyebrow">{intro.eyebrow}</p>
          <h1>{intro.title}</h1>
          <p>{intro.lead}</p>
          {mode === "sign-up" ? (
            <div className="auth-trust"><strong>{messages.registration.trustTitle}</strong><p>{messages.registration.trustText}</p></div>
          ) : (
            <ul className="auth-login-benefits">
              {messages.login.benefits.map((item) => <li key={item}><span aria-hidden="true">✓</span>{item}</li>)}
            </ul>
          )}
        </div>
        <AuthForm
          mode={mode}
          returnTo={returnTo}
          initialRole={initialRole}
          fixedRole={fixedRole}
          locale={locale}
          messages={messages}
        />
      </section>
    </main>
  );
}
