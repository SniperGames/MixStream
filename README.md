# MixStream

Wspólne playlisty i kolejka odtwarzania YouTube oraz SoundCloud. Interfejs PL/EN obsługuje playlisty mieszane, osobną kolejkę, historię sesji i przywracanie pozycji utworu.

**Strona:** [snipergames.github.io/MixStream/](https://snipergames.github.io/MixStream/)

[Prywatność i warunki](https://snipergames.github.io/MixStream/?view=privacy)

## Korzystanie

1. Wybierz **Importuj playlistę** i wklej publiczny link do utworu lub playlisty. Kolejne importy w widoku otwartej playlisty dopisują utwory na końcu, w kolejności źródłowej.
2. MixStream sprawdza powiązane źródła po otwarciu playlisty i co 15 minut w otwartym widoku przy aktywnej karcie. Opcja **Odśwież ze źródeł** sprawdza je od razu. Nowe utwory trafiają na koniec zapisanej playlisty, z zachowaniem jej kolejności, ręcznie usuniętych wpisów i bieżącej kolejki. Jeżeli starsza playlista nie ma przypisanego źródła, zaimportuj ten sam link do otwartej playlisty z wyłączonym zachowywaniem duplikatów.
3. Odtwórz playlistę albo utwór. Otwórz **Kolejkę odtwarzania** ikoną w dolnym pasku. Przeciągaj uchwyty lub użyj opcji przesunięcia w menu. Opcje poszczególnych utworów umożliwiają dodanie do kolejki lub odtworzenie następnego.
4. Po włączeniu kont zaloguj się przez Google. MixStream przywróci playlistę, głośność, ustawienia, kolejkę i zapisaną pozycję. Jeśli przeglądarka zatrzyma start, wybierz **Wznów odtwarzanie**.
5. W ustawieniach można zmienić język i motyw oraz wyeksportować playlisty i ustawienia w JSON. Import kopii dopisuje playlisty do istniejącej biblioteki i przywraca ustawienia.

## Uruchomienie lokalne

Wymagany Node.js 24.

```bash
npm ci
npm run dev
npm test
npm run build
npx playwright install chromium
npm run test:e2e
```

Vitest testuje logikę kolejki i wykonuje migrację w PostgreSQL (PGlite), w tym izolację danych dwóch kont i odrzucanie starszego zapisu. Playwright sprawdza responsywny interfejs, przepływ z 114 utworami, przechodzenie między źródłami oraz przywrócenie zapisu w drugim kontekście przeglądarki. Testy podstawiają odtwarzacze i odpowiedzi usług. Możesz wskazać lokalną instalację Chromium przez `MIXSTREAM_CHROMIUM`.

## Włączenie kont i importu YouTube

Potrzebujesz dedykowanego projektu Supabase oraz projektu Google Cloud z włączonym **YouTube Data API v3**.

1. W Google Cloud utwórz klienta OAuth typu **Web application** dla Google Sign-In. Dodaj do niego adres przekierowania Supabase `https://<project-ref>.supabase.co/auth/v1/callback` i publiczne źródło aplikacji `https://snipergames.github.io`. W trybie testowym Google OAuth dodaj konta testowe, a przed udostępnieniem logowania wszystkim opublikuj ekran zgody, stosując wymagania Google.
2. W Supabase włącz dostawcę Google i wpisz identyfikator oraz sekret klienta OAuth. W **Authentication → URL Configuration** ustaw Site URL i Redirect URL na `https://snipergames.github.io/MixStream/`. Do pracy lokalnej można dodatkowo dopuścić `http://localhost:5173/`.
3. Ogranicz serwerowy klucz API Google do **YouTube Data API v3**. Skonfiguruj migrację i funkcje, korzystając z [Supabase CLI](https://supabase.com/docs/guides/functions/deploy).

```bash
supabase login
supabase link --project-ref <project-ref>
supabase db push
supabase secrets set --env-file /ścieżka/poza/repozytorium/mixstream-secrets.env
supabase functions deploy music
supabase functions deploy delete-account
```

Prywatny plik sekretów funkcji może zawierać następujące pola.

| Pole | Przeznaczenie |
|---|---|
| `YOUTUBE_API_KEY` | Klucz serwerowy YouTube Data API v3. |
| `SOUNDCLOUD_CLIENT_ID` | Opcjonalny identyfikator oficjalnej aplikacji SoundCloud. |
| `SOUNDCLOUD_CLIENT_SECRET` | Opcjonalny sekret oficjalnej aplikacji SoundCloud. |
| `SITE_ORIGINS` | Dopuszczone źródła, np. `https://snipergames.github.io,http://localhost:5173`. |

Supabase dostarcza `SUPABASE_URL` i `SUPABASE_SERVICE_ROLE_KEY` wewnątrz funkcji. Funkcje weryfikują token przy pomocy Supabase Auth przed wykonaniem operacji i mają limit zapytań na konto.

### Publikacja

W GitHub **Settings → Pages → Source** wybierz *GitHub Actions*. W **Settings → Secrets and variables → Actions → Variables** ustaw następujące publiczne wartości.

| Zmienna | Wartość |
|---|---|
| `VITE_SUPABASE_URL` | Adres projektu, np. `https://<project-ref>.supabase.co`. |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | Publiczny klucz Publishable z projektu Supabase. |

Uruchom workflow **MixStream Pages**. Do lokalnego uruchomienia użyj tych samych nazw w `.env.local`. Klucze API dostawców i sekret OAuth należą do konfiguracji serwerowej.

## Zachowanie odtwarzacza i ograniczenia

- Tryb gościa przechowuje stan w tej przeglądarce. Po podłączeniu backendu kolejka, historia i pozycja są zapisywane z kontrolą wersji rekordu. Przy konflikcie MixStream ładuje nowszy zapis konta. Pozycja jest zapisywana co pięć sekund podczas odtwarzania oraz przy kluczowych operacjach.
- Publiczne treści SoundCloud można importować przez oficjalny Widget API. Dostęp do oficjalnego API SoundCloud umożliwia przechodzenie przez strony wyników i pobieranie podobnych utworów. Gdy widżet playlisty zwraca tylko identyfikatory części utworów, MixStream odczytuje ich metadane z widżetów poszczególnych nagrań. Import dużych playlist może potrwać dłużej. Aplikacja zgłasza wpisy, których widżet nie udostępnia. Import prywatnych playlist wymagających autoryzacji właściciela nie jest dostępny. Niepubliczne playlisty YouTube działają, jeśli zwraca je odpytywane API.
- W YouTube podobne utwory opierają się na wyszukiwaniu według wykonawcy. Wyniki SoundCloud mogą pochodzić z oficjalnej listy podobnych nagrań. Oba źródła podlegają ograniczeniom dostępności, regionu, osadzania, konta i limitom API.
- MixStream osadza oficjalne odtwarzacze. Kontynuacja rozpoczętego utworu po zmianie karty zależy od odtwarzacza i przeglądarki. Kolejne utwory YouTube mogą odtwarzać się w ramach jednej listy w osadzonym odtwarzaczu. Przy zmianie źródła MixStream przygotowuje następny odtwarzacz podczas bieżącego utworu. Jeżeli przeglądarka zablokuje autostart w ukrytej karcie, MixStream spróbuje ponownie po powrocie. Przycisk wznowienia pozwala rozpocząć odtwarzanie ręcznie. Nie przechwytuje ani nie zapisuje plików audio. Metadane dostawców są odczytywane ponownie po otwarciu strony i pozostają w pamięci otwartej karty. Zapis biblioteki zawiera odnośniki do wybranych utworów i dane utworzone przez użytkownika.
- Na zgodnych urządzeniach interfejs można dodać do ekranu głównego. Wybrane sterowanie systemowe SoundCloud zależy od obsługi Media Session w przeglądarce.

[YouTube IFrame Player API](https://developers.google.com/youtube/iframe_api_reference) · [YouTube Data API](https://developers.google.com/youtube/v3) · [SoundCloud Widget API](https://developers.soundcloud.com/docs/api/html5-widget/) · [Supabase Google Sign-In](https://supabase.com/docs/guides/auth/social-login/auth-google)

## MixStream Wrapped

[Statystyki, zasady naliczania i wdrożenie](LISTENING.md).
