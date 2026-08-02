import Link from "next/link";
import { getMessages } from "../content";
import { getDashboard } from "../../db/portal";
import { getPortalUser } from "../../lib/portal-auth";
import AccountDashboard from "./AccountDashboard";

export const dynamic = "force-dynamic";

const messages = getMessages("pl");
const c = messages.account;

function Header() {
  return (
    <header className="navigator-header">
      <Link href="/" className="navigator-brand" aria-label="AzylGo"><img src="/azylgo-logo.svg" alt="AzylGo" /></Link>
      <div className="navigator-header-meta"><span>{c.version}</span><span className="language-static">PL</span></div>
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
          <p className="navigator-eyebrow">PANEL AZYLGO</p>
          <h1>Zaloguj się, aby otworzyć swoje sprawy.</h1>
          <p>Konto chroni profile osób, dokumenty, terminy i udzielone dostępy. Publiczne informacje pozostają dostępne bez logowania.</p>
          <div className="account-login-actions"><Link className="button button-primary" href="/logowanie">Zaloguj się<span aria-hidden="true">→</span></Link><Link className="button button-secondary" href="/rejestracja">Utwórz konto</Link></div>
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
          <p className="navigator-eyebrow">PANEL CHWILOWO NIEDOSTĘPNY</p>
          <h1>Nie udało się otworzyć bezpiecznego magazynu.</h1>
          <p>Twoje dane nie zostały wyświetlone ani zapisane. Spróbuj ponownie później.</p>
          <Link className="button button-primary" href="/">Wróć do portalu<span aria-hidden="true">→</span></Link>
        </section>
      </main>
    );
  }

  return <main className="account-page"><Header /><AccountDashboard initialDashboard={dashboard} /></main>;
}
