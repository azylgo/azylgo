# AzylGo v1.13 — bezstanowe rozpoznanie gościnne

Data weryfikacji zakresu: 5 sierpnia 2026.

## Zakres

- `/navigator` jest dostępny bez konta i nadal otrzymuje nagłówek
  `Cache-Control: private, no-store`.
- Pierwszym etapem jest uniwersalne sprawdzenie pilnego ryzyka. Bezpośrednie
  zagrożenie przerywa dalsze pytania.
- Odpowiedzi istnieją wyłącznie w stanie bieżącej strony. Navigator nie używa API,
  cookies, `localStorage`, `sessionStorage`, parametrów URL ani przesyłania
  dokumentów.
- Logika priorytetu korzysta ze stabilnych, niezależnych od języka kluczy. Polska
  treść pozostaje w locale packu przygotowanym do przyszłych języków i RTL.
- Wynik pokazuje jeden pierwszy krok, oficjalne źródła i datę ich sprawdzenia.
  Dopiero później proponuje zalogowanie albo utworzenie konta.
- Zapisywanie spraw, dokumenty, OCR, wywiady, terminy, przypomnienia i generowanie
  pism pozostają za autoryzacją.

## Źródła sprawdzone dla tego wydania

- Numer alarmowy 112: <https://www.gov.pl/web/numer-alarmowy-112/numer-alarmowy>
- Nieodpłatna pomoc prawna: <https://www.gov.pl/web/nieodplatna-pomoc>
- Decyzja w sprawie ochrony: <https://www.gov.pl/web/udsc/decyzja>
- Nieodpłatna pomoc prawna UdSC: <https://www.gov.pl/web/udsc/informacje-ogolne>
- Prawa i obowiązki wnioskodawcy: <https://www.gov.pl/web/udsc/prawa-i-obowiazki--wnioskodawca>
- Pomoc społeczna: <https://www.gov.pl/web/gov/skorzystaj-z-pomocy-spolecznej>
- Pomoc socjalna w procedurze: <https://www.gov.pl/web/udsc/pomoc-socjalna-w-trakcie-procedury-uchodzczej>

## Poza zakresem

Wydanie nie zmienia DNS, Proton Mail, Cloudflare bindings, sekretów produkcyjnych
ani danych. Nie obejmuje wdrożenia produkcyjnego.
