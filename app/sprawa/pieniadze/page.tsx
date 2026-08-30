"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import SaveCaseResult from "../../components/SaveCaseResult";
import { LegalAssuranceNotice } from "../../components/LegalAssuranceNotice";
import {
  formatMessage,
  getLegacyWorkspaceMessages,
  legacyWorkspaceLocale,
} from "../../content";
import { LEGAL_SOURCES } from "../../../lib/legal-assurance";

type Screen = "start" | "identity" | "address" | "payment" | "review" | "documents";

type CaseData = {
  firstName: string;
  lastName: string;
  birthDate: string;
  nationality: string;
  tztc: string;
  caseNumber: string;
  documentDate: string;
  moveDate: string;
  oldAddress: string;
  street: string;
  building: string;
  apartment: string;
  postalCode: string;
  city: string;
  canReceiveMail: "yes" | "no" | "";
  paymentStatus: "previous" | "never" | "unknown" | "";
  lastPayment: string;
  missingSince: string;
  socialAddressReported: "yes" | "no" | "unknown" | "";
  requestArrears: "yes" | "no" | "unknown" | "";
  phone: string;
  email: string;
};

const t = getLegacyWorkspaceMessages().payments;
const d = t.document;

const initialData: CaseData = {
  firstName: "", lastName: "", birthDate: "", nationality: "", tztc: "", caseNumber: "",
  documentDate: new Date().toISOString().slice(0, 10), moveDate: "", oldAddress: "", street: "",
  building: "", apartment: "", postalCode: "", city: "", canReceiveMail: "",
  paymentStatus: "", lastPayment: "", missingSince: "", socialAddressReported: "",
  requestArrears: "", phone: "", email: "",
};

const order: Screen[] = ["identity", "address", "payment", "review"];

function formatPolishDate(value: string) {
  if (!value) return "................................";
  return new Intl.DateTimeFormat("pl-PL", { day: "2-digit", month: "long", year: "numeric" })
    .format(new Date(`${value}T12:00:00`));
}

function formatPolishMonth(value: string) {
  if (!value) return "";
  return new Intl.DateTimeFormat("pl-PL", { month: "long", year: "numeric" })
    .format(new Date(`${value}-15T12:00:00`));
}

function fullAddress(data: CaseData) {
  const number = data.apartment ? `${data.building}/${data.apartment}` : data.building;
  return `ul. ${data.street} ${number}, ${data.postalCode} ${data.city}`;
}

function identifierLine(data: CaseData) {
  return [data.tztc ? `TZTC: ${data.tztc}` : "", data.caseNumber ? `sygnatura: ${data.caseNumber}` : ""]
    .filter(Boolean)
    .join(", ");
}

export default function MoneyCasePage() {
  const [screen, setScreen] = useState<Screen>("start");
  const [data, setData] = useState<CaseData>(initialData);
  const [error, setError] = useState("");

  const stepNumber = order.indexOf(screen) + 1;
  const progress = stepNumber > 0 ? (stepNumber / order.length) * 100 : 0;
  const socialLetterKind = useMemo(() => {
    if (data.paymentStatus === "never") return "verification";
    if (data.requestArrears !== "no") return "arrears";
    return "address";
  }, [data.paymentStatus, data.requestArrears]);
  const resultSummary = formatMessage(t.summary, {
    address: fullAddress(data),
    payment: data.paymentStatus || t.notSet,
    reported: data.socialAddressReported || t.notSet,
    arrears: data.requestArrears || t.notSet,
  });

  function setField<K extends keyof CaseData>(field: K, value: CaseData[K]) {
    setData((current) => ({ ...current, [field]: value }));
    setError("");
  }

  function validate(nextScreen: Screen) {
    if (screen === "identity") {
      if (!data.firstName || !data.lastName || !data.birthDate || !data.nationality) {
        setError(t.required); return;
      }
      if (!data.tztc && !data.caseNumber) { setError(t.oneNumber); return; }
    }
    if (screen === "address") {
      if (!data.moveDate || !data.street || !data.building || !data.postalCode || !data.city || !data.canReceiveMail) {
        setError(t.required); return;
      }
    }
    if (screen === "payment") {
      if (!data.paymentStatus || !data.socialAddressReported || !data.requestArrears) {
        setError(t.required); return;
      }
    }
    setError("");
    setScreen(nextScreen);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function goBack() {
    const map: Record<Screen, Screen> = {
      start: "start", identity: "start", address: "identity", payment: "address",
      review: "payment", documents: "review",
    };
    setError("");
    setScreen(map[screen]);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function restart() {
    setData({ ...initialData, documentDate: new Date().toISOString().slice(0, 10) });
    setError(""); setScreen("start");
  }

  const input = (field: keyof CaseData, label: string, type = "text", required = false) => (
    <label className="case-field">
      <span>{label}{required && <b aria-hidden="true"> *</b>}</span>
      <input
        type={type}
        value={data[field] as string}
        onChange={(event) => setField(field, event.target.value as never)}
        required={required}
        autoComplete="off"
      />
    </label>
  );

  const choices = <K extends keyof CaseData>(
    field: K,
    items: Array<{ value: CaseData[K]; label: string }>,
  ) => (
    <div className="case-choices">
      {items.map((item) => (
        <button
          type="button"
          key={String(item.value)}
          className={data[field] === item.value ? "selected" : ""}
          onClick={() => setField(field, item.value)}
        >
          <span>{item.label}</span><span aria-hidden="true">{data[field] === item.value ? "✓" : "→"}</span>
        </button>
      ))}
    </div>
  );

  return (
    <main className="case-page" lang={legacyWorkspaceLocale}>
      <header className="navigator-header case-header no-print">
        <Link href="/" className="navigator-brand" aria-label="AzylGo"><img src="/azylgo-logo.svg" alt="AzylGo" /></Link>
        <div className="navigator-header-meta">
          <span>{t.status}</span>
          <span className="language-static">{t.languageShort}</span>
        </div>
      </header>

      <div className="case-layout no-print">
        <aside className="case-side">
          <Link href="/navigator?issue=money" className="navigator-home-link"><span aria-hidden="true">←</span> {t.home}</Link>
          <div className="navigator-privacy case-privacy"><span aria-hidden="true">✓</span><div><strong>{t.privacy}</strong><p>{t.privacyText}</p></div></div>
          <a className="case-source" href={LEGAL_SOURCES.udscSocialBenefit.url} target="_blank" rel="noreferrer">{t.source} ↗</a>
        </aside>

        <section className="case-card">
          {screen !== "start" && screen !== "documents" && (
            <div className="case-progress-wrap">
              <div className="navigator-progress-meta"><span>{t.status}</span><span>{t.step} {stepNumber} {t.of} {order.length}</span></div>
              <div className="navigator-progress"><span style={{ width: `${progress}%` }} /></div>
            </div>
          )}

          {screen === "start" && (
            <div className="case-start">
              <p className="navigator-eyebrow">{t.startEyebrow}</p>
              <h1>{t.startTitle}</h1><p className="case-lead">{t.startLead}</p>
              <div className="case-audience-note"><span aria-hidden="true">i</span><p>{t.forWho}</p></div>
              <div className="case-output-list"><h2>{t.creates}</h2><div><span>01</span><p>{t.docOne}</p></div><div><span>02</span><p>{t.docTwo}</p></div></div>
              <button type="button" className="case-primary" onClick={() => setScreen("identity")}>{t.start}<span aria-hidden="true">→</span></button>
            </div>
          )}

          {screen === "identity" && (
            <div className="case-form-screen">
              <button type="button" className="navigator-back" onClick={goBack}>← {t.back}</button>
              <p className="navigator-eyebrow">01 · {t.person}</p><h1>{t.identityTitle}</h1><p className="case-lead">{t.identityLead}</p>
              <div className="case-form-grid two">{input("firstName", t.firstName, "text", true)}{input("lastName", t.lastName, "text", true)}{input("birthDate", t.birthDate, "date", true)}{input("nationality", t.nationality, "text", true)}{input("tztc", t.tztc)}{input("caseNumber", t.caseNumber)}</div>
              {error && <p className="case-error" role="alert">{error}</p>}
              <button type="button" className="case-primary" onClick={() => validate("address")}>{t.next}<span aria-hidden="true">→</span></button>
            </div>
          )}

          {screen === "address" && (
            <div className="case-form-screen">
              <button type="button" className="navigator-back" onClick={goBack}>← {t.back}</button>
              <p className="navigator-eyebrow">02 · {t.newAddress}</p><h1>{t.addressTitle}</h1><p className="case-lead">{t.addressLead}</p>
              <div className="case-form-grid">{input("moveDate", t.moveDate, "date", true)}{input("oldAddress", t.oldAddress)}
                <div className="case-address-grid">{input("street", t.street, "text", true)}{input("building", t.building, "text", true)}{input("apartment", t.apartment)}{input("postalCode", t.postalCode, "text", true)}{input("city", t.city, "text", true)}</div>
                <fieldset className="case-fieldset"><legend>{t.canReceiveMail} *</legend>{choices("canReceiveMail", [{ value: "yes", label: t.yes }, { value: "no", label: t.no }])}</fieldset>
              </div>
              {data.canReceiveMail === "no" && <p className="case-alert">{t.unsafeMail}</p>}
              {error && <p className="case-error" role="alert">{error}</p>}
              <button type="button" className="case-primary" onClick={() => validate("payment")}>{t.next}<span aria-hidden="true">→</span></button>
            </div>
          )}

          {screen === "payment" && (
            <div className="case-form-screen">
              <button type="button" className="navigator-back" onClick={goBack}>← {t.back}</button>
              <p className="navigator-eyebrow">03 · {t.benefit}</p><h1>{t.paymentTitle}</h1><p className="case-lead">{t.paymentLead}</p>
              <div className="case-question-stack">
                <fieldset className="case-fieldset"><legend>{t.paymentStatus} *</legend>{choices("paymentStatus", [{ value: "previous", label: t.previous }, { value: "never", label: t.never }, { value: "unknown", label: t.paymentUnknown }])}</fieldset>
                {data.paymentStatus === "never" && <p className="case-alert amber">{t.neverNote}</p>}
                {data.paymentStatus === "previous" && <div className="case-form-grid two">{input("lastPayment", t.lastPayment, "month")}{input("missingSince", t.missingSince, "month")}</div>}
                <fieldset className="case-fieldset"><legend>{t.socialAddressReported} *</legend>{choices("socialAddressReported", [{ value: "yes", label: t.yes }, { value: "no", label: t.no }, { value: "unknown", label: t.unknown }])}</fieldset>
                <fieldset className="case-fieldset"><legend>{t.requestArrears} *</legend>{choices("requestArrears", [{ value: "yes", label: t.yes }, { value: "no", label: t.no }, { value: "unknown", label: t.unknown }])}</fieldset>
                <div className="case-form-grid two">{input("phone", t.phone, "tel")}{input("email", t.email, "email")}</div>
              </div>
              {error && <p className="case-error" role="alert">{error}</p>}
              <button type="button" className="case-primary" onClick={() => validate("review")}>{t.next}<span aria-hidden="true">→</span></button>
            </div>
          )}

          {screen === "review" && (
            <div className="case-review">
              <button type="button" className="navigator-back" onClick={goBack}>← {t.back}</button>
              <p className="navigator-eyebrow">04 · {t.reviewTitle}</p><h1>{t.reviewTitle}</h1><p className="case-lead">{t.reviewLead}</p>
              <div className="review-list">
                <div><span>{t.person}</span><strong>{data.firstName} {data.lastName}</strong><small>{formatPolishDate(data.birthDate)} · {data.nationality}</small><button onClick={() => setScreen("identity")}>{t.edit}</button></div>
                <div><span>{t.identifiers}</span><strong>{identifierLine(data)}</strong><button onClick={() => setScreen("identity")}>{t.edit}</button></div>
                <div><span>{t.newAddress}</span><strong>{fullAddress(data)}</strong><small>{t.moveDate}: {formatPolishDate(data.moveDate)}</small><button onClick={() => setScreen("address")}>{t.edit}</button></div>
                <div><span>{t.benefit}</span><strong>{data.paymentStatus === "previous" ? t.previous : data.paymentStatus === "never" ? t.never : t.paymentUnknown}</strong><button onClick={() => setScreen("payment")}>{t.edit}</button></div>
                <div><span>{t.date}</span><label><input type="date" value={data.documentDate} onChange={(event) => setField("documentDate", event.target.value)} /></label></div>
              </div>
              <p className="case-alert amber">{t.warning20}</p>
              <button type="button" className="case-primary" onClick={() => { setScreen("documents"); window.scrollTo({ top: 0 }); }}>{t.generate}<span aria-hidden="true">→</span></button>
            </div>
          )}

          {screen === "documents" && (
            <div className="case-complete">
              <p className="navigator-eyebrow">✓ {t.status}</p><h1>{t.documentsTitle}</h1><p className="case-lead">{t.documentsLead}</p>
              <LegalAssuranceNotice policyId="payments" />
              <div className="case-complete-actions"><button type="button" className="case-primary" onClick={() => window.print()}>{t.print}<span aria-hidden="true">↗</span></button><button type="button" className="case-secondary" onClick={goBack}>← {t.back}</button></div>
              <SaveCaseResult moduleType="payments" title={t.saveTitle} summary={resultSummary} result={{ answers: data, generated: ["address_notification", socialLetterKind] }} />
              <div className="case-final-grid"><section><h2>{t.checklist}</h2><ol><li>{t.checkOne}</li><li>{t.checkTwo}</li><li>{t.checkThree}</li><li>{t.checkFour}</li></ol></section><section className="case-warning-final"><h2>{t.reviewLabel}</h2><p>{t.verifyHuman}</p>{data.paymentStatus === "never" && <p>{t.neverNote}</p>}</section></div>
              <button type="button" className="case-reset" onClick={restart}>{t.restart}</button>
            </div>
          )}
        </section>
      </div>

      {screen === "documents" && (
        <div className="generated-documents">
          <article className="official-letter">
            <div className="letter-sender"><strong>{data.firstName} {data.lastName}</strong><span>{fullAddress(data)}</span><span>{identifierLine(data)}</span>{data.phone && <span>{d.phonePrefix} {data.phone}</span>}{data.email && <span>{data.email}</span>}</div>
            <div className="letter-place-date">{data.city}, {formatPolishDate(data.documentDate)}</div>
            <div className="letter-recipient"><strong>{d.authority}</strong><span>{d.asylumDepartment}</span><span>{d.street}</span><span>{d.postalCity}</span></div>
            <h2>{d.addressTitle}</h2>
            <p>{formatMessage(d.moved, { date: formatPolishDate(data.moveDate) })}</p>
            <p className="letter-address">{fullAddress(data)}</p>
            {data.oldAddress && <p>{formatMessage(d.oldAddress, { address: data.oldAddress })}</p>}
            <p>{d.asylumBody}</p>
            <p>{formatMessage(d.identification, { name: `${data.firstName} ${data.lastName}`, birthDate: formatPolishDate(data.birthDate), nationality: data.nationality, identifier: identifierLine(data) })}</p>
            <div className="letter-signature"><span>............................................................</span><small>{d.signature}</small></div>
            <p className="letter-attachments">{d.asylumAttachments}</p>
          </article>

          <article className="official-letter">
            <div className="letter-sender"><strong>{data.firstName} {data.lastName}</strong><span>{fullAddress(data)}</span><span>{identifierLine(data)}</span>{data.phone && <span>{d.phonePrefix} {data.phone}</span>}{data.email && <span>{data.email}</span>}</div>
            <div className="letter-place-date">{data.city}, {formatPolishDate(data.documentDate)}</div>
            <div className="letter-recipient"><strong>{d.authority}</strong><span>{d.socialDepartment}</span><span>{d.street}</span><span>{d.postalCity}</span></div>
            <h2>{d.socialTitles[socialLetterKind]}</h2>
            <p>{formatMessage(d.moved, { date: formatPolishDate(data.moveDate) })}</p><p className="letter-address">{fullAddress(data)}</p>
            {data.oldAddress && <p>{formatMessage(d.oldAddress, { address: data.oldAddress })}</p>}
            <p>{d.socialBody}</p>
            {socialLetterKind === "arrears" && <p>{formatMessage(d.arrearsBody, { since: data.missingSince ? formatMessage(d.arrearsSince, { month: formatPolishMonth(data.missingSince) }) : "" })}</p>}
            {socialLetterKind === "verification" && <p>{d.verificationBody}</p>}
            <p>{formatMessage(d.identification, { name: `${data.firstName} ${data.lastName}`, birthDate: formatPolishDate(data.birthDate), nationality: data.nationality, identifier: identifierLine(data) })}</p>
            <div className="letter-signature"><span>............................................................</span><small>{d.signature}</small></div>
            <p className="letter-attachments">{d.socialAttachments}</p>
          </article>

          <article className="sending-instruction">
            <h2>{d.sendingTitle}</h2>
            <ol>{d.sendingSteps.map((item) => <li key={item}>{item}</li>)}</ol>
            <p>{d.deadlineNote}</p>
            {data.canReceiveMail === "no" && <p><strong>{d.warning}</strong> {d.unsafeAddressWarning}</p>}
            {data.paymentStatus === "never" && <p><strong>{d.warning}</strong> {d.firstApplicationWarning}</p>}
          </article>
        </div>
      )}
    </main>
  );
}
