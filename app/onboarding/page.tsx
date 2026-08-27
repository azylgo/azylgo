import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { redirect } from "next/navigation";
import { resolveAuthPageLocale } from "../components/auth-page-locale";
import { intakeR1Messages } from "../content/intake-r1";
import { getIntakeR1State } from "../../db/intake-r1";
import { ensureAccount } from "../../db/portal";
import { getPortalUser } from "../../lib/portal-auth";
import { legacyV118Locale, type AzylGoLocale } from "../../lib/azylgo-locale";
import AccountLocaleSelect from "../konto/AccountLocaleSelect";
import IntakeR1 from "../konto/IntakeR1";
import SelfAccountActions from "../konto/SelfAccountActions";
import AccountModeStep from "./AccountModeStep";
import styles from "./onboarding.module.css";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

function OnboardingHeader({ locale }: { locale: AzylGoLocale }) {
  return (
    <header className={`navigator-header ${styles.header}`}>
      <Link href="/" className={`navigator-brand ${styles.brand}`} aria-label="AzylGo">
        <Image src="/azylgo-logo.svg" alt="AzylGo" width={131} height={38} priority />
      </Link>
      <div className={styles.meta}>
        <AccountLocaleSelect locale={locale} />
        <SelfAccountActions locale={locale} />
      </div>
    </header>
  );
}

function OnboardingUnavailable({ locale }: { locale: AzylGoLocale }) {
  const messages = intakeR1Messages(locale);
  return (
    <main className="account-page">
      <OnboardingHeader locale={locale} />
      <section className="account-closed" role="alert">
        <p className="navigator-eyebrow">AzylGo</p>
        <h1>{messages.saveFailed}</h1>
        <Link className="button button-primary" href="/onboarding">
          {messages.retry}<span aria-hidden="true">→</span>
        </Link>
      </section>
    </main>
  );
}

export default async function OnboardingPage() {
  const user = await getPortalUser();
  if (!user) redirect("/logowanie?returnTo=%2Fonboarding");

  const locale = (await resolveAuthPageLocale(undefined, user)).locale;
  if (!user.emailVerified) {
    redirect(`/potwierdz-email?lang=${encodeURIComponent(locale)}&returnTo=%2Fonboarding`);
  }

  let accountContext: Awaited<ReturnType<typeof ensureAccount>>;
  try {
    accountContext = await ensureAccount(user);
  } catch {
    console.error(JSON.stringify({ event: "onboarding.account_load_failed" }));
    return <OnboardingUnavailable locale={locale} />;
  }

  if (accountContext.account.roles.length === 0) {
    return (
      <main className="account-page">
        <OnboardingHeader locale={locale} />
        <AccountModeStep locale={locale} persistenceLocale={legacyV118Locale(locale)} />
      </main>
    );
  }

  if (accountContext.account.mode !== "self") redirect("/konto");

  let initialState: Awaited<ReturnType<typeof getIntakeR1State>>;
  try {
    initialState = await getIntakeR1State(user, accountContext.account);
  } catch {
    console.error(JSON.stringify({ event: "onboarding.intake_load_failed" }));
    return <OnboardingUnavailable locale={locale} />;
  }

  if (initialState.status === "documents") redirect("/konto");

  return (
    <main className="account-page">
      <OnboardingHeader locale={locale} />
      <IntakeR1
        completionHref="/konto"
        initialLocale={locale}
        initialState={initialState}
      />
    </main>
  );
}
