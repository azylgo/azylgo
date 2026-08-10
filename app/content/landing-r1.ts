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

// The feature branch deliberately starts with explicit temporary English aliases.
// A bounded localization task must replace every alias with a complete native-language
// object before this file can pass the landing locale-parity gate or be merged.
export const landingR1LocaleRegistry: Record<AzylGoLocale, LandingR1Messages> = {
  en,
  pl,
  uk: en,
  ru: en,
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

export function landingR1Messages(locale: AzylGoLocale) {
  return landingR1LocaleRegistry[locale];
}
