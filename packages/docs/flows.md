# Dokąd kod może przekazywać dane osobowe

`stonekeep flows` czyta kod TypeScript, JavaScript, PHP i Python i pokazuje możliwe ścieżki danych osobowych: od
bazy albo formularza do dziennika zdarzeń, usługi AI, analityki, zapytania HTTP, pliku i bazy. Śledzi je
przez kolejne funkcje i pliki.

Schemat bazy może się nie zmienić, a dane i tak trafią do nowego odbiorcy, bo ktoś dopisał telefon
klienta do dziennika albo do zapytania do AI. `stonekeep check` tego nie zauważy, bo mapa danych nadal
się zgadza. Zauważy to porównanie wersji: `stonekeep flows --base <poprzednia wersja>`.

**Możliwa ścieżka to nie dowód przekazania.** Stonekeep czyta kod, nie uruchamia go i nie widzi ruchu
w sieci. Pokazuje, co tak napisany program może zrobić. Pusta lista też niczego nie dowodzi.

Analiza działa lokalnie i niczego nie wysyła. W wyniku są nazwy pól i funkcji, ścieżki plików i numery
linii. Gdy dane idą pod adres wpisany w kodzie, wynik pokazuje nazwę serwera, nigdy ścieżki, parametrów ani loginu.
Nie ma w nim treści kodu, innych napisów ani wartości. W raporcie dla klienta adres wewnętrzny nie ma nazwy.

## Początek

1. Utwórz mapę danych: `stonekeep scan`. Wtyczka WooCommerce albo moduł PrestaShop zwykle nie ma własnego
   schematu bazy i `scan` to powie. Wtedy pomiń ten krok: `flows` rozpozna pola po nazwach i po obiektach
   sklepu, a w raporcie napisze, że działał bez mapy danych.
2. Zainstaluj `typescript` w wersji 5 tam, gdzie jest Stonekeep. Projekt w samym PHP albo w samym Pythonie go nie potrzebuje.
3. Uruchom `stonekeep flows --init`. Polecenie dopisze do `stonekeep.config.json` sekcję `flows` i zaproponuje nazwy
   odbiorców, których adres ma w kodzie nazwę, np. `KURIER_URL`. Każdego wpisuje jako firmę zewnętrzną: popraw nazwę i
   rodzaj. Sekcję możesz też dodać ręcznie; na początek wystarczy `"flows": {}`.

```json
{
  "flows": {
    "organization": "agencja-przykladowa",
    "project": "sklep-1",
    "targets": {
      "KURIER_URL": { "name": "kurier", "kind": "external_service" },
      "CRM_URL": { "name": "crm", "kind": "own_service" }
    }
  }
}
```

| Klucz                     | Znaczenie                                                                                                                                                                                                                      |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `organization`, `project` | czyj to projekt; potrzebne, żeby zapisać decyzję. Decyzja jednego sklepu nie działa w drugim                                                                                                                                   |
| `targets`                 | nazwa z kodu → odbiorca: stała lub zmienna środowiskowa z adresem, sama nazwa hosta (`api.crm.pl`) albo pakiet (`crm-klient`). Nie wpisuj całego adresu. Rodzaje: `own_service`, `external_service`, `ai_service`, `analytics` |
| `loggers`                 | obiekty dziennika, których Stonekeep sam nie rozpozna                                                                                                                                                                          |

Bez wpisu w `targets` odbiorca ma nazwę stałej z kodu i dopisek, że właściciel nie jest opisany.
Gdy adres stoi wprost w kodzie, odbiorcą jest nazwa hosta.

`localhost`, `127.0.0.1`, `::1` i adresy z sieci prywatnych wpisane w kodzie to własny system firmy
(`own_service`), a nie inna firma. Raport pisze wtedy „własny system pod adresem wewnętrznym”. Dane osobowe nadal
tam trafiają, więc ścieżka zostaje na liście. Tak samo jest ze stałą, pod którą kod wpisuje tylko taki adres.
`flows --init` proponuje dla niej `own_service`. Wpis w `targets` jest ważniejszy: jeśli wcześniejsza wersja
programu zapisała tam taki adres jako `external_service`, popraw go ręcznie. `pr` nadal pyta, do czego ten system
potrzebuje nowego pola, dopóki nie nazwiesz go w `targets`.

Wpis dla stałej mówi o adresie, który ona wtedy miała. `pr` i `wydanie` przestają na nim polegać, gdy kod wpisuje do tej
stałej inny host niż we wcześniejszej wersji: pytają o ten host i podają obie nazwy, np. „api.partner.example (w kodzie:
CRM_URL)”. Pytania nie ma, gdy host jest ten sam co wcześniej, ma własny wpis w `targets` albo zna go tylko serwer
(`process.env.CRM_URL`). Adres domyślny też jest w kodzie: o nowy albo zmieniony host w
`process.env.CRM_URL ?? 'https://…'`, w `getenv('CRM_URL') ?: '…'` i w `env('CRM_URL', '…')` pada pytanie, chyba że to
`localhost` albo adres wewnętrzny. Tak samo z adresem, który kod sam wpisuje do zmiennej:
`process.env.CRM_URL = 'https://…'`, `Object.assign(process.env, { CRM_URL: 'https://…' })`,
`putenv('CRM_URL=https://…')`, `$_ENV['CRM_URL'] = '…'`, `$_SERVER['CRM_URL'] = '…'`.

`pr` czyta też adresy z plików `.env`, `.env.production` i podobnych, gdy zmiana je dotyka. Jeśli plik wpisuje do
zmiennej inny host zewnętrzny niż wcześniej, a przez tę zmienną wychodzą dane osobowe, raport podaje ten host jako
nowego odbiorcę, wskazuje wiersz pliku i dopisuje, że z kodu nie widać, czy serwer ten plik czyta. Gdy przez zmienną
nie wychodzą żadne dane osobowe, które Stonekeep znalazł, zostaje jeden wiersz w „Nie sprawdzono”. Plików do testów
(`.env.test`, `.env.ci`) Stonekeep nie czyta.

Inaczej `pr` traktuje pliki, które trafiają do repozytorium po to, żeby powiedzieć, jak ustawić serwer: `.env.example`
i podobne, `docker-compose.yml`, `ENV` w pliku `Dockerfile` oraz `env` i `variables` w pliku CI. Gdy taki plik podaje dla
zmiennej adres zewnętrznej firmy, `pr` używa tego hosta tak, jak adresu wpisanego w kodzie, także gdy plik się nie
zmienił. Wartość przykładowa (`example.com`, `localhost`, nazwa usługi z `docker-compose`) niczego nie dowodzi. Samo
`flows` tych plików nie czyta. Szczegóły: [Dane, które wychodzą obok kodu](zmiany.md#dane-które-wychodzą-obok-kodu).

Adres `ws://` albo `wss://` to też adres: przy `WebSocket`, pakiecie `ws` i `socket.io-client` odbiorcą jest host,
z którym program się łączy. Zakres `100.64.0.0/10` (sieć operatora, Tailscale) jest adresem wewnętrznym, tak jak
`10.0.0.0/8`.

Adres złożony z kawałków (`'https://api.' + 'partner.example/v1'`) Stonekeep czyta w całości, a adres IP zapisany inaczej
(`http://3405803783/`) podaje w zwykłej postaci. „Adres wewnętrzny” pisze tylko wtedy, gdy cały host stoi w kodzie. Gdy
hosta nie widać do końca (`'https://api.' + x`), odbiorca jest nieustalony.

Stonekeep zna z nazwy usługi AI i analityki oraz 19 innych odbiorców, po pakiecie albo adresie: Stripe,
PayU, Przelewy24, GetResponse, MailerLite, Mailchimp, SMSAPI, Twilio, SendGrid, Resend, Mailgun, Postmark,
Brevo, Mailjet, Sentry, Bugsnag, Google Analytics, Meta i pocztę (nodemailer, PHPMailer). Lista ze
źródłem przy każdej pozycji jest w `packages/core/src/flows/paths/services.ts`. W PHP pakiet bywa wołany przez klasę
bez przestrzeni nazw albo przez funkcję: `Segment::track(…)`, `Mixpanel::getInstance(…)->track(…)`,
`PostHog::capture(…)`, `\Sentry\captureMessage(…)`. To też są odbiorcy, w `flows` i w `pr`. Gdy dane osobowe dostaje pakiet spoza listy, raport pyta
o niego z nazwy: „nieznany odbiorca: pakiet X”. Na takie pytanie odpowiadasz wpisem w `targets`.

## Przed wydaniem nowej wersji

```bash
stonekeep flows --base main                  # gałąź, znacznik albo skrót commita
stonekeep flows --base ../poprzednia-wersja   # albo katalog
stonekeep flows --base main --fail-on-new    # dla CI: kod 1, gdy jest nowa ścieżka bez decyzji
```

Wynik dzieli ścieżki na nowe, zmienione, usunięte i bez zmian:

- **nowe**: nowe pole albo nowy odbiorca tego samego pola;
- **zmienione**: ta sama ścieżka, ale inna postać danych, np. ktoś usunął maskowanie;
- **bez zmian**: także wtedy, gdy kod przeniesiono do innego pliku lub zmieniono nazwę funkcji.

Każda ścieżka ma stały numer. Całą drogę jednej z nich pokazuje `stonekeep flows --pokaz <numer>`.

| Format            | Dla kogo                                                                   |
| ----------------- | -------------------------------------------------------------------------- |
| `--format text`   | programista: pliki, linie, kolejne kroki, zastrzeżenia                     |
| `--format klient` | klient agencji: pola, odbiorcy i stan decyzji, bez plików, linii i numerów |
| `--format json`   | narzędzia; pole `version` ma wartość `2`; `sources` to odcisk plików kodu  |
| `--format sarif`  | GitHub code scanning                                                       |

Pole, którego nikt nie ocenił, a które dokądś trafia, stoi osobno: w dziale „Pola, których nikt nie ocenił”,
a w JSON w `questions`. To pytanie, a nie ścieżka danych osobowych, więc `--fail-on-new` go nie liczy
i nie da się go zaakceptować. Odpowiedź wpisujesz w `overrides`: `category` albo `ignore`.

Raport JSON kończy pole `sources`: `algorithm`, liczba plików kodu, które analiza przeczytała, i jeden
skrót SHA-256 policzony ze skrótów ich ścieżek i treści. Nie ma w nim żadnej ścieżki ani wiersza kodu.
Po tym polu [`stonekeep dpia`](dpia.md) poznaje, czy raport podany przez `--drogi` dotyczy dzisiejszego
kodu. Pole jest dodatkowe: kto czyta raport, nie musi go znać.

Kody wyjścia:

- `0`: wszystko odczytano. Same ścieżki nie zmieniają kodu wyjścia;
- `1`: tylko z `--fail-on-new`, gdy jest nowa lub zmieniona ścieżka bez decyzji;
- `2`: błąd konfiguracji albo części plików nie odczytano. W tym drugim przypadku wynik jest podany, ale
  niepełny. Tak samo, gdy nie przeczytano żadnego pliku z kodem: pusta lista nic wtedy nie znaczy.

## Poprawka

```bash
stonekeep flows --popraw <numer>               # pokazuje różnicę, niczego nie zapisuje
stonekeep flows --popraw <numer> --zastosuj    # zapisuje
```

Poprawka usuwa pole z wpisu do dziennika albo z zapytania do AI, a reszta zostaje. Ukrycie ostrzeżenia
nie jest poprawką. Przed pokazaniem różnicy Stonekeep analizuje poprawiony kod jeszcze raz. Poprawkę
proponuje tylko wtedy, gdy znika dokładnie ta jedna ścieżka, a wszystko inne trafia tam, gdzie trafiało.
Jeśli dziennik i kurier korzystają z tej samej funkcji, zmiana obejmie samo wywołanie dziennika.

Poprawki nie ma, gdy nie da się wykazać, że reszta zostanie bez zmian:

- od wartości zależy warunek, długość albo liczba: tekst w miejscu pustej wartości mógłby je zmienić;
- funkcja dostaje w innych miejscach coś innego;
- wartość przeszła przez kod, którego analiza nie widzi, np. `eval` albo nieznaną funkcję;
- w tym samym kawałku kodu jest coś więcej niż to pole.

Stonekeep wymienia wtedy przeszkody i niczego nie zapisuje. W kodzie Pythona poprawek nie proponuje wcale. Gdy poprawka zmienia funkcję wywoływaną
w kilku miejscach, podgląd je wymienia. Po zapisaniu uruchom testy projektu: Stonekeep nie wie, czy ktoś tego pola potrzebował.

## Decyzja

Niektóre ścieżki są potrzebne, np. telefon dla kuriera. Taką decyzję ktoś podejmuje i za nią odpowiada:

```bash
stonekeep flows --akceptuj <numer> --wlasciciel "Anna Testowa" \
  --uzasadnienie "Kurier dzwoni przed dostawą" --do 2027-06-30
```

Decyzja trafia do pliku `stonekeep-flows-decisions.json` i:

- dotyczy jednego pola, jednego odbiorcy i jednej postaci danych;
- obowiązuje tylko w projekcie z `organization` i `project`. Skopiowana do drugiego sklepu nie działa,
  a raport o tym informuje;
- dotyczy pól mapy danych, dla których ją podjęto. Gdy w bazie są dwie tabele o tej samej nazwie, np.
  `auth.users` i `app.users`, raport wymienia pola obu, a po dojściu nowej tabeli pyta ponownie;
- wygasa w podanym dniu;
- nie ukrywa ścieżki. Raport nadal ją pokazuje, razem z nazwiskiem właściciela i datą.

## Co jest śledzone

**Skąd:** encje z mapy danych (Prisma, TypeORM, Sequelize, Drizzle), zadeklarowane typy, formularze
i zapytania (Express, Fastify, NestJS, Next.js), w PHP `$_POST` i podobne, zamówienia i klienci WooCommerce,
zamówienia, klienci i adresy PrestaShop.

Także zapytanie SQL wpisane w kodzie: `pool.query('SELECT imie, telefon FROM klienci …')`, `$wpdb->get_row(…)`,
PDO, `Db::getInstance()->executeS(…)`, `DB::select(…)`. Stonekeep czyta z tekstu `SELECT` tabele i kolumny,
także `SELECT *`, aliasy (`k.telefon AS tel`), złączenia i tekst z wstawionymi wartościami, i śledzi je przez `rows`,
`rows[0]`, `map` i destrukturyzację. Kolumna jest wtedy polem tej tabeli, którą nazywa zapytanie, a nie każdej
tabeli z kolumną o tej nazwie.

Tekst zapytania nie musi stać w wywołaniu. Stonekeep czyta go także ze zmiennej (`$sql = '…'`, potem `$sql .= '…'`),
z heredoc i nowdoc w PHP (`<<<SQL … SQL;`), z kawałków łączonych w kilku wierszach, z `sprintf`, z `implode`
i `join` na liście napisanych kawałków oraz z `mysqli_query` i `pg_query`. W TypeScript nazwa musi być stałą
(`const`).

**Python.** Stonekeep czyta go własnym parserem: nie uruchamia Pythona i nie potrzebuje go na komputerze.

- Skąd: modele Django (`Klient.objects.get(…)`, `filter`, `values`, relacje w obie strony), sesje SQLAlchemy
  i SQLModel (`session.get`, `select(Klient)`), zapytania SQL przez psycopg, sqlite3 i sterowniki MySQL
  (`cursor.execute("SELECT …")`, potem `fetchone` i `fetchall`, wiersz czytany po nazwie albo po numerze kolumny),
  dane zapytania we Flasku, FastAPI i Django, formularze Django i serializatory Django REST Framework.
  Model pydantic w treści zapytania FastAPI daje swoje pola także wtedy, gdy jest zagnieżdżony w innym modelu
  (`zam.klient.model_dump()`). Serializator albo formularz modelu pokazuje pola z `class Meta`: `fields = [...]`
  to tylko te pola, `exclude` to wszystkie poza wymienionymi, `"__all__"` to wszystkie. Gdy klasa sama oblicza pola
  (`get_…`, `to_representation`) albo dziedziczy `Meta`, Stonekeep niczego nie odejmuje.
- Którędy: zmienne, słowniki i atrybuty, f-stringi, argumenty nazwane, `*args` i `**kwargs`, klasy i `self`, klasy
  danych (`@dataclass`, pydantic), wyrażenia listowe i słownikowe, import między plikami projektu oraz funkcja
  oddana do wykonania później (`Thread(target=…)`, `submit`, `delay`, `enqueue`). Kolejka wewnątrz programu
  (`queue.Queue`, `asyncio.Queue`, `multiprocessing.Queue`) łączy `put` z `get` tego samego obiektu kolejki, także
  w innej funkcji i w innym wątku. Kolejki, którą funkcja dostaje jako argument z nieznanego miejsca, to nie dotyczy.
- Dokąd: `logging`, `print`, structlog i loguru; `requests`, `httpx`, `aiohttp` i `urllib`; OpenAI, Anthropic,
  Google i LangChain; `smtplib` i poczta Django; `boto3`; pliki (`open(…).write`, `csv`, `pathlib`); zapisy ORM
  oraz `INSERT` i `UPDATE` w tekście zapytania.

Klient OpenAI albo Anthropic z adresem wewnętrznym wpisanym w kodzie (`OpenAI(base_url="http://127.0.0.1:11434/v1")`)
to własny system firmy, a nie usługa AI innej firmy. Ścieżka zostaje na liście, a `pr` pyta, zamiast zatrzymywać.
Tak jest na razie tylko w Pythonie.

Adres, na który idzie wiadomość e-mail, nie liczy się jako dane przekazane poczcie. Liczy się temat i treść. Tak
samo jest w PHP.

**Którędy:** zmienne, destrukturyzacja, obiekty zagnieżdżone, `...spread`, teksty, argumenty i wyniki
funkcji, pola klas, funkcje zwrotne, import między plikami, haki `add_action` i `add_filter`, haki
PrestaShop.

**Przez kolejkę i zdarzenie.** Zadanie włożone do kolejki i kod, który je odbiera, łączy tylko nazwa. Stonekeep
łączy je, gdy nazwa jest napisana w kodzie:

| Co łączy                                                                                          | Wejście                                                 | Wyjście                                     |
| ------------------------------------------------------------------------------------------------- | ------------------------------------------------------- | ------------------------------------------- |
| nazwa kolejki, a gdy worker ją podaje, także nazwa zadania (Bull, BullMQ, `@nestjs/bull`)         | `kolejka.add('nazwa', dane)`                            | `job.data` w `new Worker`, `process`        |
| nazwa zadania (Agenda, pg-boss)                                                                   | `agenda.now('nazwa', dane)`, `boss.send('nazwa', dane)` | `define`, `work`                            |
| klasa zadania (Laravel)                                                                           | `Zadanie::dispatch($a)`, `dispatch(new Zadanie($a))`    | pola obiektu w `handle()`                   |
| klasa wiadomości (Symfony Messenger)                                                              | `$bus->dispatch(new Wiadomosc($a))`                     | parametr `__invoke` w klasie obsługującej   |
| nazwa haka (Action Scheduler, WordPress)                                                          | `as_enqueue_async_action('hak', [$a])`, `do_action`     | parametry funkcji z `add_action`            |
| nazwa zdarzenia (`EventEmitter`, także jako klasa bazowa, EventEmitter2, `@nestjs/event-emitter`) | `emit('nazwa', dane)`                                   | funkcja z `on`, `once`, metoda z `@OnEvent` |
| klasa zdarzenia (Laravel, Symfony)                                                                | `event(new Zdarzenie($a))`, `$dispatcher->dispatch(…)`  | parametr słuchacza                          |

Ścieżka w raporcie kończy się tam, gdzie worker albo słuchacz wysyła dane dalej, a „Droga” pokazuje oba końce.
Sama kolejka nie jest odbiorcą: Bull, BullMQ, Agenda i pg-boss trzymają zadania w Redisie albo w bazie firmy, tak samo
kolejki Laravel, Symfony Messenger i Action Scheduler. Włożenie zadania to przystanek po drodze i raport o nim milczy.
Kolejka u dostawcy (na przykład SQS) jest odbiorcą jak każda inna usługa. Tak samo kolejka, której Redis stoi pod
adresem innej firmy, gdy ten adres jest napisany przy tworzeniu kolejki (`new Queue('wysylka',
'rediss://kolejka.partner.example:6380')`, `{ connection: { host: '…' } }`). Adresu z osobnego pliku albo ze zmiennej
środowiskowej Stonekeep tu nie czyta. Nie widzi też workera, który jest w innym repozytorium. Gdy
nazwa kolejki, zadania, haka albo zdarzenia powstaje w trakcie działania (`kolejki[nazwa].add(…)`,
`emit(nazwa, dane)`), Stonekeep niczego nie zgaduje i wymienia to miejsce w „Zakresie analizy”.

**Cały wiersz tabeli.** `SELECT *` z tabeli, którą opisuje schemat, to jej kolumny z mapy danych, także gdy wiersz idzie
dalej w całości (`track('profil', { ...wiersz })`) przez własną funkcję projektu. Gdy schemat tej tabeli nie opisuje,
nikt nie wie, co jest w wierszu. Jeśli taki wiersz trafia w całości do AI, analityki albo innej firmy, raport ma jedną
pozycję do sprawdzenia: „cały wiersz tabeli X”. `pr` o taką nową ścieżkę pyta. Tabela, którą schemat opisuje i w
której nie ma danych osób, nie daje nic.

**Dokąd:**

| Miejsce   | Przykłady                                                                                              |
| --------- | ------------------------------------------------------------------------------------------------------ |
| dziennik  | `console`, pino, winston, logger Fastify i NestJS; `error_log`, `WC_Logger`, `PrestaShopLogger`, PSR-3 |
| AI        | OpenAI, Anthropic, Google, LangChain, pakiet `ai`; w PHP klient OpenAI i zapytania na znane adresy AI  |
| analityka | Segment, PostHog, Mixpanel, Google Analytics                                                           |
| HTTP      | `fetch`, axios, got, undici; `wp_remote_*`, cURL, Guzzle, klient HTTP Symfony                          |
| usługi    | Stripe, PayU, Mailchimp, SMSAPI i inne z listy wyżej; każdy inny pakiet z nazwy                        |
| plik      | `fs.writeFile`, strumienie; `file_put_contents`, `fwrite`, `fputcsv`                                   |
| baza      | zapisy ORM; `$wpdb`, metadane WordPressa, `Db::getInstance()`                                          |

Stonekeep odróżnia trzy rzeczy: **maskowanie** (część wartości zostaje), **skrót** (ta sama osoba daje
zawsze ten sam skrót, więc to nadal mogą być dane osobowe) i **usunięcie** pola (wtedy ścieżki nie ma).
O każdym polu raport mówi, skąd wiadomo, że to dane osobowe: z mapy danych, z nazwy pola czy ze znanej
funkcji platformy.

O maskowaniu decyduje to, co zostaje z wartości, tak samo w `flows` i w `pr`:

| Co robi kod                                                                                                 | Co mówi raport                          |
| ----------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| zakrywa każdą cyfrę numeru (`replace(/\d/g, '*')`, `preg_replace('/\d/', '*', …)`) albo każdy znak wartości | nic: po osobie nic nie zostało          |
| zostawia część: ostatnie cyfry, pierwszą literę, wszystko poza środkiem                                     | ścieżka z dopiskiem „maskowanie”        |
| zakrywa jeden znak albo ucina najwyżej trzy znaki (`slice(1)`, `replace(/\d/, '*')`)                        | ścieżka bez maskowania: to cała wartość |
| zakrywa cyfry w adresie e-mail albo w nazwisku                                                              | ścieżka bez maskowania                  |
| zakrywa w numerze wszystko poza cyframi (`replace(/\D/g, '*')`, `preg_replace('/\D/', '*', …)`)             | ścieżka bez maskowania: cyfry zostały   |
| szuka napisanego tekstu, a nie wzorca (`replace('\\d', '*')`, `str_replace('\d', '*', …)`)                  | ścieżka bez maskowania                  |

Numerem jest tu pole o kategorii telefonu albo o nazwie takiej jak `telefon`, `pesel`, `nip`, `iban`, `konto`,
`karta`. Gdy ktoś zdejmie pełne zakrycie, `pr` pokaże to jako nową ścieżkę.

Z adresu e-mail sama domena (`email.split('@')[1]`, `substr(strrchr($e, '@'), 1)`, `explode('@', $e)[1]`,
`const [, domena] = email.split('@')`, `replace(/^.*@/, '')`) nie jest danymi osoby i raport o niej milczy. Część
przed `@` (`split('@')[0]`, `strtok($e, '@')`) to nadal osoba, a to, co znalazł `preg_match($wzorzec, $e, $m)`, jest
kawałkiem adresu, chyba że wzorzec zaczyna się od `@`. Stonekeep nie sprawdza, czy domena nie jest prywatna (`jan-kowalski.pl`).
W Pythonie tak samo: `email.split("@")[1]` i `[-1]`, `rsplit`, `partition("@")[2]`, `email[email.index("@") + 1:]`,
`re.sub(r"^.*@", "", email)`, a maskę ocenia się po tym, co zostaje (`tel[2:]` to cała wartość, `tel[-3:]` to maska,
`re.sub(r"\d", "*", tel)` nie zostawia nic).

**Kod, który się nie wykona.** Stonekeep pomija gałąź pod stałą, która w kodzie ma jedną wartość: `const WLACZONE =
false` w tym samym pliku albo zaimportowana, pole `Object.freeze({ … })` i `{ … } as const`, `const X = false`,
`define('X', false)` i stała klasy w PHP. Nie pomija niczego, co może się zmienić bez zmiany kodu: zmiennej
środowiskowej, ustawienia z pliku albo bazy, `let`, pola zwykłego obiektu, stałych serwera takich jak `WP_DEBUG`. Kod
po `return` i `throw` też się nie wykona. Gdy ktoś zmieni stałą na `true`, ścieżki spod niej są dla `pr` nowe.
Python nie ma stałych, więc za stałą uchodzi tu tylko nazwa pisana wielkimi literami, której plik nadaje wartość raz,
na najwyższym poziomie, i której żadna funkcja nie zmienia przez `global`. Plik ustawień (`settings.py`, `config.py`
i podobne) oraz nazwy takie jak `DEBUG` nigdy stałą nie są. Wartości wpisanej z innego pliku (`modul.FLAGA = True`)
Stonekeep nie widzi.

Tak samo rozstrzyga:

- porównanie dwóch stałych: `if (TRYB === Tryb.Pelny)` przy `const TRYB = Tryb.Cichy`, także gdy `TRYB` i `enum` są
  w innym pliku, oraz porównanie stałej z napisanym tekstem albo liczbą. Parametr funkcji i pole obiektu stałą nie są;
- stałą wyjętą z `module.exports = { WLACZONE: false }` innego pliku (`const { WLACZONE } = require('./ustawienia')`),
  dopóki żaden wiersz projektu nie przypisuje niczego polu o tej nazwie. Pole czytane z samego obiektu
  (`ustawienia.WLACZONE`) może się zmienić, więc taka gałąź zostaje;
- stałą w `&&` i `||` w PHP: `if (SLEDZENIE && $w !== false)`;
- stałe PHP w przestrzeniach nazw: `DEBUG` w `namespace Sklep\Magazyn` to stała tej przestrzeni, jeśli ją ma, a `\DEBUG`
  to stała globalna. Dwie stałe o tej samej nazwie w dwóch przestrzeniach to dwie różne stałe;
- pętlę `while (false)` oraz kod po `continue` i `break` w tym samym bloku. `do { … } while (false)` wykonuje się raz.

Wartości `case` w `switch` Stonekeep nie rozstrzyga: czyta każdy przypadek.

Trybu, którego nic w projekcie nie wybiera (`if (tryb === Tryb.Pelny)` przy parametrze `tryb`), Stonekeep nie pomija:
wartość może przyjść z bazy, z ustawień albo z zapytania.

**Funkcje, których nic nie wywołuje.** Funkcja modułu, która nie jest eksportowana i której nazwy nic w pliku nie
używa, oraz metoda prywatna, której klasa nigdzie nie używa, mają w raporcie osobną część: „W funkcjach, których nic
w projekcie nie wywołuje”. Te ścieżki nie liczą się do znalezionych, nie zatrzymują `--fail-on-new` i nie da się ich
zaakceptować. W JSON są w polu `uncalled`. `pr` o nową taką ścieżkę pyta, a nie zatrzymuje zmiany, i podaje powód:
„nic w projekcie nie wywołuje tej funkcji”. Ta sama ścieżka zatrzyma zmianę, gdy tylko coś zacznie tę funkcję
wywoływać.

Ciężar dowodu leży po stronie tej reguły, bo od niej zależy, czy `pr` zatrzyma zmianę. Funkcja trafia do osobnej
części tylko wtedy, gdy nic w projekcie nie mogło do niej dotrzeć. W razie wątpliwości jest używana i jej ścieżki
liczą się jak wszystkie inne. Używana jest funkcja lub metoda prywatna, gdy zachodzi choć jedno z poniższych:

- jej nazwa stoi gdziekolwiek w projekcie poza nią samą: w kodzie, w dowolnym tekście
  (`add_action('init', 'funkcja')`, `[$this, 'metoda']`, `'Klasa@metoda'`), w szablonie (Angular, Vue, Twig, EJS),
  w pliku ustawień (JSON, YAML, XML) albo w teście;
- kod wylicza nazwę w trakcie działania na obiekcie, który może być tej klasy: `obiekt[nazwa]()`, `Reflect`,
  `Object.getOwnPropertyNames`, `prototype`, `Proxy`, `eval`. Gdy nie da się ustalić, czyj to obiekt (`any`,
  interfejs), reguła nie działa w całym projekcie. Metoda `private` w TypeScripcie jest po kompilacji zwykłą metodą,
  więc sięgnąć po nią może każdy plik. Tylko metody `#prywatnej` nie zawoła nikt spoza klasy;
- klasa ma dekorator (wyjątkiem jest samo `@Injectable()` z NestJS i Angulara), dziedziczy po klasie zbudowanej
  wywołaniem funkcji albo jej obiekt trafia do pakietu, do parametru bez typu lub jest rzutowany na inny typ;
- metoda ma dekorator, a w PHP atrybut lub adnotację, albo nosi nazwę, którą woła framework (`ngOnInit`,
  `onModuleInit`, `componentDidMount`), albo jest metodą magiczną PHP;
- w PHP gdziekolwiek w projekcie jest refleksja, `Closure::bind`, `bindTo` albo `->call()`: wtedy reguła nie działa
  w całym projekcie. Nazwa wyliczana (`$this->$nazwa()`, `call_user_func`, `[$this, 'do' . $co]`, `__call`) otwiera
  wszystkie metody prywatne w pliku, a przez `use` także w klasie, która używa cechy, i w samej cesze;
- któregoś pliku z kodem nie udało się przeczytać.

Funkcje zwykłego skryptu strony i funkcje PHP poza klasami są zawsze używane.

W Pythonie każdą funkcję modułu da się zaimportować, a podkreślenie jest tylko zwyczajem. Osobno trafiają więc tylko
funkcje i metody o nazwie zaczynającej się od podkreślenia (`_wyslij`), bez dekoratora, których nazwa nie stoi nigdzie
w projekcie: w żadnym pliku Pythona (także w tekście i w komentarzu), szablonie, pliku ustawień ani teście. Jeśli
którykolwiek plik projektu sięga po nazwy w trakcie działania (`getattr`, `dir`, `vars`, `globals()`, `__dict__`,
`inspect`, `importlib`, `eval`), reguła nie działa w całym projekcie, bo żaden typ nie mówi, o który obiekt chodzi.
Używane są też metody klasy z dekoratorem, z metaklasą albo z klasą bazową spoza projektu oraz funkcje modułu, który
wylicza `__all__`.

## Gdzie kończy się to, co da się ustalić

Raport ma część „Zakres analizy”. Wymienia w niej, z liczbą i miejscem w kodzie:

- pola, funkcje, haki, kolejki, zdarzenia i moduły, których nazwa powstaje w trakcie działania, oraz `eval`;
- dane przekazane do funkcji spoza projektu, których Stonekeep nie zna;
- zapytania SQL wpisane w kodzie;
- zbyt długie łańcuchy wywołań i zbyt głęboko zagnieżdżone funkcje;
- dane w obiektach zagnieżdżonych w kolejnych obiektach, gdy droga jest zbyt długa, by ją śledzić;
- pliki pominięte (testy, zminimalizowane biblioteki) i katalogi pominięte (`node_modules`, `vendor`,
  `build` i podobne);
- pliki nieodczytane: z błędem składni, zbyt duże, zbyt głęboko zagnieżdżone, wygenerowane, takie, które nie są
  zwykłymi plikami (potok albo urządzenie), albo takie, na które zabrakło czasu;
- dowiązania, które prowadzą poza projekt. Uruchom analizę w katalogu, do którego prowadzą;
- instrukcje Pythona, których parser nie rozłożył (np. składnia Pythona 2); plik, w którym jest ich dużo, jest
  wymieniony jako nieodczytany;
- pliki w językach, których ta analiza nie czyta.

Te miejsca są **niesprawdzone**, a nie czyste.

Znamy też miejsca, w których raport milczy albo mówi za mało. Sprawdź je sami:

- zapytanie SQL, którego tekstu nie da się odczytać: tekst z parametru albo z innej funkcji, tabela albo lista
  kolumn wstawiona jako wartość, dwa różne teksty pod jedną nazwą, w TypeScript tekst w `let`, a także `WITH`,
  `UNION` i zapytanie w nawiasie po `FROM`. „Zakres analizy” wymienia je jako nieodczytane. Pole wzięte z takiego
  wyniku po nazwie, która coś mówi (`pesel`), jest pytaniem i nazywa się np. „pesel (z wyniku zapytania)”. Cały taki
  wynik wysłany do odbiorcy na zewnątrz jest w `pr` pytaniem o tego odbiorcę („cały wynik zapytania SQL, którego nie
  udało się odczytać”), a `flows` wymienia tylko samo zapytanie;
- zapytanie z tekstu, którego nie da się odczytać, zadane przez obiekt, którego Stonekeep nie zna jako bazy
  (własna klasa `Baza`, repozytorium), gdy z tekstu nie widać nawet tego, że to `SELECT`. Wtedy zostaje tylko pytanie
  o pola o mówiących nazwach;
- wynik `INSERT … RETURNING` i procedur składowanych, widoki oraz kolumny, które zapytanie liczy wyrażeniem bez
  nazwy (`SELECT email || nazwisko`);
- dane odłożone do obiektu na początku pliku, gdy klucz powstaje w trakcie działania (`stan[id] = klient`) albo gdy
  inny plik ten obiekt zapisuje, a inny odczytuje, np. w dzienniku;
- w Pythonie: pakiet, którego Stonekeep nie zna, daje pytanie o odbiorcę, a nie ścieżkę; klasa nadrzędna
  z pakietu (np. własny widok oparty na klasie z biblioteki) jest czytana tylko w tej części, którą widać
  w projekcie; dekorator inny niż znane (`@property`, `@staticmethod`, `@classmethod`, zadania Celery, trasy
  Flaska i FastAPI) jest traktowany tak, jakby funkcji nie zmieniał; metaklasy, `__getattr__` i deskryptory nie są
  śledzone; nazwy pakietów w PyPI wpisaliśmy z pamięci i nie porównaliśmy ich z indeksem;
- wolny tekst w dzienniku. Gdy tekst wpisuje człowiek w formularzu albo pole o takiej nazwie (`uwagi`, `komentarz`,
  `tresc`, `wiadomosc`) ma zadeklarowany typ, `pr` wskazuje to miejsce w „Nie ustalono, co trafia do dziennika albo
  odbiorcy” i pisze, że tekst może zawierać dane osobowe. Nie czyta jednak samego tekstu. Milczy nadal, gdy taki
  tekst przychodzi jako parametr bez typu albo pod nazwą, która nic nie mówi (`opis`, `dane`);
- pole klasy, np. `this.notatka`, któremu przeczytany kod nie nadaje wartości. `pr` pokazuje samo połączenie, bez nazwy
  pola i bez pytania;
- cały obiekt opisany tylko w JSDoc (`@param {Klient} k`) i przekazany do usługi, np. Mixpanel. `pr` pokazuje
  połączenie, ale nie pola. Pojedyncze pole (`k.email`) znajduje;
- sama nazwa hosta jako wartość domyślna zmiennej serwera, wstawiona do adresu: `https://${process.env.HOST ?? 'api.crm.pl'}`.
  Przy polach z mapy danych raport podaje wtedy nazwę zmiennej, a wpis w `targets` dla tej nazwy wystarcza, żeby `pr`
  nie zapytał o ten host;
- adres domyślny podany inaczej, np. jako wartość domyślna parametru funkcji albo w schemacie biblioteki ustawień;
- adres w ustawieniach hostingu, w panelu, w plikach Kubernetes albo w pliku `.env`, którego nie ma w repozytorium.
  Stonekeep ich nie czyta, więc `pr` pyta wtedy tylko o nazwę zmiennej. Adres z `.env.example`, `docker-compose.yml`,
  pliku `Dockerfile` i pliku CI czyta `pr`, a `flows` nie;
- adres wpisany do zmiennej serwera obiektem, którego kod nie pokazuje, np. `Object.assign(process.env, wczytaj())`;
- klient pakietu spoza listy, który dostaje adres później niż przy utworzeniu albo z ustawień, których kod nie
  pokazuje. Raport podaje wtedy nazwę pakietu, a nie host.

Bardzo duży projekt może potrzebować kilku GB pamięci. W naszych próbach `flows` zajmował do około 2,4 GB,
a `pr`, który czyta dwie wersje kodu, do około 5 GB.

Gdy wartość przechodzi po drodze przez nieznaną funkcję albo przez więcej niż jeden obiekt, na końcu może to
być już inna wartość. Taka ścieżka jest zawsze pytaniem do człowieka.

Wtyczkę albo motyw analizuj osobno, bez kodu całego sklepu. Stonekeep zna zamówienia i klientów WooCommerce
oraz PrestaShop z nazwy, a raport napisze, że samego sklepu nie czytał.

Gdy trafia gdzieś cały obiekt i nie wiadomo, co w nim jest, np. `logger.info(req.body)`, raport pyta
o to człowieka w części „Do sprawdzenia przez człowieka”.

Analiza nie zestawia warunków ze sobą, więc może pokazać drogę, którą program nigdy nie pójdzie. Wyjątkiem jest
warunek, który jest stałą o jednej wartości w kodzie (zob. „Kod, który się nie wykona”). Nie czyta
kodu bibliotek, szablonów Blade, Twig i Smarty ani konfiguracji serwera. Nie wie też, co odbiorca robi
z danymi dalej.

## Jakość

Analizę zmierzono na trzech zestawach wymyślonych projektów. Każdy napisał osobny autor, który nie znał
analizy, i każdy zmierzono raz, zanim ktokolwiek zajrzał do błędów. Dwa pierwsze zestawy nie osiągnęły
celu w każdym języku. Po poprawkach trzeci, nowy zestaw dał:

| Język      | Ścieżki do znalezienia | Znalezione | Fałszywe | Precyzja | Czułość |
| ---------- | ---------------------- | ---------- | -------- | -------- | ------- |
| TypeScript | 58                     | 57         | 1        | 0,98     | 0,98    |
| JavaScript | 53                     | 53         | 1        | 0,98     | 1,00    |
| PHP        | 44                     | 44         | 0        | 1,00     | 1,00    |

Potem tę samą wersję zmierzono niezależnie, na czwartym zestawie (114 ścieżek, 74 miejsca bez ścieżki):

| Język      | Precyzja | Czułość |
| ---------- | -------- | ------- |
| TypeScript | 0,80     | 0,93    |
| JavaScript | 1,00     | 1,00    |
| PHP        | 0,98     | 0,98    |
| razem      | 0,91     | 0,97    |

W TypeScript co piąta wskazana ścieżka była więc fałszywa.

Python zmierzono osobno, na dwóch zestawach wymyślonych projektów (Django, DRF, Flask, FastAPI, SQLAlchemy,
SQLModel, skrypty z psycopg). Zestaw kontrolny napisał osobny autor, zanim powstała analiza Pythona, i zmierzono
go raz, zanim ktokolwiek zajrzał do błędów:

| Zestaw Pythona          | Ścieżki do znalezienia | Znalezione | Fałszywe | Precyzja | Czułość |
| ----------------------- | ---------------------- | ---------- | -------- | -------- | ------- |
| roboczy (`py-dev`)      | 194                    | 190        | 0        | 1,00     | 0,98    |
| kontrolny, pierwszy raz | 80                     | 74         | 0        | 1,00     | 0,93    |

Cztery z sześciu pominiętych ścieżek zestawu kontrolnego to adres odbiorcy wiadomości e-mail, którego analiza
z zasady nie liczy (wyżej). Dwie pozostałe były błędem i zostały potem naprawione. Zestaw roboczy znał autor analizy,
więc jego wynik mówi tylko, że nic się nie zepsuło. Oba zestawy napisał model językowy, a nie zespół sklepu:
na prawdziwym kodzie w Pythonie analizy jeszcze nie zmierzono.

To dane syntetyczne, a etykiety czekają na zewnętrzny przegląd. Na prawdziwym kodzie jest gorzej. W kodzie
WooCommerce 11.3.2 (3543 pliki) przeczytaliśmy wszystkie 62 ścieżki, które raport podał bez pytania
do człowieka. Prawdziwych było 50, czyli **81%**. Spośród 12 fałszywych:

- 8 dotyczyło danych, które nie są danymi osoby, np. numeru konta samego sklepu albo klucza API;
- 4 prowadziły do miejsca, do którego wartość nie dociera.

To pierwszy pomiar, sprzed poprawek. Nie mówi, ile ścieżek analiza w tym kodzie pominęła. Raport zadał też
ponad 200 pytań do człowieka. Analiza trwała do 49 sekund, ale zajęła od 2,2 do 2,4 GB pamięci, więcej niż
zakładane 2 GB. Analizuj więc kod sklepu i własne wtyczki, nie cały silnik.

Wszystkie wyniki, także te słabsze, są
w [`packages/core/eval/flows/README.md`](../core/eval/flows/README.md).

## Wersja pierwsza

Poprzednia analiza, w obrębie jednej funkcji i tylko dla TypeScript, jest dostępna jako
`stonekeep flows --engine 1`, z dotychczasowym formatem wyniku. Klucze `models`, `modelModules` i `http`
działają w obu wersjach. Nowa analiza zwykle ich nie potrzebuje: sama rozpoznaje encje z mapy danych
i czyta aliasy ścieżek z `tsconfig.json`.
