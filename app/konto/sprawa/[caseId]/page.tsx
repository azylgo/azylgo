import Link from "next/link";
import { redirect } from "next/navigation";
import { getLegacyWorkspaceMessages } from "../../../content";
import { getDashboard, getPortalCase } from "../../../../db/portal";
import { getPortalUser } from "../../../../lib/portal-auth";
import CaseWorkspace from "./CaseWorkspace";

export const dynamic = "force-dynamic";

const messages = getLegacyWorkspaceMessages();
const c = messages.caseWorkspace;

function Header() {
  return (
    <header className="navigator-header">
      <Link href="/" className="navigator-brand" aria-label="AzylGo"><img src="/azylgo-logo.svg" alt="AzylGo" /></Link>
      <div className="navigator-header-meta"><span>{c.version}</span><span className="language-static">{c.languageShort}</span></div>
    </header>
  );
}

export default async function CasePage({ params }: { params: Promise<{ caseId: string }> }) {
  const user = await getPortalUser();
  if (!user) redirect("/konto");
  const dashboard = await getDashboard(user);
  if (dashboard.account.mode === "self") redirect("/konto");
  const { caseId } = await params;
  let portalCase = null;
  try {
    portalCase = await getPortalCase(user, caseId.slice(0, 64));
  } catch (error) {
    console.error("account.case.page", error);
  }

  if (!portalCase) {
    return (
      <main className="account-page">
        <Header />
        <section className="account-closed">
          <p className="navigator-eyebrow">{c.caseLabel}</p>
          <h1>{c.unavailableTitle}</h1>
          <p>{c.unavailableLead}</p>
          <Link className="button button-primary" href="/konto">{c.backToAccount}<span aria-hidden="true">→</span></Link>
        </section>
      </main>
    );
  }

  return <main className="account-page"><Header /><CaseWorkspace initialCase={portalCase} /></main>;
}
