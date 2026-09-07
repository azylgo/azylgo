"use client";

import Link from "next/link";
import type { IntakeDocumentState } from "../../db/intake-documents";
import type { IntakeR1State } from "../../lib/intake-r1";
import { AZYLGO_LOCALE_META, type AzylGoLocale } from "../../lib/azylgo-locale";
import { accountHomeR2Messages } from "../content/account-home-r2";
import { intakeDocumentsR1Messages } from "../content/intake-documents-r1";
import { supportMessages } from "../../shared/i18n/support";
import SupportAttention from "./SupportAttention";
import styles from "./AccountHomeR2.module.css";

type Props = {
  locale: AzylGoLocale;
  intakeState: IntakeR1State;
  documentState: IntakeDocumentState;
  activeWorkflowCount: number;
  lifeToLawAvailable: boolean;
};
export function activeDocumentCount(state: IntakeDocumentState) {
  return (state.draftPackage?.files.filter(file => file.status === "stored").length ?? 0)
    + state.submittedPackages.reduce((count, item) => count + item.files.filter(file => file.status === "stored").length, 0);
}
export default function AccountHomeR2({ locale, intakeState, documentState, activeWorkflowCount, lifeToLawAvailable }: Props) {
  const copy = supportMessages(locale), messages = accountHomeR2Messages(locale);
  const documents = intakeDocumentsR1Messages(locale);
  const empty = activeDocumentCount(documentState) === 0;
  const travelAvailable = intakeState.input.location === "liberty";
  return <section className={styles.shell} lang={AZYLGO_LOCALE_META[locale].htmlLang} dir={AZYLGO_LOCALE_META[locale].direction} aria-labelledby="account-home-r2-title">
    <header className={styles.hero}><h1 id="account-home-r2-title">{copy.homeTitle}</h1><p>{copy.homeLead}</p></header>
    <SupportAttention locale={locale} />
    {/* The obsolete "urgent detention branch" card is removed. Detention still
        raises the team's work priority, it no longer creates an empty button. */}
    {empty && <Link className={styles.attentionCard} href="/konto/dokumenty/nowe" target="_blank" rel="noopener noreferrer">
      <span className={styles.attentionLabel}>{documents.eyebrow}</span><strong>{documents.collectingTitle}</strong><span>{documents.collectingLead}</span><span>{messages.primaryUpload} ↗</span>
    </Link>}
    <div className={styles.serviceGrid}>
      {lifeToLawAvailable && <Link className={styles.assistantCard} href="/konto/pytania" target="_blank" rel="noopener noreferrer">
        <span className={styles.serviceIcon} aria-hidden="true">↗</span><strong>{copy.assistant}</strong><span>{copy.assistantLead}</span><span>{copy.prepare} ↗</span>
      </Link>}
      <Link className={styles.serviceCard} href="/konto/wiadomosci" target="_blank" rel="noopener noreferrer"><strong>{copy.team}</strong><span>{copy.teamLead}</span><span>{copy.write} ↗</span></Link>
    </div>
    {activeWorkflowCount > 0 && <Link className={styles.situationCard} href="/konto/pytania" target="_blank" rel="noopener noreferrer">
      <strong>{messages.activeWorkflows.replace("{count}", String(activeWorkflowCount))}</strong><span className={styles.arrow} aria-hidden="true">↗</span>
    </Link>}
    {(travelAvailable || lifeToLawAvailable) && <section className={styles.services}><h2>{copy.services}</h2><div className={styles.serviceGrid}>
      {travelAvailable && <Link className={styles.serviceCard} href="/konto/wiadomosci" target="_blank" rel="noopener noreferrer"><strong>{copy.travel}</strong><span>{copy.travelLead}</span><span>{copy.write} ↗</span></Link>}
      {lifeToLawAvailable && <Link className={styles.serviceCard} href="/konto/pytania" target="_blank" rel="noopener noreferrer"><strong>{copy.letter}</strong><span>{copy.letterLead}</span><span>{copy.prepare} ↗</span></Link>}
    </div></section>}
    {!empty && <Link className={styles.libraryLink} href="/konto/dokumenty" target="_blank" rel="noopener noreferrer">{messages.primaryOpen} ↗</Link>}
  </section>;
}
