import { AZYLGO_RELEASE } from "../../lib/release";

export const accessPl = {
  navigationLabel: "Dostęp",
  version: `AzylGo ${AZYLGO_RELEASE} · Polski`,
  backToAccount: "Wróć do gabinetu",
  signedIn: "Zalogowano jako",
  eyebrow: "DOSTĘP DO PROFILU",
  title: "Ty decydujesz, kto widzi Twoją sprawę.",
  lead:
    "Dodaj zaufaną osobę przez jej Account Code. Każdy dostęp jest widoczny i możesz go odwołać.",
  trustTitle: "Dostęp jest jawny i odwoływalny",
  trustText:
    "Account Code identyfikuje konto osoby pomagającej. Nie jest jej hasłem i sam kod nie otwiera Twojego profilu.",
  noProfileEyebrow: "NAJPIERW PROFIL",
  noProfileTitle: "Uzupełnij swój profil, żeby zarządzać dostępem.",
  noProfileLead:
    "Dostęp zawsze dotyczy konkretnego profilu. Wróć do gabinetu i zakończ pierwszy krok.",
  noProfileAction: "Uzupełnij profil",
  unavailableEyebrow: "DOSTĘP CHWILOWO NIEDOSTĘPNY",
  unavailableTitle: "Nie udało się otworzyć ustawień dostępu.",
  unavailableLead: "Twoje dotychczasowe ustawienia nie zostały zmienione.",
  retry: "Spróbuj ponownie",
  signInEyebrow: "DOSTĘP TYLKO PO ZALOGOWANIU",
  signInTitle: "Zaloguj się, żeby zarządzać swoim profilem.",
  signInLead: "Bez aktywnej sesji nie pokazujemy ani nie zmieniamy listy osób z dostępem.",
  signIn: "Zaloguj się",
  helperEyebrow: "INNY TRYB KONTA",
  helperTitle: "To ustawienie należy do profilu osoby.",
  helperLead:
    "Konto pomocnika zarządza swoim Account Code i pracą zespołu w głównym gabinecie.",
  helperAction: "Wróć do gabinetu",
  addEyebrow: "DODAJ OSOBĘ POMAGAJĄCĄ",
  addTitle: "Wpisz jej Account Code.",
  addLead:
    "Najpierw pokażemy nazwę konta. Dostęp włączysz dopiero po osobnym potwierdzeniu.",
  accountCodeLabel: "Account Code",
  accountCodePlaceholder: "AG-R-XXXXX-XXXXX-XXXXX-XXXXX-XXXXX",
  lookup: "Sprawdź konto",
  lookingUp: "Sprawdzamy…",
  candidateEyebrow: "SPRAWDŹ, CZY TO WŁAŚCIWA OSOBA",
  candidateOrganization: "Organizacja / opis konta",
  candidateNoOrganization: "Konto indywidualne",
  candidateCode: "Końcówka kodu: {suffix}",
  changeCode: "Wpisz inny kod",
  confirmGrant: "Włącz dostęp",
  granting: "Włączamy dostęp…",
  scopeTitle: "Co obejmuje dostęp w tej wersji",
  scopePoints: [
    "profil osoby, sprawy i zapisane zadania",
    "dokumenty oraz informacje zapisane w profilu",
    "możliwość dalszej pracy zgodnie z funkcjami konta pomocnika",
  ],
  scopeLimit:
    "Dostęp nie oznacza automatycznie prawa do podpisania ani wysłania dokumentu w Twoim imieniu. Formalne pełnomocnictwo nadal zależy od konkretnej czynności i wymaganych dokumentów.",
  activeEyebrow: "KTO MA DOSTĘP",
  activeTitle: "Aktualna lista",
  activeLead: "Widzisz tutaj każdy aktywny lub oczekujący dostęp do tego profilu.",
  emptyTitle: "Tylko Ty masz teraz dostęp.",
  emptyLead: "Gdy dodasz osobę pomagającą, pojawi się na tej liście.",
  representativeLabel: "Osoba pomagająca",
  emailLabel: "Dostęp przez e-mail",
  statusActive: "Aktywny dostęp",
  statusPending: "Oczekuje na podpisane upoważnienie",
  emailOwner: "Właściciel profilu",
  emailHelper: "Pomocnik",
  revoke: "Odwołaj dostęp",
  revokeQuestion: "Odwołać ten dostęp? Osoba straci możliwość otwierania profilu.",
  successGranted: "Dostęp został włączony.",
  successRevoked: "Dostęp został odwołany.",
  generalError: "Nie udało się zmienić dostępu. Spróbuj ponownie.",
  securityTitle: "Ważne granice",
  securityPoints: [
    "Nie udostępniaj hasła ani linku do logowania. Do połączenia kont służy tylko Account Code.",
    "Przed potwierdzeniem sprawdź nazwę osoby i końcówkę kodu.",
    "Odwołanie dostępu nie usuwa historii działań zapisanej dla bezpieczeństwa.",
  ],
} as const;

export function accessMessage(template: string, values: Record<string, string | number>) {
  return template.replace(/\{([A-Za-z0-9_]+)\}/g, (match, key: string) =>
    Object.prototype.hasOwnProperty.call(values, key) ? String(values[key]) : match,
  );
}
