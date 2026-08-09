"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  AZYLGO_LOCALE_META,
  AZYLGO_LOCALE_VALUES,
  resolveAzylGoLocalePreferences,
  type AzylGoLocale,
} from "../../lib/azylgo-locale";
import { authR1Messages, type AuthR1Mode } from "../content/auth-r1";
import AuthForm from "./AuthForm";
import styles from "./AuthExperience.module.css";

export default function AuthExperience({
  mode,
  returnTo = "/konto",
  initialLocale = "en",
  initialPickerRequired = false,
  detectDeviceLocale = false,
  persistInitialLocale = false,
  resetToken,
  verificationReady = false,
}: {
  mode: AuthR1Mode;
  returnTo?: string;
  initialLocale?: AzylGoLocale;
  initialPickerRequired?: boolean;
  detectDeviceLocale?: boolean;
  persistInitialLocale?: boolean;
  resetToken?: string;
  verificationReady?: boolean;
}) {
  const [locale, setLocale] = useState<AzylGoLocale>(initialLocale);
  const [pickerRequired, setPickerRequired] = useState(initialPickerRequired);
  const messages = authR1Messages(locale);
  const meta = AZYLGO_LOCALE_META[locale];
  const intro = messages.intro[mode];

  function persistLocale(nextLocale: AzylGoLocale) {
    const url = new URL(window.location.href);
    url.searchParams.set("lang", nextLocale);
    window.history.replaceState(window.history.state, "", url);
    void fetch("/rejestracja/locale", {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ locale: nextLocale }),
      cache: "no-store",
    });
  }

  useEffect(() => {
    document.documentElement.lang = meta.htmlLang;
    document.documentElement.dir = meta.direction;
  }, [meta.direction, meta.htmlLang]);

  useEffect(() => {
    if (!detectDeviceLocale) return;
    const resolution = resolveAzylGoLocalePreferences(navigator.languages ?? [navigator.language]);
    const frame = window.requestAnimationFrame(() => {
      setLocale(resolution.locale);
      setPickerRequired(!resolution.supported);
      if (resolution.supported) persistLocale(resolution.locale);
    });
    return () => window.cancelAnimationFrame(frame);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detectDeviceLocale]);

  useEffect(() => {
    if (persistInitialLocale) persistLocale(initialLocale);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [persistInitialLocale]);

  function changeLocale(nextLocale: AzylGoLocale) {
    setLocale(nextLocale);
    persistLocale(nextLocale);
  }

  if (pickerRequired) {
    return (
      <main className="auth-page" dir={meta.direction} lang={meta.htmlLang}>
        <header className="auth-header">
          <Link href="/" aria-label="AzylGo"><img src="/azylgo-logo.svg" alt="AzylGo" /></Link>
        </header>
        <section className="auth-card auth-card-wide" aria-labelledby="language-title">
          <div className="auth-intro">
            <p className="navigator-eyebrow">AZYLGO</p>
            <h1 id="language-title">{messages.language.title}</h1>
            <p>{messages.language.lead}</p>
          </div>
          <form className="auth-form" onSubmit={(event) => { event.preventDefault(); setPickerRequired(false); persistLocale(locale); }}>
            <fieldset className="auth-roles">
              <legend>{messages.language.choose}</legend>
              {AZYLGO_LOCALE_VALUES.map((value) => (
                <label className={locale === value ? "selected" : ""} key={value}>
                  <input type="radio" name="auth-language" value={value} checked={locale === value} onChange={() => setLocale(value)} />
                  <span><strong>{AZYLGO_LOCALE_META[value].selectorLabel}</strong></span>
                </label>
              ))}
            </fieldset>
            <button className="button button-primary auth-submit" type="submit">
              {messages.language.continue}<span aria-hidden="true">→</span>
            </button>
          </form>
        </section>
      </main>
    );
  }

  return (
    <main className="auth-page" dir={meta.direction} lang={meta.htmlLang}>
      <header className="auth-header">
        <Link href="/" aria-label="AzylGo"><img src="/azylgo-logo.svg" alt="AzylGo" /></Link>
        <label className={styles.languageSelect}>
          <span className="sr-only">{messages.language.label}</span>
          <select value={locale} onChange={(event) => changeLocale(event.target.value as AzylGoLocale)}>
            {AZYLGO_LOCALE_VALUES.map((value) => <option value={value} key={value}>{AZYLGO_LOCALE_META[value].selectorLabel}</option>)}
          </select>
        </label>
      </header>
      <section className="auth-card auth-card-wide">
        <div className="auth-intro">
          <p className="navigator-eyebrow">{intro.eyebrow}</p>
          <h1>{intro.title}</h1>
          <p>{intro.lead}</p>
          {mode === "sign-up" && <div className="auth-trust"><p>{messages.form.storageNotice}</p></div>}
        </div>
        <AuthForm mode={mode} returnTo={returnTo} locale={locale} messages={messages} resetToken={resetToken} verificationReady={verificationReady} />
      </section>
    </main>
  );
}
