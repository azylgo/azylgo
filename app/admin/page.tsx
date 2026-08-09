import Link from "next/link";
import { adminPl } from "../content/admin-pl";
import { listAdminManualProcessingQueue } from "../../db/admin-processing";
import { isAdminUiEnabled } from "../../lib/admin-feature";
import { getPortalUser } from "../../lib/portal-auth";
import styles from "../konto/V118Review.module.css";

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

export default async function AdminPage() {
  if (!isAdminUiEnabled()) return null;
  const user = await getPortalUser();
  if (!user) return null;

  let items: Awaited<ReturnType<typeof listAdminManualProcessingQueue>>;
  try {
    items = await listAdminManualProcessingQueue(user);
  } catch {
    return (
      <section className={styles.shell}>
        <div className={styles.error} role="alert">
          <h1>{adminPl.unavailable.title}</h1>
          <p>{adminPl.unavailable.lead}</p>
          <Link className="button button-primary" href="/admin">{adminPl.unavailable.retry}</Link>
        </div>
      </section>
    );
  }

  return (
    <section className={styles.shell}>
      <header className={styles.heading}>
        <p className={styles.eyebrow}>{adminPl.queue.eyebrow}</p>
        <h1>{adminPl.queue.title}</h1>
        <p>{adminPl.queue.lead}</p>
      </header>

      <section className={styles.legalMaterial} aria-label="Podsumowanie kolejki">
        <dl className={styles.factGrid}>
          <div><dt>{adminPl.queue.count}</dt><dd>{items.length}</dd></div>
          <div><dt>{adminPl.queue.oldest}</dt><dd>{items[0] ? formatDate(items[0].createdAt) : "—"}</dd></div>
        </dl>
      </section>

      {items.length === 0 ? (
        <section className={styles.empty}>
          <h2>{adminPl.queue.emptyTitle}</h2>
          <p>{adminPl.queue.emptyLead}</p>
        </section>
      ) : (
        <div className={styles.list} aria-label="Pliki wymagające ręcznej obsługi">
          {items.map((item) => (
            <article className={styles.card} key={item.id}>
              <div className={styles.cardHeader}>
                <div>
                  <span className={styles.level}>Wymaga decyzji człowieka</span>
                  <span className={styles.kind}>{adminPl.sourceKinds[item.sourceKind]}</span>
                </div>
                <time dateTime={item.createdAt}>{formatDate(item.createdAt)}</time>
              </div>
              <h2>{adminPl.failureCodes[item.failureCode]}</h2>
              <dl className={styles.factGrid}>
                <div><dt>{adminPl.queue.file}</dt><dd><bdi>{item.contentType}</bdi> · {formatSize(item.sizeBytes)}</dd></div>
                <div><dt>{adminPl.queue.attempts}</dt><dd>{item.runCount}</dd></div>
                <div><dt>{adminPl.queue.pages}</dt><dd>{item.pageCount}</dd></div>
                <div><dt>{adminPl.queue.updated}</dt><dd>{formatDate(item.updatedAt)}</dd></div>
                <div><dt>{adminPl.task.reference}</dt><dd><bdi>{item.id.slice(-8).toUpperCase()}</bdi></dd></div>
              </dl>
              <div className={styles.actions}>
                <Link className="button button-primary" href={`/admin/tasks/${encodeURIComponent(item.id)}`}>
                  {adminPl.queue.open}
                </Link>
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
