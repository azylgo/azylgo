import Link from "next/link";
import { getV118WorkspaceState } from "../../../db/v118";
import { getPortalUser } from "../../../lib/portal-auth";
import { isV118Enabled } from "../../../lib/v118-feature";
import { supplementalFlowApplies } from "../../../lib/v118-supplemental";
import V118SupplementalInterview from "../V118SupplementalInterview";

export const dynamic = "force-dynamic";

function Header() {
  return (
    <header className="navigator-header">
      <Link href="/" className="navigator-brand" aria-label="AzylGo"><img src="/azylgo-logo.svg" alt="AzylGo" /></Link>
      <div className="navigator-header-meta"><span>AzylGo v1.18</span><span className="language-static">PL</span></div>
    </header>
  );
}

export default async function ReconstructionPage() {
  const user = await getPortalUser();
  if (!user) {
    return <main className="account-page"><Header /><section className="account-closed"><h1>Zaloguj się, aby kontynuować.</h1><Link className="button button-primary" href="/logowanie">Zaloguj się →</Link></section></main>;
  }
  if (!isV118Enabled()) {
    return <main className="account-page"><Header /><section className="account-closed"><h1>Ta część nie jest jeszcze włączona.</h1><Link className="button button-primary" href="/konto">Wróć do panelu →</Link></section></main>;
  }
  try {
    const state = await getV118WorkspaceState(user);
    if (!state.onboardingCompleted || !supplementalFlowApplies(state.onboarding)) {
      return <main className="account-page"><Header /><section className="account-closed"><h1>Te pytania nie dotyczą obecnej sytuacji.</h1><p>Wróć do gabinetu i sprawdź roboczą mapę sprawy.</p><Link className="button button-primary" href="/konto">Wróć do gabinetu →</Link></section></main>;
    }
    return <main className="account-page"><Header /><V118SupplementalInterview initialState={state} /></main>;
  } catch (error) {
    console.error("v118.reconstruction_page", error);
    return <main className="account-page"><Header /><section className="account-closed"><h1>Nie udało się otworzyć pytań.</h1><p>Spróbuj ponownie. Wcześniejsze dane pozostały zapisane.</p><Link className="button button-primary" href="/konto">Wróć do gabinetu →</Link></section></main>;
  }
}
