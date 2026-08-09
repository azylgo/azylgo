"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { intakeR1Messages } from "../content/intake-r1";
import type { AzylGoLocale } from "../../lib/azylgo-locale";
import {
  INTAKE_TZTC_LEGAL_FIELDS,
  INTAKE_TZTC_PHOTO_CONTENT_TYPES,
  INTAKE_TZTC_PHOTO_MAX_BYTES,
  type IntakeTztcLegalField,
} from "../../lib/intake-tztc-photo";
import type { IntakeR1Input, IntakeR1State } from "../../lib/intake-r1";
import styles from "./TztcPhotoCapture.module.css";

const ENDPOINT = "/api/portal/intake/tztc-photo";
const INTAKE_ENDPOINT = "/api/portal/intake";
const ACCEPT = INTAKE_TZTC_PHOTO_CONTENT_TYPES.join(",");

type Candidate = { value: string | null; confidenceBps: number | null; requiresReview: true };
type CaptureView = {
  captureId: string;
  captureVersion: number;
  status: "AWAITING_UPLOAD" | "PROCESSING" | "REVIEW_REQUIRED" | "MANUAL_REQUIRED";
  candidates: Record<IntakeTztcLegalField, Candidate>;
};
type UploadPlan = CaptureView & {
  upload: {
    method: "PUT";
    url: string;
    headers: Record<string, string>;
    authorizationExpiresAt: string;
    reservationExpiresAt: string;
  };
};

type Props = {
  locale: AzylGoLocale;
  state: IntakeR1State;
  disabled?: boolean;
  onState: (state: IntakeR1State) => void;
};

const REVIEWED: Record<AzylGoLocale, string> = {
  pl: "Sprawdziłem(-am) to pole",
  en: "I checked this field",
  uk: "Я перевірив(-ла) це поле",
  ru: "Я проверил(а) это поле",
  be: "Я праверыў(-ла) гэта поле",
  fr: "J’ai vérifié ce champ",
  ar: "لقد راجعت هذا الحقل",
  "fa-AF": "این بخش را بررسی کردم",
  "fa-IR": "این بخش را بررسی کردم",
  ps: "ما دا برخه وکتله",
  ur: "میں نے یہ خانہ جانچ لیا ہے",
  so: "Waan hubiyey qodobkan",
  am: "ይህን መስክ አረጋግጫለሁ",
};

function uuid() {
  return crypto.randomUUID();
}

async function json(response: Response) {
  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

function responseData(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const envelope = value as { ok?: unknown; data?: unknown };
  return envelope.ok === true ? envelope.data : null;
}

function problemCode(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return "";
  const item = value as { code?: unknown; error?: { code?: unknown } };
  return typeof item.code === "string"
    ? item.code
    : typeof item.error?.code === "string" ? item.error.code : "";
}

function isCaptureView(value: unknown): value is CaptureView {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const item = value as Partial<CaptureView>;
  return typeof item.captureId === "string"
    && Number.isSafeInteger(item.captureVersion)
    && ["AWAITING_UPLOAD", "PROCESSING", "REVIEW_REQUIRED", "MANUAL_REQUIRED"]
      .includes(item.status ?? "")
    && Boolean(item.candidates);
}

function isIntakeState(value: unknown): value is IntakeR1State {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const item = value as Partial<IntakeR1State>;
  return item.schemaVersion === 1 && Number.isSafeInteger(item.version) && Boolean(item.input);
}

function uploadContentType(file: File) {
  const canonical = file.type.toLowerCase().split(";", 1)[0];
  if ((INTAKE_TZTC_PHOTO_CONTENT_TYPES as readonly string[]).includes(canonical)) return canonical;
  const extension = file.name.toLowerCase().split(".").pop();
  if (extension === "jpg" || extension === "jpeg") return "image/jpeg";
  if (extension === "png") return "image/png";
  if (extension === "webp") return "image/webp";
  if (extension === "heic") return "image/heic";
  if (extension === "heif") return "image/heif";
  return "";
}

function assertPrivateR2Url(raw: string) {
  const url = new URL(raw);
  if (
    url.protocol !== "https:"
    || url.port
    || url.username
    || url.password
    || !/^[a-f0-9]{32}(?:\.eu)?\.r2\.cloudflarestorage\.com$/i.test(url.hostname)
  ) throw new Error("UNSAFE_UPLOAD_TARGET");
  return url.toString();
}

async function portalPost(payload: Record<string, unknown>) {
  const response = await fetch(ENDPOINT, {
    method: "POST",
    cache: "no-store",
    credentials: "same-origin",
    headers: { accept: "application/json", "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  const parsed = await json(response);
  if (!response.ok) throw new Error(problemCode(parsed) || "REQUEST_FAILED");
  return responseData(parsed);
}

function emptyFields(input: IntakeR1Input) {
  return Object.fromEntries(INTAKE_TZTC_LEGAL_FIELDS.map((field) => [field, input[field]])) as Record<IntakeTztcLegalField, string>;
}

export default function TztcPhotoCapture({ locale, state, disabled = false, onState }: Props) {
  const messages = useMemo(() => intakeR1Messages(locale), [locale]);
  const [capture, setCapture] = useState<CaptureView | null>(null);
  const [fields, setFields] = useState(() => emptyFields(state.input));
  const [reviewed, setReviewed] = useState<Set<IntakeTztcLegalField>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const labels: Record<IntakeTztcLegalField, string> = {
    givenNames: messages.identity.givenNames,
    familyName: messages.identity.familyName,
    birthDate: messages.identity.birthDate,
    tztcNumber: messages.identity.tztcNumber,
    tztcIssuedAt: messages.identity.issuedAt,
    tztcExpiresAt: messages.identity.expiresAt,
  };

  useEffect(() => {
    if (!capture || capture.status !== "PROCESSING") return;
    let active = true;
    let timer = 0;
    const poll = async () => {
      try {
        const response = await fetch(ENDPOINT + "?captureId=" + encodeURIComponent(capture.captureId), {
          cache: "no-store",
          credentials: "same-origin",
          headers: { accept: "application/json" },
        });
        const parsed = await json(response);
        const next = responseData(parsed);
        if (!response.ok || !isCaptureView(next)) throw new Error(problemCode(parsed) || "POLL_FAILED");
        if (!active) return;
        setCapture(next);
        setError("");
        if (next.status === "REVIEW_REQUIRED") {
          setFields(Object.fromEntries(INTAKE_TZTC_LEGAL_FIELDS.map((field) => [
            field,
            next.candidates[field].value ?? "",
          ])) as Record<IntakeTztcLegalField, string>);
          setReviewed(new Set());
        } else if (next.status === "PROCESSING") {
          timer = window.setTimeout(poll, 1600);
        }
      } catch {
        if (active) {
          setError(messages.saveFailed);
          timer = window.setTimeout(poll, 4000);
        }
      }
    };
    timer = window.setTimeout(poll, 1200);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [capture?.captureId, capture?.status, messages.saveFailed]);

  async function choosePhoto(file: File | null) {
    if (!file || busy || disabled) return;
    const contentType = uploadContentType(file);
    if (!contentType || file.size < 1 || file.size > INTAKE_TZTC_PHOTO_MAX_BYTES) {
      setError(messages.saveFailed);
      return;
    }
    setBusy(true);
    setError("");
    try {
      const initial = await portalPost({
        action: "init",
        expectedIntakeVersion: state.version,
        requestId: uuid(),
        contentType,
        sizeBytes: file.size,
      });
      if (!isCaptureView(initial) || !(initial as Partial<UploadPlan>).upload) {
        throw new Error("INVALID_UPLOAD_PLAN");
      }
      const plan = initial as UploadPlan;
      const uploaded = await fetch(assertPrivateR2Url(plan.upload.url), {
        method: "PUT",
        mode: "cors",
        credentials: "omit",
        referrerPolicy: "no-referrer",
        headers: plan.upload.headers,
        body: file,
      });
      if (!uploaded.ok) {
        if (uploaded.body) await uploaded.body.cancel();
        throw new Error("DIRECT_UPLOAD_FAILED");
      }
      if (uploaded.body) await uploaded.body.cancel();
      const completed = await portalPost({
        action: "complete",
        captureId: plan.captureId,
        expectedCaptureVersion: plan.captureVersion,
        expectedIntakeVersion: state.version,
        mutationId: uuid(),
      });
      if (!isCaptureView(completed)) throw new Error("INVALID_CAPTURE_STATE");
      setCapture(completed);
    } catch {
      setError(messages.saveFailed);
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function cancelCurrent() {
    if (!capture) return;
    await portalPost({
      action: "cancel",
      captureId: capture.captureId,
      expectedCaptureVersion: capture.captureVersion,
      expectedIntakeVersion: state.version,
      mutationId: uuid(),
    });
  }

  async function retryRecognition() {
    if (!capture || busy) return;
    setBusy(true);
    setError("");
    try {
      const next = await portalPost({
        action: "retry",
        captureId: capture.captureId,
        expectedCaptureVersion: capture.captureVersion,
        expectedIntakeVersion: state.version,
        mutationId: uuid(),
      });
      if (!isCaptureView(next)) throw new Error("INVALID_CAPTURE_STATE");
      setCapture(next);
    } catch {
      setError(messages.saveFailed);
    } finally {
      setBusy(false);
    }
  }

  async function anotherPhoto() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await cancelCurrent();
      setCapture(null);
      setFields(emptyFields(state.input));
      setReviewed(new Set());
      setConfirmed(false);
    } catch {
      setError(messages.saveFailed);
    } finally {
      setBusy(false);
    }
  }

  async function switchMethod(identityMethod: "manual" | "no_tztc") {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await cancelCurrent();
      const nextInput: IntakeR1Input = {
        ...state.input,
        identityMethod,
        ...(identityMethod === "no_tztc" ? {
          tztcNumber: "",
          tztcIssuedAt: "",
          tztcExpiresAt: "",
        } : {}),
      };
      const response = await fetch(INTAKE_ENDPOINT, {
        method: "PUT",
        cache: "no-store",
        credentials: "same-origin",
        headers: { accept: "application/json", "content-type": "application/json" },
        body: JSON.stringify({
          expectedVersion: state.version,
          currentStep: "identity",
          input: nextInput,
        }),
      });
      const next = await json(response);
      if (!response.ok || !isIntakeState(next)) throw new Error(problemCode(next) || "SAVE_FAILED");
      onState(next);
    } catch {
      setError(messages.saveFailed);
    } finally {
      setBusy(false);
    }
  }

  async function confirmFields() {
    if (!capture || capture.status !== "REVIEW_REQUIRED" || busy) return;
    const complete = INTAKE_TZTC_LEGAL_FIELDS.every((field) => fields[field].trim());
    const allReviewed = INTAKE_TZTC_LEGAL_FIELDS.every((field) => reviewed.has(field));
    if (!complete || !allReviewed) {
      setError(messages.required);
      return;
    }
    setBusy(true);
    setError("");
    try {
      const response = await fetch(INTAKE_ENDPOINT, {
        method: "PUT",
        cache: "no-store",
        credentials: "same-origin",
        headers: { accept: "application/json", "content-type": "application/json" },
        body: JSON.stringify({
          expectedVersion: state.version,
          currentStep: "identity",
          input: { ...state.input, ...fields },
        }),
      });
      const saved = await json(response);
      if (!response.ok || !isIntakeState(saved)) throw new Error(problemCode(saved) || "SAVE_FAILED");
      onState(saved);
      await portalPost({
        action: "confirm",
        captureId: capture.captureId,
        expectedCaptureVersion: capture.captureVersion,
        expectedIntakeVersion: saved.version,
        mutationId: uuid(),
        reviewedFields: INTAKE_TZTC_LEGAL_FIELDS,
      });
      setConfirmed(true);
    } catch {
      setError(messages.saveFailed);
    } finally {
      setBusy(false);
    }
  }

  const blocked = busy || disabled;
  return (
    <section className={styles.capture} aria-busy={blocked}>
      {!capture && !confirmed && (
        <div className={styles.choose}>
          <p>{messages.identityMethod.lead}</p>
          <input
            ref={fileRef}
            className={styles.file}
            type="file"
            accept={ACCEPT}
            capture="environment"
            disabled={blocked}
            onChange={(event) => void choosePhoto(event.target.files?.[0] ?? null)}
          />
          <button type="button" className={styles.primary} disabled={blocked} onClick={() => fileRef.current?.click()}>
            {messages.identity.photoAction}
          </button>
          <small>{messages.identity.photoFormats}</small>
        </div>
      )}

      {capture?.status === "PROCESSING" && (
        <div className={styles.status} role="status">
          <span className={styles.spinner} aria-hidden="true" />
          <p>{messages.saving}</p>
        </div>
      )}

      {capture?.status === "MANUAL_REQUIRED" && (
        <div className={styles.status} role="status">
          <p>{messages.saveFailed}</p>
          <div className={styles.actions}>
            <button type="button" disabled={blocked} onClick={() => void retryRecognition()}>{messages.retry}</button>
            <button type="button" disabled={blocked} onClick={() => void anotherPhoto()}>{messages.identity.photoAction}</button>
            <button type="button" disabled={blocked} onClick={() => void switchMethod("manual")}>{messages.identityMethod.manual}</button>
            <button type="button" disabled={blocked} onClick={() => void switchMethod("no_tztc")}>{messages.identityMethod.noTztc}</button>
          </div>
        </div>
      )}

      {capture?.status === "REVIEW_REQUIRED" && !confirmed && (
        <div className={styles.review}>
          <p className={styles.notice}>{messages.identity.photoPending} {messages.identityMethod.lead}</p>
          {INTAKE_TZTC_LEGAL_FIELDS.map((field) => (
            <div className={styles.fieldBlock} key={field}>
              <label>
                <span>{labels[field]}</span>
                <input
                  type={field.endsWith("At") || field === "birthDate" ? "date" : "text"}
                  name={field}
                  value={fields[field]}
                  maxLength={field === "tztcNumber" ? 80 : 160}
                  disabled={blocked}
                  onChange={(event) => {
                    setFields((current) => ({ ...current, [field]: event.target.value }));
                    setReviewed((current) => {
                      const next = new Set(current);
                      next.delete(field);
                      return next;
                    });
                  }}
                />
              </label>
              <label className={styles.reviewed}>
                <input
                  type="checkbox"
                  checked={reviewed.has(field)}
                  disabled={blocked}
                  onChange={(event) => setReviewed((current) => {
                    const next = new Set(current);
                    if (event.target.checked) next.add(field); else next.delete(field);
                    return next;
                  })}
                />
                <span>{REVIEWED[locale]}</span>
              </label>
            </div>
          ))}
          <div className={styles.actions}>
            <button className={styles.primary} type="button" disabled={blocked} onClick={() => void confirmFields()}>
              {messages.summary.confirm}
            </button>
            <button type="button" disabled={blocked} onClick={() => void anotherPhoto()}>{messages.retry}</button>
          </div>
        </div>
      )}

      {confirmed && (
        <div className={styles.status} role="status"><p>{messages.saved}</p></div>
      )}

      {error && <p className={styles.error} role="alert">{error}</p>}
    </section>
  );
}
