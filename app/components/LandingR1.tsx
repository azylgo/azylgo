"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  AZYLGO_LOCALE_META,
  AZYLGO_LOCALE_VALUES,
  resolveAzylGoLocalePreferences,
  type AzylGoLocale,
} from "../../lib/azylgo-locale";
import { authR1Messages } from "../content/auth-r1";
import { accountChromeR1Messages } from "../content/account-chrome-r1";
import { getMessages } from "../content";
import { landingR1Href } from "./landing-r1-links";
import styles from "./LandingR1.module.css";

type LandingR1Props = {
  initialLocale: AzylGoLocale;
  initialPickerRequired: boolean;
  detectDeviceLocale: boolean;
  persistInitialLocale: boolean;
  accountDeletionPending: boolean;
};

export default function LandingR1({
  initialLocale,
  initialPickerRequired,
  detectDeviceLocale,
  persistInitialLocale,
  accountDeletionPending,
}: LandingR1Props) {
  const [locale, setLocale] = useState<AzylGoLocale>(initialLocale);
  const [pickerRequired, setPickerRequired] = useState(initialPickerRequired);
  const detectedDevice = useRef(false);
  const selectedLanguage = useRef<HTMLInputElement | null>(null);

  const meta = AZYLGO_LOCALE_META[locale];
  const messages = authR1Messages(locale);
  const legacyLanding = getMessages("pl").home;
  const chrome = accountChromeR1Messages[locale];
  const links = useMemo(() => ({
    home: landingR1Href("/", locale),
    signIn: landingR1Href("/logowanie", locale),
    signUp: landingR1Href("/rejestracja", locale),
  }), [locale]);

  function applyDocumentLanguage(nextLocale: AzylGoLocale) {
    const nextMeta = AZYLGO_LOCALE_META[nextLocale];
    document.documentElement.lang = nextMeta.htmlLang;
    document.documentElement.dir = nextMeta.direction;
  }

  async function persistLocale(nextLocale: AzylGoLocale) {
    const url = new URL(window.location.href);
    url.searchParams.set("lang", nextLocale);
    url.searchParams.delete("pickLanguage");
    window.history.replaceState(window.history.state, "", url);

    try {
      await fetch("/rejestracja/locale", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ locale: nextLocale }),
        cache: "no-store",
      });
    } catch {
      // The lang query still preserves the handoff when signed-cookie storage is unavailable.
    }
  }

  useEffect(() => {
    applyDocumentLanguage(locale);
  }, [locale]);

  useEffect(() => {
    if (!pickerRequired) return;
    selectedLanguage.current?.focus();
  }, [pickerRequired]);

  useEffect(() => {
    if (!detectDeviceLocale || detectedDevice.current) return;
    detectedDevice.current = true;
    const resolution = resolveAzylGoLocalePreferences(
      navigator.languages?.length ? navigator.languages : [navigator.language],
    );
    setLocale(resolution.locale);
    setPickerRequired(!resolution.supported);
    if (resolution.supported) void persistLocale(resolution.locale);
  }, [detectDeviceLocale]);

  useEffect(() => {
    if (persistInitialLocale) void persistLocale(initialLocale);
  }, [initialLocale, persistInitialLocale]);

  function changeLocale(nextLocale: AzylGoLocale) {
    setLocale(nextLocale);
    void persistLocale(nextLocale);
  }

  function confirmLanguage() {
    setPickerRequired(false);
    void persistLocale(locale);
  }

  if (pickerRequired) {
    return (
      <main className={styles.pickerPage} lang={meta.htmlLang} dir={meta.direction}>
        <header className={styles.pickerHeader}>
          <Image src="/azylgo-logo.svg" alt="AzylGo" width={145} height={42} priority />
        </header>

        <section className={styles.pickerPanel} aria-labelledby="landing-language-title">
          <p className={styles.eyebrow}>AZYLGO</p>
          <h1 id="landing-language-title">{messages.language.title}</h1>
          {accountDeletionPending && (
            <div className={styles.deletionNotice} role="status">
              <strong>{chrome.deletionPendingTitle}</strong>
              <p>{chrome.deletionPendingLead}</p>
            </div>
          )}

          <form
            className={styles.pickerForm}
            onSubmit={(event) => {
              event.preventDefault();
              confirmLanguage();
            }}
          >
            <fieldset className={styles.languageGrid}>
              <legend className={styles.srOnly}>{messages.language.choose}</legend>
              {AZYLGO_LOCALE_VALUES.map((value) => {
                const option = AZYLGO_LOCALE_META[value];
                const selected = value === locale;
                return (
                  <label
                    className={selected ? styles.languageOptionSelected : styles.languageOption}
                    key={value}
                    lang={option.htmlLang}
                    dir={option.direction}
                  >
                    <input
                      ref={selected ? selectedLanguage : undefined}
                      type="radio"
                      name="landing-language"
                      value={value}
                      checked={selected}
                      onChange={() => setLocale(value)}
                    />
                    <span>
                      <strong>{option.label}</strong>
                      {option.englishLabel !== option.label && <small lang="en">{option.englishLabel}</small>}
                    </span>
                  </label>
                );
              })}
            </fieldset>

            <button className={styles.primaryButton} type="submit">
              {messages.language.continue}
            </button>
          </form>
        </section>
      </main>
    );
  }

  return (
    <div className={styles.page} lang={meta.htmlLang} dir={meta.direction}>
      <header className={styles.header}>
        <Link className={styles.brand} href={links.home} aria-label="AzylGo">
          <Image src="/azylgo-logo.svg" alt="AzylGo" width={145} height={42} priority />
        </Link>

        <div className={styles.headerActions}>
          <Link className={styles.headerSignIn} href={links.signIn}>{messages.form.signIn}</Link>
          <Link className={styles.headerSignUp} href={links.signUp}>{messages.form.create}</Link>
          <label className={styles.languageSelect}>
            <span className={styles.srOnly}>{messages.language.label}</span>
            <select value={locale} onChange={(event) => changeLocale(event.target.value as AzylGoLocale)}>
              {AZYLGO_LOCALE_VALUES.map((value) => (
                <option value={value} key={value}>{AZYLGO_LOCALE_META[value].selectorLabel}</option>
              ))}
            </select>
          </label>
        </div>
      </header>

      <main className={styles.main}>
        {accountDeletionPending && (
          <section className={styles.deletionNotice} role="status">
            <strong>{chrome.deletionPendingTitle}</strong>
            <p>{chrome.deletionPendingLead}</p>
          </section>
        )}
        <section className={styles.hero} aria-labelledby="landing-title">
          <div className={styles.heroCopy}>
            <p className={styles.eyebrow}>{messages.intro["sign-up"].eyebrow}</p>
            <h1 id="landing-title">{messages.intro["sign-up"].title}</h1>
            <p className={styles.lead}>{messages.email.verificationIntro}</p>

            <div className={styles.heroActions}>
              <Link className={styles.primaryButton} href={links.signUp}>{messages.form.create}</Link>
              <Link className={styles.secondaryLink} href={links.signIn}>{messages.form.signIn}</Link>
            </div>

          </div>

          <aside className={styles.routePanel} aria-label={messages.intro["sign-up"].title}>
            <ol>
              <li><span>01</span><strong>{messages.form.email}</strong></li>
              <li><span>02</span><strong>{messages.form.password}</strong></li>
              <li><span>03</span><strong>{messages.form.verificationSentTitle}</strong></li>
            </ol>
            <p>{messages.email.verificationIntro}</p>
          </aside>
        </section>

        {locale === "pl" && (
          <>
            <section className="landing-benefits" id="jak-pomagamy" aria-labelledby="benefits-title">
              <div className="landing-benefits-intro">
                <p className="landing-eyebrow">{legacyLanding.benefits.eyebrow}</p>
                <h2 id="benefits-title">{legacyLanding.benefits.title}</h2>
                <p>{legacyLanding.benefits.lead}</p>
              </div>
              <div className="landing-benefit-cards">
                {legacyLanding.benefits.items.map((item) => (
                  <article className="landing-benefit-card" key={item.number}>
                    <span>{item.number}</span><h3>{item.title}</h3><p>{item.text}</p><small>{item.detail}</small>
                  </article>
                ))}
              </div>
            </section>

            <section className="landing-how" aria-labelledby="how-title">
              <div className="landing-section-heading">
                <p className="landing-eyebrow">{legacyLanding.how.eyebrow}</p>
                <h2 id="how-title">{legacyLanding.how.title}</h2>
                <p>{legacyLanding.how.lead}</p>
              </div>
              <ol className="landing-how-steps" aria-label={legacyLanding.how.stepsAria}>
                {legacyLanding.how.steps.map((item) => (
                  <li key={item.number}><span>{item.number}</span><h3>{item.title}</h3><p>{item.text}</p></li>
                ))}
              </ol>
            </section>

            <section className="landing-case-space" id="jedna-sprawa" aria-labelledby="case-space-title">
              <div className="landing-case-copy">
                <p className="landing-eyebrow">{legacyLanding.caseSpace.eyebrow}</p>
                <h2 id="case-space-title">{legacyLanding.caseSpace.title}</h2>
                <p>{legacyLanding.caseSpace.lead}</p>
              </div>
              <div className="landing-case-panel">
                <div className="landing-case-list">
                  {legacyLanding.caseSpace.items.map((item, index) => (
                    <div key={item.label}>
                      <span className="landing-case-index">{String(index + 1).padStart(2, "0")}</span>
                      <span><small>{item.label}</small><strong>{item.value}</strong></span>
                      <em>{item.status}</em>
                    </div>
                  ))}
                </div>
                <div className="landing-case-activity">
                  <p>{legacyLanding.caseSpace.activityLabel}</p>
                  <strong>{legacyLanding.caseSpace.activity}</strong>
                  <small>{legacyLanding.caseSpace.activityMeta}</small>
                </div>
              </div>
            </section>

            <section className="landing-audience" id="dla-kogo" aria-labelledby="audience-title">
              <div className="landing-audience-copy">
                <p className="landing-eyebrow">{legacyLanding.audience.eyebrow}</p>
                <h2 id="audience-title">{legacyLanding.audience.title}</h2>
                <p>{legacyLanding.audience.lead}</p>
                <div className="landing-scope-note"><strong>{legacyLanding.audience.boundaryTitle}</strong><p>{legacyLanding.audience.boundaryText}</p></div>
              </div>
              <ul>{legacyLanding.audience.items.map((item) => <li key={item}><span aria-hidden="true">+</span>{item}</li>)}</ul>
            </section>

            <section className="landing-trust" id="bezpieczenstwo" aria-labelledby="trust-title">
              <div className="landing-trust-heading">
                <p className="landing-eyebrow">{legacyLanding.trust.eyebrow}</p>
                <h2 id="trust-title">{legacyLanding.trust.title}</h2>
                <p>{legacyLanding.trust.lead}</p>
              </div>
              <div className="landing-trust-list">
                {legacyLanding.trust.items.map((item, index) => (
                  <article key={item.title}><span aria-hidden="true">{String(index + 1).padStart(2, "0")}</span><h3>{item.title}</h3><p>{item.text}</p></article>
                ))}
              </div>
              <p className="landing-independence-note">{legacyLanding.trust.independence}</p>
            </section>
          </>
        )}

        <section className={styles.nextStep} aria-labelledby="landing-next-step">
          <div>
            <p className={styles.eyebrow}>{messages.form.verificationSentTitle}</p>
            <h2 id="landing-next-step">{messages.email.verificationIntro}</h2>
          </div>
          <Link className={styles.nextStepButton} href={links.signUp}>{messages.form.create}</Link>
        </section>
      </main>

      <footer className={styles.footer}>
        <Image src="/azylgo-logo.svg" alt="AzylGo" width={145} height={42} />
        <nav aria-label={messages.intro["sign-in"].title}>
          <Link href={links.signIn}>{messages.form.signIn}</Link>
          <Link href={links.signUp}>{messages.form.create}</Link>
        </nav>
      </footer>
    </div>
  );
}
