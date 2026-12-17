# Dokąd kod przekazuje dane osobowe

`stonekeep flows` czyta pliki TypeScript i pokazuje, gdzie pole z mapy danych trafia do konsoli,
dziennika zdarzeń albo do jednego, wskazanego klienta HTTP.

Wynik to lista pytań do przeglądu. Pozycja na liście nie dowodzi wycieku ani naruszenia, a pusta lista
nie dowodzi, że dane nigdzie nie trafiają.

Analiza działa lokalnie. Nie uruchamia kodu projektu, nie czyta plików `.env` ani `tsconfig.json`
i niczego nie wysyła. W wyniku są nazwy pól i funkcji, ścieżki i numery linii. Nie ma w nim treści kodu,
napisów ani adresów URL.

## Włączenie

1. Utwórz mapę danych: `stonekeep scan`.
2. Zainstaluj `typescript` w wersji 5 tam, gdzie jest Stonekeep. To pakiet opcjonalny, potrzebny
   tylko temu poleceniu.
3. Dodaj do `stonekeep.config.json` sekcję `flows`. Bez niej polecenie kończy się błędem, a `scan`
   i `check` działają tak samo z nią i bez niej.

```json
{
  "flows": {
    "models": { "User": "users" },
    "modelModules": { "User": ["src/models/user.ts"] },
    "loggers": ["logger"],
    "http": {
      "client": "axios",
      "targets": {
        "KURIER_URL": { "name": "kurier", "kind": "external_service" },
        "CRM_URL": { "name": "crm", "kind": "own_service" }
      }
    }
  }
}
```

| Klucz          | Znaczenie                                                                           |
| -------------- | ----------------------------------------------------------------------------------- |
| `models`       | nazwa typu w kodzie → tabela lub encja w mapie danych                               |
| `modelModules` | skąd pochodzi ten typ: plik, katalog albo nazwa modułu z importu, np. `@app/models` |
| `loggers`      | obiekty dziennika oprócz `console`, np. `logger` lub `this.logger`                  |
| `http`         | jeden klient HTTP i nazwy stałych z adresami; wpisuj nazwę stałej, nie adres        |

```bash
stonekeep flows                  # tekst po polsku
stonekeep flows --format json
stonekeep flows --format sarif   # dla GitHub code scanning
```

Kod wyjścia:

- `0`: odczytano wszystkie pliki, a konfiguracja pasuje do kodu. Pytania nie zmieniają kodu wyjścia;
- `2`: konfiguracja jest błędna, części plików nie udało się przeanalizować albo `modelModules` nie
  pasuje do kodu. W dwóch ostatnich przypadkach wynik jest podany, ale niepełny.

### Gdzie zainstalować `typescript`

Stonekeep szuka pakietu obok siebie, a nie w badanym projekcie. Jeśli Stonekeep jest zależnością
projektu, wystarczy `npm install --save-dev typescript@5`. Przy `npx` podaj oba pakiety, bo npm umieszcza
je wtedy w jednym katalogu:

```bash
npx -p @stonekeep/cli -p typescript@5 stonekeep flows
```

Sam `typescript` w badanym projekcie nie wystarczy, gdy Stonekeep działa z innego katalogu. Analizę
sprawdzono z wersją 5.9.3.

## Przykład

```ts
export async function wyslij(user: User) {
  logger.info({ email: user.email });
  await axios.post(KURIER_URL, { tel: user.phone });
  logger.info(user);
}
```

Wynik dla tego pliku i powyższej konfiguracji:

> - pole `users.email` → dziennik zdarzeń (logger), `src/wysylka.ts:7` → dziennik aplikacji → Czy dziennik musi zawierać pole `users.email`, kto go czyta i jak długo jest przechowywany?
> - pole `users.phone` → zapytanie HTTP, `src/wysylka.ts:8` → zewnętrzna firma `kurier` → Czy `kurier` ma dostawać pole `users.phone` i na jakiej umowie?
> - pola obiektu `users` → dziennik zdarzeń (logger), `src/wysylka.ts:9` → dziennik aplikacji → Czy dziennik musi zawierać pola obiektu `users`, kto go czyta i jak długo jest przechowywany?
>   - Niepewne: przekazywany jest obiekt, a nie pojedyncze pole.

Pod pytaniem mogą stać dwa rodzaje dopisków:

- „Niepewne: …” mówi, czego nie da się ocenić z samego kodu: nieznana funkcja, możliwe maskowanie,
  adres lub nazwa pola ustalane w trakcie działania, część listy, tekstu albo liczby;
- „Wcześniej obiekt dostała funkcja `isActive`; sprawdź, czy go nie zmienia.” to słabsza uwaga.
  Wartość widać do końca, ale obiekt trafił po drodze do zwykłego wywołania, np. `isActive(user)` albo
  `await save(user)`. Wystarczy zajrzeć do tej jednej funkcji.

Dopisku nie ma tylko wtedy, gdy funkcja jest w tym samym pliku i każde użycie parametru to samo
sprawdzenie: porównanie, warunek, działanie na liczbach albo wstawienie do szablonu, np.
`return u.wiek > 18 && !u.blokada`. Wystarczy, że funkcja nada części parametru inną nazwę, zwróci ją albo
przekaże dalej, i uwaga się pojawia.

Zamiana na tekst nie zawsze zachowuje treść. `JSON.stringify` i `String` pomijają zawartość `Map` i `Set`,
więc takie miejsce nie jest zgłaszane, a obiekt z własnym `toJSON` lub `toString` jest „Niepewny”.

Bez dopisku zostają tylko wartości, których każdy krok widać w kodzie. W formacie JSON oba rodzaje mają
`certainty: "uncertain"`, a nazwy funkcji są w polu `changedBy`.

Znane są funkcje języka, np. `JSON.stringify`, `Object.keys`, `String`, oraz `format` i `inspect`
z modułu `util`. Funkcja o takiej samej nazwie z innego pliku jest traktowana jak każda nieznana.

Warunki nie są ze sobą zestawiane. Jeśli jeden warunek zamienia wartość na inną, a drugi przerywa
funkcję, analiza może pokazać drogę, którą program nigdy nie przejdzie.

## Co jest śledzone

Analiza obejmuje jedną funkcję naraz, razem z funkcjami zagnieżdżonymi w środku.

- Odczyt pola obiektu o zadeklarowanym typie: parametr, zmienna, `as User`, `this.user`, element listy
  w `for…of` albo `users.map(…)`, wynik `await` i `then` dla `Promise<User>`.
- Kolejna zmienna, destrukturyzacja, pole obiektu, `...spread`, napis szablonowy, argument wywołania.

Sama nazwa typu nie wystarcza, bo `User` może pochodzić z cudzej biblioteki:

- klasa TypeORM z mapy danych i model z `@prisma/client` są rozpoznawane bez konfiguracji;
- typ zadeklarowany na początku pliku, poza funkcją, wymaga wpisu w `models`;
- typ importowany wymaga też wpisu w `modelModules`. Gdy dla tego typu nie ma tam żadnego wpisu,
  polecenie kończy się błędem i podaje plik z importem;
- klient Prisma wygenerowany we własnym katalogu wymaga wpisu w `modelModules`.

Ścieżki w `modelModules` podawaj od katalogu głównego projektu. Wpis lub import, który nie pasuje, daje
ostrzeżenie i kod `2`. Inny typ o tej samej nazwie wyklucz wpisem `"!discord.js"`.

Stonekeep nie czyta aliasów z `tsconfig.json`. Przy imporcie `from '@/models/user'` wpisz tekst z importu,
a nie ścieżkę pliku: `"modelModules": { "User": ["@/models/user"] }`. Jeśli w projekcie są oba zapisy,
podaj oba.

## Czego analiza nie widzi

Te miejsca są pomijane **bez ostrzeżenia**:

- wynik `Repository<User>` i innych typów ogólnych, np. `await repo.findOneBy(…)`. Pomaga adnotacja:
  `const user: User | null = await repo.findOneBy(…)`;
- `Pick<User, …>` i `Omit<User, …>`;
- `new User()` i typ zwracany przez funkcję, jeśli zmienna nie ma własnej adnotacji;
- aliasy ścieżek z `tsconfig.json` przy klasach TypeORM, dopóki nie ma ich w `modelModules`;
- metoda klienta HTTP odłączona od obiektu, np. `const post = axios.post`;
- wartość zwrócona z funkcji wewnątrz innej funkcji, np. `log(getEmail())`;
- treść zapytania, którą wypełnia funkcja pomocnicza, np. `fill(body, user); axios.post(KURIER_URL, body)`;
- wartość zapisana w zmiennej modułu albo w polu `this` i odczytana w innej funkcji;
- zmiana treści zapytania (`body`) po utworzeniu obiektu `Request`;
- pola zagnieżdżone, np. `user.adres.miasto`, oraz pola klasy bazowej z innego pliku;
- podmiana funkcji języka w trakcie działania, np. `globalThis.String = …`;
- pliki JavaScript i deklaracje `.d.ts`.

Przejście wartości do innej funkcji albo pliku nie jest śledzone dalej.

Osobno, na liście nieodczytanych plików, są pliki z błędem składni, większe niż 5 MB, oznaczone
`@generated`, zbyt głęboko zagnieżdżone i te, na które zabrakło czasu (limit to 30 sekund). Przepływy
w nich są **nieznane**. Plik, w którym nie pada nazwa żadnego modelu, nie jest rozbierany, więc błąd
składni w nim nie zostanie zgłoszony.

## Jakość: co wiadomo, a czego nie

Analizę sprawdza 31 krótkich plików napisanych na potrzeby testów, z 17 przepływami, które trzeba
znaleźć. Na tym zestawie znajduje wszystkie i nie zgłasza fałszywych. Test wymaga co najmniej 90%
precyzji i 90% czułości.

To dane syntetyczne, a przypadki ułożono razem z narzędziem. Nie mówią, ile przepływów analiza znajdzie
albo pominie w prawdziwym projekcie. Tego nie zmierzono.
