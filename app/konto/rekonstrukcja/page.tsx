import Link from "next/link";
import { redirect } from "next/navigation";
import { getDashboard } from "../../../db/portal";
import { getV118WorkspaceState } from "../../../db/v118";
import { getPortalUser } from "../../../lib/portal-auth";
import { isV118Enabled } from "../../../lib/v118-feature";
import { AZYLGO_RELEASE } from "../../../lib/release";
import { supplementalFlowApplies } from "../../../lib/v118-supplemental";
import V118SupplementalInterview from "../V118SupplementalInterview";

export const dynamic = "force-dynamic";

function Header() {
  return (
    <header className="navigator-header">
      <Link href="/" className="navigator-brand" aria-label="AzylGo"><img src="/azylgo-logo.svg" alt="AzylGo" /></Link>
      <div className="navigator-header-meta"><span>AzylGo {AZYLGO_RELEASE}</span><span className="language-static">PL</span></div>
    </header>
  );
}

function ClosedState({ title, lead, href = "/konto", action = "Wróć do gabinetu →" }: {
  title: string;
  lead?: string;
  href?: string;
  action?: string;
}) {
  return (
    <main className="account-page">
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
    return <ClosedState title="Zaloguj się, aby kontynuować." href="/logowanie" action="Zaloguj się →" />;
  }
  if (!isV118Enabled()) {
    return <ClosedState title="Ta część nie jest jeszcze włączona." href="/konto" action="Wróć do panelu →" />;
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
        title="Nie udało się otworzyć pytań."
        lead="Spróbuj ponownie. Wcześniejsze dane pozostały zapisane."
      />
    );
  }
  if (!state.onboardingCompleted || !supplementalFlowApplies(state.onboarding)) {
    return (
      <ClosedState
        title="Te pytania nie dotyczą obecnej sytuacji."
        lead="Wróć do gabinetu i sprawdź roboczą mapę sprawy."
      />
    );
  }

  return <main className="account-page"><Header /><V118SupplementalInterview initialState={state} /></main>;
}
