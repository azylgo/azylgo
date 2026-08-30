import {
  AZYLGO_FALLBACK_LOCALE,
  type AzylGoLocale,
} from "./azylgo-locale";
import {
  AZYLGO_CAPABILITY_LOCALES,
  supportsAzylGoCapability,
} from "./i18n-capabilities";

export const LIFE_TO_LAW_PROCEDURE_IDS = [
  "IP-SOC-001",
  "IP-DOC-001",
  "IP-EDU-001",
  "IP-EDU-002",
  "IP-WORK-001",
  "IP-PROC-001",
  "IP-PROC-002",
  "IP-PROC-003",
  "IP-DATA-001",
  "IP-DATA-002",
] as const;

export type LifeToLawProcedureId = typeof LIFE_TO_LAW_PROCEDURE_IDS[number];
export type LifeToLawFormKind = "OFFICIAL_FORM" | "FREE_FORM";
export type LifeToLawFieldType = "text" | "textarea" | "date" | "choice";
export type LifeToLawAnswer = string | null;
export type LifeToLawAnswers = Record<string, LifeToLawAnswer>;
export type LifeToLawLocalized = Readonly<{
  pl: string;
  en: string;
  ru: string;
  uk: string;
}>;

export type LifeToLawQuestion = Readonly<{
  id: string;
  label: LifeToLawLocalized;
  why: LifeToLawLocalized;
  type: LifeToLawFieldType;
  required: boolean;
  allowUnknown?: boolean;
  options?: readonly Readonly<{ value: string; label: LifeToLawLocalized }>[];
  visibleWhen?: Readonly<{ field: string; equals: string }>;
}>;

export type LifeToLawProcedure = Readonly<{
  id: LifeToLawProcedureId;
  formKind: LifeToLawFormKind;
  title: LifeToLawLocalized;
  understood: LifeToLawLocalized;
  consequence: LifeToLawLocalized;
  sourceUrl: string;
  verifiedAt: "2026-08-11";
  recipient: string;
  channels: readonly string[];
  attachments: readonly LifeToLawLocalized[];
  officialFiles: readonly Readonly<{ label: string; href: string }>[];
  questions: readonly LifeToLawQuestion[];
  keywords: readonly string[];
}>;

const l = (pl: string, en: string, ru: string, uk: string): LifeToLawLocalized => ({ pl, en, ru, uk });
const text = (
  id: string,
  label: LifeToLawLocalized,
  why: LifeToLawLocalized,
  options: Partial<LifeToLawQuestion> = {},
): LifeToLawQuestion => ({ id, label, why, type: "text", required: true, ...options });

const caseNumber = text(
  "caseNumber",
  l("Jaki jest numer Twojej sprawy?", "What is your case number?", "Какой номер вашего дела?", "Який номер вашої справи?"),
  l("Dzięki temu urząd dołączy pismo do właściwej sprawy.", "It lets the authority attach the letter to the right case.", "Так ведомство приложит письмо к нужному делу.", "Так відомство долучить лист до потрібної справи."),
  { allowUnknown: true },
);
const currentAddress = text(
  "currentAddress",
  l("Pod jakim adresem mieszkasz teraz?", "What address do you live at now?", "По какому адресу вы живёте сейчас?", "За якою адресою ви живете зараз?"),
  l("Urząd potrzebuje adresu do korespondencji i doręczenia dokumentów.", "The authority needs it for correspondence and document delivery.", "Адрес нужен для писем и доставки документов.", "Адреса потрібна для листування й доставки документів."),
);
const fullName = text(
  "fullName",
  l("Podaj imię i nazwisko dokładnie jak w TZTC.", "Enter your name exactly as shown on the TZTC.", "Укажите имя и фамилию точно как в TZTC.", "Вкажіть ім’я та прізвище точно як у TZTC."),
  l("Dane muszą pozwolić urzędowi rozpoznać wnioskodawcę.", "The authority must be able to identify the applicant.", "Ведомство должно однозначно определить заявителя.", "Відомство має однозначно визначити заявника."),
);
const signatureReminder = l(
  "Podpis odręczny na wydruku; przy ePUAP podpis elektroniczny zgodny z usługą.",
  "Hand-sign the printout; on ePUAP use the signature required by the service.",
  "Распечатку подпишите от руки; в ePUAP используйте требуемую электронную подпись.",
  "Роздруківку підпишіть від руки; в ePUAP використайте потрібний електронний підпис.",
);

export const LIFE_TO_LAW_PROCEDURES: Readonly<Record<LifeToLawProcedureId, LifeToLawProcedure>> = {
  "IP-SOC-001": {
    id: "IP-SOC-001",
    formKind: "OFFICIAL_FORM",
    title: l("Świadczenie pieniężne poza ośrodkiem", "Cash assistance outside a centre", "Денежная помощь вне центра", "Грошова допомога поза центром"),
    understood: l("Potrzebujesz pomocy pieniężnej, bo pokrywasz koszty pobytu samodzielnie.", "You need cash assistance because you cover your accommodation costs yourself.", "Вам нужна денежная помощь, потому что вы самостоятельно оплачиваете проживание.", "Вам потрібна грошова допомога, бо ви самостійно оплачуєте проживання."),
    consequence: l("UdSC wymaga właściwego oficjalnego formularza, kopii TZTC i podpisanego oświadczenia.", "UdSC requires the correct official form, a TZTC copy and a signed statement.", "UdSC требует официальный бланк, копию TZTC и подписанное заявление.", "UdSC вимагає офіційний бланк, копію TZTC та підписану заяву."),
    sourceUrl: "https://www.gov.pl/web/udsc/kto-i-kiedy-moze-uzyskac-pomoc",
    verifiedAt: "2026-08-11",
    recipient: "Departament Pomocy Socjalnej UdSC, ul. Taborowa 33, 02-699 Warszawa",
    channels: ["pocztą", "osobiście: Taborowa 16", "w ośrodku recepcyjnym UdSC"],
    attachments: [l("Kopia TZTC", "Copy of TZTC", "Копия TZTC", "Копія TZTC"), signatureReminder],
    officialFiles: [{ label: "Oficjalny pakiet formularzy UdSC", href: "/legal-forms/pl/international-protection/udsc-social-assistance-forms.zip" }],
    questions: [
      fullName,
      text("household", l("Składasz wniosek tylko dla siebie, dla rodziny czy dla małoletniego bez opieki?", "Is this for you alone, your family, or an unaccompanied minor?", "Заявление только для вас, для семьи или для несовершеннолетнего без сопровождения?", "Заява лише для вас, для сім’ї чи для неповнолітнього без супроводу?"), l("UdSC publikuje różne oficjalne formularze dla tych sytuacji.", "UdSC publishes different official forms for these situations.", "UdSC публикует разные бланки для этих ситуаций.", "UdSC публікує різні бланки для цих ситуацій."), { type: "choice", options: [
        { value: "single", label: l("Tylko dla mnie", "Only me", "Только для меня", "Лише для мене") },
        { value: "family", label: l("Dla rodziny", "My family", "Для семьи", "Для сім’ї") },
        { value: "minor", label: l("Małoletni bez opieki", "Unaccompanied minor", "Несовершеннолетний без сопровождения", "Неповнолітній без супроводу") },
      ] }),
      text("systemNumber", l("Jaki jest Twój numer systemowy z dokumentu?", "What is your system number from the document?", "Какой у вас системный номер из документа?", "Який у вас системний номер із документа?"), l("Oficjalny formularz ma osobne pole na numer systemowy.", "The official form has a separate system-number field.", "В официальном бланке есть отдельное поле для системного номера.", "В офіційному бланку є окреме поле для системного номера.")),
      text("birthDate", l("Jaka jest Twoja data urodzenia?", "What is your date of birth?", "Какая у вас дата рождения?", "Яка ваша дата народження?"), l("Data jest wymagana w oficjalnym formularzu.", "The date is required by the official form.", "Дата нужна для официального бланка.", "Дата потрібна для офіційного бланка."), { type: "date" }),
      text("residenceStreet", l("Podaj ulicę i numer miejsca, w którym mieszkasz teraz.", "Enter the street and number where you live now.", "Укажите улицу и номер, где вы живёте сейчас.", "Вкажіть вулицю й номер, де ви живете зараз."), l("To obecne miejsce pobytu wpisywane do formularza.", "This is the current place of residence entered in the form.", "Это нынешнее место проживания для бланка.", "Це нинішнє місце проживання для бланка.")),
      text("residencePostcode", l("Jaki jest kod pocztowy obecnego adresu?", "What is the postal code of the current address?", "Какой почтовый индекс нынешнего адреса?", "Який поштовий індекс нинішньої адреси?"), l("Formularz ma osobne kratki na kod pocztowy.", "The form has separate postal-code boxes.", "В бланке есть отдельные клетки для индекса.", "У бланку є окремі клітинки для індексу.")),
      text("residenceCity", l("W jakiej miejscowości mieszkasz teraz?", "What town or city do you live in now?", "В каком городе или населённом пункте вы живёте сейчас?", "У якому місті чи населеному пункті ви живете зараз?"), l("Miejscowość jest osobnym polem formularza.", "The town is a separate form field.", "Населённый пункт — отдельное поле бланка.", "Населений пункт — окреме поле бланка.")),
      text("newResidenceStreet", l("Pod jakim adresem będziesz mieszkać po przyznaniu świadczenia? Podaj ulicę i numer.", "Where will you live after the benefit is granted? Enter street and number.", "Где вы будете жить после назначения помощи? Укажите улицу и номер.", "Де ви житимете після призначення допомоги? Вкажіть вулицю й номер."), l("UdSC pyta o adres pobytu po przyznaniu świadczenia poza ośrodkiem.", "UdSC asks for the address after assistance outside the centre is granted.", "UdSC спрашивает адрес проживания после назначения помощи вне центра.", "UdSC запитує адресу проживання після призначення допомоги поза центром.")),
      text("newResidencePostcode", l("Jaki będzie kod pocztowy nowego adresu?", "What will the new address postal code be?", "Какой почтовый индекс нового адреса?", "Який поштовий індекс нової адреси?"), l("Formularz ma osobne pole na kod.", "The form has a separate postal-code field.", "В бланке есть отдельное поле для индекса.", "У бланку є окреме поле для індексу.")),
      text("newResidenceCity", l("W jakiej miejscowości będziesz mieszkać?", "What town or city will you live in?", "В каком городе или населённом пункте вы будете жить?", "У якому місті чи населеному пункті ви житимете?"), l("Miejscowość trzeba wpisać oddzielnie.", "The town must be entered separately.", "Населённый пункт указывается отдельно.", "Населений пункт вказується окремо.")),
      text("phone", l("Jaki jest Twój numer telefonu?", "What is your phone number?", "Какой у вас номер телефона?", "Який у вас номер телефону?"), l("UdSC może użyć go do kontaktu; w formularzu pole jest opcjonalne.", "UdSC may use it to contact you; the form marks it optional.", "UdSC может использовать его для связи; в бланке поле необязательное.", "UdSC може використати його для зв’язку; у бланку поле необов’язкове."), { required: false, allowUnknown: true }),
      text("deliveryAddress", l("Na jaki adres mają przychodzić pisma?", "What address should official mail be sent to?", "На какой адрес должны приходить официальные письма?", "На яку адресу мають надходити офіційні листи?"), l("Formularz oddziela adres do doręczeń od miejsca pobytu.", "The form separates the delivery address from the residence address.", "В бланке адрес для писем отделён от адреса проживания.", "У бланку адреса для листів відокремлена від адреси проживання.")),
      text("justification", l("Dlaczego potrzebujesz świadczenia poza ośrodkiem?", "Why do you need assistance outside the centre?", "Почему вам нужна помощь вне центра?", "Чому вам потрібна допомога поза центром?"), l("Odpowiedź trafi do pola „uzasadnienie”.", "The answer goes into the justification field.", "Ответ попадёт в поле обоснования.", "Відповідь потрапить у поле обґрунтування."), { type: "textarea" }),
      text("familyMembers", l("Wypisz członków rodziny: imię i nazwisko | data urodzenia | pokrewieństwo | numer systemowy. Każda osoba w nowej linii.", "List family members: full name | date of birth | relationship | system number. One person per line.", "Перечислите членов семьи: имя | дата рождения | родство | системный номер. Один человек в строке.", "Перелічіть членів сім’ї: ім’я | дата народження | спорідненість | системний номер. Одна особа в рядку."), l("Formularz rodzinny ma tabelę dla maksymalnie pięciu osób.", "The family form has a table for up to five people.", "В семейном бланке есть таблица максимум для пяти человек.", "У сімейному бланку є таблиця максимум для п’яти осіб."), { type: "textarea", visibleWhen: { field: "household", equals: "family" } }),
      text("minorName", l("Podaj imię i nazwisko małoletniego.", "Enter the minor's full name.", "Укажите имя и фамилию несовершеннолетнего.", "Вкажіть ім’я та прізвище неповнолітнього."), l("Formularz dla małoletniego ma oddzielną część z jego danymi.", "The minor form has a separate section for the child's details.", "В бланке для несовершеннолетнего есть отдельный раздел с его данными.", "У бланку для неповнолітнього є окремий розділ з його даними."), { visibleWhen: { field: "household", equals: "minor" } }),
      text("minorSystemNumber", l("Jaki jest numer systemowy małoletniego?", "What is the minor's system number?", "Какой системный номер несовершеннолетнего?", "Який системний номер неповнолітнього?"), l("Jest osobnym polem formularza.", "It is a separate field in the form.", "Это отдельное поле в бланке.", "Це окреме поле в бланку."), { visibleWhen: { field: "household", equals: "minor" } }),
      text("minorBirthDate", l("Jaka jest data urodzenia małoletniego?", "What is the minor's date of birth?", "Какая дата рождения несовершеннолетнего?", "Яка дата народження неповнолітнього?"), l("Data jest wymagana w części dotyczącej małoletniego.", "The date is required in the minor section.", "Дата нужна в разделе несовершеннолетнего.", "Дата потрібна в розділі неповнолітнього."), { type: "date", visibleWhen: { field: "household", equals: "minor" } }),
    ],
    keywords: ["świadczenie", "pomoc pienięż", "pieniądze", "poza ośrod", "cash assistance", "money", "financial help", "денежн", "деньг", "выплат", "грош", "виплат"],
  },
  "IP-DOC-001": {
    id: "IP-DOC-001",
    formKind: "OFFICIAL_FORM",
    title: l("Wydanie lub wymiana TZTC", "Issue or replacement of a TZTC", "Выдача или замена TZTC", "Видача або заміна TZTC"),
    understood: l("Potrzebujesz wydać albo wymienić dokument TZTC.", "You need a TZTC issued or replaced.", "Вам нужно получить или заменить TZTC.", "Вам потрібно отримати або замінити TZTC."),
    consequence: l("Wymagany jest oficjalny formularz i jedno aktualne zdjęcie; gotowy dokument przyjdzie pocztą.", "The official form and one current photo are required; the completed document is sent by post.", "Нужны официальный бланк и одна актуальная фотография; готовый документ пришлют по почте.", "Потрібні офіційний бланк і одна актуальна фотографія; готовий документ надішлють поштою."),
    sourceUrl: "https://www.gov.pl/web/udsc/wniosek-o-wymiane-tymczasowego-zaswiadczenia-tozsamosci-cudzoziemca",
    verifiedAt: "2026-08-11",
    recipient: "Biuro Obsługi Klienta UdSC, ul. Taborowa 33, 02-699 Warszawa",
    channels: ["pocztą", "osobiście: Biuro Podawcze, Taborowa 33"],
    attachments: [l("Jedna aktualna fotografia wykonana nie wcześniej niż 6 miesięcy przed złożeniem", "One current photo taken no earlier than six months before filing", "Одна актуальная фотография не старше 6 месяцев", "Одна актуальна фотографія не старша за 6 місяців"), signatureReminder],
    officialFiles: [
      { label: "Oficjalny formularz TZTC", href: "/legal-forms/pl/international-protection/udsc-tztc-application.doc" },
      { label: "Wypełniony wzór UdSC", href: "/legal-forms/pl/international-protection/udsc-tztc-completed-example.pdf" },
      { label: "Wymogi dotyczące fotografii", href: "/legal-forms/pl/international-protection/udsc-tztc-photo-rules.pdf" },
    ],
    questions: [
      text("familyName", l("Jakie jest Twoje nazwisko dokładnie jak w dokumencie?", "What is your surname exactly as in your document?", "Какая у вас фамилия точно как в документе?", "Яке у вас прізвище точно як у документі?"), l("Nazwisko ma osobne pole w części B.", "The surname has its own field in section B.", "Фамилия имеет отдельное поле в части B.", "Прізвище має окреме поле в частині B.")),
      text("givenNames", l("Jakie jest Twoje imię lub imiona dokładnie jak w dokumencie?", "What is your given name or names exactly as in your document?", "Какое у вас имя или имена точно как в документе?", "Яке у вас ім’я або імена точно як у документі?"), l("Imiona mają osobne pole w części B.", "Given names have their own field in section B.", "Имена имеют отдельное поле в части B.", "Імена мають окреме поле в частині B.")),
      text("reason", l("Dlaczego potrzebujesz nowego TZTC?", "Why do you need a new TZTC?", "Почему вам нужен новый TZTC?", "Чому вам потрібен новий TZTC?"), l("Powód trzeba zaznaczyć we właściwym miejscu formularza.", "The reason must be selected in the correct part of the form.", "Причину нужно отметить в бланке.", "Причину потрібно позначити в бланку."), { type: "choice", options: [
        { value: "first", label: l("Pierwsze wydanie", "First issue", "Первая выдача", "Перша видача") },
        { value: "expired", label: l("Dokument wygasł lub wkrótce wygaśnie", "Expired or expiring", "Истёк или скоро истечёт", "Закінчився або скоро закінчиться") },
        { value: "lost", label: l("Zgubiony lub skradziony", "Lost or stolen", "Потерян или украден", "Втрачений або вкрадений") },
        { value: "damaged", label: l("Uszkodzony lub dane się zmieniły", "Damaged or details changed", "Повреждён или данные изменились", "Пошкоджений або дані змінилися") },
      ] }),
      text("fatherName", l("Jak ma na imię Twój ojciec?", "What is your father's given name?", "Как зовут вашего отца?", "Як звати вашого батька?"), l("Oficjalny formularz wymaga tego pola.", "The official form requires this field.", "Официальный бланк требует это поле.", "Офіційний бланк вимагає це поле.")),
      text("motherName", l("Jak ma na imię Twoja matka?", "What is your mother's given name?", "Как зовут вашу мать?", "Як звати вашу матір?"), l("Oficjalny formularz wymaga tego pola.", "The official form requires this field.", "Официальный бланк требует это поле.", "Офіційний бланк вимагає це поле.")),
      text("birthDate", l("Jaka jest Twoja data urodzenia?", "What is your date of birth?", "Какая у вас дата рождения?", "Яка ваша дата народження?"), l("Data trafia do części B formularza.", "The date goes into section B.", "Дата указывается в части B.", "Дата вказується в частині B."), { type: "date" }),
      text("age", l("Ile masz lat w dniu podpisania wniosku?", "How old are you on the day you sign the application?", "Сколько вам лет в день подписания заявления?", "Скільки вам років у день підписання заяви?"), l("Wiek jest osobnym polem formularza. Sprawdź go ponownie przy podpisywaniu.", "Age is a separate form field. Check it again when signing.", "Возраст — отдельное поле бланка. Проверьте его ещё раз при подписании.", "Вік — окреме поле бланка. Перевірте його ще раз під час підписання.")),
      text("birthCountry", l("W jakim kraju się urodziłeś?", "In what country were you born?", "В какой стране вы родились?", "У якій країні ви народилися?"), l("Kraj urodzenia jest osobnym polem.", "Country of birth is a separate field.", "Страна рождения — отдельное поле.", "Країна народження — окреме поле.")),
      text("birthPlace", l("W jakiej miejscowości się urodziłeś?", "In what town or city were you born?", "В каком городе или населённом пункте вы родились?", "У якому місті чи населеному пункті ви народилися?"), l("Miejsce urodzenia jest osobnym polem.", "Place of birth is a separate field.", "Место рождения — отдельное поле.", "Місце народження — окреме поле.")),
      text("citizenship", l("Jakie masz obywatelstwo?", "What is your citizenship?", "Какое у вас гражданство?", "Яке у вас громадянство?"), l("Obywatelstwo jest wymagane w części B.", "Citizenship is required in section B.", "Гражданство нужно в части B.", "Громадянство потрібне в частині B.")),
      text("addressTown", l("W jakiej miejscowości mieszkasz w Polsce?", "What town or city do you live in in Poland?", "В каком городе или населённом пункте вы живёте в Польше?", "У якому місті чи населеному пункті ви живете в Польщі?"), l("Adres ma oddzielne pola w części C.", "The address has separate fields in section C.", "Адрес имеет отдельные поля в части C.", "Адреса має окремі поля в частині C.")),
      text("addressStreet", l("Jaka jest ulica?", "What is the street?", "Какая улица?", "Яка вулиця?"), l("Ulica jest osobnym polem formularza.", "Street is a separate form field.", "Улица — отдельное поле бланка.", "Вулиця — окреме поле бланка.")),
      text("houseNumber", l("Jaki jest numer domu?", "What is the house number?", "Какой номер дома?", "Який номер будинку?"), l("Numer domu jest osobnym polem.", "House number is a separate field.", "Номер дома — отдельное поле.", "Номер будинку — окреме поле.")),
      text("apartmentNumber", l("Jaki jest numer mieszkania?", "What is the apartment number?", "Какой номер квартиры?", "Який номер квартири?"), l("Jeśli go nie ma, możesz wybrać „nie wiem”.", "If there is none, you can choose I do not know.", "Если его нет, можно выбрать «не знаю».", "Якщо його немає, можна вибрати «не знаю»."), { required: false, allowUnknown: true }),
      text("postalCode", l("Jaki jest kod pocztowy?", "What is the postal code?", "Какой почтовый индекс?", "Який поштовий індекс?"), l("Kod jest wymagany w części C.", "The code is required in section C.", "Индекс нужен в части C.", "Індекс потрібен у частині C.")),
      text("children", l("Czy towarzyszą Ci małoletnie dzieci? Jeśli tak, wpisz: imię i nazwisko | data urodzenia. Każde dziecko w nowej linii.", "Are minor children accompanying you? If yes, enter full name | date of birth, one child per line.", "Вас сопровождают несовершеннолетние дети? Если да: имя | дата рождения, каждый ребёнок с новой строки.", "Вас супроводжують неповнолітні діти? Якщо так: ім’я | дата народження, кожна дитина з нового рядка."), l("Część D ma miejsce na maksymalnie sześć dzieci.", "Section D has room for up to six children.", "В части D есть место максимум для шести детей.", "У частині D є місце максимум для шести дітей."), { type: "textarea", required: false, allowUnknown: true }),
      text("reasonDetails", l("Krótko opisz przyczynę wydania albo wymiany.", "Briefly explain the reason for issue or replacement.", "Кратко опишите причину выдачи или замены.", "Коротко опишіть причину видачі або заміни."), l("Opis trafia do części E „Przyczyny”.", "The explanation goes into section E, Reasons.", "Описание попадёт в часть E «Причины».", "Опис потрапить у частину E «Причини»."), { type: "textarea" }),
      text("previousTztc", l("Podaj serię i numer poprzedniego TZTC, jeśli je masz.", "Enter the series and number of the previous TZTC, if available.", "Укажите серию и номер предыдущего TZTC, если они есть.", "Вкажіть серію та номер попереднього TZTC, якщо вони є."), l("Te dane są potrzebne przy wymianie.", "These details are needed for replacement.", "Эти данные нужны при замене.", "Ці дані потрібні при заміні."), { required: false, allowUnknown: true }),
      text("previousIssueDate", l("Kiedy wydano poprzedni TZTC?", "When was the previous TZTC issued?", "Когда выдан предыдущий TZTC?", "Коли видано попередній TZTC?"), l("Data jest w części E formularza wymiany.", "The date is in section E of the replacement form.", "Дата указана в части E бланка замены.", "Дата вказана в частині E бланка заміни."), { type: "date", required: false, allowUnknown: true }),
      text("previousExpiryDate", l("Do kiedy poprzedni TZTC był ważny?", "Until when was the previous TZTC valid?", "До какой даты был действителен предыдущий TZTC?", "До якої дати був чинний попередній TZTC?"), l("Data ważności jest osobnym polem.", "Expiry date is a separate field.", "Срок действия — отдельное поле.", "Строк дії — окреме поле."), { type: "date", required: false, allowUnknown: true }),
      text("previousIssuer", l("Jaki organ wydał poprzedni TZTC?", "Which authority issued the previous TZTC?", "Какой орган выдал предыдущий TZTC?", "Який орган видав попередній TZTC?"), l("Organ wydający jest osobnym polem.", "Issuing authority is a separate field.", "Орган выдачи — отдельное поле.", "Орган видачі — окреме поле."), { required: false, allowUnknown: true }),
    ],
    keywords: ["tztc", "dokument", "dowód", "wymian", "zgubi", "ukrad", "document", "identity card", "lost card", "документ", "удостовер", "потер", "вкрал", "посвідч", "документ"],
  },
  "IP-EDU-001": {
    id: "IP-EDU-001",
    formKind: "OFFICIAL_FORM",
    title: l("Wyprawka szkolna", "School starter kit", "Школьный набор", "Шкільний набір"),
    understood: l("Potrzebujesz wyprawki szkolnej dla dziecka.", "You need a school starter kit for a child.", "Вам нужен школьный набор для ребёнка.", "Вам потрібен шкільний набір для дитини."),
    consequence: l("Potrzebny jest oficjalny formularz i aktualne zaświadczenie ze szkoły.", "The official form and a current school certificate are required.", "Нужны официальный бланк и актуальная справка из школы.", "Потрібні офіційний бланк та актуальна довідка зі школи."),
    sourceUrl: "https://www.gov.pl/web/udsc/edukacja",
    verifiedAt: "2026-08-11",
    recipient: "Departament Pomocy Socjalnej UdSC, ul. Taborowa 33, 02-699 Warszawa",
    channels: ["w ośrodku UdSC", "osobiście: Taborowa 16", "pocztą", "ePUAP: /UDSC/SkrytkaESP"],
    attachments: [l("Aktualne zaświadczenie ze szkoły na bieżący rok szkolny", "Current school certificate for this school year", "Актуальная справка из школы на текущий учебный год", "Актуальна довідка зі школи на поточний навчальний рік"), signatureReminder],
    officialFiles: [{ label: "Oficjalny wniosek o wyprawkę", href: "/legal-forms/pl/international-protection/udsc-wyprawka-szkolna.docx" }],
    questions: [fullName, text("systemNumber", l("Jaki jest Twój numer systemowy?", "What is your system number?", "Какой у вас системный номер?", "Який у вас системний номер?"), l("To osobne pole oficjalnego formularza.", "It is a separate field in the official form.", "Это отдельное поле официального бланка.", "Це окреме поле офіційного бланка.")), text("centre", l("W jakim ośrodku mieszkasz? Jeśli poza ośrodkiem, wpisz „poza ośrodkiem”.", "Which centre do you live in? If outside a centre, enter “outside a centre”.", "В каком центре вы живёте? Если вне центра, напишите «вне центра».", "У якому центрі ви живете? Якщо поза центром, напишіть «поза центром»."), l("Formularz ma pole „ośrodek / centre”.", "The form has a centre field.", "В бланке есть поле «центр».", "У бланку є поле «центр».")), text("childName", l("Jak ma na imię pierwsze dziecko?", "What is the first child's full name?", "Как зовут первого ребёнка?", "Як звати першу дитину?"), l("Dane dziecka trafiają do oficjalnego formularza.", "The child's details go into the official form.", "Данные ребёнка нужны для официального бланка.", "Дані дитини потрібні для офіційного бланка.")), text("childSystemNumber", l("Jaki jest numer systemowy pierwszego dziecka?", "What is the first child's system number?", "Какой системный номер первого ребёнка?", "Який системний номер першої дитини?"), l("Formularz wymaga numeru pod imieniem dziecka.", "The form asks for the number below the child's name.", "Бланк просит номер под именем ребёнка.", "Бланк просить номер під ім’ям дитини.")), text("child2Name", l("Czy wniosek dotyczy drugiego dziecka? Jeśli tak, podaj imię i nazwisko.", "Does the request include a second child? If yes, enter the full name.", "Заявление касается второго ребёнка? Если да, укажите имя.", "Заява стосується другої дитини? Якщо так, вкажіть ім’я."), l("Oficjalny formularz ma miejsce dla trzech dzieci.", "The official form has room for three children.", "В официальном бланке есть место для трёх детей.", "В офіційному бланку є місце для трьох дітей."), { required: false, allowUnknown: true }), text("child2SystemNumber", l("Jaki jest numer systemowy drugiego dziecka?", "What is the second child's system number?", "Какой системный номер второго ребёнка?", "Який системний номер другої дитини?"), l("Numer wpisujemy tylko, jeśli dodano drugie dziecko.", "It is entered only if a second child was added.", "Номер нужен только если добавлен второй ребёнок.", "Номер потрібен лише якщо додано другу дитину."), { required: false, allowUnknown: true }), text("child3Name", l("Czy wniosek dotyczy trzeciego dziecka? Jeśli tak, podaj imię i nazwisko.", "Does the request include a third child? If yes, enter the full name.", "Заявление касается третьего ребёнка? Если да, укажите имя.", "Заява стосується третьої дитини? Якщо так, вкажіть ім’я."), l("Oficjalny formularz ma miejsce dla trzech dzieci.", "The official form has room for three children.", "В официальном бланке есть место для трёх детей.", "В офіційному бланку є місце для трьох дітей."), { required: false, allowUnknown: true }), text("child3SystemNumber", l("Jaki jest numer systemowy trzeciego dziecka?", "What is the third child's system number?", "Какой системный номер третьего ребёнка?", "Який системний номер третьої дитини?"), l("Numer wpisujemy tylko, jeśli dodano trzecie dziecko.", "It is entered only if a third child was added.", "Номер нужен только если добавлен третий ребёнок.", "Номер потрібен лише якщо додано третю дитину."), { required: false, allowUnknown: true })],
    keywords: ["wyprawk", "przybory szkol", "plecak", "school supplies", "starter kit", "школьн", "канцеляр", "портфел", "шкільн", "канцеляр"],
  },
  "IP-EDU-002": {
    id: "IP-EDU-002",
    formKind: "OFFICIAL_FORM",
    title: l("Podręczniki szkolne", "School textbooks", "Школьные учебники", "Шкільні підручники"),
    understood: l("Potrzebujesz podręczników szkolnych dla dziecka.", "You need school textbooks for a child.", "Вам нужны школьные учебники для ребёнка.", "Вам потрібні шкільні підручники для дитини."),
    consequence: l("Potrzebny jest oficjalny formularz, zaświadczenie ze szkoły i lista podręczników.", "The official form, a school certificate and the textbook list are required.", "Нужны официальный бланк, справка из школы и список учебников.", "Потрібні офіційний бланк, довідка зі школи та список підручників."),
    sourceUrl: "https://www.gov.pl/web/udsc/edukacja",
    verifiedAt: "2026-08-11",
    recipient: "Departament Pomocy Socjalnej UdSC, ul. Taborowa 33, 02-699 Warszawa",
    channels: ["w ośrodku UdSC", "osobiście: Taborowa 16", "pocztą", "ePUAP: /UDSC/SkrytkaESP"],
    attachments: [l("Aktualne zaświadczenie ze szkoły", "Current school certificate", "Актуальная справка из школы", "Актуальна довідка зі школи"), l("Lista podręczników otrzymana ze szkoły", "Textbook list from the school", "Список учебников из школы", "Список підручників зі школи"), signatureReminder],
    officialFiles: [{ label: "Oficjalny wniosek o podręczniki", href: "/legal-forms/pl/international-protection/udsc-podreczniki-szkolne.docx" }],
    questions: [fullName, text("systemNumber", l("Jaki jest Twój numer systemowy?", "What is your system number?", "Какой у вас системный номер?", "Який у вас системний номер?"), l("To osobne pole oficjalnego formularza.", "It is a separate field in the official form.", "Это отдельное поле официального бланка.", "Це окреме поле офіційного бланка.")), text("centre", l("W jakim ośrodku mieszkasz? Jeśli poza ośrodkiem, wpisz „poza ośrodkiem”.", "Which centre do you live in? If outside a centre, enter “outside a centre”.", "В каком центре вы живёте? Если вне центра, напишите «вне центра».", "У якому центрі ви живете? Якщо поза центром, напишіть «поза центром»."), l("Formularz ma pole „ośrodek / centre”.", "The form has a centre field.", "В бланке есть поле «центр».", "У бланку є поле «центр».")), text("childName", l("Jak ma na imię pierwsze dziecko?", "What is the first child's full name?", "Как зовут первого ребёнка?", "Як звати першу дитину?"), l("Dane dziecka trafiają do oficjalnego formularza.", "The child's details go into the official form.", "Данные ребёнка нужны для официального бланка.", "Дані дитини потрібні для офіційного бланка.")), text("childSystemNumber", l("Jaki jest numer systemowy pierwszego dziecka?", "What is the first child's system number?", "Какой системный номер первого ребёнка?", "Який системний номер першої дитини?"), l("Formularz wymaga numeru pod imieniem dziecka.", "The form asks for the number below the child's name.", "Бланк просит номер под именем ребёнка.", "Бланк просить номер під ім’ям дитини.")), text("child2Name", l("Czy wniosek dotyczy drugiego dziecka? Jeśli tak, podaj imię i nazwisko.", "Does the request include a second child? If yes, enter the full name.", "Заявление касается второго ребёнка? Если да, укажите имя.", "Заява стосується другої дитини? Якщо так, вкажіть ім’я."), l("Oficjalny formularz ma miejsce dla trzech dzieci.", "The official form has room for three children.", "В официальном бланке есть место для трёх детей.", "В офіційному бланку є місце для трьох дітей."), { required: false, allowUnknown: true }), text("child2SystemNumber", l("Jaki jest numer systemowy drugiego dziecka?", "What is the second child's system number?", "Какой системный номер второго ребёнка?", "Який системний номер другої дитини?"), l("Numer wpisujemy tylko, jeśli dodano drugie dziecko.", "It is entered only if a second child was added.", "Номер нужен только если добавлен второй ребёнок.", "Номер потрібен лише якщо додано другу дитину."), { required: false, allowUnknown: true }), text("child3Name", l("Czy wniosek dotyczy trzeciego dziecka? Jeśli tak, podaj imię i nazwisko.", "Does the request include a third child? If yes, enter the full name.", "Заявление касается третьего ребёнка? Если да, укажите имя.", "Заява стосується третьої дитини? Якщо так, вкажіть ім’я."), l("Oficjalny formularz ma miejsce dla trzech dzieci.", "The official form has room for three children.", "В официальном бланке есть место для трёх детей.", "В офіційному бланку є місце для трьох дітей."), { required: false, allowUnknown: true }), text("child3SystemNumber", l("Jaki jest numer systemowy trzeciego dziecka?", "What is the third child's system number?", "Какой системный номер третьего ребёнка?", "Який системний номер третьої дитини?"), l("Numer wpisujemy tylko, jeśli dodano trzecie dziecko.", "It is entered only if a third child was added.", "Номер нужен только если добавлен третий ребёнок.", "Номер потрібен лише якщо додано третю дитину."), { required: false, allowUnknown: true })],
    keywords: ["podręcznik", "książki szkol", "textbook", "school books", "учебник", "книги для школ", "підручник", "книги для школ"],
  },
  "IP-WORK-001": {
    id: "IP-WORK-001",
    formKind: "FREE_FORM",
    title: l("Zaświadczenie do pracy po 6 miesiącach", "Work certificate after six months", "Справка для работы после 6 месяцев", "Довідка для роботи після 6 місяців"),
    understood: l("Chcesz uzyskać zaświadczenie pozwalające pracować, bo postępowanie trwa ponad 6 miesięcy.", "You want a certificate permitting work because the procedure has lasted over six months.", "Вы хотите справку для работы, потому что процедура длится больше 6 месяцев.", "Ви хочете довідку для роботи, бо процедура триває понад 6 місяців."),
    consequence: l("UdSC potwierdza pisemny wniosek; nie zweryfikowano odrębnego oficjalnego formularza.", "UdSC confirms a written request; no separate official form has been verified.", "UdSC подтверждает письменный запрос; отдельный официальный бланк не найден.", "UdSC підтверджує письмовий запит; окремого офіційного бланка не знайдено."),
    sourceUrl: "https://www.gov.pl/web/udsc/postepowanie-w-sprawie-o-udzieleniu-ochrony-miedzynarodowej",
    verifiedAt: "2026-08-11",
    recipient: "Szef Urzędu do Spraw Cudzoziemców, ul. Taborowa 33, 02-699 Warszawa",
    channels: ["pisemnie do UdSC"],
    attachments: [l("Kopia ważnego TZTC — przydatna do identyfikacji sprawy", "Copy of a valid TZTC — useful for identifying the case", "Копия действующего TZTC — помогает найти дело", "Копія чинного TZTC — допомагає знайти справу"), signatureReminder],
    officialFiles: [],
    questions: [fullName, caseNumber, currentAddress, text("applicationDate", l("Kiedy złożyłeś wniosek o ochronę międzynarodową?", "When did you apply for international protection?", "Когда вы подали заявление на международную защиту?", "Коли ви подали заяву на міжнародний захист?"), l("Zaświadczenie dotyczy spraw trwających dłużej niż 6 miesięcy.", "The certificate concerns cases lasting longer than six months.", "Справка относится к делам, которые длятся больше 6 месяцев.", "Довідка стосується справ, що тривають понад 6 місяців."), { type: "date" }), text("casePending", l("Czy urząd zakończył już Twoją sprawę?", "Has the authority already completed your case?", "Ведомство уже завершило ваше дело?", "Відомство вже завершило вашу справу?"), l("Zaświadczenie jest związane z niezakończonym postępowaniem.", "The certificate is linked to a pending procedure.", "Справка связана с незавершённой процедурой.", "Довідка пов’язана з незавершеною процедурою."), { type: "choice", allowUnknown: true, options: [{ value: "no", label: l("Nie", "No", "Нет", "Ні") }, { value: "yes", label: l("Tak", "Yes", "Да", "Так") }, { value: "unknown", label: l("Nie wiem", "I do not know", "Не знаю", "Не знаю") }] })],
    keywords: ["praca", "pracować", "6 miesię", "zaświadczenie do pracy", "work", "job", "six months", "работ", "6 месяц", "довідка для робот", "прац"],
  },
  "IP-PROC-001": {
    id: "IP-PROC-001",
    formKind: "FREE_FORM",
    title: l("Zgłoszenie zmiany adresu", "Notification of change of address", "Уведомление о смене адреса", "Повідомлення про зміну адреси"),
    understood: l("Przeprowadziłeś się i chcesz podać UdSC nowy adres.", "You moved and want to give UdSC your new address.", "Вы переехали и хотите сообщить UdSC новый адрес.", "Ви переїхали й хочете повідомити UdSC нову адресу."),
    consequence: l("Bez aktualizacji korespondencja wysłana na poprzedni adres może zostać uznana za doręczoną, a Ty możesz przegapić termin.", "Without an update, mail sent to the previous address may be treated as delivered and you may miss a deadline.", "Без обновления письмо на старый адрес могут считать доставленным, и вы можете пропустить срок.", "Без оновлення лист на стару адресу можуть вважати доставленим, і ви можете пропустити строк."),
    sourceUrl: "https://www.gov.pl/web/udsc/informacja-o-przesluchaniu",
    verifiedAt: "2026-08-11",
    recipient: "Departament Postępowań Uchodźczych UdSC, ul. Taborowa 33, 02-699 Warszawa",
    channels: ["pocztą", "e-mail: kontaktdpu@udsc.gov.pl", "osobiście w Departamencie"],
    attachments: [signatureReminder],
    officialFiles: [],
    questions: [fullName, caseNumber, text("oldAddress", l("Jaki był poprzedni adres?", "What was your previous address?", "Какой был прежний адрес?", "Яка була попередня адреса?"), l("Pozwala urzędowi znaleźć i poprawić dotychczasowy adres w sprawie.", "It lets the authority find and replace the address currently on file.", "Так ведомство найдёт и заменит адрес в деле.", "Так відомство знайде й замінить адресу у справі."), { allowUnknown: true }), currentAddress, text("moveDate", l("Od kiedy mieszkasz pod nowym adresem?", "Since when have you lived at the new address?", "С какой даты вы живёте по новому адресу?", "З якої дати ви живете за новою адресою?"), l("Data pokazuje, od kiedy urząd powinien używać nowego adresu.", "It shows when the authority should start using the new address.", "Дата показывает, с какого момента использовать новый адрес.", "Дата показує, з якого моменту використовувати нову адресу."), { type: "date" }), text("familyMembers", l("Czy zmiana dotyczy też członków rodziny w tej samej sprawie? Jeśli tak, podaj ich imiona.", "Does the change also concern family members in the same case? If yes, give their names.", "Смена адреса касается членов семьи в том же деле? Если да, укажите имена.", "Зміна адреси стосується членів сім’ї в тій самій справі? Якщо так, вкажіть імена."), l("Urząd musi wiedzieć, czy aktualizować adres tylko jednej osoby, czy całej rodziny.", "The authority must know whether to update one person or the family.", "Ведомству нужно знать, менять адрес одному человеку или всей семье.", "Відомству треба знати, змінювати адресу одній особі чи всій сім’ї."), { required: false, allowUnknown: true })],
    keywords: ["adres", "przeprowadz", "mieszka", "move", "moved", "new address", "address change", "переех", "адрес", "сменил адрес", "переїх", "адрес"],
  },
  "IP-PROC-002": {
    id: "IP-PROC-002",
    formKind: "FREE_FORM",
    title: l("Wniosek o dodatkowe przesłuchanie", "Request for an additional interview", "Просьба о дополнительном интервью", "Прохання про додаткове інтерв’ю"),
    understood: l("Pojawiły się ważne informacje lub dowody i chcesz poprosić o dodatkowe przesłuchanie.", "Important new information or evidence appeared and you want another interview.", "Появились важные сведения или доказательства, и вы просите дополнительное интервью.", "З’явилися важливі відомості або докази, і ви просите додаткове інтерв’ю."),
    consequence: l("Trzeba jasno opisać nowe okoliczności i dlaczego mają znaczenie dla sprawy.", "You need to explain the new circumstances and why they matter to the case.", "Нужно ясно описать новые обстоятельства и их значение для дела.", "Потрібно чітко описати нові обставини та їх значення для справи."),
    sourceUrl: "https://www.gov.pl/web/udsc/informacja-o-przesluchaniu",
    verifiedAt: "2026-08-11",
    recipient: "Departament Postępowań Uchodźczych UdSC, ul. Taborowa 33, 02-699 Warszawa",
    channels: ["pocztą", "e-mail: kontaktdpu@udsc.gov.pl", "osobiście w Departamencie"],
    attachments: [l("Kopie nowych dowodów, jeśli je masz", "Copies of new evidence, if available", "Копии новых доказательств, если они есть", "Копії нових доказів, якщо вони є"), signatureReminder],
    officialFiles: [],
    questions: [fullName, caseNumber, text("newFacts", l("Co nowego lub ważnego chcesz przekazać urzędowi?", "What new or important information do you want to tell the authority?", "Что нового или важного вы хотите сообщить ведомству?", "Що нового або важливого ви хочете повідомити відомству?"), l("Na tej podstawie urząd oceni, czy potrzebne jest dodatkowe przesłuchanie.", "This helps the authority decide whether another interview is needed.", "По этому описанию ведомство решит, нужно ли ещё одно интервью.", "За цим описом відомство вирішить, чи потрібне ще одне інтерв’ю."), { type: "textarea" }), text("whyNow", l("Dlaczego nie mogłeś przekazać tego wcześniej?", "Why could you not provide this earlier?", "Почему вы не могли сообщить это раньше?", "Чому ви не могли повідомити це раніше?"), l("Wyjaśnia moment pojawienia się nowych okoliczności lub dowodów.", "It explains when the new circumstances or evidence became available.", "Это объясняет, когда появились сведения или доказательства.", "Це пояснює, коли з’явилися відомості або докази."), { type: "textarea", allowUnknown: true }), text("evidence", l("Jakie nowe dowody możesz dołączyć?", "What new evidence can you attach?", "Какие новые доказательства вы можете приложить?", "Які нові докази ви можете додати?"), l("W piśmie powstanie dokładna lista załączników.", "The letter will contain an exact attachment list.", "В письме будет точный список приложений.", "У листі буде точний список додатків."), { required: false, allowUnknown: true })],
    keywords: ["dodatkowe przesłuch", "ponowne przesłuch", "nowe dowody", "additional interview", "new evidence", "another interview", "дополнительн интервью", "новые доказ", "додаткове інтерв", "нові доказ"],
  },
  "IP-PROC-003": {
    id: "IP-PROC-003",
    formKind: "FREE_FORM",
    title: l("Wniosek o przesłuchanie świadka", "Request to hear a witness", "Просьба допросить свидетеля", "Прохання допитати свідка"),
    understood: l("Chcesz, aby UdSC przesłuchał świadka w Twojej sprawie.", "You want UdSC to hear a witness in your case.", "Вы хотите, чтобы UdSC допросило свидетеля по вашему делу.", "Ви хочете, щоб UdSC допитало свідка у вашій справі."),
    consequence: l("Pisemny wniosek musi podać dane i adres świadka oraz to, co ma potwierdzić.", "The written request must give the witness's details, address and what they can confirm.", "В запросе нужны данные и адрес свидетеля, а также что он может подтвердить.", "У запиті потрібні дані й адреса свідка, а також що він може підтвердити."),
    sourceUrl: "https://www.gov.pl/web/udsc/informacja-o-przesluchaniu",
    verifiedAt: "2026-08-11",
    recipient: "Departament Postępowań Uchodźczych UdSC, ul. Taborowa 33, 02-699 Warszawa",
    channels: ["pocztą", "e-mail: kontaktdpu@udsc.gov.pl", "osobiście w Departamencie"],
    attachments: [signatureReminder],
    officialFiles: [],
    questions: [fullName, caseNumber, text("witnessName", l("Jak nazywa się świadek?", "What is the witness's full name?", "Как зовут свидетеля?", "Як звати свідка?"), l("UdSC wymaga imienia i nazwiska świadka.", "UdSC requires the witness's first and last name.", "UdSC требует имя и фамилию свидетеля.", "UdSC вимагає ім’я та прізвище свідка.")), text("witnessAddress", l("Jaki jest adres zamieszkania świadka?", "What is the witness's home address?", "Какой адрес проживания свидетеля?", "Яка адреса проживання свідка?"), l("UdSC wskazuje adres zamieszkania jako wymagany element wniosku.", "UdSC lists the home address as a required part of the request.", "UdSC указывает адрес как обязательный элемент запроса.", "UdSC вказує адресу як обов’язковий елемент запиту."), { allowUnknown: false }), text("witnessFacts", l("Co dokładnie świadek może potwierdzić?", "What exactly can the witness confirm?", "Что именно может подтвердить свидетель?", "Що саме може підтвердити свідок?"), l("Prośba powinna łączyć zeznania świadka z faktami ważnymi dla sprawy.", "The request should connect the testimony to facts important to the case.", "Нужно связать показания с фактами, важными для дела.", "Потрібно пов’язати показання з фактами, важливими для справи."), { type: "textarea" })],
    keywords: ["świadek", "przesłuchać świadka", "witness", "testimony", "свидетел", "допросить", "свідок", "допитати"],
  },
  "IP-DATA-001": {
    id: "IP-DATA-001",
    formKind: "FREE_FORM",
    title: l("Informacja o danych EURODAC", "Information about EURODAC data", "Информация о данных EURODAC", "Інформація про дані EURODAC"),
    understood: l("Chcesz dowiedzieć się, jakie Twoje dane są zapisane w EURODAC.", "You want to know what data about you is stored in EURODAC.", "Вы хотите узнать, какие ваши данные хранятся в EURODAC.", "Ви хочете дізнатися, які ваші дані зберігаються в EURODAC."),
    consequence: l("Możesz złożyć pisemny wniosek; weryfikacja tożsamości może wymagać odcisków palców w Straży Granicznej.", "You can make a written request; identity verification may require fingerprints at the Border Guard.", "Можно подать письменный запрос; для проверки личности могут понадобиться отпечатки в Пограничной службе.", "Можна подати письмовий запит; для перевірки особи можуть знадобитися відбитки в Прикордонній службі."),
    sourceUrl: "https://www.gov.pl/web/udsc/prawa-i-obowiazki--wnioskodawca",
    verifiedAt: "2026-08-11",
    recipient: "Szef Urzędu do Spraw Cudzoziemców, ul. Taborowa 33, 02-699 Warszawa",
    channels: ["pisemnie do Szefa UdSC"],
    attachments: [l("Dokument tożsamości lub TZTC — jeśli go masz", "Identity document or TZTC — if available", "Документ личности или TZTC — если есть", "Документ особи або TZTC — якщо є"), signatureReminder],
    officialFiles: [],
    questions: [fullName, currentAddress, text("birthDate", l("Jaka jest Twoja data urodzenia?", "What is your date of birth?", "Какая у вас дата рождения?", "Яка ваша дата народження?"), l("Pomaga odróżnić Twoje dane od danych innych osób.", "It helps distinguish your data from another person's.", "Помогает отличить ваши данные от данных другого человека.", "Допомагає відрізнити ваші дані від даних іншої людини."), { type: "date" }), text("requestScope", l("Chcesz otrzymać pełną informację o swoich danych czy odpowiedź na konkretne pytanie?", "Do you want full information about your data or an answer to a specific question?", "Вы хотите полную информацию о данных или ответ на конкретный вопрос?", "Ви хочете повну інформацію про дані чи відповідь на конкретне питання?"), l("Określa zakres wniosku bez zgadywania za Ciebie.", "It defines the request without guessing for you.", "Это определяет объём запроса без догадок за вас.", "Це визначає обсяг запиту без здогадок за вас."), { type: "textarea" })],
    keywords: ["eurodac", "moje dane", "odciski", "fingerprint data", "my data", "евродак", "eurodac", "мои данные", "отпечат", "мої дані", "відбитк"],
  },
  "IP-DATA-002": {
    id: "IP-DATA-002",
    formKind: "FREE_FORM",
    title: l("Poprawienie lub usunięcie danych EURODAC", "Correction or deletion of EURODAC data", "Исправление или удаление данных EURODAC", "Виправлення або видалення даних EURODAC"),
    understood: l("Uważasz, że dane w EURODAC są błędne albo nie powinny być przechowywane.", "You believe EURODAC data is wrong or should not be stored.", "Вы считаете, что данные EURODAC неверны или не должны храниться.", "Ви вважаєте, що дані EURODAC неправильні або не мають зберігатися."),
    consequence: l("Wniosek musi wskazać, co jest błędne, jak powinno być poprawione albo dlaczego dane należy usunąć.", "The request must say what is wrong, how it should be corrected, or why it should be deleted.", "Нужно указать, что неверно, как исправить или почему данные нужно удалить.", "Потрібно вказати, що неправильно, як виправити або чому дані треба видалити."),
    sourceUrl: "https://www.gov.pl/web/udsc/prawa-i-obowiazki--wnioskodawca",
    verifiedAt: "2026-08-11",
    recipient: "Szef Urzędu do Spraw Cudzoziemców, ul. Taborowa 33, 02-699 Warszawa",
    channels: ["pisemnie do Szefa UdSC"],
    attachments: [l("Dokumenty potwierdzające prawidłowe dane lub podstawę usunięcia", "Documents supporting the correct data or grounds for deletion", "Документы, подтверждающие верные данные или основание удаления", "Документи, що підтверджують правильні дані або підставу видалення"), signatureReminder],
    officialFiles: [],
    questions: [fullName, currentAddress, text("birthDate", l("Jaka jest Twoja data urodzenia?", "What is your date of birth?", "Какая у вас дата рождения?", "Яка ваша дата народження?"), l("Pomaga prawidłowo zidentyfikować rekord.", "It helps identify the correct record.", "Помогает определить нужную запись.", "Допомагає визначити потрібний запис."), { type: "date" }), text("dataProblem", l("Co dokładnie jest błędne albo dlaczego dane nie powinny być przechowywane?", "What exactly is wrong, or why should the data not be stored?", "Что именно неверно или почему данные не должны храниться?", "Що саме неправильно або чому дані не повинні зберігатися?"), l("To główna podstawa żądania poprawienia lub usunięcia.", "This is the main basis for correction or deletion.", "Это главное основание для исправления или удаления.", "Це головна підстава для виправлення або видалення."), { type: "textarea" }), text("correctValue", l("Jeśli prosisz o poprawienie: jaka informacja jest prawidłowa?", "If you request correction, what is the correct information?", "Если просите исправить: какие данные правильные?", "Якщо просите виправити: які дані правильні?"), l("UdSC potrzebuje dokładnej wartości, którą ma wpisać zamiast błędnej.", "UdSC needs the exact value that should replace the wrong one.", "UdSC нужно точное значение для замены неверного.", "UdSC потрібне точне значення для заміни неправильного."), { required: false, allowUnknown: true })],
    keywords: ["usunąć eurodac", "poprawić eurodac", "błędne dane", "delete eurodac", "correct eurodac", "wrong data", "удалить eurodac", "исправить eurodac", "неверные данные", "видалити eurodac", "виправити eurodac", "неправильні дані"],
  },
};

function localeKey(locale: AzylGoLocale): keyof LifeToLawLocalized {
  if (supportsAzylGoCapability("lifeToLaw", locale)) {
    return locale as (typeof AZYLGO_CAPABILITY_LOCALES.lifeToLaw)[number];
  }
  return AZYLGO_FALLBACK_LOCALE;
}

export function lifeToLawText(value: LifeToLawLocalized, locale: AzylGoLocale) {
  return value[localeKey(locale)];
}

function normalized(value: string) {
  return value.toLocaleLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "");
}

export type LifeToLawMatch = Readonly<{
  procedureId: LifeToLawProcedureId;
  score: number;
}>;

export function classifyLifeEvent(input: string): readonly LifeToLawMatch[] {
  const haystack = normalized(input.trim());
  if (!haystack) return [];
  return Object.values(LIFE_TO_LAW_PROCEDURES)
    .map((procedure) => ({
      procedureId: procedure.id,
      score: [...new Set(procedure.keywords.map(normalized))].reduce((sum, keyword) => sum + (haystack.includes(keyword) ? Math.max(1, keyword.split(/\s+/).length) : 0), 0),
    }))
    .filter((match) => match.score > 0)
    .sort((a, b) => b.score - a.score || a.procedureId.localeCompare(b.procedureId));
}

export type LifeToLawSafetyRoute = "detention" | "negative-decision" | null;

export function detectSafetyRoute(input: string): LifeToLawSafetyRoute {
  const value = normalized(input);
  if (["detenc", "strzezonym osrod", "areszt", "zatrzym", "detained", "detention", "задерж", "детен", "затрим", "детен"].some((item) => value.includes(normalized(item)))) return "detention";
  if (["negatywna decyz", "odmowa", "odwol", "appeal deadline", "negative decision", "отказ", "обжал", "негативн решен", "відмов", "оскарж", "негативн рішен"].some((item) => value.includes(normalized(item)))) return "negative-decision";
  return null;
}

export function isLifeToLawQuestionVisible(question: LifeToLawQuestion, answers: LifeToLawAnswers) {
  return !question.visibleWhen || answers[question.visibleWhen.field] === question.visibleWhen.equals;
}

export function requiredQuestionsComplete(procedure: LifeToLawProcedure, answers: LifeToLawAnswers) {
  return procedure.questions.every((question) => !isLifeToLawQuestionVisible(question, answers) || !question.required || Boolean(answers[question.id]?.trim()));
}

function answerLine(label: string, value: LifeToLawAnswer) {
  const answer = value?.trim();
  return `${label}: ${!answer || answer === "__UNKNOWN__" ? "[DO UZUPEŁNIENIA]" : answer}`;
}

export function buildFreeFormDraft(procedure: LifeToLawProcedure, answers: LifeToLawAnswers) {
  if (procedure.formKind !== "FREE_FORM") return null;
  const details = procedure.questions.map((question) => answerLine(question.label.pl, answers[question.id])).join("\n");
  return `[MIEJSCOWOŚĆ], [DATA PODPISANIA]\n\n${answers.fullName?.trim() || "[IMIĘ I NAZWISKO]"}\n${answers.currentAddress?.trim() || "[ADRES DO KORESPONDENCJI]"}\n\n${procedure.recipient}\n\n${procedure.title.pl.toUpperCase()}\n\nZwracam się z prośbą w opisanej niżej sprawie.\n\n${details}\n\nProszę o dołączenie pisma do właściwego postępowania oraz przekazanie odpowiedzi na wskazany adres do korespondencji.\n\nZałączniki:\n${procedure.attachments.map((item, index) => `${index + 1}. ${item.pl}`).join("\n") || "1. Brak"}\n\n____________________________\nCzytelny podpis`;
}
