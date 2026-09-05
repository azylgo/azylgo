"use client";
import { useCallback, useEffect, useState } from "react";
import { useStaffApp } from "./StaffAppContext";
import { cabinetGet, cabinetCommand } from "../../shared/ui/cabinet-api";
import { cabinetMessages } from "../../shared/i18n/cabinet";
import { supportMessages } from "../../shared/i18n/support";
import type { SupportTicket } from "../../shared/contracts/support";
import SupportConversationPanel from "../../shared/ui/SupportConversationPanel";
import styles from "../../shared/ui/SupportConversationPanel.module.css";

export default function SupportInbox() {
  const { locale, session } = useStaffApp();
  const copy = supportMessages(locale), common = cabinetMessages(locale).common;
  const [items, setItems] = useState<SupportTicket[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const authorized = session.kind === "ready" && session.capabilities.has("operations.manage");
  const refresh = useCallback(async (signal?: AbortSignal) => {
    const result = await cabinetGet<{ items: SupportTicket[] }>("/api/v2/work/support", signal);
    if (!signal?.aborted) { setItems(result.data.items); setFailed(false); }
  }, []);
  useEffect(() => {
    if (!authorized) return;
    const controller = new AbortController();
    const read = () => { if (document.visibilityState === "visible") void refresh(controller.signal).catch(() => { if (!controller.signal.aborted) setFailed(true); }); };
    read(); const timer = window.setInterval(read, 20_000);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [authorized, refresh]);
  async function select(ticket: SupportTicket) {
    if (busy) return;
    setBusy(true); setFailed(false);
    try {
      await cabinetCommand("/api/v2/work/support", { action: "claim", dossierId: ticket.dossierId });
      setSelected(ticket.dossierId); await refresh();
    } catch { setFailed(true); } finally { setBusy(false); }
  }
  if (session.kind === "loading") return <p role="status">{common.loading}</p>;
  if (!authorized) return <p role="alert">{common.blockedBody}</p>;
  if (selected) return <div className={styles.shell}><button type="button" onClick={() => { setSelected(null); void refresh().catch(() => setFailed(true)); }}>{common.back}</button><SupportConversationPanel key={selected} locale={locale} dossierId={selected} /></div>;
  return <section className={styles.shell}><h1>{copy.queue}</h1>
    {failed && <p className={styles.error} role="alert">{common.errorTitle} <button type="button" onClick={() => void refresh().catch(() => setFailed(true))}>{common.retry}</button></p>}
    {!items && !failed && <p role="status">{common.loading}</p>}
    {items?.length === 0 && <p>{copy.emptyQueue}</p>}
    {items?.map((ticket, index) => <button type="button" key={ticket.dossierId} disabled={busy} onClick={() => void select(ticket)}>
      {copy.claim} {index + 1} · {new Intl.DateTimeFormat(locale, { dateStyle: "short", timeStyle: "short" }).format(new Date(ticket.updatedAt.replace(" ", "T") + "Z"))}
    </button>)}
  </section>;
}
