import Image from "next/image";
import Link from "next/link";
import { redirect } from "next/navigation";
import { adminPl } from "../content/admin-pl";
import { requireSystemAdmin } from "../../db/admin-access";
import { PortalActionError } from "../../db/portal";
import { isAdminUiEnabled } from "../../lib/admin-feature";
import { ADMIN_PRODUCTION_HOST, isAdminRequestHost } from "../../lib/admin-host";
import { getPortalUser } from "../../lib/portal-auth";

export const dynamic = "force-dynamic";

function ClosedState({ disabled }: { disabled: boolean }) {
  const copy = disabled ? adminPl.disabled : adminPl.forbidden;
  return (
    <section className="account-closed">
      <p className="navigator-eyebrow">{copy.eyebrow}</p>
      <h1>{copy.title}</h1>
      <p>{copy.lead}</p>
      <Link className="button button-primary" href="https://app.azylgo.pl/konto">{adminPl.chrome.account}</Link>
    </section>
  );
}

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  if (!(await isAdminRequestHost())) redirect("https://" + ADMIN_PRODUCTION_HOST);
  const user = await getPortalUser();
  if (!user) redirect("/logowanie?returnTo=/admin&lang=pl");

  const enabled = isAdminUiEnabled();
  let allowed = false;
  if (enabled) {
    try {
      await requireSystemAdmin(user);
      allowed = true;
    } catch (error) {
      if (!(error instanceof PortalActionError) || error.status !== 403) throw error;
    }
  }

  return (
    <main className="account-page">
      <header className="navigator-header">
        <Link href="/admin" className="navigator-brand" aria-label="AzylGo — panel administracyjny">
          <Image src="/azylgo-logo.svg" alt="AzylGo" width={131} height={38} priority />
        </Link>
        <div className="navigator-header-meta">
          <span>{adminPl.chrome.area}</span>
          <span className="language-static">{adminPl.chrome.language}</span>
          <Link href="https://app.azylgo.pl/konto">{adminPl.chrome.account}</Link>
        </div>
      </header>
      {allowed ? children : <ClosedState disabled={!enabled} />}
    </main>
  );
}
