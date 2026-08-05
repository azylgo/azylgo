# AzylGo — runbook kontrolowanego pilota

## Przed otwarciem pilota

1. Potwierdź `200` z `/healthz` i oczekiwany numer release.
2. Wykonaj jeden scenariusz gościa PL i AR bez wprowadzania danych osobowych.
3. Wykonaj rejestrację konta testowego oraz wejście do `/konto`.
4. Potwierdź, że konto testowe nie zawiera danych prawdziwej osoby.
5. Wyznacz osobę dyżurną do oceny przypadków oznaczonych jako human review.

## Zasady danych pilota

- Nie kopiuj danych użytkownika do issue, czatu, zrzutu ekranu ani logu.
- Zapisuj minimalny zakres niezbędny do obsługi sprawy.
- Testy automatyczne używają wyłącznie danych syntetycznych.
- Nie traktuj OCR/AI jako rozstrzygnięcia prawnego.

## Incydent

1. Wstrzymaj przyjmowanie nowych spraw, jeśli problem dotyczy autoryzacji,
   prywatności, błędnego terminu lub błędnej instrukcji bezpieczeństwa.
2. Zapisz czas, route, release i identyfikator żądania — bez treści dokumentu i
   danych osoby.
3. Przekaż przypadek właścicielowi produktu i właściwemu reviewerowi.
4. Przywróć ruch dopiero po poprawce, pełnym release-gate i weryfikacji
   `/healthz`.

## Wycofanie wersji

1. Wdróż ostatnią potwierdzoną wersję Sites.
2. Nie cofaj migracji D1 destrukcyjnym poleceniem; v1.16 nie zmienia schematu.
3. Sprawdź `/healthz`, publiczny Navigator i logowanie.
4. Udokumentuj powód wycofania i decyzję o ponownym otwarciu pilota.
