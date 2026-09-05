"use client";

import Link from "next/link";
import type { IntakeDocumentState } from "../../db/intake-documents";
import type { IntakeR1State } from "../../lib/intake-r1";
import { AZYLGO_LOCALE_META, type AzylGoLocale } from "../../lib/azylgo-locale";
import type { PostOnboardingPolicy, PostOnboardingPrimaryTarget } from "../../lib/post-onboarding-hierarchy";
import { accountHomeR2Messages, postOnboardingHierarchyMessages } from "../content/account-home-r2";
import { intakeDocumentsR1Messages } from "../content/intake-documents-r1";
import { supportMessages } from "../../shared/i18n/support";
import SupportAttention from "./SupportAttention";
import styles from "./AccountHomeR2.module.css";

type Props = {
  locale: AzylGoLocale; intakeState: IntakeR1State; documentState: IntakeDocumentState; policy: PostOnboardingPolicy;
  onOpenPrimary: (target: PostOnboardingPrimaryTarget) => void; onOpenSituation: () => void;
  onOpenDocuments: () => void; onOpenLifeToLaw: () => void; onOpenDrafts?: () => void;
  activeWorkflowCount: number; intakeEnabled: boolean; lifeToLawAvailable: boolean;
};
export function activeDocumentCount(state: IntakeDocumentState) {
  return (state.draftPackage?.files.filter(file => file.status === "stored").length ?? 0)
    + state.submittedPackages.reduce((count, item) => count + item.files.filter(file => file.status === "stored").length, 0);
}
export default function AccountHomeR2({ locale, intakeState, documentState, policy, onOpenPrimary, onOpenDocuments, onOpenLifeToLaw,
  activeWorkflowCount, lifeToLawAvailable }: Props) {
  const copy = supportMessages(locale), messages = accountHomeR2Messages(locale);
  const documents = intakeDocumentsR1Messages(locale), hierarchy = postOnboardingHierarchyMessages(locale, policy);
  const empty = activeDocumentCount(documentState) === 0;
  const travelAvailable = intakeState.input.location === "liberty";
  return <section className={styles.shell} lang={AZYLGO_LOCALE_META[locale].htmlLang} dir={AZYLGO_LOCALE_META[locale].direction} aria-labelledby="account-home-r2-title">
    <header className={styles.hero}><h1 id="account-home-r2-title">{copy.homeTitle}</h1><p>{copy.homeLead}</p></header>
    <SupportAttention locale={locale} />
    {policy.priority === "urgent" && <button type="button" className={styles.attentionCard} onClick={() => onOpenPrimary("detention")}><strong>{hierarchy.action}</strong><span>{hierarchy.lead}</span></button>}
    {empty && <button type="button" className={styles.attentionCard} onClick={() => onOpenPrimary("documents")}>
      <span className={styles.attentionLabel}>{documents.eyebrow}</span><strong>{documents.collectingTitle}</strong><span>{documents.collectingLead}</span><span>{messages.primaryUpload} →</span>
    </button>}
    <div className={styles.serviceGrid}>
      {lifeToLawAvailable && <button type="button" className={styles.assistantCard} onClick={onOpenLifeToLaw}>
        <span className={styles.serviceIcon} aria-hidden="true">↗</span><strong>{copy.assistant}</strong><span>{copy.assistantLead}</span><span>{copy.prepare} →</span>
      </button>}
      <Link className={styles.serviceCard} href="/konto/wiadomosci"><strong>{copy.team}</strong><span>{copy.teamLead}</span><span>{copy.write} →</span></Link>
    </div>
    {activeWorkflowCount > 0 && <button className={styles.situationCard} type="button" onClick={onOpenLifeToLaw}>
      <strong>{messages.activeWorkflows.replace("{count}", String(activeWorkflowCount))}</strong><span className={styles.arrow} aria-hidden="true">→</span>
    </button>}
    {(travelAvailable || lifeToLawAvailable) && <section className={styles.services}><h2>{copy.services}</h2><div className={styles.serviceGrid}>
      {travelAvailable && <Link className={styles.serviceCard} href="/konto/wiadomosci"><strong>{copy.travel}</strong><span>{copy.travelLead}</span><span>{copy.write} →</span></Link>}
      {lifeToLawAvailable && <button className={styles.serviceCard} type="button" onClick={onOpenLifeToLaw}><strong>{copy.letter}</strong><span>{copy.letterLead}</span><span>{copy.prepare} →</span></button>}
    </div></section>}
    {!empty && <button className={styles.libraryLink} type="button" onClick={onOpenDocuments}>{messages.primaryOpen} →</button>}
  </section>;
}
