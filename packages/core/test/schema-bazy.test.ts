/**
 * Schemas of databases that are read from files, with no server: scripts of SQL Server, dumps of SQLite, DDL of
 * Snowflake and of BigQuery, the `schema.yml` of dbt, schemas of Mongoose, `$jsonSchema` validators of MongoDB
 * and the MongoDB models of Prisma.
 *
 * Every kind has two sets under `schematy/bazy`: `dev`, which the readers were written against, and `held`,
 * which was written first and was not looked at while they were written. The fields below were written by
 * hand from the text of the files, never taken from what the readers gave. What the first run on `held`
 * gave, and what was changed after it, stands in `schematy/bazy/README.md`.
 *
 * Files of code end in `.txt`, so that the tools of this repository do not take them for their own; the
 * test reads them without that ending.
 */
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { example, measure, read, type Read } from './schema-kinds.js';

interface Truth {
  /** Table, model or collection, and its fields. */
  tables: Record<string, string[]>;
  /** Places that cannot be read and have to be named: file and a text of the line; no text is the whole file. */
  unread?: [file: string, text?: string][];
  /** Comments that belong to a field. */
  comments?: Record<string, string>;
  /** The source of every field. */
  source: string;
}

const A5 = ['ulica', 'nrDomu', 'kodPocztowy', 'miasto', 'kraj'];
const UCZNIOWIE = [
  'UCZEN_ID',
  'IMIE',
  'NAZWISKO',
  'PESEL',
  'DATA_URODZENIA',
  'ADRES',
  'TELEFONY_OPIEKUNOW',
  'DANE_DODATKOWE',
  'EMAIL',
  'ZALADOWANO',
];
const KLIENCI_SF = [
  'KLIENT_ID',
  'IMIE',
  'NAZWISKO',
  'EMAIL',
  'TELEFON',
  'DATA_URODZENIA',
  'PROFIL',
  'UTWORZONO',
];
const ZDARZENIA = ['zdarzenie_id', 'klient_id', 'adres_ip', 'user_agent', 'ladunek', 'kiedy'];
const UCZNIOWIE_BQ = [
  'uczen_id',
  'imie',
  'nazwisko',
  'pesel',
  'data_urodzenia',
  'adres.ulica',
  'adres.miasto',
  'adres.kod',
  'opiekunowie[].imie_i_nazwisko',
  'opiekunowie[].telefon',
  'opiekunowie[].email',
  'jezyki',
  'zdrowie.alergie',
  'zdrowie.kontakt_awaryjny.kto',
  'zdrowie.kontakt_awaryjny.telefon',
  'zdjecie',
  'aktywny',
];
const OCENY_BQ = [
  'ocena_id',
  'uczen_id',
  'przedmiot',
  'ocena',
  'wystawil.login',
  'wystawil.imie_i_nazwisko',
  'wystawiono',
];
const ADRES_PRISMA = [
  'ulica',
  'nrDomu',
  'kodPocztowy',
  'miasto',
  'geo.szerokosc',
  'geo.dlugosc',
];
const under = (prefix: string, names: readonly string[]): string[] =>
  names.map((n) => `${prefix}${n}`);

const SETS: Record<string, Record<'dev' | 'held', Truth>> = {
  tsql: {
    dev: {
      source: 'sql',
      tables: {
        Klienci: [
          'KlientId',
          'Imie',
          'Nazwisko',
          'Email',
          'Telefon',
          'Nip',
          'DataRejestracji',
          'Notatki',
          'Haslo',
          'Inicjaly',
        ],
        Adresy: [
          'AdresId',
          'KlientId',
          'Ulica',
          'KodPocztowy',
          'Miasto',
          'Typ',
          'Kraj',
          'Odbiorca',
        ],
        Zamowienia: [
          'ZamowienieId',
          'KlientId',
          'Numer',
          'Kwota',
          'UwagiKlienta',
          'AdresIp',
          'Zlozono',
          'DaneXml',
          'Polozenie',
        ],
        Personel: [
          'Id',
          'Imię',
          'Nazwisko',
          'Pesel',
          'Pensja',
          'Numer konta',
          'SzefId',
          'DataZatrudnienia',
        ],
        ListaKlientow: ['KlientId', 'Email'],
      },
      comments: {
        'Klienci.Nip': 'Numer identyfikacji podatkowej klienta',
        'Adresy.Odbiorca': 'Osoba, która odbiera paczkę',
      },
    },
    held: {
      source: 'sql',
      tables: {
        Pacjenci: [
          'PacjentId',
          'Imie',
          'Nazwisko',
          'Pesel',
          'DataUrodzenia',
          'Telefon',
          'Email',
          'Uwagi',
          'PelneNazwisko',
          'Wersja',
          'OkresOd',
          'OkresDo',
        ],
        Lekarze: [
          'LekarzId',
          'Imie',
          'Nazwisko',
          'Gabinet',
          'Zatrudniony',
          'NumerPwz',
          'Specjalizacja',
          'EmailSluzbowy',
        ],
        Wizyty: [
          'WizytaId',
          'PacjentId',
          'LekarzId',
          'Termin',
          'Rozpoznanie',
          'Kwota',
          'Skierowanie',
          'Identyfikator',
        ],
        Recepty: [
          'ReceptaId',
          'PacjentId',
          'KodLeku',
          'Dawkowanie',
          'WystawionaDnia',
          'Numer Recepty',
          'Refundacja',
        ],
        ZgodyPacjentow: [
          'ZgodaId',
          'PacjentId',
          'Rodzaj',
          'UdzielonaDnia',
          'AdresIp',
          'WycofanaDnia',
          'Podpis',
        ],
      },
      comments: {
        'Pacjenci.Pesel': 'Numer PESEL pacjenta',
        'Lekarze.NumerPwz': 'Numer prawa wykonywania zawodu',
        'ZgodyPacjentow.AdresIp': 'Adres IP, z którego udzielono zgody',
      },
    },
  },
  sqlite: {
    dev: {
      source: 'sql',
      tables: {
        pacjenci: ['id', 'imie', 'nazwisko', 'pesel', 'telefon', 'email', 'uwagi'],
        wizyty: ['id', 'pacjent_id', 'termin', 'rozpoznanie', 'zalecenia', 'koszt'],
        lekarze: ['id', 'imie', 'nazwisko', 'numer_pwz', 'telefon sluzbowy', 'email_sluzbowy'],
        recepty: ['id', 'wizyta_id', 'lek', 'dawkowanie', 'kod_dostepu'],
        dostep: ['login', 'haslo_hash', 'ostatnie_ip'],
        pomiary: [
          'pacjent_id',
          'kiedy',
          'cisnienie_skurczowe',
          'cisnienie_rozkurczowe',
          'waga',
          'bmi',
          'key',
          'index',
        ],
        // a table of full-text search holds the text itself, so its columns are fields
        notatki_fts: ['tytul', 'tresc'],
        // what SQLite keeps behind it are tables like any other
        notatki_fts_data: ['id', 'block'],
        notatki_fts_content: ['id', 'c0', 'c1'],
        miejsca: ['id', 'min_x', 'max_x', 'min_y', 'max_y'],
      },
    },
    held: {
      source: 'sql',
      tables: {
        klienci: [
          'id',
          'imie',
          'nazwisko',
          'email',
          'telefon',
          'data_urodzenia',
          'zgoda_marketing',
          'utworzono',
        ],
        adresy: [
          'id',
          'klient_id',
          'ulica',
          'nr_domu',
          'nr_lokalu',
          'kod_pocztowy',
          'miasto',
          'kraj',
        ],
        zamowienia: [
          'id',
          'klient_id',
          'numer',
          'kwota_brutto',
          'status',
          'uwagi_klienta',
          'zlozono',
        ],
        sesje: ['token', 'klient_id', 'adres_ip', 'przegladarka', 'wygasa'],
        ustawienia: ['klucz', 'wartosc', 'zmienil'],
        faktury: [
          'id',
          'zamowienie_id',
          'nip',
          'nazwa_nabywcy',
          'netto',
          'vat',
          'brutto',
          'plik',
        ],
        opinie: ['id', 'klient_id', 'autor', 'tresc', 'ocena'],
        opinie_szukaj: ['tresc', 'autor'],
        opinie_szukaj_data: ['id', 'block'],
        opinie_szukaj_idx: ['segid', 'term', 'pgno'],
        opinie_szukaj_docsize: ['id', 'sz'],
        opinie_szukaj_config: ['k', 'v'],
      },
    },
  },
  snowflake: {
    dev: {
      source: 'sql',
      tables: {
        KLIENCI: [...KLIENCI_SF, 'NIP'],
        zdarzenia: ZDARZENIA,
        'Zwroty Towaru': ['Id', 'Numer Zamowienia', 'Powod Zwrotu', 'Numer Rachunku', 'KWOTA'],
        // the copy was made before the changes of the original
        KLIENCI_TEST: [...KLIENCI_SF, 'ADRESY'],
        ZDARZENIA_ARCHIWUM: ZDARZENIA,
        LOGI_SERWERA: ['DZIEN', 'IP', 'SCIEZKA'],
      },
      comments: {
        'KLIENCI.NAZWISKO': 'nazwisko klienta',
        'KLIENCI.PROFIL': 'odpowiedzi z ankiety',
        'KLIENCI.NIP': 'NIP firmy klienta',
        'KLIENCI.IMIE': 'imię klienta',
        'zdarzenia.adres_ip': 'adres IP przeglądarki',
      },
    },
    held: {
      source: 'sql',
      tables: {
        UCZNIOWIE,
        oceny: [
          'ocena_id',
          'uczen_id',
          'przedmiot',
          'ocena',
          'uwaga_nauczyciela',
          'wystawiono',
          'wystawil_login',
          'SEMESTR',
        ],
        'Opiekunowie Prawni': [
          'Id',
          'Uczen Id',
          'Imie i Nazwisko',
          'Telefon',
          'E-mail',
          'Stopien Pokrewienstwa',
          'GEO',
          'PODPIS',
        ],
        UCZNIOWIE_KOPIA: UCZNIOWIE,
        FREKWENCJA: ['UCZEN_ID', 'DZIEN', 'OBECNY', 'POWOD', 'ZWOLNIENIE_LEKARSKIE'],
      },
      comments: {
        'UCZNIOWIE.PESEL': 'numer PESEL ucznia',
        'UCZNIOWIE.ADRES': 'adres zamieszkania jako obiekt',
        'UCZNIOWIE.DANE_DODATKOWE': 'orzeczenia i opinie poradni',
        'oceny.SEMESTR': 'pierwszy albo drugi',
      },
    },
  },
  bigquery: {
    dev: {
      source: 'sql',
      tables: {
        uczniowie: UCZNIOWIE_BQ,
        oceny: OCENY_BQ,
        frekwencja: [
          'uczen_id',
          'dzien',
          'obecny',
          'powod',
          'lokalizacja',
          'metadane',
          'zwolnienie.wystawil',
          'zwolnienie.od',
          'zwolnienie.do',
        ],
        uczniowie_kopia: UCZNIOWIE_BQ,
        absolwenci: OCENY_BQ,
      },
      comments: {
        'uczniowie.nazwisko': 'nazwisko ucznia',
        'frekwencja.powod': 'powód nieobecności',
      },
    },
    held: {
      source: 'sql',
      tables: {
        klienci: [
          'klient_id',
          'imie',
          'nazwisko',
          'email',
          'telefon',
          'data_urodzenia',
          'adres.ulica',
          'adres.nr_domu',
          'adres.kod_pocztowy',
          'adres.miasto',
          'adres.wspolrzedne.szer',
          'adres.wspolrzedne.dlug',
          'zgody[].rodzaj',
          'zgody[].udzielona',
          'zgody[].adres_ip',
          'etykiety',
          'utworzono',
        ],
        zamowienia: [
          'zamowienie_id',
          'klient_id',
          'zlozono',
          'kwota',
          'waluta',
          'dostawa.odbiorca',
          'dostawa.telefon',
          'dostawa.paczkomat',
          'pozycje[].sku',
          'pozycje[].nazwa',
          'pozycje[].ilosc',
          'pozycje[].cena',
          'uwagi',
          'dane_platnosci',
        ],
        newsletter: ['email', 'zapisano', 'zrodlo', 'ip_zapisu', 'wypisano', 'imie'],
        // a sum is a column of the view alone; the column it only repeats is not listed twice
        v_obroty: ['obrot'],
      },
      comments: {
        'klienci.klient_id': 'identyfikator klienta',
        'klienci.email': 'adres e-mail do faktur',
        'newsletter.imie': 'imię z formularza',
      },
    },
  },
  dbt: {
    dev: {
      source: 'dbt',
      tables: {
        klienci: ['id', 'imie', 'nazwisko', 'email', 'telefon'],
        zamowienia: ['id', 'klient_id', 'adres_dostawy', 'kwota'],
        stg_sklep__klienci: [
          'klient_id',
          'imie',
          'nazwisko',
          'email_hash',
          'telefon',
          'data_urodzenia',
        ],
        stg_sklep__zamowienia: [
          'zamowienie_id',
          'klient_id',
          'ulica',
          'miasto',
          'kod_pocztowy',
          'kwota_brutto',
        ],
        dim_klient: ['klient_id', 'pelne_nazwisko', 'segment', 'pierwsze_zamowienie', 'adres'],
        kody_pocztowe: ['kod', 'miejscowosc', 'wojewodztwo'],
        klienci_migawka: ['id', 'email', 'telefon'],
        analiza_koszyka: ['klient_id', 'wartosc_koszyka'],
      },
      unread: [
        ['models/staging/_sklep__sources.yml', '- name: platnosci'],
        ['models/staging/_sklep__models.yml', '- name: stg_sklep__bez_kolumn'],
      ],
      comments: {
        'klienci.email': 'adres e-mail klienta',
        'stg_sklep__klienci.klient_id': 'klucz główny',
        'dim_klient.pelne_nazwisko': 'imię i nazwisko\n',
      },
    },
    held: {
      source: 'dbt',
      tables: {
        pacjenci: ['pacjent_id', 'imie', 'nazwisko', 'pesel', 'telefon', 'adres_email'],
        wizyty: ['wizyta_id', 'pacjent_id', 'termin', 'rozpoznanie_icd10'],
        stg_pacjenci: [
          'pacjent_id',
          'imie',
          'nazwisko',
          'pesel_skrot',
          'rok_urodzenia',
          'plec',
          'telefon_kontaktowy',
          'email',
        ],
        stg_wizyty: [
          'wizyta_id',
          'pacjent_id',
          'lekarz_id',
          'termin_wizyty',
          'rozpoznanie',
          'zalecenia',
        ],
        // the column a later version adds belongs to the model
        dim_pacjent: [
          'pacjent_klucz',
          'imie_i_nazwisko',
          'miasto',
          'kod_pocztowy',
          'Data Pierwszej Wizyty',
          'liczba_wizyt',
          'choroby_przewlekle',
          'wojewodztwo',
        ],
        lekarze_slownik: ['lekarz_id', 'imie', 'nazwisko', 'numer_pwz', 'specjalizacja'],
        pacjenci_historia: ['pacjent_id', 'adres_zamieszkania', 'dbt_valid_from', 'dbt_valid_to'],
      },
      unread: [['models/staging/schema.yml', '- name: slownik_gabinetow']],
      comments: {
        'pacjenci.pesel': 'numer PESEL',
        'wizyty.rozpoznanie_icd10': 'kod rozpoznania, np. J06',
        'stg_pacjenci.pacjent_id': 'klucz',
        'stg_pacjenci.pesel_skrot': 'skrót SHA-256 numeru PESEL',
        'stg_wizyty.zalecenia': 'zalecenia lekarza, tekst swobodny\n',
        'dim_pacjent.imie_i_nazwisko': 'imię i nazwisko razem',
      },
    },
  },
  mongoose: {
    dev: {
      source: 'mongoose',
      tables: {
        Pacjent: [
          'imie',
          'nazwisko',
          'pesel',
          'dataUrodzenia',
          'plec',
          'kontakt.telefon',
          'kontakt.email',
          'kontakt.preferowany',
          'osobyUpowaznione[].telefon',
          'osobyUpowaznione[].email',
          'osobyUpowaznione[].preferowany',
          'adres.ulica',
          'adres.miasto',
          'adres.kod',
          'alergie',
          'choroby',
          'lekarzProwadzacy',
          'wizyty',
          'wyniki[].badanie',
          'wyniki[].wartosc',
          'wyniki[].data',
          'numer karty',
          'ubezpieczenie.platnik',
          'ubezpieczenie.numerPolisy',
          'aktywny',
          'createdAt',
          'updatedAt',
        ],
        Lekarz: [
          'imie',
          'nazwisko',
          'numerPwz',
          'specjalizacje[].nazwa',
          'specjalizacje[].odRoku',
          'email',
          'telefonSluzbowy',
          'grafik.*.od',
          'grafik.*.do',
          'podpis',
          'utworzono',
          'zmieniono',
          'gabinet',
        ],
        Wizyta: [
          'pacjent',
          'lekarz',
          'termin',
          'rozpoznanie',
          'zalecenia',
          'recepty[].lek',
          'recepty[].dawkowanie',
        ],
        Zdarzenie: ['kto', 'co', 'kiedy'],
        Logowanie: ['adresIp', 'przegladarka'],
        // no model in the file: under the name as written, and said
        szablonSchema: ['tytul', 'tresc'],
      },
      unread: [
        ['src/models/lekarz.ts', '...bazowe'],
        ['src/models/lekarz.ts', 'LekarzSchema.plugin('],
        ['src/models/lekarz.ts', 'export const szablonSchema'],
        ['src/models/lekarz.ts', 'const dynamiczny'],
        ['src/models/nest.schema.ts'],
      ],
    },
    held: {
      source: 'mongoose',
      tables: {
        Klient: [
          'imie',
          'nazwisko',
          'email',
          'telefon',
          'dataUrodzenia',
          'haslo',
          ...under('adresDostawy.', A5),
          ...under('adresyDodatkowe[].', A5),
          'firma.nazwa',
          'firma.nip',
          'firma.regon',
          'zgody[].rodzaj',
          'zgody[].udzielona',
          'zgody[].adresIp',
          'etykiety',
          'ulubione',
          'polecajacy',
          'preferencje',
          'daneDodatkowe',
          'urzadzenie.type',
          'urzadzenie.identyfikator',
          'saldoPunktow',
          'createdAt',
          'updatedAt',
        ],
        Zamowienie: [
          'numer',
          'klient',
          'pozycje[].sku',
          'pozycje[].nazwa',
          'pozycje[].ilosc',
          'pozycje[].cenaBrutto',
          'odbiorca.imieINazwisko',
          'odbiorca.telefon',
          'odbiorca.paczkomat',
          'platnosc.metoda',
          'platnosc.ostatnieCyfryKarty',
          'platnosc.oplacono',
          'uwagiKlienta',
          'historiaStatusow[].status',
          'historiaStatusow[].kiedy',
          'historiaStatusow[].kto',
          'faktura',
          'wyslano',
          'zlozono',
          'kodRabatowy',
          'zrodlo',
        ],
        Opinia: ['autor', 'tresc', 'ocena', 'emailAutora'],
      },
      unread: [
        ['models/klient.js', 'klientSchema.plugin('],
        ['models/zamowienie.ts', '...polaWspolne'],
        ['models/zamowienie.ts', 'zamowienieSchema.add(polaWspolne)'],
      ],
    },
  },
  jsonschema: {
    dev: {
      source: 'json-schema',
      tables: {
        // a later validator replaces the earlier one in the database; the documents keep their fields
        klienci: [
          'imie',
          'nazwisko',
          'email',
          'telefon',
          'nip',
          'adresy[].ulica',
          'adresy[].miasto',
          'adresy[].domyslny',
          'zgody.marketing',
          'zgody.kiedy',
          'punkty',
          'dataUrodzenia',
        ],
        zamowienia: [
          'numer',
          'klientId',
          'odbiorca.imieINazwisko',
          'odbiorca.telefon',
          'pozycje[].sku',
          'pozycje[].ilosc',
          'pozycje[].cena',
          'uwagi',
          'zlozono',
          'wersja',
        ],
        pracownicy: [
          'imie',
          'nazwisko',
          'pesel',
          'pensja',
          'numerKonta',
          'przelozony',
          'badaniaLekarskie[].data',
          'badaniaLekarskie[].wynik',
        ],
        opinie: ['autor', 'emailAutora', 'tresc', 'ocena'],
      },
      unread: [
        ['migrations/001-kolekcje.js', "createCollection('koszyki')"],
        ['schemas/opinie.mongodb', 'createCollection(nazwaZeZmiennej'],
      ],
      comments: {
        'klienci.nazwisko': 'nazwisko klienta',
        'zamowienia.odbiorca.imieINazwisko': 'kto odbiera',
      },
    },
    held: {
      source: 'json-schema',
      tables: {
        kursanci: [
          '_id',
          'imie',
          'nazwisko',
          'email',
          'telefon',
          'dataUrodzenia',
          'pesel',
          'adres.ulica',
          'adres.miasto',
          'adres.kodPocztowy',
          'opiekunowie[].imieINazwisko',
          'opiekunowie[].telefon',
          'opiekunowie[].pokrewienstwo',
          'jezyki',
          'saldo',
          'zgodaNaZdjecia',
          'numerLegitymacji',
          'uwagiLektora',
        ],
        platnosci: [
          'kursantId',
          'kwota',
          'tytulPrzelewu',
          'numerRachunku',
          'zaksiegowano',
          'platnik.nazwa',
          'platnik.nip',
        ],
        lektorzy: [
          'imie',
          'nazwisko',
          'emailSluzbowy',
          'stawkaGodzinowa',
          'numerKonta',
          'umowa.rodzaj',
          'umowa.od',
          'umowa.skan',
          'grupy',
        ],
        sale: ['numer', 'pietro', 'opiekunSali', 'telefonWewnetrzny'],
      },
      unread: [['db/init.js', "createCollection('logi'"]],
      comments: {
        'kursanci.imie': 'imię kursanta',
        'kursanci.pesel': 'numer PESEL, tylko dla umów',
        'platnosci.numerRachunku': 'IBAN płatnika',
        'lektorzy.numerKonta': 'rachunek do wypłat',
      },
    },
  },
  'prisma-mongo': {
    dev: {
      source: 'prisma',
      tables: {
        Klient: [
          'id',
          'imie',
          'nazwisko',
          'nip',
          'kontakt.telefon',
          'kontakt.email',
          'kontakt.adres.ulica',
          'kontakt.adres.miasto',
          'kontakt.adres.kod',
          'adresy[].ulica',
          'adresy[].miasto',
          'adresy[].kod',
          'etykiety',
          'profil',
          'utworzono',
        ],
        Zamowienie: [
          'id',
          'numer',
          'klientId',
          'pozycje[].sku',
          'pozycje[].nazwa',
          'pozycje[].ilosc',
          'dostawa.ulica',
          'dostawa.miasto',
          'dostawa.kod',
          'uwagi',
          'kwota',
          'status',
        ],
        Sesja: ['token', 'klientId', 'adresIp', 'wygasa'],
      },
      comments: { 'Klient.nazwisko': 'nazwisko klienta' },
    },
    held: {
      source: 'prisma',
      tables: {
        Uczen: [
          'id',
          'imie',
          'nazwisko',
          'pesel',
          'dataUrodzenia',
          ...under('adres.', ADRES_PRISMA),
          ...under('adresKoresp.', ADRES_PRISMA),
          'opiekunowie[].imieINazwisko',
          'opiekunowie[].telefon',
          'opiekunowie[].email',
          'telefony',
          'klasaId',
          'orzeczenie',
          'zdjecie',
          'rola',
          'utworzono',
        ],
        Klasa: ['id', 'nazwa', 'rokSzkolny', 'wychowawca', 'sala'],
        Ocena: ['id', 'uczenId', 'przedmiot', 'wartosc', 'uwaga', 'wystawil', 'kiedy'],
        // a type that no model uses is listed under its own name
        Zalacznik: ['nazwaPliku', 'wgral'],
      },
      comments: { 'Uczen.pesel': 'numer PESEL ucznia' },
    },
  },
};

/** The expected number of fields, written down apart, so that a set cannot shrink unseen. */
const SIZES: Record<string, Record<'dev' | 'held', number>> = {
  tsql: { dev: 37, held: 42 },
  sqlite: { dev: 47, held: 55 },
  snowflake: { dev: 38, held: 41 },
  bigquery: { dev: 57, held: 38 },
  dbt: { dev: 34, held: 41 },
  mongoose: { dev: 54, held: 57 },
  jsonschema: { dev: 34, held: 38 },
  'prisma-mongo': { dev: 31, held: 40 },
};

function files(kind: string, part: 'dev' | 'held'): Record<string, string> {
  const root = example(`bazy/${part}/${kind}`);
  const out: Record<string, string> = {};
  const walk = (dir: string): void => {
    for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
      const rel = dir === '' ? entry.name : `${dir}/${entry.name}`;
      if (entry.isDirectory()) walk(rel);
      else out[rel.replace(/\.txt$/, '')] = readFileSync(join(root, rel), 'utf8');
    }
  };
  walk('');
  return out;
}

interface Measured {
  found: string;
  wrong: string[];
  missed: string[];
  named: string;
  notNamed: string[];
  comments: string;
  wrongComments: string[];
  otherSource: string[];
  /** Everything that was named as not read, also what no set asks for. */
  allNamed: string[];
  incomplete: string[];
}

function run(kind: string, part: 'dev' | 'held'): { got: Read; m: Measured } {
  const truth = SETS[kind]?.[part];
  if (!truth) throw new Error(`no set ${kind}/${part}`);
  const src = files(kind, part);
  const got = read(src);
  const columns = Object.entries(truth.tables).flatMap(([t, cs]) => cs.map((c) => `${t}.${c}`));
  const unread = (truth.unread ?? []).map(([file, text]) => {
    if (text === undefined) return `${file}:0`;
    const at = (src[file] ?? '').indexOf(text);
    if (at === -1) throw new Error(`"${text}" is not in ${file}`);
    return `${file}:${(src[file] ?? '').slice(0, at).split('\n').length}`;
  });
  const m = measure(got, { columns, unread });
  const comments = Object.entries(truth.comments ?? {});
  const wrongComments = comments
    .filter(([id, text]) => got.field(id)?.comment !== text)
    .map(([id]) => `${id}: ${JSON.stringify(got.field(id)?.comment)}`);
  return {
    got,
    m: {
      found: `${m.found} of ${m.all}`,
      wrong: m.wrong,
      missed: m.missed,
      named: `${m.named} of ${m.unread}`,
      notNamed: unread.filter((place) => !got.named.includes(place)),
      comments: `${comments.length - wrongComments.length} of ${comments.length}`,
      wrongComments,
      otherSource: got.fields
        .filter((f) => f.source !== truth.source)
        .map((f) => `${f.entity}.${f.field}`),
      allNamed: got.named,
      incomplete: got.incomplete,
    },
  };
}

// `MEASURE=<file>`: write what was measured and judge nothing, for the first run on a held-out set
const MEASURE = process.env['STONEKEEP_MEASURE_BAZY'];
const measured: Record<string, Measured> = {};
/** `STONEKEEP_BAZY_PART=dev`: the held-out sets are not run, so that nobody sees them by accident. */
const ONLY = process.env['STONEKEEP_BAZY_PART'];
const PARTS: readonly ('dev' | 'held')[] =
  ONLY === 'dev' || ONLY === 'held' ? [ONLY] : ['dev', 'held'];

describe.each(Object.keys(SETS))('%s', (kind) => {
  it.each(PARTS)(
    '%s: every field found once, none invented, every unread place named',
    (part) => {
      const { got, m } = run(kind, part);
      measured[`${kind}/${part}`] = m;
      if (MEASURE !== undefined) {
        writeFileSync(MEASURE, JSON.stringify(measured, null, 1));
        return;
      }
      expect(m.missed).toEqual([]);
      expect(m.wrong).toEqual([]);
      expect(m.found).toBe(`${SIZES[kind]?.[part] ?? 0} of ${SIZES[kind]?.[part] ?? 0}`);
      expect(m.notNamed).toEqual([]);
      expect(m.wrongComments).toEqual([]);
      expect(m.otherSource).toEqual([]);
      expect(got.incomplete).toEqual([]);
      expect(new Set(got.ids).size).toBe(got.ids.length);
    },
  );
});
