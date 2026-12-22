# Plan treningowy dla trenerów i podopiecznych

Node.js + SQLite, bez zależności npm. Wymaga **Node.js 22.13 lub nowszego** (SQLite jest wbudowany w Node).

## Szybki start (Windows / Linux / Mac)

```
node server.js
```

Przy pierwszym uruchomieniu serwer:
- tworzy bazę `data/trening.db` i konto **admin** (login `admin`, hasło tymczasowe wypisane w oknie, zmienisz je po zalogowaniu),
- pobiera bazę ćwiczeń (897 pozycji) do `data/exercises.json`.

Otwórz `http://localhost:3000` (na telefonie adres `http://192.168...:3000` z okna serwera).
Własne hasło admina zamiast losowego: zmienna `ADMIN_PASSWORD` (np. `$env:ADMIN_PASSWORD="mojehaslo123"; node server.js` w PowerShellu).

## Role

| Rola | Co może |
|---|---|
| **Admin** | zakłada trenerów i podopiecznych, zmienia trenera podopiecznego, resetuje hasła, dezaktywuje konta, ma też funkcje trenera |
| **Trener** | zakłada **tylko swoich** podopiecznych, tworzy szablony planów i plany dla podopiecznych, przypisuje szablony, dodaje filmy YouTube i uwagi do ćwiczeń, widzi historię treningów podopiecznych |
| **Podopieczny** | widzi plany od trenera (tylko do odczytu) i własne, wykonuje trening, ma historię, może robić własne plany |

Konta zakłada trener/admin: podaje imię i login (podpowiadany automatycznie) oraz hasło tymczasowe. Aplikacja pokazuje gotowy
tekst z danymi do skopiowania i wysłania. Przy pierwszym logowaniu użytkownik ustawia własne hasło.

## Ćwiczenia: raz zdefiniowane, używane wszędzie, zmieniane pod podopiecznego

- **Własne ćwiczenie**: Ćwiczenia → „+ Własne ćwiczenie” (nazwa, partia, sprzęt, opis, zdjęcie, film). Możesz je później edytować (✏️).
- **Kopia ćwiczenia z bazy**: otwórz dowolne ćwiczenie → „Utwórz własną kopię do edycji”. Dostajesz własną wersję ze zdjęciami oryginału,
  ale z nazwą i opisem po polsku. Filtr „Tylko własne ćwiczenia” pokazuje tylko takie.
- **Domyślne ustawienia** (serie, powtórzenia, ciężar, przerwa, uwagi): ustawiasz raz w karcie ćwiczenia. Przy dodawaniu do planu
  są kopiowane do planu.
- **Zmiana pod podopiecznego**: w planie (ołówek przy ćwiczeniu) zmieniasz parametry i uwagi tylko w tym planie. Szablon, inne plany
  i domyślne ustawienia zostają bez zmian. Przycisk „Zapisz jako domyślne” przenosi wartości z planu do ćwiczenia.
- Edycja ćwiczenia lub domyślnych ustawień **nie zmienia planów już utworzonych** (plany podopiecznych są stabilne).
  Film domyślny działa inaczej: zmiana filmu ćwiczenia jest od razu widoczna wszędzie tam, gdzie plan nie ma własnego filmu.

## Filmy z YouTube

- **Przy ćwiczeniu w planie** (ołówek przy ćwiczeniu): film widzi podopieczny tylko w tym planie, razem z „Uwagami trenera”.
- **Domyślny film ćwiczenia** (zakładka Ćwiczenia → ćwiczenie → pole z linkiem): trener ustawia raz, a wszyscy jego podopieczni widzą film przy tym ćwiczeniu.
- Na ekranie treningu film pojawia się jako duży podgląd, po dotknięciu odtwarza się w aplikacji.

## Wdrożenie dla 200 osób (internet + HTTPS)

Najprościej na VPS z Dockerem (plik `docker-compose.yml` w paczce, HTTPS załatwia Caddy):

```
DOMAIN=trening.twojadomena.pl ADMIN_PASSWORD='mocne-haslo' docker compose up -d --build
```

Bez Dockera: `node server.js` za dowolnym reverse proxy z HTTPS (Caddy, nginx), z `TRUST_PROXY=1`.
Hosting typu Render/Railway/Fly.io też działa, ale **musi mieć trwały dysk** podpięty pod `DATA_DIR` (tam jest baza).

Zmienne środowiskowe: `PORT`, `HOST`, `DATA_DIR`, `TRUST_PROXY=1` (za proxy), `ADMIN_USER`, `ADMIN_PASSWORD`, `COOKIE_SECURE=1`.

**Uruchamiaj jedną instancję serwera** (SQLite jest zapisem do jednego pliku). Jedna instancja spokojnie obsłuży setki użytkowników.

## Zdjęcia ćwiczeń

Zdjęcia serwuje twój serwer (`/img/...`): pobiera je z internetu przy pierwszym użyciu i zapisuje w `data/img`.
Żeby wszystkie były gotowe od razu: `npm run prefetch-images` (ok. 1800 plików, jednorazowo).

## Administracja i bezpieczeństwo

- Kopia zapasowa: `npm run backup` zapisuje spójny plik `data/kopia-RRRR-MM-DD.db` (kopiuj go regularnie poza serwer).
- Zapomniane hasło admina: `node server.js --reset-password admin nowe-haslo-123`.
- Hasła: scrypt z solą. Sesje: losowy token w ciasteczku HttpOnly/SameSite, ważny 30 dni. Zmiana hasła, reset i dezaktywacja wylogowują.
- Logowanie: limit 8 błędnych prób na 15 min (login + IP). Filmy przyjmowane tylko jako linki YouTube.
- Dane planów są dostępne tylko właścicielowi, jego podopiecznemu i trenerowi podopiecznego (admin widzi wszystko).
- Nie ma automatycznego wysyłania maili (reset hasła robi trener/admin ręcznie).

## Struktura

```
server.js     serwer HTTP, API, logowanie, uprawnienia, cache zdjęć
db.js         schemat SQLite
public/       frontend (PWA)
data/         baza (trening.db), exercises.json, img/ (tworzone automatycznie)
```

## Import gotowego planu (np. z PDF od trenera)

1. Załóż konto podopiecznego (Użytkownicy → + Podopieczny), np. login `pawel`.
2. Zatrzymaj serwer (Ctrl+C) i w folderze aplikacji uruchom:

       node server.js --import-plan import/plan-dla-pawla.json pawel

   Bez loginu na końcu plan zostanie dodany jako szablon admina.
3. Uruchom serwer ponownie. Plan, filmy i zalecenia trenera są u podopiecznego.

Plik JSON ma strukturę: `name`, `info` (zalecenia trenera), `days[].items[]` z polami
`name, sets, reps, rest, note, video`. Brakujące ćwiczenia tworzone są jako własne.

## Kalendarz, statystyki, rekordy, pomiary, wiadomość trenera

- **Historia → Kalendarz / Statystyki / Lista / Ciało** (trener ma to samo w karcie podopiecznego: „Kalendarz i statystyki”).
- **Rekordy:** po zapisaniu treningu aplikacja pokazuje 🏆, gdy najcięższa seria w ćwiczeniu przebije poprzednią (pierwszy raz z ciężarem nie jest rekordem).
- **Komentarz i ocena** (😣–💪) wpisywane na ostatnim ćwiczeniu; trener widzi je w historii podopiecznego.
- **Pomiary ciała:** waga i obwody wpisuje podopieczny, trener je ogląda.
- **Wiadomość trenera:** w karcie podopiecznego; podopieczny widzi ją na ekranie „Plany”.
- Starsze bazy `trening.db` są uzupełniane o nowe kolumny automatycznie przy starcie.

## Ćwiczenia na czas (deska, isohold…)

W karcie ćwiczenia (Ćwiczenia → wybierz ćwiczenie → „Domyślne ustawienia”), w edycji pozycji w planie i w formularzu własnego ćwiczenia jest pole **Rodzaj ćwiczenia: Na powtórzenia / Na czas**. Dla ćwiczeń na czas wpisujesz sekundy (np. 60), a podopieczny na ekranie treningu ma przy serii przycisk ▶ (stoper): po odliczeniu seria sama się zaznacza i startuje przerwa. Rekordy i wykresy dla takich ćwiczeń liczone są z czasu (najdłuższa seria).

## Fly.io Sprites

Zobacz `deploy/start.sh` (port 8080, HTTPS za proxy). Instrukcja wdrożenia: krok po kroku w rozmowie z asystentem; kluczowe: `sprite url update --auth public`, usługa `sprite-env services create`, kopie przez `node server.js --backup` i checkpointy.
