"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useMemo, useState } from "react";

type Language = "pl" | "en" | "ru";
type IssueId = "money" | "decision" | "detention" | "complex";
type ResultLevel = "urgent" | "important" | "standard";

type Localized = Record<Language, string>;

type Option = {
  value: string;
  label: Localized;
};

type Question = {
  id: string;
  label: Localized;
  hint?: Localized;
  options: Option[];
};

type NavigatorResult = {
  level: ResultLevel;
  title: string;
  lead: string;
  findings: string[];
  actions: string[];
  documents: string[];
};

const ui = {
  pl: {
    backHome: "Strona główna",
    status: "Navigator alpha",
    beta: "Wersja testowa · Polski",
    startTitle: "Co się stało?",
    startLead: "Wybierz sytuację najbliższą temu, czego potrzebujesz teraz.",
    privacyTitle: "Bez zapisywania danych",
    privacyText:
      "Odpowiedzi zostają wyłącznie w pamięci tej strony. Znikną po jej odświeżeniu lub zamknięciu.",
    choose: "Wybierz odpowiedź",
    question: "Pytanie",
    of: "z",
    back: "Wstecz",
    restart: "Zacznij od nowa",
    result: "Twój następny krok",
    findings: "Co wynika z odpowiedzi",
    actions: "Co zrobić teraz",
    documents: "Co przygotować",
    copy: "Kopiuj podsumowanie",
    copied: "Skopiowano",
    copyFailed: "Nie udało się skopiować",
    share: "Wyślij przez WhatsApp",
    urgent: "PILNE",
    important: "WAŻNE",
    standard: "PLAN DZIAŁANIA",
    humanNote:
      "AzylGo porządkuje sytuację, ale nie zastępuje prawnika, lekarza ani służb ratunkowych.",
    summaryTitle: "Podsumowanie AzylGo",
    answers: "Odpowiedzi",
    summaryActions: "Następne kroki",
    prepareDocuments: "Przygotuj pisma do Urzędu",
    prepareAppeal: "Sprawdź termin i przygotuj pakiet",
  },
  en: {
    backHome: "Home",
    status: "Navigator alpha",
    beta: "Test version · PL / EN / RU",
    startTitle: "What happened?",
    startLead: "Choose the situation closest to what you need right now.",
    privacyTitle: "No data storage",
    privacyText:
      "Your answers stay only in this page's memory. They disappear when you refresh or close it.",
    choose: "Choose an answer",
    question: "Question",
    of: "of",
    back: "Back",
    restart: "Start again",
    result: "Your next step",
    findings: "What your answers indicate",
    actions: "What to do now",
    documents: "What to prepare",
    copy: "Copy summary",
    copied: "Copied",
    copyFailed: "Copy failed",
    share: "Send via WhatsApp",
    urgent: "URGENT",
    important: "IMPORTANT",
    standard: "ACTION PLAN",
    humanNote:
      "AzylGo helps organise your situation but does not replace a lawyer, doctor or emergency service.",
    summaryTitle: "AzylGo summary",
    answers: "Answers",
    summaryActions: "Next steps",
    prepareDocuments: "Prepare letters to the Office",
    prepareAppeal: "Check the deadline and prepare a handoff",
  },
  ru: {
    backHome: "Главная",
    status: "Navigator alpha",
    beta: "Тестовая версия · PL / EN / RU",
    startTitle: "Что произошло?",
    startLead: "Выберите ситуацию, наиболее похожую на то, что вам нужно сейчас.",
    privacyTitle: "Без сохранения данных",
    privacyText:
      "Ответы остаются только в памяти этой страницы и исчезнут после обновления или закрытия.",
    choose: "Выберите ответ",
    question: "Вопрос",
    of: "из",
    back: "Назад",
    restart: "Начать заново",
    result: "Ваш следующий шаг",
    findings: "Что следует из ответов",
    actions: "Что сделать сейчас",
    documents: "Что подготовить",
    copy: "Копировать резюме",
    copied: "Скопировано",
    copyFailed: "Не удалось скопировать",
    share: "Отправить через WhatsApp",
    urgent: "СРОЧНО",
    important: "ВАЖНО",
    standard: "ПЛАН ДЕЙСТВИЙ",
    humanNote:
      "AzylGo помогает упорядочить ситуацию, но не заменяет юриста, врача или экстренную службу.",
    summaryTitle: "Резюме AzylGo",
    answers: "Ответы",
    summaryActions: "Следующие шаги",
    prepareDocuments: "Подготовить письма в Управление",
    prepareAppeal: "Проверить срок и подготовить пакет",
  },
} satisfies Record<Language, Record<string, string>>;

const issues: Record<
  IssueId,
  { label: Localized; description: Localized; mark: string; tone: ResultLevel }
> = {
  money: {
    label: {
      pl: "Nie przyszły pieniądze",
      en: "My payment did not arrive",
      ru: "Мне не пришли деньги",
    },
    description: {
      pl: "Świadczenie, zmiana adresu lub problem z korespondencją.",
      en: "Financial assistance, an address change or a correspondence problem.",
      ru: "Материальная помощь, смена адреса или проблема с корреспонденцией.",
    },
    mark: "750 zł",
    tone: "standard",
  },
  decision: {
    label: {
      pl: "Mam negatywną decyzję",
      en: "I received a negative decision",
      ru: "Мне пришло отрицательное решение",
    },
    description: {
      pl: "Termin może już biec. Najpierw sprawdzimy doręczenie i komplet dokumentu.",
      en: "A deadline may already be running. We will check delivery and completeness first.",
      ru: "Срок уже может идти. Сначала проверим получение и комплектность документа.",
    },
    mark: "!",
    tone: "urgent",
  },
  detention: {
    label: {
      pl: "Jestem w detencji",
      en: "I am in detention",
      ru: "Я нахожусь в детенции",
    },
    description: {
      pl: "Zdrowie, deportacja, kontakt z bliskimi i dostęp do pomocy prawnej.",
      en: "Health, removal, contact with family and access to legal help.",
      ru: "Здоровье, депортация, связь с близкими и доступ к юридической помощи.",
    },
    mark: "⌂",
    tone: "urgent",
  },
  complex: {
    label: {
      pl: "Mam kilka problemów naraz",
      en: "I have several problems at once",
      ru: "У меня несколько проблем одновременно",
    },
    description: {
      pl: "Nocleg, jedzenie, praca, dokumenty, pisma i terminy w jednym planie.",
      en: "Housing, food, work, documents, letters and deadlines in one plan.",
      ru: "Жильё, еда, работа, документы, письма и сроки в одном плане.",
    },
    mark: "↗",
    tone: "important",
  },
};

const yesNoUnknown: Option[] = [
  { value: "yes", label: { pl: "Tak", en: "Yes", ru: "Да" } },
  { value: "no", label: { pl: "Nie", en: "No", ru: "Нет" } },
  {
    value: "unknown",
    label: { pl: "Nie wiem", en: "I do not know", ru: "Не знаю" },
  },
];

const yesNo: Option[] = yesNoUnknown.slice(0, 2);

const questions: Record<IssueId, Question[]> = {
  money: [
    {
      id: "application",
      label: {
        pl: "Czy składałeś(-aś) wniosek o pomoc finansową?",
        en: "Did you submit an application for financial assistance?",
        ru: "Вы подавали заявление на материальную помощь?",
      },
      hint: {
        pl: "Chodzi o miesięczne świadczenie z Urzędu do Spraw Cudzoziemców.",
        en: "This means the monthly payment from the Office for Foreigners.",
        ru: "Речь о ежемесячной выплате Управления по делам иностранцев.",
      },
      options: yesNoUnknown,
    },
    {
      id: "receivedBefore",
      label: {
        pl: "Czy wcześniej otrzymywałeś(-aś) te pieniądze?",
        en: "Have you received this payment before?",
        ru: "Вы раньше получали эти деньги?",
      },
      options: yesNoUnknown,
    },
    {
      id: "moved",
      label: {
        pl: "Czy od złożenia wniosku lub ostatniej wypłaty zmieniłeś(-aś) miejsce zamieszkania?",
        en: "Have you moved since applying or since the last payment?",
        ru: "Вы переезжали после подачи заявления или последней выплаты?",
      },
      options: yesNoUnknown,
    },
    {
      id: "addressReported",
      label: {
        pl: "Czy nowy adres został zgłoszony do Urzędu do Spraw Cudzoziemców?",
        en: "Was the new address reported to the Office for Foreigners?",
        ru: "Новый адрес сообщили в Управление по делам иностранцев?",
      },
      hint: {
        pl: "Jeżeli nie było przeprowadzki, wybierz „Nie dotyczy”.",
        en: "If you did not move, choose “Not applicable”.",
        ru: "Если вы не переезжали, выберите «Не относится».",
      },
      options: [
        ...yesNoUnknown,
        {
          value: "notApplicable",
          label: { pl: "Nie dotyczy", en: "Not applicable", ru: "Не относится" },
        },
      ],
    },
    {
      id: "letters",
      label: {
        pl: "Czy otrzymałeś(-aś) ostatnio pismo albo informację o niedoręczonej przesyłce?",
        en: "Did you recently receive a letter or information about undelivered mail?",
        ru: "Вы недавно получали письмо или сообщение о недоставленной корреспонденции?",
      },
      options: yesNoUnknown,
    },
    {
      id: "basicNeeds",
      label: {
        pl: "Czy brak pieniędzy oznacza, że dziś nie masz jedzenia albo bezpiecznego noclegu?",
        en: "Does the missing payment mean you have no food or safe place to sleep today?",
        ru: "Из-за отсутствия выплаты у вас сегодня нет еды или безопасного ночлега?",
      },
      options: yesNo,
    },
  ],
  decision: [
    {
      id: "receivedWhen",
      label: {
        pl: "Kiedy faktycznie otrzymałeś(-aś) decyzję?",
        en: "When did you actually receive the decision?",
        ru: "Когда вы фактически получили решение?",
      },
      hint: {
        pl: "Liczy się doręczenie, nie tylko data wydrukowana na decyzji.",
        en: "The delivery date matters, not only the date printed on the decision.",
        ru: "Важна дата вручения, а не только дата, напечатанная в решении.",
      },
      options: [
        { value: "today", label: { pl: "Dzisiaj", en: "Today", ru: "Сегодня" } },
        {
          value: "threeDays",
          label: { pl: "1–3 dni temu", en: "1–3 days ago", ru: "1–3 дня назад" },
        },
        {
          value: "sevenDays",
          label: { pl: "4–7 dni temu", en: "4–7 days ago", ru: "4–7 дней назад" },
        },
        {
          value: "older",
          label: { pl: "Ponad tydzień temu", en: "More than a week ago", ru: "Больше недели назад" },
        },
        { value: "unknown", label: { pl: "Nie wiem", en: "I do not know", ru: "Не знаю" } },
      ],
    },
    {
      id: "allPages",
      label: {
        pl: "Czy masz zdjęcia wszystkich stron decyzji, łącznie z pouczeniem i ostatnią stroną?",
        en: "Do you have photos of every page, including the instructions and final page?",
        ru: "У вас есть фотографии всех страниц, включая разъяснение и последнюю страницу?",
      },
      options: yesNoUnknown,
    },
    {
      id: "envelope",
      label: {
        pl: "Czy masz kopertę albo potwierdzenie doręczenia?",
        en: "Do you have the envelope or proof of delivery?",
        ru: "У вас есть конверт или подтверждение вручения?",
      },
      options: yesNoUnknown,
    },
    {
      id: "detained",
      label: {
        pl: "Czy jesteś teraz w strzeżonym ośrodku lub areszcie dla cudzoziemców?",
        en: "Are you currently in a guarded centre or immigration detention?",
        ru: "Вы сейчас находитесь в закрытом центре или миграционной детенции?",
      },
      options: yesNo,
    },
    {
      id: "removal",
      label: {
        pl: "Czy poinformowano Cię o planowanej deportacji albo terminie wyjazdu?",
        en: "Were you informed about a planned removal or departure date?",
        ru: "Вам сообщили о планируемой депортации или дате выезда?",
      },
      options: yesNoUnknown,
    },
  ],
  detention: [
    {
      id: "removal",
      label: {
        pl: "Czy znasz datę planowanej deportacji albo przewiezienia na lotnisko?",
        en: "Do you know the date of a planned removal or airport transfer?",
        ru: "Вам известна дата депортации или перевозки в аэропорт?",
      },
      options: yesNoUnknown,
    },
    {
      id: "medical",
      label: {
        pl: "Czy teraz potrzebujesz pilnej pomocy medycznej?",
        en: "Do you need urgent medical help now?",
        ru: "Вам сейчас нужна срочная медицинская помощь?",
      },
      options: yesNo,
    },
    {
      id: "selfHarm",
      label: {
        pl: "Czy boisz się, że możesz zrobić sobie krzywdę?",
        en: "Are you afraid you may harm yourself?",
        ru: "Вы боитесь, что можете причинить себе вред?",
      },
      hint: {
        pl: "Jeżeli tak, powiedz o tym personelowi natychmiast i poproś o lekarza.",
        en: "If yes, tell staff immediately and ask for a doctor.",
        ru: "Если да, немедленно сообщите сотрудникам и попросите врача.",
      },
      options: [
        ...yesNo,
        {
          value: "preferNot",
          label: { pl: "Nie chcę odpowiadać", en: "I prefer not to answer", ru: "Не хочу отвечать" },
        },
      ],
    },
    {
      id: "contact",
      label: {
        pl: "Czy możesz skontaktować się z prawnikiem, bliską osobą lub zaufaną organizacją?",
        en: "Can you contact a lawyer, family member or trusted organisation?",
        ru: "Вы можете связаться с юристом, близким человеком или доверенной организацией?",
      },
      options: [
        { value: "yes", label: { pl: "Tak", en: "Yes", ru: "Да" } },
        {
          value: "limited",
          label: { pl: "Tylko czasami", en: "Only sometimes", ru: "Только иногда" },
        },
        { value: "no", label: { pl: "Nie", en: "No", ru: "Нет" } },
      ],
    },
    {
      id: "documents",
      label: {
        pl: "Czy masz przy sobie decyzje, postanowienia sądu i numer swojej sprawy?",
        en: "Do you have your decisions, court orders and case number?",
        ru: "У вас есть решения, постановления суда и номер вашего дела?",
      },
      options: yesNoUnknown,
    },
  ],
  complex: [
    {
      id: "housing",
      label: {
        pl: "Czy masz bezpieczne miejsce do spania dziś w nocy?",
        en: "Do you have a safe place to sleep tonight?",
        ru: "У вас есть безопасное место для ночлега сегодня?",
      },
      options: yesNoUnknown,
    },
    {
      id: "essentials",
      label: {
        pl: "Czy masz jedzenie i podstawowe środki na najbliższe dwa dni?",
        en: "Do you have food and basic means for the next two days?",
        ru: "У вас есть еда и средства на основные нужды на ближайшие два дня?",
      },
      options: yesNoUnknown,
    },
    {
      id: "officialLetter",
      label: {
        pl: "Czy otrzymałeś(-aś) pismo, decyzję albo wezwanie, którego nie rozumiesz?",
        en: "Did you receive a letter, decision or summons you do not understand?",
        ru: "Вы получили письмо, решение или вызов, содержание которого не понимаете?",
      },
      options: yesNoUnknown,
    },
    {
      id: "documents",
      label: {
        pl: "Jaka jest sytuacja z Twoimi dokumentami?",
        en: "What is the situation with your documents?",
        ru: "Что происходит с вашими документами?",
      },
      options: [
        { value: "ok", label: { pl: "Mam dokumenty", en: "I have them", ru: "Документы у меня" } },
        { value: "lost", label: { pl: "Zostały zgubione", en: "They are lost", ru: "Они потеряны" } },
        {
          value: "expiring",
          label: { pl: "Wkrótce tracą ważność", en: "They expire soon", ru: "Срок скоро заканчивается" },
        },
        { value: "unknown", label: { pl: "Nie wiem", en: "I do not know", ru: "Не знаю" } },
      ],
    },
    {
      id: "work",
      label: {
        pl: "Czy utraciłeś(-aś) ostatnio pracę lub zakwaterowanie od pracodawcy?",
        en: "Did you recently lose a job or employer-provided housing?",
        ru: "Вы недавно потеряли работу или жильё от работодателя?",
      },
      options: [
        ...yesNoUnknown,
        {
          value: "notApplicable",
          label: { pl: "Nie dotyczy", en: "Not applicable", ru: "Не относится" },
        },
      ],
    },
    {
      id: "payments",
      label: {
        pl: "Czy otrzymujesz miesięczną pomoc finansową z Urzędu do Spraw Cudzoziemców?",
        en: "Do you receive monthly financial assistance from the Office for Foreigners?",
        ru: "Вы получаете ежемесячную помощь Управления по делам иностранцев?",
      },
      options: [
        ...yesNoUnknown,
        {
          value: "stopped",
          label: { pl: "Wypłaty ustały", en: "Payments stopped", ru: "Выплаты прекратились" },
        },
      ],
    },
  ],
};

const resultCopy = {
  pl: {
    moneyTitle: "Sprawdź wniosek, adres i korespondencję.",
    moneyLead: "Brak wypłaty może mieć kilka przyczyn. Twoje odpowiedzi wskazują, co sprawdzić najpierw.",
    noApplication: "Wniosek o pomoc finansową mógł nie zostać złożony.",
    applicationUnknown: "Nie ma pewności, czy urząd ma wniosek o pomoc finansową.",
    addressRisk: "Po przeprowadzce nowy adres mógł nie zostać prawidłowo zgłoszony.",
    letterRisk: "Korespondencja z urzędu może zawierać informację o przyczynie zatrzymania wypłat.",
    unclearCause: "Przyczyny nie da się pewnie ustalić wyłącznie na podstawie tych odpowiedzi.",
    urgentNeeds: "Brak wypłaty powoduje pilny problem z jedzeniem lub noclegiem.",
    apply: "Przygotuj lub potwierdź złożenie wniosku o pomoc finansową.",
    reportAddress: "Przygotuj zgłoszenie aktualnego adresu do Urzędu do Spraw Cudzoziemców.",
    checkLetter: "Zrób czytelne zdjęcia wszystkich otrzymanych pism i kopert.",
    arrears: "Jeżeli przyczyna pozostaje niejasna, przygotuj prośbę o ustalenie przyczyny i wypłatę zaległych świadczeń.",
    emergencySupport: "Skontaktuj się dziś z zaufaną organizacją w sprawie jedzenia lub bezpiecznego noclegu.",
    moneyDocs: ["TZTC", "decyzja w sprawie ochrony", "pisma i koperty", "potwierdzenie aktualnego adresu"],
    decisionTitle: "Nie czekaj z przekazaniem decyzji prawnikowi.",
    decisionLead: "Po doręczeniu negatywnej decyzji może biec termin. Wersja alpha nie oblicza go samodzielnie.",
    oldDecision: "Decyzja została doręczona ponad tydzień temu — sprawa wymaga natychmiastowej oceny terminu.",
    dateUnknown: "Data faktycznego doręczenia nie jest znana.",
    missingPages: "Brakuje pewności, czy masz wszystkie strony decyzji i pouczenie.",
    missingEnvelope: "Brakuje koperty lub potwierdzenia doręczenia, które może pomóc ustalić datę.",
    removalRisk: "Pojawiła się informacja o deportacji lub wyjeździe.",
    photographDecision: "Zrób zdjęcia każdej strony decyzji, pouczenia, podpisów i załączników.",
    preserveEnvelope: "Zachowaj i sfotografuj kopertę albo potwierdzenie doręczenia.",
    lawyerToday: "Przekaż komplet prawnikowi lub organizacji jeszcze dzisiaj i poproś o obliczenie terminu.",
    removalAction: "Wyraźnie zaznacz prawnikowi informację o deportacji lub planowanym wyjeździe.",
    decisionDocs: ["wszystkie strony decyzji", "pouczenie", "koperta lub potwierdzenie doręczenia", "numer sprawy"],
    detentionTitle: "Najpierw bezpieczeństwo i pilne terminy.",
    detentionLead: "W detencji ważne jest szybkie udokumentowanie zagrożenia, kontakt i przekazanie decyzji.",
    medicalRisk: "Potrzebujesz pilnej pomocy medycznej.",
    selfHarmRisk: "Wskazałeś(-aś) ryzyko zrobienia sobie krzywdy.",
    noContact: "Nie masz swobodnego kontaktu z prawnikiem lub zaufaną osobą.",
    noDocuments: "Nie masz pełnego kompletu decyzji, postanowień lub numeru sprawy.",
    tellStaff: "Powiedz personelowi natychmiast, że potrzebujesz lekarza, i poproś o odnotowanie zgłoszenia.",
    immediateDanger: "Jeżeli istnieje bezpośrednie zagrożenie życia, poproś o natychmiastowe wezwanie pomocy pod numerem 112.",
    contactTrusted: "Poproś o kontakt z prawnikiem, bliską osobą lub zaufaną organizacją.",
    collectDetentionDocs: "Zbierz decyzje, postanowienia sądu, numer sprawy i informacje o planowanej deportacji.",
    detentionDocs: ["decyzje i postanowienia", "numer sprawy", "dokument medyczny lub lista leków", "informacja o deportacji"],
    complexTitle: "Najpierw zabezpiecz dzisiejszą sytuację.",
    complexLead: "Plan jest ułożony według pilności: bezpieczeństwo, terminy, dokumenty, świadczenia i praca.",
    noHousing: "Nie masz potwierdzonego bezpiecznego noclegu na dziś.",
    noEssentials: "Brakuje jedzenia lub podstawowych środków na najbliższe dni.",
    officialLetter: "Masz niezrozumiałe pismo, które może zawierać termin lub obowiązek.",
    lostDocuments: "Dokumenty zostały zgubione.",
    expiringDocuments: "Dokumenty wkrótce tracą ważność.",
    lostWork: "Utrata pracy mogła spowodować również utratę zakwaterowania lub środków.",
    stoppedPayments: "Miesięczne wypłaty zostały zatrzymane.",
    secureHousing: "Skontaktuj się dziś z organizacją lub bezpiecznym miejscem noclegowym.",
    secureFood: "Zgłoś pilną potrzebę jedzenia i podstawowych środków na najbliższe 48 godzin.",
    inspectLetter: "Zrób zdjęcia wszystkich stron pisma i koperty; sprawdź termin z prawnikiem lub organizacją.",
    recoverDocuments: "Zgłoś utratę dokumentów i ustal, który dokument trzeba odtworzyć jako pierwszy.",
    renewDocuments: "Sprawdź daty ważności i rozpocznij właściwą procedurę przed ich upływem.",
    workPlan: "Oddziel utratę pracy od kwestii noclegu, ubezpieczenia i legalności zatrudnienia.",
    paymentPlan: "Uruchom osobne sprawdzenie braku wypłaty: wniosek, adres i korespondencja.",
    complexDocs: ["TZTC i inne dokumenty", "otrzymane pisma i koperty", "daty ważności", "informacja o noclegu i pracy"],
  },
  en: {
    moneyTitle: "Check the application, address and correspondence.",
    moneyLead: "A missing payment can have several causes. Your answers show what to check first.",
    noApplication: "The financial assistance application may not have been submitted.",
    applicationUnknown: "It is unclear whether the Office has your financial assistance application.",
    addressRisk: "After moving, your new address may not have been reported correctly.",
    letterRisk: "Official correspondence may explain why payments stopped.",
    unclearCause: "These answers alone do not establish the cause with certainty.",
    urgentNeeds: "The missing payment has created an urgent food or housing problem.",
    apply: "Prepare or confirm submission of the financial assistance application.",
    reportAddress: "Prepare a current-address notification for the Office for Foreigners.",
    checkLetter: "Take clear photos of every received letter and envelope.",
    arrears: "If the cause remains unclear, prepare a request to investigate it and pay any arrears.",
    emergencySupport: "Contact a trusted organisation today about food or safe accommodation.",
    moneyDocs: ["TZTC", "international protection decision", "letters and envelopes", "proof of current address"],
    decisionTitle: "Do not delay sending the decision to a lawyer.",
    decisionLead: "A deadline may run after delivery. This alpha version does not calculate it on its own.",
    oldDecision: "The decision was delivered more than a week ago and the deadline needs immediate review.",
    dateUnknown: "The actual delivery date is unknown.",
    missingPages: "It is unclear whether you have every page and the instructions.",
    missingEnvelope: "The envelope or delivery proof is missing and may be needed to establish the date.",
    removalRisk: "You reported a planned removal or departure.",
    photographDecision: "Photograph every page, the instructions, signatures and attachments.",
    preserveEnvelope: "Keep and photograph the envelope or delivery proof.",
    lawyerToday: "Send the complete set to a lawyer or organisation today and ask them to calculate the deadline.",
    removalAction: "Clearly flag any information about removal or a planned departure.",
    decisionDocs: ["every page of the decision", "instructions", "envelope or delivery proof", "case number"],
    detentionTitle: "Safety and urgent deadlines come first.",
    detentionLead: "In detention, document danger quickly, secure contact and share every decision.",
    medicalRisk: "You need urgent medical assistance.",
    selfHarmRisk: "You indicated that you may harm yourself.",
    noContact: "You do not have reliable contact with a lawyer or trusted person.",
    noDocuments: "You do not have a complete set of decisions, court orders or your case number.",
    tellStaff: "Tell staff immediately that you need a doctor and ask them to record your request.",
    immediateDanger: "If there is an immediate threat to life, ask for emergency help to be called on 112.",
    contactTrusted: "Ask to contact a lawyer, family member or trusted organisation.",
    collectDetentionDocs: "Collect decisions, court orders, your case number and information about any planned removal.",
    detentionDocs: ["decisions and court orders", "case number", "medical document or medication list", "removal information"],
    complexTitle: "Secure today's situation first.",
    complexLead: "The plan is ordered by urgency: safety, deadlines, documents, benefits and work.",
    noHousing: "You do not have confirmed safe accommodation for tonight.",
    noEssentials: "You lack food or basic means for the next few days.",
    officialLetter: "You have an unclear official letter that may contain a deadline or obligation.",
    lostDocuments: "Your documents are lost.",
    expiringDocuments: "Your documents expire soon.",
    lostWork: "Losing work may also have caused loss of housing or income.",
    stoppedPayments: "Your monthly financial assistance stopped.",
    secureHousing: "Contact an organisation or safe accommodation provider today.",
    secureFood: "Report an urgent need for food and basic support for the next 48 hours.",
    inspectLetter: "Photograph every page and the envelope; have a lawyer or organisation check the deadline.",
    recoverDocuments: "Report the loss and identify which document must be replaced first.",
    renewDocuments: "Check expiry dates and start the correct procedure before they pass.",
    workPlan: "Separate the job loss from housing, insurance and lawful employment issues.",
    paymentPlan: "Run a separate missing-payment check: application, address and correspondence.",
    complexDocs: ["TZTC and other documents", "letters and envelopes", "expiry dates", "housing and work information"],
  },
  ru: {
    moneyTitle: "Проверьте заявление, адрес и корреспонденцию.",
    moneyLead: "У отсутствия выплаты может быть несколько причин. Ответы показывают, что проверить сначала.",
    noApplication: "Возможно, заявление на материальную помощь не было подано.",
    applicationUnknown: "Неясно, есть ли у Управления заявление на материальную помощь.",
    addressRisk: "После переезда новый адрес мог быть сообщён неправильно или не сообщён вовсе.",
    letterRisk: "В официальной корреспонденции может быть указана причина остановки выплат.",
    unclearCause: "По этим ответам нельзя уверенно установить причину.",
    urgentNeeds: "Отсутствие выплаты создало срочную проблему с едой или жильём.",
    apply: "Подготовьте заявление на материальную помощь или подтвердите, что оно было подано.",
    reportAddress: "Подготовьте уведомление об актуальном адресе для Управления по делам иностранцев.",
    checkLetter: "Сделайте чёткие фотографии всех полученных писем и конвертов.",
    arrears: "Если причина остаётся неясной, подготовьте просьбу установить её и выплатить задолженность.",
    emergencySupport: "Сегодня же свяжитесь с доверенной организацией по вопросу еды или безопасного ночлега.",
    moneyDocs: ["TZTC", "решение по международной защите", "письма и конверты", "подтверждение актуального адреса"],
    decisionTitle: "Не откладывайте передачу решения юристу.",
    decisionLead: "После вручения решения может идти срок. Alpha-версия не рассчитывает его самостоятельно.",
    oldDecision: "Решение вручено больше недели назад — срок нужно проверить немедленно.",
    dateUnknown: "Дата фактического вручения неизвестна.",
    missingPages: "Нет уверенности, что у вас есть все страницы и разъяснение.",
    missingEnvelope: "Нет конверта или подтверждения вручения, необходимого для установления даты.",
    removalRisk: "Вы сообщили о планируемой депортации или выезде.",
    photographDecision: "Сфотографируйте каждую страницу, разъяснение, подписи и приложения.",
    preserveEnvelope: "Сохраните и сфотографируйте конверт или подтверждение вручения.",
    lawyerToday: "Сегодня же передайте полный комплект юристу или организации и попросите рассчитать срок.",
    removalAction: "Отдельно подчеркните информацию о депортации или планируемом выезде.",
    decisionDocs: ["все страницы решения", "разъяснение", "конверт или подтверждение вручения", "номер дела"],
    detentionTitle: "Сначала безопасность и срочные сроки.",
    detentionLead: "В детенции важно быстро зафиксировать угрозы, обеспечить связь и передать все решения.",
    medicalRisk: "Вам необходима срочная медицинская помощь.",
    selfHarmRisk: "Вы указали, что можете причинить себе вред.",
    noContact: "У вас нет надёжной связи с юристом или доверенным человеком.",
    noDocuments: "У вас нет полного комплекта решений, постановлений суда или номера дела.",
    tellStaff: "Немедленно сообщите сотрудникам, что вам нужен врач, и попросите зарегистрировать обращение.",
    immediateDanger: "При непосредственной угрозе жизни попросите немедленно вызвать помощь по номеру 112.",
    contactTrusted: "Попросите связаться с юристом, близким человеком или доверенной организацией.",
    collectDetentionDocs: "Соберите решения, постановления суда, номер дела и информацию о депортации.",
    detentionDocs: ["решения и постановления", "номер дела", "медицинский документ или список лекарств", "информация о депортации"],
    complexTitle: "Сначала обеспечьте безопасность на сегодня.",
    complexLead: "План построен по срочности: безопасность, сроки, документы, выплаты и работа.",
    noHousing: "У вас нет подтверждённого безопасного ночлега на сегодня.",
    noEssentials: "Не хватает еды или средств на основные нужды в ближайшие дни.",
    officialLetter: "У вас есть непонятное официальное письмо, в котором может быть срок или обязанность.",
    lostDocuments: "Документы потеряны.",
    expiringDocuments: "Срок действия документов скоро заканчивается.",
    lostWork: "Потеря работы могла повлечь потерю жилья или средств.",
    stoppedPayments: "Ежемесячные выплаты прекратились.",
    secureHousing: "Сегодня же свяжитесь с организацией или безопасным местом размещения.",
    secureFood: "Сообщите о срочной потребности в еде и основных средствах на ближайшие 48 часов.",
    inspectLetter: "Сфотографируйте все страницы и конверт; попросите юриста или организацию проверить срок.",
    recoverDocuments: "Сообщите об утрате и установите, какой документ нужно восстановить первым.",
    renewDocuments: "Проверьте даты и начните нужную процедуру до истечения срока действия.",
    workPlan: "Разделите потерю работы, вопрос жилья, страховки и законности трудоустройства.",
    paymentPlan: "Запустите отдельную проверку выплаты: заявление, адрес и корреспонденция.",
    complexDocs: ["TZTC и другие документы", "письма и конверты", "сроки действия", "информация о жилье и работе"],
  },
} as const;

function unique(items: string[]) {
  return Array.from(new Set(items));
}

function buildResult(issue: IssueId, answers: Record<string, string>, language: Language): NavigatorResult {
  const c = resultCopy[language];

  if (issue === "money") {
    const findings: string[] = [];
    const actions: string[] = [];

    if (answers.application === "no") {
      findings.push(c.noApplication);
      actions.push(c.apply);
    } else if (answers.application === "unknown") {
      findings.push(c.applicationUnknown);
      actions.push(c.apply);
    }
    if (answers.moved === "yes" && answers.addressReported !== "yes") {
      findings.push(c.addressRisk);
      actions.push(c.reportAddress);
    }
    if (answers.letters === "yes") {
      findings.push(c.letterRisk);
      actions.push(c.checkLetter);
    }
    if (findings.length === 0) findings.push(c.unclearCause);
    actions.push(c.arrears);
    if (answers.basicNeeds === "yes") {
      findings.unshift(c.urgentNeeds);
      actions.unshift(c.emergencySupport);
    }

    return {
      level: answers.basicNeeds === "yes" ? "urgent" : "important",
      title: c.moneyTitle,
      lead: c.moneyLead,
      findings: unique(findings),
      actions: unique(actions),
      documents: [...c.moneyDocs],
    };
  }

  if (issue === "decision") {
    const findings: string[] = [];
    const actions: string[] = [c.photographDecision, c.preserveEnvelope, c.lawyerToday];
    if (answers.receivedWhen === "older") findings.push(c.oldDecision);
    if (answers.receivedWhen === "unknown") findings.push(c.dateUnknown);
    if (answers.allPages !== "yes") findings.push(c.missingPages);
    if (answers.envelope !== "yes") findings.push(c.missingEnvelope);
    if (answers.removal === "yes") {
      findings.unshift(c.removalRisk);
      actions.unshift(c.removalAction);
    }

    return {
      level: "urgent",
      title: c.decisionTitle,
      lead: c.decisionLead,
      findings: unique(findings.length ? findings : [c.decisionLead]),
      actions: unique(actions),
      documents: [...c.decisionDocs],
    };
  }

  if (issue === "detention") {
    const findings: string[] = [];
    const actions: string[] = [];
    if (answers.medical === "yes") {
      findings.push(c.medicalRisk);
      actions.push(c.tellStaff, c.immediateDanger);
    }
    if (answers.selfHarm === "yes") {
      findings.push(c.selfHarmRisk);
      actions.push(c.tellStaff, c.immediateDanger);
    }
    if (answers.contact !== "yes") {
      findings.push(c.noContact);
      actions.push(c.contactTrusted);
    }
    if (answers.documents !== "yes") findings.push(c.noDocuments);
    actions.push(c.collectDetentionDocs);

    return {
      level: "urgent",
      title: c.detentionTitle,
      lead: c.detentionLead,
      findings: unique(findings.length ? findings : [c.detentionLead]),
      actions: unique(actions),
      documents: [...c.detentionDocs],
    };
  }

  const findings: string[] = [];
  const actions: string[] = [];
  if (answers.housing !== "yes") {
    findings.push(c.noHousing);
    actions.push(c.secureHousing);
  }
  if (answers.essentials !== "yes") {
    findings.push(c.noEssentials);
    actions.push(c.secureFood);
  }
  if (answers.officialLetter === "yes") {
    findings.push(c.officialLetter);
    actions.push(c.inspectLetter);
  }
  if (answers.documents === "lost") {
    findings.push(c.lostDocuments);
    actions.push(c.recoverDocuments);
  }
  if (answers.documents === "expiring") {
    findings.push(c.expiringDocuments);
    actions.push(c.renewDocuments);
  }
  if (answers.work === "yes") {
    findings.push(c.lostWork);
    actions.push(c.workPlan);
  }
  if (answers.payments === "stopped") {
    findings.push(c.stoppedPayments);
    actions.push(c.paymentPlan);
  }

  return {
    level: answers.housing === "no" || answers.essentials === "no" ? "urgent" : "important",
    title: c.complexTitle,
    lead: c.complexLead,
    findings: unique(findings.length ? findings : [c.complexLead]),
    actions: unique(actions.length ? actions : [c.inspectLetter]),
    documents: [...c.complexDocs],
  };
}

function findOptionLabel(question: Question, value: string, language: Language) {
  return question.options.find((option) => option.value === value)?.label[language] ?? value;
}

export default function NavigatorPage() {
  const searchParams = useSearchParams();
  const issueFromUrl = searchParams.get("issue");
  const initialIssue = issueFromUrl && issueFromUrl in issues ? (issueFromUrl as IssueId) : null;
  const language: Language = "pl";
  const [issue, setIssue] = useState<IssueId | null>(initialIssue);
  const [step, setStep] = useState(0);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [screen, setScreen] = useState<"start" | "questions" | "result">(
    initialIssue ? "questions" : "start",
  );
  const [copyStatus, setCopyStatus] = useState<"idle" | "copied" | "failed">("idle");

  const t = ui[language];
  const activeQuestions = issue ? questions[issue] : [];
  const currentQuestion = activeQuestions[step];
  const result = useMemo(
    () => (issue ? buildResult(issue, answers, language) : null),
    [answers, issue, language],
  );

  function startIssue(nextIssue: IssueId) {
    setIssue(nextIssue);
    setAnswers({});
    setStep(0);
    setCopyStatus("idle");
    setScreen("questions");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function chooseAnswer(value: string) {
    if (!currentQuestion) return;
    setAnswers((current) => ({ ...current, [currentQuestion.id]: value }));
    if (step + 1 >= activeQuestions.length) {
      setScreen("result");
    } else {
      setStep((current) => current + 1);
    }
  }

  function goBack() {
    if (screen === "result") {
      setScreen("questions");
      setStep(Math.max(0, activeQuestions.length - 1));
      return;
    }
    if (step > 0) {
      setStep((current) => current - 1);
    } else {
      setScreen("start");
      setIssue(null);
    }
  }

  function restart() {
    setIssue(null);
    setStep(0);
    setAnswers({});
    setCopyStatus("idle");
    setScreen("start");
    window.history.replaceState({}, "", "/navigator");
  }

  function createSummary() {
    if (!issue || !result) return "";
    const answerLines = questions[issue]
      .filter((question) => answers[question.id])
      .map(
        (question) =>
          `• ${question.label[language]} ${findOptionLabel(question, answers[question.id], language)}`,
      );
    const actionLines = result.actions.map((action, index) => `${index + 1}. ${action}`);
    return [
      t.summaryTitle,
      issues[issue].label[language],
      "",
      `${t.answers}:`,
      ...answerLines,
      "",
      `${t.summaryActions}:`,
      ...actionLines,
      "",
      t.humanNote,
    ].join("\n");
  }

  async function copySummary() {
    try {
      await navigator.clipboard.writeText(createSummary());
      setCopyStatus("copied");
    } catch {
      setCopyStatus("failed");
    }
  }

  const progress = activeQuestions.length ? ((step + 1) / activeQuestions.length) * 100 : 0;

  return (
    <main className="navigator-page">
      <header className="navigator-header">
        <Link href="/" className="navigator-brand" aria-label="AzylGo">
          <img src="/azylgo-logo.svg" alt="AzylGo" />
        </Link>
        <div className="navigator-header-meta">
          <span>{t.status}</span>
          <span className="language-static">PL</span>
        </div>
      </header>

      <section className="navigator-workspace" aria-live="polite">
        <div className="navigator-side">
          <Link href="/" className="navigator-home-link">
            <span aria-hidden="true">←</span> {t.backHome}
          </Link>
          <p className="navigator-version">{t.beta}</p>
          <div className="navigator-privacy">
            <span aria-hidden="true">✓</span>
            <div>
              <strong>{t.privacyTitle}</strong>
              <p>{t.privacyText}</p>
            </div>
          </div>
          <p className="navigator-human-note">{t.humanNote}</p>
        </div>

        <div className="navigator-card">
          {screen === "start" && (
            <div className="navigator-start">
              <p className="navigator-eyebrow">{t.status}</p>
              <h1>{t.startTitle}</h1>
              <p className="navigator-lead">{t.startLead}</p>
              <div className="navigator-issue-grid">
                {(Object.keys(issues) as IssueId[]).map((issueId) => {
                  const item = issues[issueId];
                  return (
                    <button
                      type="button"
                      className={`navigator-issue-card ${item.tone}`}
                      key={issueId}
                      onClick={() => startIssue(issueId)}
                    >
                      <span className="navigator-issue-mark" aria-hidden="true">
                        {item.mark}
                      </span>
                      <span>
                        <strong>{item.label[language]}</strong>
                        <small>{item.description[language]}</small>
                      </span>
                      <span className="navigator-arrow" aria-hidden="true">→</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {screen === "questions" && issue && currentQuestion && (
            <div className="navigator-question-screen">
              <div className="navigator-progress-meta">
                <span>{issues[issue].label[language]}</span>
                <span>
                  {t.question} {step + 1} {t.of} {activeQuestions.length}
                </span>
              </div>
              <div className="navigator-progress" aria-hidden="true">
                <span style={{ width: `${progress}%` }} />
              </div>
              <button type="button" className="navigator-back" onClick={goBack}>
                <span aria-hidden="true">←</span> {t.back}
              </button>
              <p className="navigator-eyebrow">{t.choose}</p>
              <h1>{currentQuestion.label[language]}</h1>
              {currentQuestion.hint && <p className="navigator-lead">{currentQuestion.hint[language]}</p>}
              <div className="navigator-options" role="group" aria-label={currentQuestion.label[language]}>
                {currentQuestion.options.map((option) => (
                  <button
                    type="button"
                    key={option.value}
                    className={answers[currentQuestion.id] === option.value ? "selected" : ""}
                    onClick={() => chooseAnswer(option.value)}
                  >
                    <span>{option.label[language]}</span>
                    <span aria-hidden="true">→</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {screen === "result" && issue && result && (
            <div className={`navigator-result ${result.level}`}>
              <div className="result-topline">
                <span>
                  {result.level === "urgent"
                    ? t.urgent
                    : result.level === "important"
                      ? t.important
                      : t.standard}
                </span>
                <button type="button" onClick={restart}>{t.restart}</button>
              </div>
              <p className="navigator-eyebrow">{t.result}</p>
              <h1>{result.title}</h1>
              <p className="navigator-lead">{result.lead}</p>

              <div className="result-columns">
                <section>
                  <h2>{t.findings}</h2>
                  <ul>
                    {result.findings.map((finding) => <li key={finding}>{finding}</li>)}
                  </ul>
                </section>
                <section className="result-actions">
                  <h2>{t.actions}</h2>
                  <ol>
                    {result.actions.map((action) => <li key={action}>{action}</li>)}
                  </ol>
                </section>
              </div>

              <section className="result-documents">
                <h2>{t.documents}</h2>
                <div>
                  {result.documents.map((document) => <span key={document}>{document}</span>)}
                </div>
              </section>

              <div className="result-share">
                {issue === "money" && (
                  <Link className="result-prepare" href="/sprawa/pieniadze">
                    {t.prepareDocuments} <span aria-hidden="true">→</span>
                  </Link>
                )}
                {issue === "decision" && (
                  <Link className="result-prepare result-prepare-urgent" href="/sprawa/negatywna-decyzja">
                    {t.prepareAppeal} <span aria-hidden="true">→</span>
                  </Link>
                )}
                {issue === "detention" && (
                  <Link className="result-prepare result-prepare-urgent" href="/sprawa/detencja">
                    Sprawdź pilne działania <span aria-hidden="true">→</span>
                  </Link>
                )}
                {issue === "complex" && (
                  <Link className="result-prepare" href="/sprawa/kompleksowa">
                    Ułóż pełny plan <span aria-hidden="true">→</span>
                  </Link>
                )}
                <button type="button" className="result-copy" onClick={copySummary}>
                  {copyStatus === "copied" ? t.copied : copyStatus === "failed" ? t.copyFailed : t.copy}
                </button>
                <a
                  className="result-whatsapp"
                  href={`https://wa.me/?text=${encodeURIComponent(createSummary())}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  {t.share} <span aria-hidden="true">↗</span>
                </a>
              </div>
              <button type="button" className="navigator-back result-back" onClick={goBack}>
                <span aria-hidden="true">←</span> {t.back}
              </button>
            </div>
          )}
        </div>
      </section>
    </main>
  );
}
