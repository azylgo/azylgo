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
import { landingR1Messages, type LandingR1Messages } from "../content/landing-r1";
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
  const landing = landingR1Messages(locale);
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
          <Image src="/azylgo-logo.svg" alt={landing.navigation.brandAria} width={145} height={42} priority />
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
          <Image src="/azylgo-logo.svg" alt={landing.navigation.brandAria} width={145} height={42} priority />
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
            <h1 id="landing-hero-title">{landing.hero.title}</h1>
            <p className={styles.lead}>{landing.hero.lead}</p>
            <p className={styles.lead} style={{ maxWidth: "650px" }}>{landing.hero.context}</p>

            <div className={styles.heroActions}>
              <Link className={styles.primaryButton} href={links.signUp}>{landing.hero.primary}</Link>
              <Link className={styles.secondaryLink} href={links.signIn}>{landing.hero.secondary}</Link>
            </div>
          </div>

          <aside className={styles.routePanel} aria-label={landing.productExample.aria}>
            <p className={styles.eyebrow}>{landing.productExample.demoLabel}</p>
            <h2 className={styles.srOnly}>{landing.productExample.title}</h2>
            <div className={styles.productExampleItem}>
              <span className={styles.productExampleLabel}>{landing.productExample.caseLabel}</span>
              <h3 className={styles.productExampleTitle}>{landing.productExample.title}</h3>
              <p className={styles.productExampleLead}>{landing.productExample.lead}</p>
            </div>

            <div className={styles.productExampleSection}>
              <span className={styles.productExampleIcon} aria-hidden="true">✅</span>
              <div>
                <span className={styles.productExampleLabel}>{landing.productExample.actionLabel}</span>
                <strong className={styles.productExampleTitle}>{landing.productExample.actionTitle}</strong>
                <span className={styles.productExampleMeta}>{landing.productExample.actionMeta}</span>
              </div>
            </div>

            <div className={styles.productExampleSection}>
              <span className={styles.productExampleIcon} aria-hidden="true">📅</span>
              <div>
                <span className={styles.productExampleLabel}>{landing.productExample.dateLabel}</span>
                <strong className={styles.productExampleTitle}>{landing.productExample.dateTitle}</strong>
                <span className={styles.productExampleMeta}>{landing.productExample.dateMeta}</span>
              </div>
            </div>

            <div className={styles.productExampleSection}>
              <span className={styles.productExampleIcon} aria-hidden="true">🤝</span>
              <div>
                <span className={styles.productExampleLabel}>{landing.productExample.collaboratorLabel}</span>
                <strong className={styles.productExampleTitle}>{landing.productExample.collaboratorTitle}</strong>
                <span className={styles.productExampleMeta}>{landing.productExample.collaboratorMeta}</span>
              </div>
            </div>

            <p className={styles.productExamplePrivacy}>{landing.productExample.privacy}</p>
          </aside>
        </section>

        <section className={styles.benefits} aria-labelledby="landing-benefits-title">
          <div className={styles.sectionIntro}>
            <p className={styles.eyebrow}>{landing.benefits.eyebrow}</p>
            <h2 id="landing-benefits-title">{landing.benefits.title}</h2>
            <p className={styles.lead}>{landing.benefits.lead}</p>
          </div>
          <div className={styles.benefitsGrid}>
            {landing.benefits.items.map((item) => (
              <article className={styles.benefitCard} key={item.number}>
                <span className={styles.benefitNumber}>{item.number}</span>
                <h3>{item.title}</h3>
                <p>{item.text}</p>
                <p className={styles.benefitDetail}>{item.detail}</p>
              </article>
            ))}
          </div>
        </section>

        <section className={styles.how} aria-labelledby="landing-how-title">
          <div className={styles.sectionIntro}>
            <p className={styles.eyebrow}>{landing.how.eyebrow}</p>
            <h2 id="landing-how-title">{landing.how.title}</h2>
            <p className={styles.lead}>{landing.how.lead}</p>
          </div>
          <ol className={styles.howSteps} aria-label={landing.how.stepsAria}>
            {landing.how.steps.map((item) => (
              <li key={item.number}>
                <span className={styles.stepNumber}>{item.number}</span>
                <h3>{item.title}</h3>
                <p>{item.text}</p>
              </li>
            ))}
          </ol>
        </section>

        <section className={styles.audience} aria-labelledby="landing-audience-title">
          <div className={styles.sectionIntro}>
            <p className={styles.eyebrow}>{landing.audience.eyebrow}</p>
            <h2 id="landing-audience-title">{landing.audience.title}</h2>
            <p className={styles.lead}>{landing.audience.lead}</p>
          </div>
          <ul className={styles.audienceList}>
            {landing.audience.items.map((item) => (
              <li key={item}><span className={styles.audienceBullet}>✓</span>{item}</li>
            ))}
          </ul>
          <div className={styles.boundaryNotice}>
            <strong className={styles.boundaryTitle}>{landing.audience.boundaryTitle}</strong>
            <p className={styles.boundaryText}>{landing.audience.boundaryText}</p>
          </div>
        </section>

        <section className={styles.trust} aria-labelledby="landing-trust-title">
          <div className={styles.sectionIntro}>
            <p className={styles.eyebrow}>{landing.trust.eyebrow}</p>
            <h2 id="landing-trust-title">{landing.trust.title}</h2>
            <p className={styles.lead}>{landing.trust.lead}</p>
          </div>
          <div className={styles.trustGrid}>
            {landing.trust.items.map((item, index) => (
              <article key={item.title}>
                <span className={styles.trustIcon} aria-hidden="true">{String(index + 1)}</span>
                <h3>{item.title}</h3>
                <p>{item.text}</p>
              </article>
            ))}
          </div>
          <p className={styles.independenceNote}>{landing.trust.independence}</p>
        </section>

        <section className={styles.professionals} aria-labelledby="landing-professionals-title">
          <div className={styles.sectionIntro}>
            <p className={styles.eyebrow}>{landing.professionals.eyebrow}</p>
            <h2 id="landing-professionals-title">{landing.professionals.title}</h2>
            <p className={styles.lead}>{landing.professionals.lead}</p>
          </div>
          <ul className={styles.professionalsList}>
            {landing.professionals.items.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
          <p className={styles.professionalsNote}>{landing.professionals.note}</p>
          <div className={styles.professionalsActions}>
            <Link className={styles.primaryButton} href={links.signUp}>{landing.professionals.action}</Link>
          </div>
        </section>

        <section className={styles.finalCta} aria-labelledby="landing-final-title">
          <div className={styles.finalIntro}>
            <p className={styles.eyebrow}>{landing.finalCta.eyebrow}</p>
            <h2 id="landing-final-title">{landing.finalCta.title}</h2>
            <p className={styles.lead}>{landing.finalCta.lead}</p>
          </div>
          <div className={styles.finalActions}>
            <Link className={styles.primaryButton} href={links.signUp}>{landing.finalCta.primary}</Link>
            <Link className={styles.secondaryLink} href={links.signIn}>{landing.finalCta.secondary}</Link>
          </div>
        </section>
      </main>

      <footer className={styles.footer} aria-label={landing.footer.navigationAria}>
        <Image src="/azylgo-logo.svg" alt={landing.navigation.brandAria} width={145} height={42} />
        <div className={styles.footerContent}>
          <p className={styles.footerSlogan}>{landing.footer.slogan}</p>
          <nav>
            <Link href={links.signIn}>{landing.footer.signIn}</Link>
            <Link href={links.signUp}>{landing.footer.register}</Link>
          </nav>
        </div>
        <p className={styles.footerMeta}>{landing.footer.meta}</p>
      </footer>
    </div>
  );
}
