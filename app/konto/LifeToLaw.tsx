"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { IntakeDocumentState } from "../../db/intake-documents";
import type { LifeToLawSession, LifeToLawState, LifeToLawStatus } from "../../db/life-to-law";
import { lifeToLawMessages } from "../content/life-to-law-r1";
import { AZYLGO_LOCALE_META, type AzylGoLocale } from "../../lib/azylgo-locale";
import {
  classifyLifeEvent,
  detectSafetyRoute,
  isLifeToLawQuestionVisible,
  LIFE_TO_LAW_PROCEDURES,
  lifeToLawText,
  type LifeToLawAnswers,
  type LifeToLawProcedureId,
  type LifeToLawQuestion,
} from "../../lib/life-to-law";
import {
  LifeToLawMutationClientError,
  performLifeToLawMutation,
} from "../../lib/life-to-law-mutation-client";
import styles from "./LifeToLaw.module.css";
import { cabinetCommand } from "../../shared/ui/cabinet-api";
import { supportMessages } from "../../shared/i18n/support";

type SpeechRecognitionEventLike = { results: ArrayLike<{ 0: { transcript: string }; isFinal: boolean }> };
type SpeechRecognitionLike = {
  lang: string; interimResults: boolean; continuous: boolean;
  start(): void; stop(): void;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onend: (() => void) | null;
  onerror: (() => void) | null;
};
type SpeechRecognitionConstructor = new () => SpeechRecognitionLike;

function answerLabel(question: LifeToLawQuestion, value: string | null | undefined, locale: AzylGoLocale, unknown: string) {
  if (value === "__UNKNOWN__") return unknown;
  const option = question.options?.find((item) => item.value === value);
  return option ? lifeToLawText(option.label, locale) : value || "—";
}

function statusIndex(status: LifeToLawStatus) {
  return ["questions", "review", "ready_to_sign", "ready_to_send", "sent", "waiting", "complete"].indexOf(status);
}

function nextVisibleQuestionIndex(procedureId: LifeToLawProcedureId, answers: LifeToLawAnswers, start: number, direction = 1) {
  const questions = LIFE_TO_LAW_PROCEDURES[procedureId].questions;
  for (let index = start; index >= 0 && index < questions.length; index += direction) {
    if (isLifeToLawQuestionVisible(questions[index], answers)) return index;
  }
  return -1;
}

function nextUnansweredQuestionIndex(procedureId: LifeToLawProcedureId, answers: LifeToLawAnswers, start: number) {
  const questions = LIFE_TO_LAW_PROCEDURES[procedureId].questions;
  for (let index = start; index < questions.length; index += 1) {
    if (isLifeToLawQuestionVisible(questions[index], answers) && !answers[questions[index].id]) return index;
  }
  return -1;
}

export default function LifeToLaw({
  locale,
  initialState,
  documentState,
  onOpenDocuments,
  onStateChange,
}: {
  locale: AzylGoLocale;
  initialState: LifeToLawState;
  documentState: IntakeDocumentState;
  onOpenDocuments: () => void;
  onStateChange?: (state: LifeToLawState) => void;
}) {
  const m = lifeToLawMessages(locale);
  const support = supportMessages(locale);
  const localeMeta = AZYLGO_LOCALE_META[locale];
  const [sessions, setSessions] = useState([...initialState.sessions]);
  const [eventText, setEventText] = useState("");
  const [candidates, setCandidates] = useState<LifeToLawProcedureId[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [draftAnswer, setDraftAnswer] = useState("");
  const [selectedProofId, setSelectedProofId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [voiceMessage, setVoiceMessage] = useState("");
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const transferRef = useRef<{ text: string; key: string } | null>(null);
  const questionHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const active = sessions.find((session) => session.id === activeId) ?? null;
  const procedure = active ? LIFE_TO_LAW_PROCEDURES[active.procedureId] : null;
  const question = active && active.status === "questions" ? procedure?.questions[active.currentQuestion] : null;
  const visibleQuestions = active && procedure ? procedure.questions.filter((item) => isLifeToLawQuestionVisible(item, active.answers)) : [];
  const matches = useMemo(() => classifyLifeEvent(eventText), [eventText]);
  const proofFiles = useMemo(() => {
    const files = [
      ...(documentState.draftPackage?.files ?? []),
      ...documentState.submittedPackages.flatMap((item) => item.files),
    ].filter((file) => file.status === "stored");
    return [...new Map(files.map((file) => [file.id, { id: file.id, originalFilename: file.originalFilename }])).values()];
  }, [documentState]);

  useEffect(() => {
    const stored = window.sessionStorage.getItem("azylgo-life-to-law-active");
    if (!stored || !initialState.sessions.some((session) => session.id === stored)) return;
    const frame = window.requestAnimationFrame(() => setActiveId(stored));
    return () => window.cancelAnimationFrame(frame);
  }, [initialState.sessions]);

  useEffect(() => {
    onStateChange?.({ sessions });
  }, [onStateChange, sessions]);

  useEffect(() => {
    if (active?.status === "questions" && question) questionHeadingRef.current?.focus();
  }, [active?.currentQuestion, active?.status, question]);

  function analyzeEvent() {
    setError("");
    const safety = detectSafetyRoute(eventText);
    if (safety) {
      const target = safety === "detention" ? "/sprawa/detencja" : "/sprawa/negatywna-decyzja";
      const warning = safety === "detention" ? m.urgentDetention : m.urgentDecision;
      if (window.confirm(`${warning}\n\n${m.next}`)) window.location.assign(target);
      return;
    }
    setCandidates(matches.map((match) => match.procedureId));
    if (!matches.length) setError(m.clarification);
  }

  async function transferQuestion() {
    const text = eventText.trim();
    if (!text || busy) return;
    if (transferRef.current?.text !== text) transferRef.current = { text, key: crypto.randomUUID() };
    setBusy(true); setError("");
    try {
      // Explicit transfer shares only the visible question, not other answers or private assistant history.
      await cabinetCommand("/api/v2/me/support", { action: "message", message: text }, { idempotencyKey: transferRef.current.key });
      window.location.assign("/konto/wiadomosci");
    } catch { setError(m.saveError); setBusy(false); }
  }

  function startVoice() {
    setVoiceMessage("");
    const scope = window as typeof window & { SpeechRecognition?: SpeechRecognitionConstructor; webkitSpeechRecognition?: SpeechRecognitionConstructor };
    const Constructor = scope.SpeechRecognition ?? scope.webkitSpeechRecognition;
    if (!Constructor) {
      setVoiceMessage(m.unsupportedVoice);
      return;
    }
    const recognition = new Constructor();
    recognition.lang = localeMeta.htmlLang;
    recognition.interimResults = true;
    recognition.continuous = false;
    recognition.onresult = (voiceEvent) => {
      let transcript = "";
      for (let index = 0; index < voiceEvent.results.length; index += 1) transcript += `${voiceEvent.results[index][0].transcript} `;
      setEventText(transcript.trim());
      setVoiceMessage(m.listening);
    };
    recognition.onend = () => setVoiceMessage("");
    recognition.onerror = () => setVoiceMessage(m.unsupportedVoice);
    recognitionRef.current = recognition;
    recognition.start();
    setVoiceMessage(m.listening);
  }

  async function createSession(procedureId: LifeToLawProcedureId) {
    if (!eventText.trim()) return;
    setBusy(true); setError("");
    try {
      const mutation = await performLifeToLawMutation({
        method: "POST",
        payload: { mutationId: crypto.randomUUID(), procedureId, eventText },
      });
      const session = mutation.session;
      if (mutation.state) setSessions([...mutation.state.sessions]);
      else setSessions((current) => [session, ...current.filter((item) => item.id !== session.id)]);
      window.sessionStorage.setItem("azylgo-life-to-law-active", session.id);
      const remaining = candidates.filter((item) => item !== procedureId);
      setActiveId(session.id); setCandidates(remaining); if (!remaining.length) setEventText(""); setDraftAnswer("");
    } catch (requestError) {
      if (requestError instanceof LifeToLawMutationClientError && requestError.state) {
        setSessions([...requestError.state.sessions]);
      }
      setError(m.saveError);
    } finally { setBusy(false); }
  }

  async function saveSession(
    session: LifeToLawSession,
    update: Partial<Pick<LifeToLawSession, "answers" | "currentQuestion" | "status">>,
    optimistic = false,
  ) {
    const optimisticSession: LifeToLawSession = { ...session, ...update };
    if (optimistic) {
      setSessions((current) => current.map((item) => item.id === session.id ? optimisticSession : item));
    }
    setBusy(true); setError("");
    try {
      const mutation = await performLifeToLawMutation({
        method: "PUT",
        payload: {
          mutationId: crypto.randomUUID(),
          id: session.id,
          expectedVersion: session.version,
          answers: update.answers ?? session.answers,
          currentQuestion: update.currentQuestion ?? session.currentQuestion,
          status: update.status ?? session.status,
        },
      });
      const saved = mutation.session;
      if (mutation.state) setSessions([...mutation.state.sessions]);
      else setSessions((current) => current.map((item) => item.id === saved.id ? saved : item));
      setDraftAnswer("");
      return saved;
    } catch (requestError) {
      const authoritative = requestError instanceof LifeToLawMutationClientError
        ? requestError.state
        : null;
      if (authoritative) setSessions([...authoritative.sessions]);
      else if (optimistic) {
        setSessions((current) => current.map((item) => item.id === session.id ? session : item));
      }
      setError(m.saveError);
      return null;
    } finally { setBusy(false); }
  }

  async function answerCurrent(value = draftAnswer) {
    if (!active || !question || (!value.trim() && question.required)) return;
    const previousDraft = draftAnswer;
    const answers: LifeToLawAnswers = { ...active.answers, [question.id]: value.trim() || null };
    const nextQuestion = nextUnansweredQuestionIndex(active.procedureId, answers, active.currentQuestion + 1);
    setDraftAnswer("");
    const saved = await saveSession(
      active,
      {
        answers,
        currentQuestion: nextQuestion < 0 ? active.currentQuestion : nextQuestion,
        status: nextQuestion < 0 ? "review" : "questions",
      },
      true,
    );
    if (!saved) setDraftAnswer(previousDraft);
  }

  async function goToQuestion(session: LifeToLawSession, index: number) {
    const target = LIFE_TO_LAW_PROCEDURES[session.procedureId].questions[index];
    if (!target) return;
    const previousDraft = draftAnswer;
    const value = session.answers[target.id];
    const targetDraft = value === "__UNKNOWN__" || value === null ? "" : value ?? "";
    setDraftAnswer(targetDraft);
    const saved = await saveSession(session, { currentQuestion: index, status: "questions" }, true);
    if (saved) setDraftAnswer(targetDraft);
    else setDraftAnswer(previousDraft);
  }

  function openDocuments() {
    if (active) window.sessionStorage.setItem("azylgo-life-to-law-active", active.id);
    onOpenDocuments();
  }

  async function advanceStatus(session: LifeToLawSession) {
    const sequence: LifeToLawStatus[] = ["review", "ready_to_sign", "ready_to_send", "sent", "waiting", "complete"];
    const current = sequence.indexOf(session.status);
    if (current < 0 || current === sequence.length - 1) return;
    await saveSession(session, { status: sequence[current + 1] });
  }

  if (active && procedure) {
    return (
      <section className={styles.flow} lang={localeMeta.htmlLang} dir={localeMeta.direction}>
        <button className={styles.back} type="button" onClick={() => { const previous = active.status === "questions" ? nextVisibleQuestionIndex(active.procedureId, active.answers, active.currentQuestion - 1, -1) : -1; if (previous >= 0) void goToQuestion(active, previous); else { window.sessionStorage.removeItem("azylgo-life-to-law-active"); setActiveId(null); setDraftAnswer(""); setError(""); } }}>← {m.back}</button>
        <header className={styles.flowHeader}>
          <p className={styles.eyebrow}>{procedure.id} · {procedure.formKind === "OFFICIAL_FORM" ? m.official : m.freeForm}</p>
          <h2>{lifeToLawText(procedure.title, locale)}</h2>
          <p>{lifeToLawText(procedure.consequence, locale)}</p>
        </header>

        {active.status === "questions" && question && (
          <div className={styles.questionCard}>
            <div className={styles.progress}><span style={{ width: `${((visibleQuestions.findIndex((item) => item.id === question.id) + 1) / Math.max(1, visibleQuestions.length)) * 100}%` }} /></div>
            <p className={styles.counter}>{visibleQuestions.findIndex((item) => item.id === question.id) + 1} / {visibleQuestions.length}</p>
            <h3 id="life-to-law-question" ref={questionHeadingRef} tabIndex={-1}>{lifeToLawText(question.label, locale)}</h3>
            {active.answerSources[question.id] && <p className={styles.answerSource}>{active.answerSources[question.id] === "intake" ? m.fromIntake : m.fromUser}</p>}
            <details><summary>{m.why}</summary><p>{lifeToLawText(question.why, locale)}</p></details>
            {question.type === "choice" ? (
              <div className={styles.options} role="group" aria-labelledby="life-to-law-question">{question.options?.map((option) => <button key={option.value} type="button" disabled={busy} onClick={() => void answerCurrent(option.value)}>{lifeToLawText(option.label, locale)}</button>)}</div>
            ) : question.type === "textarea" ? (
              <textarea id="life-to-law-answer" aria-labelledby="life-to-law-question" value={draftAnswer} onChange={(event) => setDraftAnswer(event.target.value)} rows={6} />
            ) : (
              <input id="life-to-law-answer" aria-labelledby="life-to-law-question" type={question.type === "date" ? "date" : "text"} value={draftAnswer} onChange={(event) => setDraftAnswer(event.target.value)} />
            )}
            <div className={styles.questionActions}>
              {question.allowUnknown && <button className={styles.secondary} type="button" disabled={busy} onClick={() => void answerCurrent("__UNKNOWN__")}>{m.unknown}</button>}
              {question.type !== "choice" && <button className={styles.primary} type="button" disabled={busy || (question.required && !draftAnswer.trim())} onClick={() => void answerCurrent()}>{busy ? m.loading : m.next} →</button>}
            </div>
            <button className={styles.later} type="button" onClick={() => setActiveId(null)}>{m.later}</button>
          </div>
        )}

        {active.status !== "questions" && (
          <div className={styles.reviewCard}>
            <p className={styles.eyebrow}>{m.reviewTitle}</p>
            <h3>{lifeToLawText(procedure.title, locale)}</h3>
            <p>{m.reviewLead}</p>
            <h4>{m.answers}</h4>
            <dl>{procedure.questions.map((item, index) => isLifeToLawQuestionVisible(item, active.answers) ? <div key={item.id}><dt>{lifeToLawText(item.label, locale)}</dt><dd>{answerLabel(item, active.answers[item.id], locale, m.unknown)}{active.answerSources[item.id] && <small>{active.answerSources[item.id] === "intake" ? m.fromIntake : m.fromUser}</small>}</dd>{statusIndex(active.status) < statusIndex("sent") && <button type="button" onClick={() => void goToQuestion(active, index)}>{m.edit}</button>}</div> : null)}</dl>
            <h4>{m.needed}</h4>
            <ul>{procedure.attachments.map((item) => <li key={item.pl}>{lifeToLawText(item, locale)}</li>)}</ul>
            <p className={styles.signNote}>{m.signDateNote}</p>
            <h4>{m.submitTitle}</h4>
            <dl className={styles.submission}><div><dt>{m.recipient}</dt><dd>{procedure.recipient}</dd></div><div><dt>{m.channels}</dt><dd><ul>{procedure.channels.map((channel) => <li key={channel}>{channel}</li>)}</ul></dd></div></dl>
            <p className={styles.preparedBoundary}>{m.preparedBoundary}</p>
            <a className={styles.download} href={`/api/portal/life-to-law/document/${active.id}`} target="_blank" rel="noopener noreferrer">{m.downloadPrepared} ↗</a>
            {procedure.officialFiles.length > 0 && <div className={styles.files}>{procedure.officialFiles.map((file) => <a key={file.href} href={file.href} target="_blank" rel="noopener noreferrer">{file.label} ↗</a>)}</div>}
            <p className={styles.sourceMeta}>{m.checkedAt}: <time dateTime={procedure.verifiedAt}>{new Intl.DateTimeFormat(localeMeta.htmlLang, { dateStyle: "long", timeZone: "UTC" }).format(new Date(`${procedure.verifiedAt}T00:00:00Z`))}</time></p>
            <a className={styles.source} href={procedure.sourceUrl} target="_blank" rel="noopener noreferrer">{m.source} ↗</a>
            <ol className={styles.stageList}>
              {[m.reviewTitle, m.signed, m.readyToSend, m.sent, m.waiting, m.complete].map((label, index) => <li key={label} data-active={statusIndex(active.status) >= index + 1}>{label}</li>)}
            </ol>
            {active.status !== "complete" && active.status !== "sent" && <button className={styles.primary} type="button" disabled={busy} onClick={() => void advanceStatus(active)}>{busy ? m.loading : active.status === "review" ? m.nextStage : active.status === "ready_to_sign" ? m.signed : active.status === "ready_to_send" ? m.sent : m.complete} →</button>}
            {(active.status === "sent" || active.status === "waiting") && <button className={styles.secondary} type="button" onClick={openDocuments}>{m.addProof}</button>}
            {active.status === "sent" && (
              <div className={styles.proofPicker}>
                <label htmlFor="life-to-law-proof">{m.chooseProof}</label>
                <select id="life-to-law-proof" value={selectedProofId} onChange={(event) => setSelectedProofId(event.target.value)}>
                  <option value="">{m.noProof}</option>
                  {proofFiles.map((file) => <option key={file.id} value={file.id}>{file.originalFilename}</option>)}
                </select>
                <button className={styles.primary} type="button" disabled={busy || !selectedProofId} onClick={() => void saveSession(active, { answers: { ...active.answers, submissionProof: selectedProofId }, status: "waiting" })}>{busy ? m.loading : m.proofSaved} →</button>
              </div>
            )}
          </div>
        )}
        {error && <p className={styles.error} role="alert">{error}</p>}
      </section>
    );
  }

  return (
    <section className={styles.shell} lang={localeMeta.htmlLang} dir={localeMeta.direction} aria-labelledby="life-to-law-title">
      <header className={styles.hero}>
        <p className={styles.eyebrow}>{m.eyebrow}</p>
        <h1 id="life-to-law-title">{m.title}</h1>
        <p>{m.lead}</p>
      </header>
      <div className={styles.composer}>
        <div className={styles.modes}><span>{m.textMode}</span><button type="button" onClick={startVoice}>◉ {m.voiceMode}</button><button type="button" onClick={openDocuments}>▧ {m.photoMode}</button></div>
        <p className={styles.inputBoundary}>{m.photoHint}</p>
        <textarea aria-label={m.explain} value={eventText} maxLength={4000} onChange={(event) => { setEventText(event.target.value); setCandidates([]); setError(""); }} placeholder={m.placeholder} rows={5} />
        <div className={styles.composerFooter}><small>{voiceMessage || m.explain}</small><button className={styles.primary} type="button" disabled={!eventText.trim()} onClick={analyzeEvent}>{m.send} →</button></div>
        <details><summary>{support.write}</summary><p>{support.teamLead}</p>
          <button className={styles.secondary} type="button" disabled={busy || !eventText.trim()} onClick={() => void transferQuestion()}>{busy ? m.loading : support.send} →</button>
        </details>
      </div>
      {candidates.length > 0 && (
        <section className={styles.confirm} aria-live="polite">
          <p className={styles.eyebrow}>{m.understood}</p>
          {candidates.map((procedureId) => {
            const item = LIFE_TO_LAW_PROCEDURES[procedureId];
            return (
              <article className={styles.candidate} key={procedureId}>
                <h2>{lifeToLawText(item.understood, locale)}</h2>
                <p>{lifeToLawText(item.consequence, locale)}</p>
                <div>
                  <button className={styles.primary} type="button" disabled={busy} onClick={() => void createSession(procedureId)}>{busy ? m.loading : m.yes} →</button>
                  <button className={styles.secondary} type="button" disabled={busy} onClick={() => { setCandidates((current) => current.filter((id) => id !== procedureId)); setError(""); }}>{m.no}</button>
                </div>
              </article>
            );
          })}
        </section>
      )}
      {error && <p className={styles.error} role="alert">{error}</p>}
      {sessions.length > 0 && (
        <section className={styles.activeList}>
          <p className={styles.eyebrow}>{m.active}</p>
          {sessions.map((session) => {
            const item = LIFE_TO_LAW_PROCEDURES[session.procedureId];
            return <button key={session.id} type="button" onClick={() => { window.sessionStorage.setItem("azylgo-life-to-law-active", session.id); setActiveId(session.id); setDraftAnswer(""); }}><span><strong>{lifeToLawText(item.title, locale)}</strong><small>{session.eventText}</small></span><span>{m.resume} →</span></button>;
          })}
        </section>
      )}
    </section>
  );
}
