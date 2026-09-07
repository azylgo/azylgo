"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import type { AzylGoLocale } from "../../lib/azylgo-locale";
import type { SupportConversation } from "../../shared/contracts/support";
import { cabinetGet } from "../../shared/ui/cabinet-api";
import { supportMessages } from "../../shared/i18n/support";
import { cabinetMessages } from "../../shared/i18n/cabinet";
import styles from "./AccountHomeR2.module.css";

export default function SupportAttention({ locale }: { locale: AzylGoLocale }) {
  const [data, setData] = useState<SupportConversation | null>(null);
  const [failed, setFailed] = useState(false);
  const copy = supportMessages(locale);
  useEffect(() => {
    const controller = new AbortController();
    const read = () => {
      if (document.visibilityState !== "visible") return;
      void cabinetGet<SupportConversation>("/api/v2/me/support", controller.signal)
        .then(response => { if (!controller.signal.aborted) { setData(response.data); setFailed(false); } })
        .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    };
    read(); window.addEventListener("focus", read);
    return () => { controller.abort(); window.removeEventListener("focus", read); };
  }, []);
  if (failed) return <p role="status"><Link href="/konto/wiadomosci" target="_blank" rel="noopener noreferrer">{copy.team}</Link>: {cabinetMessages(locale).common.errorTitle}</p>;
  if (!data) return null;
  return <>{data.requests.map(request => <Link key={request.id} href="/konto/wiadomosci" target="_blank" rel="noopener noreferrer" className={styles.attentionCard}>
    <strong>{request.kind === "document" ? copy.requestDocument : copy.requestAnswer}</strong><span>{request.text}</span><span>{copy.reply} ↗</span>
  </Link>)}{data.unreadReplies > 0 && <Link href="/konto/wiadomosci" target="_blank" rel="noopener noreferrer" className={styles.replyCard}><strong>{copy.newReply}</strong><span>{copy.team} ↗</span></Link>}</>;
}
