# Dodaj własną usługę

Ta strona jest dla agencji i software house'ów, które obsługują sklep korzystający z usługi, jakiej Stonekeep nie zna: własnego CRM-u, systemu rezerwacji, niszowej platformy mailingowej. Zamiast pisać wtyczkę, opisujesz usługę jednym plikiem JSON. Stonekeep czyta opis i sam robi resztę tak samo jak dla usług wbudowanych: szuka wpisów osoby, robi kopię jej danych i podaje krok dla człowieka.

Najważniejsze na początek:

- W usłudze opisanej przez Ciebie Stonekeep **niczego nie usuwa**. Znajduje, kopiuje i mówi, co ma zrobić człowiek. Wniosek zostaje otwarty, dopóki człowiek nie potwierdzi.
- Stonekeep mówi wprost, że to definicja własna i niesprawdzona: w `delete` i `export` przed pracą z usługą, w tabeli możliwości, w raporcie i w kopii danych.
- Opis nie zawiera kodu ani kluczy. Program łączy się przez `https` z adresem nazwanym w opisie. Jedyny wyjątek to atrapa na tym komputerze (`apiBase` z adresem `127.0.0.1` albo `localhost`), do której wolno iść także przez `http`.
- **Własna usługa działa dopiero po zatwierdzeniu przez człowieka na tym komputerze** (krok 4). Opis i wpis przychodzą razem z repozytorium, więc sklonowany projekt sam z siebie niczego nie wyśle: Stonekeep najpierw pokazuje, dokąd pójdą zapytania, które sekrety (same nazwy) i jakie dane osoby, i pyta o zgodę.

## Krok 1: plik z opisem

Utwórz katalog `stonekeep.uslugi` obok `stonekeep.connector.yaml` i zapisz w nim plik `<id>.json`. Nazwa pliku musi być taka jak `id` w środku. Poniżej cały działający przykład dla zmyślonej usługi „Mój CRM” (plik `stonekeep.uslugi/moj-crm.json`):

```json
{
  "version": 1,
  "id": "moj-crm",
  "labelPl": "Mój CRM",
  "descriptionEn": "My CRM: the contacts with this address",
  "host": "api.moj-crm.example",
  "settings": {},
  "auth": { "kind": "header", "header": "Authorization", "format": "Bearer {secret}" },
  "check": { "path": "/v1/ping" },
  "record": {
    "resource": "contact",
    "labelPl": "Kontakt w Moim CRM",
    "recordPl": "kontakt",
    "lookPl": "Kontakty, wyszukiwanie po adresie e-mail",
    "find": {
      "by": "email",
      "path": "/v1/contacts",
      "query": { "email": "{value}" },
      "result": "list",
      "rowsAt": "items",
      "paging": {
        "kind": "page",
        "param": "page",
        "first": 1,
        "sizeParam": "per_page",
        "size": 50
      },
      "fields": {
        "id": "id",
        "value": ["email"],
        "name": [["first_name", "last_name"]],
        "phones": ["phone"]
      }
    },
    "read": { "path": "/v1/contacts/{id}", "idAt": "id", "notFound": { "status": 404 } },
    "missingPl": ["notatki i zadania przypięte do kontaktu"],
    "manualPl": [
      "W Moim CRM otwórz Kontakty i wyszukaj adres e-mail tej osoby.",
      "Usuń kontakt i zapisz datę oraz to, kto to zrobił."
    ]
  },
  "staying": [],
  "lettersDocumented": false,
  "permissionsPl": ["klucz API tylko do odczytu kontaktów"],
  "limitsPl": ["Dokumentacja nie mówi, czy wyszukiwanie rozróżnia wielkość liter."],
  "docs": [{ "url": "https://moj-crm.example/docs/api", "checkedOn": "2026-12-27" }]
}
```

Co znaczą najważniejsze pola:

| Pole                 | Znaczenie                                                                                                                                       |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `host`               | Jedyny adres, z którym program się połączy. Może zawierać ustawienie, np. `{domain}.usluga.example`; wtedy opisujesz je w `settings`.           |
| `auth`               | Jak wysłać klucz: w nagłówku (`header`), jako HTTP Basic (`basic`) albo przez wymianę klucza i sekretu na token (`token`).                      |
| `check`              | Najlżejsze wywołanie, które dowodzi, że klucz działa, i nie pokazuje danych żadnej osoby.                                                       |
| `record.find`        | Jak znaleźć wpisy osoby po adresie e-mail (`by: email`) albo numerze telefonu (`by: phone`). `{value}` to miejsce na adres albo numer.          |
| `record.find.paging` | Jak usługa stronicuje listę. Gdy dokumentacja mówi, że oddaje całą listę naraz, wpisz zamiast tego `"complete": true`.                          |
| `record.read`        | Odczyt jednego wpisu. Gdy dokumentacja go nie pokazuje, pomiń to pole: kopią będzie wiersz z wyszukiwania.                                      |
| `record.manualPl`    | Kroki dla człowieka. Wypisuje je `stonekeep request-status` jako to, co trzeba zrobić ręcznie; inne polecenia mówią tylko, że krok jest ręczny. |
| `staying`            | Dane tej osoby w innych miejscach usługi, których program nie rusza, z powodem i krokami.                                                       |
| `limitsPl`           | Czego dokumentacja nie mówi i czego program nie zrobi. Pisz to uczciwie: trafi do tabeli możliwości.                                            |
| `docs`               | Strony dokumentacji, z których pochodzi opis, z datą odczytu.                                                                                   |

Wzorem bardziej złożonych opisów są pliki w `packages/connectors/src/defined/services/`.

### Mniej typowe usługi

Każdy fragment poniżej zastępuje odpowiednie pole przykładu. Test sprawdza je razem z przykładem, więc są aktualne.

**Wymiana klucza na token.** Usługa nie przyjmuje klucza wprost, tylko identyfikator i sekret wymieniane na token (OAuth, client credentials). Wpis w `stonekeep.connector.yaml` dostaje wtedy także `apiSecret`. Token żyje przez jedno uruchomienie i nigdzie nie jest zapisywany; gdy usługa go odrzuci, Stonekeep prosi o nowy jeden raz.

```json
{
  "auth": {
    "kind": "token",
    "path": "/oauth/token",
    "send": "json",
    "fields": { "grant_type": "client_credentials", "scope": "contacts:read" },
    "tokenAt": "access_token"
  }
}
```

**Wyszukiwanie wysyłane jako treść (POST).** Treść może mieć listy i obiekty do czterech poziomów. Rozmiar strony i kursor trafiają do treści (`pagingIn: body`), a gdy usługa chce ich w osobnym polu, podaj je w `pagingAt`. Takie wywołanie Stonekeep traktuje jako odczyt.

```json
{
  "record": {
    "find": {
      "by": "email",
      "method": "POST",
      "path": "/v1/contacts/search",
      "body": { "filters": [{ "field": "email", "operator": "eq", "value": "{value}" }] },
      "pagingIn": "body",
      "pagingAt": "page",
      "result": "list",
      "rowsAt": "items",
      "paging": {
        "kind": "cursor",
        "param": "after",
        "nextAt": "page.next",
        "sizeParam": "size",
        "size": 50
      },
      "fields": { "id": "id", "value": ["email"], "name": ["name"], "phones": [] }
    }
  }
}
```

**Kursor schowany w adresie następnej strony.** Gdy odpowiedź podaje cały adres następnej strony, `nextParam` mówi, który jego parametr jest kursorem. Stonekeep bierze tylko ten parametr i nigdy nie idzie pod adres z odpowiedzi.

```json
{
  "record": {
    "find": {
      "by": "email",
      "path": "/v1/contacts",
      "query": { "filter": "equals(email,\"{value}\")" },
      "result": "list",
      "rowsAt": "data",
      "paging": {
        "kind": "cursor",
        "param": "page[cursor]",
        "nextAt": "links.next",
        "nextParam": "page[cursor]",
        "sizeParam": "page[size]",
        "size": 50
      },
      "fields": { "id": "id", "value": ["attributes.email"], "name": [], "phones": [] }
    }
  }
}
```

Gdy adres stoi wewnątrz wyrażenia, jak wyżej, Stonekeep nie wysyła adresu ze znakiem cudzysłowu, spacją albo nawiasem: taka sprawa kończy się jako „nie wiadomo, sprawdź ręcznie”.

**Następna strona w nagłówku Link.** Stonekeep bierze z nagłówka tylko parametr `param` i tylko wtedy, gdy odsyłacz prowadzi do tego samego adresu i tej samej ścieżki co wyszukiwanie. Każdy inny odsyłacz kończy odczyt jako „nie wiadomo”. Kolejne strony dostają sam kursor i rozmiar.

```json
{
  "record": {
    "find": {
      "by": "email",
      "path": "/v1/customers/search",
      "query": { "query": "email:{value}" },
      "result": "list",
      "rowsAt": "customers",
      "paging": { "kind": "link", "param": "page_info", "sizeParam": "limit", "size": 100 },
      "fields": {
        "id": "id",
        "value": ["email"],
        "name": [["first_name", "last_name"]],
        "phones": []
      }
    }
  }
}
```

**Odpowiedź ułożona pod adresem.** Niektóre usługi oddają obiekt, którego kluczem jest szukany adres. `rowsKeyed` mówi, że wierszami są wartości tego obiektu, a `rowAt`, gdzie w wartości leży wpis. Gdy dokumentacja podaje, że brak wyniku to kod 404, dopisz `notFound`.

```json
{
  "record": {
    "find": {
      "by": "email",
      "method": "POST",
      "path": "/v1/contacts/by-email",
      "body": { "emails": ["{value}"] },
      "result": "list",
      "complete": true,
      "rowsAt": "result",
      "rowsKeyed": true,
      "rowAt": "contact",
      "notFound": { "status": 404 },
      "fields": { "id": "id", "value": ["email"], "name": [], "phones": [] }
    }
  }
}
```

**Kilka dozwolonych adresów i stałe nagłówki.** Usługa z osobnym adresem dla regionu dostaje ustawienie z listą `oneOf`: innego adresu wpisać się nie da. `headers` to stałe nagłówki każdego wywołania, na przykład wersja interfejsu; nigdy klucz.

```json
{
  "host": "{apiHost}",
  "settings": {
    "apiHost": {
      "form": "host",
      "labelPl": "adres API regionu: api.moj-crm.example albo api.eu.moj-crm.example",
      "labelEn": "the API host of the region: api.moj-crm.example or api.eu.moj-crm.example",
      "oneOf": ["api.moj-crm.example", "api.eu.moj-crm.example"]
    }
  },
  "headers": { "X-Api-Version": "2026-10" }
}
```

## Krok 2: sprawdzenie opisu bez sieci

```
stonekeep uslugi sprawdz stonekeep.uslugi/moj-crm.json
```

Polecenie niczego nie wywołuje w sieci i niczego nie zapisuje. Wypisuje błędy opisu po polsku, z nazwą pola i z tym, co wolno tam wpisać. Robi tak tylko to polecenie: `delete` i `export` odrzucają zły opis krótszym komunikatem, częściowo po angielsku, i wtedy warto uruchomić `sprawdz`. Przykład:

```
stonekeep.uslugi/moj-crm.json: błędów: 1
  - host: niedozwolony zapis. Dozwolone: sama nazwa hosta małymi literami, bez https:// i bez ścieżki, na przykład api.moj-crm.example; na początku może stać jedno {ustawienie}
  To błędy pojedynczych pól. Zależności między polami (na przykład paging przy liście albo {id} w ścieżce) są sprawdzane dopiero, gdy każde pole z osobna jest poprawne, więc po poprawce sprawdzenie może pokazać kolejne.
```

Błędy przychodzą więc w dwóch turach: najpierw pojedyncze pola, potem zależności między nimi, na przykład `record.find.paging: lista wymaga paging albo complete: true`. Sprawdzenie mówi, kiedy druga tura jest jeszcze przed Tobą.

Poprawny opis może dostać uwagi. Najczęstsza dotyczy imienia i nazwiska: `"name": [["first_name", "last_name"]]` (para w podwójnych nawiasach) znaczy „te dwa pola razem to jedno imię i nazwisko”, a `"name": ["first_name", "last_name"]` znaczy „każde z tych pól osobno zawiera całe imię i nazwisko”. Druga postać przy osobnych polach nigdy się nie zgodzi i każdy wpis skończy się pytaniem do człowieka, dlatego sprawdzenie ją zauważa.

Kod wyjścia 0 oznacza poprawny opis, 1 błędy, 2 plik, którego nie da się odczytać. Ten sam opis jest sprawdzany jeszcze raz przy każdym `delete` i `export` z usługami: jeden błąd odrzuca cały plik, a odrzucony plik zatrzymuje polecenie.

### Pole `erase`

Formularz opisu zna pole `record.erase` (metoda, ścieżka, kody powodzenia), bo tym samym formularzem opisane są usługi wbudowane, w których ścieżka usuwania jest ćwiczona na atrapach. W definicji własnej to pole **niczego nie włącza**: Stonekeep w takiej usłudze niczego nie usuwa, podaje krok ręczny z `manualPl`, a wniosek zostaje otwarty, dopóki człowiek nie potwierdzi. Możesz je pominąć; sprawdzenie przypomni o tym uwagą.

## Krok 3: wpis w stonekeep.connector.yaml

```yaml
saas:
  - type: moj-crm
    apiKey: env:USLUGA_MOJ_CRM_KEY
    identity: { email: { column: email }, name: { column: full_name } }
```

Sekret własnej usługi to zawsze zmienna środowiska o nazwie zaczynającej się od `USLUGA_<ID>_`, gdzie `<ID>` to `id` usługi wielkimi literami, a każdy inny znak to `_` (dla `moj-crm`: `USLUGA_MOJ_CRM_`). Inna zmienna, adres bazy albo plik (`file:`) są odrzucane, zanim cokolwiek zostanie odczytane: opis i wpis mogą pochodzić z cudzego repozytorium, więc nie mogą sięgać po sekrety innych usług. Usługa szukana po numerze telefonu dostaje w `identity` kolumnę `phone` zamiast `email`.

## Krok 4: zatwierdzenie na tym komputerze

```
stonekeep uslugi zatwierdz moj-crm
```

Polecenie pokazuje, dokąd pójdą zapytania, które sekrety (same nazwy, nigdy wartości) i jakie dane osoby, a potem pyta o zgodę. Zgoda jest zapisana poza projektem, w ustawieniach użytkownika (`%APPDATA%\stonekeep` w Windows, `~/.config/stonekeep` w pozostałych systemach, albo folder ze zmiennej `STONEKEEP_CONFIG_DIR`), i dotyczy dokładnie tego pliku opisu, tego wpisu w `stonekeep.connector.yaml` i tego folderu projektu. Po każdej zmianie jednego z nich Stonekeep pyta ponownie.

Bez zatwierdzenia `delete` i `export` z własną usługą zatrzymują się, także w próbie na sucho, zanim odczytają jakikolwiek sekret. W terminalu zadają to samo pytanie od razu; w skrypcie i w CI odmawiają i podają powyższe polecenie. Program sprawdza przy tym jedno: czy działa w terminalu, w którym ktoś może odpowiedzieć. Nie umie stwierdzić, że odpowiada człowiek. Dla CI nie ma osobnego sposobu zatwierdzenia: własna usługa działa tylko na komputerze, na którym ktoś ją zatwierdził. Zatwierdzenie jest trwałe, czyli następne uruchomienia na tym komputerze nie pytają, dopóki nie zmieni się opis, wpis albo folder projektu. Karta zatwierdzenia mówi też, że Stonekeep nie zna adresu własnej usługi jako adresu żadnego dostawcy: to, że jest właściwy, potwierdzasz Ty.

## Próba na atrapie

Zanim podasz prawdziwy klucz, możesz sprawdzić opis na własnej atrapie, czyli małym serwerze na tym komputerze, który odpowiada tak, jak dokumentacja usługi. Dopisz do wpisu adres atrapy:

```yaml
saas:
  - type: moj-crm
    apiKey: env:USLUGA_MOJ_CRM_KEY
    apiBase: http://127.0.0.1:8787
    identity: { email: { column: email }, name: { column: full_name } }
```

`apiBase` przyjmuje tylko ten komputer (`127.0.0.1`, `localhost`) albo, wyłącznie przez `https`, nazwę kończącą się na `.test`.

Atrapa musi odpowiadać na wszystko, o co opis każe zapytać, nie tylko na wyszukiwanie: na sprawdzenie klucza (`check.path`), na każdą stronę listy i na odczyt jednego wpisu (`record.read`). Poniższa atrapa pasuje do przykładu z kroku 1. Zapisz ją jako `atrapa.mjs` poza folderem projektu i uruchom poleceniem `node atrapa.mjs`. Dane są zmyślone.

```js
import { createServer } from 'node:http';
const kontakt = {
  id: 'k1',
  email: 'anna@example.test',
  first_name: 'Anna',
  last_name: 'Zmyślona',
  phone: null,
};
const server = createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://127.0.0.1');
  const json = (status, body) =>
    res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  if (req.headers.authorization !== `Bearer ${process.env.USLUGA_MOJ_CRM_KEY}`)
    return json(401, { message: 'zły klucz' });
  if (url.pathname === '/v1/ping') return json(200, { ok: true });
  if (url.pathname === '/v1/contacts') {
    const first = (url.searchParams.get('page') ?? '1') === '1';
    return json(200, {
      items: first && url.searchParams.get('email') === kontakt.email ? [kontakt] : [],
    });
  }
  if (url.pathname === `/v1/contacts/${kontakt.id}`) return json(200, kontakt);
  return json(404, { message: 'nie ma takiego adresu' });
});
server.listen(Number(process.env.PORT ?? 8787), '127.0.0.1', () =>
  console.log(`atrapa: http://127.0.0.1:${server.address().port}`),
);
```

Ustaw zmienną `USLUGA_MOJ_CRM_KEY` na dowolny zmyślony tekst (ten sam dla atrapy i dla Stonekeep), zatwierdź usługę (krok 4; zmiana `apiBase` to zmiana wpisu, więc potem zatwierdzasz jeszcze raz) i uruchom `stonekeep delete --dry-run` oraz `stonekeep export --with-providers` dla osoby z atrapy (`anna@example.test`, Anna Zmyślona). Sprawdź też odpowiedzi, których nie chcesz zobaczyć jako „nie znaleziono”: pustą listę, błąd 500, błąd wewnątrz odpowiedzi 200 i odpowiedź w innej postaci.

Dwa komunikaty, które zobaczysz najczęściej, gdy atrapa (albo opis) czegoś nie obsługuje:

- „sprawdzenie danych dostępowych się nie udało: GET /v1/ping odpowiedziało 404” znaczy, że serwer nie zna adresu z `check.path`. Klucz nie został wtedy oceniony.
- „odpowiedź usługi ma inny kształt niż w dokumentacji, bo w odpowiedzi wyszukiwania pod „items” (rowsAt) nie ma listy” znaczy, że odpowiedź nie pasuje do opisu w nazwanym miejscu. Wynik to „nie wiadomo, sprawdź ręcznie”.

## Czego się spodziewać

- Sam adres e-mail nie dowodzi, czyj to wpis: musi się zgadzać także imię i nazwisko. Gdy się nie zgadza albo wpisów jest kilka, Stonekeep zatrzymuje się i pyta człowieka. Przy numerze telefonu pyta zawsze, gdy nie ma zgodnego imienia i nazwiska, bo jeden numer ma często cała rodzina albo firma.
- Brak wyniku wyszukiwania Stonekeep nazywa „nie znaleziono” i dodaje, że to nie dowód, że usługa nie ma danych tej osoby: nikt nie wie, jak cudza usługa porównuje adresy. „Nie znaleziono” pada tylko po odpowiedzi dokładnie w opisanej postaci pustego wyniku (pusta lista, opisany kod `nothing` albo odpowiedź 404 z treścią podaną w `notFound` przez `codeAt` i `code` albo `keyAt`).
- Każda inna odpowiedź kończy się jako „nie wiadomo, sprawdź ręcznie”: odpowiedź 404 bez opisanej treści (tak samo odpowiada zły adres albo pośrednik), wpis bez czytelnego adresu, błąd wewnątrz odpowiedzi 200 (znak z `fault`, a zawsze także pole `error` albo `errors` z treścią, `success: false` i `status` o wartości `error` albo `failed`), liczba wyników (`totalAt`) inna niż liczba odczytanych wpisów. Sprawdziliśmy to na atrapach dla postaci wymienionych w testach; nie twierdzimy, że znamy każdą odpowiedź każdej usługi.
- Teksty opisu (`labelPl`, `missingPl`, `manualPl` i pozostałe) muszą mieścić się w jednej linii, bez znaków sterujących. Opis z takim znakiem jest odrzucany, a przy wypisywaniu znaki te są pokazywane jako `\u000a`, żeby plik nie mógł dopisać do terminala własnej linii.
- `id` nie może być nazwą usługi wbudowanej.
