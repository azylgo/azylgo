import type { Metadata } from "next";
import { defaultLocale, getLocale, getMessages } from "./content";
import { AZYLGO_RELEASE } from "../lib/release";
import "./globals.css";

const locale = getLocale(defaultLocale);
const meta = getMessages(defaultLocale).home.meta;

export const metadata: Metadata = {
  title: meta.title,
  description: meta.description,
  other: {
    "codex-preview": "development",
    "azylgo-release": AZYLGO_RELEASE,
  },
  icons: {
    icon: "/favicon.svg",
    shortcut: "/favicon.svg",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang={locale.htmlLang} dir={locale.direction}>
      <body data-release={AZYLGO_RELEASE}>
        <a className="skip-link" href="#main-content">Przejdź do głównej treści</a>
        <div id="main-content" tabIndex={-1}>{children}</div>
      </body>
    </html>
  );
}
