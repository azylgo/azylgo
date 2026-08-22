import Image from "next/image";
import Link from "next/link";
import type { ReactNode } from "react";
import type { V118Locale } from "../../lib/v118-locale";
import styles from "./Cabinet.module.css";

export type CabinetView = "home" | "chat" | "cases" | "documents" | "deadlines" | "travel" | "profile";

const copy: Record<V118Locale, { nav: Record<CabinetView, string>; menu: string; account: string; language: string }> = {
  pl: { menu: "Główna nawigacja", account: "Konto", language: "Polski", nav: { home: "Start", chat: "Rozmowa", cases: "Sprawy", documents: "Dokumenty", deadlines: "Terminy", travel: "Podróż", profile: "Profil" } },
  ru: { menu: "Главная навигация", account: "Профиль", language: "Русский", nav: { home: "Главная", chat: "Чат", cases: "Дела", documents: "Документы", deadlines: "Сроки", travel: "Поездка", profile: "Профиль" } },
  uk: { menu: "Головна навігація", account: "Профіль", language: "Українська", nav: { home: "Головна", chat: "Чат", cases: "Справи", documents: "Документи", deadlines: "Строки", travel: "Подорож", profile: "Профіль" } },
  ar: { menu: "التنقل الرئيسي", account: "الملف", language: "العربية", nav: { home: "الرئيسية", chat: "المحادثة", cases: "القضايا", documents: "المستندات", deadlines: "المواعيد", travel: "الرحلة", profile: "الملف" } },
  fa: { menu: "راهنمای اصلی", account: "پروفایل", language: "دری / فارسی", nav: { home: "خانه", chat: "گفتگو", cases: "پرونده‌ها", documents: "مدارک", deadlines: "مهلت‌ها", travel: "سفر", profile: "پروفایل" } },
  ps: { menu: "اصلي لارښود", account: "پروفایل", language: "پښتو", nav: { home: "کور", chat: "خبرې", cases: "قضیې", documents: "سندونه", deadlines: "مهلتونه", travel: "سفر", profile: "پروفایل" } },
  ur: { menu: "مرکزی نیویگیشن", account: "پروفائل", language: "اردو", nav: { home: "ہوم", chat: "گفتگو", cases: "کیس", documents: "دستاویزات", deadlines: "آخری تاریخیں", travel: "سفر", profile: "پروفائل" } },
};

const primaryViews: CabinetView[] = ["home", "chat", "cases", "documents", "travel"];
const allViews: CabinetView[] = ["home", "chat", "cases", "documents", "deadlines", "travel", "profile"];

export default function CabinetShell({ view, locale, displayName, urgentCount, children }: { view: CabinetView; locale: V118Locale; displayName: string; urgentCount: number; children: ReactNode }) {
  const c = copy[locale];
  const direction = ["ar", "fa", "ps", "ur"].includes(locale) ? "rtl" : "ltr";
  const initial = displayName.trim().slice(0, 1).toLocaleUpperCase(locale) || "A";
  return (
    <div className={styles.app} lang={locale} dir={direction}>
      <aside className={styles.sidebar}>
        <Link href="/konto?view=home" className={styles.brand} aria-label="AzylGo"><Image src="/azylgo-logo.svg" alt="AzylGo" width={128} height={42} priority /></Link>
        <span className={styles.localePill}>{c.language}</span>
        <nav aria-label={c.menu} className={styles.desktopNav}>
          {allViews.map((item) => <Link key={item} href={"/konto?view=" + item} aria-current={view === item ? "page" : undefined}><span>{c.nav[item]}</span>{item === "deadlines" && urgentCount > 0 && <b aria-label={String(urgentCount)}>{urgentCount}</b>}</Link>)}
        </nav>
        <Link href="/konto?view=profile" className={styles.accountCard} aria-current={view === "profile" ? "page" : undefined}>
          <span>{initial}</span><div><strong>{displayName}</strong><small>{c.account}</small></div>
        </Link>
      </aside>
      <div className={styles.stage}>
        <header className={styles.mobileHeader}>
          <Link href="/konto?view=home" aria-label="AzylGo"><Image src="/azylgo-logo.svg" alt="AzylGo" width={128} height={42} priority /></Link>
          <div className={styles.mobileAccount}><span>{c.language}</span><Link href="/konto?view=profile" className={styles.avatar} aria-label={c.nav.profile}>{initial}</Link></div>
        </header>
        <main id="cabinet-content" className={styles.content}>{children}</main>
        <nav aria-label={c.menu} className={styles.bottomNav}>{primaryViews.map((item) => <Link key={item} href={"/konto?view=" + item} aria-current={view === item ? "page" : undefined}><span>{c.nav[item]}</span></Link>)}</nav>
      </div>
    </div>
  );
}
