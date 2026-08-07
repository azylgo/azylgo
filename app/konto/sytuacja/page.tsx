import Link from "next/link";
import { getDashboard } from "../../../db/portal";
import { getV118WorkspaceState } from "../../../db/v118";
import { getPortalUser } from "../../../lib/portal-auth";
import { isV118Enabled } from "../../../lib/v118-feature";
import { v118NavigationPl } from "../../content/v118-navigation-pl";
import V118Onboarding from "../V118Onboarding";

export const dynamic = "force-dynamic";

function Header() {
  return (
    <header className="navigator-header">
      <Link href="/" className="navigator-brand" aria-label="AzylGo"><img src="/azylgo-logo.svg" alt="AzylGo" /></Link>
      <div className="navigator-header-meta"><span>AzylGo v1.18</span><span className="language-static">PL</span></div>
    </header>
  );
}

export default async function SituationPage() {
  const user = await getPortalUser();
  if (!user) {
    return <main className="account-page"><Header /><section className="account-closed"><h1>Zaloguj się, aby poprawić swoją sytuację.</h1><Link className="button button-primary" href="/logowanie">Zaloguj się →</Link></section></main>;
  }
  if (!isV118Enabled()) {
    return <main className="account-page"><Header /><section className="account-closed"><h1>Ta część nie jest jeszcze włączona.</h1><Link className="button button-primary" href="/konto">Wróć do panelu →</Link></section></main>;
  }
  try {
    const dashboard = await getDashboard(user);
    if (dashboard.account.mode !== "self") {
      return <main className="account-page"><Header /><section className="account-closed"><h1>Ten formularz dotyczy osoby prowadzącej własną sprawę.</h1><Link className="button button-primary" href="/konto">Wróć do panelu →</Link></section></main>;
    }
    const state = await getV118WorkspaceState(user, dashboard);
    return (
      <main className="account-page">
        <Header />
        <nav className="account-toolbar" aria-label={v118NavigationPl.backToAccount}>
          <Link className="navigator-home-link" href="/konto">← {v118NavigationPl.backToAccount}</Link>
        </nav>
        <V118Onboarding initialState={state} />
      </main>
    );
  } catch {
    return <main className="account-page"><Header /><section className="account-closed"><h1>Nie udało się otworzyć odpowiedzi.</h1><p>Spróbuj ponownie. Zapisane wcześniej dane pozostały bez zmian.</p><Link className="button button-primary" href="/konto">Wróć do panelu →</Link></section></main>;
  }
}
