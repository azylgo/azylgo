import Link from "next/link";
import { redirect } from "next/navigation";
import { getDashboard } from "../../../db/portal";
import { getV118WorkspaceState } from "../../../db/v118";
import { getPortalUser } from "../../../lib/portal-auth";
import { isV118Enabled } from "../../../lib/v118-feature";
import { AZYLGO_RELEASE } from "../../../lib/release";
import { v118NavigationPl } from "../../content/v118-navigation-pl";
import V118Onboarding from "../V118Onboarding";

export const dynamic = "force-dynamic";

function Header() {
  return (
    <header className="navigator-header">
      <Link href="/" className="navigator-brand" aria-label="AzylGo"><img src="/azylgo-logo.svg" alt="AzylGo" /></Link>
      <div className="navigator-header-meta"><span>AzylGo {AZYLGO_RELEASE}</span><span className="language-static">PL</span></div>
    </header>
  );
}

function ClosedState({ title, lead, href = "/konto", action = "Wróć do panelu →" }: {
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

export default async function SituationPage() {
  const user = await getPortalUser();
  if (!user) {
    return <ClosedState title="Zaloguj się, aby poprawić swoją sytuację." href="/logowanie" action="Zaloguj się →" />;
  }
  if (!isV118Enabled()) {
    return <ClosedState title="Ta część nie jest jeszcze włączona." />;
  }

  let dashboard: Awaited<ReturnType<typeof getDashboard>> | null = null;
  try {
    dashboard = await getDashboard(user);
  } catch (error) {
    console.error("v118.situation_dashboard", error);
  }

  if (!dashboard) {
    return (
      <ClosedState
        title="Nie udało się otworzyć odpowiedzi."
        lead="Spróbuj ponownie. Zapisane wcześniej dane pozostały bez zmian."
      />
    );
  }
  if (dashboard.account.mode === "self") redirect("/konto");
  if (dashboard.account.mode !== "self") {
    return <ClosedState title="Ten formularz dotyczy osoby prowadzącej własną sprawę." />;
  }

  let state: Awaited<ReturnType<typeof getV118WorkspaceState>> | null = null;
  try {
    state = await getV118WorkspaceState(user, dashboard);
  } catch (error) {
    console.error("v118.situation_state", error);
  }

  if (!state) {
    return (
      <ClosedState
        title="Nie udało się otworzyć odpowiedzi."
        lead="Spróbuj ponownie. Zapisane wcześniej dane pozostały bez zmian."
      />
    );
  }

  return (
    <main className="account-page">
      <Header />
      <nav className="account-toolbar" aria-label={v118NavigationPl.backToAccount}>
        <Link className="navigator-home-link" href="/konto">← {v118NavigationPl.backToAccount}</Link>
      </nav>
      <V118Onboarding initialState={state} />
    </main>
  );
}
