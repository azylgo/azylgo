export const v118OnboardingExtensionPl = {
  loadingDraft: "Wczytujemy zapisane odpowiedzi…",
  draftRestored: "Przywrócono zapisane odpowiedzi.",
  benefitApplication: {
    title: "Czy złożyłeś osobny wniosek o pomoc pieniężną na życie poza ośrodkiem?",
    lead:
      "To nie jest to samo co wniosek o ochronę. Chodzi o osobny wniosek o pieniądze na samodzielne pokrycie kosztów pobytu poza otwartym ośrodkiem.",
    options: {
      submitted: {
        title: "Tak, złożyłem taki wniosek",
        text: "Za chwilę zapytamy, co działo się z wypłatami.",
      },
      not_submitted: {
        title: "Nie składałem takiego wniosku",
        text: "Zapiszemy to jako osobną informację, bez wyciągania wniosku prawnego.",
      },
      unknown: {
        title: "Nie wiem",
        text: "Możemy później sprawdzić to w dokumentach.",
      },
    },
    householdLabel: "Ile osób obejmuje wspólna sytuacja rodzinna?",
    householdHint:
      "Kwota pomocy może zależeć od liczby osób. Nie zakładamy jednej stałej kwoty dla każdego.",
  },
  benefitPayment: {
    title: "Co działo się z wypłatami po złożeniu wniosku?",
    lead: "Wybierz odpowiedź, która najlepiej opisuje obecną sytuację.",
    options: {
      receiving_now: {
        title: "Otrzymywałem i nadal otrzymuję wypłaty",
        text: "Wypłaty przychodzą obecnie.",
      },
      received_before: {
        title: "Otrzymywałem wypłaty wcześniej",
        text: "Wypłaty były, ale nie wybieram odpowiedzi „wypłaty zostały wstrzymane”.",
      },
      never_received: {
        title: "Nigdy nie otrzymałem wypłaty",
        text: "Wniosek został złożony, ale pieniądze nie zaczęły wpływać.",
      },
      stopped: {
        title: "Wypłaty zostały wstrzymane",
        text: "Pieniądze wcześniej wpływały, a potem przestały.",
      },
      unknown: {
        title: "Nie wiem",
        text: "Nie musisz zgadywać. Możemy sprawdzić dokumenty i historię rachunku.",
      },
    },
  },
  benefitStopped: {
    title: "Dopytamy o ostatnią wypłatę i adres.",
    lead:
      "Te odpowiedzi pomogą ustalić, czego brakuje. Same w sobie nie przesądzają, dlaczego wypłaty się skończyły.",
    lastPaymentLabel: "Kiedy była ostatnia wypłata?",
    lastPaymentHint: "Zostaw puste, jeśli nie pamiętasz daty.",
    addressChangedTitle: "Czy po rozpoczęciu wypłat zmieniłeś adres?",
    notifiedTitle: "Czy poinformowałeś właściwy organ o nowym adresie?",
    yes: { title: "Tak", text: "" },
    no: { title: "Nie", text: "" },
    unknown: { title: "Nie wiem", text: "Nie musisz zgadywać." },
  },
} as const;
