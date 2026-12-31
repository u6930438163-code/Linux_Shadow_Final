# Synchronizacja GitHub ↔ Shadow SI

Repozytorium: `u6930438163-code/Linux_Shadow_Final`, gałąź `main`.

Synchronizacja dotyczy **zatwierdzonych commitów** w zwykłym lokalnym klonie.
Zmiany z AI Studio muszą zostać zapisane i zatwierdzone w tym samym klonie
lub przekazane przez natywną integrację GitHub. Nie nadpisujemy prywatnych plików
ani nie publikujemy automatycznie niezweryfikowanej pracy agenta w publicznym repo.

Wymagania: Git, Python 3 (Debian/Linux), skonfigurowane poświadczenia GitHub
z prawem zapisu do tego repozytorium (np. klucz deploy SSH z write access albo
credential manager z ograniczonym tokenem; nigdy nie umieszczaj tokenu w URL).

W katalogu klonu:

```sh
npm run sync:github
npm run sync:github:watch
# Alternatywnie bez npm:
python3 scripts/github-sync.py --watch --interval 60
```

Demon pobiera `origin/main` co minutę, aktualizuje lokalną gałąź tylko fast-forward
lub wypycha lokalne commity. Nie robi force-push, reset, auto-rebase ani automatycznego
stagingu. Przy rozbieżności lub zmianach bez commita zatrzymuje synchronizację,
pozostawiając wszystkie pliki. Blokada w katalogu Git zapobiega nakładaniu uruchomień.
Przed push sprawdza każdą wychodzącą zmianę pod kątem znanych formatów sekretów,
plików prywatnych, symlinków i bardzo dużych plików. Jest to dodatkowa ochrona,
nie kompletny mechanizm DLP. Zatwierdzaj jedynie dane przeznaczone do publikacji.
Poświadczenia wpisuj do systemowego credential managera, nie do pliku projektu.

Stan ostatniego przebiegu: `data/github-sync-status.json`.
API aplikacji: `GET /api/github/sync` (podlega ochronie HTTP). Statusy:
`IN_SYNC`, `PULLED`, `PUSHED`, `DIRTY`, `DIVERGED`, `BUSY`, `BLOCKED`.
Brak pliku oznacza `NOT_RUN`, a nie sukces. Przy `DIVERGED` przejrzyj oba commity
i rozwiąż konflikt ręcznie za pomocą Git, następnie ponów synchronizację.

## Automatyczna praca na Debianie

Jeśli repo znajduje się w `~/Linux_Shadow_Final`:

```sh
mkdir -p ~/.config/systemd/user
cp deploy/shadow-github-sync.{service,timer} ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now shadow-github-sync.timer
systemctl --user start shadow-github-sync.service
systemctl --user list-timers shadow-github-sync.timer
journalctl --user -u shadow-github-sync.service -n 30
```

Dla innej lokalizacji dopasuj WorkingDirectory i ExecStart w pliku .service.
Aby uruchamiać po wylogowaniu, administrator może włączyć linger dla
właściwego konta użytkownika. Nie uruchamiaj usługi jako root.
Timer synchronizuje kod, ale nie wykonuje pobranego kodu ani automatycznie nie
restartuje serwera. Wdrożenie/restart po pull powinno następować po przejściu CI.
