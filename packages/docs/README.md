# Stonekeep documentation

- [Instalacja (PL)](instalacja.md): skaner, serwer z konsolą, Docker, zespół i tryb jednoosobowy
- [Aktualizacja z 0.9.0 (PL)](aktualizacja.md): co zrobić przed, o co zapyta nowa wersja i jak wrócić
- [Usunięcie z projektu (PL)](usuwanie.md): `stonekeep odlacz`, co zostaje i dlaczego
- [Szybki start (PL)](szybki-start.md): `stonekeep init` i pierwsze kroki z RODO w pięć minut
- [Decyzje o polach (PL)](decyzje.md): `stonekeep check --base`, po co są dane i kto je dostaje
- [Ścieżki danych w kodzie (PL)](flows.md): `stonekeep flows`, dokąd kod może przekazywać dane osobowe i co zmieniło nowe wydanie
- [Połączenie z panelem agencji (PL)](panel-polaczenie.md): `stonekeep panel polacz`, `wyslij`, `stan`, `rozlacz`, CI
- [Zmiana w pull requeście i raport wydania (PL)](zmiany.md): `stonekeep pr`, zasady klienta, wyjątki, `stonekeep wydanie`
- [Integracje (PL)](integracje.md): co Stonekeep robi w Stripe, Auth0, PayU, Przelewy24, Mailchimp, GetResponse i Fakturowni
- [Konta testowe (PL)](konta-testowe.md): jak otworzyć konto testowe w PayU, Przelewy24, Fakturowni i BaseLinkerze, sprawdzić integrację jednym poleceniem i zamknąć konto
- [Przechowywanie (PL)](przechowywanie.md): `stonekeep retention plan`, co zostaje i dlaczego
- [Ocena skutków i analiza ryzyka (PL)](dpia.md): `stonekeep dpia`, czy ocena z art. 35 RODO jest potrzebna, ryzyka dla osób, dokument, która część jest nieaktualna po zmianie
- [Audyt ochrony danych (PL)](audyt.md): `stonekeep audyt`, 58 punktów kontrolnych z RODO i polskich ustaw, punkty własne firmy, fakty z projektu obok odpowiedzi człowieka, ustalenia z wagą i terminem, porównanie z poprzednim audytem, raport bez punktacji
- [Informacja a mapa danych (PL)](przejrzystosc.md): `stonekeep przejrzystosc`, powiązania, wersje informacji, kolejka rozbieżności, zaległe przeglądy
- [Podpis raportu (PL)](podpis-raportu.md): `stonekeep report keygen`, `sign`, `verify --public-key`, czego podpis nie dowodzi
- [WooCommerce (PL)](woocommerce.md): lokalny raport ze sklepu, tylko odczyt, sprawdzony na lokalnym sklepie, nie na żywym
- [Ankiety klientów i dostawców (PL)](ankiety.md): `stonekeep ankieta`, dowody z terminem, luki, pakiet z sumami SHA-256
- [Kopie zamówienia (PL)](zamowienia.md): sklep, Base i Allegro dla jednego numeru zamówienia
- [Wznowienie po awarii (PL)](wznowienie.md): prototyp, niepodłączony do polecenia `delete`
- [Porady, dokumenty i źródła prawa (PL)](prawo.md): `stonekeep porady`, `stonekeep dokumenty`, linki do RODO i UODO
- [Architecture](architecture.md): how scanning, classification and checking fit together
- [Rules](rules.md): the rule file format and how to customise classification
- [Record of processing (ROPA)](ropa.md): `stonekeep ropa`, the GDPR Art. 30 record in English or Polish
- [Breach response](breach.md): `stonekeep breach`, affected records and people, Art. 33 draft, console page
- [Data engine](engine.md): connector config, export, delete/anonymize with retention, masking
- [Bazy danych](bazy.md) (PL): wszystkie bazy w jednej tabeli, co działa, jak to sprawdzono, czego program odmawia
- [MySQL i MariaDB](mysql.md) (PL): sprawdzone wersje, prawa konta, czego program odmawia
- [SQLite](sqlite.md): reading, copy, plan and `delete --apply` on a file (Linux and Windows); what is left to do after a run; the write path and its proof
- [MongoDB](mongodb.md): `stonekeep mongo`, reads only; checked on one real server (MongoDB 8.3.18), and what was not shown
- [SQL Server](sqlserver.md): T-SQL files are read; the plan and the size of the work for the engine
- [PrestaShop](prestashop.md) (PL): podgląd i kopia danych klienta, co zostawia moduł RODO
- [SaaS connectors](connectors.md): Stripe, Auth0, PayU, Przelewy24, Mailchimp, GetResponse, Fakturownia, secrets, retries, the deletion orchestrator
- [Consent](consent.md): tamper-evident ledger, evidence, erasure hook, React SDK
- [HTTP API](server.md): approval workflow, keys, audit log, webhooks, Docker
- [Console](ui.md): the DPO/support web UI and its E2E tests
- [AI assistant and MCP](ai.md): `stonekeep setup`, privacy guardrail, prompt eval, MCP server, SKILL.md
- [Roadmap](roadmap.md): Poland-only focus on small teams and solo developers, pricing, status
- [What Stonekeep does NOT do](not-covered.md)
- [CI/CD integration](../../README.md#cicd-integration): GitHub Actions, GitLab CI, required checks

Stonekeep helps teams track personal data. Its classification is heuristic and needs human review.
It doesn't guarantee legal compliance.
