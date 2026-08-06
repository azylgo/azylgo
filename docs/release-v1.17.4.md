# AzylGo v1.17.4 — stabilniejsze konto i mobilny portal

## Zakres

- rejestracja korzysta z sesji utworzonej przy zakładaniu konta i nie wykonuje drugiego, zbędnego logowania;
- minimalna długość 12 znaków dotyczy nowego hasła, a logowanie nie blokuje starszych kont z krótszym hasłem po stronie formularza;
- błędy logowania i rejestracji są rozróżnione, zachowują wpisane dane i otrzymują fokus dla klawiatury oraz czytnika ekranu;
- formularz sprawdza brakujący lub niepoprawny adres e-mail przed wysłaniem;
- mobilna nawigacja nie ucina kontrolek przy szerokości 360 px;
- usunięto z publicznego opisu niepotwierdzone obietnice wiadomości i komentarzy;
- przykładowy widok nie używa nazwiska osoby ani daty udającej potwierdzony termin;
- `/favicon.ico` ma bezpieczny fallback do istniejącego znaku SVG.

## Granice

Zmiana nie modyfikuje danych spraw, uprawnień, D1 ani dokumentów. Szczegółowy obowiązkowy onboarding sytuacji osoby pozostaje zakresem osobnego v1.18.
