"use client";

import { AZYLGO_LOCALE_META, type AzylGoLocale } from "../../lib/azylgo-locale";
import { lifeToLawBoundaryMessages } from "../content/life-to-law-language-boundary";
import styles from "./AccountHomeR2.module.css";

export default function LifeToLawLanguageBoundary({
  locale,
  onOpenDocuments,
}: {
  locale: AzylGoLocale;
  onOpenDocuments: () => void;
}) {
  const copy = lifeToLawBoundaryMessages(locale);
  const meta = AZYLGO_LOCALE_META[locale];
  return (
    <section className={styles.languageBoundary} lang={meta.htmlLang} dir={meta.direction} role="status">
      <p className={styles.eyebrow}>{copy.eyebrow}</p>
      <h2>{copy.title}</h2>
      <p>{copy.lead}</p>
      <button type="button" onClick={onOpenDocuments}>{copy.documents}<span aria-hidden="true">→</span></button>
    </section>
  );
}
