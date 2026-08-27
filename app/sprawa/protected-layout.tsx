import { redirect } from "next/navigation";
import { getIntakeR1State } from "../../db/intake-r1";
import { ensureAccount, isIntakeR1SelfAccount } from "../../db/portal";
import { getPortalUser } from "../../lib/portal-auth";

export default async function ProtectedCaseModuleLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const user = await getPortalUser();
  if (!user) redirect("/logowanie?returnTo=/navigator");

  const accountContext = await ensureAccount(user);
  if (accountContext.account.roles.length === 0) redirect("/onboarding");
  if (isIntakeR1SelfAccount(accountContext.account)) {
    const intake = await getIntakeR1State(user, accountContext.account);
    if (intake.status !== "documents") redirect("/onboarding");
  }

  return children;
}
