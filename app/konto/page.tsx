import Link from "next/link";
import { getMessages } from "../content";
import { handoverPl } from "../content/handover-pl";
import { v118NavigationPl } from "../content/v118-navigation-pl";
import { getDashboard } from "../../db/portal";
import { getV118WorkspaceState } from "../../db/v118";
import { cleanupExpiredV118Uploads } from "../../db/v118-cleanup";
import { canOpenV118Review } from "../../db/v118-review-policy";
import { getV122LegalCoreState } from "../../db/v122-legal-core";
import { getV127LegalWorkspaceState } from "../../db/v127-legal-workspace";
import { getPortalUser } from "../../lib/portal-auth";
import { AZYLGO_RELEASE } from "../../lib/release";
import { isV118Enabled } from "../../lib/v118-feature";
import { supplementalFlowApplies } from "../../lib/v118-supplemental";
import AccountDashboard from "./AccountDashboard";
import ProfileHandoverManager from "./ProfileHandoverManager";
import V118Onboarding from "./V118Onboarding";
import V118Timeline from "./V118Timeline";
import V118Workspace from "./V118Workspace";
import V122LegalMap from "./V122LegalMap";
import V127LegalWorkspace from "./V127LegalWorkspace";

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
      <Link href="/" className="navigator-brand" aria-label="AzylGo"><img src="/azylgo-logo.svg" alt="AzylGo" /></Link>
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

    let v118State: Awaited<ReturnType<typeof getV118WorkspaceState>> | null = null;
    try {
      v118State = await getV118WorkspaceState(user, dashboard);
    } catch (error) {
      console.error("account.v118", error);
    }

    if (!v118State) return <AccountUnavailable retry />;

    let v122LegalState: Awaited<ReturnType<typeof getV122LegalCoreState>> | null = null;
    let v127LegalState: Awaited<ReturnType<typeof getV127LegalWorkspaceState>> | null = null;
    if (v118State.onboardingCompleted) {
      try {
        v122LegalState = await getV122LegalCoreState(user, { dashboard, workspace: v118State });
        v127LegalState = await getV127LegalWorkspaceState(user, {
          dashboard,
          workspace: v118State,
          legalCore: v122LegalState,
        });
      } catch (error) {
        console.error("account.v127_legal_workspace", error);
      }
    }

    const showReconstruction = v118State.onboardingCompleted && supplementalFlowApplies(v118State.onboarding);
    return (
      <main className="account-page">
        <Header
          showAccess={dashboard.profiles.length > 0}
          showSituation={v118State.onboardingCompleted}
          showReconstruction={showReconstruction}
        />
        {v118State.onboardingCompleted ? (
          <>
            {v127LegalState && (
              <V127LegalWorkspace
                initialState={v127LegalState}
                applicantName={
                  dashboard.profiles.find((profile) => profile.id === v118State.profileId)?.fullName
                  ?? dashboard.account.displayName
                }
              />
            )}
            {v122LegalState && <V122LegalMap state={v122LegalState} showPrimaryAction={!v127LegalState} />}
            <V118Workspace initialState={v118State} dashboard={dashboard} showPrimaryAction={!v127LegalState} />
            <V118Timeline state={v118State} />
          </>
        ) : <V118Onboarding initialState={v118State} />}
      </main>
    );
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
