import type { Metadata } from "next";
import { resolveAuthPageLocale } from "./components/auth-page-locale";
import {
  AZYLGO_FALLBACK_LOCALE,
  AZYLGO_LOCALE_META,
} from "../lib/azylgo-locale";
import { getPortalUser } from "../lib/portal-auth";
import { AZYLGO_RELEASE } from "../lib/release";
import { accountChromeMessages } from "./content/account-chrome-r1";
import { landingR4LocaleRegistry } from "./content/landing-r4";
import "./globals.css";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "AzylGo",
  description: landingR4LocaleRegistry[AZYLGO_FALLBACK_LOCALE].meta.description,
  other: {
    "codex-preview": "development",
    "azylgo-release": AZYLGO_RELEASE,
  },
  icons: {
    icon: "/favicon.svg",
    shortcut: "/favicon.svg",
  },
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const user = await getPortalUser();
  const language = await resolveAuthPageLocale(undefined, user);
  const locale = AZYLGO_LOCALE_META[language.locale];
  const chrome = accountChromeMessages(language.locale);

  return (
    <html lang={locale.htmlLang} dir={locale.direction} suppressHydrationWarning>
      <body data-release={AZYLGO_RELEASE}>
        <a className="skip-link" href="#main-content">{chrome.skipLink}</a>
        <div id="main-content" tabIndex={-1}>{children}</div>
      </body>
    </html>
  );
}
