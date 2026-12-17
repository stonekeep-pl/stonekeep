# Usunięcie Stonekeep z projektu (PL)

```bash
npx @stonekeep/cli odlacz
```

Polecenie jest od następnej wersji po 0.9.0. W PowerShell wpisz `npx.cmd`. Polecenie pokazuje pliki, które utworzyło `init`, pyta o zgodę i usuwa tylko te, których nikt od tego czasu nie zmienił. Zmienione pliki wymienia i zostawia, bo mogą być w nich Wasze decyzje, np. cele i podstawy prawne w `stonekeep.ropa.yaml`.

| Wywołanie           | Co robi                                             |
| ------------------- | --------------------------------------------------- |
| `odlacz`            | pokazuje listę i pyta; bez terminala tylko pokazuje |
| `odlacz --dry-run`  | tylko pokazuje; w CI tak jest zawsze                |
| `odlacz --apply`    | usuwa bez pytania, także w CI                       |
| `odlacz apps/panel` | to samo dla jednego projektu w repozytorium         |

## Skąd Stonekeep wie, co jest jego

`init` zapisuje listę w `stonekeep-files.json`: ścieżkę i sumę SHA-256 każdego utworzonego pliku. Zatwierdź ją w Git razem z resztą. `scan` odświeża w niej sumę mapy danych. Inne końce wierszy (Git na Windows) nie liczą się jako zmiana. Plik, który istniał przed `init`, nigdy nie trafia na listę.

Na liście mogą być tylko pliki, które `init` tworzy: mapa, konfiguracja, szablon rejestru, workflow, a przy `init --from` także polityka. Gdy wskazuje cokolwiek innego, polecenie kończy się błędem i niczego nie usuwa.

Projekty skonfigurowane wersją 0.9.0 nie mają tej listy. `odlacz` wymieni wtedy znalezione pliki, ale usuniesz je sam.

## Czego `odlacz` nie usuwa

- **Dokumentów i decyzji:** `rodo/`, `stonekeep.policy.yaml`, `stonekeep.connector.yaml`, zapisanych rejestrów, raportów i kart naruszeń. Możesz ich potrzebować jako dowodu, że firma wypełniała obowiązki.
- **Rejestru zgód** (plik SQLite wskazany w `stonekeep.connector.yaml`). To dowód zgód klientów.
- **Zadania w `.gitlab-ci.yml`,** bo wpisał je człowiek. Usuń je ręcznie. Bez mapy danych CI będzie czerwone.
- **Wymaganej kontroli w GitHub.** Wyłącz ją w Settings, Rules. Inaczej każdy pull request będzie na nią czekał bez końca.
- **Pakietu w projekcie:** `npm uninstall @stonekeep/cli`, a jeśli był potrzebny tylko dla Stonekeep, także `pg`, `@faker-js/faker`, `better-sqlite3` i `@anthropic-ai/sdk`.

## Kopia programu po `npx`

Leży w pamięci podręcznej npm. `npm cache npx ls` pokaże jej klucz, `npm cache npx rm <klucz>` ją usunie. Poza tym Stonekeep nic nie zapisuje poza projektem i nie ma konta ani danych na naszym serwerze.

Konsola na własnym serwerze (`@stonekeep/server`) to osobna instalacja i `odlacz` jej nie dotyczy.
