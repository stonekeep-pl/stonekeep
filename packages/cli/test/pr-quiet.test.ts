/**
 * Files as a shop changes them every day, without any data of people. A check that speaks at each of them is
 * switched off, so the headline of `pr` may not change for them. They were written before the rule was.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { analysePaths, resolveConfig, scan } from '@stonekeep/core';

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
