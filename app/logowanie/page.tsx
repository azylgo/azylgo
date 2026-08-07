import { redirect } from "next/navigation";
import AuthExperience from "../components/AuthExperience";
import { getPortalUser } from "../../lib/portal-auth";
import { resolveV118Locale } from "../../lib/v118-locale";

export const dynamic = "force-dynamic";

function safeReturnTo(value: string | undefined) {
  if (!value || !value.startsWith("/") || value.startsWith("//")) return "/konto";
  return value.slice(0, 500);
}

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ returnTo?: string; lang?: string }>;
}) {
  const params = await searchParams;
  const returnTo = safeReturnTo(params.returnTo);
  if (await getPortalUser()) redirect(returnTo);
  return (
    <AuthExperience
      mode="sign-in"
      returnTo={returnTo}
      initialLocale={resolveV118Locale(params.lang)}
    />
  );
}
