"use client";

import type { IntakeDocumentState } from "../../db/intake-documents";
import type { IntakeR1State } from "../../lib/intake-r1";
import { AZYLGO_LOCALE_META, type AzylGoLocale } from "../../lib/azylgo-locale";
import type {
  PostOnboardingPolicy,
  PostOnboardingPrimaryTarget,
} from "../../lib/post-onboarding-hierarchy";
import {
  accountHomeR2Messages,
  postOnboardingHierarchyMessages,
} from "../content/account-home-r2";
import { intakeDocumentsR1Messages } from "../content/intake-documents-r1";
import { cabinetMessages } from "../../shared/i18n/cabinet";
import styles from "./AccountHomeR2.module.css";

type AccountHomeR2Props = {
  locale: AzylGoLocale;
  intakeState: IntakeR1State;
  documentState: IntakeDocumentState;
  policy: PostOnboardingPolicy;
  onOpenPrimary: (target: PostOnboardingPrimaryTarget) => void;
  onOpenSituation: () => void;
  onOpenDocuments: () => void;
  onOpenLifeToLaw: () => void;
  onOpenDrafts?: () => void;
  activeWorkflowCount: number;
  intakeEnabled: boolean;
  lifeToLawAvailable: boolean;
};

function activeDocumentCount(state: IntakeDocumentState) {
  const draftCount = state.draftPackage?.files.filter((file) => file.status === "stored").length ?? 0;
  const submittedCount = state.submittedPackages.reduce(
    (total, item) => total + item.files.filter((file) => file.status === "stored").length,
    0,
  );
  return draftCount + submittedCount;
}

export default function AccountHomeR2({
  locale,
  intakeState,
  documentState,
  policy,
  onOpenPrimary,
  onOpenSituation,
  onOpenDocuments,
  onOpenLifeToLaw,
  onOpenDrafts,
  activeWorkflowCount,
  intakeEnabled,
  lifeToLawAvailable,
}: AccountHomeR2Props) {
  const messages = accountHomeR2Messages(locale);
  const hierarchy = postOnboardingHierarchyMessages(locale, policy);
  const documentMessages = intakeDocumentsR1Messages(locale);
  const cabinet = cabinetMessages(locale);
  const localeMeta = AZYLGO_LOCALE_META[locale];
  const documentCount = activeDocumentCount(documentState);
  const uploadFirst = documentCount === 0 && policy.priority !== "urgent";
  const intakeCompleted = intakeState.status === "documents";
  const intakeStarted = intakeCompleted
    || intakeState.version > 1
    || intakeState.currentStep !== "location"
    || intakeState.input.location !== null;
  const situationStatus = intakeCompleted
    ? messages.completed
    : intakeStarted
      ? messages.inProgress
      : messages.notStarted;
  const primaryDetail = [
    hierarchy.title,
    hierarchy.lead,
    hierarchy.boundary,
    policy.primaryAction === "resume-workflow"
      ? messages.activeWorkflows.replace("{count}", String(activeWorkflowCount))
      : "",
  ].filter(Boolean).join(" ");

  return (
    <section
      className={styles.shell}
      lang={localeMeta.htmlLang}
      dir={localeMeta.direction}
      aria-labelledby="account-home-r2-title"
    >
      <header className={styles.hero}>
        <p className={styles.eyebrow}>{messages.eyebrow}</p>
        <h1 id="account-home-r2-title">{messages.title}</h1>
        <p>{messages.lead}</p>
      </header>

      <button
        className={styles.primaryCard}
        type="button"
        data-priority={policy.priority}
        onClick={() => onOpenPrimary(uploadFirst ? "documents" : policy.primaryTarget)}
      >
        <span className={styles.cardEyebrow}>{uploadFirst ? documentMessages.eyebrow : hierarchy.eyebrow}</span>
        <strong>{uploadFirst ? documentMessages.collectingTitle : hierarchy.action}</strong>
        <span className={styles.primaryDetail}>{uploadFirst ? documentMessages.collectingLead : primaryDetail}</span>
        <span className={styles.arrow} aria-hidden="true">→</span>
      </button>

      {!uploadFirst && policy.primaryTarget !== "documents" && (
        <button className={styles.situationCard} type="button" onClick={onOpenDocuments}>
          <span>
            <span className={styles.cardEyebrow}>{documentMessages.eyebrow}</span>
            <strong>{documentCount > 0 ? messages.primaryOpen : messages.primaryUpload}</strong>
            <small>{documentCount > 0 ? documentMessages.fileCount.replace("{count}", String(documentCount)) : documentMessages.empty}</small>
          </span>
          <span className={styles.arrow} aria-hidden="true">→</span>
        </button>
      )}

      {lifeToLawAvailable && (uploadFirst || policy.primaryTarget !== "life-to-law") && (
        <button className={styles.situationCard} type="button" onClick={onOpenLifeToLaw}>
          <span>
            <span className={styles.cardEyebrow}>{messages.eventEyebrow}</span>
            <strong>{messages.eventAction}</strong>
            <small>{activeWorkflowCount > 0
              ? messages.activeWorkflows.replace("{count}", String(activeWorkflowCount))
              : messages.eventLead}</small>
          </span>
          <span className={styles.arrow} aria-hidden="true">→</span>
        </button>
      )}

      {onOpenDrafts && (
        <button className={styles.situationCard} type="button" onClick={onOpenDrafts}>
          <span><strong>{cabinet.nav.drafts}</strong><small>{cabinet.drafting.notSubmitted}</small></span>
          <span className={styles.arrow} aria-hidden="true">→</span>
        </button>
      )}

      <section className={styles.knowledgeCard} aria-labelledby="account-knowledge-title">
        <p className={styles.cardEyebrow}>{messages.summaryEyebrow}</p>
        <h2 id="account-knowledge-title">
          {documentCount > 0 ? messages.knownTitle : messages.unknownTitle}
        </h2>
        <p>{documentCount > 0 ? messages.knownLead : messages.unknownLead}</p>
        <dl>
          <div>
            <dt>{hierarchy.locationLabel}</dt>
            <dd>{hierarchy.locationValue}</dd>
          </div>
          <div>
            <dt>{hierarchy.procedureLabel}</dt>
            <dd>{hierarchy.procedureValue}</dd>
          </div>
          <div>
            <dt>{messages.stageLabel}</dt>
            <dd>{messages.unknownStage}</dd>
          </div>
        </dl>
      </section>

      {intakeEnabled && (
        <button className={styles.situationCard} type="button" onClick={onOpenSituation}>
          <span>
            <span className={styles.cardEyebrow}>{messages.situationTitle}</span>
            <strong>{situationStatus}</strong>
            <small>{messages.later}</small>
          </span>
          <span className={styles.arrow} aria-hidden="true">→</span>
        </button>
      )}

      <p className={styles.privacy}>{messages.privacy}</p>
    </section>
  );
}
