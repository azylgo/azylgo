"use client";

import { useState } from "react";
import type { IntakeDocumentState } from "../../db/intake-documents";
import type { IntakeR1State } from "../../lib/intake-r1";
import type { LifeToLawState } from "../../db/life-to-law";
import { AZYLGO_LOCALE_META, type AzylGoLocale } from "../../lib/azylgo-locale";
import { accountHomeR2Messages } from "../content/account-home-r2";
import AccountHomeR2 from "./AccountHomeR2";
import DetentionSessionGuard from "./DetentionSessionGuard";
import IntakeDocumentsR1 from "./IntakeDocumentsR1";
import IntakeR1 from "./IntakeR1";
import LifeToLaw from "./LifeToLaw";
import styles from "./AccountHomeR2.module.css";

type View = "home" | "life-to-law" | "situation" | "documents";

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
  const [intakeState, setIntakeState] = useState(initialIntakeState);
  const [documentState, setDocumentState] = useState(initialDocumentState);
  const [lifeToLawState, setLifeToLawState] = useState(initialLifeToLawState);
  const messages = accountHomeR2Messages(initialLocale);
  const localeMeta = AZYLGO_LOCALE_META[initialLocale];

  function handleIntakeState(next: IntakeR1State) {
    setIntakeState(next);
    if (next.status === "documents") setView("home");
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
          onOpenSituation={() => setView("situation")}
          onOpenDocuments={() => { setDocumentsReturnView("home"); setView("documents"); }}
          onOpenLifeToLaw={() => setView("life-to-law")}
          activeWorkflowCount={lifeToLawState.sessions.filter((session) => session.status !== "complete").length}
          intakeEnabled={intakeEnabled}
        />
      )}

      {view !== "home" && (
        <div className={styles.subview} lang={localeMeta.htmlLang} dir={localeMeta.direction}>
          <div className={styles.subviewBar}>
            <button type="button" onClick={() => setView(view === "documents" ? documentsReturnView : "home")}>
              <span aria-hidden="true">←</span>{messages.backHome}
            </button>
          </div>
          {view === "situation" && intakeEnabled && (
            <IntakeR1
              initialState={intakeState}
              initialLocale={initialLocale}
              onStateChange={handleIntakeState}
              showDetentionGuard={false}
            />
          )}
          {view === "life-to-law" && (
            <LifeToLaw
              locale={initialLocale}
              initialState={lifeToLawState}
              documentState={documentState}
              onOpenDocuments={() => { setDocumentsReturnView("life-to-law"); setView("documents"); }}
              onStateChange={setLifeToLawState}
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
