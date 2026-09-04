import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ensureAccount } from "../../db/portal";
import { getPortalSessionUser } from "../../lib/portal-auth";
import { resolveAuthPageLocale } from "../components/auth-page-locale";
import { CabinetLocaleProvider } from "../../shared/ui/CabinetLocaleContext";
import WorkspaceShell from "../../shared/ui/WorkspaceShell";
import AccountLocaleSelect from "../konto/AccountLocaleSelect";
import SelfAccountActions from "../konto/SelfAccountActions";
import { EXTERNAL_PROFESSIONAL_ROLES } from "../../lib/server/authorization/principal";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default async function ProfessionalLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const user = await getPortalSessionUser();
  if (!user) redirect("/logowanie?returnTo=%2Fprofesjonalista");
  const locale = (await resolveAuthPageLocale(undefined, user)).locale;
  if (!user.emailVerified) {
    redirect(`/potwierdz-email?lang=${encodeURIComponent(locale)}&returnTo=%2Fprofesjonalista`);
  }

  const accountContext = await ensureAccount(user);
  if (accountContext.account.roles.length === 0) redirect("/onboarding");
  if (!accountContext.account.roles.some((role) => EXTERNAL_PROFESSIONAL_ROLES.has(role))) redirect("/");

  return (
    <CabinetLocaleProvider locale={locale}>
      <WorkspaceShell
        locale={locale}
        mode="professional"
        utilities={<><AccountLocaleSelect locale={locale} /><SelfAccountActions locale={locale} /></>}
      >
        {children}
      </WorkspaceShell>
    </CabinetLocaleProvider>
  );
}
