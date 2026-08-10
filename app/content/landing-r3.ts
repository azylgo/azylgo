import type { AzylGoLocale } from "../../lib/azylgo-locale";

type Problem = {
  title: string;
};

type Outcome = {
  number: string;
  title: string;
  text: string;
};

type UseCase = {
  question: string;
  answer: string;
};

type Step = {
  number: string;
  title: string;
  text: string;
};

type CaseItem = {
  label: string;
  value: string;
  status: string;
};

type ProfessionalItem = {
  title: string;
  text: string;
};

export type LandingR3Messages = {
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
    identity: string;
    title: string;
    lead: string;
    scope: string;
    primary: string;
    secondary: string;
  };
  problems: {
    aria: string;
    label: string;
    items: readonly [Problem, Problem, Problem, Problem, Problem, Problem];
  };
  outcomes: {
    eyebrow: string;
    title: string;
    lead: string;
    items: readonly [Outcome, Outcome, Outcome, Outcome];
  };
  useCases: {
    eyebrow: string;
    title: string;
    lead: string;
    items: readonly [UseCase, UseCase, UseCase, UseCase, UseCase, UseCase];
  };
  how: {
    eyebrow: string;
    title: string;
    lead: string;
    stepsAria: string;
    items: readonly [Step, Step, Step];
  };
  caseSpace: {
    eyebrow: string;
    title: string;
    lead: string;
    panelAria: string;
    caseLabel: string;
    caseTitle: string;
    items: readonly [CaseItem, CaseItem, CaseItem, CaseItem, CaseItem];
    activityLabel: string;
    activity: string;
    activityMeta: string;
  };
  scope: {
    eyebrow: string;
    title: string;
    lead: string;
    boundaryTitle: string;
    boundaryText: string;
    independence: string;
    humanReview: string;
  };
  professionals: {
    eyebrow: string;
    status: string;
    title: string;
    lead: string;
    items: readonly [ProfessionalItem, ProfessionalItem, ProfessionalItem, ProfessionalItem];
    clientControl: string;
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

const pl: LandingR3Messages = {
  meta: {
    title: "AzylGo — zrozum swoją sprawę i następny krok",
    description: "AzylGo pomaga osobom, które są już w Polsce, zrozumieć pisma, wnioski, terminy i sprawy związane z ochroną, pobytem lub detencją.",
  },
  navigation: {
    brandAria: "AzylGo — strona główna",
    signIn: "Zaloguj się",
    register: "Zacznij",
    languageLabel: "Wybierz język",
  },
  hero: {
    eyebrow: "NIEZALEŻNY POMOCNIK DLA OSÓB, KTÓRE SĄ JUŻ W POLSCE",
    identity: "AzylGo pomaga cudzoziemcom i osobom potrzebującym ochrony.",
    title: "Masz sprawę w Polsce i nie wiesz, co zrobić dalej?",
    lead: "Pomożemy Ci zrozumieć pismo, znaleźć ważny termin, uporządkować dokumenty i zobaczyć jeden następny krok — prostymi słowami.",
    scope: "Ochrona międzynarodowa, pobyt, wnioski, decyzje, detencja, deportacja i inne sprawy urzędowe.",
    primary: "Zacznij w AzylGo",
    secondary: "Mam już konto",
  },
  problems: {
    aria: "Przykładowe sytuacje, w których pomaga AzylGo",
    label: "MOŻESZ BYĆ W TAKIEJ SYTUACJI",
    items: [
      { title: "Dostałem pismo i nie rozumiem, czego urząd ode mnie chce." },
      { title: "Nie wiem, jaki wniosek lub dokument mam złożyć." },
      { title: "Nie wiem, ile mam czasu i czy grozi mi spóźnienie." },
      { title: "Jestem w detencji albo obawiam się deportacji lub przekazania." },
      { title: "Mam odmowę i nie wiem, co mogę zrobić dalej." },
      { title: "Czekam na decyzję, świadczenie lub odpowiedź urzędu." },
    ],
  },
  outcomes: {
    eyebrow: "CO ROBI AZYLGO",
    title: "Nie musisz znać prawa, żeby zacząć.",
    lead: "AzylGo porządkuje trudną sprawę w kilka zrozumiałych elementów. Zawsze widzisz, co wiadomo, co trzeba sprawdzić i co zrobić teraz.",
    items: [
      { number: "01", title: "Wyjaśnia pismo", text: "Pokazuje prostymi słowami, czego dotyczy dokument i czego urząd może oczekiwać." },
      { number: "02", title: "Pomaga pilnować terminu", text: "Łączy ważną datę z dokumentem i przypomina, zanim będzie za późno." },
      { number: "03", title: "Porządkuje sprawę", text: "Dokumenty, wnioski, zadania i historia działań są razem, a nie w wielu wiadomościach." },
      { number: "04", title: "Łączy z wybraną pomocą", text: "Możesz udostępnić potrzebną część sprawy prawnikowi, pełnomocnikowi lub zaufanej osobie." },
    ],
  },
  useCases: {
    eyebrow: "Z CZYM MOŻESZ PRZYJŚĆ",
    title: "Zaczynamy od Twojego pytania, nie od nazwy procedury.",
    lead: "Nie musisz wiedzieć, jak nazywa się formularz ani który urząd prowadzi sprawę. Powiedz, czego nie rozumiesz.",
    items: [
      { question: "Co oznacza to pismo?", answer: "AzylGo pomaga rozłożyć dokument na prostą informację, ważną datę i następne działanie." },
      { question: "Jaki wniosek mam przygotować?", answer: "Zobaczysz, jakie informacje i dokumenty mogą być potrzebne oraz co wymaga sprawdzenia." },
      { question: "Czy mam termin?", answer: "Data pozostaje połączona ze źródłem, a nie ukryta w przypadkowej notatce." },
      { question: "Co mogę zrobić w detencji?", answer: "Sprawa zostaje oznaczona jako pilna i kierowana do sprawdzenia przez człowieka." },
      { question: "Co dalej po odmowie?", answer: "AzylGo porządkuje decyzję, możliwe terminy i dokumenty potrzebne do konsultacji prawnej." },
      { question: "Jak przekazać dokument prawnikowi?", answer: "Udostępniasz konkretną sprawę i widzisz, kto ma dostęp oraz czego jeszcze potrzebuje." },
    ],
  },
  how: {
    eyebrow: "JAK WYGLĄDA POMOC",
    title: "Trzy proste kroki po zalogowaniu.",
    lead: "Bez długiego formularza na stronie głównej. Konto otwiera chronione miejsce, w którym zaczynasz od tego, co już masz.",
    stepsAria: "Trzy kroki korzystania z AzylGo",
    items: [
      { number: "01", title: "Dodajesz pismo albo opisujesz sytuację", text: "Może to być zdjęcie dokumentu, podstawowa informacja o sprawie lub pytanie, od którego chcesz zacząć." },
      { number: "02", title: "Widzisz wyjaśnienie i następny krok", text: "AzylGo pokazuje, co jest ważne, czego brakuje i co trzeba potwierdzić." },
      { number: "03", title: "Trzymasz wszystko w jednej sprawie", text: "Dokumenty, daty, zadania i współpraca z osobą pomagającą pozostają razem." },
    ],
  },
  caseSpace: {
    eyebrow: "JEDNA SPRAWA. WSZYSTKO POD RĘKĄ.",
    title: "Nie szukasz już między zdjęciami, czatami i kartkami.",
    lead: "W jednym widoku widzisz dokumenty, ważne daty, zadania, ostatnie działania i osoby, które mają dostęp.",
    panelAria: "Przykładowy, nieinteraktywny widok sprawy w AzylGo",
    caseLabel: "PRZYKŁADOWA SPRAWA",
    caseTitle: "Co jest ważne teraz",
    items: [
      { label: "Dokumenty", value: "Pisma, zdjęcia i załączniki", status: "2 dodane" },
      { label: "Ważne daty", value: "Daty z dokumentów i przypomnienia", status: "1 do sprawdzenia" },
      { label: "Następny krok", value: "Jedna rzecz do zrobienia teraz", status: "Dodaj stronę" },
      { label: "Historia", value: "Kto i kiedy coś dodał lub sprawdził", status: "Dzisiaj" },
      { label: "Dostęp", value: "Prawnik lub pomocnik widzi tylko wybrany zakres", status: "1 osoba" },
    ],
    activityLabel: "OSTATNIA ZMIANA",
    activity: "Osoba pomagająca poprosiła o brakującą stronę pisma.",
    activityMeta: "Dane przykładowe · właściciel sprawy kontroluje dostęp",
  },
  scope: {
    eyebrow: "PROSTO, ALE UCZCIWIE",
    title: "AzylGo pomaga zrozumieć i uporządkować sprawę. Nie obiecuje wyniku.",
    lead: "Narzędzie nie zastępuje prawnika ani decyzji urzędu. Pokazuje, co wymaga sprawdzenia i kiedy potrzebna jest pomoc człowieka.",
    boundaryTitle: "AzylGo jest dla osób, które już znajdują się w Polsce.",
    boundaryText: "Nie organizujemy wjazdu, transportu, przekroczenia granicy ani pomocy na granicy.",
    independence: "AzylGo jest niezależnym projektem. Nie jest stroną rządową, Strażą Graniczną ani Urzędem do Spraw Cudzoziemców.",
    humanReview: "Odmowa, detencja, deportacja i pilne terminy powinny zostać sprawdzone przez prawnika lub inną uprawnioną osobę.",
  },
  professionals: {
    eyebrow: "DLA PRAWNIKÓW, FUNDACJI I ORGANIZACJI",
    status: "ROZWIJAMY ODDZIELNY PANEL PROFESJONALNY",
    title: "Prowadź wiele spraw bez chaosu w mailach i komunikatorach.",
    lead: "Klient łączy sprawę kodem lub przyjmuje zaproszenie. Zespół śledzi dokumenty, terminy, zadania i historię działań w jednym miejscu.",
    items: [
      { title: "Połączenie przez kod lub zaproszenie", text: "Klient świadomie wybiera sprawę i zakres, który udostępnia." },
      { title: "Wiele spraw w jednym widoku", text: "Zespół widzi, która sprawa wymaga działania, dokumentu lub sprawdzenia terminu." },
      { title: "Automatyka zamiast powtarzalnej pracy", text: "Przypomnienia, prośby o brakujące dokumenty i zmiany statusu ograniczają ręczne pilnowanie." },
      { title: "Role i historia odpowiedzialności", text: "Wiadomo, kto prowadzi sprawę, co zostało zrobione i co nadal czeka." },
    ],
    clientControl: "Klient zawsze widzi, kto ma dostęp, i może go cofnąć.",
    action: "Utwórz konto profesjonalne",
    note: "Funkcje panelu będą udostępniane etapami. Rejestracja nie potwierdza automatycznie uprawnień zawodowych.",
  },
  finalCta: {
    eyebrow: "NIE MUSISZ WIEDZIEĆ, OD CZEGO ZACZĄĆ",
    title: "Zacznij od pisma, pytania albo swojej sytuacji.",
    lead: "Po założeniu konta AzylGo przeprowadzi Cię przez krótkie kroki i pomoże uporządkować to, co już masz.",
    primary: "Zacznij",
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

const ru: LandingR3Messages = {
  meta: {
    title: "AzylGo — поймите своё дело и следующий шаг",
    description: "AzylGo помогает людям, которые уже находятся в Польше, понять письма, заявления, сроки и дела, связанные с защитой, пребыванием или детенцией.",
  },
  navigation: {
    brandAria: "AzylGo — главная страница",
    signIn: "Войти",
    register: "Начать",
    languageLabel: "Выбрать язык",
  },
  hero: {
    eyebrow: "НЕЗАВИСИМЫЙ ПОМОЩНИК ДЛЯ ЛЮДЕЙ, КОТОРЫЕ УЖЕ НАХОДЯТСЯ В ПОЛЬШЕ",
    identity: "AzylGo помогает иностранцам и людям, которым нужна защита.",
    title: "У вас есть дело в Польше, но вы не знаете, что делать дальше?",
    lead: "Мы поможем понять письмо, найти важный срок, собрать документы и увидеть один следующий шаг — простыми словами.",
    scope: "Международная защита, пребывание, заявления, решения, детенция, депортация и другие дела с учреждениями.",
    primary: "Начать в AzylGo",
    secondary: "У меня уже есть аккаунт",
  },
  problems: {
    aria: "Примеры ситуаций, в которых помогает AzylGo",
    label: "ВЫ МОЖЕТЕ БЫТЬ В ТАКОЙ СИТУАЦИИ",
    items: [
      { title: "Я получил письмо и не понимаю, чего от меня хочет учреждение." },
      { title: "Я не знаю, какое заявление или документ нужно подать." },
      { title: "Я не знаю, сколько у меня времени и не пропущу ли я срок." },
      { title: "Я нахожусь в детенции или боюсь депортации либо передачи." },
      { title: "Я получил отказ и не знаю, что можно сделать дальше." },
      { title: "Я жду решение, выплату или ответ учреждения." },
    ],
  },
  outcomes: {
    eyebrow: "ЧТО ДЕЛАЕТ AZYLGO",
    title: "Чтобы начать, не нужно знать право.",
    lead: "AzylGo разбирает сложное дело на несколько понятных частей. Вы видите, что уже известно, что нужно проверить и что сделать сейчас.",
    items: [
      { number: "01", title: "Объясняет письмо", text: "Простыми словами показывает, о чём документ и чего учреждение может ожидать от вас." },
      { number: "02", title: "Помогает следить за сроком", text: "Связывает важную дату с документом и напоминает заранее." },
      { number: "03", title: "Наводит порядок в деле", text: "Документы, заявления, задачи и история действий находятся вместе, а не в разных сообщениях." },
      { number: "04", title: "Подключает выбранную помощь", text: "Нужную часть дела можно открыть юристу, представителю или доверенному человеку." },
    ],
  },
  useCases: {
    eyebrow: "С ЧЕМ МОЖНО ПРИЙТИ",
    title: "Мы начинаем с вашего вопроса, а не с названия процедуры.",
    lead: "Не обязательно знать название формы или учреждения. Достаточно сказать, что именно вам непонятно.",
    items: [
      { question: "Что означает это письмо?", answer: "AzylGo помогает выделить простое объяснение, важную дату и следующее действие." },
      { question: "Какое заявление мне подготовить?", answer: "Вы увидите, какие сведения и документы могут понадобиться и что ещё нужно проверить." },
      { question: "У меня есть срок?", answer: "Дата остаётся связана с источником, а не прячется в случайной заметке." },
      { question: "Что можно сделать в детенции?", answer: "Дело отмечается как срочное и направляется на проверку человеком." },
      { question: "Что делать после отказа?", answer: "AzylGo упорядочивает решение, возможные сроки и документы для юридической консультации." },
      { question: "Как передать документ юристу?", answer: "Вы открываете конкретное дело и видите, кто имеет доступ и чего ещё не хватает." },
    ],
  },
  how: {
    eyebrow: "КАК ВЫГЛЯДИТ ПОМОЩЬ",
    title: "Три простых шага после входа.",
    lead: "На главной странице нет длинной анкеты. Аккаунт открывает защищённое место, где вы начинаете с того, что уже есть.",
    stepsAria: "Три шага использования AzylGo",
    items: [
      { number: "01", title: "Добавляете письмо или описываете ситуацию", text: "Это может быть фотография документа, основная информация о деле или вопрос, с которого вы хотите начать." },
      { number: "02", title: "Видите объяснение и следующий шаг", text: "AzylGo показывает, что важно, чего не хватает и что нужно подтвердить." },
      { number: "03", title: "Храните всё в одном деле", text: "Документы, даты, задачи и работа с помощником остаются вместе." },
    ],
  },
  caseSpace: {
    eyebrow: "ОДНО ДЕЛО. ВСЁ ПОД РУКОЙ.",
    title: "Больше не нужно искать между фотографиями, чатами и бумажками.",
    lead: "В одном месте видны документы, важные даты, задачи, последние действия и люди с доступом.",
    panelAria: "Пример неинтерактивного вида дела в AzylGo",
    caseLabel: "ПРИМЕР ДЕЛА",
    caseTitle: "Что важно сейчас",
    items: [
      { label: "Документы", value: "Письма, фотографии и приложения", status: "Добавлено 2" },
      { label: "Важные даты", value: "Даты из документов и напоминания", status: "1 проверить" },
      { label: "Следующий шаг", value: "Одно действие на сейчас", status: "Добавить страницу" },
      { label: "История", value: "Кто и когда что-то добавил или проверил", status: "Сегодня" },
      { label: "Доступ", value: "Юрист или помощник видит только выбранный объём", status: "1 человек" },
    ],
    activityLabel: "ПОСЛЕДНЕЕ ИЗМЕНЕНИЕ",
    activity: "Помощник попросил недостающую страницу письма.",
    activityMeta: "Пример данных · владелец дела контролирует доступ",
  },
  scope: {
    eyebrow: "ПРОСТО, НО ЧЕСТНО",
    title: "AzylGo помогает понять и упорядочить дело. Он не обещает результат.",
    lead: "Инструмент не заменяет юриста или решение учреждения. Он показывает, что нужно проверить и когда необходима помощь человека.",
    boundaryTitle: "AzylGo предназначен для людей, которые уже находятся в Польше.",
    boundaryText: "Мы не организуем въезд, транспорт, пересечение границы или помощь на границе.",
    independence: "AzylGo — независимый проект. Это не государственный сайт, Пограничная служба или Управление по делам иностранцев.",
    humanReview: "Отказ, детенцию, депортацию и срочные сроки должен проверить юрист или другой уполномоченный специалист.",
  },
  professionals: {
    eyebrow: "ДЛЯ ЮРИСТОВ, ФОНДОВ И ОРГАНИЗАЦИЙ",
    status: "МЫ РАЗРАБАТЫВАЕМ ОТДЕЛЬНЫЙ ПРОФЕССИОНАЛЬНЫЙ КАБИНЕТ",
    title: "Ведите много дел без хаоса в почте и мессенджерах.",
    lead: "Клиент подключает дело по коду или принимает приглашение. Команда отслеживает документы, сроки, задачи и историю действий в одном месте.",
    items: [
      { title: "Подключение по коду или приглашению", text: "Клиент осознанно выбирает дело и объём информации, который открывает." },
      { title: "Много дел в одном кабинете", text: "Команда видит, где нужно действие, документ или проверка срока." },
      { title: "Автоматика вместо повторяющейся работы", text: "Напоминания, запросы недостающих документов и изменения статуса уменьшают ручной контроль." },
      { title: "Роли и история ответственности", text: "Понятно, кто ведёт дело, что уже сделано и что ещё ожидает." },
    ],
    clientControl: "Клиент всегда видит, у кого есть доступ, и может его отозвать.",
    action: "Создать профессиональный аккаунт",
    note: "Функции кабинета будут запускаться поэтапно. Регистрация автоматически не подтверждает профессиональные полномочия.",
  },
  finalCta: {
    eyebrow: "НЕ ОБЯЗАТЕЛЬНО ЗНАТЬ, С ЧЕГО НАЧАТЬ",
    title: "Начните с письма, вопроса или своей ситуации.",
    lead: "После создания аккаунта AzylGo проведёт вас через короткие шаги и поможет собрать то, что уже есть.",
    primary: "Начать",
    secondary: "Войти",
  },
  footer: {
    slogan: "Понимайте, что происходит. Знайте, что делать сейчас.",
    navigationAria: "Навигация в подвале страницы",
    signIn: "Вход",
    register: "Регистрация",
    meta: "AzylGo.pl · независимый проект · 2026",
  },
};

const en: LandingR3Messages = {
  meta: {
    title: "AzylGo — understand your case and the next step",
    description: "AzylGo helps people already in Poland understand official letters, applications, deadlines and matters involving protection, residence or detention.",
  },
  navigation: {
    brandAria: "AzylGo home page",
    signIn: "Sign in",
    register: "Start",
    languageLabel: "Choose language",
  },
  hero: {
    eyebrow: "AN INDEPENDENT HELPER FOR PEOPLE WHO ARE ALREADY IN POLAND",
    identity: "AzylGo helps foreigners and people who need protection.",
    title: "Do you have a case in Poland and do not know what to do next?",
    lead: "We help you understand a letter, find an important deadline, organise documents and see one next step — in plain language.",
    scope: "International protection, residence, applications, decisions, detention, removal and other official matters.",
    primary: "Start in AzylGo",
    secondary: "I already have an account",
  },
  problems: {
    aria: "Examples of situations in which AzylGo helps",
    label: "YOU MAY BE IN A SITUATION LIKE THIS",
    items: [
      { title: "I received a letter and do not understand what the authority wants from me." },
      { title: "I do not know which application or document I should submit." },
      { title: "I do not know how much time I have or whether I may miss a deadline." },
      { title: "I am in detention or I am afraid of removal or transfer." },
      { title: "I received a refusal and do not know what I can do next." },
      { title: "I am waiting for a decision, benefit or reply from an authority." },
    ],
  },
  outcomes: {
    eyebrow: "WHAT AZYLGO DOES",
    title: "You do not need to know the law to begin.",
    lead: "AzylGo turns a difficult matter into a few understandable parts. You can see what is known, what needs checking and what to do now.",
    items: [
      { number: "01", title: "Explains a letter", text: "Shows in plain language what the document is about and what the authority may expect." },
      { number: "02", title: "Helps watch a deadline", text: "Keeps the important date connected to its document and reminds you in advance." },
      { number: "03", title: "Organises the case", text: "Documents, applications, tasks and activity stay together instead of across many messages." },
      { number: "04", title: "Connects chosen help", text: "You can share the relevant part of the case with a lawyer, representative or trusted person." },
    ],
  },
  useCases: {
    eyebrow: "WHAT YOU CAN BRING",
    title: "We start with your question, not the name of a procedure.",
    lead: "You do not need to know the form or the authority. Tell us what you do not understand.",
    items: [
      { question: "What does this letter mean?", answer: "AzylGo helps separate a plain explanation, an important date and the next action." },
      { question: "Which application should I prepare?", answer: "You see which information and documents may be needed and what still needs checking." },
      { question: "Do I have a deadline?", answer: "The date remains connected to its source instead of being hidden in a random note." },
      { question: "What can I do in detention?", answer: "The case is marked as urgent and directed to human review." },
      { question: "What comes after a refusal?", answer: "AzylGo organises the decision, possible deadlines and documents for legal consultation." },
      { question: "How do I send a document to my lawyer?", answer: "You share a specific case and see who has access and what is still missing." },
    ],
  },
  how: {
    eyebrow: "HOW THE HELP WORKS",
    title: "Three simple steps after sign-in.",
    lead: "There is no long questionnaire on the home page. The account opens a protected place where you begin with what you already have.",
    stepsAria: "Three steps for using AzylGo",
    items: [
      { number: "01", title: "Add a letter or describe the situation", text: "It may be a photo of a document, basic case information or the question you want to start with." },
      { number: "02", title: "See an explanation and next step", text: "AzylGo shows what matters, what is missing and what needs confirmation." },
      { number: "03", title: "Keep everything in one case", text: "Documents, dates, tasks and collaboration with a helper stay together." },
    ],
  },
  caseSpace: {
    eyebrow: "ONE CASE. EVERYTHING AT HAND.",
    title: "Stop searching through photos, chats and pieces of paper.",
    lead: "One view shows documents, important dates, tasks, recent activity and people with access.",
    panelAria: "Fictional non-interactive AzylGo case view",
    caseLabel: "EXAMPLE CASE",
    caseTitle: "What matters now",
    items: [
      { label: "Documents", value: "Letters, photos and attachments", status: "2 added" },
      { label: "Important dates", value: "Dates from documents and reminders", status: "1 to check" },
      { label: "Next step", value: "One action for now", status: "Add page" },
      { label: "History", value: "Who added or checked something and when", status: "Today" },
      { label: "Access", value: "A lawyer or helper sees only the selected scope", status: "1 person" },
    ],
    activityLabel: "LATEST CHANGE",
    activity: "The helper requested the missing page of a letter.",
    activityMeta: "Fictional data · the case owner controls access",
  },
  scope: {
    eyebrow: "SIMPLE, BUT HONEST",
    title: "AzylGo helps explain and organise a case. It does not promise an outcome.",
    lead: "The tool does not replace a lawyer or an authority's decision. It shows what needs checking and when human help is needed.",
    boundaryTitle: "AzylGo is for people who are already in Poland.",
    boundaryText: "We do not organise entry, transport, border crossing or help at the border.",
    independence: "AzylGo is an independent project. It is not a government website, the Border Guard or the Office for Foreigners.",
    humanReview: "Refusal, detention, removal and urgent deadlines should be checked by a lawyer or another authorised professional.",
  },
  professionals: {
    eyebrow: "FOR LAWYERS, FOUNDATIONS AND ORGANISATIONS",
    status: "WE ARE DEVELOPING A SEPARATE PROFESSIONAL WORKSPACE",
    title: "Manage many cases without chaos across e-mail and messaging apps.",
    lead: "A client connects a case with a code or accepts an invitation. The team follows documents, deadlines, tasks and activity in one place.",
    items: [
      { title: "Connection by code or invitation", text: "The client deliberately chooses the case and information scope to share." },
      { title: "Many cases in one workspace", text: "The team sees which case needs action, a document or a deadline check." },
      { title: "Automation instead of repetitive work", text: "Reminders, missing-document requests and status changes reduce manual follow-up." },
      { title: "Roles and responsibility history", text: "It is clear who handles the case, what was done and what still waits." },
    ],
    clientControl: "The client always sees who has access and can revoke it.",
    action: "Create a professional account",
    note: "Workspace features will be released in stages. Registration does not automatically confirm professional qualifications.",
  },
  finalCta: {
    eyebrow: "YOU DO NOT NEED TO KNOW WHERE TO BEGIN",
    title: "Start with a letter, a question or your situation.",
    lead: "After creating an account, AzylGo guides you through short steps and helps organise what you already have.",
    primary: "Start",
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

// Draft gate: the product story is reviewed in Polish and Russian before the remaining
// native-language packs are produced. This branch must not merge while aliases remain.
export const landingR3LocaleRegistry: Record<AzylGoLocale, LandingR3Messages> = {
  pl,
  en,
  ru,
  uk: en,
  be: en,
  fr: en,
  ar: en,
  "fa-AF": en,
  "fa-IR": en,
  ps: en,
  ur: en,
  so: en,
  am: en,
};

export const landingR3IncompleteLocales = [
  "uk", "be", "fr", "ar", "fa-AF", "fa-IR", "ps", "ur", "so", "am",
] as const satisfies readonly AzylGoLocale[];

export function landingR3Messages(locale: AzylGoLocale) {
  return landingR3LocaleRegistry[locale];
}
