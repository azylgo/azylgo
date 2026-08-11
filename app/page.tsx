import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import LandingR1 from "./components/LandingR1";
import { resolveAuthPageLocale } from "./components/auth-page-locale";
import { shouldForceLandingLanguagePicker } from "./components/landing-r1-links";
import { landingR4Messages } from "./content/landing-r4";
import { getPortalUser } from "../lib/portal-auth";

export const dynamic = "force-dynamic";

type HomeSearchParams = {
  lang?: string;
  pickLanguage?: string;
  accountDeletion?: string;
};

type HomeProps = {
  searchParams: Promise<HomeSearchParams>;
};

export async function generateMetadata({ searchParams }: HomeProps): Promise<Metadata> {
  const params = await searchParams;
  const language = await resolveAuthPageLocale(params.lang);
  const messages = landingR4Messages(language.locale);
  return {
    title: messages.meta.title,
    description: messages.meta.description,
  };
}

export default async function Home({ searchParams }: HomeProps) {
  const params = await searchParams;
  const user = await getPortalUser();
  const host = (await headers()).get("host")?.trim().toLowerCase().split(":", 1)[0];
  if (host === "admin.azylgo.pl") {
    redirect(user ? "/admin" : "/logowanie?returnTo=/admin&lang=pl");
  }
  const language = await resolveAuthPageLocale(params.lang, user);
  const forcePicker = shouldForceLandingLanguagePicker(params.pickLanguage);
  const accountDeletionPending = params.accountDeletion === "pending";

  return (
    <LandingR1
      initialLocale={language.locale}
      initialPickerRequired={forcePicker || language.pickerRequired}
      detectDeviceLocale={forcePicker ? false : language.detectDeviceLocale}
      persistInitialLocale={language.persistInitialLocale}
      accountDeletionPending={accountDeletionPending}
    />
  );
}
