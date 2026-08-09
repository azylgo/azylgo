import { redirect } from "next/navigation";
import AuthExperience from "../components/AuthExperience";
import { resolveAuthPageLocale, safeAuthReturnTo } from "../components/auth-page-locale";
import { getPortalUser } from "../../lib/portal-auth";

export const dynamic = "force-dynamic";

export default async function ForgotPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ returnTo?: string; lang?: string }>;
}) {
  const params = await searchParams;
  const returnTo = safeAuthReturnTo(params.returnTo);
  if (await getPortalUser()) redirect(returnTo);

  const language = await resolveAuthPageLocale(params.lang);
  return (
    <AuthExperience
      mode="forgot-password"
      returnTo={returnTo}
      initialLocale={language.locale}
      initialPickerRequired={language.pickerRequired}
      detectDeviceLocale={language.detectDeviceLocale}
      persistInitialLocale={language.persistInitialLocale}
    />
  );
}
