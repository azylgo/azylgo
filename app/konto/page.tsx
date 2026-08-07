import Link from "next/link";
import { getMessages } from "../content";
import { handoverPl } from "../content/handover-pl";
import { v118NavigationPl } from "../content/v118-navigation-pl";
import { getDashboard } from "../../db/portal";
import { getV118AccountConfiguration } from "../../db/v118-account-configuration";
import { cleanupExpiredV118Uploads } from "../../db/v118-cleanup";
import { getV118WorkspaceStateWithContract } from "../../db/v118-onboarding";
import { canOpenV118Review } from "../../db/v118-review-policy";
import { getPortalUser } from "../../lib/portal-auth";
import { AZYLGO_RELEASE } from "../../lib/release";
import { isV118Enabled } from "../../lib/v118-feature";
import { V118_LOCALE_META, type V118Locale } from "../../lib/v118-locale";
import { supplementalFlowApplies } from "../../lib/v118-supplemental";
import AccountDashboard from "./AccountDashboard";
import ProfileHandoverManager from "./ProfileHandoverManager";
import V118Onboarding from "./V118Onboarding";
import V118Timeline from "./V118Timeline";
import V118Workspace from "./V118Workspace";

export const dynamic = "force-dynamic";

const messages = getMessages("pl");
const c = messages.account;

function Header({
  locale = "pl",
  showAccess = false,
  showHandover = false,
  showReview = false,
  showReconstruction = false,
  showSituation = false,
}: {
  locale?: V118Locale;
  showAccess?: boolean;
  showHandover?: boolean;
  showReview?: boolean;
  showReconstruction?: boolean;
  showSituation?: boolean;
}) {
  return (
    <header className="navigator-header">
      <Link href="/" className="navigator-brand" aria-label="AzylGo"><img src="/azylgo-logo.svg" alt="AzylGo" /></Link>
      <div className="navigator-header-meta">
        {showSituation && <Link href="/konto/sytuacja">{v118NavigationPl.editSituation}</Link>}
        {showReconstruction && <Link href="/konto/rekonstrukcja">Uzupełnij sytuację</Link>}
        {showAccess && <Link href="/konto/dostep">{v118NavigationPl.accessManagement}</Link>}
        {showHandover && <Link href="/konto#profile-handover">{handoverPl.helper.navigationLabel}</Link>}
        {showReview && <Link href="/konto/review">Kontrola spraw</Link>}
        <span>AzylGo {AZYLGO_RELEASE}</span><span className="language-static">{V118_LOCALE_META[locale].shortLabel}</span>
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

  let dashboard = null;
  try {
    dashboard = await getDashboard(user);
  } catch (error) {
    console.error("account.page", error);
  }

  if (!dashboard) return <AccountUnavailable />;

  const v118Enabled = isV118Enabled();
  let locale: V118Locale = "pl";
  if (v118Enabled) {
    try {
      locale = (await getV118AccountConfiguration(user)).locale;
    } catch (configurationError) {
      console.error("account.v118_configuration", configurationError);
    }
  }

  let showReview = false;
  if (v118Enabled) {
    try {
      showReview = await canOpenV118Review(user);
    } catch (reviewNavigationError) {
      console.error("account.v118_review_navigation", reviewNavigationError);
    }
  }

  if (v118Enabled && dashboard.account.mode === "self") {
    try {
      await cleanupExpiredV118Uploads(user);
    } catch (cleanupError) {
      console.error("account.v118_cleanup", cleanupError);
    }

    let v118State: Awaited<ReturnType<typeof getV118WorkspaceStateWithContract>> | null = null;
    try {
      v118State = await getV118WorkspaceStateWithContract(user);
    } catch (error) {
      console.error("account.v118", error);
    }

    if (!v118State) return <AccountUnavailable retry />;

    const showReconstruction = v118State.onboardingCompleted && supplementalFlowApplies(v118State.onboarding);
    return (
      <main className="account-page">
        <Header
          locale={locale}
          showAccess={dashboard.profiles.length > 0}
          showSituation={v118State.onboardingCompleted}
          showReconstruction={showReconstruction}
        />
        {v118State.onboardingCompleted ? (
          <>
            <V118Workspace initialState={v118State} dashboard={dashboard} />
            <V118Timeline state={v118State} />
          </>
        ) : <V118Onboarding initialState={v118State} initialLocale={locale} />}
      </main>
    );
  }

  const showHandover = dashboard.account.mode === "helper"
    && dashboard.profiles.some((profile) => profile.accessRole === "creator");
  return (
    <main className="account-page">
      <Header locale={locale} showHandover={showHandover} showReview={showReview} />
      <AccountDashboard initialDashboard={dashboard} />
      {showHandover && (
        <div id="profile-handover">
          <ProfileHandoverManager initialDashboard={dashboard} />
        </div>
      )}
    </main>
  );
}
