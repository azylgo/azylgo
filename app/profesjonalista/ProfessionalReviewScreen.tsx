"use client";

import { useCallback, useEffect, useState } from "react";
import type { AzylGoLocale } from "../../lib/azylgo-locale";
import { staffMessages } from "../../staff/i18n/staff";
import { cabinetMessages } from "../../shared/i18n/cabinet";
import { CabinetApiError, cabinetGet } from "../../shared/ui/cabinet-api";
import { CabinetEmpty, CabinetFailure, CabinetLoading } from "../../shared/ui/CabinetState";
import ReviewOperations from "../../shared/ui/ReviewOperations";
import styles from "./ProfessionalReviewScreen.module.css";

type UnknownRecord = Record<string, unknown>;

function records(value: unknown): UnknownRecord[] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return [];
  const items = (value as UnknownRecord).items;
  if (!Array.isArray(items)) return [];
  return items.filter((item): item is UnknownRecord => Boolean(item) && typeof item === "object" && !Array.isArray(item));
}

function safeError(error: unknown) {
  return error instanceof CabinetApiError
    ? error
    : new CabinetApiError({
        status: 0,
        code: "REQUEST_FAILED",
        messageKey: "cabinet.request.failed",
        retryable: true,
        requestId: null,
        currentVersion: null,
        fieldErrors: [],
      });
}

export default function ProfessionalReviewScreen({ locale }: { locale: AzylGoLocale }) {
  const common = cabinetMessages(locale).common;
  const routeCopy = staffMessages(locale).routes.reviews;
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<
    | { kind: "loading" }
    | { kind: "ready"; reviews: UnknownRecord[] }
    | { kind: "error"; error: CabinetApiError }
  >({ kind: "loading" });
  const retry = useCallback(() => setAttempt((value) => value + 1), []);

  useEffect(() => {
    const controller = new AbortController();
    setState((current) => current.kind === "ready" ? current : { kind: "loading" });
    cabinetGet<unknown>("/api/v2/work/reviews", controller.signal)
      .then((response) => {
        if (!controller.signal.aborted) setState({ kind: "ready", reviews: records(response.data) });
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setState({ kind: "error", error: safeError(error) });
      });
    return () => controller.abort();
  }, [attempt]);

  return (
    <div className={styles.page}>
      <header className={styles.intro}>
        <p className={styles.eyebrow}>{routeCopy.eyebrow}</p>
        <h1>{routeCopy.title}</h1>
        <p className={styles.lead}>{routeCopy.lead}</p>
      </header>
      {state.kind === "loading" && <CabinetLoading copy={common} />}
      {state.kind === "error" && <CabinetFailure copy={common} error={state.error} onRetry={retry} />}
      {state.kind === "ready" && state.reviews.length === 0 && (
        <CabinetEmpty title={routeCopy.emptyTitle} body={routeCopy.emptyBody} />
      )}
      {state.kind === "ready" && state.reviews.length > 0 && (
        <ReviewOperations locale={locale} reviews={state.reviews} onChanged={retry} />
      )}
    </div>
  );
}
