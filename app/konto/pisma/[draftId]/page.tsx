import Link from "next/link";
import { redirect } from "next/navigation";
import { getV127LegalDraft } from "../../../../db/v127-legal-workspace";
import { PortalActionError } from "../../../../db/portal";
import { getPortalUser } from "../../../../lib/portal-auth";
import { AZYLGO_RELEASE } from "../../../../lib/release";
import PrintButton from "../PrintButton";
import styles from "./print.module.css";

export const dynamic = "force-dynamic";

export default async function LegalDraftPrintPage({
  params,
}: {
  params: Promise<{ draftId: string }>;
}) {
  const { draftId } = await params;
  const user = await getPortalUser();
  if (!user) redirect(`/logowanie?returnTo=${encodeURIComponent(`/konto/pisma/${draftId}`)}`);

  let draft: Awaited<ReturnType<typeof getV127LegalDraft>>;
  try {
    draft = await getV127LegalDraft(user, draftId);
  } catch (error) {
    if (error instanceof PortalActionError) redirect("/konto#legal-letter-studio");
    throw error;
  }

  if (draft.status !== "reviewed") redirect("/konto#legal-letter-studio");

  return (
    <main className={styles.page}>
      <header className={styles.appHeader}>
        <Link href="/" aria-label="AzylGo"><img src="/azylgo-logo.svg" alt="AzylGo" /></Link>
        <span>{AZYLGO_RELEASE} · PL</span>
      </header>

      <section className={`${styles.statusCard} ${styles.reviewed}`}>
        <p>Sprawdzone przez uprawnionego reviewera</p>
        <h1>Pismo gotowe do końcowego sprawdzenia i podpisu</h1>
        <p>Otwarcie, wydrukowanie ani zapisanie PDF nie wysyła pisma do urzędu. Porównaj dane, podpisz pismo i zachowaj potwierdzenie złożenia.</p>
        {draft.decisionNote && <p><strong>Uwaga reviewera:</strong> {draft.decisionNote}</p>}
      </section>

      <div className={styles.toolbar}>
        <Link href="/konto#legal-letter-studio">← Wróć do sprawy</Link>
        <PrintButton />
      </div>

      <article className={styles.letter} aria-label="Treść pisma">
        <pre>{draft.renderedText}</pre>
      </article>

      <footer className={styles.sources}>
        <strong>Źródła sprawdzone 8 sierpnia 2026 r.:</strong>
        <a href="https://isap.sejm.gov.pl/isap.nsf/download.xsp/WDU19600300168/U/D19600168Lj.pdf" target="_blank" rel="noreferrer">KPA art. 41</a>
        <a href="https://www.gov.pl/web/udsc/doreczenia" target="_blank" rel="noreferrer">UdSC — doręczenia</a>
      </footer>
    </main>
  );
}
