import { redirect } from "next/navigation";
import AuthExperience from "../components/AuthExperience";
import { resolveAuthPageLocale, safeAuthReturnTo } from "../components/auth-page-locale";
import { getPortalUser } from "../../lib/portal-auth";

export const dynamic = "force-dynamic";

function validToken(value: string | undefined) {
  if (!value || value.length < 16 || value.length > 2048) return undefined;
  return /^[A-Za-z0-9._~-]+$/.test(value) ? value : undefined;
}

export default async function ResetPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string; returnTo?: string; lang?: string }>;
}) {
  const params = await searchParams;
  const returnTo = safeAuthReturnTo(params.returnTo);
  if (await getPortalUser()) redirect(returnTo);

  const language = await resolveAuthPageLocale(params.lang);
  return (
    <AuthExperience
      mode="reset-password"
      returnTo={returnTo}
      initialLocale={language.locale}
      initialPickerRequired={language.pickerRequired}
      detectDeviceLocale={language.detectDeviceLocale}
      persistInitialLocale={language.persistInitialLocale}
      resetToken={validToken(params.token)}
    />
  );
}
