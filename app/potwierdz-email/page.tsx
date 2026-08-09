import AuthExperience from "../components/AuthExperience";
import { resolveAuthPageLocale, safeAuthReturnTo } from "../components/auth-page-locale";
import { getPortalUser } from "../../lib/portal-auth";

export const dynamic = "force-dynamic";

export default async function VerifyEmailPage({
  searchParams,
}: {
  searchParams: Promise<{
    verified?: string;
    error?: string;
    returnTo?: string;
    lang?: string;
  }>;
}) {
  const params = await searchParams;
  const returnTo = safeAuthReturnTo(params.returnTo);
  const language = await resolveAuthPageLocale(params.lang);
  const user = await getPortalUser();
  const verificationReady = params.verified === "1" && !params.error && Boolean(user?.emailVerified);

  return (
    <AuthExperience
      mode="verify-email"
      returnTo={returnTo}
      initialLocale={language.locale}
      initialPickerRequired={language.pickerRequired}
      detectDeviceLocale={language.detectDeviceLocale}
      persistInitialLocale={language.persistInitialLocale}
      verificationReady={verificationReady}
    />
  );
}
