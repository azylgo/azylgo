"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type { AzylGoLocale } from "../../lib/azylgo-locale";
import { AZYLGO_LOCALE_META } from "../../lib/azylgo-locale";
import type { SupportConversation } from "../contracts/support";
import { supportMessages } from "../i18n/support";
import { cabinetMessages } from "../i18n/cabinet";
import { documentPackageMessages } from "../i18n/document-package";
import { cabinetGet, cabinetCommand } from "./cabinet-api";
import styles from "./SupportConversationPanel.module.css";

export default function SupportConversationPanel({ locale, dossierId }: { locale: AzylGoLocale; dossierId?: string }) {
  const staff = Boolean(dossierId);
  const copy = supportMessages(locale), common = cabinetMessages(locale);
  const packageCopy = documentPackageMessages(locale);
  const endpoint = staff ? "/api/v2/work/support" : "/api/v2/me/support";
  const query = dossierId ? `?dossierId=${encodeURIComponent(dossierId)}` : "";
  const [data, setData] = useState<SupportConversation | null>(null);
  const [message, setMessage] = useState("");
  const [answerRequestId, setAnswerRequestId] = useState<string | null>(null);
  const [action, setAction] = useState("reply");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [saved, setSaved] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const pending = useRef<{ text: string; action: string; request: string | null; key: string } | null>(null);

  const refresh = useCallback(async (signal?: AbortSignal, before?: string) => {
    const url = `${endpoint}${query}${before ? `${query ? "&" : "?"}before=${encodeURIComponent(before)}` : ""}`;
    const response = await cabinetGet<SupportConversation>(url, signal);
    if (signal?.aborted) return;
    setData(previous => {
      if (!previous) return response.data;
      const all = before ? [...response.data.messages, ...previous.messages] : [...previous.messages, ...response.data.messages];
      return { ...response.data, messages: [...new Map(all.map(item => [item.id, item])).values()],
        nextCursor: before ? response.data.nextCursor : previous.nextCursor };
    });
    setFailed(false);
  }, [endpoint, query]);

  useEffect(() => {
    const controller = new AbortController();
    const read = () => {
      if (document.visibilityState !== "visible") return;
      void refresh(controller.signal).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    };
    read();
    const timer = window.setInterval(read, 20_000);
    window.addEventListener("focus", read);
    return () => { controller.abort(); window.clearInterval(timer); window.removeEventListener("focus", read); };
  }, [refresh]);

  useEffect(() => {
    if (staff || !data?.unreadReplies) return;
    const controller = new AbortController();
    void cabinetCommand(endpoint, { action: "mark_read" }, { signal: controller.signal }).catch(() => {});
    return () => controller.abort();
  }, [staff, data?.unreadReplies, endpoint]);

  async function send(event: FormEvent) {
    event.preventDefault();
    const text = message.trim();
    if (busy || !text) return;
    const command = staff ? action : "message";
    if (!pending.current || pending.current.text !== text || pending.current.action !== command || pending.current.request !== answerRequestId) {
      pending.current = { text, action: command, request: answerRequestId, key: crypto.randomUUID() };
    }
    setBusy(true); setFailed(false); setSaved(false);
    try {
      await cabinetCommand(endpoint, { action: command, message: text,
        ...(dossierId ? { dossierId } : {}), ...(answerRequestId ? { answerRequestId } : {}) }, { idempotencyKey: pending.current.key });
      // A successful save remains successful even if the following read is temporarily unavailable.
      setMessage(""); setAnswerRequestId(null); pending.current = null; setSaved(true);
      await refresh();
      input.current?.focus();
    } catch { setFailed(true); }
    finally { setBusy(false); }
  }

  async function closeRequest(requestId: string) {
    if (busy) return;
    setBusy(true); setFailed(false);
    try { await cabinetCommand(endpoint, { action: "close_request", dossierId, requestId }); await refresh(); }
    catch { setFailed(true); }
    finally { setBusy(false); }
  }

  return <section className={styles.shell} lang={AZYLGO_LOCALE_META[locale].htmlLang} dir={AZYLGO_LOCALE_META[locale].direction}>
    <header><p className={styles.eyebrow}>{copy.team}</p><h1>{staff ? copy.reply : copy.write}</h1><p>{copy.teamLead}</p></header>
    {failed && <div className={styles.error} role="alert"><p>{common.common.errorTitle}</p><button type="button" onClick={() => void refresh().catch(() => setFailed(true))}>{common.common.retry}</button></div>}
    {!data && !failed && <p role="status">{common.common.loading}</p>}
    {data?.requests.map(request => <div className={styles.request} key={request.id}>
      <strong>{request.kind === "document" ? copy.requestDocument : copy.requestAnswer}</strong>
      <p>{request.text}</p>
      {request.dueOn && <time dateTime={request.dueOn}>{request.dueOn}</time>}
      {!staff && request.status === "answered_pending_review" && (
        <p className={styles.notice} role="status">{common.actions.uploadComplete}</p>
      )}
      {staff && request.responseText && <blockquote dir="auto">{request.responseText}</blockquote>}
      {staff && request.responseUploadSessionId && (
        <p className={styles.responseReference}>{common.actions.uploadComplete}: <bdi>{request.responseUploadSessionId}</bdi></p>
      )}
      {!staff && request.kind === "document" && request.status === "open" && (
        <Link href={`/konto/dokumenty/nowe?requestId=${encodeURIComponent(request.id)}`}>
          {common.actions.addDocuments}
        </Link>
      )}
      {!staff && request.kind === "question" && request.status === "open" && (
        <button type="button" disabled={busy} onClick={() => { setAnswerRequestId(request.id); input.current?.focus(); }}>
          {copy.reply}
        </button>
      )}
      {staff && (
        <button type="button" disabled={busy} onClick={() => void closeRequest(request.id)}>
          {copy.closeRequest}
        </button>
      )}
    </div>)}
    {data?.nextCursor && <button type="button" onClick={() => void refresh(undefined, data.nextCursor ?? undefined).catch(() => setFailed(true))}>{copy.older}</button>}
    <ol className={styles.messages} aria-label={copy.team} aria-live="polite" aria-relevant="additions">
      {data?.messages.map(item => <li key={item.id} className={styles.message} data-own={item.author === (staff ? "staff" : "account")}>
        <div><strong>{item.author === "account" ? (staff ? common.shell.applicantWorkspace : copy.me) : copy.operator}</strong>
          <time dateTime={item.createdAt.replace(" ", "T") + "Z"}>{new Intl.DateTimeFormat(locale, { dateStyle: "short", timeStyle: "short" }).format(new Date(item.createdAt.replace(" ", "T") + "Z"))}</time></div>
        {item.translation?.status === "ready" && item.translation.body
          ? <>
              <p dir="auto" lang={item.translation.languageTag}>{item.translation.body}</p>
              <details><summary>{packageCopy.showOriginal}</summary>
                <p dir="auto" lang={item.sourceLanguageTag}>{item.body}</p></details>
            </>
          : <>
              <p dir="auto" lang={item.sourceLanguageTag}>{item.body}</p>
              {item.translation && <p className={styles.notice}>{item.translation.status === "failed"
                ? packageCopy.translationFailed
                : packageCopy.translationPending}</p>}
            </>}
      </li>)}
    </ol>
    {!staff && data?.waitingForOperator && <p className={styles.notice} role="status">{copy.queued}</p>}
    <form className={styles.composer} onSubmit={event => void send(event)}>
      {answerRequestId && <p>{copy.reply}: {data?.requests.find(item => item.id === answerRequestId)?.text}</p>}
      <label htmlFor="support-message">{staff ? copy.reply : copy.write}</label>
      <textarea ref={input} id="support-message" rows={4} maxLength={4000} required dir="auto"
        value={message} disabled={busy} placeholder={copy.placeholder} onChange={event => { setMessage(event.target.value); setSaved(false); }} />
      {staff && <select aria-label={copy.reply} value={action} disabled={busy} onChange={event => setAction(event.target.value)}>
        <option value="reply">{copy.reply}</option><option value="request_document">{copy.requestDocument}</option><option value="request_answer">{copy.requestAnswer}</option>
      </select>}
      <div className={styles.actions}>{!staff && <Link href="/konto/dokumenty/nowe">{common.actions.addDocuments}</Link>}
        <button className={styles.send} disabled={busy || !message.trim() || !data} type="submit">{busy ? common.common.loading : copy.send}<span aria-hidden="true">→</span></button></div>
      {saved && <p role="status">{copy.saved}</p>}
    </form>
  </section>;
}
