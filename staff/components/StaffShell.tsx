"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { AZYLGO_LOCALE_META } from "../../lib/azylgo-locale";
import { staffMessages } from "../i18n/staff";
import {
  isCurrentStaffRoute,
  visibleStaffNavigation,
  type StaffNavigationItem,
} from "../lib/navigation";
import { useStaffApp } from "./StaffAppContext";
import { StaffLocaleSelect } from "./StaffLocaleSelect";
import styles from "./StaffShell.module.css";
import { supportMessages } from "../../shared/i18n/support";

function NavigationLinks({ items, pathname }: { items: readonly StaffNavigationItem[]; pathname: string }) {
  const { locale, session } = useStaffApp();
  const copy = staffMessages(locale);
  return (
    <ul className={styles.navList}>
      {session.kind === "ready" && session.capabilities.has("operations.manage") && <li>
        <Link href="/support" aria-current={pathname === "/support" ? "page" : undefined} className={pathname === "/support" ? styles.current : undefined}>{supportMessages(locale).queue}</Link>
      </li>}
      {items.map((item) => {
        const current = isCurrentStaffRoute(pathname, item.href);
        return (
          <li key={item.key}>
            <Link href={item.href} aria-current={current ? "page" : undefined} className={current ? styles.current : undefined}>
              <span>{copy.routes[item.key].title}</span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

function NavigationState({ pathname }: { pathname: string }) {
  const { locale, session } = useStaffApp();
  const copy = staffMessages(locale);
  if (session.kind === "loading") {
    return <p className={styles.navState} role="status" aria-live="polite">{copy.shell.identityLoading}</p>;
  }
  if (session.kind === "error") {
    return <p className={styles.navState}>{copy.shell.identityBlocked}</p>;
  }
  const items = visibleStaffNavigation(session.capabilities);
  if (items.length === 0) return <p className={styles.navState}>{copy.shell.noAuthorizedSections}</p>;
  return <NavigationLinks items={items} pathname={pathname} />;
}

export function StaffShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { locale, session } = useStaffApp();
  const copy = staffMessages(locale);
  const items = session.kind === "ready" ? visibleStaffNavigation(session.capabilities) : [];

  return (
    <div className={styles.shell} lang={AZYLGO_LOCALE_META[locale].htmlLang} dir={AZYLGO_LOCALE_META[locale].direction}>
      <a className="staff-skip-link" href="#staff-main">{copy.shell.skipLink}</a>
      <header className={styles.header}>
        <Link href="/" className={styles.brand} aria-label="AzylGo">
          <Image src="/azylgo-logo.svg" alt="AzylGo" width={131} height={38} priority />
        </Link>
        <div className={styles.identity}>
          <strong>{copy.shell.workspace}</strong>
          <span>{copy.shell.accessBoundary}</span>
        </div>
        <StaffLocaleSelect />
      </header>

      <details className={styles.mobileNavigation}>
        <summary>{copy.shell.openMenu}</summary>
        <nav aria-label={copy.shell.navigation}>
          {session.kind === "ready" && items.length > 0
            ? <NavigationLinks items={items} pathname={pathname} />
            : <NavigationState pathname={pathname} />}
        </nav>
      </details>

      <div className={styles.frame}>
        <aside className={styles.sidebar}>
          <nav aria-label={copy.shell.navigation}>
            {session.kind === "ready" && items.length > 0
              ? <NavigationLinks items={items} pathname={pathname} />
              : <NavigationState pathname={pathname} />}
          </nav>
        </aside>
        <main className={styles.main} id="staff-main" tabIndex={-1}>{children}</main>
      </div>
    </div>
  );
}
