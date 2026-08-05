import { redirect } from "next/navigation";
import { getPortalUser } from "../../lib/portal-auth";

export const dynamic = "force-dynamic";

export default async function CaseModulesLayout({ children }: { children: React.ReactNode }) {
  if (!await getPortalUser()) redirect("/logowanie?returnTo=/navigator");
  return children;
}

