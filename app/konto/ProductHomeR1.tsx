"use client";

import type { ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import { productHomeR1Messages } from "../content/product-home-r1";
import {
  AZYLGO_LOCALE_META,
  type AzylGoLocale,
} from "../../lib/azylgo-locale";
import type { IntakeR1State, IntakeR1Step } from "../../lib/intake-r1";
import DetentionSessionGuard from "./DetentionSessionGuard";
import IntakeR1 from "./IntakeR1";
import styles from "./ProductHomeR1.module.css";

export type ProductHomeR1State = {
  schemaVersion: 1;
  version: number;
  status: "draft" | "documents";
  currentStep: IntakeR1Step;
  securityMode: "standard" | "detention";
};

type ProductHomeR1Props = {
  initialLocale: AzylGoLocale;
  initialHomeState: ProductHomeR1State;
  documentsView: ReactNode;
};

function homeStateFromIntake(state: IntakeR1State): ProductHomeR1State {
  return {
    schemaVersion: 1,
    version: state.version,
    status: state.status,
    currentStep: state.currentStep,
    securityMode: state.input.location === "detention" ? "detention" : "standard",
  };
}

export default function ProductHomeR1({
  initialLocale,
  initialHomeState,
  documentsView,
}: ProductHomeR1Props) {
  const [homeState, setHomeState] = useState(initialHomeState);
  const [view, setView] = useState<"home" | "intake">(
    () => initialHomeState.status === "documents" ? "intake" : "home",
  );
  const headingRef = useRef<HTMLHeadingElement>(null);
  const copy = productHomeR1Messages[initialLocale];
  const localeMeta = AZYLGO_LOCALE_META[initialLocale];

  useEffect(() => {
    if (view !== "home") return;
    window.requestAnimationFrame(() => headingRef.current?.focus());
  }, [view]);

  if (view === "intake") {
    return (
      <div lang={localeMeta.htmlLang} dir={localeMeta.direction}>
        <IntakeR1
          initialLocale={initialLocale}
          documentsView={documentsView}
          onExit={(nextState) => {
            setHomeState(homeStateFromIntake(nextState));
            setView("home");
          }}
          exitLabel={copy.saveAndHome}
          exitSavingLabel={copy.savingAndHome}
        />
      </div>
    );
  }

  return (
    <section
      className={styles.shell}
      lang={localeMeta.htmlLang}
      dir={localeMeta.direction}
      aria-labelledby="product-home-r1-title"
    >
      {homeState.securityMode === "detention" && (
        <DetentionSessionGuard locale={initialLocale} />
      )}

      <div className={styles.intro}>
        <p className={styles.eyebrow}>{copy.eyebrow}</p>
        <h1 id="product-home-r1-title" ref={headingRef} tabIndex={-1}>
          {copy.title}
        </h1>
        <p>{copy.lead}</p>
      </div>

      <div className={styles.layout}>
        <section className={styles.knowledge} aria-labelledby="product-home-knowledge-title">
          <span className={styles.knowledgeMark} aria-hidden="true">?</span>
          <div>
            <h2 id="product-home-knowledge-title">{copy.unknownTitle}</h2>
            <p>{copy.unknownLead}</p>
          </div>
        </section>

        <section className={styles.nextAction} aria-labelledby="product-home-next-title">
          <h2 id="product-home-next-title">{copy.nextTitle}</h2>
          <p>{copy.draftLead}</p>
          <button
            className={styles.actionButton}
            type="button"
            onClick={() => setView("intake")}
          >
            {copy.continueDraft}
          </button>
        </section>
      </div>
    </section>
  );
}
