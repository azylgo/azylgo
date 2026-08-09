import Link from "next/link";
import { redirect } from "next/navigation";
import { accessPl as c } from "../../content/access-pl";
import { getDashboard } from "../../../db/portal";
import { getPortalUser } from "../../../lib/portal-auth";
import AccessManager from "./AccessManager";

export const dynamic = "force-dynamic";

function Header() {
  return (
    <header className="navigator-header">
      <Link href="/" className="navigator-brand" aria-label="AzylGo">
        <img src="/azylgo-logo.svg" alt="AzylGo" />
      </Link>
      <div className="navigator-header-meta">
        <Link href="/konto">{c.backToAccount}</Link>
        <span>{c.version}</span>
      </div>
    </header>
  );
}

function Closed({
  eyebrow,
  title,
  lead,
  href,
  action,
}: {
  eyebrow: string;
  title: string;
  lead: string;
  href: string;
  action: string;
}) {
  return (
    <main className="account-page">
      <Header />
      <section className="account-closed">
        <p className="navigator-eyebrow">{eyebrow}</p>
        <h1>{title}</h1>
        <p>{lead}</p>
        <Link className="button button-primary" href={href}>
          {action}<span aria-hidden="true">→</span>
        </Link>
      </section>
    </main>
  );
}

export default async function AccessPage() {
  const user = await getPortalUser();
  if (!user) {
    return (
      <Closed
        eyebrow={c.signInEyebrow}
        title={c.signInTitle}
        lead={c.signInLead}
        href="/logowanie"
        action={c.signIn}
      />
    );
  }

  let dashboard = null;
  try {
    dashboard = await getDashboard(user);
  } catch {
    console.error(JSON.stringify({ event: "account.access.unavailable" }));
  }

  if (!dashboard) {
    return (
      <Closed
        eyebrow={c.unavailableEyebrow}
        title={c.unavailableTitle}
        lead={c.unavailableLead}
        href="/konto/dostep"
        action={c.retry}
      />
    );
  }

  if (dashboard.account.mode === "self") redirect("/konto");
  if (dashboard.account.mode !== "self") {
    return (
      <Closed
        eyebrow={c.helperEyebrow}
        title={c.helperTitle}
        lead={c.helperLead}
        href="/konto"
        action={c.helperAction}
      />
    );
  }

  if (!dashboard.profiles[0]) {
    return (
      <Closed
        eyebrow={c.noProfileEyebrow}
        title={c.noProfileTitle}
        lead={c.noProfileLead}
        href="/konto"
        action={c.noProfileAction}
      />
    );
  }

  return (
    <main className="account-page">
      <Header />
      <AccessManager initialDashboard={dashboard} />
    </main>
  );
}
