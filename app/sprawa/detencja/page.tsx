import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { redirect } from "next/navigation";
import { resolveAuthPageLocale } from "../../components/auth-page-locale";
import { detentionUrgentMessages } from "../../content/detention-urgent-r1";
import { postOnboardingHierarchyMessages } from "../../content/account-home-r2";
import { getIntakeR1State } from "../../../db/intake-r1";
import { ensureAccount } from "../../../db/portal";
import { AZYLGO_LOCALE_META } from "../../../lib/azylgo-locale";
import { LEGAL_SOURCES } from "../../../lib/legal-assurance";
import { getPortalUser } from "../../../lib/portal-auth";
import { resolvePostOnboardingPolicy } from "../../../lib/post-onboarding-hierarchy";
import AccountLocaleSelect from "../../konto/AccountLocaleSelect";
import DetentionSessionGuard from "../../konto/DetentionSessionGuard";
import SelfAccountActions from "../../konto/SelfAccountActions";
import styles from "./detention-urgent.module.css";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

const SOURCES = [
  LEGAL_SOURCES.emergency112,
  LEGAL_SOURCES.udscLegalAid,
  LEGAL_SOURCES.ombudsmanDetention,
] as const;

export default async function DetentionPage() {
  const user = await getPortalUser();
  if (!user) redirect("/logowanie?returnTo=%2Fsprawa%2Fdetencja");

  const locale = (await resolveAuthPageLocale(undefined, user)).locale;
  const localeMeta = AZYLGO_LOCALE_META[locale];
  const copy = detentionUrgentMessages(locale);
  const accountContext = await ensureAccount(user);
  if (accountContext.account.mode !== "self") redirect("/konto");

  const intake = await getIntakeR1State(user, accountContext.account);
  if (intake.status !== "documents") redirect("/onboarding");
  const policy = resolvePostOnboardingPolicy(intake.input);
  if (!policy || policy.location !== "detention") redirect("/konto");
  const hierarchy = postOnboardingHierarchyMessages(locale, policy);

  return (
    <main className={styles.page} lang={localeMeta.htmlLang} dir={localeMeta.direction}>
      <DetentionSessionGuard locale={locale} />
      <header className={styles.header}>
        <Link href="/" className={styles.brand} aria-label="AzylGo">
          <Image src="/azylgo-logo.svg" alt="AzylGo" width={131} height={38} priority />
        </Link>
        <div className={styles.headerActions}>
          <AccountLocaleSelect locale={locale} />
          <SelfAccountActions locale={locale} />
        </div>
      </header>

      <div className={styles.shell}>
        <section className={styles.hero} aria-labelledby="detention-title">
          <p className={styles.eyebrow}>{copy.eyebrow}</p>
          <h1 id="detention-title">{hierarchy.title}</h1>
          <p className={styles.lead}>{hierarchy.lead}</p>
          <dl className={styles.facts}>
            <div><dt>{hierarchy.locationLabel}</dt><dd>{hierarchy.locationValue}</dd></div>
            <div><dt>{hierarchy.procedureLabel}</dt><dd>{hierarchy.procedureValue}</dd></div>
          </dl>
        </section>

        <section className={styles.steps} aria-label={copy.eyebrow}>
          <article className={styles.emergency}>
            <span className={styles.number} aria-hidden="true">01</span>
            <div>
              <h2>{copy.immediateTitle}</h2>
              <p>{copy.immediateText}</p>
              <p className={styles.detail}>{copy.tellStaff}</p>
              <a className={styles.callButton} href="tel:112">{copy.call112}</a>
            </div>
          </article>

          <article className={styles.step}>
            <span className={styles.number} aria-hidden="true">02</span>
            <div><h2>{copy.legalTitle}</h2><p>{copy.legalText}</p></div>
          </article>

          <article className={styles.step}>
            <span className={styles.number} aria-hidden="true">03</span>
            <div><h2>{copy.documentsTitle}</h2><p>{copy.documentsText}</p></div>
          </article>
        </section>

        <aside className={styles.boundary} role="note">
          <strong>{copy.reviewRequired}</strong>
          <p>{hierarchy.boundary}</p>
        </aside>

        <section className={styles.sources} aria-labelledby="detention-sources">
          <h2 id="detention-sources">{copy.sourcesTitle}</h2>
          <div className={styles.sourceGrid}>
            {SOURCES.map((source) => (
              <a key={source.url} href={source.url} target="_blank" rel="noreferrer">
                <strong>{source.authority}</strong>
                <span>{copy.officialInformation}<span aria-hidden="true">↗</span></span>
              </a>
            ))}
          </div>
        </section>

        <footer className={styles.footer}>
          <Link href="/konto"><span aria-hidden="true">←</span>{copy.backAccount}</Link>
        </footer>
      </div>
    </main>
  );
}
