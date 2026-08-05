# AzylGo v1.16 — gotowość do kontrolowanego pilota

Data wydania: 5 sierpnia 2026

## Zakres

- `/healthz` zwraca `200` tylko wtedy, gdy Worker widzi wymagane bindingi D1 i
  R2; brak zależności daje `503` bez ujawniania nazw zasobów lub sekretów.
- Odpowiedź health check i HTML identyfikują aktywny release `v1.16`.
- Każdy ekran ma dostępny klawiaturą skrót do głównej treści i wspólny,
  widoczny focus.
- Ustawienie systemowe ograniczenia ruchu wyłącza płynne przewijanie i
  animacje.
- Testy obejmują publiczne wejścia, granice autoryzacji, prywatne cache,
  źródła, RTL, migracje D1, chronione pliki i health check.
- Procedura pilota, incydentu i wycofania wersji jest opisana w
  `docs/PILOT_RUNBOOK.md`.

## Kryteria wydania

- jeden pełny `npm test` przechodzi przed publikacją;
- `/`, `/navigator`, `/pomoc`, `/rejestracja` i `/logowanie` pozostają dostępne;
- `/konto`, `/sprawa/**` i `/api/portal/**` pozostają zamknięte bez sesji;
- `/healthz` nie jest cache'owany i nie zwraca danych użytkownika;
- release nie zmienia schematu D1, bindingów, sekretów ani reguł prawnych.

## Poza zakresem

- realne dane klientów w testach;
- automatyczne działania prawne lub wysyłka dokumentów;
- publiczne uploady i anonimowe przechowywanie odpowiedzi;
- rozszerzenie tłumaczeń modułów chronionych.
