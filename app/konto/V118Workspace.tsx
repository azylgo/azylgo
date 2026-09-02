"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { v118Pl } from "../content/v118-pl";
import type { PortalDashboard } from "../../db/portal";
import type { V118ProfileDocument, V118WorkspaceState } from "../../db/v118";
import { privateAiFailureAllowsRetry } from "../../lib/private-ai-document-analysis";
import V118DocumentBundles from "./V118DocumentBundles";
import V118DocumentSubjects from "./V118DocumentSubjects";
import styles from "./V118.module.css";

const c = v118Pl.workspace;

function formatBytes(value: number) {
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${Math.round(value / 1024)} KB`;
  return `${(value / 1024 / 1024).toFixed(1)} MB`;
}

function safeDate(value: string) {
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? value : new Intl.DateTimeFormat("pl-PL", { dateStyle: "medium", timeStyle: "short" }).format(parsed);
}

function documentStatus(document: V118ProfileDocument) {
  if (document.failureCode === "PRIVATE_AI_PDF_UNSUPPORTED") return c.pdfManualReview;
  if (document.failureCode === "PRIVATE_AI_IMAGE_TOO_LARGE") return c.largeImageManualReview;
  if (document.analysisStatus === "processing") return c.analyzing;
  if (document.analysisStatus === "needs_review") return c.analysisNeedsReview;
  if (document.analysisStatus === "failed") return c.analysisFailed;
  if (document.analysisStatus === "unavailable") return c.analysisUnavailable;
  return c.stored;
}

function nextActionHref(key: V118WorkspaceState["nextAction"]) {
  if (key === "emergency_help") return "/pomoc";
  if (key === "check_outside_centre_money") return "/sprawa/pieniadze";
  if (key === "prepare_interview") return "/navigator";
  if (key === "wait_for_review" || key === "review_case_map") return "#case-map";
  return "#document-inbox";
}

export default function V118Workspace({
  initialState,
  dashboard,
  showPrimaryAction = true,
}: {
  initialState: V118WorkspaceState;
  dashboard: PortalDashboard;
  showPrimaryAction?: boolean;
}) {
  const [state, setState] = useState(initialState);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [uploadProgress, setUploadProgress] = useState("");
  const errorRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const analysisPollRef = useRef<AbortController | null>(null);
  const action = c.nextActions[state.nextAction];
  const profile = dashboard.profiles.find((item) => item.id === state.profileId) ?? dashboard.profiles[0];

  useEffect(() => () => analysisPollRef.current?.abort(), []);

  function showError(message: string) {
    setError(message);
    window.requestAnimationFrame(() => errorRef.current?.focus());
  }

  async function send(actionName: string, payload: Record<string, unknown> = {}) {
    setBusy(actionName);
    setError("");
    try {
      const response = await fetch("/api/portal/v118", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: actionName, ...payload }),
      });
      const data = await response.json() as V118WorkspaceState & { error?: string };
      if (!response.ok) throw new Error(data.error || c.generalError);
      setState(data);
      return data;
    } catch (requestError) {
      showError(requestError instanceof Error ? requestError.message : c.generalError);
      return null;
    } finally {
      setBusy("");
    }
  }

  async function ensureSession() {
    if (state.uploadSession) return state.uploadSession;
    if (!state.profileId) return null;
    const updated = await send("start_upload_session", { profileId: state.profileId });
    return updated?.uploadSession ?? null;
  }

  async function uploadFiles(files: FileList | null) {
    if (!files?.length || !state.profileId) return;
    const session = await ensureSession();
    if (!session) return;
    setBusy("upload");
    setError("");
    try {
      for (let index = 0; index < files.length; index += 1) {
        setUploadProgress(c.uploading.replace("{current}", String(index + 1)).replace("{total}", String(files.length)));
        const formData = new FormData();
        formData.set("profileId", state.profileId);
        formData.set("sessionId", session.id);
        formData.set("document", files[index]);
        const response = await fetch("/api/portal/v118/documents", { method: "POST", body: formData });
        const data = await response.json() as { state?: V118WorkspaceState; error?: string };
        if (!response.ok || !data.state) throw new Error(data.error || c.uploadError);
        setState(data.state);
      }
      if (fileInputRef.current) fileInputRef.current.value = "";
    } catch (requestError) {
      showError(requestError instanceof Error ? requestError.message : c.uploadError);
    } finally {
      setBusy("");
      setUploadProgress("");
    }
  }

  async function analyze(documentId: string) {
    setBusy(`analyze-${documentId}`);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/portal/v118/documents/analysis", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ documentId }),
      });
      const data = await response.json() as {
        operationId?: string;
        code?: string;
        error?: string;
        state?: V118WorkspaceState;
      };
      if (!response.ok) {
        if (data.state) setState(data.state);
        throw new Error(data.error || c.analysisFailed);
      }
      if (!data.state) throw new Error(c.analysisFailed);
      setState(data.state);
      if (response.status === 202) {
        setNotice(c.analysisPending);
        analysisPollRef.current?.abort();
        const controller = new AbortController();
        analysisPollRef.current = controller;
        void pollAnalysis(documentId, controller);
      }
    } catch (requestError) {
      showError(requestError instanceof Error ? requestError.message : c.analysisFailed);
      await refresh();
    } finally {
      setBusy("");
    }
  }

  async function pollAnalysis(documentId: string, controller: AbortController) {
    try {
      for (let attempt = 0; attempt < 120; attempt += 1) {
        await new Promise((resolve) => window.setTimeout(resolve, 5_000));
        if (controller.signal.aborted) return;
        const response = await fetch("/api/portal/v118", { cache: "no-store", signal: controller.signal });
        const refreshed = await response.json() as V118WorkspaceState & { error?: string };
        if (!response.ok) throw new Error(refreshed.error || c.refreshError);
        setState(refreshed);
        const document = refreshed.documents.find((item) => item.id === documentId);
        if (!document || document.analysisStatus !== "processing") {
          setNotice("");
          return;
        }
      }
      setNotice(c.analysisPollingStopped);
    } catch {
      if (!controller.signal.aborted) setNotice(c.analysisPollingStopped);
    } finally {
      if (analysisPollRef.current === controller) analysisPollRef.current = null;
    }
  }

  async function removeDocument(documentId: string) {
    if (!window.confirm(c.deleteQuestion)) return;
    await send("delete_document", { documentId });
  }

  async function refresh() {
    try {
      const response = await fetch("/api/portal/v118", { cache: "no-store" });
      const data = await response.json() as V118WorkspaceState & { error?: string };
      if (!response.ok) throw new Error(data.error || c.refreshError);
      setState(data);
    } catch (requestError) {
      showError(requestError instanceof Error ? requestError.message : c.refreshError);
    }
  }

  return (
    <div className={styles.workspaceShell}>
      <header className={styles.workspaceHeading}>
        <div>
          <p className={styles.eyebrow}>{c.eyebrow}</p>
          <h1>{c.title}</h1>
          <p>{c.lead}</p>
        </div>
        <button className={styles.secondaryButton} type="button" onClick={refresh}>{c.refresh}</button>
      </header>

      {showPrimaryAction && (
        <section className={`${styles.primaryAction} ${state.nextAction === "emergency_help" ? styles.primaryUrgent : ""}`}>
          <p>{c.nextAction}</p>
          <h2>{action.title}</h2>
          <span>{action.text}</span>
          <Link className={styles.primaryButton} href={nextActionHref(state.nextAction)}>{action.action}<b aria-hidden="true">→</b></Link>
        </section>
      )}

      <div ref={errorRef} tabIndex={-1} className={error ? styles.error : styles.hiddenMessage} role="alert">{error}</div>
      <div className={notice ? styles.notice : styles.hiddenMessage} role="status">{notice}</div>

      <section className={styles.mapSection} id="case-map">
        <header>
          <div><p className={styles.eyebrow}>{c.proceedingsTitle}</p><h2>{c.proceedingsTitle}</h2><p>{c.proceedingsLead}</p></div>
          <span className={styles.reviewCount}>{c.pendingReview.replace("{count}", String(state.pendingReviewCount))}</span>
        </header>
        {state.proceedings.length === 0 ? <p className={styles.emptyState}>{c.noProceedings}</p> : (
          <div className={styles.proceedingGrid}>
            {state.proceedings.map((proceeding) => (
              <article className={styles.proceedingCard} key={proceeding.id}>
                <div><span>{proceeding.reviewLevel}</span><em>{c.candidateStatuses[proceeding.status]}</em></div>
                <h3>{c.proceedingKinds[proceeding.kind as keyof typeof c.proceedingKinds] ?? proceeding.kind}</h3>
                <p>{proceeding.stage.replaceAll("_", " ")}</p>
                <small>{c.confidenceLabels[proceeding.confidence]}</small>
              </article>
            ))}
          </div>
        )}

        {state.observations.length > 0 && (
          <details className={styles.observations}>
            <summary>{c.sourcesTitle}</summary>
            <div>
              {state.observations.slice(0, 24).map((observation) => (
                <article key={observation.id}>
                  <strong>{observation.key.replaceAll("_", " ").replaceAll(".", " · ")}</strong>
                  <span>{typeof observation.value === "string" ? observation.value : JSON.stringify(observation.value)}</span>
                  <small>{c.sourceLabels[observation.sourceType]} · {c.confidenceLabels[observation.confidence]} · {c.verificationLabels[observation.verificationStatus]}</small>
                </article>
              ))}
            </div>
          </details>
        )}
      </section>

      <section className={styles.documentSection} id="document-inbox">
        <header>
          <div><p className={styles.eyebrow}>{c.documentsTitle}</p><h2>{c.documentsTitle}</h2><p>{c.documentsLead}</p></div>
          {!state.uploadSession && state.profileId && (
            <button className={styles.primaryButton} type="button" onClick={() => send("start_upload_session", { profileId: state.profileId })} disabled={Boolean(busy)}>{c.startSession}<span aria-hidden="true">→</span></button>
          )}
        </header>

        {state.uploadSession && (
          <div className={styles.uploadPanel}>
            <label className={styles.fileButton}>
              <input ref={fileInputRef} type="file" multiple accept="application/pdf,image/jpeg,image/png,image/webp" onChange={(event) => uploadFiles(event.target.files)} disabled={Boolean(busy)} />
              <span aria-hidden="true">＋</span><strong>{busy === "upload" ? uploadProgress : c.addFiles}</strong>
            </label>
            <div>
              <p>{c.uploadReady.replace("{files}", String(Math.max(0, 100 - state.uploadSession.fileCount)))}</p>
              <small>{c.sessionLimit}</small>
              <small>{c.sessionExpires.replace("{date}", safeDate(state.uploadSession.expiresAt))}</small>
            </div>
          </div>
        )}

        {state.documents.length === 0 ? <p className={styles.emptyState}>{c.noDocuments}</p> : (
          <div className={styles.documentList}>
            {state.documents.map((document) => (
              <article key={document.id}>
                <div className={styles.documentIcon} aria-hidden="true">⌁</div>
                <div className={styles.documentBody}>
                  <strong>{document.detectedTitle || document.originalFilename}</strong>
                  <span>{formatBytes(document.sizeBytes)} · {documentStatus(document)}</span>
                  {document.duplicateOfDocumentId && <em>{c.duplicate}</em>}
                  {document.detectedType && <small>{document.detectedType.replaceAll("_", " ")}{document.authority ? ` · ${document.authority}` : ""}{document.caseNumber ? ` · ${document.caseNumber}` : ""}</small>}
                  {document.summary && <p>{document.summary}</p>}
                  {document.failureCode === "PRIVATE_AI_PDF_UNSUPPORTED" && <p className={styles.warning}>{c.pdfManualReview}</p>}
                  {document.failureCode === "PRIVATE_AI_IMAGE_TOO_LARGE" && <p className={styles.warning}>{c.largeImageManualReview}</p>}
                  {document.missingPageWarnings.map((warning) => <p className={styles.warning} key={warning}>! {warning}</p>)}
                </div>
                <div className={styles.documentActions}>
                  {document.analysisStatus !== "processing" && document.analysisStatus !== "needs_review"
                    && privateAiFailureAllowsRetry(document.failureCode) && (
                    <button type="button" onClick={() => analyze(document.id)} disabled={Boolean(busy)}>{busy === `analyze-${document.id}` ? c.analyzing : c.analyze}</button>
                  )}
                  <button type="button" onClick={() => removeDocument(document.id)} disabled={Boolean(busy)}>{c.delete}</button>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      {state.profileId && state.documents.length > 0 && (
        <V118DocumentSubjects profileId={state.profileId} documents={state.documents} onChanged={refresh} />
      )}

      {state.profileId && state.documents.length > 1 && (
        <V118DocumentBundles profileId={state.profileId} documents={state.documents} onChanged={refresh} />
      )}

      <section className={styles.existingCases}>
        <header><div><p className={styles.eyebrow}>{c.existingCases}</p><h2>{c.existingCases}</h2></div></header>
        {!profile?.cases.length ? <p className={styles.emptyState}>{c.noExistingCases}</p> : (
          <div>
            {profile.cases.map((portalCase) => (
              <Link href={`/konto/sprawa/${portalCase.id}`} key={portalCase.id}>
                <span><strong>{portalCase.title}</strong><small>{portalCase.status} · {portalCase.priority}</small></span><b>{c.openCase} →</b>
              </Link>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
