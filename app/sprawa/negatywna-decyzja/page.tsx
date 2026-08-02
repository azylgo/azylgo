"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import SaveCaseResult from "../../components/SaveCaseResult";

type Language = "pl" | "en" | "ru";
type Screen = "start" | "identity" | "decision" | "completeness" | "story" | "result";

type DecisionData = {
  firstName: string;
  lastName: string;
  birthDate: string;
  nationality: string;
  tztc: string;
  caseNumber: string;
  address: string;
  phone: string;
  email: string;
  authority: "udsc" | "rada" | "sg" | "court" | "other" | "unknown" | "";
  documentType: "decision" | "order" | "letter" | "unknown" | "";
  outcome: "refusal" | "discontinuance" | "inadmissible" | "dublin" | "other" | "unknown" | "";
  decisionDate: string;
  deliveryDate: string;
  deliveryMethod: "post" | "person" | "centre" | "representative" | "awizo" | "unknown" | "";
  deadlineKind: "5" | "14" | "other" | "unknown" | "";
  otherDays: string;
  obvious: "yes" | "no" | "unknown" | "";
  allPages: "yes" | "no" | "unknown" | "";
  instruction: "yes" | "no" | "unknown" | "";
  envelope: "yes" | "no" | "na" | "unknown" | "";
  attachments: "yes" | "no" | "unknown" | "";
  detention: "yes" | "no" | "";
  removal: "yes" | "no" | "unknown" | "";
  removalDate: string;
  lawyer: "yes" | "no" | "";
  safeMail: "yes" | "no" | "unknown" | "";
  emergency: "yes" | "no" | "";
  understood: "yes" | "partly" | "no" | "unknown" | "";
  interpreterProblems: "yes" | "no" | "unknown" | "";
  transcriptErrors: "yes" | "no" | "unknown" | "";
  newFacts: "yes" | "no" | "unknown" | "";
  newEvidence: "yes" | "no" | "unknown" | "";
  returnRisk: string;
  decisionErrors: string;
  newFactsDetails: string;
  evidenceList: string;
};

const copy = {
  pl: {
    status: "AzylGo v1.11 · pilna decyzja", home: "Navigator", privacy: "Dane nie opuszczają tej strony", privacyText: "Nie zapisujemy ani nie wysyłamy odpowiedzi. Znikną po zamknięciu lub odświeżeniu strony.",
    source: "Aktualne zasady odwołania — gov.pl", startEyebrow: "PILNY MODUŁ", startTitle: "Negatywna decyzja. Termin może już biec.", startLead: "Najpierw ustalimy doręczenie, kompletność dokumentu i pilne ryzyka. Potem powstanie pakiet dla prawnika oraz — gdy dane na to pozwalają — awaryjny projekt odwołania po polsku.",
    limitation: "Moduł służy głównie do pierwszej decyzji Szefa Urzędu do Spraw Cudzoziemców. Nie zastępuje prawnika i nie gwarantuje prawidłowego obliczenia terminu.", creates: "Co powstanie", outputOne: "Wstępny alarm terminu i lista braków", outputTwo: "Uporządkowany pakiet dla prawnika", outputThree: "Awaryjny projekt odwołania — tylko do pilnego sprawdzenia", start: "Sprawdź decyzję", step: "Krok", of: "z", back: "Wstecz", next: "Dalej", required: "Uzupełnij wymagane odpowiedzi.",
    identityTitle: "Dane osoby i sprawy", identityLead: "Przepisz je z TZTC lub decyzji. Wystarczy jeden numer identyfikacyjny.", firstName: "Imię / imiona", lastName: "Nazwisko", birthDate: "Data urodzenia", nationality: "Obywatelstwo", tztc: "Numer TZTC", caseNumber: "Numer sprawy / sygnatura", oneNumber: "Podaj numer TZTC albo numer sprawy.", address: "Aktualny adres (opcjonalnie)", phone: "Telefon (opcjonalnie)", email: "E-mail (opcjonalnie)",
    decisionTitle: "Co dokładnie doręczono?", decisionLead: "Nie zgaduj. Odpowiedzi powinny wynikać z pierwszej strony i pouczenia na końcu dokumentu.", authority: "Jaki organ wydał dokument?", documentType: "Jaki to rodzaj dokumentu?", outcome: "Czego dotyczy rozstrzygnięcie?", decisionDate: "Data wydania dokumentu", deliveryDate: "Data faktycznego odbioru (jeżeli znana)", deliveryMethod: "Jak dokument został doręczony?", deadlineKind: "Ile dni na odwołanie wskazuje pouczenie?", otherDays: "Inna liczba dni", obvious: "Czy decyzja mówi o oczywistej bezzasadności / trybie przyspieszonym?",
    udsc: "Szef Urzędu do Spraw Cudzoziemców", rada: "Rada do Spraw Uchodźców", sg: "Straż Graniczna", court: "Sąd", other: "Inny organ", unknown: "Nie wiem", decision: "Decyzja", order: "Postanowienie", letter: "Pismo / wezwanie", refusal: "Odmowa statusu uchodźcy i ochrony uzupełniającej", discontinuance: "Umorzenie postępowania", inadmissible: "Wniosek uznany za niedopuszczalny", dublin: "Przekazanie do innego państwa (Dublin)", otherOutcome: "Inne rozstrzygnięcie", post: "List / przesyłka pocztowa", person: "Osobiście", centre: "W ośrodku lub detencji", representative: "Pełnomocnikowi", awizo: "Awizo / przesyłka nieodebrana", five: "5 dni", fourteen: "14 dni", otherDeadline: "Inny termin", noInstructionGuess: "Nie wiem / nie mam pouczenia", yes: "Tak", no: "Nie", notApplicable: "Nie dotyczy",
    completenessTitle: "Czy dokument jest kompletny i czy istnieje pilne ryzyko?", completenessLead: "Brak jednej strony lub koperty może zmienić ocenę sytuacji.", allPages: "Czy masz wszystkie strony dokumentu?", instruction: "Czy masz pouczenie o odwołaniu?", envelope: "Czy masz kopertę lub dowód doręczenia?", attachments: "Czy masz wszystkie załączniki?", detention: "Czy osoba jest teraz w detencji?", removal: "Czy jest zaplanowana deportacja / przekazanie / wyjazd?", removalDate: "Znana data deportacji lub przekazania", lawyer: "Czy sprawę ma już prawnik lub organizacja?", safeMail: "Czy można bezpiecznie odbierać korespondencję?", emergency: "Czy istnieje teraz zagrożenie życia, samouszkodzenia albo pilna potrzeba lekarza?", emergencyCall: "Natychmiast poinformuj personel lub zadzwoń pod 112. Poproś o zarejestrowanie zgłoszenia. Ten formularz nie zapewnia pomocy ratunkowej.",
    storyTitle: "Co prawnik musi sprawdzić w historii?", storyLead: "Krótko zapisz najważniejsze punkty. Szczegółowe, bezpieczne interview powinien przeprowadzić prawnik.", understood: "Czy osoba rozumiała pytania podczas interview?", partly: "Częściowo", interpreterProblems: "Czy były problemy z tłumaczem?", transcriptErrors: "Czy protokół zawiera błędy lub pomija ważne odpowiedzi?", newFacts: "Czy po interview wydarzyło się coś nowego?", newEvidence: "Czy pojawiły się nowe dowody?", returnRisk: "Co konkretnie grozi osobie po powrocie?", decisionErrors: "Co urząd źle zrozumiał, pominął lub uznał za niewiarygodne?", newFactsDetails: "Nowe fakty i wyjaśnienie ewentualnych sprzeczności", evidenceList: "Lista dowodów, świadków i dokumentów", optional: "Możesz zostawić puste, jeżeli nie wiesz.", analyse: "Przygotuj pilny plan", resultTitle: "Pilny plan jest gotowy", resultLead: "To triage, a nie porada prawna. Przekaż pakiet prawnikowi lub punktowi nieodpłatnej pomocy prawnej jak najszybciej.",
    deadline: "Wstępny termin", daysLeft: "dni pozostało", dueToday: "termin może upływać dzisiaj", likelyLate: "termin może już być przekroczony", noCalculation: "Nie można bezpiecznie obliczyć terminu", verifyDeadline: "Sprawdź pouczenie, wszystkie strony i dowód doręczenia z prawnikiem. Obliczenie nie uwzględnia szczególnych zasad fikcji doręczenia ani błędów w pouczeniu.", ambiguousDelivery: "Awizo, brak daty lub doręczenie pełnomocnikowi wymaga osobnej weryfikacji. System celowo nie podaje wtedy daty końcowej.", deadlineRule: "System pomija dzień doręczenia i przesuwa koniec z soboty lub ustawowego święta na następny dzień roboczy.", restoration: "Jeżeli termin minął bez winy osoby, prawnik powinien pilnie sprawdzić możliwość wniosku o przywrócenie terminu. Taki wniosek ma własny krótki termin.", missingTitle: "Braki do uzupełnienia", actionsTitle: "Zrób teraz", lawyerPack: "Pakiet dla prawnika", draftTitle: "Awaryjny projekt odwołania", draftUnavailable: "Projekt odwołania nie został wygenerowany, ponieważ organ, rodzaj dokumentu, numer sprawy, data decyzji albo termin z pouczenia wymagają uzupełnienia. Pakiet dla prawnika nadal jest gotowy.", print: "Drukuj / zapisz PDF", restart: "Wyczyść i zacznij od nowa", freeHelp: "Sprawdź bezpłatną pomoc prawną UdSC", officialAppeal: "Sprawdź zasady odwołania w Radzie", lawyerWarning: "Projekt nie jest pełnym odwołaniem. Musi zostać pilnie sprawdzony, uzupełniony, podpisany i wysłany we właściwym terminie.",
  },
  en: {
    status: "Urgent decision · alpha", home: "Navigator", privacy: "Your data never leaves this page", privacyText: "We do not save or send your answers. They disappear when you close or refresh the page.",
    source: "Current appeal rules — gov.pl", startEyebrow: "URGENT MODULE", startTitle: "Negative decision. A deadline may already be running.", startLead: "We will first check delivery, document completeness and urgent risks. You will then get a lawyer handoff and, where the data allows it, an emergency Polish appeal draft.", limitation: "This module is mainly for a first decision by the Head of the Office for Foreigners. It does not replace a lawyer or guarantee a deadline calculation.", creates: "What you will get", outputOne: "Provisional deadline warning and missing-items list", outputTwo: "Structured lawyer handoff", outputThree: "Emergency appeal draft — for urgent review only", start: "Check the decision", step: "Step", of: "of", back: "Back", next: "Next", required: "Complete the required answers.",
    identityTitle: "Person and case details", identityLead: "Copy these from the TZTC or decision. One case identifier is enough.", firstName: "First name(s)", lastName: "Last name", birthDate: "Date of birth", nationality: "Nationality", tztc: "TZTC number", caseNumber: "Case number / reference", oneNumber: "Provide a TZTC or case number.", address: "Current address (optional)", phone: "Phone (optional)", email: "Email (optional)",
    decisionTitle: "What exactly was delivered?", decisionLead: "Do not guess. Use the first page and the appeal instruction at the end.", authority: "Which authority issued it?", documentType: "What kind of document is it?", outcome: "What is the result?", decisionDate: "Document date", deliveryDate: "Actual receipt date (if known)", deliveryMethod: "How was it delivered?", deadlineKind: "How many appeal days does the instruction state?", otherDays: "Other number of days", obvious: "Does it mention manifestly unfounded / accelerated procedure?",
    udsc: "Head of the Office for Foreigners", rada: "Refugee Board", sg: "Border Guard", court: "Court", other: "Other authority", unknown: "I do not know", decision: "Decision", order: "Order", letter: "Letter / request", refusal: "Refusal of refugee status and subsidiary protection", discontinuance: "Discontinuance", inadmissible: "Application found inadmissible", dublin: "Transfer to another state (Dublin)", otherOutcome: "Other result", post: "Postal delivery", person: "In person", centre: "At a centre or in detention", representative: "To a representative", awizo: "Delivery notice / uncollected post", five: "5 days", fourteen: "14 days", otherDeadline: "Other deadline", noInstructionGuess: "I do not know / no instruction", yes: "Yes", no: "No", notApplicable: "Not applicable",
    completenessTitle: "Is the document complete and is there an urgent risk?", completenessLead: "One missing page or envelope can change the assessment.", allPages: "Do you have every page?", instruction: "Do you have the appeal instruction?", envelope: "Do you have the envelope or proof of delivery?", attachments: "Do you have all attachments?", detention: "Is the person currently detained?", removal: "Is removal, transfer or departure scheduled?", removalDate: "Known removal or transfer date", lawyer: "Is a lawyer or organisation already handling the case?", safeMail: "Can official mail be received safely?", emergency: "Is there an immediate danger to life, self-harm risk or urgent medical need?", emergencyCall: "Tell staff immediately or call 112. Ask for the report to be registered. This form cannot provide emergency help.",
    storyTitle: "What must a lawyer check in the story?", storyLead: "Record the key points briefly. A lawyer should conduct a detailed and safe interview.", understood: "Did the person understand the interview questions?", partly: "Partly", interpreterProblems: "Were there interpreter problems?", transcriptErrors: "Does the interview record contain errors or omissions?", newFacts: "Did anything new happen after the interview?", newEvidence: "Is there new evidence?", returnRisk: "What exactly threatens the person on return?", decisionErrors: "What did the authority misunderstand, omit or disbelieve?", newFactsDetails: "New facts and explanation of inconsistencies", evidenceList: "Evidence, witnesses and documents", optional: "You may leave this blank if unknown.", analyse: "Prepare urgent plan", resultTitle: "Your urgent plan is ready", resultLead: "This is triage, not legal advice. Send the package to a lawyer or free legal-aid provider immediately.",
    deadline: "Provisional deadline", daysLeft: "days remaining", dueToday: "deadline may be today", likelyLate: "deadline may already have passed", noCalculation: "The deadline cannot be calculated safely", verifyDeadline: "Verify the instruction, every page and proof of delivery with a lawyer. The calculation does not cover deemed-delivery rules or a defective instruction.", ambiguousDelivery: "A delivery notice, missing date or delivery to a representative needs separate review. The system intentionally gives no final date.", deadlineRule: "The system excludes the delivery day and moves a Saturday or statutory-holiday end date to the next working day.", restoration: "If the deadline passed without the person’s fault, a lawyer should urgently check restoration of the deadline. That request has its own short deadline.", missingTitle: "Items to obtain", actionsTitle: "Do this now", lawyerPack: "Lawyer handoff", draftTitle: "Emergency appeal draft", draftUnavailable: "No appeal draft was generated because the authority, document type, case number, decision date or instruction deadline needs completion. The lawyer handoff is still ready.", print: "Print / save PDF", restart: "Clear and start again", freeHelp: "Check free legal aid from the Office", officialAppeal: "Check Refugee Board appeal rules", lawyerWarning: "This is not a complete appeal. It must be urgently reviewed, completed, signed and filed within the correct deadline.",
  },
  ru: {
    status: "Срочное решение · alpha", home: "Навигатор", privacy: "Данные не покидают эту страницу", privacyText: "Мы не сохраняем и не отправляем ответы. Они исчезнут после закрытия или обновления страницы.",
    source: "Актуальные правила обжалования — gov.pl", startEyebrow: "СРОЧНЫЙ МОДУЛЬ", startTitle: "Отрицательное решение. Срок уже может идти.", startLead: "Сначала проверим вручение, комплектность документа и срочные риски. Затем подготовим пакет для юриста и, если данных достаточно, аварийный проект жалобы на польском.", limitation: "Модуль предназначен прежде всего для первой инстанции — решения Главы Управления по делам иностранцев. Он не заменяет юриста и не гарантирует точность срока.", creates: "Что будет подготовлено", outputOne: "Предварительный срок и список недостающего", outputTwo: "Структурированный пакет для юриста", outputThree: "Аварийный проект жалобы — только для срочной проверки", start: "Проверить решение", step: "Шаг", of: "из", back: "Назад", next: "Далее", required: "Ответьте на обязательные вопросы.",
    identityTitle: "Данные человека и дела", identityLead: "Перепишите их из TZTC или решения. Достаточно одного номера дела.", firstName: "Имя / имена", lastName: "Фамилия", birthDate: "Дата рождения", nationality: "Гражданство", tztc: "Номер TZTC", caseNumber: "Номер дела", oneNumber: "Укажите номер TZTC или дела.", address: "Актуальный адрес (необязательно)", phone: "Телефон (необязательно)", email: "E-mail (необязательно)",
    decisionTitle: "Что именно было вручено?", decisionLead: "Не угадывайте. Смотрите первую страницу и разъяснение об обжаловании в конце.", authority: "Какой орган выдал документ?", documentType: "Что это за документ?", outcome: "Каков результат?", decisionDate: "Дата документа", deliveryDate: "Дата фактического получения (если известна)", deliveryMethod: "Как документ был вручён?", deadlineKind: "Сколько дней на обжалование указано в разъяснении?", otherDays: "Другое число дней", obvious: "Указана явная необоснованность / ускоренная процедура?",
    udsc: "Глава Управления по делам иностранцев", rada: "Совет по делам беженцев", sg: "Пограничная служба", court: "Суд", other: "Другой орган", unknown: "Не знаю", decision: "Решение", order: "Постановление", letter: "Письмо / требование", refusal: "Отказ в статусе беженца и дополнительной защите", discontinuance: "Прекращение производства", inadmissible: "Заявление признано недопустимым", dublin: "Передача другому государству (Дублин)", otherOutcome: "Другой результат", post: "Почтовое отправление", person: "Лично", centre: "В центре или детенции", representative: "Представителю", awizo: "Извещение / не получено", five: "5 дней", fourteen: "14 дней", otherDeadline: "Другой срок", noInstructionGuess: "Не знаю / нет разъяснения", yes: "Да", no: "Нет", notApplicable: "Не относится",
    completenessTitle: "Документ полный и есть ли срочная опасность?", completenessLead: "Одна отсутствующая страница или конверт могут изменить оценку.", allPages: "У вас есть все страницы?", instruction: "Есть разъяснение об обжаловании?", envelope: "Есть конверт или подтверждение вручения?", attachments: "Есть все приложения?", detention: "Человек сейчас в детенции?", removal: "Назначена депортация, передача или выезд?", removalDate: "Известная дата депортации или передачи", lawyer: "Делом уже занимается юрист или организация?", safeMail: "Корреспонденцию можно безопасно получать?", emergency: "Есть непосредственная угроза жизни, риск самоповреждения или срочная потребность во враче?", emergencyCall: "Немедленно сообщите персоналу или позвоните 112. Попросите зарегистрировать обращение. Этот формуляр не оказывает экстренную помощь.",
    storyTitle: "Что юрист должен проверить в истории?", storyLead: "Кратко запишите главное. Подробное безопасное интервью должен провести юрист.", understood: "Человек понимал вопросы на интервью?", partly: "Частично", interpreterProblems: "Были проблемы с переводчиком?", transcriptErrors: "В протоколе есть ошибки или пропуски?", newFacts: "После интервью произошло что-то новое?", newEvidence: "Появились новые доказательства?", returnRisk: "Что конкретно угрожает человеку при возвращении?", decisionErrors: "Что Управление неверно поняло, пропустило или сочло недостоверным?", newFactsDetails: "Новые факты и объяснение противоречий", evidenceList: "Доказательства, свидетели и документы", optional: "Можно оставить пустым, если вы не знаете.", analyse: "Подготовить срочный план", resultTitle: "Срочный план готов", resultLead: "Это первичная сортировка, а не юридическая консультация. Срочно передайте пакет юристу или бесплатной юридической помощи.",
    deadline: "Предварительный срок", daysLeft: "дней осталось", dueToday: "срок может истекать сегодня", likelyLate: "срок, возможно, уже пропущен", noCalculation: "Нельзя безопасно рассчитать срок", verifyDeadline: "Проверьте с юристом разъяснение, все страницы и доказательство вручения. Расчёт не учитывает фикцию вручения и ошибочное разъяснение.", ambiguousDelivery: "Извещение, отсутствие даты или вручение представителю требуют отдельной проверки. Система намеренно не указывает конечную дату.", deadlineRule: "Система не считает день вручения и переносит конец с субботы или государственного праздника на следующий рабочий день.", restoration: "Если срок пропущен не по вине человека, юрист должен срочно проверить возможность его восстановления. У такого заявления есть свой короткий срок.", missingTitle: "Что нужно дополнить", actionsTitle: "Что сделать сейчас", lawyerPack: "Пакет для юриста", draftTitle: "Аварийный проект жалобы", draftUnavailable: "Проект не создан: нужно уточнить орган, тип документа, номер дела, дату решения или срок из разъяснения. Пакет для юриста всё равно готов.", print: "Печать / сохранить PDF", restart: "Очистить и начать заново", freeHelp: "Бесплатная юридическая помощь Управления", officialAppeal: "Правила обжалования в Совете", lawyerWarning: "Это не полная жалоба. Её нужно срочно проверить, дополнить, подписать и подать в правильный срок.",
  },
} satisfies Record<Language, Record<string, string>>;

const initialData: DecisionData = {
  firstName: "", lastName: "", birthDate: "", nationality: "", tztc: "", caseNumber: "", address: "", phone: "", email: "",
  authority: "", documentType: "", outcome: "", decisionDate: "", deliveryDate: "", deliveryMethod: "", deadlineKind: "", otherDays: "", obvious: "",
  allPages: "", instruction: "", envelope: "", attachments: "", detention: "", removal: "", removalDate: "", lawyer: "", safeMail: "", emergency: "",
  understood: "", interpreterProblems: "", transcriptErrors: "", newFacts: "", newEvidence: "", returnRisk: "", decisionErrors: "", newFactsDetails: "", evidenceList: "",
};

const order: Screen[] = ["identity", "decision", "completeness", "story", "result"];

function parseDate(value: string) {
  return new Date(`${value}T12:00:00Z`);
}

function dateKey(date: Date) {
  return date.toISOString().slice(0, 10);
}

function addDays(date: Date, days: number) {
  const next = new Date(date);
  next.setUTCDate(next.getUTCDate() + days);
  return next;
}

function easterSunday(year: number) {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(Date.UTC(year, month - 1, day, 12));
}

function polishHolidays(year: number) {
  const fixed = ["01-01", "01-06", "05-01", "05-03", "08-15", "11-01", "11-11", "12-24", "12-25", "12-26"];
  const easter = easterSunday(year);
  return new Set([
    ...fixed.map((value) => `${year}-${value}`),
    dateKey(easter),
    dateKey(addDays(easter, 1)),
    dateKey(addDays(easter, 49)),
    dateKey(addDays(easter, 60)),
  ]);
}

function calculateDeadline(deliveryDate: string, days: number) {
  let deadline = addDays(parseDate(deliveryDate), days);
  while (deadline.getUTCDay() === 0 || deadline.getUTCDay() === 6 || polishHolidays(deadline.getUTCFullYear()).has(dateKey(deadline))) {
    deadline = addDays(deadline, 1);
  }
  return deadline;
}

function formatDate(value: string | Date, language: Language) {
  if (!value) return "—";
  const date = typeof value === "string" ? parseDate(value) : value;
  return new Intl.DateTimeFormat(language === "pl" ? "pl-PL" : language === "ru" ? "ru-RU" : "en-GB", { day: "2-digit", month: "long", year: "numeric", timeZone: "UTC" }).format(date);
}

function polishDate(value: string) {
  return value ? new Intl.DateTimeFormat("pl-PL", { day: "2-digit", month: "long", year: "numeric", timeZone: "UTC" }).format(parseDate(value)) : "................................";
}

export default function NegativeDecisionPage() {
  const language: Language = "pl";
  const [screen, setScreen] = useState<Screen>("start");
  const [data, setData] = useState<DecisionData>(initialData);
  const [error, setError] = useState("");
  const t = copy[language];
  const stepNumber = order.indexOf(screen) + 1;
  const progress = stepNumber > 0 ? (stepNumber / order.length) * 100 : 0;

  const deadlineDays = data.deadlineKind === "5" ? 5 : data.deadlineKind === "14" ? 14 : data.deadlineKind === "other" ? Number(data.otherDays) : 0;
  const ambiguousDelivery = ["awizo", "representative", "unknown"].includes(data.deliveryMethod) || !data.deliveryDate;
  const deadline = useMemo(() => deadlineDays > 0 && !ambiguousDelivery ? calculateDeadline(data.deliveryDate, deadlineDays) : null, [ambiguousDelivery, data.deliveryDate, deadlineDays]);
  const daysLeft = deadline ? Math.ceil((deadline.getTime() - parseDate(new Date().toISOString().slice(0, 10)).getTime()) / 86400000) : null;
  const canDraft = data.authority === "udsc" && data.documentType === "decision" && Boolean(data.firstName && data.lastName && data.caseNumber && data.decisionDate && deadlineDays);

  function setField<K extends keyof DecisionData>(field: K, value: DecisionData[K]) {
    setData((current) => ({ ...current, [field]: value }));
    setError("");
  }

  function go(next: Screen) {
    if (screen === "identity" && (!data.firstName || !data.lastName || (!data.tztc && !data.caseNumber))) return setError(data.tztc || data.caseNumber ? t.required : t.oneNumber);
    if (screen === "decision" && (!data.authority || !data.documentType || !data.outcome || !data.decisionDate || !data.deliveryMethod || !data.deadlineKind || !data.obvious || (data.deadlineKind === "other" && (!deadlineDays || deadlineDays < 1)))) return setError(t.required);
    if (screen === "completeness" && (!data.allPages || !data.instruction || !data.envelope || !data.attachments || !data.detention || !data.removal || !data.lawyer || !data.safeMail || !data.emergency)) return setError(t.required);
    if (screen === "story" && (!data.understood || !data.interpreterProblems || !data.transcriptErrors || !data.newFacts || !data.newEvidence)) return setError(t.required);
    setError(""); setScreen(next); window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function goBack() {
    const previous: Record<Screen, Screen> = { start: "start", identity: "start", decision: "identity", completeness: "decision", story: "completeness", result: "story" };
    setError(""); setScreen(previous[screen]); window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function reset() {
    setData(initialData); setError(""); setScreen("start"); window.scrollTo({ top: 0, behavior: "smooth" });
  }

  const input = (field: keyof DecisionData, label: string, type = "text", required = false) => (
    <label className="case-field"><span>{label}{required && <b aria-hidden="true"> *</b>}</span><input type={type} value={data[field]} onChange={(event) => setField(field, event.target.value as never)} autoComplete="off" /></label>
  );

  const textarea = (field: keyof DecisionData, label: string) => (
    <label className="case-field"><span>{label}</span><textarea value={data[field]} onChange={(event) => setField(field, event.target.value as never)} rows={4} placeholder={t.optional} /></label>
  );

  const choices = <K extends keyof DecisionData>(field: K, items: Array<{ value: DecisionData[K]; label: string }>) => (
    <div className="case-choices">{items.map((item) => <button type="button" key={String(item.value)} className={data[field] === item.value ? "selected" : ""} onClick={() => setField(field, item.value)}><span>{item.label}</span><span aria-hidden="true">{data[field] === item.value ? "✓" : "→"}</span></button>)}</div>
  );

  const yesNoUnknown = [{ value: "yes" as const, label: t.yes }, { value: "no" as const, label: t.no }, { value: "unknown" as const, label: t.unknown }];
  const missing = [
    data.allPages !== "yes" ? t.allPages : "",
    data.instruction !== "yes" ? t.instruction : "",
    data.envelope === "no" || data.envelope === "unknown" ? t.envelope : "",
    data.attachments !== "yes" ? t.attachments : "",
    !data.deliveryDate ? t.deliveryDate : "",
  ].filter(Boolean);

  const actions = [
    missing.length ? (language === "pl" ? "Sfotografuj brakujące strony, pouczenie, kopertę z obu stron i wszystkie załączniki." : language === "ru" ? "Сфотографируйте недостающие страницы, разъяснение, конверт с двух сторон и приложения." : "Photograph missing pages, the instruction, both sides of the envelope and all attachments.") : "",
    data.removal === "yes" ? (language === "pl" ? "Oznacz datę deportacji lub przekazania jako najwyższy priorytet i powiadom prawnika dzisiaj." : language === "ru" ? "Отметьте дату депортации или передачи как высший приоритет и сообщите юристу сегодня." : "Mark the removal or transfer date as highest priority and notify a lawyer today.") : "",
    data.lawyer === "no" ? (language === "pl" ? "Skontaktuj się dziś z punktem nieodpłatnej pomocy prawnej lub organizacją." : language === "ru" ? "Сегодня свяжитесь с бесплатной юридической помощью или организацией." : "Contact a free legal-aid provider or organisation today.") : "",
    language === "pl" ? "Przekaż prawnikowi ten pakiet oraz fotografie dokumentów. Nie czekaj na zebranie idealnego kompletu." : language === "ru" ? "Передайте юристу этот пакет и фотографии документов. Не ждите идеального комплекта." : "Send this handoff and the document photos to a lawyer. Do not wait for a perfect set.",
  ].filter(Boolean);

  const outcomeLabel = data.outcome === "refusal" ? t.refusal : data.outcome === "discontinuance" ? t.discontinuance : data.outcome === "inadmissible" ? t.inadmissible : data.outcome === "dublin" ? t.dublin : data.outcome === "other" ? t.otherOutcome : t.unknown;
  const authorityLabel = data.authority === "udsc" ? t.udsc : data.authority === "rada" ? t.rada : data.authority === "sg" ? t.sg : data.authority === "court" ? t.court : data.authority === "other" ? t.other : t.unknown;
  const relief = data.outcome === "refusal"
    ? "uchylenie decyzji w całości i udzielenie mi statusu uchodźcy, ewentualnie ochrony uzupełniającej, a w dalszej kolejności — uchylenie decyzji i przekazanie sprawy do ponownego rozpoznania"
    : "uchylenie zaskarżonej decyzji w całości i ponowne rozpoznanie sprawy";
  const deadlineSummary = deadline ? `${formatDate(deadline, language)} (${daysLeft ?? "?"} dni)` : "wymaga weryfikacji";
  const resultSummary = `Dokument: ${authorityLabel} — ${outcomeLabel}. Wstępny termin: ${deadlineSummary}. Braki: ${missing.length ? missing.join(" · ") : "zadeklarowano komplet"}. Działania: ${actions.join(" · ")}`;

  return (
    <main className="case-page decision-case-page">
      <header className="navigator-header case-header no-print">
        <Link href="/" className="navigator-brand" aria-label="AzylGo"><img src="/azylgo-logo.svg" alt="AzylGo" /></Link>
        <div className="navigator-header-meta"><span>{t.status}</span><span className="language-static">PL</span></div>
      </header>

      <div className="case-layout no-print">
        <aside className="case-side">
          <Link href="/navigator?issue=decision" className="navigator-home-link"><span aria-hidden="true">←</span> {t.home}</Link>
          <div className="navigator-privacy case-privacy"><span aria-hidden="true">✓</span><div><strong>{t.privacy}</strong><p>{t.privacyText}</p></div></div>
          <a className="case-source" href="https://www.gov.pl/web/rada-ds-uchodzcow/odwolanie-od-decyzji-szefa-urzedu-ds-cudzoziemcow" target="_blank" rel="noreferrer">{t.source} ↗</a>
        </aside>

        <section className="case-card">
          {screen !== "start" && <div className="case-progress-wrap"><div className="navigator-progress-meta"><span>{t.status}</span><span>{t.step} {stepNumber} {t.of} {order.length}</span></div><div className="navigator-progress"><span style={{ width: `${progress}%` }} /></div></div>}

          {screen === "start" && <div className="case-start"><p className="navigator-eyebrow">{t.startEyebrow}</p><h1>{t.startTitle}</h1><p className="case-lead">{t.startLead}</p><div className="case-alert"><strong>Uwaga / Warning:</strong> {t.limitation}</div><div className="case-output-list"><h2>{t.creates}</h2><div><span>01</span><p>{t.outputOne}</p></div><div><span>02</span><p>{t.outputTwo}</p></div><div><span>03</span><p>{t.outputThree}</p></div></div><button type="button" className="case-primary" onClick={() => setScreen("identity")}>{t.start}<span aria-hidden="true">→</span></button></div>}

          {screen === "identity" && <div className="case-form-screen"><button type="button" className="navigator-back" onClick={goBack}>← {t.back}</button><p className="navigator-eyebrow">01</p><h1>{t.identityTitle}</h1><p className="case-lead">{t.identityLead}</p><div className="case-form-grid two">{input("firstName", t.firstName, "text", true)}{input("lastName", t.lastName, "text", true)}{input("birthDate", t.birthDate, "date")}{input("nationality", t.nationality)}{input("tztc", t.tztc)}{input("caseNumber", t.caseNumber)}{input("address", t.address)}{input("phone", t.phone, "tel")}{input("email", t.email, "email")}</div>{error && <p className="case-error" role="alert">{error}</p>}<button type="button" className="case-primary" onClick={() => go("decision")}>{t.next}<span aria-hidden="true">→</span></button></div>}

          {screen === "decision" && <div className="case-form-screen"><button type="button" className="navigator-back" onClick={goBack}>← {t.back}</button><p className="navigator-eyebrow">02</p><h1>{t.decisionTitle}</h1><p className="case-lead">{t.decisionLead}</p><div className="case-question-stack">
            <fieldset className="case-fieldset"><legend>{t.authority} *</legend>{choices("authority", [{ value: "udsc", label: t.udsc }, { value: "rada", label: t.rada }, { value: "sg", label: t.sg }, { value: "court", label: t.court }, { value: "other", label: t.other }, { value: "unknown", label: t.unknown }])}</fieldset>
            <fieldset className="case-fieldset"><legend>{t.documentType} *</legend>{choices("documentType", [{ value: "decision", label: t.decision }, { value: "order", label: t.order }, { value: "letter", label: t.letter }, { value: "unknown", label: t.unknown }])}</fieldset>
            <fieldset className="case-fieldset"><legend>{t.outcome} *</legend>{choices("outcome", [{ value: "refusal", label: t.refusal }, { value: "discontinuance", label: t.discontinuance }, { value: "inadmissible", label: t.inadmissible }, { value: "dublin", label: t.dublin }, { value: "other", label: t.otherOutcome }, { value: "unknown", label: t.unknown }])}</fieldset>
            <div className="case-form-grid two">{input("decisionDate", t.decisionDate, "date", true)}{input("deliveryDate", t.deliveryDate, "date")}</div>
            <fieldset className="case-fieldset"><legend>{t.deliveryMethod} *</legend>{choices("deliveryMethod", [{ value: "post", label: t.post }, { value: "person", label: t.person }, { value: "centre", label: t.centre }, { value: "representative", label: t.representative }, { value: "awizo", label: t.awizo }, { value: "unknown", label: t.unknown }])}</fieldset>
            <fieldset className="case-fieldset"><legend>{t.deadlineKind} *</legend>{choices("deadlineKind", [{ value: "5", label: t.five }, { value: "14", label: t.fourteen }, { value: "other", label: t.otherDeadline }, { value: "unknown", label: t.noInstructionGuess }])}</fieldset>
            {data.deadlineKind === "other" && <div className="case-form-grid two">{input("otherDays", t.otherDays, "number", true)}</div>}
            <fieldset className="case-fieldset"><legend>{t.obvious} *</legend>{choices("obvious", yesNoUnknown)}</fieldset>
          </div>{error && <p className="case-error" role="alert">{error}</p>}<button type="button" className="case-primary" onClick={() => go("completeness")}>{t.next}<span aria-hidden="true">→</span></button></div>}

          {screen === "completeness" && <div className="case-form-screen"><button type="button" className="navigator-back" onClick={goBack}>← {t.back}</button><p className="navigator-eyebrow">03</p><h1>{t.completenessTitle}</h1><p className="case-lead">{t.completenessLead}</p><div className="case-question-stack">
            <fieldset className="case-fieldset"><legend>{t.allPages} *</legend>{choices("allPages", yesNoUnknown)}</fieldset><fieldset className="case-fieldset"><legend>{t.instruction} *</legend>{choices("instruction", yesNoUnknown)}</fieldset><fieldset className="case-fieldset"><legend>{t.envelope} *</legend>{choices("envelope", [...yesNoUnknown, { value: "na", label: t.notApplicable }])}</fieldset><fieldset className="case-fieldset"><legend>{t.attachments} *</legend>{choices("attachments", yesNoUnknown)}</fieldset>
            <fieldset className="case-fieldset"><legend>{t.detention} *</legend>{choices("detention", [{ value: "yes", label: t.yes }, { value: "no", label: t.no }])}</fieldset><fieldset className="case-fieldset"><legend>{t.removal} *</legend>{choices("removal", yesNoUnknown)}</fieldset>{data.removal === "yes" && input("removalDate", t.removalDate, "date")}<fieldset className="case-fieldset"><legend>{t.lawyer} *</legend>{choices("lawyer", [{ value: "yes", label: t.yes }, { value: "no", label: t.no }])}</fieldset><fieldset className="case-fieldset"><legend>{t.safeMail} *</legend>{choices("safeMail", yesNoUnknown)}</fieldset><fieldset className="case-fieldset"><legend>{t.emergency} *</legend>{choices("emergency", [{ value: "yes", label: t.yes }, { value: "no", label: t.no }])}</fieldset>
          </div>{data.emergency === "yes" && <p className="case-alert" role="alert">{t.emergencyCall}</p>}{error && <p className="case-error" role="alert">{error}</p>}<button type="button" className="case-primary" onClick={() => go("story")}>{t.next}<span aria-hidden="true">→</span></button></div>}

          {screen === "story" && <div className="case-form-screen"><button type="button" className="navigator-back" onClick={goBack}>← {t.back}</button><p className="navigator-eyebrow">04</p><h1>{t.storyTitle}</h1><p className="case-lead">{t.storyLead}</p><div className="case-question-stack"><fieldset className="case-fieldset"><legend>{t.understood} *</legend>{choices("understood", [{ value: "yes", label: t.yes }, { value: "partly", label: t.partly }, { value: "no", label: t.no }, { value: "unknown", label: t.unknown }])}</fieldset><fieldset className="case-fieldset"><legend>{t.interpreterProblems} *</legend>{choices("interpreterProblems", yesNoUnknown)}</fieldset><fieldset className="case-fieldset"><legend>{t.transcriptErrors} *</legend>{choices("transcriptErrors", yesNoUnknown)}</fieldset><fieldset className="case-fieldset"><legend>{t.newFacts} *</legend>{choices("newFacts", yesNoUnknown)}</fieldset><fieldset className="case-fieldset"><legend>{t.newEvidence} *</legend>{choices("newEvidence", yesNoUnknown)}</fieldset>{textarea("returnRisk", t.returnRisk)}{textarea("decisionErrors", t.decisionErrors)}{textarea("newFactsDetails", t.newFactsDetails)}{textarea("evidenceList", t.evidenceList)}</div>{error && <p className="case-error" role="alert">{error}</p>}<button type="button" className="case-primary" onClick={() => go("result")}>{t.analyse}<span aria-hidden="true">→</span></button></div>}

          {screen === "result" && <div className="case-complete"><p className="navigator-eyebrow">05 · {t.status}</p><h1>{t.resultTitle}</h1><p className="case-lead">{t.resultLead}</p>
            <section className={`deadline-card ${daysLeft !== null && daysLeft <= 2 ? "urgent" : ""}`}><p>{t.deadline}</p>{deadline ? <><strong>{formatDate(deadline, language)}</strong><span>{daysLeft === 0 ? t.dueToday : daysLeft !== null && daysLeft < 0 ? t.likelyLate : `${daysLeft} ${t.daysLeft}`}</span><small>{t.deadlineRule}</small></> : <><strong>{t.noCalculation}</strong><span>{t.ambiguousDelivery}</span></>}<small>{t.verifyDeadline}</small>{daysLeft !== null && daysLeft < 0 && <small>{t.restoration}</small>}</section>
            <div className="case-final-grid decision-final-grid"><section><h2>{t.missingTitle}</h2>{missing.length ? <ul>{missing.map((item) => <li key={item}>{item}</li>)}</ul> : <p>✓ Komplet zadeklarowany / Declared complete</p>}</section><section className="case-warning-final"><h2>{t.actionsTitle}</h2><ol>{actions.map((item) => <li key={item}>{item}</li>)}</ol></section></div>
            <div className="case-complete-actions"><button type="button" className="case-primary" onClick={() => window.print()}>{t.print}<span aria-hidden="true">↗</span></button><button type="button" className="case-secondary" onClick={goBack}>← {t.back}</button></div>
            <div className="decision-sources"><a href="https://www.gov.pl/web/udsc/nieodplatna-pomoc-prawna" target="_blank" rel="noreferrer">{t.freeHelp} ↗</a><a href="https://www.gov.pl/web/rada-ds-uchodzcow/odwolanie-od-decyzji-szefa-urzedu-ds-cudzoziemcow" target="_blank" rel="noreferrer">{t.officialAppeal} ↗</a></div>
            {!canDraft && <p className="case-alert amber">{t.draftUnavailable}</p>}<SaveCaseResult moduleType="negative_decision" title="Pilny plan po negatywnej decyzji" summary={resultSummary} result={{ answers: data, missing, actions, deadline: deadline ? dateKey(deadline) : null, daysLeft, canDraft }} /><button type="button" className="case-reset" onClick={reset}>{t.restart}</button>
          </div>}
        </section>
      </div>

      {screen === "result" && <div className="generated-documents decision-documents">
        <article className="sending-instruction lawyer-handoff"><p className="document-warning">PILNE · DO WERYFIKACJI PRZEZ PRAWNIKA</p><h2>{t.lawyerPack}</h2><div className="handoff-grid"><p><strong>Osoba:</strong><br />{data.firstName} {data.lastName}<br />ur. {polishDate(data.birthDate)}<br />obywatelstwo: {data.nationality || "—"}</p><p><strong>Identyfikatory:</strong><br />TZTC: {data.tztc || "—"}<br />sygnatura: {data.caseNumber || "—"}</p><p><strong>Kontakt / adres:</strong><br />{data.address || "—"}<br />{data.phone || "—"}<br />{data.email || "—"}</p><p><strong>Dokument:</strong><br />{authorityLabel}<br />{outcomeLabel}<br />data: {polishDate(data.decisionDate)}</p><p><strong>Doręczenie:</strong><br />{data.deliveryDate ? polishDate(data.deliveryDate) : "data nieznana"}<br />sposób: {data.deliveryMethod || "—"}<br />pouczenie: {deadlineDays ? `${deadlineDays} dni` : "nieustalone"}</p><p><strong>Wstępny termin:</strong><br />{deadline ? polishDate(dateKey(deadline)) : "nie obliczono"}<br />{daysLeft !== null ? `pozostało: ${daysLeft} dni` : "wymaga weryfikacji"}</p></div>
          <h3>Pilne ryzyka</h3><ul><li>detencja: {data.detention}</li><li>deportacja / przekazanie: {data.removal}{data.removalDate ? ` — ${polishDate(data.removalDate)}` : ""}</li><li>bezpieczny odbiór poczty: {data.safeMail}</li><li>zagrożenie zdrowia lub życia: {data.emergency}</li><li>prawnik / organizacja już prowadzi sprawę: {data.lawyer}</li></ul>
          <h3>Interview i wiarygodność</h3><ul><li>rozumienie pytań: {data.understood}</li><li>problemy z tłumaczem: {data.interpreterProblems}</li><li>błędy protokołu: {data.transcriptErrors}</li><li>nowe fakty: {data.newFacts}</li><li>nowe dowody: {data.newEvidence}</li></ul>
          <h3>Ryzyko powrotu</h3><p className="preserve-lines">{data.returnRisk || "Nie opisano — wymaga pełnego interview."}</p><h3>Błędy decyzji / sprzeczności</h3><p className="preserve-lines">{data.decisionErrors || "Nie opisano — wymaga analizy decyzji."}</p><h3>Nowe fakty</h3><p className="preserve-lines">{data.newFactsDetails || "Nie opisano."}</p><h3>Dowody</h3><p className="preserve-lines">{data.evidenceList || "Nie wskazano."}</p><h3>Braki w pakiecie</h3>{missing.length ? <ul>{missing.map((item) => <li key={item}>{item}</li>)}</ul> : <p>Według odpowiedzi komplet jest dostępny.</p>}
        </article>

        {canDraft && <article className="official-letter appeal-draft"><p className="document-warning">PROJEKT DO PILNEGO SPRAWDZENIA — NIE JEST PEŁNYM ODWOŁANIEM</p><div className="letter-sender"><strong>{data.firstName} {data.lastName}</strong>{data.address && <span>{data.address}</span>}<span>sygnatura: {data.caseNumber}</span>{data.phone && <span>tel. {data.phone}</span>}{data.email && <span>{data.email}</span>}</div><div className="letter-place-date">{data.address ? data.address.split(",").at(-1)?.trim() : "........................"}, dnia ........................</div><div className="letter-recipient"><strong>Rada do Spraw Uchodźców</strong><span>za pośrednictwem</span><strong>Szefa Urzędu do Spraw Cudzoziemców</strong><span>ul. Taborowa 33</span><span>02-699 Warszawa</span></div><h2>Odwołanie od decyzji Szefa Urzędu do Spraw Cudzoziemców</h2><p>Na podstawie art. 127 § 1 oraz art. 129 § 1 i § 2 Kodeksu postępowania administracyjnego wnoszę odwołanie od decyzji Szefa Urzędu do Spraw Cudzoziemców z dnia {polishDate(data.decisionDate)}, znak: {data.caseNumber}{data.deliveryDate ? `, doręczonej mi w dniu ${polishDate(data.deliveryDate)}` : ""}.</p><p>Zaskarżam powyższą decyzję w całości i wnoszę o {relief}.</p><p>Nie zgadzam się z oceną mojego wniosku i podtrzymuję, że powrót do kraju pochodzenia naraża mnie na rzeczywiste, indywidualne niebezpieczeństwo. Szczegółowe uzasadnienie, wyjaśnienia dotyczące moich zeznań oraz dowody wymagają pilnego uzupełnienia po konsultacji z pełnomocnikiem.</p>{data.returnRisk && <p><strong>Najważniejsze wskazane ryzyko:</strong> {data.returnRisk}</p>}{data.decisionErrors && <p><strong>Najważniejsze zarzuty wymagające rozwinięcia:</strong> {data.decisionErrors}</p>}{data.newFactsDetails && <p><strong>Nowe okoliczności:</strong> {data.newFactsDetails}</p>}<p>Wnoszę o uwzględnienie wszystkich dowodów znajdujących się w aktach sprawy oraz dowodów uzupełniających, które zostaną przedłożone niezwłocznie.</p><div className="letter-signature"><span>............................................................</span><small>czytelny podpis</small></div><p className="letter-attachments">Załączniki do pilnego ustalenia z prawnikiem: kopia decyzji; nowe dowody; pełnomocnictwo — jeżeli dotyczy.</p><p className="draft-footer-warning">{t.lawyerWarning}</p></article>}
      </div>}
    </main>
  );
}
