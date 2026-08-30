import Link from "next/link";
import { redirect } from "next/navigation";
import { getDashboard } from "../../../db/portal";
import { getV118WorkspaceState } from "../../../db/v118";
import { getV122LegalCoreState } from "../../../db/v122-legal-core";
import { getPortalUser } from "../../../lib/portal-auth";
import { AZYLGO_RELEASE } from "../../../lib/release";
import { isV118Enabled } from "../../../lib/v118-feature";
import { v122LegalCorePl } from "../../content/v122-legal-core-pl";
import V122LegalFactsForm from "../V122LegalFactsForm";

export const dynamic = "force-dynamic";

export default async function LegalMapPage() {
  const user = await getPortalUser();
  if (!user) redirect("/logowanie?returnTo=%2Fkonto%2Fmapa-prawna");
  const dashboard = await getDashboard(user);
  if (dashboard.account.mode === "self") redirect("/konto");
  if (!isV118Enabled()) redirect("/konto");
  const workspace = await getV118WorkspaceState(user);
  if (!workspace.onboardingCompleted || !workspace.onboarding) redirect("/konto");
  const state = await getV122LegalCoreState(user);

  return (
    <main className="account-page" lang="pl">
      <header className="navigator-header">
        <Link href="/" className="navigator-brand" aria-label="AzylGo">
          <img src="/azylgo-logo.svg" alt="AzylGo" />
        </Link>
        <div className="navigator-header-meta">
          <Link href="/konto#legal-map">{v122LegalCorePl.chrome.backToCase}</Link>
          <span>AzylGo {AZYLGO_RELEASE}</span>
          <span className="language-static">{v122LegalCorePl.chrome.languageShort}</span>
        </div>
      </header>
      <V122LegalFactsForm
        initialState={state}
        location={workspace.onboarding.location}
      />
    </main>
  );
}
