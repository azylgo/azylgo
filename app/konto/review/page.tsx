import Link from "next/link";
import { listV118ReviewQueueForVerifiedReviewer } from "../../../db/v118-review-policy";
import { PortalActionError } from "../../../db/portal";
import { getPortalUser } from "../../../lib/portal-auth";
import { isV118Enabled } from "../../../lib/v118-feature";
import V118ReviewQueue from "../V118ReviewQueue";

export const dynamic = "force-dynamic";

function Header() {
  return (
    <header className="navigator-header">
      <Link href="/" className="navigator-brand" aria-label="AzylGo"><img src="/azylgo-logo.svg" alt="AzylGo" /></Link>
      <div className="navigator-header-meta"><span>AzylGo v1.18</span><span className="language-static">PL</span></div>
    </header>
  );
}

export default async function ReviewPage() {
  const user = await getPortalUser();
  if (!user) {
    return (
      <main className="account-page">
        <Header />
        <section className="account-closed"><h1>Zaloguj się, aby otworzyć kolejkę sprawdzenia.</h1><Link className="button button-primary" href="/logowanie">Zaloguj się →</Link></section>
      </main>
    );
  }
  if (!isV118Enabled()) {
    return <main className="account-page"><Header /><section className="account-closed"><h1>Ta część nie jest jeszcze włączona.</h1><Link className="button button-primary" href="/konto">Wróć do panelu →</Link></section></main>;
  }
  try {
    const items = await listV118ReviewQueueForVerifiedReviewer(user);
    return <main className="account-page"><Header /><V118ReviewQueue initialItems={items} /></main>;
  } catch (error) {
    const message = error instanceof PortalActionError
      ? error.message
      : "Kolejka sprawdzenia jest chwilowo niedostępna.";
    return (
      <main className="account-page">
        <Header />
        <section className="account-closed"><h1>Nie można otworzyć kolejki.</h1><p>{message}</p><Link className="button button-primary" href="/konto">Wróć do panelu →</Link></section>
      </main>
    );
  }
}
