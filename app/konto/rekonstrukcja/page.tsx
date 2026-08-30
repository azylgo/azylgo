import Link from "next/link";
import { redirect } from "next/navigation";
import { getDashboard } from "../../../db/portal";
import { getV118WorkspaceState } from "../../../db/v118";
import { getPortalUser } from "../../../lib/portal-auth";
import { isV118Enabled } from "../../../lib/v118-feature";
import { AZYLGO_RELEASE } from "../../../lib/release";
import { supplementalFlowApplies } from "../../../lib/v118-supplemental";
import { v118SupplementalPl } from "../../content/v118-supplemental-pl";
import V118SupplementalInterview from "../V118SupplementalInterview";

export const dynamic = "force-dynamic";

function Header() {
  return (
    <header className="navigator-header">
      <Link href="/" className="navigator-brand" aria-label="AzylGo"><img src="/azylgo-logo.svg" alt="AzylGo" /></Link>
      <div className="navigator-header-meta"><span>AzylGo {AZYLGO_RELEASE}</span><span className="language-static">{v118SupplementalPl.chrome.languageShort}</span></div>
    </header>
  );
}

function ClosedState({ title, lead, href = "/konto", action = v118SupplementalPl.closed.defaultAction }: {
  title: string;
  lead?: string;
  href?: string;
  action?: string;
}) {
  return (
    <main className="account-page" lang="pl">
      <Header />
      <section className="account-closed">
        <h1>{title}</h1>
        {lead && <p>{lead}</p>}
        <Link className="button button-primary" href={href}>{action}</Link>
      </section>
    </main>
  );
}

export default async function ReconstructionPage() {
  const user = await getPortalUser();
  if (!user) {
    return <ClosedState title={v118SupplementalPl.closed.signInTitle} href="/logowanie" action={v118SupplementalPl.closed.signInAction} />;
  }
  if (!isV118Enabled()) {
    return <ClosedState title={v118SupplementalPl.closed.disabledTitle} href="/konto" action={v118SupplementalPl.closed.disabledAction} />;
  }

  const dashboard = await getDashboard(user);
  if (dashboard.account.mode === "self") redirect("/konto");
  let state: Awaited<ReturnType<typeof getV118WorkspaceState>> | null = null;
  try {
    state = await getV118WorkspaceState(user);
  } catch (error) {
    console.error("v118.reconstruction_page", error);
  }

  if (!state) {
    return (
      <ClosedState
        title={v118SupplementalPl.closed.loadFailedTitle}
        lead={v118SupplementalPl.closed.loadFailedLead}
      />
    );
  }
  if (!state.onboardingCompleted || !supplementalFlowApplies(state.onboarding)) {
    return (
      <ClosedState
        title={v118SupplementalPl.closed.notApplicableTitle}
        lead={v118SupplementalPl.closed.notApplicableLead}
      />
    );
  }

  return <main className="account-page" lang="pl"><Header /><V118SupplementalInterview initialState={state} /></main>;
}
