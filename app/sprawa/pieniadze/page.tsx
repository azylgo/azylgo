"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import SaveCaseResult from "../../components/SaveCaseResult";

type Language = "pl" | "en" | "ru";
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

const copy = {
  pl: {
    status: "AzylGo v1.11 · dokumenty",
    home: "Navigator",
    privacy: "Dane nie opuszczają tej strony",
    privacyText: "Nie zapisujemy ani nie wysyłamy wpisanych danych. Znikną po zamknięciu lub odświeżeniu strony.",
    startEyebrow: "PIERWSZY PRAKTYCZNY MODUŁ",
    startTitle: "Zmień adres i wyjaśnij brak wypłaty.",
    startLead: "Odpowiesz na pytania, a AzylGo przygotuje po polsku dwa pisma: do postępowania uchodźczego oraz do pomocy socjalnej.",
    forWho: "Moduł jest przeznaczony dla osoby w procedurze ochrony międzynarodowej, mieszkającej poza ośrodkiem.",
    creates: "Co powstanie",
    docOne: "Zawiadomienie o aktualnym adresie do korespondencji",
    docTwo: "Pismo o adresie świadczeń i ewentualnej zaległości",
    start: "Przygotuj dokumenty",
    source: "Sprawdzone na podstawie aktualnych informacji UdSC",
    step: "Krok",
    of: "z",
    back: "Wstecz",
    next: "Dalej",
    identityTitle: "Dane osoby, której dotyczy sprawa",
    identityLead: "Wpisz dane dokładnie tak, jak widnieją w TZTC lub innym dokumencie z procedury.",
    firstName: "Imię / imiona",
    lastName: "Nazwisko",
    birthDate: "Data urodzenia",
    nationality: "Obywatelstwo",
    tztc: "Numer TZTC",
    caseNumber: "Numer sprawy (np. DPU...)",
    oneNumber: "Podaj przynajmniej numer TZTC albo numer sprawy.",
    required: "Uzupełnij wymagane pola.",
    addressTitle: "Nowy adres zamieszkania",
    addressLead: "To na ten adres Urząd ma kierować korespondencję oraz — jeżeli dotyczy — świadczenia.",
    moveDate: "Od kiedy mieszkasz pod nowym adresem?",
    oldAddress: "Poprzedni adres (jeżeli pamiętasz)",
    street: "Ulica",
    building: "Numer domu",
    apartment: "Numer lokalu (opcjonalnie)",
    postalCode: "Kod pocztowy",
    city: "Miejscowość",
    canReceiveMail: "Czy możesz bezpiecznie odbierać tam listy?",
    yes: "Tak",
    no: "Nie",
    unknown: "Nie wiem",
    unsafeMail: "Jeżeli nie możesz odbierać poczty, potrzebny jest inny adres do korespondencji lub pełnomocnik. Dokument nadal można przygotować, ale nie wysyłaj go bez sprawdzenia.",
    paymentTitle: "Co stało się ze świadczeniem?",
    paymentLead: "Te odpowiedzi zdecydują, czy drugie pismo ma zawierać wniosek o wypłatę zaległości.",
    paymentStatus: "Czy wcześniej otrzymywałeś(-aś) świadczenie poza ośrodkiem?",
    previous: "Tak, wcześniej przychodziło",
    never: "Nie, nigdy",
    paymentUnknown: "Nie wiem / ktoś inny załatwiał sprawę",
    lastPayment: "Za jaki miesiąc otrzymałeś(-aś) ostatnią wypłatę?",
    missingSince: "Od którego miesiąca brakuje wypłaty?",
    socialAddressReported: "Czy nowy adres zgłoszono już do Departamentu Pomocy Socjalnej?",
    requestArrears: "Czy chcesz poprosić o ustalenie przyczyny i wypłatę zaległości?",
    phone: "Telefon (opcjonalnie)",
    email: "E-mail (opcjonalnie)",
    neverNote: "To pismo nie zastępuje pierwszego wniosku o przyznanie pomocy socjalnej. Jeżeli nigdy go nie składałeś(-aś), AzylGo zaznaczy to w instrukcji.",
    reviewTitle: "Sprawdź wszystko przed wygenerowaniem",
    reviewLead: "Pisma będą po polsku. Wróć do odpowiedniego kroku, jeżeli coś trzeba poprawić.",
    person: "Osoba",
    identifiers: "Identyfikatory sprawy",
    newAddress: "Nowy adres",
    benefit: "Świadczenie",
    date: "Data pisma",
    edit: "Popraw",
    generate: "Wygeneruj pisma",
    documentsTitle: "Dokumenty są gotowe do sprawdzenia i podpisu",
    documentsLead: "Wydrukuj je albo wybierz w oknie drukowania „Zapisz jako PDF”. Dane nadal pozostają tylko w tej karcie przeglądarki.",
    print: "Drukuj / zapisz PDF",
    restart: "Wyczyść i zacznij od nowa",
    checklist: "Przed wysłaniem",
    checkOne: "Przeczytaj oba pisma i sprawdź każdą daną.",
    checkTwo: "Podpisz każde pismo odręcznie.",
    checkThree: "Dołącz kopię TZTC i zdjęcia istotnej korespondencji.",
    checkFour: "Zachowaj kopię oraz dowód nadania.",
    warning20: "Dla świadczeń zgłoś nowy adres możliwie szybko. UdSC wskazuje 20. dzień miesiąca jako ważną granicę dla wysyłki na nowy adres.",
    verifyHuman: "To wersja alpha. W sprawie skomplikowanej lub gdy nie możesz odbierać poczty, pokaż pakiet prawnikowi albo organizacji przed wysłaniem.",
  },
  en: {
    status: "Document generator alpha", home: "Navigator", privacy: "Your data never leaves this page", privacyText: "We do not save or send what you enter. It disappears when you close or refresh the page.",
    startEyebrow: "FIRST PRACTICAL MODULE", startTitle: "Change your address and explain a missing payment.", startLead: "Answer the questions and AzylGo will prepare two Polish letters: one for the asylum procedure and one for social assistance.", forWho: "This module is for a person in the international protection procedure who lives outside a reception centre.", creates: "What you will get", docOne: "Current correspondence address notification", docTwo: "Letter about the payment address and possible arrears", start: "Prepare documents", source: "Checked against current Office for Foreigners information",
    step: "Step", of: "of", back: "Back", next: "Next", identityTitle: "Details of the person concerned", identityLead: "Enter the details exactly as they appear in the TZTC or another procedure document.", firstName: "First name(s)", lastName: "Last name", birthDate: "Date of birth", nationality: "Nationality", tztc: "TZTC number", caseNumber: "Case number (for example DPU...)", oneNumber: "Provide at least a TZTC number or a case number.", required: "Complete the required fields.",
    addressTitle: "New residential address", addressLead: "The Office should send correspondence and, where applicable, payments to this address.", moveDate: "Since when have you lived at the new address?", oldAddress: "Previous address (if known)", street: "Street", building: "Building number", apartment: "Apartment (optional)", postalCode: "Postal code", city: "City", canReceiveMail: "Can you safely receive letters there?", yes: "Yes", no: "No", unknown: "I do not know", unsafeMail: "If you cannot receive mail, you need another correspondence address or a representative. You can still prepare the document, but do not send it without review.",
    paymentTitle: "What happened to the payment?", paymentLead: "These answers decide whether the second letter should request payment of arrears.", paymentStatus: "Have you received outside-centre assistance before?", previous: "Yes, it arrived before", never: "No, never", paymentUnknown: "I do not know / someone else handled it", lastPayment: "For which month did you receive the last payment?", missingSince: "From which month is the payment missing?", socialAddressReported: "Was the new address already reported to the Social Assistance Department?", requestArrears: "Do you want to ask for the cause and payment of arrears?", phone: "Phone (optional)", email: "Email (optional)", neverNote: "This letter does not replace the first application for social assistance. If you never submitted it, AzylGo will flag that in the instructions.",
    reviewTitle: "Check everything before generating", reviewLead: "The letters will be in Polish. Return to the relevant step if anything needs correction.", person: "Person", identifiers: "Case identifiers", newAddress: "New address", benefit: "Payment", date: "Letter date", edit: "Edit", generate: "Generate letters", documentsTitle: "The documents are ready for review and signature", documentsLead: "Print them or choose “Save as PDF” in the print window. Your data still stays only in this browser tab.", print: "Print / save PDF", restart: "Clear and start again", checklist: "Before sending", checkOne: "Read both letters and verify every detail.", checkTwo: "Sign each letter by hand.", checkThree: "Attach a TZTC copy and relevant correspondence.", checkFour: "Keep a copy and proof of posting.", warning20: "Report the new payment address as soon as possible. The Office identifies the 20th day of the month as important for sending the payment to the new address.", verifyHuman: "This is an alpha version. In a complicated case, or if you cannot receive mail, show the package to a lawyer or organisation before sending it.",
  },
  ru: {
    status: "Генератор документов alpha", home: "Навигатор", privacy: "Данные не покидают эту страницу", privacyText: "Мы не сохраняем и не отправляем введённые данные. Они исчезнут после закрытия или обновления страницы.",
    startEyebrow: "ПЕРВЫЙ ПРАКТИЧЕСКИЙ МОДУЛЬ", startTitle: "Сообщите новый адрес и выясните причину отсутствия выплаты.", startLead: "Ответьте на вопросы, и AzylGo подготовит два письма на польском: для процедуры защиты и для социальной помощи.", forWho: "Модуль предназначен для человека в процедуре международной защиты, проживающего вне открытого центра.", creates: "Что будет подготовлено", docOne: "Уведомление об актуальном адресе для корреспонденции", docTwo: "Письмо об адресе выплаты и возможной задолженности", start: "Подготовить документы", source: "Проверено по актуальной информации Управления по делам иностранцев",
    step: "Шаг", of: "из", back: "Назад", next: "Далее", identityTitle: "Данные человека, которого касается дело", identityLead: "Введите данные точно так, как они указаны в TZTC или другом документе из процедуры.", firstName: "Имя / имена", lastName: "Фамилия", birthDate: "Дата рождения", nationality: "Гражданство", tztc: "Номер TZTC", caseNumber: "Номер дела (например DPU...)", oneNumber: "Укажите хотя бы номер TZTC или номер дела.", required: "Заполните обязательные поля.",
    addressTitle: "Новый адрес проживания", addressLead: "На этот адрес Управление должно отправлять корреспонденцию и, если применимо, выплаты.", moveDate: "С какого дня вы живёте по новому адресу?", oldAddress: "Предыдущий адрес (если помните)", street: "Улица", building: "Номер дома", apartment: "Номер квартиры (необязательно)", postalCode: "Почтовый индекс", city: "Город", canReceiveMail: "Вы можете безопасно получать там письма?", yes: "Да", no: "Нет", unknown: "Не знаю", unsafeMail: "Если вы не можете получать почту, нужен другой адрес для корреспонденции или представитель. Документ можно подготовить, но не отправляйте его без проверки.",
    paymentTitle: "Что произошло с выплатой?", paymentLead: "От этих ответов зависит, будет ли второе письмо содержать просьбу о выплате задолженности.", paymentStatus: "Вы раньше получали помощь для проживания вне центра?", previous: "Да, раньше приходила", never: "Нет, никогда", paymentUnknown: "Не знаю / вопросом занимался другой человек", lastPayment: "За какой месяц была последняя выплата?", missingSince: "С какого месяца нет выплаты?", socialAddressReported: "Новый адрес уже сообщали в Департамент социальной помощи?", requestArrears: "Вы хотите попросить установить причину и выплатить задолженность?", phone: "Телефон (необязательно)", email: "E-mail (необязательно)", neverNote: "Это письмо не заменяет первое заявление о предоставлении социальной помощи. Если вы его никогда не подавали, AzylGo укажет это в инструкции.",
    reviewTitle: "Проверьте всё перед созданием документов", reviewLead: "Письма будут на польском. Вернитесь к нужному шагу, если что-то необходимо исправить.", person: "Человек", identifiers: "Идентификаторы дела", newAddress: "Новый адрес", benefit: "Выплата", date: "Дата письма", edit: "Исправить", generate: "Создать письма", documentsTitle: "Документы готовы к проверке и подписи", documentsLead: "Распечатайте их или выберите «Сохранить как PDF» в окне печати. Данные по-прежнему остаются только в этой вкладке.", print: "Печать / сохранить PDF", restart: "Очистить и начать заново", checklist: "Перед отправкой", checkOne: "Прочитайте оба письма и проверьте все данные.", checkTwo: "Подпишите каждое письмо от руки.", checkThree: "Приложите копию TZTC и важную корреспонденцию.", checkFour: "Сохраните копию и подтверждение отправки.", warning20: "Сообщите новый адрес для выплат как можно скорее. Управление указывает 20-е число месяца как важную границу для отправки выплаты на новый адрес.", verifyHuman: "Это alpha-версия. В сложном деле или если вы не можете получать почту покажите пакет юристу или организации до отправки.",
  },
} satisfies Record<Language, Record<string, string>>;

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
  const language: Language = "pl";
  const [screen, setScreen] = useState<Screen>("start");
  const [data, setData] = useState<CaseData>(initialData);
  const [error, setError] = useState("");
  const t = copy[language];

  const stepNumber = order.indexOf(screen) + 1;
  const progress = stepNumber > 0 ? (stepNumber / order.length) * 100 : 0;
  const socialLetterKind = useMemo(() => {
    if (data.paymentStatus === "never") return "verification";
    if (data.requestArrears !== "no") return "arrears";
    return "address";
  }, [data.paymentStatus, data.requestArrears]);
  const resultSummary = `Przygotowano zawiadomienie o adresie: ${fullAddress(data)}. Świadczenie: ${data.paymentStatus || "nieustalone"}. Adres dla świadczeń zgłoszony: ${data.socialAddressReported || "nieustalone"}. Wniosek o zaległość: ${data.requestArrears || "nieustalone"}.`;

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
    <main className="case-page">
      <header className="navigator-header case-header no-print">
        <Link href="/" className="navigator-brand" aria-label="AzylGo"><img src="/azylgo-logo.svg" alt="AzylGo" /></Link>
        <div className="navigator-header-meta">
          <span>{t.status}</span>
          <span className="language-static">PL</span>
        </div>
      </header>

      <div className="case-layout no-print">
        <aside className="case-side">
          <Link href="/navigator?issue=money" className="navigator-home-link"><span aria-hidden="true">←</span> {t.home}</Link>
          <div className="navigator-privacy case-privacy"><span aria-hidden="true">✓</span><div><strong>{t.privacy}</strong><p>{t.privacyText}</p></div></div>
          <a className="case-source" href="https://www.gov.pl/web/udsc/pomoc-socjalna3" target="_blank" rel="noreferrer">{t.source} ↗</a>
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
              <div className="case-complete-actions"><button type="button" className="case-primary" onClick={() => window.print()}>{t.print}<span aria-hidden="true">↗</span></button><button type="button" className="case-secondary" onClick={goBack}>← {t.back}</button></div>
              <SaveCaseResult moduleType="payments" title="Pisma o adresie i świadczeniu" summary={resultSummary} result={{ answers: data, generated: ["address_notification", socialLetterKind] }} />
              <div className="case-final-grid"><section><h2>{t.checklist}</h2><ol><li>{t.checkOne}</li><li>{t.checkTwo}</li><li>{t.checkThree}</li><li>{t.checkFour}</li></ol></section><section className="case-warning-final"><h2>Alpha</h2><p>{t.verifyHuman}</p>{data.paymentStatus === "never" && <p>{t.neverNote}</p>}</section></div>
              <button type="button" className="case-reset" onClick={restart}>{t.restart}</button>
            </div>
          )}
        </section>
      </div>

      {screen === "documents" && (
        <div className="generated-documents">
          <article className="official-letter">
            <div className="letter-sender"><strong>{data.firstName} {data.lastName}</strong><span>{fullAddress(data)}</span><span>{identifierLine(data)}</span>{data.phone && <span>tel. {data.phone}</span>}{data.email && <span>{data.email}</span>}</div>
            <div className="letter-place-date">{data.city}, {formatPolishDate(data.documentDate)}</div>
            <div className="letter-recipient"><strong>Szef Urzędu do Spraw Cudzoziemców</strong><span>Departament Postępowań Uchodźczych</span><span>ul. Taborowa 33</span><span>02-699 Warszawa</span></div>
            <h2>Zawiadomienie o zmianie adresu zamieszkania i adresu do korespondencji</h2>
            <p>Niniejszym zawiadamiam, że od dnia {formatPolishDate(data.moveDate)} mieszkam pod następującym adresem:</p>
            <p className="letter-address">{fullAddress(data)}</p>
            {data.oldAddress && <p>Poprzedni adres: {data.oldAddress}.</p>}
            <p>Proszę o odnotowanie powyższej zmiany w postępowaniu dotyczącym udzielenia mi ochrony międzynarodowej oraz o kierowanie wszelkiej dalszej korespondencji na wskazany aktualny adres.</p>
            <p>Dane identyfikacyjne: {data.firstName} {data.lastName}, ur. {formatPolishDate(data.birthDate)}, obywatelstwo: {data.nationality}; {identifierLine(data)}.</p>
            <div className="letter-signature"><span>............................................................</span><small>czytelny podpis</small></div>
            <p className="letter-attachments">Załącznik: kopia dokumentu TZTC / dokumentu z postępowania.</p>
          </article>

          <article className="official-letter">
            <div className="letter-sender"><strong>{data.firstName} {data.lastName}</strong><span>{fullAddress(data)}</span><span>{identifierLine(data)}</span>{data.phone && <span>tel. {data.phone}</span>}{data.email && <span>{data.email}</span>}</div>
            <div className="letter-place-date">{data.city}, {formatPolishDate(data.documentDate)}</div>
            <div className="letter-recipient"><strong>Szef Urzędu do Spraw Cudzoziemców</strong><span>Departament Pomocy Socjalnej</span><span>ul. Taborowa 33</span><span>02-699 Warszawa</span></div>
            <h2>{socialLetterKind === "arrears" ? "Zawiadomienie o zmianie adresu oraz wniosek o ustalenie przyczyny braku wypłaty świadczeń" : socialLetterKind === "verification" ? "Zawiadomienie o aktualnym adresie oraz prośba o weryfikację pomocy socjalnej" : "Zawiadomienie o zmianie adresu dla celów pomocy socjalnej"}</h2>
            <p>Niniejszym informuję, że od dnia {formatPolishDate(data.moveDate)} mieszkam pod adresem:</p><p className="letter-address">{fullAddress(data)}</p>
            {data.oldAddress && <p>Poprzedni adres: {data.oldAddress}.</p>}
            <p>Proszę o odnotowanie aktualnego adresu oraz kierowanie na niego korespondencji i należnych mi świadczeń pieniężnych na pokrycie we własnym zakresie kosztów pobytu na terytorium Rzeczypospolitej Polskiej.</p>
            {socialLetterKind === "arrears" && <p>Jednocześnie wnoszę o ustalenie przyczyny braku wypłaty świadczeń{data.missingSince ? ` od ${formatPolishMonth(data.missingSince)}` : ""} oraz o wypłatę wszystkich należnych zaległych świadczeń na wskazany wyżej aktualny adres.</p>}
            {socialLetterKind === "verification" && <p>Proszę również o weryfikację, czy zostałem(-am) objęty(-a) pomocą socjalną w postaci świadczenia pieniężnego poza ośrodkiem, oraz o pisemną informację, jakie czynności lub dokumenty są jeszcze wymagane.</p>}
            <p>Dane identyfikacyjne: {data.firstName} {data.lastName}, ur. {formatPolishDate(data.birthDate)}, obywatelstwo: {data.nationality}; {identifierLine(data)}.</p>
            <div className="letter-signature"><span>............................................................</span><small>czytelny podpis</small></div>
            <p className="letter-attachments">Załączniki: kopia dokumentu TZTC / dokumentu z postępowania; kopie istotnej korespondencji (jeżeli są dostępne).</p>
          </article>

          <article className="sending-instruction">
            <h2>Instrukcja wysyłki</h2>
            <ol><li>Sprawdź dane i podpisz oba pisma.</li><li>Dołącz kopię TZTC. Nie wysyłaj jedynego oryginału dokumentu.</li><li>Wyślij oba pisma listem poleconym na adres: Urząd do Spraw Cudzoziemców, ul. Taborowa 33, 02-699 Warszawa.</li><li>Zachowaj kopie pism i potwierdzenie nadania.</li></ol>
            <p>Informacja UdSC: zmianę adresu dotyczącą świadczeń należy zgłosić możliwie szybko, do 20. dnia miesiąca, aby zwiększyć szansę wysyłki na nowy adres. Jeżeli pismo składane jest później, sprawdzaj również poprzedni adres.</p>
            {data.canReceiveMail === "no" && <p><strong>Uwaga:</strong> wskazałeś(-aś), że nie możesz bezpiecznie odbierać poczty pod nowym adresem. Przed wysłaniem skonsultuj adres do korespondencji z prawnikiem lub zaufaną organizacją.</p>}
            {data.paymentStatus === "never" && <p><strong>Uwaga:</strong> prośba o weryfikację nie zastępuje pierwszego wniosku o przyznanie pomocy socjalnej. Ustal z ośrodkiem recepcyjnym lub organizacją, czy trzeba złożyć osobny wniosek.</p>}
          </article>
        </div>
      )}
    </main>
  );
}
