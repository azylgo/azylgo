import type { Metadata } from "next";
import { defaultLocale, getLocale, getMessages } from "./content";
import "./globals.css";

const locale = getLocale(defaultLocale);
const meta = getMessages(defaultLocale).home.meta;

export const metadata: Metadata = {
  title: meta.title,
  description: meta.description,
  other: {
    "codex-preview": "development",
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
      <body>{children}</body>
    </html>
  );
}
