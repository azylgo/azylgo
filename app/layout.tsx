import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "AzylGo - Twoje prawa. Twój wniosek. Krok po kroku.",
  description:
    "AzylGo pomaga osobom w procedurze ochrony zrozumieć dokumenty, pilnować terminów i przygotować następny krok we własnym języku.",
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
    <html lang="pl">
      <body>{children}</body>
    </html>
  );
}
