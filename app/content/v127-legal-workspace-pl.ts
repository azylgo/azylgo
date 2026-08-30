export const v127LegalWorkspacePl = {
  locale: {
    htmlLang: "pl",
    languageShort: "PL",
  },
  steps: ["Urząd", "Adresy", "Sprawa", "Podgląd"],
  taskStatus: {
    active: "Teraz",
    available: "Dostępne",
    completed: "Gotowe",
    waiting: "Czeka",
  },
  draftStatus: {
    notStarted: "Nie rozpoczęto",
    pendingReview: "Czeka na sprawdzenie",
    changesRequested: "Wymaga poprawy",
    reviewed: "Sprawdzone",
    saved: "Projekt zapisany",
  },
  feedback: {
    missingFields: "Uzupełnij: {fields}.",
    saveFailed: "Nie udało się zapisać zmiany.",
    draftSaved: "Projekt zapisany. Nie został wysłany do urzędu.",
    reviewSubmitted: "Projekt przekazany do sprawdzenia. Nadal nie został wysłany do urzędu.",
  },
  plan: {
    eyebrow: "Plan działania",
    title: "Jedna następna rzecz",
    boundary: "AzylGo porządkuje kroki. Nie rozstrzyga sprawy i nie zastępuje prawnika.",
    allSteps: "Cały plan krok po kroku",
  },
  letter: {
    eyebrow: "Polskie pismo",
    title: "Zmiana adresu do korespondencji",
    legalNotice: "W toku postępowania trzeba zawiadomić organ o każdej zmianie adresu. Jeżeli tego nie zrobisz, doręczenie na poprzedni adres może mieć skutek prawny.",
    sourceTitle: "Podstawa i aktualność",
    sourceNotice: "Art. 41 § 1–2 KPA. Sprawdzono 8 sierpnia 2026 r. Organ i adres odbiorcy potwierdź w ostatnim piśmie.",
    kpaSource: "Tekst KPA",
    deliverySource: "Doręczenia — UdSC",
    prepare: "Przygotuj projekt",
    stepperAriaLabel: "Etapy przygotowania pisma",
  },
  form: {
    recipient: {
      eyebrow: "Krok 1 z 4",
      title: "Do którego organu kierujesz pismo?",
      lead: "Przepisz nazwę i adres z ostatniego pisma. AzylGo nie wybiera organu automatycznie.",
      name: "Nazwa organu",
      address: "Adres organu",
    },
    addresses: {
      eyebrow: "Krok 2 z 4",
      title: "Jaki adres zmieniasz?",
      applicantName: "Imię i nazwisko",
      previousAddress: "Poprzedni adres",
      newAddress: "Nowy adres do korespondencji",
    },
    caseDetails: {
      eyebrow: "Krok 3 z 4",
      title: "Jak oznaczyć sprawę i pismo?",
      caseNumber: "Sygnatura lub numer sprawy — jeśli znasz",
      place: "Miejscowość sporządzenia",
      documentDate: "Data pisma",
      additionalInformation: "Dodatkowa informacja — opcjonalnie",
    },
    review: {
      eyebrow: "Krok 4 z 4",
      title: "Sprawdź projekt",
      notSent: "PROJEKT · NIE WYSŁANO",
      reviewerNote: "Uwaga reviewera:",
    },
  },
  actions: {
    back: "Wstecz",
    next: "Dalej",
    edit: "Popraw dane",
    saving: "Zapisywanie…",
    saveAndReview: "Zapisz i przekaż do sprawdzenia",
    openPrint: "Otwórz do druku",
    saveAndPreview: "Zapisz i pokaż projekt",
  },
  deliveryBoundary: {
    label: "Ważne:",
    text: "zapisanie, sprawdzenie, otwarcie ani wydrukowanie projektu nie wysyła go do urzędu.",
  },
  print: {
    reviewed: "Sprawdzone przez uprawnionego reviewera",
    title: "Pismo gotowe do końcowego sprawdzenia i podpisu",
    boundary: "Otwarcie, wydrukowanie ani zapisanie PDF nie wysyła pisma do urzędu. Porównaj dane, podpisz pismo i zachowaj potwierdzenie złożenia.",
    reviewerNote: "Uwaga reviewera:",
    backToCase: "← Wróć do sprawy",
    printOrSave: "Drukuj lub zapisz PDF",
    documentAriaLabel: "Treść pisma",
    sourcesChecked: "Źródła sprawdzone 8 sierpnia 2026 r.:",
    kpaSource: "KPA art. 41",
    deliverySource: "UdSC — doręczenia",
  },
} as const;

export function v127LegalMessage(template: string, values: Record<string, string | number>) {
  return template.replace(/\{([A-Za-z0-9_]+)\}/g, (match, key: string) =>
    Object.prototype.hasOwnProperty.call(values, key) ? String(values[key]) : match,
  );
}
