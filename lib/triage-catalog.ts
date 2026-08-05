export const TRIAGE_PROBLEM_KEYS = [
  "deportation_risk",
  "negative_decision",
  "urgent_health",
  "no_safe_place_today",
  "violence_or_safety",
  "detention_legal",
  "asylum_application_not_accepted",
  "decision_or_letter",
  "interview_or_summons",
  "no_procedure_response",
  "lost_or_expiring_documents",
  "address_change",
  "payments_missing",
  "housing_problem",
  "food_medicine_basics",
  "work_problem",
  "health_care",
  "detention_conditions",
  "phone_or_internet",
  "travel_ticket",
  "send_letter",
  "contact_office_lawyer",
  "other_problem",
] as const;

export type TriageProblemKey = typeof TRIAGE_PROBLEM_KEYS[number];
export type TriagePriority = "critical" | "urgent" | "normal" | "low";

export type TriageContext = {
  currentLocation: "at_liberty" | "detained";
  protectionStatus: "in_procedure" | "not_in_procedure";
};

export type TriageRecipe = {
  caseType: string;
  title: string;
  priority: TriagePriority;
  summary: string;
  tasks: readonly string[];
  deadlineRelevant?: boolean;
  detentionOnly?: boolean;
};

const RECIPES: Record<TriageProblemKey, TriageRecipe> = {
  deportation_risk: {
    caseType: "detention",
    title: "Ryzyko deportacji lub przymusowego powrotu",
    priority: "critical",
    summary: "Zgłoszono możliwe wykonanie decyzji powrotowej lub inne bezpośrednie ryzyko deportacji.",
    deadlineRelevant: true,
    tasks: ["Ustal planowaną datę i sposób wykonania powrotu.", "Zbierz decyzję powrotową, pouczenie i dowód doręczenia.", "Zapewnij pilny kontakt z prawnikiem lub organizacją."],
  },
  negative_decision: {
    caseType: "negative_decision",
    title: "Negatywna decyzja w sprawie ochrony",
    priority: "critical",
    summary: "Osoba otrzymała negatywną decyzję albo informację o odmowie ochrony. Termin wymaga pilnego sprawdzenia.",
    deadlineRelevant: true,
    tasks: ["Prześlij wszystkie strony decyzji, pouczenie i kopertę.", "Ustal dokładną datę i sposób doręczenia.", "Przekaż sprawę do pilnej weryfikacji terminu odwołania."],
  },
  urgent_health: {
    caseType: "health",
    title: "Pilne zagrożenie zdrowia lub życia",
    priority: "critical",
    summary: "Zgłoszono stan mogący wymagać natychmiastowej pomocy medycznej albo ochrony przed samouszkodzeniem.",
    tasks: ["Sprawdź, czy potrzebna jest natychmiastowa pomoc pod numerem 112.", "Zapisz objawy, leki i dotychczasowe odmowy pomocy.", "Zabezpiecz dokumentację medyczną i dane placówki."],
  },
  no_safe_place_today: {
    caseType: "housing",
    title: "Brak bezpiecznego miejsca na dzisiaj",
    priority: "critical",
    summary: "Osoba może pozostać bez noclegu lub bezpiecznego miejsca pobytu w ciągu najbliższych godzin.",
    tasks: ["Ustal, gdzie osoba przebywa teraz i do której godziny ma schronienie.", "Sprawdź dostępny hostel, ośrodek lub pomoc interwencyjną.", "Zapisz szczególne potrzeby dzieci, zdrowotne i bezpieczeństwa."],
  },
  violence_or_safety: {
    caseType: "safety",
    title: "Przemoc, groźby lub brak bezpieczeństwa",
    priority: "critical",
    summary: "Zgłoszono przemoc, groźby, wykorzystywanie albo inne bezpośrednie zagrożenie bezpieczeństwa.",
    tasks: ["Ustal, czy zagrożenie trwa w tej chwili.", "Zabezpiecz bezpieczny kanał kontaktu i miejsce pobytu.", "Zapisz zdarzenia, świadków i dostępne dowody."],
  },
  detention_legal: {
    caseType: "detention",
    title: "Detencja — podstawa, termin i możliwość zwolnienia",
    priority: "urgent",
    summary: "Osoba przebywa w detencji i potrzebuje uporządkowania decyzji, terminów oraz możliwych środków prawnych.",
    detentionOnly: true,
    tasks: ["Zbierz postanowienie o umieszczeniu lub przedłużeniu detencji.", "Ustal datę zatrzymania i aktualny termin detencji.", "Sprawdź stan zdrowia, sytuację rodzinną i możliwość zwolnienia."],
  },
  asylum_application_not_accepted: {
    caseType: "documents",
    title: "Nie przyjęto wniosku o ochronę międzynarodową",
    priority: "urgent",
    summary: "Osoba twierdzi, że zgłaszała zamiar ubiegania się o ochronę, ale wniosek nie został przyjęty lub zarejestrowany.",
    tasks: ["Zapisz daty, miejsca i osoby obecne przy każdej próbie zgłoszenia.", "Zbierz pisma, wiadomości i dane świadków.", "Ustal aktualną procedurę i pilną potrzebę pomocy prawnej."],
  },
  decision_or_letter: {
    caseType: "correspondence",
    title: "Pismo lub decyzja wymagają wyjaśnienia",
    priority: "urgent",
    summary: "Osoba otrzymała korespondencję, której nie rozumie albo nie wie, jakie działanie jest wymagane.",
    deadlineRelevant: true,
    tasks: ["Prześlij wszystkie strony pisma oraz kopertę.", "Ustal datę i sposób odbioru.", "Sprawdź pouczenie, wymagane działanie i adresata odpowiedzi."],
  },
  interview_or_summons: {
    caseType: "documents",
    title: "Wezwanie, interview lub obowiązek stawienia się",
    priority: "urgent",
    summary: "Osoba otrzymała wezwanie albo informację o interview i potrzebuje ustalenia terminu oraz przygotowania.",
    deadlineRelevant: true,
    tasks: ["Prześlij pełne wezwanie i potwierdź termin.", "Sprawdź miejsce, organ i wymagane dokumenty.", "Zaplanuj przygotowanie oraz potrzebę tłumacza."],
  },
  no_procedure_response: {
    caseType: "documents",
    title: "Brak odpowiedzi lub niejasny status procedury",
    priority: "normal",
    summary: "Osoba długo nie otrzymuje odpowiedzi albo nie wie, na jakim etapie znajduje się jej sprawa.",
    tasks: ["Ustal datę ostatniej czynności i ostatnie otrzymane pismo.", "Sprawdź numer sprawy i właściwy organ.", "Przygotuj zapytanie, ponaglenie albo inny właściwy krok."],
  },
  lost_or_expiring_documents: {
    caseType: "documents",
    title: "Dokument zaginął albo wkrótce traci ważność",
    priority: "urgent",
    summary: "Zgłoszono utratę dokumentu lub zbliżający się koniec jego ważności.",
    deadlineRelevant: true,
    tasks: ["Ustal rodzaj dokumentu i datę utraty albo końca ważności.", "Zabezpiecz zdjęcie lub kopię dokumentu, jeżeli istnieje.", "Sprawdź właściwy organ i tryb wydania nowego dokumentu."],
  },
  address_change: {
    caseType: "correspondence",
    title: "Zmiana adresu lub problem z korespondencją",
    priority: "urgent",
    summary: "Osoba zmieniła miejsce pobytu, nie zgłosiła adresu albo nie otrzymuje korespondencji urzędowej.",
    tasks: ["Ustal aktualny i poprzedni adres.", "Sprawdź, komu i kiedy zgłoszono zmianę.", "Przygotuj zawiadomienie i zachowaj dowód wysłania."],
  },
  payments_missing: {
    caseType: "payments",
    title: "Nie przyszły pieniądze lub wypłaty zostały wstrzymane",
    priority: "urgent",
    summary: "Zgłoszono brak materialnej pomocy albo przerwę w regularnych wypłatach.",
    tasks: ["Ustal datę ostatniej wypłaty i zgłoszony adres.", "Sprawdź wniosek o świadczenie oraz ostatnią korespondencję.", "Zbierz TZTC, decyzje i potwierdzenia wysłanych pism."],
  },
  housing_problem: {
    caseType: "housing",
    title: "Problem z zakwaterowaniem",
    priority: "urgent",
    summary: "Osoba traci mieszkanie, hostel lub miejsce w ośrodku albo potrzebuje nowego zakwaterowania.",
    tasks: ["Ustal, do kiedy obecne miejsce jest dostępne.", "Zapisz lokalizację i szczególne potrzeby zakwaterowania.", "Sprawdź dostępne ośrodki, hostele i organizacje."],
  },
  food_medicine_basics: {
    caseType: "basic_needs",
    title: "Brak jedzenia, leków lub podstawowych rzeczy",
    priority: "urgent",
    summary: "Osoba nie ma środków na jedzenie, niezbędne leki, higienę, ubranie albo inne podstawowe potrzeby.",
    tasks: ["Ustal, czego brakuje dzisiaj i na najbliższe dni.", "Sprawdź alergie, recepty i pilność leków.", "Skieruj do właściwej pomocy rzeczowej lub finansowej."],
  },
  work_problem: {
    caseType: "employment",
    title: "Utrata pracy, niewypłacone wynagrodzenie lub problem z pracą",
    priority: "normal",
    summary: "Zgłoszono utratę zatrudnienia, brak wypłaty, niejasną umowę albo potrzebę ustalenia prawa do pracy.",
    tasks: ["Ustal pracodawcę, rodzaj umowy i daty pracy.", "Zbierz wiadomości, umowę i potwierdzenia przelewów.", "Sprawdź wpływ utraty pracy na mieszkanie i środki do życia."],
  },
  health_care: {
    caseType: "health",
    title: "Potrzebna pomoc medyczna lub leki",
    priority: "urgent",
    summary: "Osoba potrzebuje konsultacji, leczenia, recepty albo dostępu do dokumentacji medycznej bez bezpośredniego zagrożenia życia.",
    tasks: ["Zapisz objawy, rozpoznania i przyjmowane leki.", "Ustal potrzebny rodzaj konsultacji i język kontaktu.", "Zbierz dokumentację i sprawdź dostępne świadczenia."],
  },
  detention_conditions: {
    caseType: "detention",
    title: "Warunki w detencji, jedzenie, telefon lub opieka",
    priority: "urgent",
    summary: "Zgłoszono problem z warunkami pobytu w detencji, w tym jedzeniem, higieną, kontaktem, przemocą albo opieką medyczną.",
    detentionOnly: true,
    tasks: ["Zapisz konkretne zdarzenia, daty i osoby obecne.", "Ustal, czy składano skargę lub prośbę do administracji.", "Zabezpiecz dokumentację medyczną, zdjęcia i dane świadków."],
  },
  phone_or_internet: {
    caseType: "practical_support",
    title: "Potrzebny telefon, ładowarka lub dostęp do internetu",
    priority: "normal",
    summary: "Osoba nie ma działającego telefonu, ładowarki, karty SIM albo możliwości bezpiecznego kontaktu.",
    tasks: ["Ustal, jaki sprzęt lub dostęp jest potrzebny.", "Sprawdź możliwość kontaktu zastępczego.", "Skieruj prośbę do właściwej osoby lub organizacji."],
  },
  travel_ticket: {
    caseType: "transport",
    title: "Potrzebny bilet lub pomoc w zaplanowaniu przejazdu",
    priority: "normal",
    summary: "Osoba potrzebuje biletu albo instrukcji dojazdu do urzędu, prawnika, hostelu lub innego bezpiecznego miejsca.",
    tasks: ["Ustal trasę, datę, godzinę i cel podróży.", "Sprawdź dokumenty potrzebne do przejazdu.", "Potwierdź koszt, miejsce odbioru biletu i dalszy transport."],
  },
  send_letter: {
    caseType: "correspondence",
    title: "Pomoc w przygotowaniu lub wysłaniu pisma",
    priority: "normal",
    summary: "Osoba potrzebuje przygotować, wydrukować, podpisać albo wysłać pismo i zachować dowód nadania.",
    tasks: ["Ustal adresata, cel pisma i numer sprawy.", "Sprawdź załączniki, podpis i liczbę kopii.", "Wybierz sposób wysłania i zachowaj potwierdzenie."],
  },
  contact_office_lawyer: {
    caseType: "practical_support",
    title: "Potrzebny kontakt z urzędem, prawnikiem lub organizacją",
    priority: "urgent",
    summary: "Osoba nie wie, z kim powinna się skontaktować albo potrzebuje przekazania sprawy do właściwej instytucji.",
    tasks: ["Ustal konkretny cel kontaktu i pilność.", "Zbierz numer sprawy oraz ostatnie dokumenty.", "Wskaż właściwy urząd, prawnika lub organizację i zapisz wynik kontaktu."],
  },
  other_problem: {
    caseType: "other",
    title: "Inny problem wymagający rozpoznania",
    priority: "normal",
    summary: "Zgłoszono problem, który wymaga dodatkowych pytań i przypisania do właściwego procesu.",
    tasks: ["Przeczytaj opis i ustal najpilniejsze ryzyko.", "Zadaj pytania o dokumenty, terminy i sytuację życiową.", "Przypisz sprawę do właściwej kategorii lub osoby."],
  },
};

export function isTriageProblemKey(value: string): value is TriageProblemKey {
  return (TRIAGE_PROBLEM_KEYS as readonly string[]).includes(value);
}

export function availableTriageProblems(context: TriageContext) {
  return TRIAGE_PROBLEM_KEYS.filter((key) => !RECIPES[key].detentionOnly || context.currentLocation === "detained");
}

function daysUntil(value: string | null) {
  if (!value) return null;
  const deadline = Date.parse(`${value}T00:00:00Z`);
  if (Number.isNaN(deadline)) return null;
  const today = new Date();
  const todayUtc = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  return Math.floor((deadline - todayUtc) / 86_400_000);
}

export function triageRecipe(key: TriageProblemKey, context: TriageContext, deadlineDate: string | null): TriageRecipe {
  const recipe = RECIPES[key];
  let priority = recipe.priority;
  if (key === "asylum_application_not_accepted" && context.currentLocation === "detained") priority = "critical";
  if (key === "no_procedure_response" && context.protectionStatus === "not_in_procedure") priority = "urgent";
  const days = recipe.deadlineRelevant ? daysUntil(deadlineDate) : null;
  if (days !== null && days <= 3 && priority !== "critical") priority = "critical";
  return { ...recipe, priority };
}

