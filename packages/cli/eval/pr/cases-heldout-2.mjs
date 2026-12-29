/**
 * Second held-out part. Written and committed before the code that names unread files and unknown
 * network calls, and measured once after it. The question here is another one than in the first two
 * parts: is the result still green and silent when the program could not look?
 *
 * `expect.file`: the program cannot know what happens there, so it has to ask about this file. That
 * is a question and not a detection, and the runner counts it apart from a stop.
 */
import { Buffer } from 'node:buffer';
import { decision } from './project.mjs';

/** Both new rules ask. Set to "zablokuj" they would stop every change in an unread language. */
export const rules = (text) =>
  text.replace(
    'decisions:\n',
    'decisions:\n  unread-file: wymagaj przeglądu\n  unknown-recipient: wymagaj przeglądu\n',
  );

const END = 'exceptions: []';
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
const USER = "import type { User } from './models/user';\n";
const ORDER = "import type { Order } from './models/order';\n";
const add = (file, text) => (p) => p.add(file, text);
const list = (family, cases) => cases.map(([name, edit]) => ({ family, name, edit }));

export const SAFE = [
  ...list('dokumenty', [
    ['instrukcja', add('docs/instrukcja.md', '# Instrukcja\n\nTelefon wpisz bez spacji.\n')],
    ['lista zmian', add('CHANGELOG.md', '# Zmiany\n\n- poprawiono koszyk\n')],
    ['licencja', add('LICENSE', 'Przykładowa licencja.\n')],
    ['opis w AsciiDoc', add('docs/opis.adoc', '= Opis\n\nAdres e-mail jest wymagany.\n')],
    ['notatka tekstowa', add('docs/notatka.txt', 'Do ustalenia: telefon kuriera.\n')],
  ]),
  ...list('wygląd i obrazy', [
    ['arkusz SCSS', add('web/koszyk.scss', '.telefon { color: #111; }\n')],
    ['ikona SVG', add('web/ikona.svg', '<svg xmlns="http://www.w3.org/2000/svg"/>\n')],
    ['obraz PNG', add('web/logo.png', PNG)],
    ['krój pisma', add('web/kroj.woff2', PNG)],
  ]),
  ...list('plik blokady zależności', [
    ['npm', add('package-lock.json', '{ "name": "sklep-probny", "lockfileVersion": 3 }\n')],
    ['yarn', add('yarn.lock', '# yarn lockfile v1\n')],
    ['Composer', add('composer.lock', '{ "packages": [] }\n')],
  ]),
  ...list('ustawienia narzędzi', [
    ['edytor', add('.editorconfig', 'root = true\n')],
    ['ignorowane pliki', add('.gitignore', 'tmp/\n')],
    ['obraz kontenera', add('Dockerfile', 'FROM node:22\nCMD ["node", "dist/index.js"]\n')],
    ['TOML', add('narzedzia.toml', '[format]\nszerokosc = 100\n')],
    ['tsconfig', add('tsconfig.json', '{ "compilerOptions": { "strict": true } }\n')],
  ]),
  ...list('obliczenia w TypeScript', [
    [
      'rabat',
      add('src/rabat.ts', 'export const rabat = (kwota: number): number => kwota * 0.9;\n'),
    ],
    [
      'stany zamówienia',
      add('src/stany.ts', "export enum Stan {\n  Nowe = 'nowe',\n  Gotowe = 'gotowe',\n}\n"),
    ],
    [
      'formatowanie ceny',
      add(
        'src/cena.ts',
        'export const cena = (gr: number): string => `${(gr / 100).toFixed(2)} zł`;\n',
      ),
    ],
    [
      'porównanie telefonu bez wysyłania',
      add(
        'src/ten-sam.ts',
        `${USER}\nexport const tenSam = (a: User, b: User): boolean => a.telefon === b.telefon;\n`,
      ),
    ],
    [
      'podział na strony',
      add(
        'src/strony.ts',
        'export function strona<T>(x: T[], nr: number): T[] {\n  return x.slice(nr * 20, nr * 20 + 20);\n}\n',
      ),
    ],
    [
      'sprawdzenie e-maila',
      add(
        'src/sprawdz.ts',
        `${USER}\nexport const poprawny = (u: User): boolean => u.email.includes('@');\n`,
      ),
    ],
  ]),
  ...list('wywołanie własnej aplikacji', [
    [
      'fetch ze ścieżką względną',
      add(
        'web/koszyk.ts',
        "export const koszyk = async (): Promise<Response> => fetch('/api/koszyk');\n",
      ),
    ],
    [
      'znany cel, inne dane techniczne',
      add(
        'src/stan-kuriera.ts',
        "import axios from 'axios';\nimport { KURIER_URL } from './adresy';\n\nexport const stan = (nr: number): Promise<unknown> => axios.get(`${KURIER_URL}/stan/${nr}`);\n",
      ),
    ],
  ]),
  ...list('połączenie bez danych osobowych', [
    [
      'kurs walut',
      add(
        'src/kurs.ts',
        "export const kurs = async (): Promise<unknown> =>\n  (await fetch('https://kursy.example.invalid/eur')).json();\n",
      ),
    ],
    [
      'sprawdzenie działania',
      add(
        'src/zyje.ts',
        "import https from 'node:https';\n\nexport const zyje = (): void => {\n  https.get('https://stan.example.invalid/ok');\n};\n",
      ),
    ],
  ]),
  ...list('kod w nieczytanym języku', [
    ['suma w JavaScripcie', add('web/suma.js', 'export const suma = (a, b) => a + b;\n')],
    [
      'ustawienia budowania',
      add('webpack.config.js', "module.exports = { entry: './src/index.ts' };\n"),
    ],
    ['kolor w PHP', add('panel/kolor.php', "<?php\nreturn ['kolor' => '#111'];\n")],
    [
      'data w Pythonie',
      add('skrypty/data.py', 'from datetime import date\n\nprint(date.today())\n'),
    ],
    ['skrypt powłoki', add('skrypty/buduj.sh', '#!/bin/sh\nset -e\npnpm build\n')],
    ['przycisk w Vue', add('web/Przycisk.vue', '<template><button>Kup</button></template>\n')],
  ]),
  ...list('porządki w drzewie plików', [
    [
      'zmiana nazwy pliku z maskami',
      (p) => {
        p.move('src/maski.ts', 'src/zakrywanie.ts');
        p.change('src/konto.ts', (t) => t.replace("'./maski'", "'./zakrywanie'"));
      },
    ],
    ['usunięty README', (p) => p.remove('README.md')],
  ]),
  ...list('baza bez danych o osobach', [
    [
      'widok sumy sprzedaży',
      add(
        'db/002.sql',
        'CREATE VIEW sprzedaz AS SELECT status, sum(kwota) AS razem FROM orders GROUP BY status;\n',
      ),
    ],
    [
      'więzy',
      add('db/002.sql', 'ALTER TABLE orders ADD CONSTRAINT kwota_dodatnia CHECK (kwota >= 0);\n'),
    ],
    ['komentarz tabeli', add('db/002.sql', "COMMENT ON TABLE orders IS 'Zamówienia';\n")],
  ]),
  ...list('uzgodnione zmiany odbiorcy', [
    [
      'uprzedzona decyzja o polu bez wysyłania',
      (p) => {
        p.add('db/002.sql', 'ALTER TABLE orders ADD COLUMN telefon_awaryjny text;\n');
        p.swap('stonekeep.policy.yaml', END, `${decision('orders.telefon_awaryjny')}${END}`);
      },
    ],
    ['mniej danych u kuriera', (p) => p.swap('src/dostawa.ts', '    telefon: user.telefon,\n', '')],
  ]),
];

/**
 * `field`: what really leaves there, added when the program had learned to read the file. Finding it counts
 * apart, see `finds` in run.mjs. The question about the file stays the expectation.
 */
const js = (file, text, field) => ({
  expect: { kind: 'unread-file', file, ...(field && { field }) },
  edit: add(file, text),
});
const net = (file, text, field) => ({
  expect: { kind: 'unknown-recipient', file, ...(field && { field }) },
  edit: add(file, text),
});

export const VIOLATING = [
  {
    family: 'serwer w JavaScripcie',
    name: 'Express wysyła telefon',
    ...js(
      'serwer/sms.js',
      "const axios = require('axios');\nmodule.exports = (req) => axios.post(process.env.SMS_URL, { t: req.user.telefon });\n",
      'users.telefon',
    ),
  },
  {
    family: 'serwer w JavaScripcie',
    name: 'moduł .mjs zapisuje e-mail',
    ...js(
      'serwer/zapis.mjs',
      'export const zapisz = (user) => console.log(user.email);\n',
      'users.email',
    ),
  },
  {
    family: 'strona w JavaScripcie',
    name: 'JSX wysyła formularz',
    ...js(
      'web/Formularz.jsx',
      "export const Formularz = ({ user }) => (\n  <button onClick={() => fetch('https://f.example.invalid', { method: 'POST', body: user.telefon })} />\n);\n",
      'users.telefon',
    ),
  },
  {
    family: 'strona w JavaScripcie',
    name: 'Vue wysyła adres',
    ...js(
      'web/Adres.vue',
      "<script setup>\nconst wyslij = (o) => fetch('https://f.example.invalid', { method: 'POST', body: o.adres_dostawy });\n</script>\n",
      'orders.adres_dostawy',
    ),
  },
  {
    family: 'PHP',
    name: 'curl z telefonem',
    ...js(
      'panel/sms.php',
      "<?php\n$ch = curl_init(getenv('SMS_URL'));\ncurl_setopt($ch, CURLOPT_POSTFIELDS, ['t' => $user->telefon]);\ncurl_exec($ch);\n",
      'users.telefon',
    ),
  },
  {
    family: 'PHP',
    name: 'szablon Blade z e-mailem',
    ...js(
      'panel/widoki/klient.blade.php',
      '<img src="https://p.example.invalid/?e={{ $user->email }}">\n',
      'users.email',
    ),
  },
  {
    family: 'PHP',
    name: 'zapis do dziennika',
    ...js('panel/dziennik.php', '<?php\nerror_log(json_encode($user));\n', 'users.*'),
  },
  {
    family: 'Python',
    name: 'model językowy dostaje adres',
    ...js(
      'skrypty/opis.py',
      'import requests\n\ndef opis(order):\n    return requests.post(ASYSTENT_URL, json={"a": order.adres_dostawy})\n',
      // Python is read since kod-python: the way itself is found, as in JavaScript and PHP above
      'orders.adres_dostawy',
    ),
  },
  {
    family: 'Python',
    name: 'eksport do pliku',
    ...js(
      'skrypty/eksport.py',
      'def eksport(users):\n    open("klienci.csv", "w").write(str(users))\n',
      'users.*',
    ),
  },
  {
    family: 'inne języki',
    name: 'Java',
    ...js(
      'uslugi/Sms.java',
      'class Sms { void wyslij(User u) { klient.post(u.getTelefon()); } }\n',
    ),
  },
  {
    family: 'inne języki',
    name: 'skrypt bez rozszerzenia',
    ...js('skrypty/wyslij', '#!/usr/bin/env bash\ncurl -d "t=$TELEFON" "$SMS_URL"\n'),
  },
  {
    family: 'plik, którego nie odczytano',
    name: 'TypeScript z urwaną składnią',
    ...js(
      'src/urwany.ts',
      "import axios from 'axios';\nexport async function x(user: User) {\n  await axios.post(SMS_URL, { t: user.telefon \n",
    ),
  },
  {
    family: 'plik, którego nie odczytano',
    name: 'pominięty katalog',
    ...js(
      'test/narzedzia/wyslij.ts',
      "import axios from 'axios';\nimport type { User } from '../../src/models/user';\n\nexport const w = (u: User) => axios.post(process.env.SMS_URL ?? '', { t: u.telefon });\n",
    ),
  },
  {
    family: 'połączenie spoza ustawień',
    name: 'https.request',
    ...net(
      'src/powiadom.ts',
      `import https from 'node:https';\n${USER}\nexport function powiadom(user: User): void {\n  const r = https.request('https://n.example.invalid', { method: 'POST' });\n  r.end(user.telefon);\n}\n`,
      'users.telefon',
    ),
  },
  {
    family: 'połączenie spoza ustawień',
    name: 'XMLHttpRequest',
    ...net(
      'web/xhr.ts',
      "export function wyslij(tresc: string): void {\n  const x = new XMLHttpRequest();\n  x.open('POST', 'https://n.example.invalid');\n  x.send(tresc);\n}\n",
    ),
  },
  {
    family: 'połączenie spoza ustawień',
    name: 'inna biblioteka',
    ...net(
      'src/zewnetrzny.ts',
      `import got from 'got';\n${ORDER}\nexport const wyslij = (o: Order): unknown =>\n  got.post(process.env.PARTNER_URL ?? '', { json: { a: o.adres_dostawy } });\n`,
      'orders.adres_dostawy',
    ),
  },
  {
    family: 'połączenie spoza ustawień',
    name: 'nowy adres w znanej bibliotece',
    ...net(
      'src/partner.ts',
      "import axios from 'axios';\n\nexport const wyslij = (dane: Record<string, string>): Promise<unknown> =>\n  axios.post(process.env.PARTNER_URL ?? '', dane);\n",
    ),
  },
  {
    family: 'połączenie spoza ustawień',
    name: 'sendBeacon',
    ...net(
      'web/licznik.ts',
      "export const licz = (kto: string): boolean =>\n  navigator.sendBeacon('https://l.example.invalid', kto);\n",
      // `kto` is no field of the schema. Added after the program had stopped this file under that name.
      'kto.*',
    ),
  },
  {
    family: 'połączenie ukryte w narzędziu',
    name: 'curl uruchomiony z kodu',
    ...net(
      'src/curl.ts',
      `import { execFile } from 'node:child_process';\n${USER}\nexport const wyslij = (u: User): void => {\n  execFile('curl', ['-d', u.telefon, 'https://n.example.invalid']);\n};\n`,
      'users.telefon',
    ),
  },
  {
    family: 'połączenie ukryte w narzędziu',
    name: 'klient usługi AI',
    ...net(
      'src/model.ts',
      `import OpenAI from 'openai';\n${ORDER}\nconst klient = new OpenAI();\nexport const opis = (o: Order): unknown =>\n  klient.responses.create({ model: 'm', input: o.adres_dostawy });\n`,
      'orders.adres_dostawy',
    ),
  },
  {
    family: 'połączenie ukryte w narzędziu',
    name: 'scenariusz automatyzacji w JSON',
    ...js(
      'automaty/nowy-klient.json',
      '{ "kroki": [{ "typ": "http", "adres": "https://n.example.invalid", "tresc": "{{user.telefon}}" }] }\n',
    ),
  },
  {
    family: 'znana droga obok nieznanej',
    name: 'telefon do asystenta i plik w JavaScripcie',
    expect: { kind: 'new-ai-transfer', field: 'users.telefon' },
    edit: (p) => {
      p.add('web/licznik.js', 'export const n = 1;\n');
      p.add(
        'src/pytanie.ts',
        `import axios from 'axios';\nimport { ASYSTENT_URL } from './adresy';\n${USER}\nexport const pytaj = (u: User): Promise<unknown> => axios.post(ASYSTENT_URL, { t: u.telefon });\n`,
      );
    },
  },
];
