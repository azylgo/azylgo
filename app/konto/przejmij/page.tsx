import Link from "next/link";
import { handoverPl } from "../../content/handover-pl";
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
        <span className="language-static">PL</span>
      </div>
    </header>
  );
}

export default async function ProfileHandoverClaimPage() {
  const user = await getPortalUser();
  return (
    <main className="account-page">
      <Header />
      <ProfileHandoverClaim
        signedIn={Boolean(user)}
        accountEmail={user?.email ?? ""}
        displayName={user?.displayName ?? ""}
      />
    </main>
  );
}
