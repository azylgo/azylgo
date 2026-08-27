# AzylGo v1 — runbook kontrolowanego pilota prawnego

## Przed otwarciem pilota

1. Potwierdź `200` z `/healthz`, `status=ok` i `release=v1` na kanonicznym
   Workerze oraz publicznej domenie.
2. Potwierdź zastosowanie pełnego łańcucha migracji do
   `0025_intake_procedure_rollback_bridge` włącznie, bez cofania ani ręcznego
   usuwania wcześniejszych tabel.
3. Wykonaj scenariusz gościa PL i AR bez danych osobowych; `/navigator` ma
   przekierować do logowania.
4. Wykonaj rejestrację syntetycznego konta własnej sprawy, onboarding, mapę
   ochrony/detencji/powrotu i wejście do `/konto`.
5. Dodaj syntetyczny PDF oraz zdjęcie. Potwierdź stany: zapisano, analiza,
   wymaga sprawdzenia, błąd i niedostępność AI.
6. Utwórz syntetyczne zawiadomienie o zmianie adresu. Potwierdź, że nazwa i
   adres organu nie są wybierane automatycznie, a interfejs stale pokazuje
   `PROJEKT · NIE WYSŁANO`.
7. Potwierdź, że `/konto/review` i `/api/portal/v118/review` zwracają `404`;
   v1 nie zawiera ukrytego ani wyłączonego przełącznikiem panelu reviewera.
8. Potwierdź, że projekt i wydruk pozostają oznaczone jako niewysłane oraz że
   aplikacja nie przedstawia ich jako wysłanych albo doręczonych.
9. Wyznacz zewnętrzny dyżur eskalacyjny R2/R3 przed dopuszczeniem pierwszej
   prawdziwej sprawy; nie opisuj go jako funkcji dostępnej w aplikacji v1.

## Kryteria otwarcia

- jedna następna rzecz jest widoczna na 360 px i obsługiwana klawiaturą;
- unknown nie zmienia się automatycznie na `nie`;
- ochrona, detencja i powrót pozostają osobnymi torami;
- system nie liczy terminu z OCR ani odpowiedzi użytkownika;
- kolejka R3 jest pusta albo ma potwierdzonego dyżurnego;
- logi, status CI i materiały pilota nie zawierają treści dokumentów ani PII.

## Zasady danych pilota

- Nie kopiuj danych użytkownika do issue, czatu, zrzutu ekranu ani logu.
- Zapisuj minimalny zakres niezbędny do obsługi sprawy.
- Testy automatyczne używają wyłącznie danych syntetycznych.
- Nie traktuj OCR/AI jako rozstrzygnięcia prawnego.
- Nie używaj prawdziwych danych w testach monitoringu ani zrzutach ekranu.
- Nie kopiuj tekstu projektu pisma do zgłoszenia technicznego; użyj ID zdarzenia
  audytowego i danych syntetycznych do odtworzenia.

## Wstrzymanie nowych spraw

Wyłącz przyjmowanie pilota lub przywróć ostatnią potwierdzoną wersję, gdy:

- osoba bez dostępu widzi profil, dokument albo projekt pisma;
- żądanie cross-origin może zmienić dane;
- niepotwierdzona data jest pokazana jako obliczony termin;
- wygenerowanie lub wydruk zostaje pokazane jako wysłanie;
- źródło KPA albo oficjalna instrukcja są nieaktualne;
- R3 nie ma dostępnego zweryfikowanego reviewera.

## Incydent

1. Wstrzymaj przyjmowanie nowych spraw, jeśli problem dotyczy autoryzacji,
   prywatności, błędnego terminu lub błędnej instrukcji bezpieczeństwa.
2. Zapisz czas, route, release, status draft/review i identyfikator żądania —
   bez treści dokumentu, adresu i danych osoby.
3. Przekaż przypadek właścicielowi produktu i właściwemu reviewerowi.
4. Przywróć ruch dopiero po poprawce, pełnym release-gate i weryfikacji
   `/healthz`.

## Wycofanie wersji

1. Wdróż ostatnią potwierdzoną wersję produktu.
2. Nie cofaj migracji D1 destrukcyjnym poleceniem. Tabela
   `v127_legal_drafts` może pozostać nieużywana przez poprzedni kod.
3. Nie usuwaj obiektów R2 ani zapisów review podczas rollbacku.
4. Sprawdź `/healthz`, logowanie, prywatność `/konto`, upload i kolejkę review.
5. Udokumentuj powód, zakres potencjalnie dotkniętych rekordów bez PII oraz
   decyzję o ponownym otwarciu pilota.
