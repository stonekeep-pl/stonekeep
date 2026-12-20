// Independent check of demo.mjs, written from the contract of the demo and the shape of wynik.json.
// Run: node --test examples/sklep-wisla/demo.test.mjs   (needs pnpm install && pnpm build first)
// Two real runs are shared between the tests: A under a network block, B plain.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { Buffer } from 'node:buffer';
import net from 'node:net';
import { performance } from 'node:perf_hooks';
import { tmpdir } from 'node:os';
import * as nodeModule from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { clearInterval, clearTimeout, setInterval, setTimeout } from 'node:timers';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  USUWANE,
  liscie,
  normalizujFolder,
  normalizujModel,
  normalizujTekst,
  porownaj,
  szukajWartosci,
  wypiszPliki,
  zrodlaZFolderu,
} from './normalizuj.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '../..');
// SKLEP_DEMO exists only to test this test against a stand-in; by default the real demo runs.
const DEMO = process.env.SKLEP_DEMO ? resolve(process.env.SKLEP_DEMO) : join(HERE, 'demo.mjs');
const PROJEKT = process.env.SKLEP_PROJEKT
  ? resolve(process.env.SKLEP_PROJEKT)
  : join(HERE, 'projekt');
const WARTOSCI = join(PROJEKT, 'dane', 'wartosci.json');
const KROKI = [
  'pr-pesel',
  'blokada',
  'poprawka',
  'plan-usuniecia',
  'retencja',
  'wykonanie',
  'raport',
];
const TABELE = ['users', 'orders', 'invoices', 'newsletter'];
const RUN_TIMEOUT_MS = 240_000;

const PRELOAD = `
import net from 'node:net';
import dns from 'node:dns';
import { appendFileSync } from 'node:fs';
const log = (o) => appendFileSync(__LOG__, JSON.stringify(o) + '\\n');
const loop = (h) => h === undefined || h === null || h === '' || h === 'localhost' || h === '::1' || h === '::' || h === '0.0.0.0' || /^127\\./.test(h) || h === '::ffff:127.0.0.1';
log({ t: 'start', pid: process.pid });
process.on('exit', () => log({ t: 'exit', pid: process.pid }));
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  let a = args[0];
  let host;
  if (Array.isArray(a)) a = a[0];
  if (a && typeof a === 'object') host = a.path ? undefined : (a.host ?? 'localhost');
  else if (typeof a === 'number' || (typeof a === 'string' && /^\\d+$/.test(a))) host = typeof args[1] === 'string' ? args[1] : 'localhost';
  else host = undefined;
  if (!loop(host)) {
    log({ t: 'deny', what: 'connect', host });
    const err = Object.assign(new Error('network blocked by test: ' + host), { code: 'ECONNREFUSED' });
    process.nextTick(() => this.destroy(err));
    return this;
  }
  return connect.apply(this, args);
};
const listen = net.Server.prototype.listen;
net.Server.prototype.listen = function (...args) {
  this.once('listening', () => { const ad = this.address(); if (ad && ad.port) log({ t: 'listen', port: ad.port, pid: process.pid }); });
  return listen.apply(this, args);
};
const lookup = dns.lookup;
dns.lookup = function (host, ...rest) {
  if (loop(host)) return lookup.call(this, host, ...rest);
  log({ t: 'deny', what: 'dns', host });
  const cb = rest.at(-1);
  const err = Object.assign(new Error('DNS blocked by test: ' + host), { code: 'ENOTFOUND' });
  if (typeof cb === 'function') process.nextTick(cb, err);
  return {};
};
const plookup = dns.promises.lookup;
dns.promises.lookup = async (host, ...rest) => {
  if (loop(host)) return plookup(host, ...rest);
  log({ t: 'deny', what: 'dns', host });
  throw Object.assign(new Error('DNS blocked by test: ' + host), { code: 'ENOTFOUND' });
};
for (const name of ['resolve', 'resolve4', 'resolve6', 'resolveAny']) {
  dns[name] = (host, ...rest) => {
    log({ t: 'deny', what: 'dns', host });
    const cb = rest.at(-1);
    if (typeof cb === 'function') process.nextTick(cb, Object.assign(new Error('DNS blocked by test'), { code: 'ENOTFOUND' }));
  };
}
`;

let tmpBase;
let wartosci = [];
const runs = {};

function closedPort() {
  return new Promise((ok, fail) => {
    const s = net.createServer();
    s.once('error', fail);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => ok(port));
    });
  });
}

/** Runs the demo as a child process, capturing output; times out and kills only that child. */
async function uruchom(
  args,
  { blokada = false, cwd = REPO, dodatkowe = [], srodowisko = {}, naStart } = {},
) {
  const prywatny = mkdtempSync(join(tmpBase, 'tmp-'));
  const log = join(
    prywatny,
    '..',
    `log-${Date.now()}-${Math.random().toString(36).slice(2)}.jsonl`,
  );
  writeFileSync(log, '');
  const proxy = /^(https?|no)_proxy$/i;
  const env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !proxy.test(k))),
    TEMP: prywatny,
    TMP: prywatny,
    TMPDIR: prywatny,
  };
  const preload = join(prywatny, '..', `blokada-sieci-${Math.random().toString(36).slice(2)}.mjs`);
  writeFileSync(preload, PRELOAD.replace('__LOG__', JSON.stringify(log)));
  const wszystkie = [preload];
  dodatkowe.forEach((tekst, i) => {
    const plik = join(prywatny, '..', `dodatek-${i}-${Math.random().toString(36).slice(2)}.mjs`);
    writeFileSync(plik, tekst.replace('__LOG__', JSON.stringify(log)));
    wszystkie.push(plik);
  });
  Object.assign(env, srodowisko);
  const opcje = wszystkie.map((f) => `--import ${pathToFileURL(f).href}`).join(' ');
  env.NODE_OPTIONS = `${process.env.NODE_OPTIONS ?? ''} ${opcje}`.trim();
  if (blokada) {
    const zamkniety = `http://127.0.0.1:${await closedPort()}`;
    env.HTTP_PROXY = env.HTTPS_PROXY = env.http_proxy = env.https_proxy = zamkniety;
  }
  const t0 = performance.now();
  const dziecko = spawn(process.execPath, [DEMO, ...args], { cwd, env, windowsHide: true });
  naStart?.(dziecko, log);
  let stdout = '';
  let stderr = '';
  dziecko.stdout.on('data', (d) => (stdout += d));
  dziecko.stderr.on('data', (d) => (stderr += d));
  const kod = await new Promise((ok) => {
    const timer = setTimeout(() => {
      dziecko.kill();
      stderr += '\n[test] timeout';
    }, RUN_TIMEOUT_MS);
    dziecko.on('close', (c) => {
      clearTimeout(timer);
      ok(c ?? -1);
    });
  });
  const zdarzenia = readFileSync(log, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l));
  return { kod, stdout, stderr, prywatny, zdarzenia, ms: Math.round(performance.now() - t0) };
}

const zyje = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const czekaj = (ms) => new Promise((ok) => setTimeout(ok, ms));
/**
 * Processes that started and did not report their own end. A number alone proves nothing: Windows soon gives the
 * number of a finished process to another program. Who was killed cannot report, so those are looked up.
 */
const bezKonca = ({ zdarzenia }) => {
  const ile = (t, pid) => zdarzenia.filter((z) => z.t === t && z.pid === pid).length;
  const pidy = new Set(zdarzenia.filter((z) => z.t === 'start').map((z) => z.pid));
  return [...pidy].filter((pid) => ile('start', pid) > ile('exit', pid));
};
/** The demo has started its second command: it is in the middle of its work, on a fast and on a slow computer. */
const wTrakcie = (log) => readFileSync(log, 'utf8').split('"start"').length > 3;
const polacz = (port) =>
  new Promise((ok) => {
    const s = net.connect({ port, host: '127.0.0.1' });
    s.setTimeout(1500);
    s.once('connect', () => (s.destroy(), ok(true)));
    s.once('error', () => ok(false));
    s.once('timeout', () => (s.destroy(), ok(false)));
  });

const wczytaj = (out) => JSON.parse(readFileSync(join(out, 'wynik.json'), 'utf8'));
const diag = (t) => process.stderr.write(`${t}\n`);
const liczbyTekstu = (v) => JSON.stringify(v);

before(async () => {
  tmpBase = mkdtempSync(join(tmpdir(), 'sklep test ą '));
  if (existsSync(WARTOSCI)) {
    wartosci = [...new Set(liscie(JSON.parse(readFileSync(WARTOSCI, 'utf8'))))].filter(
      (s) => s.trim().length >= 4,
    );
  }
  for (const [nazwa, blokada] of [
    ['A', true],
    ['B', false],
  ]) {
    const out = join(tmpBase, `wyniki ż ${nazwa}`, 'folder ół');
    runs[nazwa] = { out, ...(await uruchom(['--out', out], { blokada })) };
  }
});

after(() => {
  if (tmpBase) rmSync(tmpBase, { recursive: true, force: true, maxRetries: 3 });
});

describe('both clean runs', () => {
  test('exit 0 and write the result in a folder with spaces and Polish letters', () => {
    for (const r of [runs.A, runs.B]) {
      assert.equal(r.kod, 0, `exit ${r.kod}\n${r.stderr}`);
      assert.ok(existsSync(join(r.out, 'wynik.json')), 'wynik.json');
      assert.ok(existsSync(join(r.out, 'index.html')), 'index.html');
    }
  });

  test('time to first result is reported and below the run total', () => {
    for (const r of [runs.A, runs.B]) {
      const { czasy } = wczytaj(r.out);
      assert.ok(czasy.pierwszyWynikMs > 0 && czasy.pierwszyWynikMs < czasy.razemMs);
      diag(
        `# run ${r === runs.A ? 'A' : 'B'}: first result ${czasy.pierwszyWynikMs} ms, total ${czasy.razemMs} ms, process ${r.ms} ms`,
      );
    }
  });
});

describe('1. repeatability under normalisation', () => {
  test('lists what normalisation removes', () => {
    diag('# normalisation removes only:');
    for (const u of USUWANE) diag(`#  - ${u.id}: ${u.opis}`);
    assert.ok(USUWANE.length > 0);
  });

  test('two runs from a clean state are equal after normalisation', () => {
    const a = normalizujFolder(runs.A.out);
    const b = normalizujFolder(runs.B.out);
    assert.ok(a.size >= 3, `only ${a.size} files`);
    assert.deepEqual(porownaj(a, b), []);
  });

  test('the two runs really are different runs (raw output differs somewhere)', () => {
    const surowe = (out) =>
      wypiszPliki(out)
        .map((f) => readFileSync(f.pelna, 'utf8').split(out).join('<OUT>'))
        .join('\n');
    assert.notEqual(
      surowe(runs.A.out),
      surowe(runs.B.out),
      'identical raw output means nothing was normalised',
    );
  });

  test('comparison fails when a meaningful value changes in a copy', () => {
    const kopia = join(tmpBase, 'kopia-A');
    cpSync(runs.A.out, kopia, { recursive: true });
    const zrodlo = [{ path: runs.A.out, etykieta: '<OUT>' }];
    const wzorzec = normalizujFolder(runs.B.out);
    assert.deepEqual(porownaj(normalizujFolder(kopia, zrodlo), wzorzec), []);
    const m = wczytaj(kopia);
    m.klient2.wiersze[0].po = m.klient2.wiersze[0].po.replace(/.$/, (c) => (c === '0' ? '1' : '0'));
    writeFileSync(join(kopia, 'wynik.json'), JSON.stringify(m));
    assert.notEqual(
      porownaj(normalizujFolder(kopia, zrodlo), wzorzec).length,
      0,
      'row hash change not detected',
    );
    // and a change in a report file, a removed file
    const htmls = wypiszPliki(kopia).filter((f) => f.wzgledna.endsWith('.html'));
    assert.ok(htmls.length > 0);
    writeFileSync(
      htmls[0].pelna,
      readFileSync(htmls[0].pelna, 'utf8').replace('SYMULACJA', 'PRODUKCJA'),
    );
    assert.ok(
      porownaj(normalizujFolder(kopia, zrodlo), wzorzec).some((r) => r.includes(htmls[0].wzgledna)),
    );
    rmSync(htmls[htmls.length - 1].pelna);
    assert.ok(
      porownaj(normalizujFolder(kopia, zrodlo), wzorzec).some((r) =>
        r.startsWith('only in second'),
      ),
    );
  });

  test('changing any single number, string or flag outside the removed keys is detected', () => {
    const model = wczytaj(runs.A.out);
    const wzorzec = normalizujModel(wczytaj(runs.B.out));
    assert.deepEqual(normalizujModel(model), wzorzec);
    let zmian = 0;
    const wedruj = (v, sciezka) => {
      if (sciezka[0] === 'czasy') return;
      if (v && typeof v === 'object') {
        for (const k of Object.keys(v)) {
          const stary = v[k];
          if (typeof stary === 'number') v[k] = stary + 1;
          else if (typeof stary === 'string') v[k] = `${stary}X`;
          else if (typeof stary === 'boolean') v[k] = !stary;
          if (v[k] !== stary) {
            zmian++;
            assert.notDeepEqual(
              normalizujModel(model),
              wzorzec,
              `change at ${[...sciezka, k].join('.')} not detected`,
            );
            v[k] = stary;
          } else wedruj(stary, [...sciezka, k]);
        }
      }
    };
    wedruj(model, []);
    assert.ok(zmian > 20, `only ${zmian} leaves exercised`);
    assert.deepEqual(normalizujModel(model), wzorzec);
  });
});

describe('2. customer 2 is untouched', () => {
  for (const nazwa of ['A', 'B']) {
    test(`run ${nazwa}: snapshot per row is identical before and after, covers all four tables`, () => {
      const { klient2 } = wczytaj(runs[nazwa].out);
      assert.equal(klient2.bezZmian, true);
      assert.ok(Array.isArray(klient2.wiersze) && klient2.wiersze.length > 0, 'empty snapshot');
      const wId = new Set(klient2.wiersze.map((w) => w.tabela));
      for (const t of TABELE) assert.ok(wId.has(t), `table ${t} missing from the snapshot`);
      for (const w of klient2.wiersze) {
        assert.match(w.przed, /^[0-9a-f]{16,}$/, 'przed must be a hash');
        assert.match(w.po, /^[0-9a-f]{16,}$/, 'po must be a hash');
        assert.equal(w.po, w.przed, `customer 2 changed in ${w.tabela}`);
      }
      assert.equal(klient2.tokenZostal, true, 'card token of customer 2 must stay in the stub');
    });
  }
});

describe('3. no personal value in any output', () => {
  const zrodla = (r) =>
    zrodlaZFolderu(r.out, [
      { nazwa: 'stdout', tekst: r.stdout },
      { nazwa: 'stderr', tekst: r.stderr },
    ]);

  test('wartosci.json exists and holds enough values', () => {
    assert.ok(existsSync(WARTOSCI), `missing ${WARTOSCI}`);
    assert.ok(wartosci.length >= 10, `only ${wartosci.length} usable values`);
  });

  test('the search finds a planted value in every encoding (and case)', () => {
    const probka = wartosci.find((w) => w.includes('&')) ?? wartosci[0];
    const wariant = {
      tekst: probka,
      wielkie: probka.toUpperCase(),
      html: probka.replace(/&/g, '&amp;').replace(/'/g, '&#39;'),
      numeryczny: [...probka]
        .map((c) => (c.codePointAt(0) > 127 ? `&#${c.codePointAt(0)};` : c))
        .join(''),
      url: encodeURIComponent(probka),
      base64: Buffer.from(`xx${probka}yy`).toString('base64'),
      base64url: Buffer.from(probka).toString('base64url'),
      jsonUnicode: JSON.stringify(probka).replace(
        /[^\p{ASCII}]/gu,
        (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`,
      ),
    };
    for (const [nazwa, tekst] of Object.entries(wariant)) {
      if (nazwa === 'html' && !/[&']/.test(probka)) continue;
      if (nazwa === 'numeryczny' && !/[^\p{ASCII}]/u.test(probka)) continue;
      const trafienia = szukajWartosci([{ nazwa: 'wstawka', tekst: `<p>${tekst}</p>` }], [probka]);
      assert.ok(trafienia.length > 0, `planted ${nazwa} variant not found`);
    }
    // planted in a copy of a real output file
    const kopia = join(tmpBase, 'kopia-PII');
    cpSync(runs.A.out, kopia, { recursive: true });
    const plik = wypiszPliki(kopia).find((f) => f.wzgledna.endsWith('.html'));
    writeFileSync(
      plik.pelna,
      `${readFileSync(plik.pelna, 'utf8')}\n<!-- ${encodeURIComponent(probka)} -->`,
    );
    assert.ok(
      szukajWartosci(zrodlaZFolderu(kopia), [probka]).length > 0,
      'planted value in a copy not found',
    );
    // and unrelated text is not a hit
    assert.equal(
      szukajWartosci([{ nazwa: 'x', tekst: 'Sklep Wisła, SYMULACJA' }], [probka]).length,
      0,
    );
  });

  for (const nazwa of ['A', 'B']) {
    test(`run ${nazwa}: no value of either customer in files, paths, stdout or stderr`, () => {
      assert.ok(wartosci.length > 0, 'no values to search for');
      const trafienia = szukajWartosci(zrodla(runs[nazwa]), wartosci);
      // never print the value, only where and in which encoding
      assert.deepEqual(
        trafienia.map((t) => `${t.zrodlo} [value #${t.wartoscNr}, ${t.rodzaj}]`),
        [],
      );
    });
  }
});

describe('4. every step really ran', () => {
  for (const nazwa of ['A', 'B']) {
    test(`run ${nazwa}: steps, exit codes, dry run, open report, simulation marks`, () => {
      const r = runs[nazwa];
      const m = wczytaj(r.out);
      assert.equal(m.symulacja, true);
      assert.deepEqual(
        m.kroki.map((k) => k.id),
        KROKI,
      );
      const krok = Object.fromEntries(m.kroki.map((k) => [k.id, k]));
      for (const k of m.kroki) {
        assert.ok(
          k.tytul && k.polecenie && typeof k.wynik === 'string' && k.wynik.length > 10,
          `step ${k.id} is empty`,
        );
        assert.ok(Number.isInteger(k.kod));
      }
      assert.equal(krok.blokada.kod, 1, 'the blocked check must exit 1');
      assert.equal(krok.poprawka.kod, 0, 'the corrected check must exit 0');
      assert.match(krok.blokada.polecenie, /check/);
      assert.match(krok.poprawka.polecenie, /check/);
      assert.match(krok['plan-usuniecia'].polecenie, /delete/);
      assert.doesNotMatch(
        krok['plan-usuniecia'].polecenie,
        /--apply|--execute|--yes|--force/,
        'plan must be a dry run',
      );
      assert.match(krok['plan-usuniecia'].wynik, /na sucho/i);
      assert.match(krok.wykonanie.polecenie, /--apply/);
      assert.equal(krok.wykonanie.kod, 0);
      for (const id of ['pr-pesel', 'retencja', 'raport']) assert.equal(krok[id].kod, 0, id);
      // the report is not closed and the Przelewy24 step is open
      assert.ok(typeof m.raport.stan === 'string' && m.raport.stan.length > 0);
      assert.doesNotMatch(m.raport.stan, /^closed/, 'report must not be closed');
      assert.ok(
        Array.isArray(m.raport.otwarteZadania) && m.raport.otwarteZadania.length > 0,
        'no open tasks',
      );
      assert.ok(
        m.raport.otwarteZadania.some((z) => /przelewy24|p24/i.test(`${z.text} ${z.owner}`)),
        'manual Przelewy24 step not listed',
      );
      assert.ok(m.przelewy24, 'przelewy24 state missing');
      assert.doesNotMatch(String(m.przelewy24), /completed|deleted|done/i);
      assert.equal(m.raport.folder, 'raport');
      assert.match(m.raport.sumaManifestu, /^[0-9a-f]{64}$/);
      assert.ok(
        existsSync(join(r.out, m.raport.folder)) &&
          readdirSync(join(r.out, m.raport.folder)).length > 0,
      );
      assert.equal(m.nieoczekiwaneZapytania, 0);
      // SYMULACJA in every html file
      const htmls = wypiszPliki(r.out).filter((f) => /\.html?$/i.test(f.wzgledna));
      assert.ok(htmls.some((f) => f.wzgledna === 'index.html'));
      for (const f of htmls)
        assert.ok(
          readFileSync(f.pelna, 'utf8').includes('SYMULACJA'),
          `no SYMULACJA in ${f.wzgledna}`,
        );
    });
  }

  test('step texts reach stdout in order', () => {
    const m = wczytaj(runs.A.out);
    let poz = -1;
    for (const k of m.kroki) {
      const i = runs.A.stdout.indexOf(k.tytul, poz + 1);
      assert.ok(i > poz, `step ${k.id} not in stdout in order`);
      poz = i;
    }
  });
});

describe('5. environment and cleanliness', () => {
  test('run A made no non-loopback connection or DNS lookup, even with a closed proxy set', () => {
    assert.deepEqual(
      runs.A.zdarzenia.filter((z) => z.t === 'deny'),
      [],
    );
    assert.ok(
      runs.A.zdarzenia.some((z) => z.t === 'start'),
      'preload did not load; the network block was not in force',
    );
  });

  test('no processes, ports or temporary files are left behind', async () => {
    for (const r of [runs.A, runs.B]) {
      await czekaj(500);
      const pidy = [...new Set(r.zdarzenia.filter((z) => z.t === 'start').map((z) => z.pid))];
      for (let i = 0; i < 10 && pidy.some(zyje); i++) await czekaj(300);
      assert.deepEqual(pidy.filter(zyje), [], 'process still alive');
      const porty = [...new Set(r.zdarzenia.filter((z) => z.t === 'listen').map((z) => z.port))];
      assert.ok(porty.length > 0, 'demo opened no local port (PGlite socket expected)');
      for (const p of porty) assert.equal(await polacz(p), false, `port ${p} still open`);
      assert.deepEqual(readdirSync(r.prywatny), [], 'temporary files left in TMP');
      // only the result folder lives next to the result
      assert.deepEqual(readdirSync(dirname(r.out)), [r.out.split(/[\\/]/).pop()]);
    }
  });

  test('a non-empty output folder is refused and left unchanged', async () => {
    const out = join(tmpBase, 'zajęty folder ś');
    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, 'moje.txt'), 'nie ruszać');
    const migawka = () =>
      wypiszPliki(out).map(
        (f) => `${f.wzgledna}:${statSync(f.pelna).size}:${readFileSync(f.pelna, 'utf8')}`,
      );
    const przed = migawka();
    const r = await uruchom(['--out', out]);
    assert.notEqual(r.kod, 0);
    assert.deepEqual(migawka(), przed);
    assert.deepEqual(readdirSync(out), ['moje.txt']);
    assert.deepEqual(
      readdirSync(tmpBase).filter((n) => n.startsWith('.sklep-wisla-')),
      [],
    );
    assert.deepEqual(readdirSync(r.prywatny), []);
  });
});

/** Runs the demo on a damaged copy of the project; the demo must refuse to tell its story. */
async function zepsuty(nazwa, psuj, { kod = 1, tresc, opcje = {} } = {}) {
  const projekt = join(tmpBase, `projekt ${nazwa}`);
  cpSync(PROJEKT, projekt, { recursive: true });
  psuj(projekt);
  const out = join(tmpBase, `wyniki-${nazwa}`, 'wynik');
  const r = await uruchom(['--out', out, '--projekt', projekt], opcje);
  assert.notEqual(r.kod, 0, 'a broken project must not exit 0');
  assert.equal(r.kod, kod, `exit code\n${r.stderr}`);
  assert.match(r.stderr, /Symulacja nie doszła do końca/);
  if (tresc) assert.match(r.stderr, tresc, 'the demo failed for another reason than expected');
  assert.ok(!existsSync(out) || readdirSync(out).length === 0, 'a result folder exists');
  const rodzenstwo = existsSync(dirname(out)) ? readdirSync(dirname(out)) : [];
  assert.deepEqual(
    rodzenstwo.filter((n) => n.startsWith('.sklep-wisla-')),
    [],
    'staging folder left behind',
  );
  assert.deepEqual(readdirSync(r.prywatny), [], 'temporary files left in TMP');
  for (const pid of bezKonca(r)) {
    for (let i = 0; i < 10 && zyje(pid); i++) await czekaj(300);
    assert.equal(zyje(pid), false, 'process left behind');
  }
  return r;
}

const edytuj = (plik, fn) => (p) => {
  const sciezka = join(p, plik);
  const przed = readFileSync(sciezka, 'utf8');
  const po = fn(przed);
  assert.notEqual(po, przed, `the damage to ${plik} changed nothing`);
  writeFileSync(sciezka, po);
};
const NIEZGODNE = /przebieg nie zgadza się z opowieścią/;

describe('6. a failing step', () => {
  test('missing migration: exit non-zero, no result', () =>
    zepsuty('bez migracji', (p) => rmSync(join(p, 'migracje'), { recursive: true, force: true })));

  test('broken seed: exit non-zero, no result', () =>
    zepsuty('zly seed', (p) => writeFileSync(join(p, 'dane', 'seed.sql'), 'NIE JEST SQL;\n')));
});

describe('7. the demo refuses a story the run does not support', () => {
  test('PayU removed from the connector file', () =>
    zepsuty(
      'bez payu',
      edytuj('stonekeep.connector.yaml', (t) =>
        t.replace(/ {2}- type: payu[\s\S]*?(?= {2}- type: przelewy24)/, ''),
      ),
      { tresc: NIEZGODNE },
    ));

  test('a trigger that silently refuses to delete the user', () =>
    zepsuty(
      'trigger',
      edytuj(
        join('migracje', '001_start.sql'),
        (t) =>
          `${t}\nCREATE FUNCTION blokuj() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NULL; END $$;\nCREATE TRIGGER t_blokuj BEFORE DELETE ON users FOR EACH ROW EXECUTE FUNCTION blokuj();\n`,
      ),
      // The deletion itself stops now, before the demo could find the user still there.
      { tresc: /Baza zachowała wiersze[^\n]*users[^\n]*wyzwalacz t_blokuj/ },
    ));

  test('policy without blocking', () =>
    zepsuty(
      'bez blocking',
      edytuj('stonekeep.policy.yaml', (t) => t.replace(/^blocking:.*$/m, 'blocking: []')),
      { tresc: /check --base main: kod 0|nie zgadza się z opowieścią/ },
    ));

  test('invoice retention rule removed', () =>
    zepsuty(
      'bez reguly faktury',
      edytuj(join('retencja', 'reguly.yaml'), (t) =>
        t.replace(/ {2}- id: FV-DOKUMENT[\s\S]*?(?=\n {2}- id: |$)/, ''),
      ),
      { tresc: /table_without_rules|nie zgadza się z opowieścią/ },
    ));

  const bezHakow =
    typeof nodeModule.registerHooks === 'function'
      ? false
      : 'module.registerHooks is missing in this version of Node';
  test(
    'PayU stub answers 204 but keeps the card token (module replaced through a hook)',
    {
      skip: bezHakow,
    },
    () => {
      const hak = `
import { registerHooks } from 'node:module';
registerHooks({
  load(url, context, nextLoad) {
    const r = nextLoad(url, context);
    if (!url.endsWith('/atrapy.mjs')) return r;
    const zrodlo = Buffer.from(r.source).toString('utf8');
    const po = zrodlo.replace(/tokens\\.set\\(\\s*customer,\\s*own\\.filter\\(\\(t\\) => t !== token\\)\\s*,?\\s*\\);/, '');
    if (po === zrodlo) throw new Error('test hook: the DELETE handler was not found in atrapy.mjs');
    return { ...r, source: po };
  },
});
`;
      return zepsuty('204 bez usuniecia', () => {}, {
        tresc: NIEZGODNE,
        opcje: { dodatkowe: [hak] },
      });
    },
  );

  test('clock moved to 2035 in the process and its children: the demo still passes', async () => {
    const zegar = `
const R = Date;
const przesuniecie = Date.UTC(2035, 5, 15, 12) - R.now();
globalThis.Date = class extends R {
  constructor(...a) { if (a.length === 0) super(R.now() + przesuniecie); else super(...a); }
  static now() { return R.now() + przesuniecie; }
};
`;
    const out = join(tmpBase, 'wyniki-2035', 'wynik');
    const r = await uruchom(['--out', out], { dodatkowe: [zegar] });
    assert.equal(r.kod, 0, r.stderr);
    const m = wczytaj(out);
    assert.equal(m.klient2.bezZmian, true);
    assert.deepEqual(
      m.kroki.map((k) => k.id),
      KROKI,
    );
  });
});

describe('8. interruption', () => {
  const sprzatnieto = async (r, out) => {
    assert.ok(!existsSync(out) || readdirSync(out).length === 0, 'a result folder exists');
    assert.deepEqual(
      existsSync(dirname(out))
        ? readdirSync(dirname(out)).filter((n) => n.startsWith('.sklep-wisla-'))
        : [],
      [],
      'staging folder left behind',
    );
    assert.deepEqual(readdirSync(r.prywatny), [], 'temporary files left in TMP');
    for (const pid of bezKonca(r)) {
      for (let i = 0; i < 15 && zyje(pid); i++) await czekaj(300);
      assert.equal(zyje(pid), false, 'process left behind');
    }
  };

  test('SIGINT handler (emitted by a timer in the demo process): exit 130, nothing left', async () => {
    const sygnal = `
import { readFileSync } from 'node:fs';
if (process.env.SKLEP_SIGINT && process.argv[1]?.endsWith('demo.mjs')) {
  const t = setInterval(() => {
    if (readFileSync(__LOG__, 'utf8').split('"start"').length <= 3) return;
    clearInterval(t);
    process.emit('SIGINT');
  }, 20).unref();
}
`;
    const out = join(tmpBase, 'wyniki-sigint', 'wynik');
    const r = await uruchom(['--out', out], {
      dodatkowe: [sygnal],
      srodowisko: { SKLEP_SIGINT: '1' },
    });
    assert.equal(r.kod, 130, r.stderr);
    assert.match(r.stderr, /Przerwano/);
    await sprzatnieto(r, out);
  });

  test(
    'real SIGINT to the process',
    {
      skip:
        process.platform === 'win32'
          ? 'process.kill does not deliver SIGINT on Windows; the handler is covered by the test above'
          : false,
    },
    async () => {
      const out = join(tmpBase, 'wyniki-sigint2', 'wynik');
      const r = await uruchom(['--out', out], {
        naStart: (d, log) => {
          const t = setInterval(() => {
            if (!wTrakcie(log)) return;
            clearInterval(t);
            d.kill('SIGINT');
          }, 20);
          d.on('close', () => clearInterval(t));
        },
      });
      assert.equal(r.kod, 130, r.stderr);
      await sprzatnieto(r, out);
    },
  );
});

describe('the network block itself', () => {
  test('a child process of a child is blocked and logged without any environment variable', async () => {
    const log = join(tmpBase, 'log-dziecko.jsonl');
    writeFileSync(log, '');
    const preload = join(tmpBase, 'blokada-dziecko.mjs');
    writeFileSync(preload, PRELOAD.replace('__LOG__', JSON.stringify(log)));
    const kod = `
      const net = require('node:net');
      const s = net.connect(80, '203.0.113.7');
      s.on('error', () => {});
      require('node:dns').lookup('example.org', () => {});
      setTimeout(() => {}, 300);`;
    const rodzic = `require('node:child_process').execFileSync(process.execPath, ['-e', ${JSON.stringify(kod)}], { env: { NODE_OPTIONS: process.env.NODE_OPTIONS, PATH: process.env.PATH, SystemRoot: process.env.SystemRoot } })`;
    const r = await new Promise((ok) => {
      const c = spawn(process.execPath, ['-e', rodzic], {
        env: { ...process.env, NODE_OPTIONS: `--import ${pathToFileURL(preload).href}` },
      });
      c.on('close', ok);
    });
    assert.equal(r, 0);
    const z = readFileSync(log, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l));
    assert.ok(z.filter((e) => e.t === 'start').length >= 2, 'preload not loaded in the child');
    assert.ok(z.some((e) => e.t === 'deny' && e.what === 'connect' && e.host === '203.0.113.7'));
    assert.ok(z.some((e) => e.t === 'deny' && e.what === 'dns' && e.host === 'example.org'));
  });
});

describe('normalizuj.mjs on its own', () => {
  test('removes only what it lists', () => {
    const ctx = { korzenie: [{ path: '/tmp/a b/ż', etykieta: '<OUT>' }] };
    const a = normalizujTekst(
      'ok 2026-12-15T10:00:01.123Z w 120 ms na 127.0.0.1:5555 w /tmp/a b/ż/x run-abcdef12',
      ctx,
    );
    const b = normalizujTekst(
      'ok 2027-01-01T11:11:11Z w 9 ms na 127.0.0.1:61000 w /tmp/a b/ż/x run-0123abcd',
      ctx,
    );
    assert.equal(a, b);
    assert.notEqual(
      normalizujTekst('liczba 3 wiersze', ctx),
      normalizujTekst('liczba 4 wiersze', ctx),
    );
    assert.notEqual(
      normalizujTekst('data 2026-12-15', ctx),
      normalizujTekst('data 2026-12-16', ctx),
    );
    assert.equal(
      liczbyTekstu(normalizujModel({ czasy: { a: 1 }, x: 1 })),
      '{"czasy":"<CZASY>","x":1}',
    );
  });
});
