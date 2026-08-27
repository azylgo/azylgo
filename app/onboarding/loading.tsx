import Image from "next/image";
import Link from "next/link";
import styles from "./onboarding.module.css";

export default function OnboardingLoading() {
  return (
    <main className="account-page">
      <header className={`navigator-header ${styles.header}`}>
        <Link href="/" className={`navigator-brand ${styles.brand}`} aria-label="AzylGo">
          <Image src="/azylgo-logo.svg" alt="AzylGo" width={131} height={38} priority />
        </Link>
      </header>
      <section className="account-closed" role="status" aria-live="polite" aria-busy="true">
        <p className="navigator-eyebrow">AzylGo</p>
        <h1 aria-hidden="true">•••</h1>
        <span className="sr-only">Loading</span>
      </section>
    </main>
  );
}
