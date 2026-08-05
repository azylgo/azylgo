# AzylGo v1.14 — arabski Navigator i prawdziwy RTL

Data wydania: 5 sierpnia 2026

## Zakres

- Publiczny Navigator rozpoczyna się od pełnoekranowego wyboru języka.
- Nazwy języków są pokazywane we własnych alfabetach i bez flag.
- Dodano kompletny arabski locale pack dla publicznego rozpoznania: risk screen,
  cztery ścieżki problemowe, wyniki, działania i źródła.
- Arabski interfejs ustawia `lang="ar"` i `dir="rtl"`, korzysta z logicznych
  kierunków CSS i odwraca wyłącznie ikony kierunkowe.
- Zmiana języka zeruje odpowiedzi przez ponowne utworzenie bezstanowej sesji.
  Wybór języka i odpowiedzi nie są zapisywane w cookies, URL, `localStorage`,
  `sessionStorage` ani na serwerze.
- Przy języku arabskim interfejs wyraźnie informuje, że dokumenty urzędowe i
  chronione moduły konta pozostają obecnie po polsku.

## Granica bezpieczeństwa

Reguły pilności nadal używają stabilnych kluczy niezależnych od języka. Arabski
locale zmienia wyłącznie treść i kierunek interfejsu. Nie dodano nowych reguł
prawnych, obliczeń terminów, zapisu danych ani publicznego przesyłania dokumentów.

Arabskie tłumaczenie jest tłumaczeniem produktowym pierwszego wydania i przed
pilotażem z osobami w sytuacjach wysokiego ryzyka wymaga przeglądu native speakera
oraz osoby znającej polską procedurę ochrony międzynarodowej.

## Źródła

Adresy źródeł i daty ich przeglądu są identyczne w polskim i arabskim locale
packu. Źródłami pozostają oficjalne strony `gov.pl` wskazane w v1.13.
