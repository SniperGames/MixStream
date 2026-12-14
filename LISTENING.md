# Statystyki i MixStream Wrapped

Statystyki są domyślnie wyłączone. Zaloguj się i włącz je w **Ustawienia → Statystyki i prywatność**. Zapis zaczyna się po wyrażeniu zgody. Prywatną sesję można włączyć na urządzeniu bez zmiany ustawienia całego konta.

## Zakres danych

- Potwierdzony postęp SoundCloud obejmuje utwory wybrane ręcznie, uruchomione automatycznie i odtwarzane losowo. W tle i przy zablokowanym ekranie pomiar działa wtedy, gdy osadzony odtwarzacz nadal dostarcza próbki postępu.
- YouTube nie udostępnia MixStream osobistych minut odsłuchu w swoim API. Raporty dotyczą SoundCloud.
- Pomiar bazuje na przyroście pozycji z widżetu. Pauza, skok pozycji i przerwa pomiaru dłuższa niż 15 sekund zamykają odcinek. Bufor bez postępu nie powiększa wyniku.
- Odtworzenie zalicza się po 30 sekundach potwierdzonego odsłuchu. Dla utworu krótszego niż 30 sekund obowiązuje próg połowy długości. Ukończenie wymaga potwierdzenia co najmniej 90% różnych pozycji utworu. Odtworzenie tego samego fragmentu zwiększa czas, a pokrycie tych samych pozycji jest liczone raz.
- Automatyczna playlista TOP 100 używa liczby zaliczonych odsłuchów. Przy remisie decyduje czas. Jest prywatna w chwili utworzenia. Ponowne zapisanie tego samego rocznika otwiera już istniejącą playlistę.
- Raporty miesięczne, dzienne i roczne używają ustawionej strefy czasowej. Podgląd bieżącego roku aktualizuje się po synchronizacji. Archiwum jest obliczane z historii, więc usunięcie odsłuchu zmienia również archiwalne wyniki.
- Udostępniane grafiki PNG generuje MixStream. Podgląd pozwala ukryć szczegóły. Grafiki nie zawierają adresu e-mail, identyfikatora konta ani zewnętrznych okładek. Przykładowe dane demonstracji istnieją tylko w pamięci otwartej strony.

## Prezentacja Wrapped

Plansze odtwarzają się automatycznie po otwarciu podsumowania. Możesz wstrzymać pokaz lub przeskakiwać między planszami. Podgląd grafiki i przełączenie karty wstrzymują pokaz. Wrapped wybiera jeden z trzech autorskich podkładów według czasu spędzonego z gatunkami podanymi w metadanych SoundCloud. Gdy nie widać wyraźnej przewagi, bierze pod uwagę pory i długość sesji oraz różnorodność utworów. Podkład można wyciszyć osobnym przyciskiem. Gdy w MixStream trwa odtwarzanie utworu z kolejki, podkład czeka na zakończenie tego odsłuchu.

## Zapis i usuwanie

Każdy odcinek zapisu dostaje unikalny identyfikator. Klient zapisuje odcinki w lokalnym buforze i wysyła je partiami. Przerwanie procesu może spowodować utratę bieżącego, jeszcze niewysłanego odcinka. Serwer odrzuca zduplikowane zdarzenia i zapis ze starszą wersją zgody. Stare, oczekujące zdarzenia po usunięciu historii są odrzucane na wszystkich urządzeniach, aby nie przywracać skasowanych odsłuchów.

Supabase zapisuje czas odebrania, właściciela, identyfikatory utworu, sesji i zdarzenia, platformę, typ urządzenia, kontekst playlisty, pozycje i potwierdzony czas. Tytuły, wykonawców i miniatury aplikacja odczytuje ze standardowych metadanych odtwarzacza. Prywatne adresy SoundCloud z tokenem nie trafiają do statystyk. Dane pozostają dostępne do chwili usunięcia historii lub konta.

## Wdrożenie i weryfikacja

1. Zastosuj migrację `supabase/migrations/20261214171912_listening_stats.sql` jednorazowo w projekcie MixStream. Pozostałe aplikacje mogą nadal działać z obecną wersją bazy. Nie ma żadnych dodatkowych kluczy API ani usług.
2. Uruchom `npm test`, `npm run build` i `npm run test:e2e`. Testy korzystają z lokalnego PostgreSQL i kontrolowanych zdarzeń odtwarzacza.
3. Na urządzeniach odbierających aktualizację sprawdź opt-in, automatyczną kolejkę, tryb prywatny, odczyt na drugim urządzeniu i utrzymanie działania na ekranie blokady.
