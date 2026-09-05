import { redirect } from "next/navigation";
import { getPortalUser } from "@/lib/portal-auth";
import { resolveAuthPageLocale } from "@/app/components/auth-page-locale";
import SupportConversationPanel from "@/shared/ui/SupportConversationPanel";

export default async function TeamConversationPage() {
  const user = await getPortalUser();
  if (!user) redirect("/logowanie?returnTo=%2Fkonto%2Fwiadomosci");
  return <SupportConversationPanel locale={(await resolveAuthPageLocale(undefined, user)).locale} />;
}
