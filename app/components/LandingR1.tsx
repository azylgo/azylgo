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
import { landingR3Messages } from "../content/landing-r3";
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
  const landing = landingR3Messages(locale);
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
          <Image
            src="/azylgo-logo.svg"
            alt={landing.navigation.brandAria}
            width={145}
            height={42}
            priority
          />
        </header>

        <section className={styles.pickerPanel} aria-labelledby="landing-language-title">
          <p className={styles.eyebrow}>AZYLGO</p>
          <h1 id="landing-language-title">{landing.navigation.languageLabel}</h1>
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
              <legend className={styles.srOnly}>{landing.navigation.languageLabel}</legend>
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
              {authR1Messages(locale).language.continue}
            </button>
          </form>
        </section>
      </main>
    );
  }

  return (
    <div className={styles.page} lang={meta.htmlLang} dir={meta.direction}>
      <header className={styles.header}>
        <Link className={styles.brand} href={links.home} aria-label={landing.navigation.brandAria}>
          <Image
            src="/azylgo-logo.svg"
            alt={landing.navigation.brandAria}
            width={145}
            height={42}
            priority
          />
        </Link>

        <div className={styles.headerActions}>
          <Link className={styles.headerSignIn} href={links.signIn}>{landing.navigation.signIn}</Link>
          <Link className={styles.headerSignUp} href={links.signUp}>{landing.navigation.register}</Link>
          <label className={styles.languageSelect}>
            <span className={styles.srOnly}>{landing.navigation.languageLabel}</span>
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

        <section className={styles.hero} aria-labelledby="landing-hero-title">
          <div className={styles.heroCopy}>
            <p className={styles.eyebrow}>{landing.hero.eyebrow}</p>
            <p className={styles.identity}>{landing.hero.identity}</p>
            <h1 id="landing-hero-title">{landing.hero.title}</h1>
            <p className={styles.heroLead}>{landing.hero.lead}</p>
            <p className={styles.heroScope}>{landing.hero.scope}</p>
            <div className={styles.heroActions}>
              <Link className={styles.primaryButton} href={links.signUp}>{landing.hero.primary}</Link>
              <Link className={styles.secondaryLink} href={links.signIn}>{landing.hero.secondary}</Link>
            </div>
          </div>

          <aside className={styles.problemPanel} aria-label={landing.problems.aria}>
            <p className={styles.problemLabel}>{landing.problems.label}</p>
            <ul>
              {landing.problems.items.map((item, index) => (
                <li key={item.title}>
                  <span aria-hidden="true">{String(index + 1).padStart(2, "0")}</span>
                  <strong>{item.title}</strong>
                </li>
              ))}
            </ul>
          </aside>
        </section>

        <section className={styles.outcomes} aria-labelledby="landing-outcomes-title">
          <div className={styles.sectionIntro}>
            <p className={styles.eyebrow}>{landing.outcomes.eyebrow}</p>
            <h2 id="landing-outcomes-title">{landing.outcomes.title}</h2>
            <p>{landing.outcomes.lead}</p>
          </div>
          <div className={styles.outcomeGrid}>
            {landing.outcomes.items.map((item) => (
              <article className={styles.outcomeCard} key={item.number}>
                <span>{item.number}</span>
                <h3>{item.title}</h3>
                <p>{item.text}</p>
              </article>
            ))}
          </div>
        </section>

        <section className={styles.useCases} aria-labelledby="landing-use-cases-title">
          <div className={styles.sectionIntro}>
            <p className={styles.eyebrow}>{landing.useCases.eyebrow}</p>
            <h2 id="landing-use-cases-title">{landing.useCases.title}</h2>
            <p>{landing.useCases.lead}</p>
          </div>
          <div className={styles.useCaseGrid}>
            {landing.useCases.items.map((item) => (
              <article className={styles.useCaseCard} key={item.question}>
                <h3>{item.question}</h3>
                <p>{item.answer}</p>
              </article>
            ))}
          </div>
        </section>

        <section className={styles.how} aria-labelledby="landing-how-title">
          <div className={styles.sectionIntro}>
            <p className={styles.eyebrow}>{landing.how.eyebrow}</p>
            <h2 id="landing-how-title">{landing.how.title}</h2>
            <p>{landing.how.lead}</p>
          </div>
          <ol className={styles.howSteps} aria-label={landing.how.stepsAria}>
            {landing.how.items.map((item) => (
              <li key={item.number}>
                <span>{item.number}</span>
                <h3>{item.title}</h3>
                <p>{item.text}</p>
              </li>
            ))}
          </ol>
        </section>

        <section className={styles.caseSpace} aria-labelledby="landing-case-space-title">
          <div className={styles.caseCopy}>
            <p className={styles.eyebrow}>{landing.caseSpace.eyebrow}</p>
            <h2 id="landing-case-space-title">{landing.caseSpace.title}</h2>
            <p>{landing.caseSpace.lead}</p>
          </div>
          <div className={styles.casePanel} aria-label={landing.caseSpace.panelAria}>
            <header>
              <p>{landing.caseSpace.caseLabel}</p>
              <h3>{landing.caseSpace.caseTitle}</h3>
            </header>
            <div className={styles.caseList}>
              {landing.caseSpace.items.map((item, index) => (
                <div key={item.label}>
                  <span className={styles.caseIndex}>{String(index + 1).padStart(2, "0")}</span>
                  <span className={styles.caseValue}>
                    <small>{item.label}</small>
                    <strong>{item.value}</strong>
                  </span>
                  <em>{item.status}</em>
                </div>
              ))}
            </div>
            <div className={styles.caseActivity}>
              <small>{landing.caseSpace.activityLabel}</small>
              <strong>{landing.caseSpace.activity}</strong>
              <span>{landing.caseSpace.activityMeta}</span>
            </div>
          </div>
        </section>

        <section className={styles.scope} aria-labelledby="landing-scope-title">
          <div className={styles.sectionIntro}>
            <p className={styles.eyebrow}>{landing.scope.eyebrow}</p>
            <h2 id="landing-scope-title">{landing.scope.title}</h2>
            <p>{landing.scope.lead}</p>
          </div>
          <div className={styles.scopeGrid}>
            <article>
              <h3>{landing.scope.boundaryTitle}</h3>
              <p>{landing.scope.boundaryText}</p>
            </article>
            <article>
              <h3>{landing.scope.independence}</h3>
              <p>{landing.scope.humanReview}</p>
            </article>
          </div>
        </section>

        <section className={styles.professionals} aria-labelledby="landing-professionals-title">
          <div className={styles.professionalIntro}>
            <p className={styles.eyebrow}>{landing.professionals.eyebrow}</p>
            <span className={styles.professionalStatus}>{landing.professionals.status}</span>
            <h2 id="landing-professionals-title">{landing.professionals.title}</h2>
            <p>{landing.professionals.lead}</p>
          </div>
          <div className={styles.professionalGrid}>
            {landing.professionals.items.map((item, index) => (
              <article key={item.title}>
                <span aria-hidden="true">{String(index + 1).padStart(2, "0")}</span>
                <h3>{item.title}</h3>
                <p>{item.text}</p>
              </article>
            ))}
          </div>
          <div className={styles.professionalFooter}>
            <div>
              <strong>{landing.professionals.clientControl}</strong>
              <p>{landing.professionals.note}</p>
            </div>
            <Link className={styles.professionalButton} href={links.signUp}>{landing.professionals.action}</Link>
          </div>
        </section>

        <section className={styles.finalCta} aria-labelledby="landing-final-title">
          <div>
            <p className={styles.eyebrow}>{landing.finalCta.eyebrow}</p>
            <h2 id="landing-final-title">{landing.finalCta.title}</h2>
            <p>{landing.finalCta.lead}</p>
          </div>
          <div className={styles.finalActions}>
            <Link className={styles.finalPrimary} href={links.signUp}>{landing.finalCta.primary}</Link>
            <Link className={styles.finalSecondary} href={links.signIn}>{landing.finalCta.secondary}</Link>
          </div>
        </section>
      </main>

      <footer className={styles.footer} aria-label={landing.footer.navigationAria}>
        <Image src="/azylgo-logo.svg" alt={landing.navigation.brandAria} width={145} height={42} />
        <div className={styles.footerCopy}>
          <p>{landing.footer.slogan}</p>
          <nav>
            <Link href={links.signIn}>{landing.footer.signIn}</Link>
            <Link href={links.signUp}>{landing.footer.register}</Link>
          </nav>
        </div>
        <small>{landing.footer.meta}</small>
      </footer>
    </div>
  );
}
