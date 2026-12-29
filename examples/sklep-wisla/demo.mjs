#!/usr/bin/env node
// "Sklep Wisła": one change in a pull request and one erasure request, told from start to end with the
// real CLI and the real engine. The database is PGlite in this process; PayU and Przelewy24 are local
// stand-ins. Nothing leaves this computer and both customers are invented.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketHandler, PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { wholeMessages } from '../../tools/pglite/whole-messages.mjs';
import { STUB_ENV, startStubs } from './atrapy.mjs';
import { otworzSprawe } from './sprawa.mjs';
import { renderStory } from './widok.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const CLI = resolve(HERE, '../../packages/cli/bin/stonekeep.js');
const KLIENT = '1';
const SYSTEMY = { postgres: 'baza sklepu', payu: 'PayU', przelewy24: 'Przelewy24' };

const { values } = parseArgs({
  options: { out: { type: 'string' }, projekt: { type: 'string' } },
});
const out = resolve(values.out ?? 'sklep-wisla-wynik');
const source = resolve(values.projekt ?? join(HERE, 'projekt'));

/** Every sentence of the story rests on one of these. A broken demo must stop, not tell the old story. */
function sprawdz(warunek, co) {
  if (!warunek) throw new Error(`przebieg nie zgadza się z opowieścią: ${co}`);
}

const say = (line) => process.stdout.write(`${line}\n`);

/** No user settings, no inherited secrets and no repository of the caller. */
const baseEnv = {
  ...Object.fromEntries(
    [
      'PATH',
      'Path',
      'SystemRoot',
      'TEMP',
      'TMP',
      'TMPDIR',
      'HOME',
      'USERPROFILE',
      'LANG',
      'NODE_OPTIONS',
    ]
      .filter((name) => process.env[name] !== undefined)
      .map((name) => [name, process.env[name]]),
  ),
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'Sklep Wisła',
  GIT_AUTHOR_EMAIL: 'zespol@example.test',
  GIT_COMMITTER_NAME: 'Sklep Wisła',
  GIT_COMMITTER_EMAIL: 'zespol@example.test',
};

const children = new Set();

function run(file, args, { cwd, env = {}, expect = [0] }) {
  return new Promise((done, fail) => {
    const child = execFile(
      file,
      args,
      { cwd, env: { ...baseEnv, ...env }, maxBuffer: 20 * 1024 * 1024, windowsHide: true },
      (error, stdout, stderr) => {
        children.delete(child);
        const code = error ? error.code : 0;
        if (expect.includes(code)) done({ code, stdout, stderr });
        else
          fail(
            new Error(
              `${[file === process.execPath ? 'stonekeep' : file, ...args.filter((a) => a !== CLI)].join(' ')}: kod ${String(code)}\n${`${stdout.slice(-3000)}\n${stderr}`.trim()}`,
            ),
          );
      },
    );
    children.add(child);
  });
}

/** Rows of one customer, as hashes: the result must not carry the rows themselves. */
async function slad(db, id) {
  const tables = {
    users: 'SELECT to_json(t) AS r FROM users t WHERE id = $1 ORDER BY id',
    orders: 'SELECT to_json(t) AS r FROM orders t WHERE user_id = $1 ORDER BY id',
    invoices:
      'SELECT to_json(t) AS r FROM invoices t JOIN orders o ON o.id = t.order_id WHERE o.user_id = $1 ORDER BY t.id',
    newsletter: 'SELECT to_json(t) AS r FROM newsletter t WHERE user_id = $1 ORDER BY id',
  };
  const marks = [];
  for (const [tabela, sql] of Object.entries(tables)) {
    const { rows } = await db.query(sql, [id]);
    const text = JSON.stringify(rows.map((row) => row.r));
    marks.push({
      tabela,
      wierszy: rows.length,
      skrot: createHash('sha256').update(text).digest('hex').slice(0, 16),
    });
  }
  return marks;
}

const ile = async (db, table) =>
  Number(
    (
      await db.query(
        `SELECT count(*) AS n FROM ${table} WHERE ${table === 'users' ? 'id' : 'user_id'} = $1`,
        [KLIENT],
      )
    ).rows[0].n,
  );

/** The invoice of the customer who asks, found by its own number: its order may lose the link. */
const faktura = async (db) =>
  JSON.stringify((await db.query('SELECT to_json(t) AS r FROM invoices t WHERE id = 1')).rows);

async function opowiedz(work, staging, stops) {
  const started = performance.now();
  const kroki = [];
  const project = join(work, 'projekt');
  // An empty file, not the null device: git on Windows cannot open that one.
  const gitConfig = join(work, 'gitconfig');
  writeFileSync(gitConfig, '');
  const git = (...args) =>
    run('git', args, { cwd: project, env: { GIT_CONFIG_GLOBAL: gitConfig } });
  const stonekeep = (args, options = {}) =>
    run(process.execPath, [CLI, ...args], { cwd: project, ...options });
  const krok = (id, tytul, polecenie, kod, wynik, pytanie) => {
    kroki.push({ id, tytul, polecenie, kod, wynik, ...(pytanie ? { pytanie } : {}) });
    say(`${kroki.length}. ${tytul} (kod ${kod})\n   ${wynik}`);
  };

  // The shop's repository as it is before the change.
  cpSync(source, project, {
    recursive: true,
    filter: (path) => !['zmiana', 'dane'].some((name) => path === join(source, name)),
  });
  const facts = join(project, 'retencja', 'fakty.yaml');
  writeFileSync(
    facts,
    readFileSync(facts, 'utf8').replaceAll('__ROK__', String(new Date().getFullYear() - 1)),
  );
  // The addresses are part of the committed config: changed later, they would look like new recipients.
  const stubs = await startStubs();
  stops.push(() => stubs.stop());
  const connector = join(project, 'stonekeep.connector.yaml');
  writeFileSync(
    connector,
    readFileSync(connector, 'utf8')
      .replaceAll('__PAYU_URL__', stubs.payuUrl)
      .replaceAll('__P24_URL__', stubs.p24Url),
  );
  await git('init', '-q', '-b', 'main');
  await stonekeep(['scan']);
  await git('add', '-A');
  await git('commit', '-q', '-m', 'Sklep Wisła');
  await git('checkout', '-q', '-b', 'numer-pesel');

  say('SYMULACJA. Klienci są zmyśleni, a PayU i Przelewy24 to lokalne atrapy.\n');

  // 1-3. A pull request adds PESEL; the check asks why; the field goes away.
  const change = join(project, 'migracje', '002_pesel.sql');
  cpSync(join(source, 'zmiana', '002_pesel.sql'), change);
  const scan = await stonekeep(['scan']);
  await git('add', '-A');
  await git('commit', '-q', '-m', 'Dodaj numer PESEL');
  krok(
    'pr-pesel',
    'Programista dodaje numer PESEL',
    'stonekeep scan',
    scan.code,
    'W mapie danych pojawiło się pole users.numer_pesel. Nikt nie zapisał, po co sklep go potrzebuje.',
  );

  const blocked = await stonekeep(['check', '--base', 'main'], { expect: [1] });
  const first = performance.now();
  if (!`${blocked.stdout}${blocked.stderr}`.includes('users.numer_pesel'))
    throw new Error('kontrola nie wskazała pola users.numer_pesel');
  krok(
    'blokada',
    'Kontrola zatrzymuje zmianę',
    'stonekeep check --base main',
    blocked.code,
    'Zmiana nie przejdzie, dopóki ktoś nie poda celu i właściciela pola albo go nie usunie.',
    'Po co sklepowi numer PESEL klienta?',
  );

  rmSync(change);
  await stonekeep(['scan']);
  await git('add', '-A');
  await git('commit', '-q', '-m', 'Usuń numer PESEL');
  const passed = await stonekeep(['check', '--base', 'main']);
  krok(
    'poprawka',
    'Pole okazało się niepotrzebne i znika',
    'stonekeep check --base main',
    passed.code,
    'Sklep nie zacznie zbierać numerów PESEL. Kontrola przechodzi.',
  );

  // 4. A customer asks for erasure.
  const db = await PGlite.create();
  stops.push(() => db.close());
  await db.exec(readFileSync(join(source, 'migracje', '001_start.sql'), 'utf8'));
  await db.exec(readFileSync(join(source, 'dane', 'seed.sql'), 'utf8'));
  // Without it a long statement stands still without a word: see the helper.
  wholeMessages(PGLiteSocketHandler.prototype);
  const server = new PGLiteSocketServer({ db, port: 0, host: '127.0.0.1' });
  await server.start();
  stops.push(() => server.stop());
  const port = server.getServerConn().split(':').pop();
  const env = {
    ...STUB_ENV,
    KLIENT,
    STONEKEEP_DATABASE_URL: `postgresql://postgres:postgres@127.0.0.1:${port}/postgres?sslmode=disable`,
  };
  const before = await slad(db, '2');

  const planned = await stonekeep(['delete', '--subject-env', 'KLIENT', '--json'], { env });
  const plan = JSON.parse(planned.stdout);
  sprawdz(plan.dryRun === true, 'plan to próba na sucho');
  const names = plan.connectors.map((c) => c.connector);
  sprawdz(
    names.length === 3 && Object.keys(SYSTEMY).every((n) => names.includes(n)),
    'plan obejmuje bazę, PayU i Przelewy24',
  );
  const karty = stubs.tokens('klient1').length;
  sprawdz(karty > 0 && (await ile(db, 'users')) === 1, 'przed usunięciem dane klienta istnieją');
  const invoice = await faktura(db);
  krok(
    'plan-usuniecia',
    'Klient prosi o usunięcie profilu, sklep ogląda plan',
    'stonekeep delete --subject-env KLIENT --json',
    planned.code,
    `Próba na sucho, nic nie zmieniono. Plan obejmuje: ${names.map((n) => SYSTEMY[n]).join(', ')}.`,
  );

  // 5. What has to stay. Calculated from the shop's own example rules.
  const keep = await stonekeep([
    'retention',
    'plan',
    '--rules',
    'retencja/reguly.yaml',
    '--facts',
    'retencja/fakty.yaml',
    '--request',
    '--json',
  ]);
  const decision = (table) =>
    JSON.parse(keep.stdout).decisions.find((d) => d.columns[0].startsWith(`${table}.`));
  sprawdz(decision('invoices')?.outcome === 'keep_until', 'plan zachowuje fakturę');
  sprawdz(decision('newsletter')?.outcome === 'may_erase', 'plan pozwala usunąć newsletter');
  krok(
    'retencja',
    'Plan oddziela faktury od profilu',
    'stonekeep retention plan --rules retencja/reguly.yaml --facts retencja/fakty.yaml --request --json',
    keep.code,
    `Fakturę według reguł sklepu trzeba zachować do ${decision('invoices').until}, zapis na newsletter można usunąć. Reguły w tym przykładzie są zmyślone i nie są poradą prawną.`,
    'Kto w sklepie potwierdza, jak długo przechowuje się faktury?',
  );

  // 6. The run, and an honest answer whether the request is done.
  const runFile = join(work, 'wykonanie.json');
  // Exactly the plan that was shown in step 4; a script has nobody to ask.
  const done = await stonekeep(
    [
      ...['delete', '--subject-env', 'KLIENT', '--apply', '--plan', plan.plan.code, '-o', runFile],
      // What a person reads in the plan and says back: which database, and which services besides it.
      ...['--database', plan.target.database, '--services', 'payu,przelewy24'],
    ],
    { env },
  );
  const report = JSON.parse(readFileSync(runFile, 'utf8'));
  sprawdz(report.status === 'completed' && report.dryRun === false, 'usunięcie wykonano');
  // The report says what the systems answered. Here the demo can look for itself.
  sprawdz((await ile(db, 'users')) === 0, 'profil zniknął z bazy');
  sprawdz((await ile(db, 'newsletter')) === 0, 'zapis na newsletter zniknął z bazy');
  sprawdz((await faktura(db)) === invoice, 'faktura została bez zmian');
  sprawdz(stubs.tokens('klient1').length === 0, 'zapisane karty zniknęły z PayU');
  const manual = report.request.resources.filter((r) => r.connector === 'przelewy24');
  sprawdz(
    manual.length > 0 && manual.every((r) => r.state === 'manual_required'),
    'Przelewy24 czeka na ręczny krok',
  );
  sprawdz(report.request.canConfirm === false, 'wniosek pozostaje otwarty');
  krok(
    'wykonanie',
    'Usunięcie wykonane, wniosek nadal otwarty',
    'stonekeep delete --subject-env KLIENT --apply --plan <kod planu> --database <nazwa bazy> --services payu,przelewy24 -o wykonanie.json',
    done.code,
    `Z bazy zniknęły profil i zapis na newsletter, a z PayU zapisane karty: ${karty}. Faktura została bez zmian. W Przelewy24 ktoś musi to zrobić ręcznie.`,
    'Kto wyśle prośbę do Przelewy24 i zapisze potwierdzenie?',
  );

  // 7. The report for the owner of the shop.
  const caseFile = join(work, 'sprawa.json');
  writeFileSync(caseFile, JSON.stringify(otworzSprawe(report, new Date()), null, 2));
  const created = await stonekeep([
    'report',
    'create',
    '--client',
    'Sklep Wisła',
    '--issuer',
    'Studio Fala, opiekun projektu (przykład)',
    '--project',
    'sklep-wisla',
    '--case',
    'WISLA-DEMO-1',
    '--deletion',
    runFile,
    '--case-file',
    caseFile,
    '--decisions',
    'decyzje.yaml',
    '--labels',
    'nazwy.yaml',
    '--base',
    'main',
    '--demonstration',
    '-o',
    join(staging, 'raport'),
  ]);
  const client = JSON.parse(
    readFileSync(join(staging, 'raport', 'raport-dla-klienta.json'), 'utf8'),
  );
  sprawdz(
    client.openTasks.some((t) => t.text.includes('Przelewy24')),
    'raport wymienia krok w Przelewy24',
  );
  const sum = /SHA-256: ([0-9a-f]{64})/.exec(created.stdout)?.[1];
  await stonekeep(['report', 'verify', join(staging, 'raport'), '--manifest-sha256', sum]);
  krok(
    'raport',
    'Właściciel dostaje raport z otwartym krokiem',
    'stonekeep report create … --demonstration',
    created.code,
    `Raport wymienia zadania do zrobienia: ${client.openTasks.length}, w tym ręczny krok w Przelewy24. Dopóki są otwarte, sprawy nie wolno zamknąć.`,
  );

  const after = await slad(db, '2');
  const wiersze = before.map((b, i) => ({
    tabela: b.tabela,
    wierszy: b.wierszy,
    przed: b.skrot,
    po: after[i].skrot,
  }));
  return {
    symulacja: true,
    kroki,
    czasy: {
      pierwszyWynikMs: Math.round(first - started),
      razemMs: Math.round(performance.now() - started),
    },
    raport: {
      folder: 'raport',
      sumaManifestu: sum,
      stan: client.state,
      otwarteZadania: client.openTasks.map(({ text, owner }) => ({ text, owner })),
    },
    przelewy24: manual[0].state,
    klient2: {
      bezZmian: wiersze.every((w) => w.przed === w.po && w.wierszy > 0),
      tokenZostal: stubs.tokens('klient2').length > 0,
      wiersze,
    },
    nieoczekiwaneZapytania: stubs.calls.filter((c) => c.unexpected).length,
  };
}

async function main() {
  if (existsSync(out) && readdirSync(out).length > 0)
    throw new Error(`Folder wyniku nie jest pusty, wybierz inny: ${out}`);
  if (!existsSync(CLI) || !existsSync(resolve(HERE, '../../packages/cli/dist')))
    throw new Error('Najpierw zbuduj projekt: pnpm install && pnpm build');

  const work = mkdtempSync(join(tmpdir(), 'sklep-wisla-'));
  // Next to the result, so that the finished folder appears in one rename or not at all.
  mkdirSync(dirname(out), { recursive: true });
  const staging = mkdtempSync(join(dirname(out), '.sklep-wisla-'));
  const stops = [];
  const clean = () => {
    rmSync(work, { recursive: true, force: true, maxRetries: 5 });
    rmSync(staging, { recursive: true, force: true, maxRetries: 5 });
  };
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.once(signal, () => {
      for (const child of children) child.kill();
      process.stderr.write('Przerwano. Nie zapisano wyniku.\n');
      // A killed command may hold its folder for a moment on Windows.
      setTimeout(() => {
        clean();
        process.exit(130);
      }, 300);
    });
  }
  try {
    const model = await opowiedz(work, staging, stops);
    if (!model.klient2.bezZmian || !model.klient2.tokenZostal)
      throw new Error('dane drugiego klienta się zmieniły');
    if (model.nieoczekiwaneZapytania > 0) throw new Error('łącznik wysłał nieznane zapytanie');
    writeFileSync(join(staging, 'wynik.json'), `${JSON.stringify(model, null, 2)}\n`);
    writeFileSync(join(staging, 'index.html'), renderStory(model));
    rmSync(out, { recursive: true, force: true }); // empty, checked above
    renameSync(staging, out);
    say(
      `\nPierwszy wynik po ${(model.czasy.pierwszyWynikMs / 1000).toFixed(1)} s, całość ${(model.czasy.razemMs / 1000).toFixed(1)} s.\n` +
        `Drugi klient: bez zmian. Otwórz ${join(out, 'index.html')}`,
    );
  } finally {
    for (const stop of stops.reverse()) await Promise.resolve(stop()).catch(() => undefined);
    clean();
  }
}

main().catch((error) => {
  process.stderr.write(`Symulacja nie doszła do końca: ${error.message}\n`);
  process.exitCode = 1;
});
