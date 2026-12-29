/** Polish words for what the core reports. Every message for a person has three parts. */

export const KATEGORIE = {
  contact: 'Kontakt (e-mail, telefon)',
  identity: 'Imię, nazwisko, login',
  government_id: 'Numery państwowe (PESEL, NIP, dowód)',
  financial: 'Pieniądze i rachunki',
  location: 'Adres i miejsce',
  online_identifier: 'Ślady w sieci (adres IP, urządzenie)',
  demographic: 'Wiek, płeć, obywatelstwo',
  special_category: 'Dane szczególnie chronione (art. 9 RODO)',
  health: 'Zdrowie (art. 9 RODO)',
  credential: 'Hasła i klucze',
  other: 'Inne dane o osobie',
};
export const kategoria = (k) => KATEGORIE[k] ?? k;

/** Fields that somebody should decide about even when they are not new. */
export const WRAZLIWE = new Set([
  'government_id',
  'financial',
  'special_category',
  'health',
  'credential',
]);

const WZORY = [
  [/^Skipped (.+): larger than/, (p) => `${p}: plik jest za duży`],
  [/^Skipped (.+): not a text file/, (p) => `${p}: to nie jest plik tekstowy`],
  [
    /^Unbalanced brackets in CREATE TABLE in (.+) near line (\d+)/,
    (p, w) => `${p}, wiersz ${w}: tabela nie ma końca, więc nie odczytano jej pól`,
  ],
  [
    /^Could not parse a statement in (.+) near line (\d+)/,
    (p, w) => `${p}, wiersz ${w}: nie udało się odczytać polecenia`,
  ],
  [
    /^Could not parse (.+?): (?:class )?"(?:\w+ )?([^"]+)" has no closing brace/,
    (p, n) => `${p}: opis „${n}” jest urwany, brakuje klamry na końcu`,
  ],
  [/^Could not parse (.+?)(?:: .*)?$/, (p) => `${p}: plik ma błędy i nie dał się odczytać`],
  [/^Failed to parse (.+?): /, (p) => `${p}: nie udało się odczytać`],
  [/^Could not read (.+?): /, (p) => `${p}: nie udało się otworzyć`],
  [
    /^Table "(.+?)" is defined \d+ times \((.+?)\)\./,
    (t, p) =>
      `Tabela „${t}” jest opisana kilka razy (${p}). Pola ze wszystkich opisów są na liście, ale lista nie mówi, z którego pochodzą`,
  ],
  [
    /^(.+?) removes or renames something in table "(.+?)", which is created only in (.+?)\. /,
    (p, t, q) =>
      `${p} zmienia tabelę „${t}”, którą tworzy tylko ${q}. Wyglądają na dwa projekty, więc pola tej tabeli zostały na liście`,
  ],
];
export function poPolsku(tekst) {
  for (const [wzor, zdanie] of WZORY) {
    const m = wzor.exec(tekst);
    if (m) return zdanie(...m.slice(1));
  }
  return tekst;
}

export const ODMOWY = {
  sekret: 'mogą zawierać hasła lub klucze',
  archiwum: 'spakowane archiwa: trzeba je rozpakować i wskazać same pliki schematu',
  kod: 'kod programu. Jeśli tabele opisuje Django, Rails, Laravel lub podobne narzędzie, potrzebny jest schemat w pliku .sql',
  json: 'pliki JSON i YAML bez „schema”, „openapi” lub „api” w nazwie: mogą zawierać ustawienia. Jeśli to schemat, trzeba wskazać go osobno',
  dane: 'kopie bazy i arkusze: mogą zawierać prawdziwe dane',
  duzy: 'większe niż 5 MB: to zwykle zrzut bazy z danymi. Potrzebny jest sam schemat',
  folder: 'foldery z cudzym kodem i plikami roboczymi (node_modules, .git, dist)',
  inne: 'inne rodzaje plików',
  limit: 'ponad limit 2000 plików lub 30 MB naraz: trzeba wskazać mniejszy folder',
};

/** Three parts: what happened, what it changed, what to do next. */
export const BLEDY = {
  czas: {
    co: 'Analiza trwała ponad 20 sekund, więc ją przerwano.',
    stan: 'Niczego nie zapisano ani nie wysłano. Państwa pliki są bez zmian.',
    dalej: 'Proszę wskazać mniej plików, na przykład tylko folder z migracjami.',
  },
  padl: {
    co: 'Przeglądarka przerwała analizę.',
    stan: 'Niczego nie zapisano ani nie wysłano. Państwa pliki są bez zmian.',
    dalej: 'Proszę odświeżyć stronę i wskazać mniej plików.',
  },
  odczyt: {
    co: 'Nie udało się otworzyć jednego z wybranych plików.',
    stan: 'Niczego nie zapisano ani nie wysłano.',
    dalej:
      'Proszę sprawdzić, czy plik nadal istnieje i nie jest otwarty w innym programie, potem wskazać go jeszcze raz.',
  },
  nic: {
    co: 'Żaden z wybranych plików nie nadaje się do odczytu na tej stronie.',
    stan: 'Nie otworzono żadnego z nich.',
    dalej:
      'Proszę wskazać pliki .sql, .prisma, encje TypeORM albo opis API (OpenAPI, JSON Schema). Jeśli nie wiadomo, gdzie są, wyżej jest gotowa prośba do programisty.',
  },
  duzoNazw: {
    co: 'Ten folder ma ponad 200 tysięcy plików.',
    stan: 'Nie otworzono żadnego z nich.',
    dalej: 'Proszę wskazać tylko folder z bazą danych, na przykład „migrations”.',
  },
  ustawienia: {
    co: 'Pliku z ustawieniami Stonekeep lub z zapisaną mapą nie da się odczytać.',
    stan: 'Niczego nie zmieniono. Wyniku nie ma, bo bez tych plików byłby inny niż u programisty.',
    dalej:
      'Proszę poprosić programistę o sprawdzenie pliku albo wskazać same pliki schematu, bez stonekeep.config.json i stonekeep-datamap.json.',
  },
};

/** Why a report stays closed. */
export const RAPORT = {
  wersja: {
    co: 'Ten raport ma wersję, której ta strona nie zna.',
    stan: 'Treść jest ukryta, żeby niczego nie zgadywać.',
    dalej:
      'Proszę otworzyć tę stronę na nowo z adresu stonekeep.pl, żeby mieć najnowszą, albo poprosić nadawcę o zwykły plik PDF.',
  },
  manifest: {
    co: 'To nie jest kompletny raport: brakuje pliku manifest.json albo jest uszkodzony.',
    stan: 'Nie wiadomo, czy ktoś zmienił pozostałe pliki, więc ich tu nie widać.',
    dalej: 'Proszę wskazać cały folder raportu. Jeśli jest kompletny, poprosić nadawcę o nowy.',
  },
  nieczytelny: {
    co: 'Brakuje pliku z danymi raportu albo jego treść jest niekompletna lub sprzeczna.',
    stan: 'Treść tego raportu jest ukryta.',
    dalej: 'Proszę nie opierać na nim decyzji i poprosić nadawcę o nowy raport.',
  },
  suma: {
    co: 'Suma kontrolna musi mieć 64 znaki: cyfry i litery od a do f.',
    stan: 'Raportu jeszcze nie otworzono.',
    dalej: 'Proszę skopiować ją jeszcze raz w całości albo wyczyścić pole, potem wskazać folder ponownie.',
  },
  nazwy: {
    co: 'Wśród wskazanych plików są takie, których raport nie zawiera.',
    stan: 'Żadnego pliku nie otworzono.',
    dalej: 'Archiwum .zip trzeba najpierw rozpakować. Potem proszę wskazać tylko folder raportu.',
  },
};
