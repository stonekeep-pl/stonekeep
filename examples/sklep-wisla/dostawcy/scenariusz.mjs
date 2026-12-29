#!/usr/bin/env node
// One request of one person through the shop database, GetResponse, Fakturownia, PayU and Przelewy24,
// as one case, with the real CLI. The services are local stand-ins on 127.0.0.1; nothing leaves this
// computer and both customers are invented. Every sentence printed rests on a check: when the run does
// not do what the story says, the scenario stops with an error.
//
//   node examples/sklep-wisla/dostawcy/scenariusz.mjs [--out <new folder>]
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketHandler, PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { wholeMessages } from '../../../tools/pglite/whole-messages.mjs';
import { addCaseEvent, dateInZone, viewCase } from '../../../packages/core/dist/index.js';
import { STUB_ENV as PLATNOSCI_ENV, startStubs as startPlatnosci } from '../atrapy.mjs';
import { otworzSprawe } from '../sprawa.mjs';
// Refuses every connection that is not to this computer, here and in each `stonekeep` started below.
import '../../../tools/test-network/local-only.mjs';
import { STUB_ENV as USLUGI_ENV, startStubs as startUslugi } from './atrapy.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const PROJEKT = resolve(HERE, '../projekt');
const CLI = resolve(HERE, '../../../packages/cli/bin/stonekeep.js');
function sprawdz(warunek, co) {
  if (!warunek) throw new Error(`przebieg nie zgadza się z opowieścią: ${co}`);
}
const skrot = (v) => createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0, 16);

/**
 * `projekt`: the shop as it is now (migracje/, stonekeep-datamap.json, stonekeep.connector.yaml).
 * `dane`: SQL with values for columns that the seed does not know yet.
 * `poPrzebiegu(raport, nr)`: the report of each run that changed data, before the next one starts.
 * `zgoda(plan, nr)`: whoever has to agree to a plan before it is applied; it throws to refuse.
 */
async function scenariusz({ work, stops, say, projekt, dane, zgoda, poPrzebiegu }) {
  const kroki = [];
  const krok = (co, kod) => {
    kroki.push({ co, kod });
    say(`${String(kroki.length).padStart(2)}. ${co} (kod ${kod})`);
  };
  const platnosci = await startPlatnosci();
  stops.push(() => platnosci.stop());
  const uslugi = await startUslugi();
  stops.push(() => uslugi.stop());
  const db = await PGlite.create();
  stops.push(() => db.close());
  const migracje = join(projekt, 'migracje');
  for (const f of readdirSync(migracje).sort())
    await db.exec(readFileSync(join(migracje, f), 'utf8'));
  await db.exec(readFileSync(join(PROJEKT, 'dane', 'seed.sql'), 'utf8'));
  await db.exec(dane);
  // Without it a long statement stands still without a word: see the helper.
  wholeMessages(PGLiteSocketHandler.prototype);
  const server = new PGLiteSocketServer({ db, port: 0, host: '127.0.0.1' });
  await server.start();
  stops.push(() => server.stop());

  cpSync(join(projekt, 'stonekeep-datamap.json'), join(work, 'stonekeep-datamap.json'));
  const connector = join(projekt === PROJEKT ? HERE : projekt, 'stonekeep.connector.yaml');
  writeFileSync(
    join(work, 'stonekeep.connector.yaml'),
    readFileSync(connector, 'utf8')
      .replace('__GETRESPONSE_URL__', uslugi.getresponseUrl)
      .replace('__FAKTUROWNIA_URL__', uslugi.fakturowniaUrl)
      .replace('__PAYU_URL__', platnosci.payuUrl)
      .replace('__P24_URL__', platnosci.p24Url)
      // An approval from after the run counts for nothing, so the invented ones are of the day of the run.
      .replaceAll('approvedOn: 2026-12-01', `approvedOn: ${dateInZone(new Date().toISOString())}`),
  );

  const env = {
    ...Object.fromEntries(
      [
        'PATH',
        'Path',
        'SystemRoot',
        'TEMP',
        'TMP',
        'HOME',
        'USERPROFILE',
        'NODE_OPTIONS',
        'STONEKEEP_TESTS_BLOCKED',
      ]
        .filter((n) => process.env[n] !== undefined)
        .map((n) => [n, process.env[n]]),
    ),
    ...PLATNOSCI_ENV,
    ...USLUGI_ENV,
    KLIENT: '1',
    ADRES: 'teodozja.krzemieniecka@example.test',
    KONTAKT: 'kA1',
    STONEKEEP_DATABASE_URL: `postgresql://postgres:postgres@127.0.0.1:${server.getServerConn().split(':').pop()}/postgres?sslmode=disable`,
  };
  const stonekeep = (args, { kod, zmiana = {} }) =>
    new Promise((done, fail) => {
      execFile(
        process.execPath,
        [CLI, ...args],
        { cwd: work, env: { ...env, ...zmiana }, maxBuffer: 2 ** 24, windowsHide: true },
        (error, stdout, stderr) => {
          const code = error ? error.code : 0;
          if (code === kod) done({ stdout, stderr });
          else
            fail(
              new Error(
                `stonekeep ${args.join(' ')}: kod ${String(code)} zamiast ${kod}\n${stderr}${stdout.slice(-3000)}`,
              ),
            );
        },
      );
    });

  const wiersze = async (id) =>
    (
      await db.query(
        `SELECT (SELECT json_agg(u ORDER BY u.id) FROM users u WHERE u.id = $1) AS users,
                (SELECT json_agg(o ORDER BY o.id) FROM orders o WHERE o.user_id = $1) AS orders,
                (SELECT json_agg(i ORDER BY i.id) FROM invoices i JOIN orders o ON o.id = i.order_id WHERE o.user_id = $1) AS invoices,
                (SELECT json_agg(n ORDER BY n.id) FROM newsletter n WHERE n.user_id = $1) AS newsletter`,
        [id],
      )
    ).rows[0];
  /** Everything about the second customer, in the database and at every service. */
  const drugiKlient = async () => [
    await wiersze(2),
    uslugi.contacts.filter((c) => c.contactId === 'kB1'),
    uslugi.cards.filter((c) => c.id === 502),
    uslugi.invoices.filter((i) => i.client_id === 502),
    platnosci.tokens('klient2'),
  ];
  const stan = async () =>
    skrot([await wiersze(1), uslugi.contacts, uslugi.cards, uslugi.invoices]);
  const drugi = skrot(await drugiKlient());
  const faktury = skrot(uslugi.invoices);
  const pierwotny = await stan();
  const bezZmian = async (co) =>
    sprawdz((await stan()) === pierwotny && uslugi.writes().length === 0, co);

  const KTO = ['--subject-env', 'KLIENT'];
  const KONTAKT = ['--saas-identity-env', 'getresponse.contactIds=KONTAKT'];
  const KONTA = [
    'getresponse=WISLA1',
    'fakturownia=sklep-wisla.fakturownia.pl',
    'payu=production/pos-001-a7fda0b6',
  ].flatMap((k) => ['--accept-account', k]);
  const raport = (name) => JSON.parse(readFileSync(join(work, name), 'utf8'));
  const system = (r, name) => r.connectors.find((c) => c.connector === name);
  // What a person reads in the plan and says back: which database, and which services besides it.
  const slowa = (p) => [
    ...['--database', p.target.database, '--services'],
    p.planned.filter((name) => name !== 'postgres' && name !== 'consent-ledger').join(','),
  ];

  // Asked in a process started like the CLI. 192.0.2.1 is reserved for documentation (RFC 5737): nobody
  // is there, so even a broken guard reaches no service. This one is blocked on purpose, so it alone does
  // not report to the guard of this process; every other process does.
  const bezZgloszenia = { ...env, STONEKEEP_TESTS_BLOCKED: undefined };
  const proba = await new Promise((done) => {
    const kod = "fetch('http://192.0.2.1/').catch((e) => console.log(e.cause?.message))";
    execFile(process.execPath, ['-e', kod], { env: bezZgloszenia, timeout: 10_000 }, (_e, stdout) =>
      done(stdout),
    );
  });
  sprawdz(
    /tests stay on this computer/.test(proba),
    'polecenia nie mogą łączyć się z innym komputerem',
  );

  say('SYMULACJA. Klienci są zmyśleni, a wszystkie usługi to lokalne atrapy na 127.0.0.1.\n');

  // --- before any change
  await stonekeep(['delete', ...KTO, '--json'], {
    kod: 2,
    zmiana: { GETRESPONSE_API_KEY: 'zly-klucz' },
  });
  sprawdz(
    uslugi.calls.some((c) => c.status === 401),
    'atrapa odrzuciła klucz (401)',
  );
  await bezZmian('zły klucz niczego nie zmienia');
  krok('Zły klucz do GetResponse (401): przebieg staje, zanim cokolwiek zrobi', 2);

  uslugi.faults.push({
    service: 'fakturownia',
    method: 'GET',
    path: /^\/clients\.json$/,
    times: 1,
    how: 'broken',
  });
  const urwany = JSON.parse((await stonekeep(['delete', ...KTO, '--json'], { kod: 3 })).stdout);
  sprawdz(urwany.plan === undefined, 'próba z nieczytelną odpowiedzią nie daje kodu planu');
  await bezZmian('próba niczego nie zmienia');
  krok('Fakturownia odsyła urwany JSON: próba nie daje planu do zatwierdzenia', 3);

  uslugi.faults.push({
    service: 'getresponse',
    method: 'GET',
    path: /^\/v3\/campaigns\/\w+\/contacts$/,
    times: 1,
    how: 429,
  });
  const pierwszyPlan = JSON.parse(
    (await stonekeep(['delete', ...KTO, '--json'], { kod: 0 })).stdout,
  );
  sprawdz(
    system(pierwszyPlan, 'getresponse').coverage.some((c) => c.cause === 'several_records'),
    'plan mówi o dwóch kontaktach',
  );
  await stonekeep(
    ['delete', ...KTO, '--apply', '--plan', pierwszyPlan.plan.code, ...slowa(pierwszyPlan)],
    { kod: 5 },
  );
  await bezZmian('niejasny kontakt zatrzymuje wszystko, także bazę');
  krok('Adres ma w GetResponse dwa kontakty z różnymi imionami: Stonekeep nie zgaduje i staje', 5);

  // --- show and copy
  await stonekeep(['export', ...KTO, '--with-providers', '--dry-run'], { kod: 4 });
  await stonekeep(['export', ...KTO, '--with-providers', ...KONTAKT, '-o', 'kopia.zip'], {
    kod: 4,
  });
  const kopia = readFileSync(join(work, 'kopia-uslugi.json'), 'utf8');
  sprawdz(
    kopia.includes('FV/WISLA/2026/0001') && kopia.includes('Teodozja'),
    'w kopii są jej faktury i kontakt',
  );
  sprawdz(
    !/Wiktoria|Kazimierz|0002|link-do-faktury/.test(kopia) && JSON.parse(kopia).complete === false,
    'w kopii nie ma nikogo innego ani publicznych linków i kopia nie udaje pełnej',
  );
  await bezZmian('kopia niczego nie zmienia');
  krok(
    'Człowiek wskazuje właściwy kontakt; kopia obejmuje bazę, newsletter i faktury i mówi, że PayU i Przelewy24 trzeba dołączyć ręcznie',
    4,
  );

  // --- the run in which one service fails
  const plan = JSON.parse(
    (await stonekeep(['delete', ...KTO, ...KONTAKT, ...KONTA, '--json'], { kod: 0 })).stdout,
  );
  uslugi.faults.push(
    {
      service: 'getresponse',
      method: 'DELETE',
      path: /kA1$/,
      times: 1,
      how: 'silent_after_change',
    },
    { service: 'fakturownia', method: 'PUT', path: /501/, times: 99, how: 503 },
  );
  await zgoda(plan.plan.code, 1);
  sprawdz((await stan()) === pierwotny, 'przed zgodą na plan nic się nie zmienia');
  await stonekeep(
    [
      'delete',
      ...KTO,
      ...KONTAKT,
      ...KONTA,
      '--apply',
      '--plan',
      plan.plan.code,
      ...slowa(plan),
      '-o',
      'raport-1.json',
    ],
    { kod: 3 },
  );
  const jeden = raport('raport-1.json');
  sprawdz(
    jeden.status === 'partial' && !jeden.request.canConfirm,
    'przebieg jest częściowy i otwarty',
  );
  sprawdz(system(jeden, 'fakturownia').status === 'failed', 'Fakturownia się nie udała');
  sprawdz((await wiersze(1)).users === null, 'profil zniknął z bazy');
  const zostaly = await db.query('SELECT json_agg(o) AS o FROM orders o WHERE o.id IN (1, 2)');
  sprawdz(
    zostaly.rows[0].o.length === 2 && !/Fikcyjna|000 191/.test(JSON.stringify(zostaly.rows)),
    'zamówienia zostały, bez adresu i telefonu',
  );
  sprawdz(platnosci.tokens('klient1').length === 0, 'zapisane karty zniknęły z PayU');
  sprawdz(!uslugi.contacts.some((c) => c.contactId === 'kA1'), 'kontakt zniknął z GetResponse');
  sprawdz(
    uslugi.calls
      .filter((c) => c.method === 'DELETE')
      .map((c) => c.status)
      .join() === '-1,404',
    'odpowiedź GetResponse zaginęła po zmianie, powtórka dostała 404',
  );
  sprawdz(
    system(jeden, 'getresponse').coverage.some(
      (c) => c.resource === 'contact' && c.state === 'no_match',
    ),
    'odczyt kontrolny potwierdził, że kontaktu nie ma',
  );
  sprawdz(uslugi.cards[0].email !== '', 'karta w Fakturowni czeka bez zmian');
  krok(
    'Baza, GetResponse i PayU gotowe; Fakturownia odpowiada 503. Zaginiona odpowiedź GetResponse wyjaśniona odczytem',
    3,
  );

  await poPrzebiegu(join(work, 'raport-1.json'), 1);

  // --- the same case again
  const kod = /--finish-earlier-erasure (\S+)/.exec(jeden.hints.join(' '))?.[1];
  sprawdz(kod !== undefined, 'raport podaje kod dokończenia');
  const DALEJ = [
    ...KTO,
    ...KONTAKT,
    '--finish-earlier-erasure',
    kod,
    ...[
      'getresponse.email=ADRES',
      'fakturownia.externalId=KLIENT',
      'fakturownia.email=ADRES',
      'payu.email=ADRES',
      'payu.extCustomerId=KLIENT',
    ].flatMap((i) => ['--saas-identity-env', i]),
  ];
  const dokoncz = async (file, kodWyjscia, nr) => {
    const p = JSON.parse((await stonekeep(['delete', ...DALEJ, '--json'], { kod: 0 })).stdout);
    await zgoda(p.plan.code, nr);
    await stonekeep(
      ['delete', ...DALEJ, '--apply', '--plan', p.plan.code, ...slowa(p), '-o', file],
      { kod: kodWyjscia },
    );
    await poPrzebiegu(join(work, file), nr);
    return raport(file);
  };
  uslugi.faults.length = 0;
  uslugi.faults.push({ service: 'fakturownia', method: 'PUT', path: /501/, times: 1, how: 409 });
  const przed = uslugi.writes().length;
  const dwa = await dokoncz('raport-2.json', 3, 2);
  sprawdz(system(dwa, 'fakturownia').error.status === 409, 'konflikt jest w raporcie');
  krok('Pierwsze wznowienie: Fakturownia zgłasza konflikt (409), sprawa zostaje otwarta', 3);

  const trzy = await dokoncz('raport-3.json', 0, 3);
  sprawdz(
    uslugi
      .writes()
      .slice(przed)
      .map((c) => `${c.service} ${c.method} ${c.status}`)
      .join() === 'fakturownia PUT 409,fakturownia PUT 200',
    'wznowienie woła tylko to, czego brakowało',
  );
  sprawdz(
    uslugi.cards[0].email === '' && uslugi.cards[0].name === 'Teodozja Krzemieniecka',
    'z karty zniknęły dane kontaktowe, nazwa została',
  );
  sprawdz(skrot(uslugi.invoices) === faktury, 'żadna faktura się nie zmieniła');
  krok(
    'Drugie wznowienie: Fakturownia gotowa, niczego nie usunięto dwa razy, faktury bez zmian',
    0,
  );

  // --- what only people can do
  const status = async (kodWyjscia, ...args) =>
    JSON.parse(
      (
        await stonekeep(
          ['request-status', 'raport-3.json', '--decisions', 'decyzje.yaml', '--json', ...args],
          { kod: kodWyjscia },
        )
      ).stdout,
    );
  const wplyw = dateInZone(new Date().toISOString());
  let ocena = await status(4, '--assign-to', 'kierownik sklepu', '--received', wplyw);
  const reczne = ocena.manualSteps.map((s) => `${s.connector}:${s.resource}`);
  sprawdz(
    ['przelewy24:transaction', 'przelewy24:blik_alias', 'getresponse:other_contact'].every((s) =>
      reczne.includes(s),
    ),
    'kroki ręczne obejmują Przelewy24 i drugi kontakt',
  );
  sprawdz(
    ocena.manualSteps.every(
      (s) => s.instructionPl.length > 0 && s.assignedTo === 'kierownik sklepu' && s.dueOn >= wplyw,
    ),
    'każdy krok ma instrukcję, osobę i termin',
  );
  krok(
    `Kroki ręczne (${reczne.length}) mają instrukcję, osobę i termin ${ocena.manualSteps[0].dueOn}`,
    4,
  );

  const teraz = new Date();
  let sprawa = otworzSprawe(jeden, teraz);
  const wpis = { by: 'osoba prowadząca sprawę', reason: 'symulacja: zgodnie z planem' };
  const at = (n) => new Date(teraz.getTime() + n * 60_000).toISOString();
  for (const [i, r] of [dwa, trzy].entries())
    sprawa = addCaseEvent(sprawa, {
      type: 'step_attempted',
      ...wpis,
      at: at(i + 1),
      step: 'erase',
      evidence: `symulacja: raport-${i + 2}.json`,
      closure: { reportId: r.id, decision: r.request.decision, canConfirm: r.request.canConfirm },
    });
  const zalatw = () =>
    addCaseEvent(sprawa, {
      type: 'step_settled',
      ...wpis,
      at: at(3),
      step: 'erase',
      outcome: 'done',
      evidence: 'symulacja: raport-3.json i decyzje.yaml',
      closure: { reportId: trzy.id, decision: ocena.decision, canConfirm: ocena.canConfirm },
    });
  const potwierdz = (krokReczny, kodWyjscia) =>
    status(
      kodWyjscia,
      '--confirm',
      krokReczny,
      '--role',
      'kierownik sklepu',
      '--evidence',
      'WISLA-DEMO-2',
    );
  const [ostatni, ...reszta] = reczne;
  for (const s of reszta) ocena = await potwierdz(s, 4);
  let odmowa;
  try {
    zalatw();
  } catch (error) {
    odmowa = error;
  }
  sprawdz(odmowa !== undefined, 'sprawy nie da się zamknąć bez ostatniego potwierdzenia');
  krok(`Brakuje jednego potwierdzenia (${ostatni}): sprawa zostaje otwarta`, 4);

  ocena = await potwierdz(ostatni, 0);
  sprawa = zalatw();
  sprawdz(
    viewCase(sprawa, wplyw).steps.find((s) => s.id === 'erase')?.outcome === 'done',
    'krok usunięcia jest zamknięty',
  );
  krok('Wszystkie kroki potwierdzone: wniosek o usunięcie można zamknąć', 0);

  sprawdz(
    skrot(await drugiKlient()) === drugi,
    'drugi klient jest bez zmian w bazie i w każdej usłudze',
  );
  sprawdz(!uslugi.calls.some((c) => c.unexpected), 'łącznik nie wysłał nieznanego zapytania');
  for (const f of ['raport-1.json', 'raport-2.json', 'raport-3.json'])
    sprawdz(
      !/example\.test|Teodozja|kA1|demo-/.test(readFileSync(join(work, f), 'utf8')),
      `${f} nie zawiera danych osobowych ani sekretów`,
    );
  writeFileSync(join(work, 'ocena.json'), `${JSON.stringify(ocena, null, 2)}\n`);
  return { symulacja: true, kroki, krokiReczne: reczne, drugiKlientBezZmian: true, sprawa };
}

/** The whole case into the new folder `out`. */
export async function przeprowadz({
  out,
  say,
  projekt = PROJEKT,
  dane = '',
  zgoda = async () => undefined,
  poPrzebiegu = async () => undefined,
}) {
  if (existsSync(out) && readdirSync(out).length > 0)
    throw new Error(`Folder wyniku nie jest pusty, wybierz inny: ${out}`);
  const work = mkdtempSync(join(tmpdir(), 'wisla-dostawcy-'));
  const stops = [];
  try {
    const wynik = await scenariusz({ work, stops, say, projekt, dane, zgoda, poPrzebiegu });
    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, 'wynik.json'), `${JSON.stringify(wynik, null, 2)}\n`);
    for (const f of [
      'raport-1.json',
      'raport-2.json',
      'raport-3.json',
      'decyzje.yaml',
      'ocena.json',
    ])
      cpSync(join(work, f), join(out, f));
    say(`\nDrugi klient sklepu: bez zmian. Raporty i decyzje: ${out}`);
    return wynik;
  } finally {
    for (const stop of stops.reverse()) await Promise.resolve(stop()).catch(() => undefined);
    rmSync(work, { recursive: true, force: true, maxRetries: 5 });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values } = parseArgs({ options: { out: { type: 'string' } } });
  przeprowadz({
    out: resolve(values.out ?? 'sklep-wisla-dostawcy'),
    say: (line) => process.stdout.write(`${line}\n`),
  }).catch((error) => {
    process.stderr.write(`Symulacja nie doszła do końca: ${error.message}\n`);
    process.exitCode = 1;
  });
}
