# AzylGo v1.17.1 — informacyjny landing i wyraźne role konta

Data wydania: 5 sierpnia 2026

## Zakres

- publiczny landing wyjaśnia produkt, ale nie uruchamia Navigatora, ankiety,
  nagrania, wysyłania dokumentów ani pracy nad sprawą;
- wszystkie funkcje sprawy są dostępne dopiero po rejestracji lub zalogowaniu;
- Navigator wymaga aktywnej sesji i bez niej kieruje do logowania;
- hero i przykładowy widok pokazują dokumenty, terminy, następny krok i
  współpracę w bezpiecznym koncie;
- osobny blok opisuje pracę prawników, pełnomocników, fundacji i organizacji z
  klientami;
- landing jasno mówi, że AzylGo służy osobom już znajdującym się w Polsce i nie
  organizuje wjazdu, transportu, przekraczania granicy ani pomocy na granicy;
- logowanie wyjaśnia, co użytkownik odzyska po wejściu na konto;
- rejestracja rozdziela `Imię / imiona` i `Nazwisko / nazwiska`;
- rejestracja pozwala wybrać własną sprawę, pomoc innej osobie lub pracę jako
  prawnik;
- wybór roli zawodowej nie potwierdza automatycznie uprawnień i nie daje
  dostępu do danych klienta bez osobnego upoważnienia.

## Granice techniczne

- Better Auth nadal przechowuje łączną nazwę wyświetlaną; dwa pola są łączone
  dopiero przy utworzeniu konta, dlatego wydanie nie wymaga migracji D1;
- rola prawnika korzysta z istniejącego modelu ról i uprawnień;
- bindingi, sekrety, dokumenty użytkowników i reguły prawne nie są zmieniane.

## Gate wydania

- landing przy 360 px nie ma poziomego przewijania i zachowuje jedno główne
  działanie;
- formularz nazw działa jako dwie kolumny na szerokim ekranie i jedna kolumna
  na telefonie;
- niezalogowane wejście do `/navigator` kończy się przekierowaniem do logowania;
- pełny istniejący zestaw testów przechodzi jeden raz przed publikacją.
