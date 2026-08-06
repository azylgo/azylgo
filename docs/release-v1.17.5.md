# AzylGo v1.17.5 — pewna rejestracja na Workerze

## Zakres

- instancja Better Auth jest tworzona z bieżącego bindingu D1 dla każdego żądania zamiast przechowywania bindingu w globalnym stanie Workera;
- inicjalizacja schematu nie przechowuje już obietnicy operacji D1 pomiędzy żądaniami;
- ponowna rejestracja istniejącego adresu pokazuje właściwą informację o koncie zamiast ogólnego błędu;
- klient odróżnia limity prób, błędne dane, istniejące konto i niedostępność usługi bez ujawniania technicznych odpowiedzi serwera;
- awaryjna odpowiedź autoryzacji zawiera identyfikator żądania, a log Workera zapisuje ustrukturyzowany kontekst błędu;
- health check sprawdza również obecność bezpiecznego sekretu autoryzacji;
- test rejestracji używa bezpośrednio sesji utworzonej przy zakładaniu konta i nie maskuje problemu dodatkowym logowaniem.

## Granice

Zmiana nie usuwa ani nie modyfikuje istniejących kont, profili, spraw lub dokumentów.
