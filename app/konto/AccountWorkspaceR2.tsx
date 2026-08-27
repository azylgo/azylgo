"use client";

import { useMemo, useState } from "react";
import type { IntakeDocumentState } from "../../db/intake-documents";
import type { IntakeR1State } from "../../lib/intake-r1";
import type { LifeToLawState } from "../../db/life-to-law";
import { AZYLGO_LOCALE_META, type AzylGoLocale } from "../../lib/azylgo-locale";
import {
  resolvePostOnboardingPolicy,
  type PostOnboardingPrimaryTarget,
} from "../../lib/post-onboarding-hierarchy";
import { accountHomeR2Messages } from "../content/account-home-r2";
import { isLifeToLawLocale } from "../content/life-to-law-language-boundary";
import AccountHomeR2 from "./AccountHomeR2";
import DetentionSessionGuard from "./DetentionSessionGuard";
import IntakeDocumentsR1 from "./IntakeDocumentsR1";
import LifeToLaw from "./LifeToLaw";
import LifeToLawLanguageBoundary from "./LifeToLawLanguageBoundary";
import styles from "./AccountHomeR2.module.css";

type View = "home" | "life-to-law" | "documents";

export default function AccountWorkspaceR2({
  initialLocale,
  initialIntakeState,
  initialDocumentState,
  initialLifeToLawState,
  intakeEnabled,
}: {
  initialLocale: AzylGoLocale;
  initialIntakeState: IntakeR1State;
  initialDocumentState: IntakeDocumentState;
  initialLifeToLawState: LifeToLawState;
  intakeEnabled: boolean;
}) {
  const [view, setView] = useState<View>("home");
  const [documentsReturnView, setDocumentsReturnView] = useState<View>("home");
  const intakeState = initialIntakeState;
  const [documentState, setDocumentState] = useState(initialDocumentState);
  const [lifeToLawState, setLifeToLawState] = useState(initialLifeToLawState);
  const messages = accountHomeR2Messages(initialLocale);
  const localeMeta = AZYLGO_LOCALE_META[initialLocale];
  const lifeToLawAvailable = isLifeToLawLocale(initialLocale);
  const activeWorkflowCount = lifeToLawState.sessions.filter(
    (session) => session.status !== "complete",
  ).length;
  const policy = useMemo(
    () => resolvePostOnboardingPolicy(intakeState.input, { activeWorkflowCount }),
    [activeWorkflowCount, intakeState.input],
  );

  if (!policy) {
    return (
      <section className={styles.shell} lang={localeMeta.htmlLang} dir={localeMeta.direction}>
        <header className={styles.hero}>
          <p className={styles.eyebrow}>{messages.situationTitle}</p>
          <h1>{messages.primaryContinue}</h1>
          <p>{messages.submissionLocked}</p>
        </header>
        <button
          className={styles.situationCard}
          type="button"
          onClick={() => window.location.assign("/onboarding")}
        >
          <span><strong>{messages.primaryContinue}</strong></span>
          <span className={styles.arrow} aria-hidden="true">→</span>
        </button>
      </section>
    );
  }

  function handlePrimary(target: PostOnboardingPrimaryTarget) {
    if (target === "detention") {
      window.location.assign("/sprawa/detencja");
      return;
    }
    setView(target);
  }

  return (
    <>
      {intakeState.input.location === "detention" && (
        <DetentionSessionGuard locale={initialLocale} />
      )}

      {view === "home" && (
        <AccountHomeR2
          locale={initialLocale}
          intakeState={intakeState}
          documentState={documentState}
          policy={policy}
          onOpenPrimary={handlePrimary}
          onOpenSituation={() => window.location.assign("/konto/sytuacja")}
          onOpenDocuments={() => { setDocumentsReturnView("home"); setView("documents"); }}
          onOpenLifeToLaw={() => setView("life-to-law")}
          activeWorkflowCount={activeWorkflowCount}
          intakeEnabled={intakeEnabled}
          lifeToLawAvailable={lifeToLawAvailable}
        />
      )}

      {view !== "home" && (
        <div className={styles.subview} lang={localeMeta.htmlLang} dir={localeMeta.direction}>
          <div className={styles.subviewBar}>
            <button type="button" onClick={() => setView(view === "documents" ? documentsReturnView : "home")}>
              <span aria-hidden="true">←</span>{messages.backHome}
            </button>
          </div>
          {view === "life-to-law" && lifeToLawAvailable && (
            <LifeToLaw
              locale={initialLocale}
              initialState={lifeToLawState}
              documentState={documentState}
              onOpenDocuments={() => { setDocumentsReturnView("life-to-law"); setView("documents"); }}
              onStateChange={setLifeToLawState}
            />
          )}
          {view === "life-to-law" && !lifeToLawAvailable && (
            <LifeToLawLanguageBoundary
              locale={initialLocale}
              onOpenDocuments={() => {
                setDocumentsReturnView("life-to-law");
                setView("documents");
              }}
            />
          )}
          {view === "documents" && (
            <IntakeDocumentsR1
              initialState={documentState}
              initialLocale={initialLocale}
              onStateChange={setDocumentState}
              submissionEnabled={intakeEnabled && intakeState.status === "documents"}
              submissionLockedMessage={intakeEnabled ? messages.submissionLocked : messages.documentsStoredOnly}
            />
          )}
        </div>
      )}
    </>
  );
}
