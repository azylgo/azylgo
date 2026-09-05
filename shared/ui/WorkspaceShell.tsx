"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, type ReactNode } from "react";
import { supportMessages } from "../i18n/support";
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
    { href: "/konto/pytania", label: supportMessages(locale).assistant },
    { href: "/konto/wiadomosci", label: supportMessages(locale).team },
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

function NavLinks({ items, pathname, onNavigate }: { items: NavItem[]; pathname: string; onNavigate?: () => void }) {
  return (
    <ul className={styles.navList}>
      {items.map((item) => {
        const current = isCurrent(pathname, item.href);
        return (
          <li key={item.href}>
            <Link className={current ? styles.current : undefined} href={item.href} aria-current={current ? "page" : undefined}
              onClick={(event) => {
                if (event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) onNavigate?.();
              }}>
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
  const mobileMenu = useRef<HTMLDetailsElement>(null);
  const main = useRef<HTMLElement>(null);
  const previousPath = useRef(pathname);

  function closeMenu() {
    if (mobileMenu.current) mobileMenu.current.open = false;
  }

  useEffect(() => {
    if (previousPath.current === pathname) return;
    previousPath.current = pathname;
    closeMenu();
    main.current?.focus({ preventScroll: true });
    main.current?.scrollIntoView({ block: "start", behavior: "instant" });
  }, [pathname]);

  return (
    <div className={styles.shell} lang={meta.htmlLang} dir={meta.direction}>
      <header className={styles.header}>
        <Link href="/" className={styles.brand} aria-label="AzylGo">
          <Image src="/azylgo-logo.svg" alt="AzylGo" width={131} height={38} priority />
        </Link>
        <strong className={styles.workspaceName}>{title}</strong>
        {utilities && <div className={styles.utilities} aria-label={copy.shell.account}>{utilities}</div>}
      </header>

      <details ref={mobileMenu} className={styles.mobileNavigation}
        onKeyDown={(event) => {
          if (event.key === "Escape" && mobileMenu.current?.open) {
            event.preventDefault();
            closeMenu();
            mobileMenu.current?.querySelector("summary")?.focus();
          }
        }}>
        <summary><span className={styles.openLabel}>{copy.shell.openMenu}</span><span className={styles.closeLabel}>{copy.shell.closeMenu}</span></summary>
        <nav aria-label={copy.shell.navigation}>
          <NavLinks items={items} pathname={pathname} onNavigate={() => { closeMenu(); main.current?.focus({ preventScroll: true }); }} />
        </nav>
      </details>

      <div className={styles.frame}>
        <aside className={styles.sidebar}>
          <nav aria-label={copy.shell.navigation}>
            <NavLinks items={items} pathname={pathname} />
          </nav>
        </aside>
        <main ref={main} tabIndex={-1} className={styles.main}>{children}</main>
      </div>
    </div>
  );
}
