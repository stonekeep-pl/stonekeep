# Dodaj własną usługę

Ta strona jest dla agencji i software house'ów, które obsługują sklep korzystający z usługi, jakiej Stonekeep nie zna: własnego CRM-u, systemu rezerwacji, niszowej platformy mailingowej. Zamiast pisać wtyczkę, opisujesz usługę jednym plikiem JSON. Stonekeep czyta opis i sam robi resztę tak samo jak dla usług wbudowanych: szuka wpisów osoby, robi kopię jej danych i podaje krok dla człowieka.

Najważniejsze na początek:

- W usłudze opisanej przez Ciebie Stonekeep **niczego nie usuwa**. Znajduje, kopiuje i mówi, co ma zrobić człowiek. Wniosek zostaje otwarty, dopóki człowiek nie potwierdzi.
- Stonekeep mówi wprost, że to definicja własna i niesprawdzona: przy uruchomieniu, w tabeli możliwości, w raporcie i w kopii danych.
- Opis nie zawiera kodu ani kluczy. Program łączy się tylko przez `https` i tylko z adresem nazwanym w opisie.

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

| Pole                 | Znaczenie                                                                                                                              |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `host`               | Jedyny adres, z którym program się połączy. Może zawierać ustawienie, np. `{domain}.usluga.example`; wtedy opisujesz je w `settings`.  |
| `auth`               | Jak wysłać klucz: w nagłówku (`header`), jako HTTP Basic (`basic`) albo przez wymianę klucza i sekretu na token (`token`).             |
| `check`              | Najlżejsze wywołanie, które dowodzi, że klucz działa, i nie pokazuje danych żadnej osoby.                                              |
| `record.find`        | Jak znaleźć wpisy osoby po adresie e-mail (`by: email`) albo numerze telefonu (`by: phone`). `{value}` to miejsce na adres albo numer. |
| `record.find.paging` | Jak usługa stronicuje listę. Gdy dokumentacja mówi, że oddaje całą listę naraz, wpisz zamiast tego `"complete": true`.                 |
| `record.read`        | Odczyt jednego wpisu. Gdy dokumentacja go nie pokazuje, pomiń to pole: kopią będzie wiersz z wyszukiwania.                             |
| `record.manualPl`    | Kroki dla człowieka. To one trafiają do raportu jako to, co trzeba zrobić ręcznie.                                                     |
| `staying`            | Dane tej osoby w innych miejscach usługi, których program nie rusza, z powodem i krokami.                                              |
| `limitsPl`           | Czego dokumentacja nie mówi i czego program nie zrobi. Pisz to uczciwie: trafi do tabeli możliwości.                                   |
| `docs`               | Strony dokumentacji, z których pochodzi opis, z datą odczytu.                                                                          |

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
pnpm --filter @stonekeep/connectors build
node packages/connectors/scripts/check-definition.mjs stonekeep.uslugi/moj-crm.json
```

Polecenie niczego nie wywołuje w sieci. Sprawdza cały opis i wypisuje każdy błąd po polsku, z nazwą pola, na przykład:

```
stonekeep.uslugi/moj-crm.json: błędów: 2
  - host: niedozwolony zapis (znaki albo długość)
  - record.find.paging: lista wymaga paging albo complete: true, gdy dokumentacja mówi, że usługa oddaje całą listę naraz
```

Kod wyjścia 0 oznacza poprawny opis, 1 błędy, 2 plik, którego nie da się odczytać. Ten sam opis jest sprawdzany jeszcze raz przy każdym uruchomieniu `stonekeep`: jeden błąd odrzuca cały plik, a odrzucony plik zatrzymuje polecenie.

## Krok 3: wpis w stonekeep.connector.yaml

```yaml
saas:
  - type: moj-crm
    apiKey: env:MOJ_CRM_API_KEY
    identity: { email: { column: email }, name: { column: full_name } }
```

Klucz podajesz jak zawsze przez `env:` albo `file:`, nigdy w pliku z opisem. Usługa szukana po numerze telefonu dostaje w `identity` kolumnę `phone` zamiast `email`.

## Czego się spodziewać

- Sam adres e-mail nie dowodzi, czyj to wpis: musi się zgadzać także imię i nazwisko. Gdy się nie zgadza albo wpisów jest kilka, Stonekeep zatrzymuje się i pyta człowieka. Przy numerze telefonu pyta zawsze, gdy nie ma zgodnego imienia i nazwiska, bo jeden numer ma często cała rodzina albo firma.
- Brak wyniku wyszukiwania to „nie znaleziono”, a nie „nie ma”: nikt nie wie, jak cudza usługa porównuje adresy.
- Odpowiedź w innej postaci niż opisana kończy się jako „nie wiadomo, sprawdź ręcznie”, nigdy jako wykonane.
- `id` nie może być nazwą usługi wbudowanej.
