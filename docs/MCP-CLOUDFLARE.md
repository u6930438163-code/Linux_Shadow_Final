# Linux Shadow Final — prywatne MCP

Dedykowany Worker `linux-shadow-final-mcp`, odrębny od `shadow`, `system-2810` i repo 2809. Endpoint: `https://linux-shadow-final-mcp.bastilla-u6930438163.workers.dev/mcp`. Bez Workers AI i bez otwierania portu Linuxa. Worker przechowuje ograniczoną kolejkę w SQLite Durable Object; aplikacja odpytuje ją wychodzącym HTTPS co 30 s. Nie zastępuje hostingu Linuxa. Ustawienia są domyślnie wyłączone.

## Konfiguracja
1. W Cloudflare Worker Settings → Variables and Secrets dodaj dwa różne losowe sekrety (co najmniej 32 znaki, np. `openssl rand -hex 32`): `SHADOW_MCP_TOKEN` dla klienta MCP, `SHADOW_RELAY_AGENT_TOKEN` dla hosta. Nie zapisuj ich w repo i nie używaj tokena GUI.
2. W AI Studio/na hoście skonfiguruj `SHADOW_MCP_RELAY_ENABLED=true`, `SHADOW_RELAY_AGENT_TOKEN` (identyczny jak **agent** w Workerze), `SHADOW_MCP_RELAY_URL=https://linux-shadow-final-mcp.bastilla-u6930438163.workers.dev`, istniejący `GEMINI_API_KEY` i `SHADOW_MCP_GEMINI_MODEL` (rzeczywisty identyfikator modelu). Uruchom ponownie aplikację. Nie włączaj billingu. Token klienta pozostaje wyłącznie w kliencie MCP i Workerze.
3. Klient MCP: Streamable HTTP, nagłówek `Authorization: Bearer <SHADOW_MCP_TOKEN>`; `initialize`, `ping`, `tools/list`, `tools/call`, `resources/list`. Wersje 2025-03-26, 2025-06-18, 2025-11-25. Tryb bez sesji i bez SSE GET.
4. `shadow_status` potwierdza heartbeat hosta (do 95 s); `modelConfigured` nie dowodzi inferencji. `shadow_ask` wymaga `requestId` oraz `question`; `shadow_result` odpytuje ten sam identyfikator. Wynik zawiera model/providera, błąd jest jawny, nie ma sztucznej odpowiedzi. Każdy identyfikator przeznacz na jedno pytanie.

## Zakres i ograniczenia
MCP jest tekstowy, nie daje dostępu do terminala, plików, danych operatora ani fikcyjnej telemetrii. Brak autoryzacji lub brak sekretów powoduje odrzucenie żądania. Worker health jest minimalny i publiczny; pozostałe endpointy chronione. Maks. 64 zadań w kolejce / do 24 h, 2000 znaków pytania, 10000 znaków odpowiedzi, 120 s dzierżawy; przeterminowane wykonania kończą się błędem bez ponownego generowania. Usuwanie starych rekordów przy kolejnej aktywności, nie gwarancja bezpiecznego wymazania kopii platformy. Nie wysyłaj danych poufnych w pytaniach, treść przechodzi przez Cloudflare i skonfigurowane API Gemini. Wymaga działającego procesu aplikacji i połączenia sieciowego. Limity darmowych planów nadal obowiązują.

Test protokołu i transportu (mock provider, bez sieci): `node --test cloudflare/*.test.mjs`.
