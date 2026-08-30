import Link from "next/link";
import { redirect } from "next/navigation";
import { getV127LegalDraft } from "../../../../db/v127-legal-workspace";
import { PortalActionError } from "../../../../db/portal";
import { v127LegalWorkspacePl } from "../../../content/v127-legal-workspace-pl";
import { getPortalUser } from "../../../../lib/portal-auth";
import { AZYLGO_RELEASE } from "../../../../lib/release";
import PrintButton from "../PrintButton";
import styles from "./print.module.css";

export const dynamic = "force-dynamic";
const c = v127LegalWorkspacePl;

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
    <main className={styles.page} lang={c.locale.htmlLang}>
      <header className={styles.appHeader}>
        <Link href="/" aria-label="AzylGo"><img src="/azylgo-logo.svg" alt="AzylGo" /></Link>
        <span>{AZYLGO_RELEASE} · {c.locale.languageShort}</span>
      </header>

      <section className={`${styles.statusCard} ${styles.reviewed}`}>
        <p>{c.print.reviewed}</p>
        <h1>{c.print.title}</h1>
        <p>{c.print.boundary}</p>
        {draft.decisionNote && <p><strong>{c.print.reviewerNote}</strong> {draft.decisionNote}</p>}
      </section>

      <div className={styles.toolbar}>
        <Link href="/konto#legal-letter-studio">{c.print.backToCase}</Link>
        <PrintButton />
      </div>

      <article className={styles.letter} aria-label={c.print.documentAriaLabel}>
        <pre>{draft.renderedText}</pre>
      </article>

      <footer className={styles.sources}>
        <strong>{c.print.sourcesChecked}</strong>
        <a href="https://isap.sejm.gov.pl/isap.nsf/download.xsp/WDU19600300168/U/D19600168Lj.pdf" target="_blank" rel="noreferrer">{c.print.kpaSource}</a>
        <a href="https://www.gov.pl/web/udsc/doreczenia" target="_blank" rel="noreferrer">{c.print.deliverySource}</a>
      </footer>
    </main>
  );
}
