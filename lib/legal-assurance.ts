export type LegalSourceId = keyof typeof LEGAL_SOURCES;
export type HumanReviewPolicyId = keyof typeof HUMAN_REVIEW_POLICIES;

export const LEGAL_SOURCES = {
  emergency112: { authority: "MSWiA", url: "https://www.gov.pl/web/numer-alarmowy-112/numer-alarmowy", reviewedAt: "2026-08-05", reviewOwner: "AzylGo Product Owner", reviewEveryDays: 90 },
  freeLegalHelp: { authority: "Ministerstwo Sprawiedliwości", url: "https://www.gov.pl/web/nieodplatna-pomoc", reviewedAt: "2026-08-05", reviewOwner: "AzylGo Product Owner", reviewEveryDays: 90 },
  udscDecision: { authority: "Urząd do Spraw Cudzoziemców", url: "https://www.gov.pl/web/udsc/decyzja", reviewedAt: "2026-08-05", reviewOwner: "AzylGo Product Owner", reviewEveryDays: 90 },
  udscLegalAid: { authority: "Urząd do Spraw Cudzoziemców", url: "https://www.gov.pl/web/udsc/informacje-ogolne", reviewedAt: "2026-08-05", reviewOwner: "AzylGo Product Owner", reviewEveryDays: 90 },
  udscRights: { authority: "Urząd do Spraw Cudzoziemców", url: "https://www.gov.pl/web/udsc/prawa-i-obowiazki--wnioskodawca", reviewedAt: "2026-08-05", reviewOwner: "AzylGo Product Owner", reviewEveryDays: 90 },
  socialAssistance: { authority: "gov.pl", url: "https://www.gov.pl/web/gov/skorzystaj-z-pomocy-spolecznej", reviewedAt: "2026-08-05", reviewOwner: "AzylGo Product Owner", reviewEveryDays: 90 },
  udscSocialSupport: { authority: "Urząd do Spraw Cudzoziemców", url: "https://www.gov.pl/web/udsc/pomoc-socjalna-w-trakcie-procedury-uchodzczej", reviewedAt: "2026-08-05", reviewOwner: "AzylGo Product Owner", reviewEveryDays: 90 },
  udscSocialBenefit: { authority: "Urząd do Spraw Cudzoziemców", url: "https://www.gov.pl/web/udsc/pomoc-socjalna3", reviewedAt: "2026-08-05", reviewOwner: "AzylGo Product Owner", reviewEveryDays: 90 },
  udscBenefitTypes: { authority: "Urząd do Spraw Cudzoziemców", url: "https://www.gov.pl/web/udsc/rodzaje-przyznawanej-pomocy", reviewedAt: "2026-08-07", reviewOwner: "AzylGo Product Owner", reviewEveryDays: 30 },
  boardAppeal: { authority: "Rada do Spraw Uchodźców", url: "https://www.gov.pl/web/rada-ds-uchodzcow/odwolanie-od-decyzji-szefa-urzedu-ds-cudzoziemcow", reviewedAt: "2026-08-05", reviewOwner: "AzylGo Product Owner", reviewEveryDays: 30 },
  udscFreeLegalAid: { authority: "Urząd do Spraw Cudzoziemców", url: "https://www.gov.pl/web/udsc/nieodplatna-pomoc-prawna", reviewedAt: "2026-08-05", reviewOwner: "AzylGo Product Owner", reviewEveryDays: 30 },
  udscOffice: { authority: "Urząd do Spraw Cudzoziemców", url: "https://www.gov.pl/web/udsc/biuro-podawcze", reviewedAt: "2026-08-05", reviewOwner: "AzylGo Product Owner", reviewEveryDays: 90 },
  boardContact: { authority: "Rada do Spraw Uchodźców", url: "https://www.gov.pl/web/rada-ds-uchodzcow/dane-kontaktowe", reviewedAt: "2026-08-05", reviewOwner: "AzylGo Product Owner", reviewEveryDays: 90 },
  ombudsmanDetention: { authority: "Rzecznik Praw Obywatelskich", url: "https://bip.brpo.gov.pl/pl/kategoria-tematyczna/osrodki-dla-cudzoziemcow", reviewedAt: "2026-08-05", reviewOwner: "AzylGo Product Owner", reviewEveryDays: 90 },
  protectionAct: {
    authority: "ELI / Dziennik Ustaw",
    url: "https://www.gov.pl/web/udsc/polskie-akty-prawne",
    canonicalUrl: "https://eli.gov.pl/eli/DU/2026/862/ogl",
    legalStatus: "obowiązujący; stan prawny 18 maja 2026 r.",
    reviewedAt: "2026-08-07",
    reviewOwner: "AzylGo legal owner",
    reviewEveryDays: 30,
  },
  protectionRestrictionAct: {
    authority: "ELI / Dziennik Ustaw",
    url: "https://www.gov.pl/web/udsc/zmiany-w-prawie-azylowym",
    canonicalUrl: "https://eli.gov.pl/eli/DU/2025/389/ogl",
    legalStatus: "akt objęty tekstem jednolitym Dz.U. 2026 poz. 862",
    reviewedAt: "2026-08-07",
    reviewOwner: "AzylGo legal owner",
    reviewEveryDays: 30,
  },
  foreignersAct: {
    authority: "ELI / Dziennik Ustaw",
    url: "https://www.gov.pl/web/udsc/polskie-akty-prawne",
    canonicalUrl: "https://eli.gov.pl/eli/DU/2025/1079/ogl",
    legalStatus: "obowiązujący; ELI wskazuje późniejsze nowelizacje",
    reviewedAt: "2026-08-07",
    reviewOwner: "AzylGo legal owner",
    reviewEveryDays: 30,
  },
  administrativeCode: {
    authority: "ELI / Dziennik Ustaw",
    url: "https://www.gov.pl/web/sprawiedliwosc/kpa",
    canonicalUrl: "https://eli.gov.pl/eli/DU/2025/1691/ogl",
    legalStatus: "obowiązujący; stan prawny 3 listopada 2025 r.",
    reviewedAt: "2026-08-07",
    reviewOwner: "AzylGo legal owner",
    reviewEveryDays: 30,
  },
  udscDeliveries: {
    authority: "Urząd do Spraw Cudzoziemców",
    url: "https://www.gov.pl/web/udsc/doreczenia",
    legalStatus: "informacja urzędowa o doręczeniach w postępowaniu ochronnym",
    reviewedAt: "2026-08-08",
    reviewOwner: "AzylGo legal owner",
    reviewEveryDays: 30,
  },
  administrativeCourtAct: {
    authority: "ELI / Dziennik Ustaw",
    url: "https://www.gov.pl/web/rada-ds-uchodzcow/odwolanie-od-decyzji-szefa-urzedu-ds-cudzoziemcow",
    canonicalUrl: "https://eli.gov.pl/eli/DU/2026/143/ogl",
    legalStatus: "obowiązujący; tekst jednolity ogłoszony 9 lutego 2026 r.",
    reviewedAt: "2026-08-07",
    reviewOwner: "AzylGo legal owner",
    reviewEveryDays: 30,
  },
  protectionRestrictionCurrent: { authority: "Urząd do Spraw Cudzoziemców", url: "https://www.gov.pl/web/udsc/ograniczenie-prawa-do-zlozenia-wniosku-o-ochrone-miedzynarodowa", reviewedAt: "2026-08-07", reviewOwner: "AzylGo legal owner", reviewEveryDays: 7 },
  udscTztcExchange: { authority: "Urząd do Spraw Cudzoziemców", url: "https://www.gov.pl/web/udsc/wniosek-o-wymiane-tymczasowego-zaswiadczenia-tozsamosci-cudzoziemca", reviewedAt: "2026-08-07", reviewOwner: "AzylGo legal owner", reviewEveryDays: 30 },
  udscTztcDelays: { authority: "Urząd do Spraw Cudzoziemców", url: "https://www.gov.pl/web/udsc/informacja-o-czasie-rozpatrywania-wnioskow-o-wydanie-lub-wymiane-tztc-karty-pobytu-oraz-genewskiego-dokumentu-podrozy", reviewedAt: "2026-08-07", reviewOwner: "AzylGo legal owner", reviewEveryDays: 14 },
} as const;

export const HUMAN_REVIEW_POLICIES = {
  negativeDecision: {
    level: "required",
    title: "Sprawdzenie przez prawnika jest obowiązkowe",
    instruction: "Nie wysyłaj projektu jako gotowego odwołania. Prawnik musi sprawdzić doręczenie, termin, właściwy organ, żądanie, fakty i załączniki.",
    sourceIds: ["boardAppeal", "udscFreeLegalAid"],
  },
  detention: {
    level: "required",
    title: "Pilna ocena człowieka jest obowiązkowa",
    instruction: "Detencja, planowane wydalenie, zdrowie i możliwość kontaktu wymagają pilnej oceny prawnika lub właściwej organizacji.",
    sourceIds: ["foreignersAct", "udscRights", "ombudsmanDetention"],
  },
  applicationNotAccepted: {
    level: "required",
    title: "Nieprzyjęcie wniosku wymaga kontroli prawnika",
    instruction: "System może zebrać datę, sposób zgłoszenia, dostępne potwierdzenia i wyjątki, ale nie stwierdza automatycznie skuteczności złożenia wniosku ani skutku dla innego postępowania.",
    sourceIds: ["protectionAct", "protectionRestrictionAct", "protectionRestrictionCurrent"],
  },
  returnOrTransfer: {
    level: "required",
    title: "Decyzja powrotowa lub przekazanie wymaga kontroli prawnika",
    instruction: "Trzeba osobno ustalić decyzję, doręczenie, odwołanie, ostateczność, wykonalność, inne postępowania i aktualne przeszkody wykonania.",
    sourceIds: ["foreignersAct", "administrativeCode", "administrativeCourtAct"],
  },
  subsequentApplication: {
    level: "required",
    title: "Kolejny wniosek wymaga odrębnej analizy",
    instruction: "System nie stosuje automatycznie skutków pierwszego wniosku. Prawnik sprawdza wcześniejsze decyzje, nowe okoliczności i równoległe postępowania.",
    sourceIds: ["protectionAct", "foreignersAct"],
  },
  documentAnalysis: {
    level: "required",
    title: "Wynik OCR i AI wymaga sprawdzenia",
    instruction: "Każdą stronę, datę, numer, pouczenie i brak dokumentu trzeba porównać z oryginałem przed podjęciem działania.",
    sourceIds: ["udscDecision"],
  },
  payments: {
    level: "conditional",
    title: "Sprawdź dokument przed wysłaniem",
    instruction: "Osoba musi potwierdzić swoje dane, adres, zakres żądania i komplet załączników. Niejasny status lub korespondencję przekaż człowiekowi.",
    sourceIds: ["udscSocialBenefit", "udscBenefitTypes"],
  },
  identityDocument: {
    level: "conditional",
    title: "Sprawdź aktualny dokument i instrukcję urzędu",
    instruction: "Data ważności odczytana ze zdjęcia pozostaje kandydatem do potwierdzenia. System nie obiecuje czasu wydania nowego dokumentu.",
    sourceIds: ["udscTztcExchange", "udscTztcDelays"],
  },
} as const satisfies Record<string, {
  level: "required" | "conditional";
  title: string;
  instruction: string;
  sourceIds: readonly LegalSourceId[];
}>;

export function legalSource(id: LegalSourceId) {
  return LEGAL_SOURCES[id];
}

export function humanReviewPolicy(id: HumanReviewPolicyId) {
  return HUMAN_REVIEW_POLICIES[id];
}
