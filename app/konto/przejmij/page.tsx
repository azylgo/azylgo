import Link from "next/link";
import { redirect } from "next/navigation";
import { handoverPl } from "../../content/handover-pl";
import { getDashboard } from "../../../db/portal";
import { getPortalUser } from "../../../lib/portal-auth";
import { AZYLGO_RELEASE } from "../../../lib/release";
import ProfileHandoverClaim from "./ProfileHandoverClaim";

export const dynamic = "force-dynamic";

function Header() {
  return (
    <header className="navigator-header">
      <Link href="/" className="navigator-brand" aria-label="AzylGo">
        <img src="/azylgo-logo.svg" alt="AzylGo" />
      </Link>
      <div className="navigator-header-meta">
        <Link href="/konto">{handoverPl.claim.back}</Link>
        <span>AzylGo {AZYLGO_RELEASE}</span>
        <span className="language-static">{handoverPl.languageShort}</span>
      </div>
    </header>
  );
}

export default async function ProfileHandoverClaimPage() {
  const user = await getPortalUser();
  if (user) {
    const dashboard = await getDashboard(user);
    if (dashboard.account.mode === "self") redirect("/konto");
  }
  return (
    <main className="account-page" lang="pl">
      <Header />
      <ProfileHandoverClaim
        signedIn={Boolean(user)}
        accountEmail={user?.email ?? ""}
        displayName={user?.displayName ?? ""}
      />
    </main>
  );
}
