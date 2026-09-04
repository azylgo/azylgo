import type { Metadata } from "next";
import type { ReactNode } from "react";
import { StaffAppProvider } from "../components/StaffAppContext";
import { StaffShell } from "../components/StaffShell";
import { staffMessages } from "../i18n/staff";
import "./globals.css";

const metadataCopy = staffMessages("en").meta;

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: metadataCopy.title,
  description: metadataCopy.description,
  robots: { index: false, follow: false },
  referrer: "no-referrer",
  icons: { icon: "/favicon.svg", shortcut: "/favicon.svg" },
};

export default function StaffRootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="en" dir="ltr" suppressHydrationWarning>
      <body>
        <StaffAppProvider>
          <StaffShell>{children}</StaffShell>
        </StaffAppProvider>
      </body>
    </html>
  );
}
