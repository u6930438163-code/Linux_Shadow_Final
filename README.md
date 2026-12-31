# Shadow SI v2.0.0

Shadow SI v2.0.0 to lokalna aplikacja systemowa z terminalem, czatem Bastilla Mitek, widokiem stanu 3D i subagentem do zlecania zmian w repozytorium.

Obecna implementacja rozdziela:

- rzeczywiste operacje aplikacji i zapis stanu,
- dane konfiguracyjne i symulowane,
- opcjonalny Unreal Engine Pixel Streaming,
- fallback Three.js,
- opcjonalny zewnętrzny runtime subagenta Bastilla Mitek.

## Uruchomienie

```bash
npm ci
npm run dev
```

Aplikacja działa pod adresem `http://localhost:3000`.

## Komendy

```bash
npm ci
npm run dev
npm run lint
npm test
npm run build
npm run check
npm audit --omit=dev
```

## Health-check

- `GET /api/health` — status procesu.
- `GET /api/ready` — gotowość stanu, runtime Bastilla Mitek i Unreal Pixel Streaming.
- `GET /api/state` — pełny stan aplikacji.

## Dokumentacja

- [Architektura](./docs/ARCHITECTURE.md)
- [API](./docs/API.md)
- [Konfiguracja](./docs/CONFIGURATION.md)

## Subagent Bastilla Mitek

W czacie operator może wysłać wiadomość do Bastilla Mitek albo użyć przycisku **Zleć zmiany kodu**. Zadania i ich statusy są zapisywane w stanie aplikacji (`nikolaAgent`), widoczne w historii czatu i dostępne przez `GET /api/nikola/tasks`. `POST /api/nikola/tasks` tworzy zadanie, pokazuje status „Bastilla Mitek wprowadza zmiany” i deleguje je do skonfigurowanego runtime sesji.

Aplikacja nie zawiera lokalnego API `create_session` ani nie uruchamia subagentów z poziomu serwera. Aby umożliwić rzeczywistą pracę w repozytorium, ustaw po stronie procesu serwera `NIKOLA_AGENT_API_URL` na zaufany endpoint mostu sesji. Most przyjmuje `POST` z polami `taskId`, `agentName: "Bastilla Mitek"`, `prompt` i `workspace`; powinien utworzyć sesję agenta z uprawnieniami do pracy w podanym workspace, poczekać na jej zakończenie i zwrócić `{ "status": "SUCCEEDED", "sessionId": "...", "result": "..." }` albo `{ "status": "BLOCKED", "sessionId": "...", "error": "..." }`. Bez tego runtime zadanie jest jawnie oznaczane jako zablokowane — aplikacja nie udaje, że zmieniła kod. Historia zakończonych zadań pozostaje widoczna, a zadania przerwane restartem serwera są oznaczane jako zablokowane.

## Synchronizacja i bezpieczeństwo

- [GitHub ↔ lokalny klon, tryb automatyczny i diagnostyka](docs/GITHUB_SYNC.md)
- [Konfiguracja chronionego HTTP](docs/CONFIGURATION.md)
- `npm run check` — typy, testy aplikacji, testy synchronizacji, build.
- `npm audit --audit-level=low` — skan zależności (CI przy każdym push,
  PR i codziennie). Skan wzorców w aplikacji nie jest pełnym audytem CVE.

## Responsywność i test przeglądarkowy

Czat Bastilla Mitek obsługuje automatycznie rozszerzane pole wpisywania,
Enter (wysyłanie), Shift+Enter (nowa linia), klawiaturę IME i ekrany dotykowe.
Scena 3D jest ładowana na żądanie. Starsze identyfikatory API Nikola pozostają
dla kompatybilności. Projekt używa Three.js i opcjonalnego Unreal Pixel
Streaming, nie silnika Unity.

```bash
npx playwright install chromium
npm run test:ui
```

Testy obejmują produkcyjny serwer HTTP i pięć rozmiarów ekranu.

## Prywatny MCP / Cloudflare

[Konfiguracja i testy konektora](docs/MCP-CLOUDFLARE.md).
