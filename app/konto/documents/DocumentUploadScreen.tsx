"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { intakeDocumentsR1Messages } from "../../content/intake-documents-r1";
import type { AzylGoLocale } from "../../../lib/azylgo-locale";
import {
  INTAKE_DOCUMENT_MAX_BYTES,
  INTAKE_DOCUMENT_MAX_FILES_PER_PACKAGE,
  INTAKE_DOCUMENT_MAX_PACKAGE_BYTES,
  normalizeIntakeDocumentContentType,
  type IntakeDocumentContentType,
} from "../../../lib/intake-documents";
import type { CabinetVersion } from "../../../shared/contracts/cabinet";
import { cabinetMessages } from "../../../shared/i18n/cabinet";
import { CabinetApiError, cabinetCommand } from "../../../shared/ui/cabinet-api";
import { CabinetFailure } from "../../../shared/ui/CabinetState";
import styles from "./DocumentUploadScreen.module.css";

const ACCEPT = ".pdf,.jpg,.jpeg,.png,.webp,.heic,.heif,application/pdf,image/jpeg,image/png,image/webp,image/heic,image/heif";
const PART_UPLOAD_CONCURRENCY = 3;
const FILE_UPLOAD_CONCURRENCY = 3;

type UploadSession = {
  session: { id: string; status: "open"; revision: number; expiresAt: string };
  upload: {
    kind: "intake_r1_bridge";
    packageId: string;
    createUrl: string;
    method: "POST";
    headers: Record<string, string>;
    createBody: Record<string, unknown>;
  };
};

type UploadPart = {
  partNumber: number;
  method: "PUT";
  url: string;
  headers: Record<string, string>;
  sizeBytes: number;
};

type LegacyPlan = {
  fileId: string;
  status: string;
  partSizeBytes: number;
  uploadedParts: number[];
  parts: UploadPart[];
};

type LocalFile = {
  id: string;
  file: File;
  contentType: IntakeDocumentContentType | null;
  status: "ready" | "uploading" | "stored" | "error";
  progress: number;
  fileId: string | null;
  error: CabinetApiError | null;
};

function formatBytes(value: number, locale: AzylGoLocale) {
  return new Intl.NumberFormat(locale, { style: "unit", unit: value >= 1_000_000 ? "megabyte" : "kilobyte", maximumFractionDigits: 1 })
    .format(value / (value >= 1_000_000 ? 1_000_000 : 1_000));
}

function localError(code: string) {
  return new CabinetApiError({ status: 400, code, messageKey: `cabinet.upload.${code.toLowerCase()}`, retryable: false, requestId: null, currentVersion: null, fieldErrors: [] });
}

async function legacyJson<T>(url: string, init: RequestInit): Promise<T> {
  const response = await fetch(url, { ...init, cache: "no-store", credentials: "same-origin", headers: { accept: "application/json", ...init.headers } });
  const body = await response.json().catch(() => null) as { ok?: boolean; data?: T; error?: { code?: string } } | null;
  if (!response.ok || !body?.ok || !body.data) {
    throw new CabinetApiError({ status: response.status, code: body?.error?.code ?? "UPLOAD_FAILED", messageKey: "cabinet.upload.failed", retryable: response.status >= 500 || response.status === 409, requestId: response.headers.get("x-request-id"), currentVersion: null, fieldErrors: [] });
  }
  return body.data;
}

function safeUploadTarget(raw: string) {
  const target = new URL(raw, window.location.origin);
  const sameOrigin = target.origin === window.location.origin
    && /^\/api\/portal\/intake\/documents\/uploads\/[A-Za-z0-9_-]{8,96}\/parts\/\d+$/.test(target.pathname)
    && !target.search && !target.hash;
  const r2 = target.protocol === "https:"
    && /^[a-f0-9]{32}(?:\.eu)?\.r2\.cloudflarestorage\.com$/i.test(target.hostname)
    && !target.username && !target.password;
  if (!sameOrigin && !r2) throw localError("UNSAFE_UPLOAD_TARGET");
  return { target, sameOrigin };
}

function uploadPart(
  part: UploadPart,
  blob: Blob,
  onProgress: (loaded: number) => void,
  register: (xhr: XMLHttpRequest) => void,
  unregister: (xhr: XMLHttpRequest) => void,
) {
  return new Promise<string>((resolve, reject) => {
    const { target, sameOrigin } = safeUploadTarget(part.url);
    const xhr = new XMLHttpRequest();
    register(xhr);

    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      unregister(xhr);
    };
    const fail = (error: CabinetApiError) => {
      finish();
      reject(error);
    };

    try {
      xhr.open(part.method, target.toString(), true);
      xhr.withCredentials = sameOrigin;
      for (const [name, value] of Object.entries(part.headers)) {
        if (/^(authorization|cookie|host|content-length)$/i.test(name)) {
          fail(localError("UNSAFE_UPLOAD_HEADER"));
          return;
        }
        xhr.setRequestHeader(name, value);
      }
      xhr.upload.onprogress = (event) => onProgress(event.lengthComputable ? Math.min(event.loaded, blob.size) : 0);
      xhr.onload = () => {
        if (xhr.status < 200 || xhr.status >= 300) {
          fail(new CabinetApiError({ status: xhr.status, code: "STORAGE_UNAVAILABLE", messageKey: "cabinet.upload.storageUnavailable", retryable: true, requestId: null, currentVersion: null, fieldErrors: [] }));
          return;
        }
        const etag = xhr.getResponseHeader("etag")?.trim();
        if (!etag || etag.length > 256) {
          fail(new CabinetApiError({ status: xhr.status, code: "INVALID_STORAGE_RESPONSE", messageKey: "cabinet.upload.invalidResponse", retryable: true, requestId: null, currentVersion: null, fieldErrors: [] }));
          return;
        }
        onProgress(blob.size);
        finish();
        resolve(etag);
      };
      xhr.onerror = () => fail(new CabinetApiError({ status: 0, code: "NETWORK_UNAVAILABLE", messageKey: "cabinet.network.unavailable", retryable: true, requestId: null, currentVersion: null, fieldErrors: [] }));
      xhr.onabort = () => fail(new CabinetApiError({ status: 0, code: "UPLOAD_ABORTED", messageKey: "cabinet.upload.aborted", retryable: true, requestId: null, currentVersion: null, fieldErrors: [] }));
      xhr.send(blob);
    } catch {
      fail(localError("UPLOAD_FAILED"));
    }
  });
}

export default function DocumentUploadScreen({ locale }: { locale: AzylGoLocale }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const copy = cabinetMessages(locale);
  const routeCopy = copy.applicantRoutes.upload;
  const documentsCopy = intakeDocumentsR1Messages(locale);
  const [files, setFiles] = useState<LocalFile[]>([]);
  const [session, setSession] = useState<{ value: UploadSession; version: CabinetVersion | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [screenError, setScreenError] = useState<CabinetApiError | null>(null);
  const xhrRef = useRef<Set<XMLHttpRequest>>(new Set());
  const requestId = useMemo(() => {
    const value = searchParams.get("requestId");
    return value && /^[A-Za-z0-9:_-]{8,180}$/.test(value) ? value : null;
  }, [searchParams]);

  useEffect(() => () => {
    for (const xhr of xhrRef.current) xhr.abort();
    xhrRef.current.clear();
  }, []);

  const totalBytes = useMemo(() => files.reduce((sum, item) => sum + item.file.size, 0), [files]);
  const storedCount = useMemo(() => files.filter((item) => item.status === "stored").length, [files]);
  const failedCount = useMemo(() => files.filter((item) => item.status === "error").length, [files]);

  function update(id: string, patch: Partial<LocalFile>) {
    setFiles((current) => current.map((item) => item.id === id ? { ...item, ...patch } : item));
  }

  function selectFiles(fileList: FileList | null) {
    if (!fileList || busy) return;
    setScreenError(null);
    const next = Array.from(fileList).map((file): LocalFile => {
      const contentType = normalizeIntakeDocumentContentType(file.name, file.type || "application/octet-stream");
      const invalid = !contentType || file.size <= 0 || file.size > INTAKE_DOCUMENT_MAX_BYTES;
      return { id: crypto.randomUUID(), file, contentType, status: invalid ? "error" : "ready", progress: 0, fileId: null, error: invalid ? localError(!contentType ? "UNSUPPORTED_MEDIA_TYPE" : "FILE_SIZE_INVALID") : null };
    });
    const combined = [...files, ...next].slice(0, INTAKE_DOCUMENT_MAX_FILES_PER_PACKAGE);
    if (combined.reduce((sum, item) => sum + item.file.size, 0) > INTAKE_DOCUMENT_MAX_PACKAGE_BYTES) {
      setScreenError(localError("PACKAGE_SIZE_LIMIT"));
      return;
    }
    setFiles(combined);
  }

  async function createSession() {
    if (session) return session;
    const response = await cabinetCommand<UploadSession>("/api/v2/me/dossier/upload-sessions", {
      action: "create",
      expectedFileCount: files.length,
      expectedTotalBytes: totalBytes,
    });
    const created = { value: response.data, version: response.etag ?? response.meta.version ?? null };
    setSession(created);
    return created;
  }

  async function sendFile(item: LocalFile, activeSession: UploadSession) {
    if (!item.contentType) throw item.error ?? localError("UNSUPPORTED_MEDIA_TYPE");
    update(item.id, { status: "uploading", progress: 0, error: null });
    const created = await legacyJson<{ upload: LegacyPlan }>(activeSession.upload.createUrl, {
      method: activeSession.upload.method,
      headers: activeSession.upload.headers,
      body: JSON.stringify({
        ...activeSession.upload.createBody,
        packageId: activeSession.upload.packageId,
        clientUploadId: item.id,
        originalFilename: item.file.name,
        contentType: item.contentType,
        sizeBytes: item.file.size,
      }),
    });
    const plan = created.upload;
    const progressByPart = new Map<number, number>();
    for (const partNumber of plan.uploadedParts) {
      const start = (partNumber - 1) * plan.partSizeBytes;
      progressByPart.set(partNumber, Math.max(0, Math.min(plan.partSizeBytes, item.file.size - start)));
    }

    const updatePartProgress = (partNumber: number, loaded: number) => {
      progressByPart.set(partNumber, loaded);
      const total = [...progressByPart.values()].reduce((sum, value) => sum + value, 0);
      update(item.id, { progress: Math.min(1, total / item.file.size) });
    };
    const resumedBytes = [...progressByPart.values()].reduce((sum, value) => sum + value, 0);
    update(item.id, { progress: Math.min(1, resumedBytes / item.file.size) });

    let cursor = 0;
    const firstPartError = { value: null as unknown };
    const parts = [...plan.parts];

    async function worker() {
      while (firstPartError.value === null) {
        const part = parts[cursor];
        cursor += 1;
        if (!part) return;
        try {
          const start = (part.partNumber - 1) * plan.partSizeBytes;
          const blob = item.file.slice(start, start + part.sizeBytes);
          if (blob.size !== part.sizeBytes) throw localError("UPLOAD_INCOMPLETE");
          const etag = await uploadPart(
            part,
            blob,
            (loaded) => updatePartProgress(part.partNumber, loaded),
            (xhr) => xhrRef.current.add(xhr),
            (xhr) => xhrRef.current.delete(xhr),
          );
          await legacyJson<unknown>(`/api/portal/intake/documents/uploads/${encodeURIComponent(plan.fileId)}/parts/${part.partNumber}`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ etag, sizeBytes: part.sizeBytes }),
          });
        } catch (error) {
          if (firstPartError.value === null) firstPartError.value = error;
        }
      }
    }

    await Promise.all(Array.from(
      { length: Math.min(PART_UPLOAD_CONCURRENCY, Math.max(1, parts.length)) },
      () => worker(),
    ));
    if (firstPartError.value !== null) throw firstPartError.value;

    await legacyJson<unknown>(`/api/portal/intake/documents/uploads/${encodeURIComponent(plan.fileId)}/complete`, { method: "POST" });
    update(item.id, { status: "stored", progress: 1, fileId: plan.fileId });
    return plan.fileId;
  }

  async function upload() {
    if (busy || files.length === 0 || files.some((item) => !item.contentType || item.status === "error" && !item.error?.retryable)) return;
    setBusy(true);
    setScreenError(null);
    try {
      const activeSession = await createSession();
      const fileIds = new Array<string>(files.length);
      let cursor = 0;
      const firstFileError = { value: null as CabinetApiError | null };

      async function worker() {
        while (cursor < files.length) {
          const index = cursor;
          cursor += 1;
          const item = files[index];
          if (!item) continue;
          if (item.status === "stored" && item.fileId) {
            fileIds[index] = item.fileId;
            continue;
          }
          try {
            fileIds[index] = await sendFile(item, activeSession.value);
          } catch (error) {
            const safeError = error instanceof CabinetApiError ? error : localError("UPLOAD_FAILED");
            update(item.id, { status: "error", error: safeError });
            if (firstFileError.value === null) firstFileError.value = safeError;
          }
        }
      }

      await Promise.all(Array.from(
        { length: Math.min(FILE_UPLOAD_CONCURRENCY, Math.max(1, files.length)) },
        () => worker(),
      ));
      if (firstFileError.value) throw firstFileError.value;
      if (fileIds.some((fileId) => !fileId)) throw localError("UPLOAD_INCOMPLETE");

      await cabinetCommand(`/api/v2/me/dossier/upload-sessions/${encodeURIComponent(activeSession.value.session.id)}`, {
        action: "complete",
        intakeFileIds: fileIds,
        ...(requestId ? { answerRequestId: requestId } : {}),
      }, { version: activeSession.version });
      router.push(`/konto/dokumenty/pakiet/${encodeURIComponent(activeSession.value.session.id)}`);
    } catch (error) {
      const safeError = error instanceof CabinetApiError ? error : localError("UPLOAD_FAILED");
      setScreenError(safeError);
      setFiles((current) => current.map((item) => item.status === "uploading" ? { ...item, status: "error", error: safeError } : item));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={styles.page}>
      <header className={styles.intro}>
        <p>{routeCopy.eyebrow}</p>
        <h1>{documentsCopy.collectingTitle}</h1>
        <div>{documentsCopy.collectingLead}</div>
        <p>{documentsCopy.formats}</p>
        <p>{copy.assembly.privacy}</p>
      </header>

      {screenError && <CabinetFailure copy={copy.common} error={screenError} onRetry={() => void upload()} />}

      <section className={styles.picker} aria-busy={busy}>
        <label className={styles.choose}>
          <span>{copy.actions.chooseFiles}</span>
          <input type="file" accept={ACCEPT} multiple disabled={busy} onChange={(event) => selectFiles(event.target.files)} />
        </label>
        <p>{copy.common.itemsCount}: {files.length} · {formatBytes(totalBytes, locale)}</p>
      </section>

      {files.length === 0 && <section className={styles.empty}><h2>{routeCopy.emptyTitle}</h2><p>{routeCopy.emptyBody}</p></section>}

      {files.length > 0 && (
        <>
          {/* One aggregate indicator keeps the primary action reachable even
              with a long list, and each row states its own status in words. */}
          <p className={styles.aggregate} role="status">
            <progress max={files.length} value={storedCount} aria-label={copy.actions.uploadFiles} />
            <span>{copy.actions.uploadComplete}: {storedCount} / {files.length}</span>
            {failedCount > 0 && <span>{copy.actions.uploadFailed}: {failedCount}</span>}
          </p>
          <ul className={styles.files}>
            {files.map((item) => (
              <li key={item.id} className={item.status === "error" ? styles.fileError : undefined}>
                <span className={styles.fileName} title={item.file.name}>{item.file.name}</span>
                <span className={styles.fileSize}>{formatBytes(item.file.size, locale)}</span>
                <span className={styles.fileStatus}>
                  {item.status === "ready"
                    ? copy.actions.uploadPreparing
                    : item.status === "uploading"
                      ? `${copy.actions.uploadActive} ${Math.round(item.progress * 100)}%`
                      : item.status === "stored"
                        ? copy.actions.uploadComplete
                        : copy.actions.uploadFailed}
                </span>
                {!busy && item.status !== "stored" && (
                  <button type="button" onClick={() => setFiles((current) => current.filter((candidate) => candidate.id !== item.id))}>
                    {copy.actions.remove}
                  </button>
                )}
              </li>
            ))}
          </ul>
        </>
      )}

      <div className={styles.actionBar}>
        <button type="button" disabled={busy || files.length === 0 || files.some((item) => !item.contentType)} onClick={() => void upload()}>
          {busy ? copy.actions.uploadActive : copy.actions.uploadFiles}
        </button>
        <Link href="/konto">{copy.common.back}</Link>
      </div>
    </div>
  );
}
