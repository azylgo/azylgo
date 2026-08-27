import Image from "next/image";
import Link from "next/link";
import { redirect } from "next/navigation";
import { resolveAuthPageLocale } from "../components/auth-page-locale";
import { getMessages } from "../content";
import { handoverPl } from "../content/handover-pl";
import { v118NavigationPl } from "../content/v118-navigation-pl";
import { getIntakeDocumentState } from "../../db/intake-documents";
import { getIntakeR1State } from "../../db/intake-r1";
import { getLifeToLawState } from "../../db/life-to-law";
import { ensureAccount, getDashboard } from "../../db/portal";
import { canOpenV118Review } from "../../db/v118-review-policy";
import { getPortalUser } from "../../lib/portal-auth";
import type { AzylGoLocale } from "../../lib/azylgo-locale";
import { AZYLGO_RELEASE } from "../../lib/release";
import { isIntakeR1Enabled, isReviewUiEnabled } from "../../lib/intake-r1-feature";
import { isLifeToLawEnabled } from "../../lib/life-to-law-feature";
import { isV118Enabled } from "../../lib/v118-feature";
import AccountDashboard from "./AccountDashboard";
import AccountLocaleSelect from "./AccountLocaleSelect";
import AccountWorkspaceR2 from "./AccountWorkspaceR2";
import ProfileHandoverManager from "./ProfileHandoverManager";
import SelfAccountActions from "./SelfAccountActions";
import selfChromeStyles from "./SelfAccountActions.module.css";

export const dynamic = "force-dynamic";

const messages = getMessages("pl");
const c = messages.account;

function Header({
  showAccess = false,
  showHandover = false,
  showReview = false,
  showReconstruction = false,
  showSituation = false,
}: {
  showAccess?: boolean;
  showHandover?: boolean;
  showReview?: boolean;
  showReconstruction?: boolean;
  showSituation?: boolean;
}) {
  return (
    <header className="navigator-header">
      <Link href="/" className="navigator-brand" aria-label="AzylGo"><Image src="/azylgo-logo.svg" alt="AzylGo" width={131} height={38} priority /></Link>
      <div className="navigator-header-meta">
        {showSituation && <Link href="/konto/sytuacja">{v118NavigationPl.editSituation}</Link>}
        {showReconstruction && <Link href="/konto/rekonstrukcja">Uzupełnij sytuację</Link>}
        {showAccess && <Link href="/konto/dostep">{v118NavigationPl.accessManagement}</Link>}
        {showHandover && <Link href="/konto#profile-handover">{handoverPl.helper.navigationLabel}</Link>}
        {showReview && <Link href="/konto/review">Kontrola spraw</Link>}
        <span>AzylGo {AZYLGO_RELEASE}</span><span className="language-static">{c.languageShort}</span>
      </div>
    </header>
  );
}

function SelfHeader({ locale }: { locale: AzylGoLocale }) {
  return (
    <header className="navigator-header">
      <Link href="/" className="navigator-brand" aria-label="AzylGo">
        <Image src="/azylgo-logo.svg" alt="AzylGo" width={131} height={38} priority />
      </Link>
      <div className={`navigator-header-meta ${selfChromeStyles.selfMeta}`}>
        <span>AzylGo {AZYLGO_RELEASE}</span>
        <AccountLocaleSelect locale={locale} />
        <SelfAccountActions locale={locale} />
      </div>
    </header>
  );
}

function AccountUnavailable({ retry = false }: { retry?: boolean }) {
  return (
    <main className="account-page">
      <Header />
      <section className="account-closed">
        <p className="navigator-eyebrow">{c.unavailable.eyebrow}</p>
        <h1>{c.unavailable.title}</h1>
        <p>{c.unavailable.lead}</p>
        <Link className="button button-primary" href={retry ? "/konto" : "/"}>
          {retry ? "Spróbuj ponownie" : c.unavailable.back}<span aria-hidden="true">→</span>
        </Link>
      </section>
    </main>
  );
}

export default async function AccountPage() {
  const user = await getPortalUser();
  if (!user) {
    return (
      <main className="account-page">
        <Header />
        <section className="account-closed">
          <p className="navigator-eyebrow">{c.closed.eyebrow}</p>
          <h1>{c.closed.title}</h1>
          <p>{c.closed.lead}</p>
          <div className="account-login-actions"><Link className="button button-primary" href="/logowanie">{c.closed.signIn}<span aria-hidden="true">→</span></Link><Link className="button button-secondary" href="/rejestracja">{c.closed.register}</Link></div>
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

  if (!accountContext) return <AccountUnavailable />;

  if (accountContext.account.mode === "self") {
    if (!user.emailVerified) return <AccountUnavailable />;
    let locale: AzylGoLocale;
    let intake: Awaited<ReturnType<typeof getIntakeR1State>>;
    try {
      [locale, intake] = await Promise.all([
        resolveAuthPageLocale(undefined, user).then((result) => result.locale),
        getIntakeR1State(user, accountContext.account),
      ]);
    } catch {
      console.error(JSON.stringify({ event: "account.onboarding_gate_load_failed" }));
      return <AccountUnavailable retry />;
    }

    if (intake.status !== "documents") redirect("/onboarding");
    if (!isLifeToLawEnabled()) return <AccountUnavailable />;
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
      return <AccountUnavailable retry />;
    }
    if (!initialWorkspace) return <AccountUnavailable retry />;
    return (
      <main className="account-page">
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

  let dashboard = null;
  try {
    dashboard = await getDashboard(user, accountContext);
  } catch {
    console.error(JSON.stringify({ event: "account.dashboard_load_failed" }));
  }
  if (!dashboard) return <AccountUnavailable />;

  const v118Enabled = isV118Enabled();
  let showReview = false;
  if (v118Enabled && isReviewUiEnabled()) {
    try {
      showReview = await canOpenV118Review(user);
    } catch {
      console.error(JSON.stringify({ event: "account.review_navigation_failed" }));
    }
  }

  const showHandover = dashboard.account.mode === "helper"
    && dashboard.profiles.some((profile) => profile.accessRole === "creator");
  return (
    <main className="account-page">
      <Header showHandover={showHandover} showReview={showReview} />
      <AccountDashboard initialDashboard={dashboard} />
      {showHandover && (
        <div id="profile-handover">
          <ProfileHandoverManager initialDashboard={dashboard} />
        </div>
      )}
    </main>
  );
}
