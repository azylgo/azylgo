import type { AzylGoLocale } from "../../lib/azylgo-locale";

type Benefit = {
  number: string;
  title: string;
  text: string;
  detail: string;
};

type Step = {
  number: string;
  title: string;
  text: string;
};

type TrustItem = {
  title: string;
  text: string;
};

export type LandingR1Messages = {
  meta: {
    title: string;
    description: string;
  };
  navigation: {
    brandAria: string;
    signIn: string;
    register: string;
    languageLabel: string;
  };
  hero: {
    eyebrow: string;
    title: string;
    lead: string;
    context: string;
    primary: string;
    secondary: string;
  };
  productExample: {
    aria: string;
    demoLabel: string;
    caseLabel: string;
    title: string;
    lead: string;
    actionLabel: string;
    actionTitle: string;
    actionMeta: string;
    dateLabel: string;
    dateTitle: string;
    dateMeta: string;
    collaboratorLabel: string;
    collaboratorTitle: string;
    collaboratorMeta: string;
    privacy: string;
  };
  benefits: {
    eyebrow: string;
    title: string;
    lead: string;
    items: readonly [Benefit, Benefit, Benefit, Benefit];
  };
  how: {
    eyebrow: string;
    title: string;
    lead: string;
    stepsAria: string;
    steps: readonly [Step, Step, Step];
  };
  audience: {
    eyebrow: string;
    title: string;
    lead: string;
    items: readonly [string, string, string, string, string];
    boundaryTitle: string;
    boundaryText: string;
  };
  trust: {
    eyebrow: string;
    title: string;
    lead: string;
    items: readonly [TrustItem, TrustItem, TrustItem];
    independence: string;
  };
  professionals: {
    eyebrow: string;
    title: string;
    lead: string;
    items: readonly [string, string, string, string];
    action: string;
    note: string;
  };
  finalCta: {
    eyebrow: string;
    title: string;
    lead: string;
    primary: string;
    secondary: string;
  };
  footer: {
    slogan: string;
    navigationAria: string;
    signIn: string;
    register: string;
    meta: string;
  };
};

const en: LandingR1Messages = {
  meta: {
    title: "AzylGo — your case in one place",
    description: "AzylGo helps people already in Poland understand letters, organise documents and important dates, and work with a chosen lawyer or helper.",
  },
  navigation: {
    brandAria: "AzylGo home page",
    signIn: "Sign in",
    register: "Create account",
    languageLabel: "Choose language",
  },
  hero: {
    eyebrow: "FOR PEOPLE WHO ARE ALREADY IN POLAND AND NEED PROTECTION",
    title: "Understand your case. Know what to do next.",
    lead: "AzylGo helps you understand letters, organise documents and important dates, and keep the next action clear.",
    context: "After registration, your protected account keeps the case together and lets you connect a chosen lawyer, representative or trusted helper.",
    primary: "Create a protected account",
    secondary: "I already have an account",
  },
  productExample: {
    aria: "Example of an AzylGo case view after sign-in",
    demoLabel: "FICTIONAL EXAMPLE AFTER SIGN-IN",
    caseLabel: "YOUR CASE",
    title: "What matters now",
    lead: "Add every page of the letter. AzylGo keeps the document and the next action together.",
    actionLabel: "NEXT ACTION",
    actionTitle: "Add the missing page",
    actionMeta: "Protected account · about 2 minutes",
    dateLabel: "IMPORTANT DATE",
    dateTitle: "Date from the letter",
    dateMeta: "Must be checked before any countdown",
    collaboratorLabel: "PERSON HELPING YOU",
    collaboratorTitle: "Your helper requested one document",
    collaboratorMeta: "You see who asked and what they may access",
    privacy: "Fictional data. The case owner controls access.",
  },
  benefits: {
    eyebrow: "WHAT AZYLGO GIVES YOU",
    title: "Less chaos. A clearer next step.",
    lead: "The account turns scattered letters, photos and messages into one understandable place for the case.",
    items: [
      { number: "01", title: "Understand a letter", text: "See what the document is about, what may be missing and what still needs checking.", detail: "The explanation stays connected to the source document." },
      { number: "02", title: "Keep important dates visible", text: "Save a date and see a reminder before it arrives.", detail: "The source and certainty of a date remain visible." },
      { number: "03", title: "Keep the case together", text: "Documents, tasks, dates and meaningful activity stay in one place.", detail: "You can see what is ready, missing and next." },
      { number: "04", title: "Work with a chosen person", text: "A lawyer, representative or helper sees only what you deliberately share.", detail: "Access is visible, limited and revocable." },
    ],
  },
  how: {
    eyebrow: "AFTER CREATING AN ACCOUNT",
    title: "Start with your situation, not legal jargon.",
    lead: "You do not need to know the name of every form or procedure. AzylGo guides the work in short steps.",
    stepsAria: "Three steps for using AzylGo",
    steps: [
      { number: "01", title: "Choose how you use AzylGo", text: "Manage your own case, help another person, or register as a lawyer." },
      { number: "02", title: "Add what you already have", text: "Keep documents, important dates and essential case information together." },
      { number: "03", title: "Do one clear next action", text: "See the task that matters now, reminders and recent case activity." },
    ],
  },
  audience: {
    eyebrow: "WHO AZYLGO IS FOR",
    title: "For people who are already in Poland.",
    lead: "AzylGo supports work on international-protection and related immigration matters for people present in Poland.",
    items: [
      "You want to apply for international protection or your procedure is already running.",
      "You are waiting for a decision, summons or another official letter.",
      "You received a refusal and need to check the next safe step.",
      "You are in detention or are worried about removal or transfer.",
      "You help a client, close person or beneficiary who is in Poland.",
    ],
    boundaryTitle: "AzylGo does not help people enter Poland or cross the border.",
    boundaryText: "We do not organise entry, transport, border crossing or assistance at the border. The service is for people who are already in Poland.",
  },
  trust: {
    eyebrow: "YOUR DECISION. YOUR INFORMATION.",
    title: "You decide who can see your case.",
    lead: "AzylGo organises information and helps prepare an action. It is not a public authority or a law firm and does not promise an outcome.",
    items: [
      { title: "Protected work stays behind sign-in", text: "Case documents, dates and tasks are available only in the protected account." },
      { title: "Access is specific", text: "You can see who has access, to which case and for what purpose." },
      { title: "High-risk matters need a person", text: "Refusal, detention and urgent deadlines remain clearly marked for human legal review." },
    ],
    independence: "AzylGo is an independent tool. It is not a government website, the Border Guard or the Office for Foreigners.",
  },
  professionals: {
    eyebrow: "FOR LAWYERS, REPRESENTATIVES, FOUNDATIONS AND ORGANISATIONS",
    title: "Work with clients without losing the case between e-mails and chats.",
    lead: "A client can connect you to a case and share selected documents, tasks, dates and activity in one place.",
    items: [
      "The client always sees who has access.",
      "A missing document can become one clear task.",
      "A team can coordinate work, dates and responsibility.",
      "Access is limited to the selected scope and can be revoked.",
    ],
    action: "Create a professional account",
    note: "Registration does not automatically verify professional qualifications. Access to client information always requires separate authorisation.",
  },
  finalCta: {
    eyebrow: "START IN AZYLGO",
    title: "Create an account and put the case in order.",
    lead: "After registration, choose how you use AzylGo and continue to the protected onboarding flow.",
    primary: "Create account",
    secondary: "Sign in",
  },
  footer: {
    slogan: "Understand what is happening. Know what to do now.",
    navigationAria: "Footer navigation",
    signIn: "Sign in",
    register: "Registration",
    meta: "AzylGo.pl · independent project · 2026",
  },
};

const pl: LandingR1Messages = {
  meta: {
    title: "AzylGo — Twoja sprawa w jednym miejscu",
    description: "AzylGo pomaga osobom, które są już w Polsce, zrozumieć pisma, uporządkować dokumenty i ważne daty oraz prowadzić sprawę z wybranym prawnikiem lub pomocnikiem.",
  },
  navigation: {
    brandAria: "AzylGo — strona główna",
    signIn: "Zaloguj się",
    register: "Utwórz konto",
    languageLabel: "Wybierz język",
  },
  hero: {
    eyebrow: "DLA OSÓB, KTÓRE SĄ JUŻ W POLSCE I POTRZEBUJĄ OCHRONY",
    title: "Rozumiesz swoją sprawę. Wiesz, co zrobić dalej.",
    lead: "AzylGo pomaga zrozumieć pisma, uporządkować dokumenty i ważne daty oraz jasno zobaczyć następne działanie.",
    context: "Po rejestracji chronione konto zbiera sprawę w jednym miejscu i pozwala połączyć się z wybranym prawnikiem, pełnomocnikiem lub zaufanym pomocnikiem.",
    primary: "Utwórz bezpieczne konto",
    secondary: "Mam już konto",
  },
  productExample: {
    aria: "Przykładowy widok sprawy w AzylGo po zalogowaniu",
    demoLabel: "FIKCYJNY PRZYKŁAD PO ZALOGOWANIU",
    caseLabel: "TWOJA SPRAWA",
    title: "Co jest ważne teraz",
    lead: "Dodaj wszystkie strony pisma. AzylGo trzyma dokument i następne działanie w jednym miejscu.",
    actionLabel: "NASTĘPNE DZIAŁANIE",
    actionTitle: "Dodaj brakującą stronę",
    actionMeta: "Chronione konto · około 2 minuty",
    dateLabel: "WAŻNA DATA",
    dateTitle: "Data z pisma",
    dateMeta: "Wymaga sprawdzenia przed rozpoczęciem odliczania",
    collaboratorLabel: "OSOBA, KTÓRA CI POMAGA",
    collaboratorTitle: "Pomocnik poprosił o jeden dokument",
    collaboratorMeta: "Widzisz, kto prosi i co może zobaczyć",
    privacy: "Dane fikcyjne. Właściciel sprawy kontroluje dostęp.",
  },
  benefits: {
    eyebrow: "CO DOSTAJESZ W AZYLGO",
    title: "Mniej chaosu. Jaśniejszy następny krok.",
    lead: "Konto zamienia rozproszone pisma, zdjęcia i wiadomości w jedno zrozumiałe miejsce dla sprawy.",
    items: [
      { number: "01", title: "Rozumiesz pismo", text: "Widzisz, czego dotyczy dokument, czego może brakować i co trzeba jeszcze sprawdzić.", detail: "Wyjaśnienie pozostaje połączone z dokumentem źródłowym." },
      { number: "02", title: "Widzisz ważne daty", text: "Zapisujesz datę i widzisz przypomnienie, zanim nadejdzie.", detail: "Źródło i pewność daty pozostają widoczne." },
      { number: "03", title: "Masz sprawę w jednym miejscu", text: "Dokumenty, zadania, daty i ważne działania są razem.", detail: "Widzisz, co jest gotowe, czego brakuje i co dalej." },
      { number: "04", title: "Pracujesz z wybraną osobą", text: "Prawnik, pełnomocnik lub pomocnik widzi tylko to, co świadomie udostępnisz.", detail: "Dostęp jest widoczny, ograniczony i można go cofnąć." },
    ],
  },
  how: {
    eyebrow: "PO UTWORZENIU KONTA",
    title: "Zaczynasz od swojej sytuacji, nie od prawniczych nazw.",
    lead: "Nie musisz znać nazw wszystkich formularzy ani etapów procedury. AzylGo prowadzi pracę krótkimi krokami.",
    stepsAria: "Trzy kroki korzystania z AzylGo",
    steps: [
      { number: "01", title: "Wybierasz sposób korzystania", text: "Prowadzisz własną sprawę, pomagasz innej osobie albo rejestrujesz się jako prawnik." },
      { number: "02", title: "Dodajesz to, co już masz", text: "Zbierasz dokumenty, ważne daty i podstawowe informacje o sprawie." },
      { number: "03", title: "Robisz jedno jasne działanie", text: "Widzisz zadanie na teraz, przypomnienia i ostatnią aktywność w sprawie." },
    ],
  },
  audience: {
    eyebrow: "DLA KOGO JEST AZYLGO",
    title: "Dla osób, które są już w Polsce.",
    lead: "AzylGo wspiera pracę nad sprawami ochrony międzynarodowej i powiązanymi sprawami cudzoziemskimi osób przebywających w Polsce.",
    items: [
      "Chcesz złożyć wniosek o ochronę międzynarodową albo procedura już trwa.",
      "Czekasz na decyzję, wezwanie lub inne pismo urzędowe.",
      "Masz odmowę i musisz sprawdzić bezpieczny następny krok.",
      "Jesteś w detencji albo obawiasz się deportacji lub przekazania.",
      "Pomagasz klientowi, bliskiej osobie lub podopiecznemu, który jest w Polsce.",
    ],
    boundaryTitle: "AzylGo nie pomaga wjechać do Polski ani przekroczyć granicy.",
    boundaryText: "Nie organizujemy wjazdu, transportu, przekroczenia granicy ani pomocy na granicy. Serwis jest dla osób, które już znajdują się w Polsce.",
  },
  trust: {
    eyebrow: "TWOJA DECYZJA. TWOJE INFORMACJE.",
    title: "To Ty decydujesz, kto widzi Twoją sprawę.",
    lead: "AzylGo porządkuje informacje i pomaga przygotować działanie. Nie jest urzędem ani kancelarią i nie obiecuje wyniku sprawy.",
    items: [
      { title: "Chroniona praca jest za logowaniem", text: "Dokumenty, daty i zadania w sprawie są dostępne tylko w chronionym koncie." },
      { title: "Dostęp jest konkretny", text: "Widzisz, kto ma dostęp, do której sprawy i w jakim celu." },
      { title: "Sprawy wysokiego ryzyka wymagają człowieka", text: "Odmowa, detencja i pilne terminy są jasno oznaczone do kontroli prawnej przez człowieka." },
    ],
    independence: "AzylGo jest niezależnym narzędziem. Nie jest stroną rządową, Strażą Graniczną ani Urzędem do Spraw Cudzoziemców.",
  },
  professionals: {
    eyebrow: "DLA PRAWNIKÓW, PEŁNOMOCNIKÓW, FUNDACJI I ORGANIZACJI",
    title: "Pracuj z klientami bez gubienia sprawy między e-mailami i komunikatorami.",
    lead: "Klient może połączyć Cię ze sprawą i udostępnić wybrane dokumenty, zadania, daty i aktywność w jednym miejscu.",
    items: [
      "Klient zawsze widzi, kto ma dostęp.",
      "Brakujący dokument można zapisać jako jedno jasne zadanie.",
      "Zespół może koordynować pracę, daty i odpowiedzialność.",
      "Dostęp jest ograniczony do wybranego zakresu i można go cofnąć.",
    ],
    action: "Utwórz konto profesjonalne",
    note: "Rejestracja nie potwierdza automatycznie uprawnień zawodowych. Dostęp do informacji klienta zawsze wymaga osobnego upoważnienia.",
  },
  finalCta: {
    eyebrow: "ZACZNIJ W AZYLGO",
    title: "Utwórz konto i uporządkuj sprawę.",
    lead: "Po rejestracji wybierzesz sposób korzystania z AzylGo i przejdziesz do chronionego onboardingu.",
    primary: "Utwórz konto",
    secondary: "Zaloguj się",
  },
  footer: {
    slogan: "Rozumiesz, co się dzieje. Wiesz, co zrobić teraz.",
    navigationAria: "Nawigacja w stopce",
    signIn: "Logowanie",
    register: "Rejestracja",
    meta: "AzylGo.pl · niezależny projekt · 2026",
  },
};

const uk: LandingR1Messages = {
  meta: {
    title: "AzylGo — ваша справа в одному місці",
    description: "AzylGo допомагає людям, які вже перебувають у Польщі, зрозуміти листи, упорядкувати документи та важливі дати та працювати з обраним юристом або помічником.",
  },
  navigation: {
    brandAria: "AzylGo — головна сторінка",
    signIn: "Увійти",
    register: "Створити обліковий запис",
    languageLabel: "Вибрати мову",
  },
  hero: {
    eyebrow: "ДЛЯ ЛЮДЕЙ, ЯКІ ВЖЕ В ПОЛЬЩІ ТА ПОТРІБУЮТЬ ЗАХИСТУ",
    title: "Зрозумійте свою справу. Знайте, що робити далі.",
    lead: "AzylGo допомагає зрозуміти листи, упорядкувати документи та важливі дати, а також чітко бачити наступне діяння.",
    context: "Після реєстрації захищений обліковий запис збирає справу в одному місці та дозволяє підключити обраного юриста, повіреного або надійного помічника.",
    primary: "Створити захищений обліковий запис",
    secondary: "У мене вже є обліковий запис",
  },
  productExample: {
    aria: "Приклад вигляду справи в AzylGo після входу",
    demoLabel: "ФІКТИВНИЙ ПРИКЛАД ПІСЛЯ ВХОДУ",
    caseLabel: "ВАША СПРАВА",
    title: "Що важливо зараз",
    lead: "Додайте всі сторінки листа. AzylGo зберігає документ та наступну дію разом.",
    actionLabel: "НАСТУПНА ДІЯ",
    actionTitle: "Додати відсутню сторінку",
    actionMeta: "Захищений обліковий запис · близько 2 хвилин",
    dateLabel: "ВАЖЛИВА ДАТА",
    dateTitle: "Дата з листа",
    dateMeta: "Вимагає перевірки до початку відліку",
    collaboratorLabel: "ОСОБА, ЯКА ДОПОМОГАЄ ВАМ",
    collaboratorTitle: "Помічник попросив один документ",
    collaboratorMeta: "Ви бачите, хто просить і що він може бачити",
    privacy: "Фіктивні дані. Власник справи керує доступом.",
  },
  benefits: {
    eyebrow: "ЩО ВИ ОТРИМУЄТЕ В AZYLGO",
    title: "Менше хаосу. Чіткіша наступна дія.",
    lead: "Обліковий запис перетворює розкидані листи, фото та повідомлення в одне зрозуміле місце для справи.",
    items: [
      { number: "01", title: "Зрозуміти листа", text: "Бачите, про що йде мова в документі, чого може не вистачати і що ще потрібно перевірити.", detail: "Пояснення залишається пов’язаним з вихідним документом." },
      { number: "02", title: "Бачити важливі дати", text: "Зберігаєте дату та бачите нагадування, перш ніж вона настане.", detail: "Джерело та впевненість у даті залишаються помітними." },
      { number: "03", title: "Мати справу в одному місці", text: "Документи, завдання, дати та важливі дії разом.", detail: "Ви бачите, що готово, чого бракує і що далі." },
      { number: "04", title: "Працювати з обраною особою", text: "Юрист, повірений або помічник бачить лише те, що ви свідомо надасте.", detail: "Доступ видимий, обмежений та може бути скасований." },
    ],
  },
  how: {
    eyebrow: "ПІСЛЯ СТВОРЕННЯ ОБЛІКОВОГО ЗАПИСУ",
    title: "Початок з вашої ситуації, а не з юридичних термінів.",
    lead: "Вам не потрібно знати назви всіх формуларів чи етапів процедури. AzylGo веде роботу короткими кроками.",
    stepsAria: "Три кроки користування AzylGo",
    steps: [
      { number: "01", title: "Вибір способу користування", text: "Ведете власну справу, допомагаєте іншій особі або реєструєтеся як юрист." },
      { number: "02", title: "Додавання того, що вже є", text: "Збираєте документи, важливі дати та основну інформацію про справу." },
      { number: "03", title: "Виконання однієї чіткої дії", text: "Бачите завдання на зараз, нагадування та останню активність у справі." },
    ],
  },
  audience: {
    eyebrow: "ДЛЯ КОГО Є AZYLGO",
    title: "Для людей, які вже перебувають у Польщі.",
    lead: "AzylGo підтримує роботу над справами міжнародного захисту та пов’язаними міграційними питаннями осіб, які перебувають у Польщі.",
    items: [
      "Бажаєте подати заяву на міжнародний захист або процедура вже триває.",
      "Чекаєте на рішення, поклик або інший офіційний лист.",
      "Отримали відмову і потрібно перевірити безпечний наступний крок.",
      "Перебуваєте у триманні або переживаєте про депортацію чи передачу.",
      "Допомагаєте клієнту, близькій особі або підопічному, який перебуває у Польщі.",
    ],
    boundaryTitle: "AzylGo не допомагає в’їхати до Польщі або перетнути кордон.",
    boundaryText: "Ми не організовуємо в’їзд, транспорт, перетин кордону або допомогу на кордоні. Служба призначена для людей, які вже перебувають у Польщі.",
  },
  trust: {
    eyebrow: "ВАШЕ РІШЕННЯ. ВАШІ ІНФОРМАЦІЯ.",
    title: "Ви вирішуєте, хто бачить вашу справу.",
    lead: "AzylGo впорядковує інформацію та допомагає підготувати дію. Це не державний орган ні юридична фірма і не обіцяє результату справи.",
    items: [
      { title: "Захищена робота за входом", text: "Документи, дати та завдання в справі доступні лише в захищеному обліковому записі." },
      { title: "Доступ конкретний", text: "Ви бачите, хто має доступ, до якої справи і з якою метою." },
      { title: "Справи високого ризику потребують людини", text: "Відмова, тримання та термінові терміни чітко позначені для юридичного перегляду людиною." },
    ],
    independence: "AzylGo — незалежний інструмент. Це не вебсайт держави, Прикордонна охорона чи Управління справами іноземців.",
  },
  professionals: {
    eyebrow: "ДЛЯ ЮРИСТІВ, ПОВІРЕНИХ, ФОНДІВ ТА ОРГАНІЗАЦІЙ",
    title: "Працюйте з клієнтами, не втрачаючи справу між листами та месенджерами.",
    lead: "Клієнт може підключити вас до справи та надати вибрані документи, завдання, дати та активність в одному місці.",
    items: [
      "Клієнт завжди бачить, хто має доступ.",
      "Відсутній документ може стати однією чіткою задачею.",
      "Команда може координувати роботу, дати та відповідальність.",
      "Доступ обмежений обраним обсягом і може бути скасований.",
    ],
    action: "Створити професійний обліковий запис",
    note: "Реєстрація не підтверджує автоматично кваліфікацію. Доступ до інформації клієнта завжди вимагає окремого уповноваження.",
  },
  finalCta: {
    eyebrow: "ПОЧАТИ В AZYLGO",
    title: "Створіть обліковий запис та упорядкуйте справу.",
    lead: "Після реєстрації ви виберете спосіб користування AzylGo та перейдете до захищеного onboarding-процесу.",
    primary: "Створити обліковий запис",
    secondary: "Увійти",
  },
  footer: {
    slogan: "Зрозумійте, що відбувається. Знайте, що робити зараз.",
    navigationAria: "Навігація в футері",
    signIn: "Вхід",
    register: "Реєстрація",
    meta: "AzylGo.pl · незалежний проект · 2026",
  },
};

const ru: LandingR1Messages = {
  meta: {
    title: "AzylGo — ваше дело в одном месте",
    description: "AzylGo помогает людям, которые уже находятся в Польше, понять письма, организовать документы и важные даты, а также работать с выбранным юристом или помощником.",
  },
  navigation: {
    brandAria: "AzylGo — главная страница",
    signIn: "Войти",
    register: "Создать аккаунт",
    languageLabel: "Выбрать язык",
  },
  hero: {
    eyebrow: "ДЛЯ ЛЮДЕЙ, КОТОРЫЕ УЖЕ В ПОЛЬШЕ И НУЖДАЮТСЯ В ЗАЩИТЕ",
    title: "Понимайте своё дело. Знайте, что делать дальше.",
    lead: "AzylGo помогает понять письма, организовать документы и важные даты, а также чётко видеть следующее действие.",
    context: "После регистрации защищённый аккаунт собирает дело в одном месте и позволяет подключить выбранного юриста, поверенного или доверенного помощника.",
    primary: "Создать защищённый аккаунт",
    secondary: "У меня уже есть аккаунт",
  },
  productExample: {
    aria: "Пример вида дела в AzylGo после входа",
    demoLabel: "ФИКТИВНЫЙ ПРИМЕР ПОСЛЕ ВХОДА",
    caseLabel: "ВАШЕ ДЕЛО",
    title: "Что важно сейчас",
    lead: "Добавьте все страницы письма. AzylGo хранит документ и следующее действие вместе.",
    actionLabel: "СЛЕДУЮЩЕЕ ДЕЙСТВИЕ",
    actionTitle: "Добавить недостающую страницу",
    actionMeta: "Защищённый аккаунт · около 2 минут",
    dateLabel: "ВАЖНАЯ ДАТА",
    dateTitle: "Дата из письма",
    dateMeta: "Требует проверки до начала отсчёта",
    collaboratorLabel: "ЧЕЛОВЕК, КОТОРЫЙ ПОМОГАЕТ ВАМ",
    collaboratorTitle: "Помощник запросил один документ",
    collaboratorMeta: "Вы видите, кто просит и что он может видеть",
    privacy: "Фиктивные данные. Владелец дела контролирует доступ.",
  },
  benefits: {
    eyebrow: "ЧТО ВЫ ПОЛУЧАЕТЕ В AZYLGO",
    title: "Меньше хаоса. Чётче следующий шаг.",
    lead: "Аккаунт превращает разрозненные письма, фото и сообщения в одно понятное место для дела.",
    items: [
      { number: "01", title: "Понимать письмо", text: "Видите, о чём идёт речь в документе, чего может не хватать и что ещё нужно проверить.", detail: "Объяснение остаётся связано с исходным документом." },
      { number: "02", title: "Видеть важные даты", text: "Сохраняете дату и видите напоминание, прежде чем она настанет.", detail: "Источник и уверенность в дате остаются заметными." },
      { number: "03", title: "Иметь дело в одном месте", text: "Документы, задачи, даты и важные действия вместе.", detail: "Вы видите, что готово, чего не хватает и что дальше." },
      { number: "04", title: "Работать с выбранным человеком", text: "Юрист, поверенный или помощник видит только то, что вы сознательно предоставите.", detail: "Доступ видим, ограничен и может быть отозван." },
    ],
  },
  how: {
    eyebrow: "ПОСЛЕ СОЗДАНИЯ АККАУНТА",
    title: "Начинаете с вашей ситуации, а не с юридических терминов.",
    lead: "Вам не нужно знать названия всех форм и этапов процедуры. AzylGo ведёт работу короткими шагами.",
    stepsAria: "Три шага использования AzylGo",
    steps: [
      { number: "01", title: "Выбор способа использования", text: "Ведёте собственное дело, помогаете другому человеку или регистрируетесь как юрист." },
      { number: "02", title: "Добавление того, что уже есть", text: "Собираете документы, важные даты и основную информацию о деле." },
      { number: "03", title: "Выполнение одного чёткого действия", text: "Видите задачу на сейчас, напоминания и последнюю активность в деле." },
    ],
  },
  audience: {
    eyebrow: "ДЛЯ КОГО ЕСТЬ AZYLGO",
    title: "Для людей, которые уже находятся в Польше.",
    lead: "AzylGo поддерживает работу по делам международной защиты и связанным иммиграционным вопросам лиц, которые находятся в Польше.",
    items: [
      "Желаете подать заявление на международную защиту или процедура уже идёт.",
      "Ждёте решения, повестку или другой официальный документ.",
      "Получили отказ и нужно проверить безопасный следующий шаг.",
      "Находитесь в центре содержания или опасаетесь депортации или передачи.",
      "Помогаете клиенту, близкому человеку или подопечному, который находится в Польше.",
    ],
    boundaryTitle: "AzylGo не помогает въехать в Польшу или пересечь границу.",
    boundaryText: "Мы не организуем въезд, транспорт, пересечение границы или помощь на границе. Сервис предназначен для людей, которые уже находятся в Польше.",
  },
  trust: {
    eyebrow: "ВАШЕ РЕШЕНИЕ. ВАША ИНФОРМАЦИЯ.",
    title: "Вы решаете, кто видит ваше дело.",
    lead: "AzylGo упорядочивает информацию и помогает подготовить действие. Это не государственный орган и не юридическая фирма и не обещает результата дела.",
    items: [
      { title: "Защищённая работа за входом", text: "Документы, даты и задачи в деле доступны только в защищённом аккаунте." },
      { title: "Доступ конкретный", text: "Вы видите, кто имеет доступ, к какому делу и с какой целью." },
      { title: "Дела высокого риска требуют человека", text: "Отказ, задержание и срочные сроки чётко помечены для юридического пересмотра человеком." },
    ],
    independence: "AzylGo — независимый инструмент. Это не государственный веб-сайт, Пограничная служба или Управление по делам иностранных граждан.",
  },
  professionals: {
    eyebrow: "ДЛЯ ЮРИСТОВ, ПОВЕРЕННЫХ, ФОНДОВ И ОРГАНИЗАЦИЙ",
    title: "Работайте с клиентами, не теряя дело между письмами и мессенджерами.",
    lead: "Клиент может подключить вас к делу и предоставить выбранные документы, задачи, даты и активность в одном месте.",
    items: [
      "Клиент всегда видит, кто имеет доступ.",
      "Недостающий документ может стать одной чёткой задачей.",
      "Команда может координировать работу, даты и ответственность.",
      "Доступ ограничен выбранным объёмом и может быть отозван.",
    ],
    action: "Создать профессиональный аккаунт",
    note: "Регистрация не подтверждает автоматически квалификацию. Доступ к информации клиента всегда требует отдельного уполномочия.",
  },
  finalCta: {
    eyebrow: "НАЧАТЬ В AZYLGO",
    title: "Создайте аккаунт и упорядочьте дело.",
    lead: "После регистрации вы выберете способ использования AzylGo и перейдёте к защищённому процессу онбординга.",
    primary: "Создать аккаунт",
    secondary: "Войти",
  },
  footer: {
    slogan: "Понимайте, что происходит. Знайте, что делать сейчас.",
    navigationAria: "Навигация в футере",
    signIn: "Вход",
    register: "Регистрация",
    meta: "AzylGo.pl · независимый проект · 2026",
  },
};

const be: LandingR1Messages = {
  meta: {
    title: "AzylGo — ваша справа ў адным месцы",
    description: "AzylGo дапамагае людзям, якія ўжо ў Польшчы, зразумець лісты, арганізаваць дакументы і важныя даты, а таксама працаваць з выбраным правнікам або памочнікам.",
  },
  navigation: {
    brandAria: "AzylGo — галоўная старонка",
    signIn: "Увайсці",
    register: "Стварыць уліковы запіс",
    languageLabel: "Выбраць мову",
  },
  hero: {
    eyebrow: "ДЛЮ ЛЮДЗЕЙ, ЯКІЯ ЎЖО ў ПОЛЬШЧЫ І ПАТРЭБУЮЦЬ ЗАХІСТУ",
    title: "Зразумейце сваю справу. Ведайце, што рабіць далей.",
    lead: "AzylGo дапамагае зразумець лісты, арганізаваць дакументы і важныя даты, а таксама чытка бачыць наступнае дзеянне.",
    context: "Пасля рэгістрацыі абаронены уліковы запіс збірае справу ў адным месцы і дазваляе падключыць выбранага правніка, прадстаўніка або даверанага памочніка.",
    primary: "Стварыць абаронены уліковы запіс",
    secondary: "У мяне ўжо ёсць уліковы запіс",
  },
  productExample: {
    aria: "Прыклад выгляду справы ў AzylGo пасля ўваходу",
    demoLabel: "ФІКЦЫЙНЫ ПРЫКЛАД ПАСЛЯ ЎВАХОДУ",
    caseLabel: "ВАША СПРАВА",
    title: "Што важна зараз",
    lead: "Дадайце кожную старонку ліста. AzylGo трымае дакумент і наступнае дзеянне разам.",
    actionLabel: "НАСТУПНАЕ ДЗЕЙСТВА",
    actionTitle: "Дадаць адсутную старонку",
    actionMeta: "Абаронены уліковы запіс · прыбліза 2 хвіліны",
    dateLabel: "ВАЖНАЯ ДАТА",
    dateTitle: "Дата з ліста",
    dateMeta: "Трэба праверыць перад пачаткам адліку",
    collaboratorLabel: "АСОБА, ЯКАЯ ДАПАМАГАЕ ВАМ",
    collaboratorTitle: "Памочнік запытаў адзін дакумент",
    collaboratorMeta: "Вы бачыце, хто просіць і што ён можа бачыць",
    privacy: "Фіктыўныя даныя. Уладальнік справы кіруе доступам.",
  },
  benefits: {
    eyebrow: "ШТО ВЫ АТРЫМАЕТЕ ад AZYLGO",
    title: "Менш хаосу. Чыцкей наступны крок.",
    lead: "Уліковы запіс ператварае разсейаныя лісты, фатаграфіі і паведамленні ў адно зразумелае месца для справы.",
    items: [
      { number: "01", title: "Зразумець ліст", text: "Бачыце, пра што йдзе мова ў дакуменце, чаго можа не хапае і што яшчэ трэба праверыць.", detail: "Тлумачэнне застаецца злучаным з зыходным дакументам." },
      { number: "02", title: "Бачыць важныя даты", text: "Захавайце дату і бачыце нагадванне, перш чым яна прыйдзе.", detail: "Зыходжанне і ўпэўненасць у даты застаюцца бачнымі." },
      { number: "03", title: "Мець справу ў адным месцы", text: "Дакументы, заданні, даты і важныя дзеянні разам.", detail: "Вы бачыце, што гатова, чаго не хапае і што далей." },
      { number: "04", title: "Працаваць з выбранай асобай", text: "Правнік, прадстаўнік або памочнік бачыць толькі тое, што вы свядома прадаставіце.", detail: "Доступ бачны, абмежаваны і можа быць адкліканы." },
    ],
  },
  how: {
    eyebrow: "ПАСЛЯ СТВАРЭННЯ ЎЛІЧОВАГА ЗАПІСУ",
    title: "Пачатак з вашай сітуацыі, не ад юрыдычных тэрмінаў.",
    lead: "Вам не трэба ведаць назвы ўсіх формаў і этапаў працэдуры. AzylGo вядзе працу кароткімі крокамі.",
    stepsAria: "Тры крокі выкарыстання AzylGo",
    steps: [
      { number: "01", title: "Выбар спосабу выкарыстання", text: "Вядзеце ўласную справу, дапамагайце іншай асабе або зарэгіструйцеся як правнік." },
      { number: "02", title: "Дадаванне таго, што ўжо ёсць", text: "Збіраеце дакументы, важныя даты і асноўную інфармацыю пра справу." },
      { number: "03", title: "Выкананне аднаго чысткага дзеяння", text: "Бачыце заданне зараз, нагадванні і апошнюю актыўнасць у справе." },
    ],
  },
  audience: {
    eyebrow: "ДЛЯ КОГА ЁСЦЬ AZYLGO",
    title: "Для людзей, якія ўжо ў Польшчы.",
    lead: "AzylGo падтрымлівае працу па справах міжнароднай абароны і звязаных міграцыйных пытанняў асоб, якія перабываюць у Польшчы.",
    items: [
      "Жадаеце падаць заяву на міжнародную абарону або працэдура ўжо ідзе.",
      "Чакаеце рашэння, паклік або іншы афіцыйны ліст.",
      "Атрымалі адмову і трэба праверыць безпечны наступны крок.",
      "Перабываеце ў дэтэнцыі або перажываеце пра дэпартацыю або перадачу.",
      "Дапамагаеце кліенту, блізкай асабе або падпарадкаванаму, які перабывае ў Польшчы.",
    ],
    boundaryTitle: "AzylGo не дапамагае ўjeхаць у Польшчу або перасякнуць мяжу.",
    boundaryText: "Мы не арганізуем ўjeзд, транспарт, перасячэнне мяжы або дапамогу на мяжы. Служба прызначана для людзей, якія ўжо перабываюць у Польшчы.",
  },
  trust: {
    eyebrow: "ВАША РЫШЕННЕ. ВАШЫЯ ІНФАРМАЦЫЯ.",
    title: "Вы вырашаеце, хто бачыць вашу справу.",
    lead: "AzylGo парадкавае інфармацыю і дапамагае падрыхтаваць дзеянне. Гэта не дзяржаўны орган ні юрыдычная фірма і не абяцае вынік справы.",
    items: [
      { title: "Абароненая праца за ўваходам", text: "Дакументы, даты і заданні ў справе даступныя толькі ў абароненым уліковым запісе." },
      { title: "Доступ канкрэтны", text: "Вы бачыце, хто мае доступ, да якой справы і з якім прызначэннем." },
      { title: "Справы высокага рызыкі патрабуюць чалавека", text: "Адмова, дэтэнцыя і тэрміновыя тэрміны чытка пазначаны для юрыдычнага перагляду чалавекам." },
    ],
    independence: "AzylGo — незалежны інструмент. Гэта не вэб-сайт дзяржавы, Піграничняя служба або Управа па справах іноземцаў.",
  },
  professionals: {
    eyebrow: "ДЛЯ ПРАВНІКАЎ, ПРАДСТАЎНІКАЎ, ФОНДАЎ І ОРГАНІЗАЦЫЎ",
    title: "Працуйце з кліентамі, не губляючы справу паміж лістамі і мессенджарамі.",
    lead: "Кліент можа падключыць вас да справы і прадастаўіць выбраныя дакументы, заданні, даты і актыўнасць у адным месцы.",
    items: [
      "Кліент заўсёды бачыць, хто мае доступ.",
      "Адсутны дакумент можа стаць адной чысткай задачай.",
      "Каманда можа коардынаваць працу, даты і адказнасць.",
      "Доступ абмежаваны абраным аб'ёмам і можа быць адкліканы.",
    ],
    action: "Стварыць прафесійны уліковы запіс",
    note: "Рэгістрацыя не падцверджвае аўтаматычна кваліфікацыю. Доступ да інфармацыі кліента заўсёды патрабуе асобнага паўномаччы.",
  },
  finalCta: {
    eyebrow: "ПАЧАЦЬ У AZYLGO",
    title: "Стварыце уліковы запіс і парадкуйце справу.",
    lead: "Пасля рэгістрацыі вы выберыце спосаб выкарыстання AzylGo і перайдзеце да абароненага процесу прыняцця.",
    primary: "Стварыць уліковы запіс",
    secondary: "Увайсці",
  },
  footer: {
    slogan: "Зразумейце, што адбываецца. Ведайце, што рабіць зараз.",
    navigationAria: "Навігацыя ў футеры",
    signIn: "Уваход",
    register: "Рэгістрацыя",
    meta: "AzylGo.pl · незалежны праект · 2026",
  },
};

const fr: LandingR1Messages = {
  meta: {
    title: "AzylGo — votre dossier en un seul endroit",
    description: "AzylGo aide les personnes déjà en Pologne à comprendre les courriers, organiser les documents et les dates importantes, et travailler avec un avocat ou un assistant choisi.",
  },
  navigation: {
    brandAria: "Page d'accueil AzylGo",
    signIn: "Se connecter",
    register: "Créer un compte",
    languageLabel: "Choisir la langue",
  },
  hero: {
    eyebrow: "POUR LES PERSONNES DÉJÀ EN POLOGNE ET BESOIN DE PROTECTION",
    title: "Comprenez votre dossier. Sachez quoi faire ensuite.",
    lead: "AzylGo vous aide à comprendre les courriers, organiser les documents et les dates importantes, et garder la prochaine action claire.",
    context: "Après l'inscription, votre compte protégé regroupe le dossier et vous permet de connecter un avocat, un représentant ou un assistant de confiance.",
    primary: "Créer un compte protégé",
    secondary: "J'ai déjà un compte",
  },
  productExample: {
    aria: "Exemple de vue de dossier AzylGo après la connexion",
    demoLabel: "EXEMPLE FICTIF APRÈS LA CONNEXION",
    caseLabel: "VOTRE DOSSIER",
    title: "Ce qui est important maintenant",
    lead: "Ajoutez chaque page du courrier. AzylGo garde le document et la prochaine action ensemble.",
    actionLabel: "PROCHAINE ACTION",
    actionTitle: "Ajouter la page manquante",
    actionMeta: "Compte protégé · environ 2 minutes",
    dateLabel: "DATE IMPORTANTE",
    dateTitle: "Date du courrier",
    dateMeta: "Doit être vérifiée avant tout délai",
    collaboratorLabel: "PERSONNE VOUS AIDE",
    collaboratorTitle: "Votre assistant a demandé un document",
    collaboratorMeta: "Vous voyez qui a demandé et ce qu'il peut voir",
    privacy: "Données fictives. Le propriétaire du dossier contrôle l'accès.",
  },
  benefits: {
    eyebrow: "CE QUE VOUS GAGNEZ AVEC AZYLGO",
    title: "Moins de chaos. Une prochaine étape plus claire.",
    lead: "Le compte transforme les courriers, photos et messages épars en un seul endroit compréhensible pour le dossier.",
    items: [
      { number: "01", title: "Comprendre un courrier", text: "Voyez de quoi parle le document, ce qui manque et ce qui doit encore être vérifié.", detail: "L'explication reste liée au document source." },
      { number: "02", title: "Voir les dates importantes", text: "Enregistrez une date et voyez un rappel avant qu'elle n'arrive.", detail: "La source et la certitude de la date restent visibles." },
      { number: "03", title: "Avoir le dossier en un seul endroit", text: "Documents, tâches, dates et activités importantes restent ensemble.", detail: "Vous voyez ce qui est prêt, ce qui manque et ce qui suit." },
      { number: "04", title: "Travailler avec une personne choisie", text: "Un avocat, un représentant ou un assistant ne voit que ce que vous partagez volontairement.", detail: "L'accès est visible, limité et révocable." },
    ],
  },
  how: {
    eyebrow: "APRÈS CRÉATION DU COMPTE",
    title: "Commencez par votre situation, pas par le jargon juridique.",
    lead: "Vous n'avez pas besoin de connaître le nom de chaque formulaire ou procédure. AzylGo guide le travail en étapes courtes.",
    stepsAria: "Trois étapes pour utiliser AzylGo",
    steps: [
      { number: "01", title: "Choisir comment vous utilisez AzylGo", text: "Gérez votre propre dossier, aidez une autre personne ou inscrivez-vous comme avocat." },
      { number: "02", title: "Ajouter ce que vous avez déjà", text: "Regroupez les documents, les dates importantes et les informations essentielles du dossier." },
      { number: "03", title: "Faire une prochaine action claire", text: "Voyez la tâche importante maintenant, les rappels et l'activité récente du dossier." },
    ],
  },
  audience: {
    eyebrow: "POUR QUI EST AZYLGO",
    title: "Pour les personnes déjà en Pologne.",
    lead: "AzylGo soutient le travail sur les questions de protection internationale et d'immigration connexes pour les personnes présentes en Pologne.",
    items: [
      "Vous souhaitez demander la protection internationale ou votre procédure est déjà en cours.",
      "Vous attendez une décision, une convocation ou un autre courrier officiel.",
      "Vous avez reçu une demande de refus et devez vérifier la prochaine étape sûre.",
      "Vous êtes en rétention ou craignez une expulsion ou un transfert.",
      "Vous aidez un client, un proche ou un bénéficiaire qui est en Pologne.",
    ],
    boundaryTitle: "AzylGo n'aide pas les personnes à entrer en Pologne ou à traverser la frontière.",
    boundaryText: "Nous n'organisons pas l'entrée, le transport, la traversée de frontière ou l'aide à la frontière. Le service est destiné aux personnes déjà en Pologne.",
  },
  trust: {
    eyebrow: "VOTRE DÉCISION. VOS INFORMATIONS.",
    title: "Vous décidez qui peut voir votre dossier.",
    lead: "AzylGo organise les informations et aide à préparer une action. Ce n'est pas une autorité publique ni un cabinet d'avocats et ne promet pas de résultat.",
    items: [
      { title: "Le travail protégé est derrière la connexion", text: "Les documents, dates et tâches du dossier sont disponibles uniquement dans le compte protégé." },
      { title: "L'accès est spécifique", text: "Vous voyez qui a accès, à quel dossier et à quel fin." },
      { title: "Les questions à haut risque nécessitent une personne", text: "Refus, rétention et délais urgents restent clairement marqués pour un examen juridique humain." },
    ],
    independence: "AzylGo est un outil indépendant. Ce n'est pas un site gouvernemental, la Garde frontalière ni l'Office des Étrangers.",
  },
  professionals: {
    eyebrow: "POUR LES AVOCATS, REPRÉSENTANTS, FONDATIONS ET ORGANISATIONS",
    title: "Travaillez avec les clients sans perdre le dossier entre les emails et les chats.",
    lead: "Un client peut vous connecter à un dossier et partager des documents, tâches, dates et activités choisis en un seul endroit.",
    items: [
      "Le client voit toujours qui a accès.",
      "Un document manquant peut devenir une tâche claire.",
      "Une équipe peut coordonner le travail, les dates et la responsabilité.",
      "L'accès est limité au périmètre choisi et peut être révoqué.",
    ],
    action: "Créer un compte professionnel",
    note: "L'inscription ne vérifie pas automatiquement les qualifications professionnelles. L'accès aux informations du client nécessite toujours une autorisation distincte.",
  },
  finalCta: {
    eyebrow: "COMMENCER DANS AZYLGO",
    title: "Créez un compte et rangez votre dossier.",
    lead: "Après l'inscription, choisissez comment vous utilisez AzylGo et continuez vers le flow d'onboarding protégé.",
    primary: "Créer un compte",
    secondary: "Se connecter",
  },
  footer: {
    slogan: "Comprenez ce qui se passe. Sachez quoi faire maintenant.",
    navigationAria: "Navigation du pied de page",
    signIn: "Connexion",
    register: "Inscription",
    meta: "AzylGo.pl · projet indépendant · 2026",
  },
};

const ar: LandingR1Messages = {
  meta: {
    title: "AzylGo — قضيتك في مكان واحد",
    description: "AzylGo يساعد الأشخاص الموجودين بالفعل في بولندا على فهم الرسائل وتنظيم الوثائق والتواريخ المهمة والعمل مع محامٍ أو مساعد مختار.",
  },
  navigation: {
    brandAria: "صفحة AzylGo الرئيسية",
    signIn: "تسجيل الدخول",
    register: "إنشاء حساب",
    languageLabel: "اختيار اللغة",
  },
  hero: {
    eyebrow: "للأشخاص الموجودين بالفعل في بولندا وبحاجة إلى الحماية",
    title: "افهم قضيتك. اعرف ما يجب فعله بعد ذلك.",
    lead: "AzylGo يساعدك على فهم الرسائل وتنظيم الوثائق والتواريخ المهمة والحفاظ على الخطوة التالية واضحة.",
    context: "بعد التسجيل، يجمع حسابك المحمي القضية في مكان واحد ويتيح لك الاتصال بمحامٍ أو ممثل أو مساعد موثوق به مختار.",
    primary: "إنشاء حساب محمي",
    secondary: "لدي حساب بالفعل",
  },
  productExample: {
    aria: "مثال لعرض قضية AzylGo بعد تسجيل الدخول",
    demoLabel: "مثال وهمي بعد تسجيل الدخول",
    caseLabel: "قضيتك",
    title: "ما يهم الآن",
    lead: "أضف كل صفحة من الرسالة. يحتفظ AzylGo بالوثيقة والخطوة التالية معًا.",
    actionLabel: "الخطوة التالية",
    actionTitle: "إضافة الصفحة الناقصة",
    actionMeta: "حساب محمي · حوالي دقيقتين",
    dateLabel: "تاريخ مهم",
    dateTitle: "التاريخ من الرسالة",
    dateMeta: "يجب التحقق منه قبل بدء العد التنازلي",
    collaboratorLabel: "الشخص الذي يساعدك",
    collaboratorTitle: "طلب مساعدك وثيقة واحدة",
    collaboratorMeta: "ترى من طلب ما وما الذي قد يراه",
    privacy: "بيانات وهمية. يتحكم صاحب القضية في الوصول.",
  },
  benefits: {
    eyebrow: "ماذا يمنحك AzylGo",
    title: "فوضى أقل. خطوة تالية أوضح.",
    lead: "يحوّل الحساب الرسائل والصور والرسائل المبعثرة إلى مكان واحد لفهم القضية.",
    items: [
      { number: "01", title: "فهم رسالة", text: "ترى ما يدور حوله المستند وما قد يفتقده وما لا يزال بحاجة إلى التحقق منه.", detail: "يظل الشرح مرتبطًا بالمستند المصدر." },
      { number: "02", title: "إبقاء التواريخ المهمة ظاهرة", text: "احفظ تاريخًا وانظر إلى تذكير قبل حدوثه.", detail: "يبقى المصدر واليقين من التاريخ ظاهرين." },
      { number: "03", title: "الاحتفاظ بالقضية معًا", text: "تبقى الوثائق والمهام والتواريخ والأنشطة المهمة في مكان واحد.", detail: "يمكنك رؤية ما هو جاهز وما يفتقده وما هو التالي." },
      { number: "04", title: "العمل مع شخص مختار", text: "يرى المحامي أو الممثل أو المساعد فقط ما تشاركه عن قصد.", detail: "الوصول مرئي ومحدود وقابل للإلغاء." },
    ],
  },
  how: {
    eyebrow: "بعد إنشاء حساب",
    title: "ابدأ بوضعك وليس بالمصطلحات القانونية.",
    lead: "لا تحتاج إلى معرفة اسم كل نموذج أو إجراء. AzylGo يوجه العمل في خطوات قصيرة.",
    stepsAria: "ثلاث خطوات لاستخدام AzylGo",
    steps: [
      { number: "01", title: "اختيار كيفية استخدام AzylGo", text: "إدارة قضيتك الخاصة أو مساعدة شخص آخر أو التسجيل كمحامٍ." },
      { number: "02", title: "إضافة ما لديك بالفعل", text: "اجمع الوثائق والتواريخ المهمة والمعلومات الأساسية عن القضية معًا." },
      { number: "03", title: "قم بخطوة تالية واضحة واحدة", text: "انظر إلى المهمة المهمة الآن والتذكيرات والنشاط الأخير في القضية." },
    ],
  },
  audience: {
    eyebrow: "لمن هو AzylGo",
    title: "للأشخاص الموجودين بالفعل في بولندا.",
    lead: "يدعم AzylGo العمل في قضايا الحماية الدولية ومسائل الهجرة ذات الصلة للأشخاص الموجودين في بولندا.",
    items: [
      "تريد تقديم طلب للحماية الدولية أو إجراؤك قد بدأ بالفعل.",
      "أنت تنتظر قرارًا أو استدعاء أو رسالة رسمية أخرى.",
      "لقد تلقيت رفضًا وتحتاج إلى التحقق من الخطوة الآمنة التالية.",
      "أنت في احتجاز أو تقلق بشأن الترحيل أو النقل.",
      "تساعد عميلًا أو شخصًا مقربًا أو مستفيدًا موجودًا في بولندا.",
    ],
    boundaryTitle: "AzylGo لا يساعد الأشخاص في الدخول إلى بولندا أو عبور الحدود.",
    boundaryText: "لا ننظم الدخول أو النقل أو عبور الحدود أو المساعدة على الحدود. الخدمة للأشخاص الموجودين بالفعل في بولندا.",
  },
  trust: {
    eyebrow: "قرارك. معلوماتك.",
    title: "أنت تقرّر من يرى قضيتك.",
    lead: "يُنظّم AzylGo المعلومات ويساعد في إعداد عمل. وليس سلطة حكومية أو مكتب محاماة ولا يضمن نتيجة.",
    items: [
      { title: "العمل المحمي يكون خلف تسجيل الدخول", text: "الوثائق والتواريخ والمهام في القضية متاحة فقط في الحساب المحمي." },
      { title: "الوصول محدد", text: "يمكنك رؤية من لديه حق الوصول وإلى أي قضية ولأي غرض." },
      { title: "قضايا عالية المخاطر تحتاج إلى شخص", text: "الرفض والاحتجاز والمواعيد النهائية تظل معلمة بوضوح للمراجعة القانونية البشرية." },
    ],
    independence: "هذا ليس موقعًا حكوميًا ولا تابعًا لحرس الحدود أو مكتب شؤون الأجانب.",
  },
  professionals: {
    eyebrow: "للمحامين والممثلين والمؤسسات والمنظمات",
    title: "اعمل مع العملاء دون فقدان القضية بين رسائل البريد الإلكتروني والمحادثات.",
    lead: "يمكن للعميل ربطك بالقضية ومشاركة الوثائق والمهام والتواريخ والنشاط المختارة في مكان واحد.",
    items: [
      "العميل يرى دائمًا من لديه حق الوصول.",
      "يمكن أن تصبح الوثيقة الناقصة مهمة واضحة واحدة.",
      "يمكن للفريق تنسيق العمل والتواريخ والمسؤولية.",
      "الوصول محدود بالنطاق المختار ويمكن إلغاؤه.",
    ],
    action: "إنشاء حساب مهني",
    note: "التسجيل لا يؤكد المؤهلات المهنية تلقائيًا. الوصول إلى معلومات العميل يتطلب دائمًا تفويضًا منفصلًا.",
  },
  finalCta: {
    eyebrow: "ابدأ في AzylGo",
    title: "أنشئ حسابًا ونظّم القضية.",
    lead: "بعد التسجيل، اختر كيفية استخدام AzylGo وتابع إعداد حسابك المحمي.",
    primary: "إنشاء حساب",
    secondary: "تسجيل الدخول",
  },
  footer: {
    slogan: "افهم ما يجري. اعرف ما يجب فعله الآن.",
    navigationAria: "تنقل تذييل الصفحة",
    signIn: "تسجيل الدخول",
    register: "التسجيل",
    meta: "AzylGo.pl · مشروع مستقل · 2026",
  },
};

const faAf: LandingR1Messages = {
  meta: {
    title: "AzylGo — پرونده شما در یک‌جا",
    description: "AzylGo به افرادی که اکنون در لهستان هستند کمک می‌کند نامه‌ها را بفهمند، اسناد و تاریخ‌های مهم را منظم کنند و با وکیل یا کمک‌کننده مورد اعتماد خود کار کنند.",
  },
  navigation: {
    brandAria: "صفحه اصلی AzylGo",
    signIn: "ورود",
    register: "ایجاد حساب",
    languageLabel: "انتخاب زبان",
  },
  hero: {
    eyebrow: "برای افرادی که اکنون در لهستان هستند و به حمایت نیاز دارند",
    title: "پرونده‌تان را بفهمید. بدانید گام بعدی چیست.",
    lead: "AzylGo کمک می‌کند نامه‌ها را بفهمید، اسناد و تاریخ‌های مهم را منظم کنید و گام بعدی را روشن ببینید.",
    context: "پس از ثبت‌نام، حساب محافظت‌شده شما همه بخش‌های پرونده را در یک‌جا نگه می‌دارد و اجازه می‌دهد وکیل، نماینده یا کمک‌کننده مورد اعتماد خود را وصل کنید.",
    primary: "ایجاد حساب محافظت‌شده",
    secondary: "از قبل حساب دارم",
  },
  productExample: {
    aria: "نمونه نمای پرونده در AzylGo پس از ورود",
    demoLabel: "نمونه فرضی پس از ورود",
    caseLabel: "پرونده شما",
    title: "اکنون چه چیزی مهم است",
    lead: "تمام صفحه‌های نامه را اضافه کنید. AzylGo سند و گام بعدی را در کنار هم نگه می‌دارد.",
    actionLabel: "گام بعدی",
    actionTitle: "صفحه گمشده را اضافه کنید",
    actionMeta: "حساب محافظت‌شده · حدود ۲ دقیقه",
    dateLabel: "تاریخ مهم",
    dateTitle: "تاریخ نوشته‌شده در نامه",
    dateMeta: "پیش از آغاز هر شمارش مهلت باید بررسی شود",
    collaboratorLabel: "شخصی که به شما کمک می‌کند",
    collaboratorTitle: "کمک‌کننده شما یک سند را درخواست کرده است",
    collaboratorMeta: "می‌بینید چه کسی درخواست کرده و به چه چیزی دسترسی دارد",
    privacy: "داده‌ها فرضی‌اند. صاحب پرونده دسترسی را کنترل می‌کند.",
  },
  benefits: {
    eyebrow: "AzylGo چه کمکی می‌کند",
    title: "بی‌نظمی کمتر. گام بعدی روشن‌تر.",
    lead: "حساب، نامه‌ها، عکس‌ها و پیام‌های پراکنده را به یک محل قابل فهم برای پرونده تبدیل می‌کند.",
    items: [
      { number: "01", title: "نامه را بفهمید", text: "می‌بینید سند درباره چیست، چه چیزی ممکن است کم باشد و چه چیزی هنوز باید بررسی شود.", detail: "توضیح همیشه به سند اصلی پیوند دارد." },
      { number: "02", title: "تاریخ‌های مهم را ببینید", text: "تاریخ را ذخیره کنید و پیش از رسیدن آن یادآوری دریافت کنید.", detail: "منبع و میزان اطمینان تاریخ قابل مشاهده می‌ماند." },
      { number: "03", title: "پرونده را در یک‌جا نگه دارید", text: "اسناد، وظایف، تاریخ‌ها و فعالیت‌های مهم در کنار هم می‌مانند.", detail: "می‌بینید چه چیزی آماده است، چه چیزی کم است و گام بعدی چیست." },
      { number: "04", title: "با شخص انتخاب‌شده کار کنید", text: "وکیل، نماینده یا کمک‌کننده فقط چیزی را می‌بیند که خودتان آگاهانه شریک می‌کنید.", detail: "دسترسی روشن، محدود و قابل لغو است." },
    ],
  },
  how: {
    eyebrow: "پس از ایجاد حساب",
    title: "از وضعیت خود آغاز کنید، نه از اصطلاحات حقوقی.",
    lead: "لازم نیست نام همه فورم‌ها یا مراحل را بدانید. AzylGo کار را در گام‌های کوتاه پیش می‌برد.",
    stepsAria: "سه گام استفاده از AzylGo",
    steps: [
      { number: "01", title: "روش استفاده را انتخاب کنید", text: "پرونده خود را مدیریت کنید، به شخص دیگری کمک کنید یا به‌عنوان وکیل ثبت‌نام کنید." },
      { number: "02", title: "چیزهایی را که دارید اضافه کنید", text: "اسناد، تاریخ‌های مهم و اطلاعات اساسی پرونده را در یک‌جا جمع کنید." },
      { number: "03", title: "یک گام روشن بردارید", text: "وظیفه مهم کنونی، یادآوری‌ها و فعالیت اخیر پرونده را ببینید." },
    ],
  },
  audience: {
    eyebrow: "AzylGo برای چه کسانی است",
    title: "برای افرادی که اکنون در لهستان هستند.",
    lead: "AzylGo کار روی پرونده‌های حمایت بین‌المللی و موضوعات مهاجرتی مرتبط را برای افراد حاضر در لهستان پشتیبانی می‌کند.",
    items: [
      "می‌خواهید برای حمایت بین‌المللی درخواست بدهید یا روند پرونده شما آغاز شده است.",
      "منتظر تصمیم، احضاریه یا نامه رسمی دیگری هستید.",
      "تصمیم منفی گرفته‌اید و باید گام امن بعدی را بررسی کنید.",
      "در بازداشت هستید یا درباره اخراج یا انتقال نگرانید.",
      "به موکل، نزدیک یا مددجویی که در لهستان است کمک می‌کنید.",
    ],
    boundaryTitle: "AzylGo برای ورود به لهستان یا عبور از مرز کمک نمی‌کند.",
    boundaryText: "ما ورود، ترانسپورت، عبور از مرز یا کمک در مرز را سازمان‌دهی نمی‌کنیم. این خدمت برای افرادی است که اکنون در لهستان هستند.",
  },
  trust: {
    eyebrow: "تصمیم شما. اطلاعات شما.",
    title: "شما تعیین می‌کنید چه کسی پرونده‌تان را ببیند.",
    lead: "AzylGo اطلاعات را منظم می‌کند و برای آماده‌کردن یک اقدام کمک می‌کند. این ابزار اداره دولتی یا دفتر وکالت نیست و نتیجه پرونده را تضمین نمی‌کند.",
    items: [
      { title: "کار محافظت‌شده پس از ورود در دسترس است", text: "اسناد، تاریخ‌ها و وظایف پرونده فقط در حساب محافظت‌شده در دسترس‌اند." },
      { title: "دسترسی مشخص است", text: "می‌بینید چه کسی، به کدام پرونده و برای چه هدفی دسترسی دارد." },
      { title: "پرونده‌های پرخطر به بررسی انسانی نیاز دارند", text: "تصمیم منفی، بازداشت و مهلت‌های فوری برای بررسی حقوقی توسط انسان به‌روشنی علامت‌گذاری می‌شوند." },
    ],
    independence: "AzylGo یک ابزار مستقل است. این وب‌سایت دولتی، گارد مرزی یا اداره امور اتباع خارجی نیست.",
  },
  professionals: {
    eyebrow: "برای وکلا، نمایندگان، بنیادها و سازمان‌ها",
    title: "با موکلان کار کنید، بدون آن‌که پرونده میان ایمیل‌ها و پیام‌ها گم شود.",
    lead: "موکل می‌تواند شما را به پرونده وصل کند و اسناد، وظایف، تاریخ‌ها و فعالیت‌های انتخاب‌شده را در یک‌جا شریک سازد.",
    items: [
      "موکل همیشه می‌بیند چه کسی دسترسی دارد.",
      "سند گمشده می‌تواند به یک وظیفه روشن تبدیل شود.",
      "تیم می‌تواند کار، تاریخ‌ها و مسئولیت را هماهنگ کند.",
      "دسترسی به محدوده انتخاب‌شده محدود است و می‌توان آن را لغو کرد.",
    ],
    action: "ایجاد حساب حرفه‌ای",
    note: "ثبت‌نام، صلاحیت حرفه‌ای را خودکار تأیید نمی‌کند. دسترسی به اطلاعات موکل همیشه به اجازه جداگانه نیاز دارد.",
  },
  finalCta: {
    eyebrow: "آغاز در AzylGo",
    title: "حساب بسازید و پرونده را منظم کنید.",
    lead: "پس از ثبت‌نام، روش استفاده از AzylGo را انتخاب کنید و تنظیم امن حساب را ادامه دهید.",
    primary: "ایجاد حساب",
    secondary: "ورود",
  },
  footer: {
    slogan: "بفهمید چه می‌گذرد. بدانید اکنون چه کنید.",
    navigationAria: "راهنمای پایین صفحه",
    signIn: "ورود",
    register: "ثبت‌نام",
    meta: "AzylGo.pl · پروژه مستقل · 2026",
  },
};

const faIr: LandingR1Messages = {
  meta: {
    title: "AzylGo — پرونده شما در یک جا",
    description: "AzylGo به افرادی که اکنون در لهستان هستند کمک می‌کند نامه‌ها را بفهمند، مدارک و تاریخ‌های مهم را سامان دهند و با وکیل یا فرد مورد اعتماد خود همکاری کنند.",
  },
  navigation: {
    brandAria: "صفحه اصلی AzylGo",
    signIn: "ورود",
    register: "ساخت حساب",
    languageLabel: "انتخاب زبان",
  },
  hero: {
    eyebrow: "برای افرادی که اکنون در لهستان هستند و به حمایت نیاز دارند",
    title: "پرونده‌تان را بفهمید. بدانید قدم بعدی چیست.",
    lead: "AzylGo کمک می‌کند نامه‌ها را بفهمید، مدارک و تاریخ‌های مهم را مرتب کنید و قدم بعدی را روشن ببینید.",
    context: "پس از ثبت‌نام، حساب امن شما همه بخش‌های پرونده را در یک جا نگه می‌دارد و اجازه می‌دهد وکیل، نماینده یا فرد مورد اعتماد خود را متصل کنید.",
    primary: "ساخت حساب امن",
    secondary: "از قبل حساب دارم",
  },
  productExample: {
    aria: "نمونه نمای پرونده در AzylGo پس از ورود",
    demoLabel: "نمونه فرضی پس از ورود",
    caseLabel: "پرونده شما",
    title: "الان چه چیزی مهم است",
    lead: "همه صفحه‌های نامه را اضافه کنید. AzylGo مدرک و قدم بعدی را کنار هم نگه می‌دارد.",
    actionLabel: "قدم بعدی",
    actionTitle: "صفحه گمشده را اضافه کنید",
    actionMeta: "حساب امن · حدود ۲ دقیقه",
    dateLabel: "تاریخ مهم",
    dateTitle: "تاریخ درج‌شده در نامه",
    dateMeta: "پیش از شروع هر شمارش مهلت باید بررسی شود",
    collaboratorLabel: "فردی که به شما کمک می‌کند",
    collaboratorTitle: "همراه شما یک مدرک را درخواست کرده است",
    collaboratorMeta: "می‌بینید چه کسی درخواست کرده و به چه چیزی دسترسی دارد",
    privacy: "داده‌ها فرضی‌اند. صاحب پرونده دسترسی را کنترل می‌کند.",
  },
  benefits: {
    eyebrow: "AzylGo چه کمکی می‌کند",
    title: "آشفتگی کمتر. قدم بعدی روشن‌تر.",
    lead: "حساب، نامه‌ها، عکس‌ها و پیام‌های پراکنده را به یک محل قابل فهم برای پرونده تبدیل می‌کند.",
    items: [
      { number: "01", title: "نامه را بفهمید", text: "می‌بینید مدرک درباره چیست، چه چیزی ممکن است کم باشد و چه چیزی هنوز باید بررسی شود.", detail: "توضیح همیشه به مدرک اصلی متصل می‌ماند." },
      { number: "02", title: "تاریخ‌های مهم را ببینید", text: "تاریخ را ذخیره کنید و پیش از رسیدن آن یادآوری بگیرید.", detail: "منبع و میزان اطمینان تاریخ قابل مشاهده می‌ماند." },
      { number: "03", title: "پرونده را در یک جا نگه دارید", text: "مدارک، کارها، تاریخ‌ها و فعالیت‌های مهم کنار هم می‌مانند.", detail: "می‌بینید چه چیزی آماده است، چه چیزی کم است و قدم بعدی چیست." },
      { number: "04", title: "با فرد انتخاب‌شده همکاری کنید", text: "وکیل، نماینده یا همراه فقط چیزی را می‌بیند که خودتان آگاهانه به اشتراک می‌گذارید.", detail: "دسترسی روشن، محدود و قابل لغو است." },
    ],
  },
  how: {
    eyebrow: "پس از ساخت حساب",
    title: "از وضعیت خود شروع کنید، نه از اصطلاحات حقوقی.",
    lead: "لازم نیست نام همه فرم‌ها یا مراحل را بدانید. AzylGo کار را در قدم‌های کوتاه پیش می‌برد.",
    stepsAria: "سه قدم استفاده از AzylGo",
    steps: [
      { number: "01", title: "روش استفاده را انتخاب کنید", text: "پرونده خود را مدیریت کنید، به فرد دیگری کمک کنید یا به‌عنوان وکیل ثبت‌نام کنید." },
      { number: "02", title: "چیزهایی را که دارید اضافه کنید", text: "مدارک، تاریخ‌های مهم و اطلاعات اصلی پرونده را در یک جا جمع کنید." },
      { number: "03", title: "یک قدم روشن بردارید", text: "کار مهم فعلی، یادآوری‌ها و فعالیت اخیر پرونده را ببینید." },
    ],
  },
  audience: {
    eyebrow: "AzylGo برای چه کسانی است",
    title: "برای افرادی که اکنون در لهستان هستند.",
    lead: "AzylGo کار روی پرونده‌های حمایت بین‌المللی و موضوعات مهاجرتی مرتبط را برای افراد حاضر در لهستان پشتیبانی می‌کند.",
    items: [
      "می‌خواهید برای حمایت بین‌المللی درخواست بدهید یا رسیدگی به پرونده شما شروع شده است.",
      "منتظر تصمیم، احضاریه یا نامه رسمی دیگری هستید.",
      "تصمیم منفی گرفته‌اید و باید قدم امن بعدی را بررسی کنید.",
      "در بازداشت هستید یا درباره اخراج یا انتقال نگرانید.",
      "به موکل، نزدیک یا مددجویی که در لهستان است کمک می‌کنید.",
    ],
    boundaryTitle: "AzylGo برای ورود به لهستان یا عبور از مرز کمک نمی‌کند.",
    boundaryText: "ما ورود، جابه‌جایی، عبور از مرز یا کمک در مرز را سازمان‌دهی نمی‌کنیم. این خدمت برای افرادی است که اکنون در لهستان هستند.",
  },
  trust: {
    eyebrow: "تصمیم شما. اطلاعات شما.",
    title: "شما تعیین می‌کنید چه کسی پرونده‌تان را ببیند.",
    lead: "AzylGo اطلاعات را مرتب می‌کند و برای آماده‌کردن یک اقدام کمک می‌کند. این ابزار نهاد دولتی یا دفتر وکالت نیست و نتیجه پرونده را تضمین نمی‌کند.",
    items: [
      { title: "کار امن پس از ورود در دسترس است", text: "مدارک، تاریخ‌ها و کارهای پرونده فقط در حساب امن در دسترس‌اند." },
      { title: "دسترسی مشخص است", text: "می‌بینید چه کسی، به کدام پرونده و برای چه هدفی دسترسی دارد." },
      { title: "پرونده‌های پرخطر به بررسی انسانی نیاز دارند", text: "تصمیم منفی، بازداشت و مهلت‌های فوری برای بررسی حقوقی توسط انسان به‌روشنی مشخص می‌شوند." },
    ],
    independence: "AzylGo یک ابزار مستقل است. این وب‌سایت دولتی، مرزبانی لهستان یا اداره امور اتباع خارجی نیست.",
  },
  professionals: {
    eyebrow: "برای وکلا، نمایندگان، بنیادها و سازمان‌ها",
    title: "با موکلان کار کنید، بدون آن‌که پرونده میان ایمیل‌ها و پیام‌ها گم شود.",
    lead: "موکل می‌تواند شما را به پرونده متصل کند و مدارک، کارها، تاریخ‌ها و فعالیت‌های انتخاب‌شده را در یک جا به اشتراک بگذارد.",
    items: [
      "موکل همیشه می‌بیند چه کسی دسترسی دارد.",
      "مدرک گمشده می‌تواند به یک کار روشن تبدیل شود.",
      "تیم می‌تواند کار، تاریخ‌ها و مسئولیت را هماهنگ کند.",
      "دسترسی به محدوده انتخاب‌شده محدود است و می‌توان آن را لغو کرد.",
    ],
    action: "ساخت حساب حرفه‌ای",
    note: "ثبت‌نام، صلاحیت حرفه‌ای را خودکار تأیید نمی‌کند. دسترسی به اطلاعات موکل همیشه به اجازه جداگانه نیاز دارد.",
  },
  finalCta: {
    eyebrow: "شروع در AzylGo",
    title: "حساب بسازید و پرونده را مرتب کنید.",
    lead: "پس از ثبت‌نام، روش استفاده از AzylGo را انتخاب کنید و راه‌اندازی امن حساب را ادامه دهید.",
    primary: "ساخت حساب",
    secondary: "ورود",
  },
  footer: {
    slogan: "بفهمید چه می‌گذرد. بدانید الان چه کار کنید.",
    navigationAria: "راهنمای پایین صفحه",
    signIn: "ورود",
    register: "ثبت‌نام",
    meta: "AzylGo.pl · پروژه مستقل · 2026",
  },
};

// The feature branch deliberately starts with explicit temporary English aliases.
// A bounded localization task must replace every alias with a complete native-language
// object before this file can pass the landing locale-parity gate or be merged.
export const landingR1LocaleRegistry: Record<AzylGoLocale, LandingR1Messages> = {
  en,
  pl,
  uk: uk,
  ru: ru,
  be: be,
  fr: fr,
  ar: ar,
  "fa-AF": faAf,
  "fa-IR": faIr,
  ps: en,
  ur: en,
  so: en,
  am: en,
};

export function landingR1Messages(locale: AzylGoLocale) {
  return landingR1LocaleRegistry[locale];
}
