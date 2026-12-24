/**
 * Files as a shop changes them every day, without any data of people. A check that speaks at each of them is
 * switched off, so the headline of `pr` may not change for them. They were written before the rule was.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { analysePaths, resolveConfig, scan, type ChangeReview } from '@stonekeep/core';
import { main } from '../src/index.js';

let root: string;
beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'stonekeep-quiet-'));
  writeFileSync(join(root, '1.sql'), 'CREATE TABLE users (id int, email text, telefon text);\n');
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

async function analyse(file: string, text: string): Promise<{ named: string[]; asked: number }> {
  const path = join(root, file);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  try {
    const config = resolveConfig(root, {});
    const r = await analysePaths({
      root,
      config: { targets: { KURIER_URL: { name: 'kurier', kind: 'external_service' } } },
      map: { version: 1, fields: scan(config).fields },
      ruleSet: config.ruleSet,
      askIn: [file],
    });
    const asked = r.coverage.gaps.filter((g) => g.code === 'unknown_value');
    return {
      named: r.findings.map((f) => `${f.source.entity}.${f.source.field}`),
      asked: asked.reduce((n, g) => n + g.count, 0),
    };
  } finally {
    rmSync(path);
  }
}

/** The five that a person who had not seen the rule wrote, and twenty more. */
const ORDINARY: [name: string, file: string, text: string][] = [
  [
    'list of products',
    'a.ts',
    "import axios from 'axios';\nexport const lista = (kategoria: string) =>\n  axios.get(process.env.KURIER_URL!, { params: { kategoria } });\n",
  ],
  [
    'an event for the own server',
    'a.js',
    "import axios from 'axios';\nexport function zdarzenie(nazwa) {\n  return axios.post('/api/zdarzenia', { nazwa, czas: Date.now() });\n}\n",
  ],
  [
    'the state of a parcel',
    'a.ts',
    "import axios from 'axios';\nconst KURIER_URL = process.env.KURIER_URL;\nexport const status = (id: string, status: string) =>\n  axios.post(`${KURIER_URL}/status`, { id, status });\n",
  ],
  [
    'the text of an error',
    'a.js',
    "import pino from 'pino';\nconst logger = pino();\nexport async function start(praca) {\n  try {\n    await praca();\n  } catch (e) {\n    logger.error({ blad: e.message, stos: e.stack });\n  }\n}\n",
  ],
  [
    'a number of orders',
    'a.php',
    "<?php\n$w = $wpdb->get_var('SELECT COUNT(*) FROM zamowienia');\n$n = (int) $w;\nerror_log('zamowien: ' . $n);\n",
  ],

  [
    'start of a server',
    'src/serwer.ts',
    "import express from 'express';\nconst app = express();\nconst port = Number(process.env.PORT ?? 3000);\napp.listen(port, () => console.log(`Serwer działa na porcie ${port}`));\n",
  ],
  [
    'a wrong state from a courier',
    'src/kurier.ts',
    "export async function sprawdz(numer: string): Promise<string> {\n  const res = await fetch(`${process.env.KURIER_URL}/paczki/${numer}`);\n  if (!res.ok) console.warn('kurier odpowiedział', res.status, res.statusText);\n  const { status } = await res.json();\n  return status;\n}\n",
  ],
  [
    'a scheduled clean-up',
    'src/sprzatanie.js',
    "const { readdirSync, statSync, unlinkSync } = require('fs');\nmodule.exports = function sprzataj(folder, dni) {\n  let usuniete = 0;\n  for (const plik of readdirSync(folder)) {\n    const wiek = Date.now() - statSync(`${folder}/${plik}`).mtimeMs;\n    if (wiek > dni * 86400000) {\n      unlinkSync(`${folder}/${plik}`);\n      usuniete++;\n    }\n  }\n  console.log(`Usunięto plików: ${usuniete} z ${folder}`);\n};\n",
  ],
  [
    'a price from a warehouse',
    'src/ceny.ts',
    "import axios from 'axios';\ninterface Cena { sku: string; netto: number; vat: number }\nexport async function wyslijCeny(ceny: Cena[]): Promise<void> {\n  for (const c of ceny)\n    await axios.put(process.env.KURIER_URL!, { sku: c.sku, brutto: c.netto * (1 + c.vat / 100) });\n  console.log('wysłano cen:', ceny.length);\n}\n",
  ],
  [
    'a timer',
    'src/czas.ts',
    'export async function zmierz<T>(nazwa: string, praca: () => Promise<T>): Promise<T> {\n  const od = performance.now();\n  try {\n    return await praca();\n  } finally {\n    console.info({ nazwa, ms: Math.round(performance.now() - od) });\n  }\n}\n',
  ],
  [
    'a middleware with times',
    'src/czasy.js',
    "const pino = require('pino');\nconst log = pino();\nmodule.exports = (req, res, next) => {\n  const od = Date.now();\n  res.on('finish', () => log.info({ metoda: req.method, kod: res.statusCode, ms: Date.now() - od }));\n  next();\n};\n",
  ],
  [
    'a retry',
    'src/ponow.ts',
    'export async function ponow<T>(praca: () => Promise<T>, ile = 3): Promise<T> {\n  for (let proba = 1; ; proba++) {\n    try {\n      return await praca();\n    } catch (err) {\n      if (proba >= ile) throw err;\n      console.warn(`próba ${proba} z ${ile} nieudana`, err);\n    }\n  }\n}\n',
  ],
  [
    'a cart without a person',
    'src/koszyk.ts',
    "type Pozycja = { sku: string; ilosc: number; cena: number };\nexport const suma = (p: Pozycja[]): number => p.reduce((s, x) => s + x.ilosc * x.cena, 0);\nexport function pokaz(p: Pozycja[]): void {\n  for (const { sku, ilosc } of p) console.debug(sku, ilosc);\n  console.debug('razem', suma(p));\n}\n",
  ],
  [
    'a component with a list',
    'src/Lista.tsx',
    "import { useEffect, useState } from 'react';\nexport function Lista({ kategoria }: { kategoria: string }) {\n  const [produkty, setProdukty] = useState<{ id: number; tytul: string }[]>([]);\n  useEffect(() => {\n    fetch(`/api/produkty?kategoria=${kategoria}`).then((r) => r.json()).then(setProdukty);\n  }, [kategoria]);\n  return (\n    <ul>\n      {produkty.map((p) => (\n        <li key={p.id}><a href={`/produkt/${p.id}`}>{p.tytul}</a></li>\n      ))}\n    </ul>\n  );\n}\n",
  ],
  [
    'a webhook of a parcel',
    'src/webhook.ts',
    "import type { Request, Response } from 'express';\nexport function paczka(req: Request, res: Response): void {\n  const { numer, stan } = req.body as { numer: string; stan: string };\n  console.log('paczka', numer, stan);\n  res.sendStatus(204);\n}\n",
  ],
  [
    'a version in the log',
    'src/wersja.js',
    "const { version } = require('../package.json');\nconsole.log('wersja', version, 'środowisko', process.env.NODE_ENV);\n",
  ],
  [
    'a hook of WooCommerce',
    'stan.php',
    "<?php\nadd_action('woocommerce_low_stock', function ($product) {\n    error_log('Mały stan: ' . $product->get_sku() . ' ' . $product->get_stock_quantity());\n});\n",
  ],
  [
    'rates from a bank',
    'kursy.php',
    "<?php\nfunction kurs(string $waluta): float {\n    $tresc = file_get_contents('https://api.nbp.pl/api/exchangerates/rates/a/' . $waluta);\n    $dane = json_decode($tresc, true);\n    if ($dane === null) {\n        error_log('brak kursu dla ' . $waluta);\n        return 0.0;\n    }\n    return (float) $dane['rates'][0]['mid'];\n}\n",
  ],
  [
    'a job of Laravel',
    'app/Jobs/Stany.php',
    "<?php\nnamespace App\\Jobs;\nuse Illuminate\\Support\\Facades\\Http;\nuse Illuminate\\Support\\Facades\\Log;\nclass Stany {\n    public function __construct(private string $magazyn) {}\n    public function handle(): void {\n        $odp = Http::get(config('magazyn.url'), ['magazyn' => $this->magazyn]);\n        Log::info('stany pobrane', ['magazyn' => $this->magazyn, 'kod' => $odp->status()]);\n    }\n}\n",
  ],
  [
    'an error in PHP',
    'zapis.php',
    "<?php\ntry {\n    $pdo->exec('UPDATE stany SET ilosc = ilosc - 1 WHERE sku = 7');\n} catch (PDOException $e) {\n    error_log($e->getMessage() . ' w ' . $e->getFile() . ':' . $e->getLine());\n}\n",
  ],
  [
    'a template of a product',
    'resources/views/produkt.blade.php',
    '<h1>{{ $produkt->tytul }}</h1>\n<img src="{{ $produkt->zdjecie }}" alt="{{ $produkt->tytul }}">\n<form method="post" action="/koszyk"><input type="hidden" name="sku" value="{{ $produkt->sku }}"></form>\n',
  ],
  [
    'a component of Vue',
    'src/Produkt.vue',
    '<template>\n  <img :src="\'https://cdn.example.net/zdjecia/\' + produkt.sku + \'.jpg\'" :alt="produkt.tytul">\n</template>\n<script setup lang="ts">\ndefineProps<{ produkt: { sku: string; tytul: string } }>();\n</script>\n',
  ],
  [
    'a feature flag',
    'src/flagi.ts',
    "const FLAGI = { nowyKoszyk: false, wyprzedaz: true } as const;\nexport function flaga(klucz: keyof typeof FLAGI): boolean {\n  const wynik = FLAGI[klucz];\n  console.debug('flaga', klucz, wynik);\n  return wynik;\n}\n",
  ],
  [
    'a queue',
    'src/kolejka.js',
    "const zadania = [];\nexports.dodaj = (typ, id) => {\n  zadania.push({ typ, id });\n  console.log('w kolejce', zadania.length, 'ostatnie', typ, id);\n};\n",
  ],
  [
    'a socket with prices',
    'src/ceny-na-zywo.ts',
    "const gniazdo = new WebSocket('wss://ceny.example.net/strumien');\ngniazdo.addEventListener('open', () => gniazdo.send(JSON.stringify({ akcja: 'subskrybuj', kanal: 'ceny' })));\nexport const zmien = (kanal: string): void => gniazdo.send(JSON.stringify({ akcja: 'zmien', kanal }));\n",
  ],
];

/** Connections that the settings do not describe, and no person in them. */
const CONNECTIONS: [name: string, file: string, text: string][] = [
  [
    'stock from a warehouse',
    'src/stany.ts',
    'export async function stan(sku: string): Promise<number> {\n  const res = await fetch(`${process.env.MAGAZYN_URL}/stany/${sku}`);\n  const { ilosc } = (await res.json()) as { ilosc: number };\n  return ilosc;\n}\n',
  ],
  [
    'rates of a currency',
    'src/kursy.ts',
    "import axios from 'axios';\nexport const kurs = async (waluta: string) =>\n  (await axios.get(`https://kursy.example.net/a/${waluta}`)).data.kurs;\n",
  ],
  [
    'is the service alive',
    'src/zdrowie.js',
    "const https = require('https');\nmodule.exports = () => new Promise((ok, zle) => {\n  https.get(process.env.PLATNOSCI_URL + '/health', (res) => ok(res.statusCode === 200)).on('error', zle);\n});\n",
  ],
  [
    'the map of the site for a search engine',
    'src/mapa.ts',
    "import got from 'got';\nconst WYSZUKIWARKA_URL = process.env.WYSZUKIWARKA_URL ?? '';\nexport const zglos = () => got.post(WYSZUKIWARKA_URL, { json: { mapa: 'https://sklep.example/sitemap.xml' } });\n",
  ],
  [
    'a new price for a comparison site',
    'src/porownywarka.ts',
    "interface Produkt { sku: string; cena: number; dostepny: boolean }\nexport async function wyslij(p: Produkt): Promise<void> {\n  await fetch(process.env.POROWNYWARKA_URL!, {\n    method: 'POST',\n    headers: { 'content-type': 'application/json' },\n    body: JSON.stringify({ sku: p.sku, cena: p.cena, dostepny: p.dostepny }),\n  });\n}\n",
  ],
  [
    'cache of a network of servers',
    'src/cache.ts',
    "export const wyczysc = (sciezki: string[]) =>\n  fetch(`https://cdn.example.net/strefy/${process.env.STREFA}/purge`, {\n    method: 'POST',\n    headers: { authorization: `Bearer ${process.env.CDN_TOKEN}` },\n    body: JSON.stringify({ files: sciezki }),\n  });\n",
  ],
  [
    'a file for the browser',
    'src/pobierz.js',
    "export function pobierz(plik) {\n  const x = new XMLHttpRequest();\n  x.open('GET', 'https://pliki.example.net/' + plik);\n  x.responseType = 'blob';\n  x.send();\n}\n",
  ],
  [
    'a message that a deployment ended',
    'src/wdrozenie.ts',
    "export const powiadom = (wersja: string) =>\n  fetch(process.env.CZAT_WEBHOOK!, { method: 'POST', body: JSON.stringify({ text: `Wdrożono ${wersja}` }) });\n",
  ],
];

/** The headline of `pr` for one change with all of the files, each in a folder of its own. */
async function throughPr(
  files: readonly (readonly [string, string, string])[],
  rules?: string,
): Promise<ChangeReview> {
  const dir = mkdtempSync(join(tmpdir(), 'stonekeep-quiet-pr-'));
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=A', '-c', 'user.email=a@example.com', ...args], {
      cwd: dir,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  const put = (file: string, text: string): void => {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), text);
  };
  const run = async (...args: string[]): Promise<string> => {
    let [out, err] = ['', ''];
    const io = { stdout: (t: string) => (out += t), stderr: (t: string) => (err += t) };
    await main(args, { ...io, env: {}, cwd: dir });
    if (out === '') throw new Error(err);
    return out;
  };
  const commit = (): void => {
    git('add', '-A');
    git('commit', '-q', '--no-verify', '-m', 'x');
  };
  try {
    git('init', '-q', '-b', 'main');
    git('config', 'core.autocrlf', 'false');
    put('db/1.sql', 'CREATE TABLE users (id int, email text, telefon text);\n');
    put(
      'stonekeep.config.json',
      JSON.stringify({
        flows: {
          models: { User: 'users' },
          targets: { KURIER_URL: { name: 'kurier', kind: 'external_service' } },
        },
      }),
    );
    if (rules !== undefined) put('stonekeep.change-policy.yaml', rules);
    commit();
    await run('scan');
    commit();
    git('switch', '-q', '-c', 'zmiana');
    files.forEach(([, file, text], n) => put(`m${n}/${file}`, text));
    commit();
    return JSON.parse(await run('pr', '--base', 'main', '--format', 'json')) as ChangeReview;
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  }
}
/** Everything that puts a file into the headline. */
const loudIn = (r: ChangeReview): string[] => [
  ...r.gaps,
  ...r.items
    .filter((i) => i.decision !== 'show')
    .map((i) => `${i.kind} ${i.location?.file} ${i.fieldId}`),
  ...r.openValues.map((x) => `${x.file}:${x.lines.join()}`),
];

describe('through pr', () => {
  it('ordinary files change no headline, and a connection without a person is a quiet line', async () => {
    const r = await throughPr([...ORDINARY, ...CONNECTIONS]);
    expect(loudIn(r)).toEqual([]);
    const named = r.items.filter((i) => i.kind === 'unknown-recipient');
    expect(named.length).toBeGreaterThanOrEqual(CONNECTIONS.length);
    expect(named.every((i) => i.isPlain === true)).toBe(true);
  }, 60_000);

  const USER = 'interface User { email: string; telefon: string }\n';
  const DATA: [name: string, file: string, text: string][] = [
    [
      'a field',
      'a.ts',
      `${USER}export const f = (u: User) => fetch(process.env.NOWY_URL!, { method: 'POST', body: u.telefon });\n`,
    ],
    [
      'a field that is sent later in the function',
      'a.ts',
      `${USER}export function f(u: User) {\n  const x = new XMLHttpRequest();\n  x.open('POST', process.env.NOWY_URL!);\n  x.send(u.telefon);\n}\n`,
    ],
    [
      'a value that nobody knows',
      'a.ts',
      "export const f = (dane: any) => fetch(process.env.NOWY_URL!, { method: 'POST', body: JSON.stringify(dane) });\n",
    ],
    [
      'a whole form',
      'a.ts',
      "export const f = (form: HTMLFormElement) => fetch('https://nowy.example.net/x', { method: 'POST', body: new FormData(form) });\n",
    ],
  ];
  it('the same connection with data, or with what nobody knows, stays a question', async () => {
    const r = await throughPr(DATA);
    const loud = loudIn(r).join('\n');
    expect(DATA.filter((_, n) => !loud.includes(`m${n}/a.ts`)).map(([name]) => name)).toEqual([]);
    expect(r.decision).toBe('review');
  }, 60_000);

  it('a client who wants a question about each connection gets it', async () => {
    const rules =
      "version: 1\nrevision: '1'\nproject: sklep\ndecisions:\n  unknown-recipient: wymagaj przeglądu\n";
    const r = await throughPr(CONNECTIONS.slice(0, 2), rules);
    expect(loudIn(r)).toHaveLength(2);
  }, 60_000);
});

describe('ordinary files', () => {
  it('keep the headline calm: at most one of twenty speaks', async () => {
    const loud: string[] = [];
    for (const [name, file, text] of ORDINARY) {
      const r = await analyse(file, text);
      if (r.asked > 0 || r.named.length > 0) loud.push(`${name}: ${r.named.join()} ${r.asked}`);
    }
    expect(ORDINARY.length).toBeGreaterThanOrEqual(25);
    expect(loud).toEqual([]);
  });
});
