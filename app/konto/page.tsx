import Image from "next/image";
import Link from "next/link";
import { redirect } from "next/navigation";
import { resolveAuthPageLocale } from "../components/auth-page-locale";
import {
  getLegacyWorkspaceMessages,
  legacyWorkspaceLocale,
} from "../content";
import { accountStatusR1Messages } from "../content/account-status-r1";
import { handoverPl } from "../content/handover-pl";
import { intakeR1SituationMessages } from "../content/intake-r1-situation";
import { v118NavigationPl } from "../content/v118-navigation-pl";
import { getIntakeDocumentState } from "../../db/intake-documents";
import { getIntakeR1State } from "../../db/intake-r1";
import { getLifeToLawState } from "../../db/life-to-law";
import {
  ensureAccount,
  getDashboard,
  isIntakeR1SelfAccount,
} from "../../db/portal";
import { getPortalUser } from "../../lib/portal-auth";
import {
  AZYLGO_LOCALE_META,
  type AzylGoLocale,
} from "../../lib/azylgo-locale";
import {
  AZYLGO_CAPABILITY_LOCALES,
  supportsAzylGoCapability,
} from "../../lib/i18n-capabilities";
import { AZYLGO_RELEASE } from "../../lib/release";
import { isIntakeR1Enabled } from "../../lib/intake-r1-feature";
import { isLifeToLawEnabled } from "../../lib/life-to-law-feature";
import AccountDashboard from "./AccountDashboard";
import AccountLocaleSelect from "./AccountLocaleSelect";
import AccountWorkspaceR2 from "./AccountWorkspaceR2";
import CapabilityLanguageBoundary from "../components/CapabilityLanguageBoundary";
import ProfileHandoverManager from "./ProfileHandoverManager";
import SelfAccountActions from "./SelfAccountActions";
import selfChromeStyles from "./SelfAccountActions.module.css";

export const dynamic = "force-dynamic";

const messages = getLegacyWorkspaceMessages();
const c = messages.account;

function Header({
  showAccess = false,
  showHandover = false,
  showReconstruction = false,
  showSituation = false,
}: {
  showAccess?: boolean;
  showHandover?: boolean;
  showReconstruction?: boolean;
  showSituation?: boolean;
}) {
  return (
    <header className="navigator-header">
      <Link href="/" className="navigator-brand" aria-label="AzylGo"><Image src="/azylgo-logo.svg" alt="AzylGo" width={131} height={38} priority /></Link>
      <div className="navigator-header-meta">
        {showSituation && <Link href="/konto/sytuacja">{v118NavigationPl.editSituation}</Link>}
        {showReconstruction && <Link href="/konto/rekonstrukcja">{v118NavigationPl.completeSituation}</Link>}
        {showAccess && <Link href="/konto/dostep">{v118NavigationPl.accessManagement}</Link>}
        {showHandover && <Link href="/konto#profile-handover">{handoverPl.helper.navigationLabel}</Link>}
        <span>AzylGo {AZYLGO_RELEASE}</span><span className="language-static">{c.languageShort}</span>
      </div>
    </header>
  );
}

function SelfHeader({ locale }: { locale: AzylGoLocale }) {
  const situationCopy = intakeR1SituationMessages(locale);
  return (
    <header className="navigator-header">
      <Link href="/" className="navigator-brand" aria-label="AzylGo">
        <Image src="/azylgo-logo.svg" alt="AzylGo" width={131} height={38} priority />
      </Link>
      <div className={`navigator-header-meta ${selfChromeStyles.selfMeta}`}>
        <Link href="/konto/sytuacja">{situationCopy.navigation}</Link>
        {supportsAzylGoCapability("legacyWorkspace", locale) && (
          <Link href="/konto/dostep">{v118NavigationPl.accessManagement}</Link>
        )}
        <span>AzylGo {AZYLGO_RELEASE}</span>
        <AccountLocaleSelect locale={locale} />
        <SelfAccountActions locale={locale} />
      </div>
    </header>
  );
}

function StatusHeader() {
  return (
    <header className="navigator-header">
      <Link href="/" className="navigator-brand" aria-label="AzylGo">
        <Image src="/azylgo-logo.svg" alt="AzylGo" width={131} height={38} priority />
      </Link>
      <div className="navigator-header-meta"><span>AzylGo {AZYLGO_RELEASE}</span></div>
    </header>
  );
}

function AccountUnavailable({
  locale,
  retry = false,
}: {
  locale: AzylGoLocale;
  retry?: boolean;
}) {
  const copy = accountStatusR1Messages(locale);
  const localeMeta = AZYLGO_LOCALE_META[locale];
  return (
    <main className="account-page" lang={localeMeta.htmlLang} dir={localeMeta.direction}>
      <StatusHeader />
      <section className="account-closed">
        <p className="navigator-eyebrow">{copy.unavailableEyebrow}</p>
        <h1>{copy.unavailableTitle}</h1>
        <p>{copy.unavailableLead}</p>
        <Link className="button button-primary" href={retry ? "/konto" : "/"}>
          {retry ? copy.retry : copy.backHome}<span aria-hidden="true">→</span>
        </Link>
      </section>
    </main>
  );
}

export default async function AccountPage() {
  const user = await getPortalUser();
  if (!user) {
    const locale = (await resolveAuthPageLocale(undefined)).locale;
    const localeMeta = AZYLGO_LOCALE_META[locale];
    const copy = accountStatusR1Messages(locale);
    return (
      <main className="account-page" lang={localeMeta.htmlLang} dir={localeMeta.direction}>
        <StatusHeader />
        <section className="account-closed">
          <p className="navigator-eyebrow">{copy.closedEyebrow}</p>
          <h1>{copy.closedTitle}</h1>
          <p>{copy.closedLead}</p>
          <div className="account-login-actions"><Link className="button button-primary" href="/logowanie">{copy.signIn}<span aria-hidden="true">→</span></Link><Link className="button button-secondary" href="/rejestracja">{copy.register}</Link></div>
        </section>
      </main>
    );
  }

  let accountContext = null;
  try {
    accountContext = await ensureAccount(user);
  } catch {
    console.error(JSON.stringify({ event: "account.account_load_failed" }));
  }

  if (!accountContext) {
    const locale = (await resolveAuthPageLocale(undefined, user)).locale;
    return <AccountUnavailable locale={locale} />;
  }

  if (accountContext.account.roles.length === 0) redirect("/onboarding");

  if (isIntakeR1SelfAccount(accountContext.account)) {
    if (!user.emailVerified) {
      const locale = (await resolveAuthPageLocale(undefined, user)).locale;
      return <AccountUnavailable locale={locale} />;
    }
    let locale: AzylGoLocale;
    let intake: Awaited<ReturnType<typeof getIntakeR1State>>;
    try {
      [locale, intake] = await Promise.all([
        resolveAuthPageLocale(undefined, user).then((result) => result.locale),
        getIntakeR1State(user, accountContext.account),
      ]);
    } catch {
      console.error(JSON.stringify({ event: "account.onboarding_gate_load_failed" }));
      const fallbackLocale = (await resolveAuthPageLocale(undefined, user)).locale;
      return <AccountUnavailable locale={fallbackLocale} retry />;
    }

    if (intake.status !== "documents") redirect("/onboarding");
    if (!isLifeToLawEnabled()) return <AccountUnavailable locale={locale} />;
    const intakeEnabled = isIntakeR1Enabled();

    let initialWorkspace: {
      documents: Awaited<ReturnType<typeof getIntakeDocumentState>>;
      lifeToLaw: Awaited<ReturnType<typeof getLifeToLawState>>;
    } | null = null;
    try {
      const [documents, lifeToLaw] = await Promise.all([
        getIntakeDocumentState(user, accountContext.account),
        getLifeToLawState(user, accountContext.account),
      ]);
      initialWorkspace = { documents, lifeToLaw };
    } catch {
      console.error(JSON.stringify({ event: "account.workspace_load_failed" }));
      return <AccountUnavailable locale={locale} retry />;
    }
    if (!initialWorkspace) return <AccountUnavailable locale={locale} retry />;
    return (
      <main
        className="account-page"
        lang={AZYLGO_LOCALE_META[locale].htmlLang}
        dir={AZYLGO_LOCALE_META[locale].direction}
      >
        <SelfHeader locale={locale} />
        <AccountWorkspaceR2
          initialLocale={locale}
          initialIntakeState={intake}
          initialDocumentState={initialWorkspace.documents}
          initialLifeToLawState={initialWorkspace.lifeToLaw}
          intakeEnabled={intakeEnabled}
        />
      </main>
    );
  }

  const helperLocale = (await resolveAuthPageLocale(undefined, user)).locale;
  if (!supportsAzylGoCapability("legacyWorkspace", helperLocale)) {
    const localeMeta = AZYLGO_LOCALE_META[helperLocale];
    return (
      <main className="account-page" lang={localeMeta.htmlLang} dir={localeMeta.direction}>
        <StatusHeader />
        <CapabilityLanguageBoundary
          locale={helperLocale}
          supportedLocales={AZYLGO_CAPABILITY_LOCALES.legacyWorkspace}
          changeLanguageHref="/?pickLanguage=1"
        />
      </main>
    );
  }

  let dashboard = null;
  try {
    dashboard = await getDashboard(user, accountContext);
  } catch {
    console.error(JSON.stringify({ event: "account.dashboard_load_failed" }));
  }
  if (!dashboard) return <AccountUnavailable locale={helperLocale} />;

  const showHandover = dashboard.account.mode === "helper"
    && dashboard.profiles.some((profile) => profile.accessRole === "creator");
  return (
    <main className="account-page" lang={legacyWorkspaceLocale}>
      <Header showHandover={showHandover} />
      <AccountDashboard initialDashboard={dashboard} />
      {showHandover && (
        <div id="profile-handover">
          <ProfileHandoverManager initialDashboard={dashboard} />
        </div>
      )}
    </main>
  );
}
