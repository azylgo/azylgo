import { AZYLGO_RELEASE } from "../../lib/release";

export const handoverPl = {
  version: `AzylGo ${AZYLGO_RELEASE} · Polski`,
  languageShort: "PL",
  helper: {
    navigationLabel: "Przekaż profil",
    eyebrow: "PRZEKAZANIE PROFILU",
    title: "Daj osobie bezpośredni dostęp do jej profilu.",
    lead:
      "Profil, dokumenty, sprawy i historia pozostają te same. AzylGo nie tworzy drugiego profilu ani nie kopiuje danych.",
    trustTitle: "Dostęp pomocnika pozostaje pod kontrolą osoby",
    trustText:
      "Po przejęciu osoba staje się właścicielem profilu. Twój dostęp roboczy pozostaje aktywny, dopóki osoba go nie odwoła.",
    formTitle: "Utwórz jednorazowy link",
    formLead:
      "Wybierz profil i wpisz adres e-mail osoby. Link działa przez 7 dni i może zostać użyty tylko raz.",
    profileLabel: "Profil osoby",
    emailLabel: "Adres e-mail osoby",
    emailPlaceholder: "osoba@example.com",
    create: "Utwórz bezpieczny link",
    creating: "Tworzę link…",
    linkEyebrow: "LINK GOTOWY — SKOPIUJ GO TERAZ",
    linkTitle: "Przekaż ten link tylko właściwej osobie.",
    linkLead:
      "Surowy token nie jest zapisywany w AzylGo. Po zamknięciu tej karty nie pokażemy tego samego linku ponownie.",
    copy: "Kopiuj link",
    copied: "Skopiowano",
    emailAction: "Otwórz wiadomość e-mail",
    emailSubject: "Dostęp do Twojego profilu AzylGo",
    emailBody:
      "Otwórz ten jednorazowy link, zaloguj się albo utwórz konto na podany adres e-mail i potwierdź przejęcie swojego profilu AzylGo:\n\n{link}\n\nLink wygasa po 7 dniach. Nie przekazuj go dalej.",
    listEyebrow: "HISTORIA LINKÓW",
    listTitle: "Utworzone zaproszenia",
    listLead:
      "Na liście nie pokazujemy sekretnego tokenu. Nieużywany link możesz anulować od razu.",
    empty: "Nie utworzono jeszcze żadnego linku do przejęcia profilu.",
    expires: "Wygasa: {date}",
    created: "Utworzono: {date}",
    claimed: "Przejęto: {date}",
    cancel: "Anuluj link",
    cancelling: "Anuluję…",
    statuses: {
      pending: "Aktywny — czeka na osobę",
      claiming: "Trwa potwierdzanie",
      claimed: "Profil przejęty",
      cancelled: "Anulowany",
      expired: "Wygasł",
    },
    mergeBoundaryTitle: "Bez ukrytego łączenia profili",
    mergeBoundaryText:
      "Jeżeli osoba ma już własny profil, AzylGo zatrzyma przejęcie. Żaden profil, dokument ani historia nie zostaną automatycznie połączone lub nadpisane.",
    safetyPoints: [
      "Link jest jednorazowy, wygasa po 7 dniach i jest związany z konkretnym adresem e-mail.",
      "Link identyfikuje zaproszenie, ale nie zastępuje hasła do konta.",
      "Przejęcie profilu nie daje automatycznie nikomu prawa do podpisania ani wysłania dokumentu w imieniu osoby.",
    ],
    generalError: "Nie udało się przygotować przekazania profilu. Spróbuj ponownie.",
  },
  claim: {
    eyebrow: "TWÓJ ISTNIEJĄCY PROFIL",
    title: "Przejmij bezpośredni dostęp do swojej sprawy.",
    lead:
      "Nie zaczynasz od zera. Po potwierdzeniu otworzysz ten sam profil, dokumenty, sprawy, zadania i historię.",
    signedIn: "Zalogowano jako",
    signInTitle: "Najpierw zaloguj się na zaproszony adres e-mail.",
    signInLead:
      "Link pozostanie bezpiecznie w tej karcie. Po zalogowaniu wrócisz tutaj i zobaczysz profil przed potwierdzeniem.",
    signIn: "Zaloguj się",
    register: "Utwórz konto",
    missingTitle: "Nie znaleziono linku do przejęcia profilu.",
    missingLead:
      "Otwórz pełny link otrzymany od osoby pomagającej. Sekret znajduje się po znaku # i nie jest wysyłany w adresie żądania.",
    back: "Wróć do gabinetu",
    loading: "Sprawdzam zaproszenie…",
    previewEyebrow: "SPRAWDŹ PROFIL",
    profileLabel: "Profil",
    helperLabel: "Osoba pomagająca",
    organizationLabel: "Organizacja / opis konta",
    individualAccount: "Konto indywidualne",
    expires: "Link wygasa: {date}",
    confirmationTitle: "Co zmieni się po potwierdzeniu",
    confirmationPoints: [
      "staniesz się właścicielem tego istniejącego profilu",
      "wszystkie zapisane dokumenty, sprawy i historia pozostaną na miejscu",
      "dotychczasowa osoba pomagająca zachowa dostęp roboczy, który później możesz odwołać",
      "AzylGo nie połączy automatycznie tego profilu z innym profilem",
    ],
    scopeLimit:
      "Dostęp do aplikacji nie oznacza automatycznie formalnego pełnomocnictwa do każdej czynności. Wymagane dokumenty i zakres umocowania pozostają oddzielną sprawą.",
    confirm: "Przejmij mój profil",
    claiming: "Przejmuję profil…",
    success: "Profil został przekazany. Otwieram Twój gabinet…",
    noMergeTitle: "Profile pozostają oddzielne",
    noMergeLead:
      "To konto ma już własny profil. Dla bezpieczeństwa AzylGo nie scala ani nie nadpisuje danych automatycznie.",
    generalError: "Nie udało się przejąć profilu. Wcześniejsze dane pozostały bez zmian.",
  },
} as const;

export function handoverMessage(template: string, values: Record<string, string | number>) {
  return template.replace(/\{([A-Za-z0-9_]+)\}/g, (match, key: string) =>
    Object.prototype.hasOwnProperty.call(values, key) ? String(values[key]) : match,
  );
}
