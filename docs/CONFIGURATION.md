# Konfiguracja

## Zmienne środowiskowe

- `UNREAL_PIXEL_STREAMING_URL` — adres serwera Unreal Engine Pixel Streaming.
- `NIKOLA_AGENT_API_URL` — zaufany endpoint, który tworzy i wykonuje sesję subagenta.
- `LUCY_VLLM_URL` — opcjonalny endpoint modelu OpenAI-compatible.
- `LUCY_VLLM_API_KEY` — opcjonalny klucz dla upstream modelu.

## Bezpieczne wartości domyślne

W środowisku AI Studio subagent Nikola domyślnie korzysta ze zintegrowanego mostu (`AI_STUDIO_PROJECT_BRIDGE`) oraz klucza `GEMINI_API_KEY` (jeśli dostępny), wprowadzając i weryfikując zadania bezpośrednio w projekcie. Zewnętrzny runner `NIKOLA_AGENT_API_URL` jest opcjonalny.

Bez działającego Pixel Streaming UI automatycznie używa lokalnego fallbacku Three.js.

Sekrety nie powinny mieć prefiksu `VITE_`, ponieważ zmienne tego prefiksu mogą być publicznie dostępne w przeglądarce.

## Zabezpieczenia HTTP

- `PORT` (domyślnie 3000), `SHADOW_BIND_HOST` (domyślnie 127.0.0.1).
- `SHADOW_ACCESS_TOKEN` — ustaw długi losowy sekret (minimum 24 znaków; np.
  `openssl rand -hex 32`), wymagany w produkcji i dla dostępu zdalnego.
- `SHADOW_ALLOWED_ORIGINS` — rozdzielone przecinkiem dokładne adresy HTTPS
  zaufanych proxy, bez ścieżek i końcowego ukośnika. Nie używaj wildcardów.
- Przeglądarka korzysta z HTTP Basic (użytkownik `shadow`, hasło = token).
  Klienci API mogą użyć `Authorization: Bearer ...`. Nie zapisuj sekretu w GUI.
- Zdalny dostęp udostępniaj wyłącznie przez HTTPS, najlepiej proxy skierowane
  na 127.0.0.1; nie wystawiaj niezaszyfrowanego portu aplikacji bezpośrednio.
  Ograniczenia Host/Origin odrzucają nieznane źródła i zapytania cross-site.
  Otwórz aplikację bezpośrednio w przeglądarce; osadzanie w obcych iframe jest
  celowo blokowane. Produkcję uruchamiaj z `NODE_ENV=production` po buildzie.
- Dostęp do zewnętrznego runnera Nikoli: HTTPS lub HTTP wyłącznie loopback;
  przekierowania nie są obsługiwane.

## Synchronizacja GitHub

Zobacz [GITHUB_SYNC.md](GITHUB_SYNC.md). Używamy jednego lockfile npm;
usunięto niespójny lockfile Bun. `npm ci` instaluje wersje z poprawnego lockfile.
