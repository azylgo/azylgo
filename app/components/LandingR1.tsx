"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  AZYLGO_LOCALE_META,
  AZYLGO_LOCALE_VALUES,
  resolveAzylGoLocalePreferences,
  type AzylGoLocale,
} from "../../lib/azylgo-locale";
import { accountChromeR1Messages } from "../content/account-chrome-r1";
import { authR1Messages } from "../content/auth-r1";
import { landingR4Messages } from "../content/landing-r4";
import { landingR1Href } from "./landing-r1-links";
import styles from "./LandingR1.module.css";

type LandingR1Props = {
  initialLocale: AzylGoLocale;
  initialPickerRequired: boolean;
  detectDeviceLocale: boolean;
  persistInitialLocale: boolean;
  accountDeletionPending: boolean;
};

type IconName =
  | "arrow"
  | "bed"
  | "bell"
  | "chat"
  | "clock"
  | "code"
  | "decision"
  | "detention"
  | "document"
  | "folder"
  | "language"
  | "person"
  | "question"
  | "shield"
  | "status"
  | "task"
  | "wallet";

const problemIcons: readonly IconName[] = [
  "wallet",
  "document",
  "decision",
  "detention",
  "bed",
  "question",
];

const journeyIcons: readonly IconName[] = ["chat", "shield", "arrow", "document"];
const workspaceIcons: readonly IconName[] = ["folder", "clock", "task", "status", "person"];
const professionalIcons: readonly IconName[] = ["code", "person", "document", "bell"];

function Icon({ name, className }: { name: IconName; className?: string }) {
  const shared = {
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.8,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
    className,
  };

  if (name === "wallet") {
    return <svg {...shared}><path d="M3.5 7.5h15a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2v-12a2 2 0 0 1 2-2h11"/><path d="M16 12h4.5v3H16a1.5 1.5 0 0 1 0-3Z"/><path d="M6 7.5 17 4"/></svg>;
  }
  if (name === "document") {
    return <svg {...shared}><path d="M7 3.5h7l4 4V20H7a2 2 0 0 1-2-2V5.5a2 2 0 0 1 2-2Z"/><path d="M14 3.5V8h4"/><path d="M8.5 12h6.5M8.5 15.5h5"/></svg>;
  }
  if (name === "decision") {
    return <svg {...shared}><path d="M5 4.5h11l3 3v12H5a2 2 0 0 1-2-2v-11a2 2 0 0 1 2-2Z"/><path d="M15.5 4.5V8H19M8 12h6"/><path d="m9 17 5-5M14 17l-5-5"/></svg>;
  }
  if (name === "detention") {
    return <svg {...shared}><path d="M5 3.5v17M9.5 3.5v17M14.5 3.5v17M19 3.5v17M3 5.5h18M3 18.5h18"/><circle cx="12" cy="12" r="1.5"/></svg>;
  }
  if (name === "bed") {
    return <svg {...shared}><path d="M3.5 19V9.5M20.5 19v-6.5a2 2 0 0 0-2-2H9v6.5M3.5 15h17"/><path d="M5.5 10.5V8a1.5 1.5 0 0 1 1.5-1.5h2A1.5 1.5 0 0 1 10.5 8v2.5"/></svg>;
  }
  if (name === "question") {
    return <svg {...shared}><circle cx="12" cy="12" r="9"/><path d="M9.6 9a2.6 2.6 0 1 1 4.6 1.7c-.9 1-2.2 1.3-2.2 2.8M12 17.5h.01"/></svg>;
  }
  if (name === "chat") {
    return <svg {...shared}><path d="M4 5.5h16v11H9l-5 4v-15Z"/><path d="M8 10h.01M12 10h.01M16 10h.01"/></svg>;
  }
  if (name === "shield") {
    return <svg {...shared}><path d="M12 3 20 6v5.5c0 4.8-3.2 7.7-8 9.5-4.8-1.8-8-4.7-8-9.5V6l8-3Z"/><path d="m8.5 12 2.2 2.2 4.8-5"/></svg>;
  }
  if (name === "arrow") {
    return <svg {...shared}><path d="M4 12h15M14 7l5 5-5 5"/></svg>;
  }
  if (name === "folder") {
    return <svg {...shared}><path d="M3.5 6.5h6l2 2h9v10h-17v-12Z"/></svg>;
  }
  if (name === "clock") {
    return <svg {...shared}><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/></svg>;
  }
  if (name === "task") {
    return <svg {...shared}><path d="M7 4.5h10v15H7a2 2 0 0 1-2-2v-11a2 2 0 0 1 2-2Z"/><path d="m9 10 1.5 1.5L14 8M9 15h5"/></svg>;
  }
  if (name === "status") {
    return <svg {...shared}><path d="M4 17.5h4l3-6 3 3 3-7h3"/><circle cx="4" cy="17.5" r="1"/><circle cx="11" cy="11.5" r="1"/><circle cx="17" cy="7.5" r="1"/></svg>;
  }
  if (name === "person") {
    return <svg {...shared}><circle cx="12" cy="8" r="3.5"/><path d="M5 20c.5-4.2 2.8-6.5 7-6.5s6.5 2.3 7 6.5"/></svg>;
  }
  if (name === "code") {
    return <svg {...shared}><rect x="3.5" y="5.5" width="17" height="13" rx="2"/><path d="m9.5 10-2 2 2 2M14.5 10l2 2-2 2"/></svg>;
  }
  if (name === "bell") {
    return <svg {...shared}><path d="M6.5 16.5h11l-1.5-2V10a4 4 0 0 0-8 0v4.5l-1.5 2Z"/><path d="M10 19h4"/></svg>;
  }
  if (name === "language") {
    return <svg {...shared}><circle cx="12" cy="12" r="9"/><path d="M3.5 12h17M12 3c2.3 2.5 3.5 5.5 3.5 9S14.3 18.5 12 21M12 3C9.7 5.5 8.5 8.5 8.5 12s1.2 6.5 3.5 9"/></svg>;
  }
  return null;
}

function ActionArrow() {
  return <Icon name="arrow" className={styles.directionalIcon} />;
}

function VisualCard({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={className ? `${styles.visualCard} ${className}` : styles.visualCard}>{children}</div>;
}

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
  const landing = landingR4Messages(locale);
  const chrome = accountChromeR1Messages[locale];
  const links = useMemo(() => ({
    home: landingR1Href("/", locale),
    signIn: landingR1Href("/logowanie", locale),
    signUp: landingR1Href("/rejestracja", locale, "/onboarding"),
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
      // The URL still preserves the language handoff when signed-cookie storage is unavailable.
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
              <ActionArrow />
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
          <Image src="/azylgo-logo.svg" alt="" width={145} height={42} priority />
        </Link>

        <div className={styles.headerActions}>
          <Link className={styles.headerSignIn} href={links.signIn}>{landing.navigation.signIn}</Link>
          <label className={styles.languageSelect}>
            <Icon name="language" />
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

        <section className={styles.hero} aria-labelledby="landing-title">
          <div className={styles.heroCopy}>
            <p className={styles.eyebrow}>{landing.hero.eyebrow}</p>
            <h1 id="landing-title">{landing.hero.title}</h1>
            <p className={styles.heroLead}>{landing.hero.lead}</p>
            <Link className={styles.primaryButton} href={links.signUp}>
              {landing.hero.primary}
              <ActionArrow />
            </Link>
            <div className={styles.heroSignals} aria-label={landing.journey.aria}>
              {landing.hero.signals.map((signal, index) => (
                <span key={signal}>
                  <Icon name={index === 0 ? "document" : index === 1 ? "clock" : "arrow"} />
                  {signal}
                </span>
              ))}
            </div>
          </div>

          <div className={styles.heroVisual} aria-hidden="true">
            <div className={styles.routeHalo} />
            <VisualCard className={styles.phoneCard}>
              <div className={styles.phoneTop}>
                <span><Image src="/favicon.svg" alt="" width={24} height={24} />AzylGo</span>
                <i /><i /><i />
              </div>
              <div className={styles.messageUser}>
                <Icon name="person" />
                <strong>{landing.problems.items[2]}</strong>
              </div>
              <div className={styles.messageSystem}>
                <Image src="/favicon.svg" alt="" width={30} height={30} />
                <strong>{landing.hero.checking}</strong>
              </div>
              <div className={styles.messageResult}>
                <Icon name="arrow" className={styles.directionalIcon} />
                <strong>{landing.journey.items[2]}</strong>
              </div>
              <div className={styles.progressLine}><span /><span /><span /></div>
            </VisualCard>
            <div className={styles.routePath}>
              <span className={styles.routeStart}><Icon name="chat" /></span>
              <i /><b /><i /><b />
              <span className={styles.routeFinish}><Icon name="task" /></span>
            </div>
          </div>
        </section>

        <section className={styles.problems} aria-labelledby="problems-title">
          <h2 id="problems-title">{landing.problems.title}</h2>
          <div className={styles.problemGrid} aria-label={landing.problems.aria}>
            {landing.problems.items.map((item, index) => (
              <Link
                className={styles.problemCard}
                href={links.signUp}
                key={item}
                aria-label={`${landing.navigation.register}: ${item}`}
              >
                <span className={styles.problemIcon}><Icon name={problemIcons[index]} /></span>
                <strong>{item}</strong>
                <ActionArrow />
              </Link>
            ))}
          </div>
        </section>

        <section className={styles.journey} aria-labelledby="journey-title">
          <h2 id="journey-title">{landing.journey.title}</h2>
          <ol className={styles.journeyLine} aria-label={landing.journey.aria}>
            {landing.journey.items.map((item, index) => (
              <li key={item}>
                <span><Icon name={journeyIcons[index]} /></span>
                <strong>{item}</strong>
              </li>
            ))}
          </ol>
        </section>

        <section className={styles.workspace} aria-labelledby="workspace-title">
          <div className={styles.workspaceIntro}>
            <p className={styles.eyebrow}>{landing.workspace.eyebrow}</p>
            <h2 id="workspace-title">{landing.workspace.title}</h2>
            <p>{landing.workspace.lead}</p>
          </div>
          <div className={styles.workspacePreview}>
            <aside aria-hidden="true">
              <Image src="/favicon.svg" alt="" width={34} height={34} />
              {workspaceIcons.slice(0, 4).map((icon) => <span key={icon}><Icon name={icon} /></span>)}
            </aside>
            <div className={styles.workspaceGrid}>
              {landing.workspace.items.map((item, index) => (
                <VisualCard className={styles.workspaceCard} key={item}>
                  <span><Icon name={workspaceIcons[index]} /></span>
                  <strong>{item}</strong>
                  {index === 0 && <div className={styles.documentMiniatures}><i /><i /><i /></div>}
                  {index === 1 && <div className={styles.dateMiniature}><b>12</b><span>05</span></div>}
                  {index === 2 && <div className={styles.taskMiniature}><i /><i /></div>}
                  {index === 3 && <div className={styles.statusMiniature}><i /><i /><i /></div>}
                  {index === 4 && <div className={styles.personMiniature}><i /><i /></div>}
                </VisualCard>
              ))}
            </div>
          </div>
        </section>

        <section className={styles.trust} aria-label={landing.trust.aria}>
          {landing.trust.items.map((item, index) => (
            <div key={item}>
              <span><Icon name={index === 0 ? "language" : index === 1 ? "shield" : "person"} /></span>
              <strong>{item}</strong>
            </div>
          ))}
        </section>

        <section className={styles.professionals} aria-labelledby="professionals-title">
          <div className={styles.professionalCopy}>
            <p className={styles.eyebrow}>{landing.professionals.eyebrow}</p>
            <h2 id="professionals-title">{landing.professionals.title}</h2>
            <p>{landing.professionals.lead}</p>
            <Link className={styles.secondaryButton} href={links.signUp}>
              {landing.professionals.action}
              <ActionArrow />
            </Link>
          </div>
          <ol className={styles.professionalFlow} aria-label={landing.professionals.stepsAria}>
            {landing.professionals.steps.map((step, index) => (
              <li key={step}>
                <span><Icon name={professionalIcons[index]} /></span>
                <strong>{step}</strong>
              </li>
            ))}
          </ol>
        </section>

        <section className={styles.finalCta} aria-labelledby="final-title">
          <div className={styles.finalRoute} aria-hidden="true">
            <span /><i /><span /><i /><b><Icon name="task" /></b>
          </div>
          <h2 id="final-title">{landing.finalCta.title}</h2>
          <Link className={styles.finalButton} href={links.signUp}>
            {landing.finalCta.primary}
            <ActionArrow />
          </Link>
        </section>
      </main>

      <footer className={styles.footer} aria-label={landing.footer.navigationAria}>
        <Image src="/azylgo-logo.svg" alt="AzylGo" width={145} height={42} />
        <p>{landing.footer.independence}</p>
        <nav>
          <Link href="/polityka-prywatnosci" hrefLang="pl">{landing.footer.privacy}</Link>
          <Link href={links.signIn}>{landing.navigation.signIn}</Link>
          <Link href={links.signUp}>{landing.navigation.register}</Link>
        </nav>
      </footer>
    </div>
  );
}
