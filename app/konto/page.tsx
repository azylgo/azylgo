import Link from "next/link";
import { getMessages } from "../content";
import { v118NavigationPl } from "../content/v118-navigation-pl";
import { getDashboard } from "../../db/portal";
import { getV118WorkspaceState } from "../../db/v118";
import { cleanupExpiredV118Uploads } from "../../db/v118-cleanup";
import { canOpenV118Review } from "../../db/v118-review-policy";
import { getPortalUser } from "../../lib/portal-auth";
import { isV118Enabled } from "../../lib/v118-feature";
import { supplementalFlowApplies } from "../../lib/v118-supplemental";
import AccountDashboard from "./AccountDashboard";
import V118Onboarding from "./V118Onboarding";
import V118Timeline from "./V118Timeline";
import V118Workspace from "./V118Workspace";

export const dynamic = "force-dynamic";

const messages = getMessages("pl");
const c = messages.account;

function Header({
  showReview = false,
  showReconstruction = false,
  showSituation = false,
}: {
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
        {showReview && <Link href="/konto/review">Kontrola spraw</Link>}
        <span>{c.version}</span><span className="language-static">{c.languageShort}</span>
      </div>
    </header>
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

  if (!dashboard) {
    return (
      <main className="account-page">
        <Header />
        <section className="account-closed">
          <p className="navigator-eyebrow">{c.unavailable.eyebrow}</p>
          <h1>{c.unavailable.title}</h1>
          <p>{c.unavailable.lead}</p>
          <Link className="button button-primary" href="/">{c.unavailable.back}<span aria-hidden="true">→</span></Link>
        </section>
      </main>
    );
  }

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
      try {
        await cleanupExpiredV118Uploads(user);
      } catch (cleanupError) {
        console.error("account.v118_cleanup", cleanupError);
      }
      const v118State = await getV118WorkspaceState(user, dashboard);
      const showReconstruction = v118State.onboardingCompleted && supplementalFlowApplies(v118State.onboarding);
      return (
        <main className="account-page">
          <Header showSituation={v118State.onboardingCompleted} showReconstruction={showReconstruction} />
          {v118State.onboardingCompleted ? (
            <>
              <V118Workspace initialState={v118State} dashboard={dashboard} />
              <V118Timeline state={v118State} />
            </>
          ) : <V118Onboarding initialState={v118State} />}
        </main>
      );
    } catch (error) {
      console.error("account.v118", error);
      return (
        <main className="account-page">
          <Header />
          <section className="account-closed">
            <p className="navigator-eyebrow">{c.unavailable.eyebrow}</p>
            <h1>{c.unavailable.title}</h1>
            <p>{c.unavailable.lead}</p>
            <Link className="button button-primary" href="/konto">Spróbuj ponownie<span aria-hidden="true">→</span></Link>
          </section>
        </main>
      );
    }
  }

  return <main className="account-page"><Header showReview={showReview} /><AccountDashboard initialDashboard={dashboard} /></main>;
}
