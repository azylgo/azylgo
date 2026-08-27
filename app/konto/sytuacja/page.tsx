import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { resolveAuthPageLocale } from "../../components/auth-page-locale";
import { intakeR1Messages } from "../../content/intake-r1";
import { getIntakeR1State } from "../../../db/intake-r1";
import { ensureAccount } from "../../../db/portal";
import { authRuntimeAvailable, ensureAuthReady } from "../../../lib/auth";
import { getPortalUser } from "../../../lib/portal-auth";
import type { AzylGoLocale } from "../../../lib/azylgo-locale";
import AccountLocaleSelect from "../AccountLocaleSelect";
import SelfAccountActions from "../SelfAccountActions";
import IntakeR1SituationCorrection from "./IntakeR1SituationCorrection";
import headerStyles from "../../onboarding/onboarding.module.css";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

async function hasUnverifiedSession() {
  if (!authRuntimeAvailable()) return false;
  try {
    const session = await (await ensureAuthReady()).api.getSession({
      headers: await headers(),
    });
    return Boolean(session?.user?.id && session.user.email && !session.user.emailVerified);
  } catch {
    return false;
  }
}

function Header({ locale }: { locale: AzylGoLocale }) {
  const copy = intakeR1Messages(locale);
  return (
    <header className={`navigator-header ${headerStyles.header}`}>
      <Link
        aria-label="AzylGo"
        className={`navigator-brand ${headerStyles.brand}`}
        href="/"
      >
        <Image src="/azylgo-logo.svg" alt="AzylGo" width={131} height={38} priority />
      </Link>
      <div className={headerStyles.meta}>
        <Link href="/konto">{copy.back}</Link>
        <AccountLocaleSelect locale={locale} />
        <SelfAccountActions locale={locale} />
      </div>
    </header>
  );
}

function Unavailable({ locale }: { locale: AzylGoLocale }) {
  const messages = intakeR1Messages(locale);
  return (
    <main className="account-page">
      <Header locale={locale} />
      <section className="account-closed" role="alert">
        <p className="navigator-eyebrow">AzylGo</p>
        <h1>{messages.saveFailed}</h1>
        <Link className="button button-primary" href="/konto/sytuacja">
          {messages.retry}<span aria-hidden="true">→</span>
        </Link>
      </section>
    </main>
  );
}

export default async function SituationPage() {
  const user = await getPortalUser();
  if (!user) {
    if (await hasUnverifiedSession()) {
      redirect("/potwierdz-email?returnTo=%2Fkonto%2Fsytuacja");
    }
    redirect("/logowanie?returnTo=%2Fkonto%2Fsytuacja");
  }

  const locale = (await resolveAuthPageLocale(undefined, user)).locale;
  let accountContext: Awaited<ReturnType<typeof ensureAccount>>;
  try {
    accountContext = await ensureAccount(user);
  } catch {
    console.error(JSON.stringify({ event: "account.situation_account_load_failed" }));
    return <Unavailable locale={locale} />;
  }
  if (accountContext.account.mode !== "self") redirect("/konto");

  let initialState: Awaited<ReturnType<typeof getIntakeR1State>>;
  try {
    initialState = await getIntakeR1State(user, accountContext.account);
  } catch {
    console.error(JSON.stringify({ event: "account.situation_intake_load_failed" }));
    return <Unavailable locale={locale} />;
  }
  if (initialState.status !== "documents") redirect("/onboarding");

  return (
    <main className="account-page">
      <Header locale={locale} />
      <IntakeR1SituationCorrection
        initialLocale={locale}
        initialState={initialState}
      />
    </main>
  );
}
