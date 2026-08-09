import Link from "next/link";
import { listV118ReviewQueueForVerifiedReviewer } from "../../../db/v118-review-policy";
import { PortalActionError } from "../../../db/portal";
import { getPortalUser } from "../../../lib/portal-auth";
import { isReviewUiEnabled } from "../../../lib/intake-r1-feature";
import { isV118Enabled } from "../../../lib/v118-feature";
import { AZYLGO_RELEASE } from "../../../lib/release";
import V118ReviewQueue from "../V118ReviewQueue";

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

export default async function ReviewPage() {
  const user = await getPortalUser();
  if (!user) {
    return <ClosedState title="Zaloguj się, aby otworzyć kolejkę sprawdzenia." href="/logowanie" action="Zaloguj się →" />;
  }
  if (!isReviewUiEnabled()) return <ClosedState title="Review UI is disabled." />;
  if (!isV118Enabled()) {
    return <ClosedState title="Ta część nie jest jeszcze włączona." />;
  }

  let items: Awaited<ReturnType<typeof listV118ReviewQueueForVerifiedReviewer>> | null = null;
  let errorMessage = "";
  try {
    items = await listV118ReviewQueueForVerifiedReviewer(user);
  } catch (error) {
    errorMessage = error instanceof PortalActionError
      ? error.message
      : "Kolejka sprawdzenia jest chwilowo niedostępna.";
  }

  if (!items) {
    return <ClosedState title="Nie można otworzyć kolejki." lead={errorMessage} />;
  }

  return <main className="account-page"><Header /><V118ReviewQueue initialItems={items} /></main>;
}
