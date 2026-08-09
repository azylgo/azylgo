import Link from "next/link";
import { adminPl } from "../../../content/admin-pl";
import { getAdminManualProcessingItem } from "../../../../db/admin-processing";
import { isAdminUiEnabled } from "../../../../lib/admin-feature";
import { getPortalUser } from "../../../../lib/portal-auth";
import styles from "../../../konto/V118Review.module.css";

function formatDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : new Intl.DateTimeFormat("pl-PL", { dateStyle: "long", timeStyle: "short" }).format(date);
}

function formatSize(bytes: number) {
  const divisor = bytes >= 1_000_000 ? 1_000_000 : 1_000;
  return `${new Intl.NumberFormat("pl-PL", { maximumFractionDigits: 1 }).format(bytes / divisor)} ${bytes >= 1_000_000 ? "MB" : "KB"}`;
}

function formatConfidence(minimum: number | null, maximum: number | null) {
  if (minimum === null || maximum === null) return adminPl.task.noConfidence;
  const percent = (value: number) => new Intl.NumberFormat("pl-PL", {
    style: "percent",
    maximumFractionDigits: 1,
  }).format(value / 10_000);
  return minimum === maximum ? percent(minimum) : `${percent(minimum)}–${percent(maximum)}`;
}

export default async function AdminTaskPage({ params }: { params: Promise<{ jobId: string }> }) {
  if (!isAdminUiEnabled()) return null;
  const user = await getPortalUser();
  if (!user) return null;
  const { jobId } = await params;

  let item: Awaited<ReturnType<typeof getAdminManualProcessingItem>> = null;
  try {
    item = await getAdminManualProcessingItem(user, jobId);
  } catch {
    return (
      <section className={styles.shell}>
        <div className={styles.error} role="alert">
          <h1>{adminPl.unavailable.title}</h1>
          <p>{adminPl.unavailable.lead}</p>
          <Link className="button button-primary" href="/admin">{adminPl.task.back}</Link>
        </div>
      </section>
    );
  }

  if (!item) {
    return (
      <section className={styles.shell}>
        <div className={styles.empty}>
          <h1>{adminPl.task.unavailableTitle}</h1>
          <p>{adminPl.task.unavailableLead}</p>
          <Link className="button button-primary" href="/admin">{adminPl.task.back}</Link>
        </div>
      </section>
    );
  }

  return (
    <section className={styles.shell}>
      <Link className={styles.back} href="/admin">← {adminPl.task.back}</Link>
      <header className={styles.heading}>
        <p className={styles.eyebrow}>{adminPl.task.eyebrow}</p>
        <h1>{adminPl.task.title}</h1>
        <p>{adminPl.task.lead}</p>
      </header>

      <section className={styles.card}>
        <h2>{adminPl.task.summary}</h2>
        <span className={styles.level}>{adminPl.failureCodes[item.failureCode]}</span>
        <dl className={styles.factGrid}>
          <div><dt>{adminPl.queue.source}</dt><dd>{adminPl.sourceKinds[item.sourceKind]}</dd></div>
          <div><dt>{adminPl.queue.file}</dt><dd><bdi>{item.contentType}</bdi> · {formatSize(item.sizeBytes)}</dd></div>
          <div><dt>{adminPl.queue.received}</dt><dd>{formatDate(item.createdAt)}</dd></div>
          <div><dt>{adminPl.queue.updated}</dt><dd>{formatDate(item.updatedAt)}</dd></div>
          <div><dt>{adminPl.queue.attempts}</dt><dd>{item.runCount}</dd></div>
          <div><dt>{adminPl.task.totalPages}</dt><dd>{item.pageCount}</dd></div>
          <div><dt>{adminPl.task.incompletePages}</dt><dd>{item.incompletePageCount}</dd></div>
          <div><dt>{adminPl.task.lowConfidencePages}</dt><dd>{item.lowConfidencePageCount}</dd></div>
          <div><dt>{adminPl.task.confidence}</dt><dd>{formatConfidence(item.minimumConfidenceBps, item.maximumConfidenceBps)}</dd></div>
          <div><dt>{adminPl.task.reference}</dt><dd><bdi>{item.id.slice(-8).toUpperCase()}</bdi></dd></div>
        </dl>
      </section>

      <aside className={styles.legalMaterial} aria-labelledby="admin-next-action">
        <h2 id="admin-next-action">{adminPl.task.nextTitle}</h2>
        <p>{adminPl.task.nextLead}</p>
        <Link className="button button-primary" href="/admin">{adminPl.task.back}</Link>
      </aside>
    </section>
  );
}
