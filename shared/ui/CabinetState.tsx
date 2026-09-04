import type { CabinetClientError } from "../contracts/cabinet";
import type { CabinetMessages } from "../i18n/cabinet";
import styles from "./CabinetState.module.css";

export function CabinetLoading({ copy }: { copy: CabinetMessages["common"] }) {
  return (
    <section className={styles.state} role="status" aria-live="polite" aria-busy="true">
      <h2>{copy.loading}</h2>
      <p>{copy.loadingDetail}</p>
    </section>
  );
}

export function CabinetEmpty({ title, body }: { title: string; body: string }) {
  return (
    <section className={styles.state}>
      <h2>{title}</h2>
      <p>{body}</p>
    </section>
  );
}

export function CabinetFailure({
  copy,
  error,
  onRetry,
}: {
  copy: CabinetMessages["common"];
  error: CabinetClientError;
  onRetry: () => void;
}) {
  const conflict = error.status === 409 || error.code === "VERSION_CONFLICT";
  const blocked = error.status === 401 || error.status === 403;
  const title = conflict ? copy.conflictTitle : blocked ? copy.blockedTitle : copy.errorTitle;
  const body = conflict ? copy.conflictBody : blocked ? copy.blockedBody : copy.errorBody;
  return (
    <section className={`${styles.state} ${styles.failure}`} role="alert">
      <h2>{title}</h2>
      <p>{body}</p>
      {error.requestId && <p className={styles.reference}>{copy.requestReference}: {error.requestId}</p>}
      {(error.retryable || conflict) && (
        <button className={styles.retry} type="button" onClick={onRetry}>
          {conflict ? copy.reloadLatest : copy.retry}
        </button>
      )}
    </section>
  );
}
