# Audyt i poprawki — 2026-12-31

Zakres: repozytorium Linux_Shadow_Final, bazowy commit
`d8e8796fd7dd8ca15146a2d794a0f4f74cc9ed97`; przegląd punktów wejścia HTTP,
operacji na plikach, synchronizacji Git, lockfile i workflow CI.

| Stwierdzony problem | Zmiana |
|---|---|
| package-lock.json wskazywał inny produkt (svl-python-os); npm ci nie działał | odtworzono lockfile z manifestu Shadow SI; usunięto drugi niespójny lockfile Bun |
| Publiczny nasłuch 0.0.0.0, brak kontroli dostępu do stanu, skarbca, terminala, resetu i zadań agenta | domyślny loopback; w produkcji wymagany sekret; Basic/Bearer; walidacja Host i Origin, blokada cross-site |
| Vite allowedHosts=true | jawna lista zaufanych hostów i blokada dostępu do typowych plików prywatnych |
| Ograniczanie ścieżek tylko przez path.resolve | odrzucanie dowiązań, ukrytych i wrażliwych ścieżek; testy regresji |
| Stan zapisywany bez atomowej podmiany, domyślne uprawnienia plików | atomowa podmiana i tryb 0600; nowe katalogi 0700, wyłączony cache API i mediów |
| Przekierowania zewnętrznego runnera | brak przekierowań; HTTPS lub lokalny HTTP |
| Skan wzorców twierdził, że vLLM i bezpieczeństwo sieci są zweryfikowane bez testów | wynik rozróżnia kontrolę deklaratywną, wzorce, zakres i niewykonane testy |
| Brak synchronizacji kodu w Git | bezpieczny push/pull fast-forward, blokada wyścigu, konfliktów i typowych sekretów; timer i status |
| Brak audytu zależności w CI | codzienny i przy push/PR, przypięte akcje, cykliczne PR aktualizacji Dependabot |

## Wyniki w środowisku testowym

- Pierwszy npm audit: 11 podatnych pozycji (5 low, 5 high, 1 critical), ale dla
  **niewłaściwego** lockfile. Nie przypisujemy tych podatności działającemu Shadow SI.
- Po odtworzeniu lockfile i aktualizacjach: npm audit — 0 zgłoszonych pozycji
  (w tym dev; 339 pozycji zależności wg npm), kod wyjścia 0.
  Wybrane rozwiązane wersje: ws 8.23.4, cross-spawn 7.1.2, hono 4.13.28,
  Express 4.22.3, Vite 8.4.6, Google GenAI 3.12.0, TypeScript 7.1.2.
- npm ci --ignore-scripts: sukces (251 zainstalowanych pakietów);
  npm run lint: sukces; npm test: 80/80; npm run test:sync: 5/5;
  npm run build: sukces (ostrzeżenie rozmiaru głównego bundla ~966 kB).
- Smoke test uruchomionego serwera produkcyjnego na loopback z jednorazowym
  sekretem: /api/health, /api/state, /api/vault i /api/github/sync:
  bez uwierzytelnienia 401, z poprawnym tokenem 200. Obcy Host i Origin: 403.
  Sync status przed pierwszym przebiegiem: NOT_RUN.
- Lokalny skan typowych formatów tokenów w sprawdzonych plikach źródłowych
  (poza testowymi fikcyjnymi wartościami) nie dał trafień.
- Test Git: dwa niezależne klony i lokalny bare remote; przesył w obu kierunkach,
  zatrzymanie przy niezatwierdzonych zmianach i rozbieżności, odmowa wysłania
  tokenu i wcześniejszego commita ze ścieżką prywatną. Nie uruchomiono timera
  na docelowej VM ani nie przetestowano jej klucza GitHub.

## Ograniczenia i działania operacyjne

Skan npm nie gwarantuje braku nieznanych luk. Nie przeprowadzono audytu hosta,
zdalnego MCP/SSH, rzeczywistego vLLM, GitHub rulesets, historii sekretów ani pełnego
testu penetracyjnego. Skarbiec pozostaje danymi lokalnymi (nie szyfrowany na dysku
przez aplikację); zalecane szyfrowanie dysku i ograniczenie dostępu systemowego.
Publiczny dostęp wymaga HTTPS i poprawnej konfiguracji tokenu, a synchronizacja
— praw do docelowego repozytorium i uruchomienia timera na docelowym klonie.
Nie uruchamiaj usług jako root. Nie publikuj w publicznym repo prywatnych danych.

## Drugi etap: aktualizacje i responsywność

- Uaktualniono Express do 5.3.0, Three.js do 0.188.0, dotenv do 18.0.10,
  Motion do 15.1.0, Lucide do 1.98.0 oraz zgodne definicje typów.
  Zachowano typy Node 22 zgodne z runtime CI.
- Końcowy npm audit: 0 zgłoszonych podatności (łącznie z zależnościami dev).
  npm run check: sukces; 80 testów aplikacji i 5 testów synchronizacji.
- Test rzeczywistej przeglądarki Chromium na pięciu ekranach (320×640,
  390×844, 768×1024, 1280×800 i 1920×1080): PASS, bez błędów JavaScript.
  Nawigacja wszystkich modułów, pola terminala i skarbca, automatyczny wzrost
  pola czatu, brak poziomego przewijania i kontrola dostępu HTTP.
- Główny pakiet JS: ok. 966 kB → 376 kB; osobny pakiet 3D (~605 kB)
  ładowany na żądanie. To porównanie rozmiaru buildów, a nie pomiar czasu
  odpowiedzi modelu. Wciąż występuje ostrzeżenie rozmiaru pakietu 3D.
- Ujednolicono nazwę Bastilla Mitek; zachowano starsze identyfikatory API
  i migrację historii dla zgodności z istniejącymi danymi.
- Brak projektu Unity w repozytorium. Zaktualizowano rzeczywiście używany
  Three.js; zewnętrzny Unreal Pixel Streaming wymaga osobnego dostępu.
