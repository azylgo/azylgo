"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import type { AzylGoLocale } from "../../lib/azylgo-locale";
import { AZYLGO_LOCALE_META } from "../../lib/azylgo-locale";
import { staffMessages } from "../../staff/i18n/staff";
import { cabinetMessages } from "../i18n/cabinet";
import styles from "./WorkspaceShell.module.css";

type NavItem = { href: string; label: string };

function navigation(mode: "applicant" | "professional", locale: AzylGoLocale): NavItem[] {
  const copy = cabinetMessages(locale).nav;
  if (mode === "professional") {
    return [
      { href: "/profesjonalista", label: copy.assignments },
      { href: "/profesjonalista/przydzialy", label: copy.professionalCases },
      { href: "/profesjonalista/przeglady", label: staffMessages(locale).routes.reviews.title },
    ];
  }
  return [
    { href: "/konto", label: copy.today },
    { href: "/konto/sytuacja", label: copy.situation },
    { href: "/konto/dokumenty", label: copy.documents },
    { href: "/konto/fakty", label: copy.facts },
    { href: "/konto/chronologia", label: copy.timeline },
    { href: "/konto/terminy", label: copy.deadlines },
    { href: "/konto/zadania", label: copy.tasks },
    { href: "/konto/pisma", label: copy.drafts },
    { href: "/konto/wspolpraca", label: copy.collaboration },
    { href: "/konto/powiadomienia", label: copy.notifications },
    { href: "/konto/ustawienia", label: copy.settings },
  ];
}

function isCurrent(pathname: string, href: string) {
  if (href === "/konto" || href === "/profesjonalista") return pathname === href;
  return pathname === href || pathname.startsWith(`${href}/`);
}

function NavLinks({ items, pathname }: { items: NavItem[]; pathname: string }) {
  return (
    <ul className={styles.navList}>
      {items.map((item) => {
        const current = isCurrent(pathname, item.href);
        return (
          <li key={item.href}>
            <Link className={current ? styles.current : undefined} href={item.href} aria-current={current ? "page" : undefined}>
              <span>{item.label}</span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

export default function WorkspaceShell({
  children,
  locale,
  mode,
  utilities,
}: {
  children: ReactNode;
  locale: AzylGoLocale;
  mode: "applicant" | "professional";
  utilities?: ReactNode;
}) {
  const pathname = usePathname();
  const copy = cabinetMessages(locale);
  const items = navigation(mode, locale);
  const title = mode === "applicant" ? copy.shell.applicantWorkspace : copy.shell.professionalWorkspace;
  const meta = AZYLGO_LOCALE_META[locale];

  return (
    <div className={styles.shell} lang={meta.htmlLang} dir={meta.direction}>
      <header className={styles.header}>
        <Link href="/" className={styles.brand} aria-label="AzylGo">
          <Image src="/azylgo-logo.svg" alt="AzylGo" width={131} height={38} priority />
        </Link>
        <strong className={styles.workspaceName}>{title}</strong>
        {utilities && <div className={styles.utilities} aria-label={copy.shell.account}>{utilities}</div>}
      </header>

      <details className={styles.mobileNavigation}>
        <summary>{copy.shell.openMenu}</summary>
        <nav aria-label={copy.shell.navigation}>
          <NavLinks items={items} pathname={pathname} />
        </nav>
      </details>

      <div className={styles.frame}>
        <aside className={styles.sidebar}>
          <nav aria-label={copy.shell.navigation}>
            <NavLinks items={items} pathname={pathname} />
          </nav>
        </aside>
        <main className={styles.main}>{children}</main>
      </div>
    </div>
  );
}
