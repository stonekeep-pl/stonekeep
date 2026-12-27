/** An invented Polish shop in MongoDB, shared by the tests of the adapter. Nobody here exists. */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig } from '../src/index.js';
import { parseMongoConfig, type Doc, type MongoConfig } from '../src/mongo/index.js';
import { Decimal128, oid, type StandInCollection } from './mongo-standin.js';

/** Values that must never be seen in anything the adapter prints or throws. */
export const SECRETS = {
  email: 'anna.kowalska@example.pl',
  pesel: '90010112345',
  token: 'tok_Zx9Qw7Lk2M',
  phone: '601000111',
  surname: 'Kowalska',
  password: 'haslo-do-bazy-Qq7',
} as const;
export const leaked = (text: string): string[] =>
  Object.values(SECRETS).filter((secret) => text.includes(secret));

export const ANNA = oid(1);
export const PIOTR = oid(2);
export const EWA = oid(3);

export const CONFIG_YAML = `version: 1
connection:
  urlEnv: SKLEP_MONGO_URL
  database: sklep
subject:
  collection: klienci
  keys:
    - field: email
    - field: _id
      type: objectId
collections:
  zamowienia:
    person:
      - path: klientId
      - path: kupujacy
      - path: odbiorca.email
        equals: email
    retain:
      reason: Dowody księgowe przechowujemy pięć lat od końca roku podatkowego.
  opinie:
    person:
      - path: autorId
  newsletter:
    person:
      - path: email
        equals: email
references:
  - from: { collection: pozycje, path: zamowienieId }
    to: { collection: zamowienia, path: _id }
  - from: { collection: klienci, path: adresId }
    to: { collection: adresy, path: _id }
    owned: true
notPersonal:
  produkty: Katalog towarów, bez danych osób.
`;
export const shopConfig = (change: (yaml: string) => string = (y) => y): MongoConfig =>
  parseMongoConfig(change(CONFIG_YAML));

export function shop(): Record<string, StandInCollection | Doc[]> {
  return {
    klienci: [
      {
        _id: ANNA,
        email: SECRETS.email,
        imie: 'Anna',
        nazwisko: SECRETS.surname,
        telefon: `+48 ${SECRETS.phone}`,
        pesel: SECRETS.pesel,
        adresId: oid(101),
        zgody: { marketing: true, data: new Date('2026-03-01T10:00:00Z') },
      },
      {
        _id: PIOTR,
        email: 'piotr.nowak@example.pl',
        imie: 'Piotr',
        nazwisko: 'Nowak',
        adresId: oid(102),
      },
      {
        _id: EWA,
        email: 'ewa.zielinska@example.pl',
        imie: 'Ewa',
        nazwisko: 'Zielińska',
        adresId: oid(103),
      },
    ],
    adresy: [
      { _id: oid(101), ulica: 'Lipowa 7', miasto: 'Toruń', kod: '87-100' },
      { _id: oid(102), ulica: 'Polna 3', miasto: 'Gniezno', kod: '62-200' },
      { _id: oid(103), ulica: 'Długa 11', miasto: 'Sopot', kod: '81-700' },
    ],
    zamowienia: [
      {
        _id: oid(201),
        klientId: ANNA,
        suma: new Decimal128('129.90'),
        odbiorca: { email: SECRETS.email },
      },
      // bought together: it names Piotr too
      { _id: oid(202), klientId: ANNA, kupujacy: [ANNA, PIOTR], suma: new Decimal128('58.00') },
      { _id: oid(203), klientId: PIOTR, suma: new Decimal128('15.00') },
      // a guest order: no account, her address
      { _id: oid(204), klientId: null, odbiorca: { email: SECRETS.email, uwagi: SECRETS.token } },
    ],
    pozycje: [
      { _id: oid(301), zamowienieId: oid(201), sku: 'KUBEK-01', ilosc: 2 },
      { _id: oid(302), zamowienieId: oid(201), sku: 'HERBATA-07', ilosc: 1 },
      { _id: oid(303), zamowienieId: oid(203), sku: 'KUBEK-01', ilosc: 1 },
      { _id: oid(304), zamowienieId: oid(202), sku: 'MIOD-02', ilosc: 1 },
    ],
    // another program wrote the id of the author as text
    opinie: [
      { _id: oid(401), autorId: ANNA.toHexString(), tresc: 'Szybka dostawa.', gwiazdki: 5 },
      { _id: oid(402), autorId: PIOTR.toHexString(), tresc: 'W porządku.', gwiazdki: 4 },
    ],
    newsletter: [
      { _id: oid(501), email: 'Anna.Kowalska@Example.PL' },
      { _id: oid(502), email: 'ewa.zielinska@example.pl' },
    ],
    // not in the config
    logi_logowania: [
      {
        _id: oid(601),
        email: SECRETS.email,
        ip: '203.0.113.7',
        kiedy: new Date('2026-12-01T08:00:00Z'),
      },
    ],
    produkty: [{ _id: oid(701), sku: 'KUBEK-01', nazwa: 'Kubek', cena: new Decimal128('24.90') }],
    stany_magazynu: [{ _id: oid(801), sku: 'KUBEK-01', sztuk: 14, regal: 'B2' }],
  };
}

/** The rules and settings a project without a config file gets. */
export function judging(): ReturnType<typeof loadConfig> {
  const dir = mkdtempSync(join(tmpdir(), 'stonekeep-mongo-'));
  try {
    return loadConfig(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  }
}
