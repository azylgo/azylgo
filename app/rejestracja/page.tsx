import { redirect } from "next/navigation";
import AuthExperience from "../components/AuthExperience";
import { resolveAuthPageLocale, safeAuthReturnTo } from "../components/auth-page-locale";
import { authSocialProviderAvailability } from "../../lib/auth";
import { getPortalUser } from "../../lib/portal-auth";

export const dynamic = "force-dynamic";

export default async function RegistrationPage({
  searchParams,
}: {
  searchParams: Promise<{ returnTo?: string; lang?: string; oauthError?: string }>;
}) {
  const params = await searchParams;
  const returnTo = safeAuthReturnTo(params.returnTo, "/onboarding");
  if (await getPortalUser()) redirect("/onboarding");

  const language = await resolveAuthPageLocale(params.lang);
  return (
    <AuthExperience
      mode="sign-up"
      returnTo={returnTo}
      initialLocale={language.locale}
      initialPickerRequired={language.pickerRequired}
      detectDeviceLocale={language.detectDeviceLocale}
      persistInitialLocale={language.persistInitialLocale}
      socialProviders={authSocialProviderAvailability()}
      initialSocialError={params.oauthError === "1"}
    />
  );
}
