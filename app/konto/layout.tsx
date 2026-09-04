import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ensureAccount, isIntakeR1SelfAccount } from "../../db/portal";
import { getIntakeR1State } from "../../db/intake-r1";
import { getPortalSessionUser } from "../../lib/portal-auth";
import { resolveAuthPageLocale } from "../components/auth-page-locale";
import { CabinetLocaleProvider } from "../../shared/ui/CabinetLocaleContext";
import WorkspaceShell from "../../shared/ui/WorkspaceShell";
import AccountLocaleSelect from "./AccountLocaleSelect";
import SelfAccountActions from "./SelfAccountActions";
import DetentionSessionGuard from "./DetentionSessionGuard";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

const EXTERNAL_PROFESSIONAL_ROLES = new Set(["helper", "volunteer", "lawyer", "organization_staff"]);

export default async function ApplicantLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const user = await getPortalSessionUser();
  if (!user) redirect("/logowanie?returnTo=%2Fkonto");
  const locale = (await resolveAuthPageLocale(undefined, user)).locale;
  if (!user.emailVerified) {
    redirect(`/potwierdz-email?lang=${encodeURIComponent(locale)}&returnTo=%2Fkonto`);
  }

  const accountContext = await ensureAccount(user);
  if (accountContext.account.roles.length === 0) redirect("/onboarding");
  if (!isIntakeR1SelfAccount(accountContext.account)) {
    if (accountContext.account.roles.some((role) => EXTERNAL_PROFESSIONAL_ROLES.has(role))) {
      redirect("/profesjonalista");
    }
    redirect("/");
  }

  const intake = await getIntakeR1State(user, accountContext.account);
  if (intake.status !== "documents") redirect("/onboarding");

  return (
    <CabinetLocaleProvider locale={locale}>
      <WorkspaceShell
        locale={locale}
        mode="applicant"
        utilities={<><AccountLocaleSelect locale={locale} /><SelfAccountActions locale={locale} /></>}
      >
        {intake.input.location === "detention" && <DetentionSessionGuard locale={locale} />}
        {children}
      </WorkspaceShell>
    </CabinetLocaleProvider>
  );
}
