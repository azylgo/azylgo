import { redirect } from "next/navigation";
import AuthExperience from "../components/AuthExperience";
import { getPortalUser } from "../../lib/portal-auth";
import { resolveV118Locale } from "../../lib/v118-locale";

export const dynamic = "force-dynamic";

function initialRole(value: string | undefined) {
  return value === "lawyer" || value === "helper" ? value : "applicant";
}

function safeReturnTo(value: string | undefined) {
  if (!value || !value.startsWith("/") || value.startsWith("//")) return "/konto";
  return value.slice(0, 500);
}

export default async function RegistrationPage({
  searchParams,
}: {
  searchParams: Promise<{ role?: string; returnTo?: string; lang?: string }>;
}) {
  const params = await searchParams;
  const returnTo = safeReturnTo(params.returnTo);
  const isProfileHandover = returnTo === "/konto/przejmij";
  if (await getPortalUser()) redirect(returnTo);
  return (
    <AuthExperience
      mode="sign-up"
      initialRole={initialRole(params.role)}
      fixedRole={isProfileHandover ? "applicant" : undefined}
      returnTo={returnTo}
      initialLocale={resolveV118Locale(params.lang)}
    />
  );
}
