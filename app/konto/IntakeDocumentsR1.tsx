"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { IntakeDocumentState } from "../../db/intake-documents";
import type { IntakeDocumentDirectUploadPlan } from "../../lib/intake-documents-storage";
import {
  INTAKE_DOCUMENT_MAX_BYTES,
  normalizeIntakeDocumentContentType,
  type IntakeDocumentContentType,
} from "../../lib/intake-documents";
import {
  IntakeDocumentClientError,
  readIntakeDocumentApiResponse,
} from "../../lib/intake-documents-client";
import {
  AZYLGO_LOCALE_META,
  resolveAzylGoLocale,
  type AzylGoLocale,
} from "../../lib/azylgo-locale";
import {
  intakeDocumentsR1Messages,
  type IntakeDocumentsR1Messages,
} from "../content/intake-documents-r1";
import baseStyles from "./V118.module.css";
import styles from "./IntakeDocumentsR1.module.css";

const API_ROOT = "/api/portal/intake/documents";
const PART_CONCURRENCY = 3;
const FILE_UPLOAD_CONCURRENCY = 3;
const DEFAULT_MAX_PACKAGE_FILES = 100;
const DEFAULT_MAX_PACKAGE_BYTES = 2_000_000_000;
const NON_RETRYABLE_LOCAL_ERRORS = new Set([
  "FILE_EMPTY", "FILE_TOO_LARGE", "UNSUPPORTED_MEDIA_TYPE",
  "PACKAGE_FILE_LIMIT", "PACKAGE_SIZE_LIMIT",
]);
const ACCEPT = [
  ".pdf", ".jpg", ".jpeg", ".png", ".webp", ".heic", ".heif",
  "application/pdf", "image/jpeg", "image/png", "image/webp", "image/heic", "image/heif",
].join(",");

type Limits = {
  maxFileBytes: number;
  partBytes: number;
  acceptedContentTypes: readonly string[];
  transport: "direct_r2";
  singlePutMaxBytes: number;
  maxFilesPerPackage: number;
  maxPackageBytes: number;
};

type LocalUploadStatus =
  | "queued"
  | "initializing"
  | "uploading"
  | "completing"
  | "stored"
  | "error"
  | "removing";

type LocalUpload = {
  key: string;
  clientUploadId: string;
  fileId: string | null;
  name: string;
  contentType: IntakeDocumentContentType | null;
  sizeBytes: number;
  progressBytes: number;
  serverStored: boolean;
  status: LocalUploadStatus;
  errorCode: string;
};

function format(template: string, values: Record<string, string | number>) {
  return Object.entries(values).reduce(
    (result, [key, value]) => result.replaceAll(`{${key}}`, String(value)),
    template,
  );
}

function requestId() {
  return crypto.randomUUID();
}

function errorCode(error: unknown) {
  if (error instanceof IntakeDocumentClientError) return error.code;
  return "NETWORK";
}

function errorText(messages: IntakeDocumentsR1Messages, code: string) {
  return messages.errors[code] ?? messages.errors.DEFAULT;
}

function formatBytes(value: number, locale: AzylGoLocale) {
  if (value < 1000) return new Intl.NumberFormat(locale).format(value) + " B";
  const units = ["kB", "MB", "GB"];
  let amount = value;
  let unit = "B";
  for (const next of units) {
    amount /= 1000;
    unit = next;
    if (amount < 1000) break;
  }
  return new Intl.NumberFormat(locale, { maximumFractionDigits: amount < 10 ? 1 : 0 }).format(amount)
    + " " + unit;
}

function displayDate(value: string | null, locale: AzylGoLocale) {
  if (!value) return "";
  const normalized = value.includes("T") ? value : value.replace(" ", "T") + "Z";
  const date = new Date(normalized);
  if (!Number.isFinite(date.getTime())) return "";
  return new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

function fileContentType(file: File) {
  return normalizeIntakeDocumentContentType(file.name, file.type || "application/octet-stream");
}

function localStatusText(upload: LocalUpload, messages: IntakeDocumentsR1Messages) {
  if (upload.status === "queued") return messages.queued;
  if (upload.status === "initializing") return messages.initializing;
  if (upload.status === "uploading") return messages.uploading;
  if (upload.status === "completing") return messages.completing;
  if (upload.status === "stored") return messages.stored;
  if (upload.status === "removing") return messages.removing;
  return messages.interrupted;
}

async function apiRequest<T>(url: string, init?: RequestInit) {
  let response: Response;
  try {
    response = await fetch(url, {
      credentials: "same-origin",
      cache: "no-store",
      ...init,
    });
  } catch {
    throw new Error("NETWORK");
  }
  return readIntakeDocumentApiResponse<T>(response);
}

async function jsonRequest<T>(url: string, method: "POST" | "DELETE", body?: unknown) {
  return apiRequest<T>(url, {
    method,
    headers: body === undefined ? { accept: "application/json" } : {
      accept: "application/json",
      "content-type": "application/json",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

function uploadPartWithProgress(input: {
  part: IntakeDocumentDirectUploadPlan["parts"][number];
  blob: Blob;
  onProgress: (loaded: number) => void;
  register: (xhr: XMLHttpRequest) => void;
  unregister: (xhr: XMLHttpRequest) => void;
}) {
  return new Promise<string>((resolve, reject) => {
    let target: URL;
    try {
      target = new URL(input.part.url, window.location.origin);
    } catch {
      reject(new IntakeDocumentClientError("BAD_RESPONSE", 0, false));
      return;
    }
    const sameOriginProxy = (
      target.origin === window.location.origin
      && /^\/api\/portal\/intake\/documents\/uploads\/[A-Za-z0-9_-]{8,96}\/parts\/1$/.test(target.pathname)
      && !target.search
      && !target.hash
    );
    const directR2 = (
      target.protocol === "https:"
      && /^[a-f0-9]{32}(?:\.eu)?\.r2\.cloudflarestorage\.com$/i.test(target.hostname)
      && !target.username
      && !target.password
    );
    if (!sameOriginProxy && !directR2) {
      reject(new IntakeDocumentClientError("BAD_RESPONSE", 0, false));
      return;
    }

    const xhr = new XMLHttpRequest();
    input.register(xhr);
    xhr.open("PUT", target.toString(), true);
    xhr.withCredentials = sameOriginProxy;
    for (const [name, value] of Object.entries(input.part.headers)) {
      xhr.setRequestHeader(name, value);
    }
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) input.onProgress(Math.min(event.loaded, input.blob.size));
    };
    xhr.onload = () => {
      input.unregister(xhr);
      if (xhr.status < 200 || xhr.status >= 300) {
        const code = xhr.status === 413
          ? "FILE_TOO_LARGE"
          : xhr.status === 400 || xhr.status === 401 || xhr.status === 403
            ? "UPLOAD_EXPIRED"
            : "STORAGE_UNAVAILABLE";
        reject(new IntakeDocumentClientError(code, xhr.status, xhr.status !== 413));
        return;
      }
      const etag = xhr.getResponseHeader("etag")?.trim() ?? "";
      if (!etag || etag.length > 256) {
        reject(new IntakeDocumentClientError("BAD_RESPONSE", xhr.status, true));
        return;
      }
      input.onProgress(input.blob.size);
      resolve(etag);
    };
    xhr.onerror = () => {
      input.unregister(xhr);
      reject(new IntakeDocumentClientError("STORAGE_UNAVAILABLE", 0, true));
    };
    xhr.onabort = () => {
      input.unregister(xhr);
      reject(new IntakeDocumentClientError("STORAGE_UNAVAILABLE", 0, true));
    };
    xhr.send(input.blob);
  });
}

export default function IntakeDocumentsR1({
  initialState = null,
  initialLocale,
  onStateChange,
  submissionEnabled = true,
  submissionLockedMessage,
}: {
  initialState?: IntakeDocumentState | null;
  initialLocale?: AzylGoLocale;
  onStateChange?: (state: IntakeDocumentState) => void;
  submissionEnabled?: boolean;
  submissionLockedMessage?: string;
}) {
  const [locale, setLocale] = useState<AzylGoLocale>(initialLocale ?? "en");
  const [documentState, setDocumentState] = useState<IntakeDocumentState | null>(initialState);
  const [limits, setLimits] = useState<Limits>({
    maxFileBytes: INTAKE_DOCUMENT_MAX_BYTES,
    partBytes: 8 * 1024 * 1024,
    acceptedContentTypes: [],
    transport: "direct_r2",
    singlePutMaxBytes: 16 * 1024 * 1024,
    maxFilesPerPackage: DEFAULT_MAX_PACKAGE_FILES,
    maxPackageBytes: DEFAULT_MAX_PACKAGE_BYTES,
  });
  const [localUploads, setLocalUploads] = useState<LocalUpload[]>([]);
  const [loaded, setLoaded] = useState(Boolean(initialState));
  const [loadError, setLoadError] = useState("");
  const [actionError, setActionError] = useState("");
  const [creatingPackage, setCreatingPackage] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [removingFileIds, setRemovingFileIds] = useState<Set<string>>(() => new Set());
  const stateRef = useRef<IntakeDocumentState | null>(initialState);
  const limitsRef = useRef(limits);
  const localRef = useRef<LocalUpload[]>([]);
  const fileRef = useRef(new Map<string, File>());
  const xhrRef = useRef(new Map<string, Set<XMLHttpRequest>>());
  const cancelledUploadKeysRef = useRef(new Set<string>());
  const partProgressRef = useRef(new Map<string, Map<number, number>>());
  const ensurePackageRef = useRef<Promise<string> | null>(null);
  const queueRef = useRef(Promise.resolve());
  const fileInputRef = useRef<HTMLInputElement>(null);

  const messages = useMemo(() => intakeDocumentsR1Messages(locale), [locale]);
  const localeMeta = AZYLGO_LOCALE_META[locale];

  function applyState(next: IntakeDocumentState) {
    stateRef.current = next;
    setDocumentState(next);
    onStateChange?.(next);
  }

  function applyLimits(next: Limits) {
    limitsRef.current = next;
    setLimits(next);
  }

  function changeLocal(updater: (current: LocalUpload[]) => LocalUpload[]) {
    setLocalUploads((current) => {
      const next = updater(current);
      localRef.current = next;
      return next;
    });
  }

  function patchLocal(key: string, patch: Partial<LocalUpload>) {
    changeLocal((current) => current.map((item) => (
      item.key === key ? { ...item, ...patch } : item
    )));
  }

  useEffect(() => {
    if (initialLocale) return;
    const frame = window.requestAnimationFrame(() => {
      setLocale(resolveAzylGoLocale(document.documentElement.lang || navigator.language));
    });
    return () => window.cancelAnimationFrame(frame);
  }, [initialLocale]);

  useEffect(() => {
    let active = true;
    const xhrRequests = xhrRef.current;
    async function load() {
      try {
        const data = await apiRequest<{ state: IntakeDocumentState; limits: Limits }>(API_ROOT);
        if (!active) return;
        applyState(data.state);
        applyLimits(data.limits);
        setLoadError("");
      } catch (error) {
        if (active) setLoadError(errorCode(error));
      } finally {
        if (active) setLoaded(true);
      }
    }
    void load();
    return () => {
      active = false;
      for (const requests of xhrRequests.values()) {
        for (const xhr of requests) xhr.abort();
      }
      xhrRequests.clear();
    };
  }, []);

  function registerXhr(key: string, xhr: XMLHttpRequest) {
    const requests = xhrRef.current.get(key) ?? new Set<XMLHttpRequest>();
    requests.add(xhr);
    xhrRef.current.set(key, requests);
  }

  function unregisterXhr(key: string, xhr: XMLHttpRequest) {
    const requests = xhrRef.current.get(key);
    requests?.delete(xhr);
    if (requests?.size === 0) xhrRef.current.delete(key);
  }

  function abortUpload(key: string) {
    const requests = xhrRef.current.get(key);
    if (!requests) return;
    for (const xhr of requests) xhr.abort();
    xhrRef.current.delete(key);
  }

  async function discardCancelledUpload(key: string, fileId: string, stored: boolean) {
    if (!cancelledUploadKeysRef.current.has(key)) return false;
    try {
      const segment = stored ? "files" : "uploads";
      const data = await jsonRequest<{ state: IntakeDocumentState }>(
        API_ROOT + "/" + segment + "/" + encodeURIComponent(fileId),
        "DELETE",
      );
      applyState(data.state);
    } catch {
      // A concurrent removal may already have deleted the server reservation.
    }
    return true;
  }

  async function refreshState() {
    const data = await apiRequest<{ state: IntakeDocumentState; limits: Limits }>(API_ROOT);
    applyState(data.state);
    applyLimits(data.limits);
    return data.state;
  }

  async function ensurePackage() {
    const current = stateRef.current?.draftPackage;
    if (current) return current.id;
    if (ensurePackageRef.current) return ensurePackageRef.current;

    setCreatingPackage(true);
    const promise = jsonRequest<{ state: IntakeDocumentState }>(
      API_ROOT + "/packages",
      "POST",
      { requestId: requestId() },
    ).then((data) => {
      applyState(data.state);
      if (!data.state.draftPackage) {
        throw new IntakeDocumentClientError("BAD_RESPONSE", 200, false);
      }
      return data.state.draftPackage.id;
    }).finally(() => {
      ensurePackageRef.current = null;
      setCreatingPackage(false);
    });
    ensurePackageRef.current = promise;
    return promise;
  }

  function updateProgress(
    key: string,
    partNumber: number,
    loaded: number,
    sizeBytes: number,
  ) {
    const parts = partProgressRef.current.get(key) ?? new Map<number, number>();
    parts.set(partNumber, loaded);
    partProgressRef.current.set(key, parts);
    const total = [...parts.values()].reduce((sum, value) => sum + value, 0);
    patchLocal(key, { progressBytes: Math.min(total, sizeBytes) });
  }

  async function sendParts(
    key: string,
    file: File,
    plan: IntakeDocumentDirectUploadPlan,
  ) {
    const known = new Map<number, number>();
    for (const partNumber of plan.uploadedParts) {
      const start = (partNumber - 1) * plan.partSizeBytes;
      known.set(partNumber, Math.max(0, Math.min(plan.partSizeBytes, file.size - start)));
    }
    partProgressRef.current.set(key, known);
    patchLocal(key, {
      status: "uploading",
      progressBytes: [...known.values()].reduce((sum, value) => sum + value, 0),
    });

    let cursor = 0;
    let failed = false;
    const parts = [...plan.parts];

    async function worker() {
      while (!failed) {
        const index = cursor;
        cursor += 1;
        const part = parts[index];
        if (!part) return;
        const start = (part.partNumber - 1) * plan.partSizeBytes;
        const blob = file.slice(start, start + part.sizeBytes);
        if (blob.size !== part.sizeBytes) {
          failed = true;
          throw new IntakeDocumentClientError("UPLOAD_INCOMPLETE", 409, true);
        }
        try {
          const etag = await uploadPartWithProgress({
            part,
            blob,
            onProgress: (loaded) => updateProgress(key, part.partNumber, loaded, file.size),
            register: (xhr) => registerXhr(key, xhr),
            unregister: (xhr) => unregisterXhr(key, xhr),
          });
          await jsonRequest(
            API_ROOT + "/uploads/" + encodeURIComponent(plan.fileId)
              + "/parts/" + part.partNumber,
            "POST",
            { etag, sizeBytes: part.sizeBytes },
          );
        } catch (error) {
          failed = true;
          abortUpload(key);
          throw error;
        }
      }
    }

    await Promise.all(
      Array.from(
        { length: Math.min(PART_CONCURRENCY, Math.max(1, parts.length)) },
        () => worker(),
      ),
    );
  }

  async function runUpload(key: string) {
    const local = localRef.current.find((item) => item.key === key);
    const file = fileRef.current.get(key);
    if (!local || !file || !local.contentType) return;

    patchLocal(key, { status: "initializing", errorCode: "" });
    setActionError("");
    try {
      if (cancelledUploadKeysRef.current.has(key)) return;
      let upload: IntakeDocumentDirectUploadPlan;
      if (local.fileId) {
        const refreshed = await jsonRequest<{ upload: IntakeDocumentDirectUploadPlan }>(
          API_ROOT + "/uploads/" + encodeURIComponent(local.fileId) + "/refresh",
          "POST",
        );
        upload = refreshed.upload;
      } else {
        const packageId = await ensurePackage();
        if (cancelledUploadKeysRef.current.has(key)) return;
        const created = await jsonRequest<{
          upload: IntakeDocumentDirectUploadPlan;
          state: IntakeDocumentState;
        }>(API_ROOT + "/uploads", "POST", {
          packageId,
          clientUploadId: local.clientUploadId,
          originalFilename: local.name,
          contentType: local.contentType,
          sizeBytes: local.sizeBytes,
        });
        applyState(created.state);
        upload = created.upload;
      }
      patchLocal(key, {
        fileId: upload.fileId,
        serverStored: upload.status === "stored",
      });
      if (await discardCancelledUpload(
        key,
        upload.fileId,
        upload.status === "stored",
      )) return;

      if (upload.status !== "stored") {
        await sendParts(key, file, upload);
      }
      if (cancelledUploadKeysRef.current.has(key)) return;
      patchLocal(key, { status: "completing", progressBytes: file.size });

      const completed = await jsonRequest<{
        file: { id: string; status: string; storedAt: string | null };
        state: IntakeDocumentState;
      }>(
        API_ROOT + "/uploads/" + encodeURIComponent(upload.fileId) + "/complete",
        "POST",
      );
      applyState(completed.state);
      if (await discardCancelledUpload(key, upload.fileId, true)) return;
      patchLocal(key, {
        fileId: upload.fileId,
        serverStored: true,
        status: "stored",
        progressBytes: file.size,
        errorCode: "",
      });
    } catch (error) {
      if (cancelledUploadKeysRef.current.has(key)) return;
      const code = errorCode(error);
      patchLocal(key, { status: "error", errorCode: code });
      setActionError(code);
    }
  }

  function enqueueUploads(keys: string[]) {
    queueRef.current = queueRef.current.then(async () => {
      let cursor = 0;
      async function worker() {
        while (cursor < keys.length) {
          const key = keys[cursor];
          cursor += 1;
          if (key) await runUpload(key);
        }
      }
      await Promise.all(Array.from(
        { length: Math.min(FILE_UPLOAD_CONCURRENCY, Math.max(1, keys.length)) },
        () => worker(),
      ));
    });
  }

  function chooseFiles(files: FileList | null) {
    if (!files?.length) return;
    const currentLimits = limitsRef.current;
    const maxBytes = currentLimits.maxFileBytes || INTAKE_DOCUMENT_MAX_BYTES;
    const maxFiles = currentLimits.maxFilesPerPackage || DEFAULT_MAX_PACKAGE_FILES;
    const maxPackageBytes = currentLimits.maxPackageBytes || DEFAULT_MAX_PACKAGE_BYTES;
    const serverDraftFiles = stateRef.current?.draftPackage?.files.filter(
      (file) => file.status !== "deleted",
    ) ?? [];
    const pendingLocalFiles = localRef.current.filter((upload) => (
      upload.fileId === null
      && upload.contentType !== null
      && !NON_RETRYABLE_LOCAL_ERRORS.has(upload.errorCode)
      && upload.status !== "removing"
    ));
    let packageFileCount = serverDraftFiles.length + pendingLocalFiles.length;
    let packageSizeBytes = serverDraftFiles.reduce((sum, file) => sum + file.sizeBytes, 0)
      + pendingLocalFiles.reduce((sum, upload) => sum + upload.sizeBytes, 0);
    const records: LocalUpload[] = [];
    const uploadableKeys: string[] = [];
    let batchError = "";

    for (const file of Array.from(files)) {
      const key = requestId();
      const contentType = fileContentType(file);
      let code = "";
      if (file.size <= 0) code = "FILE_EMPTY";
      else if (file.size > maxBytes) code = "FILE_TOO_LARGE";
      else if (!contentType) code = "UNSUPPORTED_MEDIA_TYPE";
      else if (packageFileCount + 1 > maxFiles) code = "PACKAGE_FILE_LIMIT";
      else if (packageSizeBytes + file.size > maxPackageBytes) code = "PACKAGE_SIZE_LIMIT";

      const record: LocalUpload = {
        key,
        clientUploadId: requestId(),
        fileId: null,
        name: file.name || "document",
        contentType,
        sizeBytes: file.size,
        progressBytes: 0,
        serverStored: false,
        status: code ? "error" : "queued",
        errorCode: code,
      };
      records.push(record);
      fileRef.current.set(key, file);
      if (!code) {
        packageFileCount += 1;
        packageSizeBytes += file.size;
        uploadableKeys.push(key);
      } else if (code === "PACKAGE_FILE_LIMIT" || code === "PACKAGE_SIZE_LIMIT") {
        batchError ||= code;
      }
    }

    changeLocal((current) => [...current, ...records]);
    if (batchError) setActionError(batchError);
    enqueueUploads(uploadableKeys);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  function retryUpload(key: string) {
    const upload = localRef.current.find((item) => item.key === key);
    if (!upload || !upload.contentType || NON_RETRYABLE_LOCAL_ERRORS.has(upload.errorCode)) return;
    cancelledUploadKeysRef.current.delete(key);
    patchLocal(key, { status: "queued", errorCode: "" });
    enqueueUploads([key]);
  }

  async function removeLocal(upload: LocalUpload) {
    cancelledUploadKeysRef.current.add(upload.key);
    abortUpload(upload.key);
    const previousStatus = upload.status;
    patchLocal(upload.key, { status: "removing" });
    setActionError("");
    try {
      if (upload.fileId) {
        const segment = upload.serverStored || previousStatus === "stored" ? "files" : "uploads";
        const data = await jsonRequest<{ state: IntakeDocumentState }>(
          API_ROOT + "/" + segment + "/" + encodeURIComponent(upload.fileId),
          "DELETE",
        );
        applyState(data.state);
      }
      fileRef.current.delete(upload.key);
      partProgressRef.current.delete(upload.key);
      changeLocal((current) => current.filter((item) => item.key !== upload.key));
    } catch (error) {
      const code = errorCode(error);
      patchLocal(upload.key, { status: "error", errorCode: code });
      setActionError(code);
    }
  }

  async function removeServerFile(fileId: string, stored: boolean) {
    setActionError("");
    setRemovingFileIds((current) => new Set(current).add(fileId));
    try {
      const segment = stored ? "files" : "uploads";
      const data = await jsonRequest<{ state: IntakeDocumentState }>(
        API_ROOT + "/" + segment + "/" + encodeURIComponent(fileId),
        "DELETE",
      );
      applyState(data.state);
    } catch (error) {
      setActionError(errorCode(error));
    } finally {
      setRemovingFileIds((current) => {
        const next = new Set(current);
        next.delete(fileId);
        return next;
      });
    }
  }

  async function createSupplementalPackage() {
    setActionError("");
    try {
      await ensurePackage();
      window.requestAnimationFrame(() => fileInputRef.current?.focus());
    } catch (error) {
      setActionError(errorCode(error));
    }
  }

  async function submitPackage() {
    const draft = stateRef.current?.draftPackage;
    if (!draft || submitting) return;
    setSubmitting(true);
    setActionError("");
    try {
      const data = await jsonRequest<{ state: IntakeDocumentState }>(
        API_ROOT + "/packages/" + encodeURIComponent(draft.id) + "/submit",
        "POST",
        {
          requestId: requestId(),
          expectedRevision: draft.revision,
        },
      );
      applyState(data.state);
      for (const upload of localRef.current) {
        fileRef.current.delete(upload.key);
        partProgressRef.current.delete(upload.key);
      }
      changeLocal(() => []);
    } catch (error) {
      const code = errorCode(error);
      if (code === "STALE_STATE") {
        try {
          await refreshState();
        } catch {
          // Keep the stable stale-state message when refresh also fails.
        }
      }
      setActionError(code);
    } finally {
      setSubmitting(false);
    }
  }

  async function retryLoad() {
    setLoadError("");
    setLoaded(false);
    try {
      await refreshState();
    } catch (error) {
      setLoadError(errorCode(error));
    } finally {
      setLoaded(true);
    }
  }

  if (!loaded) {
    return (
      <section className={baseStyles.workspaceShell} aria-live="polite" aria-busy="true">
        <div className={styles.loadingPanel}>{messages.loading}</div>
      </section>
    );
  }

  if (!documentState) {
    return (
      <section
        className={baseStyles.workspaceShell}
        lang={localeMeta.htmlLang}
        dir={localeMeta.direction}
      >
        <div className={baseStyles.error} role="alert">
          {errorText(messages, loadError || "DEFAULT")}
        </div>
        <button className={baseStyles.primaryButton} type="button" onClick={() => void retryLoad()}>
          {messages.reload}
        </button>
      </section>
    );
  }

  const draft = documentState.draftPackage;
  const localFileIds = new Set(localUploads.map((upload) => upload.fileId).filter(Boolean));
  const serverFiles = (draft?.files ?? []).filter(
    (file) => file.status !== "deleted" && !localFileIds.has(file.id),
  );
  const activeUploads = localUploads.filter((upload) => (
    upload.status === "queued"
    || upload.status === "initializing"
    || upload.status === "uploading"
    || upload.status === "completing"
    || upload.status === "removing"
  ));
  const localTotal = localUploads.reduce((sum, upload) => sum + upload.sizeBytes, 0);
  const localDone = localUploads.reduce(
    (sum, upload) => sum + Math.min(upload.progressBytes, upload.sizeBytes),
    0,
  );
  const overallPercent = localTotal > 0 ? Math.round((localDone / localTotal) * 100) : 0;
  const completedLocalFiles = localUploads.filter((upload) => upload.status === "stored").length;
  const storedFiles = draft?.files.filter((file) => (
    file.status === "stored"
  )) ?? [];
  const incompleteServerFile = draft?.files.some((file) => (
    file.status !== "stored" && file.status !== "deleted"
  )) ?? false;
  const canSubmit = Boolean(
    submissionEnabled
    && draft
    && storedFiles.length > 0
    && !incompleteServerFile
    && activeUploads.length === 0
    && !submitting,
  );
  const phaseWaiting = documentState.phase === "waiting";

  return (
    <section
      className={baseStyles.workspaceShell}
      lang={localeMeta.htmlLang}
      dir={localeMeta.direction}
      aria-labelledby="intake-documents-title"
    >
      <header className={baseStyles.workspaceHeading}>
        <div>
          <p className={baseStyles.eyebrow}>{messages.eyebrow}</p>
          <h1 id="intake-documents-title">
            {phaseWaiting ? messages.waitingTitle : messages.collectingTitle}
          </h1>
          <p>{phaseWaiting ? messages.waitingLead : messages.collectingLead}</p>
        </div>
      </header>

      {phaseWaiting && (
        <section className={styles.waitingPanel} aria-label={messages.waitingTitle}>
          <div className={styles.workingIndicator} aria-hidden="true">
            <span />
            <span />
            <span />
          </div>
          <div>
            {documentState.lastSubmittedAt && (
              <p className={styles.timestamp}>
                {format(messages.sentAt, {
                  date: displayDate(documentState.lastSubmittedAt, locale),
                })}
              </p>
            )}
            {documentState.reviewDueAt && (
              <p className={styles.deadline}>
                {format(messages.reviewDue, {
                  date: displayDate(documentState.reviewDueAt, locale),
                })}
              </p>
            )}
            {documentState.reviewOverdue && (
              <p className={styles.overdue} role="status">{messages.reviewOverdue}</p>
            )}
            <p className={styles.waitingNote}>{messages.waitingNote}</p>
          </div>
          {!draft && (
            <button
              className={baseStyles.primaryButton}
              type="button"
              disabled={creatingPackage}
              onClick={() => void createSupplementalPackage()}
            >
              {creatingPackage ? messages.initializing : messages.addMore}
            </button>
          )}
        </section>
      )}

      {actionError && (
        <div className={baseStyles.error} role="alert">
          {errorText(messages, actionError)}
        </div>
      )}

      {(!phaseWaiting || draft) && (
        <section className={baseStyles.documentSection} aria-labelledby="intake-package-title">
          <header>
            <div>
              <h2 id="intake-package-title">{messages.packageTitle}</h2>
              <p>
                {draft?.kind === "supplemental"
                  ? messages.supplementalPackage
                  : messages.initialPackage}
                {draft && " - " + format(messages.version, { version: draft.version })}
              </p>
            </div>
          </header>

          <div className={baseStyles.uploadPanel}>
            <label className={baseStyles.fileButton}>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept={ACCEPT}
                onChange={(event) => chooseFiles(event.target.files)}
              />
              <span>{messages.chooseFiles}</span>
            </label>
            <div>
              <p>{messages.formats}</p>
              <small>{messages.privacy}</small>
            </div>
          </div>

          {localTotal > 0 && (
            <div className={styles.overallProgress}>
              <div>
                <strong>{messages.currentProgress}</strong>
                <span>
                  {formatBytes(localDone, locale)} / {formatBytes(localTotal, locale)}
                  {" - "}{completedLocalFiles}/{localUploads.length}
                </span>
              </div>
              <progress max={localTotal} value={localDone}>
                {overallPercent}%
              </progress>
            </div>
          )}

          <h3 className={styles.filesHeading}>{messages.filesTitle}</h3>
          {localUploads.length === 0 && serverFiles.length === 0 ? (
            <p className={baseStyles.emptyState}>{messages.empty}</p>
          ) : (
            <div className={styles.fileList}>
              {localUploads.map((upload) => {
                const percent = upload.sizeBytes > 0
                  ? Math.round((Math.min(upload.progressBytes, upload.sizeBytes) / upload.sizeBytes) * 100)
                  : 0;
                return (
                  <article className={styles.fileRow} key={upload.key}>
                    <div className={styles.fileMark} aria-hidden="true">DOC</div>
                    <div className={styles.fileBody}>
                      <strong>{upload.name}</strong>
                      <span>{formatBytes(upload.sizeBytes, locale)}</span>
                      <div className={styles.fileStatus}>
                        <span>{localStatusText(upload, messages)}</span>
                        {upload.status !== "error" && <span>{percent}%</span>}
                      </div>
                      {upload.status !== "error" && (
                        <progress max={upload.sizeBytes || 1} value={upload.progressBytes}>
                          {percent}%
                        </progress>
                      )}
                      {upload.status === "error" && (
                        <p className={styles.fileError} role="alert">
                          {errorText(messages, upload.errorCode)}
                        </p>
                      )}
                    </div>
                    <div className={styles.fileActions}>
                      {upload.status === "error" && !upload.serverStored && upload.contentType && !NON_RETRYABLE_LOCAL_ERRORS.has(upload.errorCode) && (
                        <button type="button" onClick={() => retryUpload(upload.key)}>
                          {messages.retry}
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={upload.status === "removing"}
                        onClick={() => void removeLocal(upload)}
                      >
                        {upload.status === "removing" ? messages.removing : messages.remove}
                      </button>
                    </div>
                  </article>
                );
              })}

              {serverFiles.map((file) => {
                const stored = file.status === "stored";
                const percent = stored
                  ? 100
                  : Math.round((file.uploadedParts / Math.max(1, file.partCount)) * 100);
                return (
                  <article className={styles.fileRow} key={file.id}>
                    <div className={styles.fileMark} aria-hidden="true">DOC</div>
                    <div className={styles.fileBody}>
                      <strong>{file.originalFilename}</strong>
                      <span>{formatBytes(file.sizeBytes, locale)}</span>
                      <div className={styles.fileStatus}>
                        <span>{stored ? messages.stored : messages.interrupted}</span>
                        <span>{percent}%</span>
                      </div>
                      <progress max={100} value={percent}>{percent}%</progress>
                      {!stored && (
                        <p className={styles.fileError}>{messages.interrupted}</p>
                      )}
                    </div>
                    <div className={styles.fileActions}>
                      <button
                        type="button"
                        disabled={removingFileIds.has(file.id)}
                        onClick={() => void removeServerFile(file.id, stored)}
                      >
                        {removingFileIds.has(file.id) ? messages.removing : messages.remove}
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}

          <div className={styles.submitArea}>
            <p>{submissionEnabled ? messages.submitHint : (submissionLockedMessage ?? messages.errors.INTAKE_NOT_READY)}</p>
            <button
              className={baseStyles.primaryButton}
              type="button"
              disabled={!canSubmit}
              onClick={() => void submitPackage()}
            >
              {submitting ? messages.submitting : messages.submit}
            </button>
          </div>
        </section>
      )}

      {documentState.submittedPackages.length > 0 && (
        <section className={styles.submittedSection} aria-labelledby="submitted-packages-title">
          <h2 id="submitted-packages-title">{messages.packageSent}</h2>
          <ul className={styles.packageList}>
            {documentState.submittedPackages.map((item) => {
              const activeFiles = item.files.filter((file) => file.status === "stored");
              return (
                <li className={styles.packageCard} key={item.id}>
                  <div className={styles.packageMeta}>
                    <strong>{format(messages.version, { version: item.version })}</strong>
                    <span>{format(messages.fileCount, { count: item.fileCount })}</span>
                    <span>{formatBytes(item.totalBytes, locale)}</span>
                    <small>
                      {format(messages.sentAt, { date: displayDate(item.submittedAt, locale) })}
                    </small>
                    <small className={item.reviewOverdue ? styles.overdue : styles.deadline}>
                      {item.reviewOverdue
                        ? messages.reviewOverdue
                        : format(messages.reviewDue, {
                            date: displayDate(item.reviewDueAt, locale),
                          })}
                    </small>
                  </div>
                  <h3>{messages.submittedFilesTitle}</h3>
                  {activeFiles.length === 0 ? (
                    <p className={styles.removedPackage}>{messages.allFilesRemoved}</p>
                  ) : (
                    <div className={styles.submittedFiles}>
                      {activeFiles.map((file) => (
                        <article className={styles.submittedFile} key={file.id}>
                          <div>
                            <strong>{file.originalFilename}</strong>
                            <span>{formatBytes(file.sizeBytes, locale)}</span>
                          </div>
                          <button
                            type="button"
                            disabled={removingFileIds.has(file.id)}
                            onClick={() => void removeServerFile(file.id, true)}
                          >
                            {removingFileIds.has(file.id) ? messages.withdrawing : messages.withdraw}
                          </button>
                        </article>
                      ))}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </section>
  );
}
