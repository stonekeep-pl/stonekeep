#!/usr/bin/env node
// Two clients of one agency, from a change of the schema to a closed request, with the real CLI:
// the CI files of GitHub and GitLab, the decision of the owner and the opinion of the IOD, the map and the notice, a questionnaire,
// a request with a service that refuses, and the report. Everything runs on this computer and every
// person is invented. Each sentence printed rests on a check: when the run does not do what the story
// says, it stops with an error.
//
//   node examples/sklep-wisla/przebieg.mjs [--out <new folder>]
//   node examples/sklep-wisla/przebieg.mjs --reset [--out <folder of an earlier run>]
//
// The decisions of people are played by `LUDZIE` below. Another program can import `przebieg` and put
// real people, or a real panel, in their place.
import { execFile, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  appendFileSync,
  cpSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { PGlite } from '@electric-sql/pglite';
// Refuses every connection that is not to this computer, here and in each process started below.
import '../../tools/test-network/local-only.mjs';
import { przeprowadz } from './dostawcy/scenariusz.mjs';
import { runGithub, runGitlab } from './przebieg/ci.mjs';
import {
  findBash,
  makeFolder,
  opisResetu,
  reset,
  spisz,
  whatIsMissing,
} from './przebieg/srodowisko.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '../..');
const CLI = join(ROOT, 'packages/cli/bin/stonekeep.js');
const KLIENCI = join(HERE, 'przebieg/klienci');
const DETALE = 'szczegoly-techniczne.json';
/** Only for the check that nothing about the person leaves for the panel. */
const OSOBA = ['teodozja.krzemieniecka@example.test', 'Teodozja Krzemieniecka', '1'];

export const WISLA = { id: 'sklep-wisla', nazwa: 'Sklep Wisła' };
export const FALA = { id: 'ksiegarnia-fala', nazwa: 'Księgarnia Fala' };
/** Words that belong to one client only. They must not appear at the other one. */
export const ZNAKI = {
  [WISLA.id]: /sklep-wisla|sklep wisła|krzemieniecka|pietruszka|FV\/WISLA/i,
  [FALA.id]: /ksiegarnia-fala|księgarnia fala|fali[nń]ski|falowo|FV\/FALA/i,
};
export const BUDOWA = ['core', 'connectors', 'cli'].map((p) => ({
  file: join(ROOT, 'packages', p, 'dist/index.js'),
  how: 'pnpm install && pnpm build',
}));

const sha256 = (data) => createHash('sha256').update(data).digest('hex');
const json = (file) => JSON.parse(readFileSync(file, 'utf8'));
export function sprawdz(warunek, co) {
  if (!warunek) throw new Error(`przebieg nie zgadza się z opowieścią: ${co}`);
}

// ---------------------------------------------------------------------------
// People

/** What the IOD of Sklep Wisła advises. The owner decides: she is the controller, the IOD is not. */
export const OPINIA_IOD = {
  ocena: 'odradzam',
  text: 'Odradzam numer PESEL i wysyłanie telefonu do usługi AI: nikt nie podał celu. Telefon dla kuriera nie budzi uwag.',
};

/** What the owner of Sklep Wisła decides, and why. Typed into a panel, or into the file of the example. */
export function decyzjeWlascicielki(entries) {
  const nie = (reason) => ({ decision: 'niedopuszczone', reason });
  return entries.map((e) => {
    if (e.ai) return nie('Sklep nie zgodził się na wysyłanie danych klientów do usług AI.');
    if (e.fieldId === 'users.pesel')
      return nie('Nikt nie umie powiedzieć, po co sklepowi numer PESEL.');
    if (e.kind !== 'new-field') return nie('Dziennik aplikacji nie potrzebuje numeru telefonu.');
    return {
      decision: 'dopuszczone',
      reason: 'Kurier musi zadzwonić do osoby, która odbiera paczkę.',
      policy: {
        purpose: 'kurier dzwoni do osoby, która odbiera paczkę',
        owner: 'zespół zamówień',
        recipients: ['Kurier Bałtyk'],
        retention: 'rok od dostawy',
        noticeReview: 'tak',
      },
    };
  });
}

/** The owner played by the example: writes the file that a panel would give out. */
function odpowiedziWlascicielki({ klient, details, commit, folder }) {
  const entries = json(details).entries.filter((e) => e.decision !== 'show');
  const now = new Date().toISOString();
  const file = {
    kind: 'stonekeep-most',
    version: 1,
    direction: 'z-panelu',
    type: 'odpowiedzi',
    project: klient.id,
    createdAt: now,
    inReplyTo: { type: 'wydanie', sha256: sha256(readFileSync(details)), commit },
    opinia: { role: 'IOD', ...OPINIA_IOD, on: now.slice(0, 10) },
    answers: decyzjeWlascicielki(entries).map((d, i) => ({
      entryId: entries[i].id,
      no: entries[i].no,
      fieldId: entries[i].fieldId,
      recipient: entries[i].recipient ?? null,
      ...d,
      role: 'administrator danych',
      decidedOn: now.slice(0, 10),
    })),
  };
  const text = `${JSON.stringify(file, null, 2)}\n`;
  const plik = join(folder, 'odpowiedzi.json');
  writeFileSync(plik, text);
  return { plik, sha256: sha256(text) };
}

export const LUDZIE = {
  opis: 'Panelu agencji tu nie ma: decyzje właścicielki i opinię IOD podaje sam przykład.',
  /** A file for the panel is ready. Returns the answers of the owner when there are any. */
  wydanie: async (dane) =>
    dane.klient.id === WISLA.id
      ? odpowiedziWlascicielki(dane)
      : undefined /* nobody has answered yet */,
  /** The fingerprint of the key that signs the files of this client. */
  klucz: async () => undefined,
  ankieta: async () => undefined,
  /** Called before each change of data with the code of the plan. Throw to refuse. */
  zgoda: async () => undefined,
  /** A file about the case, after the first run and after the last one (`koniec`). */
  sprawa: async () => undefined,
};

// ---------------------------------------------------------------------------
// The run

export async function przebieg({ out, say, ludzie = LUDZIE }) {
  const bash = findBash();
  const kroki = [];
  const krok = (co, kod) => {
    kroki.push(kod === undefined ? { co } : { co, kod });
    say(`   ${co}${kod === undefined ? '' : ` (kod ${kod})`}`);
  };
  const czesc = (co) => say(`\n${co}`);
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
    // The settings and the keys of the person at this computer stay out of it.
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null', // also on Windows: git does not open `NUL`
    GIT_TERMINAL_PROMPT: '0',
  };
  const git = (cwd, ...args) =>
    execFileSync(
      'git',
      [
        ...['-c', 'user.name=Programista', '-c', 'user.email=programista@example.test'],
        ...['-c', 'core.autocrlf=false', ...args],
      ],
      { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 2 ** 26 },
    ).trim();
  /** The real CLI in a process of its own. Any other exit code than `kod` ends the run. */
  const stonekeep = (cwd, kod, ...args) =>
    new Promise((done, fail) => {
      execFile(
        process.execPath,
        [CLI, ...args],
        { cwd, env, maxBuffer: 2 ** 26, windowsHide: true },
        (error, stdout, stderr) => {
          const code = error ? error.code : 0;
          if (code === kod) done(stdout);
          else
            fail(
              new Error(
                `stonekeep ${args.slice(0, 2).join(' ')}: kod ${String(code)} zamiast ${kod}\n${stderr}${stdout.slice(-3000)}`,
              ),
            );
        },
      );
    });

  /** A client: a repository, its "server" (a bare one beside it) and a folder for reports. */
  const zaloz = (klient, pliki) => {
    const dom = join(out, klient.id);
    const repo = join(dom, 'projekt');
    const zdalne = join(dom, 'zdalne.git');
    for (const d of [repo, join(dom, 'raporty'), join(dom, 'do-panelu')])
      mkdirSync(d, { recursive: true });
    for (const [z, dokad] of pliki) cpSync(z, join(repo, dokad), { recursive: true });
    git(dom, 'init', '-q', '--bare', '-b', 'main', zdalne);
    git(repo, 'init', '-q', '-b', 'main');
    git(repo, 'remote', 'add', 'origin', zdalne);
    let nr = 0;
    return {
      ...klient,
      repo,
      raporty: join(dom, 'raporty'),
      doPanelu: join(dom, 'do-panelu'),
      wyslij: (opis) => {
        git(repo, 'add', '-A');
        git(repo, 'commit', '-q', '-m', opis);
        git(repo, 'push', '-q', '-u', 'origin', 'HEAD');
      },
      /** What a runner starts with: a fresh clone of what was pushed, not the folder of the person. */
      klon: () => {
        const folder = join(dom, `ci-${++nr}`);
        git(dom, 'clone', '-q', '--branch', git(repo, 'branch', '--show-current'), zdalne, folder);
        return folder;
      },
    };
  };

  // --- 1. two clients
  czesc('1. Dwaj klienci jednej agencji');
  const wisla = zaloz(WISLA, [
    [join(HERE, 'wydania/a'), '.'],
    [join(HERE, 'projekt/migracje'), 'migracje'],
    [join(HERE, 'projekt/retencja'), 'retencja'],
    [join(HERE, 'dostawcy/stonekeep.connector.yaml'), 'stonekeep.connector.yaml'],
    [join(HERE, '../ankieta-dostawcy/projekt/ankieta'), 'ankieta'],
    [join(KLIENCI, 'wisla/.github'), '.github'],
    [join(KLIENCI, 'wisla/stonekeep.ropa.yaml'), 'stonekeep.ropa.yaml'],
    [join(KLIENCI, 'wisla/informacja-1.md'), 'informacja.md'],
  ]);
  const fala = zaloz(FALA, [
    [join(HERE, 'projekt/migracje'), 'migracje'],
    [join(HERE, 'wydania/a/stonekeep.policy.yaml'), 'stonekeep.policy.yaml'],
    [join(KLIENCI, 'fala/stonekeep.change-policy.yaml'), 'stonekeep.change-policy.yaml'],
    [join(KLIENCI, 'fala/.gitlab-ci.yml'), '.gitlab-ci.yml'],
  ]);
  for (const k of [wisla, fala]) await stonekeep(k.repo, 0, 'scan');
  const powiazania = async (wersja) =>
    JSON.parse(await stonekeep(wisla.repo, 0, 'przejrzystosc', 'powiazania', '--json'))
      .filter((l) => l.notice === wersja && l.status === 'proposed')
      .map((l) => l.id);
  const potwierdzInformacje = async (wersja) => {
    const nowe = await powiazania(wersja);
    for (const id of nowe)
      await stonekeep(
        wisla.repo,
        0,
        'przejrzystosc',
        'potwierdz',
        id,
        '--role',
        'właścicielka sklepu',
      );
    return nowe.length;
  };
  const info = [
    'przejrzystosc',
    'import',
    'informacja.md',
    '--role',
    'właścicielka sklepu',
    '--release',
  ];
  await stonekeep(wisla.repo, 0, ...info, '1');
  sprawdz((await potwierdzInformacje('1')) > 0, 'informacja ma powiązania z polami');
  await stonekeep(wisla.repo, 0, 'przejrzystosc', 'rozbieznosci');
  for (const k of [wisla, fala]) k.wyslij('Stan początkowy');
  const klucz = join(wisla.raporty, 'klucz-przykladowy');
  const odcisk = /(?:[0-9A-F]{4} ){15}[0-9A-F]{4}/.exec(
    await stonekeep(wisla.repo, 0, 'report', 'keygen', '-o', klucz),
  )[0];
  await ludzie.klucz({ klient: wisla, odcisk });

  const baza = await PGlite.create();
  try {
    await baza.exec(readFileSync(join(fala.repo, 'migracje/001_start.sql'), 'utf8'));
    await baza.exec(readFileSync(join(KLIENCI, 'fala/seed.sql'), 'utf8'));
    const stanFali = async () => {
      const { rows } = await baza.query(
        `SELECT (SELECT json_agg(u) FROM users u) u, (SELECT json_agg(o) FROM orders o) o,
                (SELECT json_agg(i) FROM invoices i) i, (SELECT json_agg(n) FROM newsletter n) n`,
      );
      sprawdz(rows[0].u[0].id === 1, 'klient księgarni też ma numer 1');
      return JSON.stringify(rows);
    };
    const falaPrzed = await stanFali();
    krok(
      'Każdy ma własne repozytorium, mapę danych i bazę. Klient numer 1 jest u obu, to dwie osoby',
    );

    // --- 2. the change in CI
    czesc('2. Zmiana schematu w CI. Chmurowe maszyny GitHuba i GitLaba NIE biorą udziału:');
    say(
      '   skrypty z plików CI działają w bashu tego komputera, z tym samym CLI, które tu zbudowano.',
    );
    const github = () =>
      runGithub({
        repo: wisla.klon(),
        file: '.github/workflows/dane-osobowe.yml',
        base: 'main',
        bash,
        env,
      });
    const gitlab = () =>
      runGitlab({
        repo: fala.klon(),
        baseSha: git(fala.repo, 'merge-base', 'origin/main', 'HEAD'),
        bash,
        env,
      });
    const galaz = 'telefon-odbiorcy';
    git(wisla.repo, 'switch', '-q', '-c', galaz);
    cpSync(join(HERE, 'wydania/b'), wisla.repo, { recursive: true });
    await stonekeep(wisla.repo, 0, 'scan');
    wisla.wyslij('Telefon odbiorcy, PESEL i asystent AI');
    let ci = github();
    sprawdz(
      ci.steps.length === 3 && ci.steps[0].code === 0 && ci.steps[2].name === 'Zasady klienta',
      `GitHub: mapa jest zgodna, staje dopiero krok z zasadami klienta\n${ci.steps.at(-1)?.text}`,
    );
    sprawdz(
      ci.code === 1 && ci.steps[2].text.includes('kontakt-nie-do-ai'),
      'GitHub: zmianę zatrzymuje zakaz klienta',
    );
    krok('Sklep Wisła, GitHub Actions: telefon do usługi AI zatrzymany zasadą klienta', ci.code);

    git(fala.repo, 'switch', '-q', '-c', galaz);
    cpSync(join(KLIENCI, 'fala/zmiana'), join(fala.repo, 'migracje'), { recursive: true });
    fala.wyslij('Telefon odbiorcy');
    ci = gitlab();
    sprawdz(
      ci.code === 1 && ci.artifact === undefined && ci.steps[0].text.includes('telefon_odbiorcy'),
      `GitLab: pola nie ma w mapie\n${ci.steps[0].text}`,
    );
    krok('Księgarnia Fala, GitLab CI: nowego pola nie ma w mapie danych', ci.code);
    await stonekeep(fala.repo, 0, 'scan');
    fala.wyslij('Mapa danych');
    ci = gitlab();
    sprawdz(
      ci.code === 1 && ci.artifact !== undefined && json(ci.artifact).length > 0,
      `GitLab: raport jakości ma pozycję\n${ci.steps[0].text}`,
    );
    krok('Księgarnia Fala, GitLab CI: pole jest w mapie, ale nikt o nim nie zdecydował', ci.code);

    // --- 3. the IOD advises, the owner decides
    czesc('3. IOD doradza, właścicielka sklepu decyduje');
    say(`   ${ludzie.opis}`);
    /** The release report, the file for the panel, and the answers when the owner gave them. */
    const doIod = async (k) => {
      const folder = join(k.raporty, 'wydanie');
      const detale = join(k.raporty, 'wydanie-dla-programistow');
      await stonekeep(
        k.repo,
        1,
        ...['wydanie', '--base', 'origin/main', '--client', k.nazwa, '--project', k.id],
        ...['--labels', join(HERE, 'wydania/nazwy.yaml')],
        ...['--demonstration', '-o', folder, '--technical', detale],
      );
      const plik = join(k.doPanelu, 'wydanie.json');
      const typ = ['panel', 'plik', '--typ', 'wydanie', '--project', k.id];
      const podpis = k === wisla ? ['--key', klucz] : [];
      const skad = ['--folder', folder, '--technical', detale];
      await stonekeep(k.repo, 0, ...typ, ...skad, ...podpis, '-o', plik);
      const details = join(detale, DETALE);
      const odpowiedzi = await ludzie.wydanie({
        /** The real command in the project of this client, for whoever wants to try a file. */
        cli: (kod, ...args) => stonekeep(k.repo, kod, ...args),
        klient: k,
        plik,
        details,
        commit: git(k.repo, 'rev-parse', 'HEAD'),
        folder: k.raporty,
      });
      return { detale, odpowiedzi };
    };
    const czeka = await doIod(fala);
    sprawdz(czeka.odpowiedzi === undefined, 'w księgarni nikt jeszcze nie odpowiedział');
    const { detale, odpowiedzi } = await doIod(wisla);
    const iod = ['panel', 'odpowiedzi', odpowiedzi.plik, '--technical', detale, '--sha256'];
    const obcy = await stonekeep(fala.repo, 2, ...iod, odpowiedzi.sha256, '--project', FALA.id);
    sprawdz(obcy === '', 'odpowiedzi jednego klienta nie wchodzą do projektu drugiego');
    const tekst = await stonekeep(
      wisla.repo,
      1,
      ...[...iod, odpowiedzi.sha256, '--project', WISLA.id, '--apply'],
    );
    const decyzje = readFileSync(join(wisla.repo, 'stonekeep.policy.yaml'), 'utf8');
    sprawdz(
      decyzje.includes('orders.telefon_odbiorcy') && !decyzje.includes('users.pesel'),
      'do zasad trafiło tylko dopuszczone pole',
    );
    sprawdz(tekst.includes('[niedopuszczone]'), 'właścicielka czegoś nie dopuściła');
    // A panel from before that knows no opinion. The file of this example always has one.
    if (json(odpowiedzi.plik).opinia)
      sprawdz(/Opinia IOD z [\d-]+: odradzam/.test(tekst), 'opinia IOD stoi obok decyzji');
    krok('Sklep Wisła: telefon dopuszczony z celem i terminem; PESEL i usługa AI nie', 1);

    // The developer does what the owner decided: no PESEL, nothing to the AI service, no phone in the log.
    cpSync(join(HERE, 'wydania/po-decyzji/src'), join(wisla.repo, 'src'), { recursive: true });
    const zamien = (plik, co, na) => {
      const f = join(wisla.repo, plik);
      const t = readFileSync(f, 'utf8');
      sprawdz(t.includes(co), `${plik}: jest co zmienić`);
      writeFileSync(f, t.replace(co, na));
    };
    zamien('migracje/002_wydanie_b.sql', 'ALTER TABLE users ADD COLUMN pesel varchar(11);\n', '');
    zamien(
      'stonekeep.connector.yaml',
      'anonymize: [adres_dostawy]',
      'anonymize: [adres_dostawy, telefon_odbiorcy]',
    );

    const regula = readFileSync(join(KLIENCI, 'wisla/regula-telefon-odbiorcy.yaml'), 'utf8');
    appendFileSync(join(wisla.repo, 'retencja/reguly.yaml'), regula.replace(/^(?=.)/gm, '  '));

    // --- 4. the map and the notice
    czesc('4. Mapa danych i informacja dla osób');
    await stonekeep(wisla.repo, 0, 'scan');
    const pola = json(join(wisla.repo, 'stonekeep-datamap.json')).fields.map((f) => f.id);
    sprawdz(
      pola.includes('orders.telefon_odbiorcy') && !pola.includes('users.pesel'),
      'mapa ma nowe pole i nie ma numeru PESEL',
    );
    const luki = await stonekeep(wisla.repo, 1, 'przejrzystosc', 'rozbieznosci');
    sprawdz(luki.includes('orders.telefon_odbiorcy'), 'informacja nie mówi o nowym polu');
    krok('Mapa ma nowe pole. Informacja dla osób jeszcze o nim nie mówi', 1);
    cpSync(join(KLIENCI, 'wisla/informacja-2.md'), join(wisla.repo, 'informacja.md'));
    await stonekeep(wisla.repo, 0, ...info, '2');
    await stonekeep(
      wisla.repo,
      0,
      ...[
        'przejrzystosc',
        'potwierdz',
        '--przeniesione',
        '--release',
        '2',
        '--role',
        'właścicielka sklepu',
      ],
    );
    sprawdz((await potwierdzInformacje('2')) > 0, 'nowe zdania czekały na człowieka');
    await stonekeep(wisla.repo, 0, 'przejrzystosc', 'rozbieznosci');
    krok('Nowa wersja informacji: zdania potwierdzone, kolejka rozbieżności pusta', 0);
    wisla.wyslij('Decyzje właścicielki, informacja w wersji 2');
    ci = github();
    sprawdz(ci.code === 0 && ci.steps.length === 3, `GitHub po decyzjach\n${ci.steps.at(-1).text}`);
    krok('Sklep Wisła, GitHub Actions: po decyzjach ta sama kontrola przechodzi', ci.code);
    git(wisla.repo, 'switch', '-q', 'main');
    git(wisla.repo, 'merge', '-q', '--ff-only', galaz);
    git(wisla.repo, 'push', '-q', 'origin', 'main');

    // --- 5. a questionnaire
    czesc('5. Ankieta od kontrahenta');
    const ankieta = (kod, ...args) => stonekeep(wisla.repo, kod, 'ankieta', ...args);
    await ankieta(
      0,
      ...['import', 'ankieta/kwestionariusz-dostawcy.csv'],
      ...['--client', 'Hurtownia Bałtyk (przykład)', '--project', 'Ankieta dostawcy'],
    );
    await ankieta(0, 'zaproponuj');
    const odpowiedz = ['odpowiedz', '1', '--role', 'właściciel mapy danych', '--status'];
    await ankieta(2, ...odpowiedz, 'potwierdzone');
    krok('Odpowiedź „potwierdzone” bez dowodu jest odrzucona', 2);
    const dowod = json(join(wisla.repo, 'stonekeep.ankieta.json')).evidence.find(
      (e) => e.kind === 'mapa-danych',
    );
    sprawdz(dowod !== undefined, 'mapa danych jest dowodem');
    await ankieta(
      0,
      ...[...odpowiedz, 'potwierdzone', '--evidence', dowod.id],
      ...['--answer', 'Dane klientów sklepu i nabywców na fakturach. Lista pól jest w mapie.'],
    );
    const pakiet = join(wisla.raporty, 'ankieta');
    await ankieta(0, 'pakiet', '-o', pakiet);
    await ankieta(0, 'weryfikuj', pakiet);
    const { counts, questions } = json(join(pakiet, 'MANIFEST.json'));
    sprawdz(counts['potwierdzone'] === 1, 'potwierdzona jest jedna odpowiedź');
    const ruszony = join(wisla.raporty, 'ankieta-zmieniona');
    cpSync(pakiet, ruszony, { recursive: true });
    writeFileSync(join(ruszony, 'PODSUMOWANIE.md'), 'Wszystko potwierdzone.\n');
    await ankieta(1, 'weryfikuj', ruszony);
    rmSync(ruszony, { recursive: true });
    const plikAnkiety = join(wisla.doPanelu, 'ankieta.json');
    const typAnkieta = ['panel', 'plik', '--typ', 'ankieta', '--project', WISLA.id];
    const podpisany = ['--key', klucz, '-o', plikAnkiety];
    await stonekeep(wisla.repo, 0, ...typAnkieta, '--folder', pakiet, ...podpisany);
    await ludzie.ankieta({ klient: wisla, plik: plikAnkiety });
    krok(
      `Pakiet gotowy: 1 z ${questions} odpowiedzi ma dowód, reszta czeka na ludzi. Zmieniony plik jest wykryty`,
      0,
    );

    // --- 6. the request
    czesc(
      '6. Wniosek o usunięcie danych: baza, GetResponse, Fakturownia, PayU, Przelewy24 (atrapy)',
    );
    const wniosek = join(wisla.raporty, 'wniosek');
    const zgody = [];
    /** The case report and the file for the panel about one run. `kod`: 0 when it can be closed. */
    const plikSprawy = async ({ nr, przebiegu, kod, wiecej = [], decyzje = [] }) => {
      const dom = join(wisla.raporty, `sprawa-${nr}`);
      mkdirSync(dom);
      const ocena = join(dom, 'ocena.json');
      writeFileSync(
        ocena,
        await stonekeep(wisla.repo, kod, 'request-status', przebiegu, ...decyzje, '--json'),
      );
      const raport = join(dom, 'raport');
      await stonekeep(
        wisla.repo,
        0,
        ...['report', 'create', '--client', WISLA.nazwa, '--project', WISLA.id],
        ...['--labels', join(HERE, 'projekt/nazwy.yaml'), '--case', 'WISLA-DEMO-1'],
        ...['--deletion', przebiegu, '--demonstration', '-o', raport],
        ...[...wiecej, ...decyzje],
      );
      const osoba = join(dom, 'osoba-do-sprawdzenia.txt');
      writeFileSync(osoba, `${OSOBA.join('\n')}\n`);
      const plik = join(wisla.doPanelu, `sprawa-${nr}.json`);
      await stonekeep(
        wisla.repo,
        0,
        ...['panel', 'plik', '--typ', 'sprawa', '--project', WISLA.id, '--raport', przebiegu],
        ...['--ocena', ocena, '--folder', raport, '--osoba', osoba, '--key', klucz, '-o', plik],
      );
      rmSync(osoba);
      return { plik, raport };
    };
    const sprawa = await przeprowadz({
      out: wniosek,
      projekt: wisla.repo,
      dane: `UPDATE orders SET telefon_odbiorcy = CASE user_id WHEN 1 THEN '+48 000 000 191' ELSE '+48 000 000 292' END;`,
      say: (line) => line.trim() && say(`   ${line.trim()}`),
      zgoda: async (kodPlanu, nr) => {
        await ludzie.zgoda({ klient: wisla, kodPlanu, nr });
        zgody.push(kodPlanu);
      },
      poPrzebiegu: async (przebiegu, nr) => {
        // Whoever approved a code has to find exactly that code in the report of the run.
        sprawdz(
          json(przebiegu).plan.code === zgody.at(-1),
          `raport ${nr} podaje zatwierdzony kod planu`,
        );
        if (nr !== 1) return;
        const { plik } = await plikSprawy({ nr, przebiegu, kod: 4 });
        await ludzie.sprawa({ klient: wisla, plik, koniec: false });
      },
    });
    sprawdz(
      zgody.length === 3 && zgody[0] !== zgody[1],
      'po częściowej awarii kod planu jest nowy',
    );
    krok(
      'Przed każdym z trzech uruchomień pytanie o zgodę. Po częściowej awarii kod planu jest nowy',
    );

    // --- 7. the report
    czesc('7. Raport');
    writeFileSync(join(wniosek, 'sprawa.json'), `${JSON.stringify(sprawa.sprawa, null, 2)}\n`);
    const { plik, raport } = await plikSprawy({
      nr: 3,
      przebiegu: join(wniosek, 'raport-3.json'),
      kod: 0,
      wiecej: ['--case-file', join(wniosek, 'sprawa.json')],
      decyzje: ['--decisions', join(wniosek, 'decyzje.yaml')],
    });
    await stonekeep(wisla.repo, 0, 'report', 'sign', raport, '--key', klucz);
    const sprawdzPodpis = ['report', 'verify', raport, '--public-key', `${klucz}.pub`];
    await stonekeep(wisla.repo, 0, ...sprawdzPodpis);
    const strona = join(raport, 'raport-dla-klienta.html');
    const przedtem = readFileSync(strona);
    writeFileSync(strona, `${przedtem.toString('utf8')} `);
    await stonekeep(wisla.repo, 10, ...sprawdzPodpis);
    writeFileSync(strona, przedtem);
    await ludzie.sprawa({ klient: wisla, plik, koniec: true });
    krok('Raport sprawy podpisany. Jedna dopisana spacja unieważnia podpis', 10);

    // --- 8. the boundary
    czesc('8. Granica między klientami');
    sprawdz((await stanFali()) === falaPrzed, 'baza księgarni nie zmieniła się');
    const pliki = granica(out, (k) => git(join(out, k.id, 'projekt'), 'log', '-p', '--all'));
    krok(
      `Przejrzane pliki: ${pliki}, razem z historią obu repozytoriów. Niczego o drugim kliencie; baza księgarni bez zmian`,
    );
    const ostatnieCi = gitlab();
    sprawdz(ostatnieCi.code === 1, 'zmiana księgarni nadal czeka na jej właściciela');
    krok('Decyzja w sklepie nie odblokowała zmiany w księgarni', ostatnieCi.code);
  } finally {
    await baza.close();
  }
  return { symulacja: true, chmuroweRunnery: false, kroki, klienci: { wisla, fala } };
}

/** Looks for words of the other client in every file of each one. Returns how many files were read. */
export function granica(out, historia) {
  let liczba = 0;
  for (const [k, obcy] of [
    [WISLA, FALA],
    [FALA, WISLA],
  ]) {
    const dom = join(out, k.id);
    const teksty = [['historia repozytorium', historia(k)]];
    for (const e of readdirSync(dom, { recursive: true, withFileTypes: true })) {
      const f = join(e.parentPath, e.name);
      // Objects of git are packed; `git log -p` above reads them.
      if (e.isFile() && !/[\\/](\.git|zdalne\.git)([\\/]|$)/.test(f))
        teksty.push([relative(out, f), `${e.name}\n${readFileSync(f, 'utf8')}`]);
    }
    for (const [gdzie, tekst] of teksty) {
      sprawdz(!ZNAKI[obcy.id].test(tekst), `${gdzie}: jest tu coś o innym kliencie`);
      liczba += 1;
    }
    sprawdz(
      teksty.some(([, t]) => ZNAKI[k.id].test(t)),
      `${k.nazwa}: znaki klienta są prawdziwe`,
    );
    for (const e of readdirSync(join(dom, 'do-panelu')))
      sprawdz(
        !/krzemieniecka|example\.test/i.test(readFileSync(join(dom, 'do-panelu', e), 'utf8')),
        `${e}: w pliku dla panelu nie ma danych osoby`,
      );
  }
  return liczba;
}

/** The command line: the check of the computer, the folder, the run. Shared with a run on a panel. */
export async function polecenie({
  domyslny,
  args = process.argv.slice(2),
  opcje = {},
  budowa = BUDOWA,
  porty,
  run,
}) {
  const say = (line) => process.stdout.write(`${line}\n`);
  const { values } = parseArgs({
    args,
    options: { ...opcje, out: { type: 'string' }, reset: { type: 'boolean', default: false } },
  });
  const out = resolve(values.out ?? domyslny);
  if (values.reset) {
    say(opisResetu(reset(out)));
    return;
  }
  const brak = await whatIsMissing({ out, builds: budowa, ports: porty ?? [0] });
  if (brak.length > 0)
    throw new Error(`na tym komputerze brakuje:\n${brak.map((b) => `  - ${b}`).join('\n')}`);
  makeFolder(out);
  say('SYMULACJA. Firmy i osoby są zmyślone. Wszystko działa na tym komputerze.');
  try {
    const { kroki, ...reszta } = await run({ out, say });
    delete reszta.klienci;
    writeFileSync(join(out, 'wynik.json'), `${JSON.stringify({ ...reszta, kroki }, null, 2)}\n`);
  } finally {
    spisz(out); // also after a failure: the reset deletes only what is on this list
  }
  say(`\nGotowe. Pliki: ${out}\nŻeby je usunąć, uruchom to samo polecenie z --reset.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  polecenie({ domyslny: 'stonekeep-przebieg', run: przebieg }).catch((error) => {
    process.stderr.write(`Przebieg nie doszedł do końca: ${error.message}\n`);
    process.exitCode = 1;
  });
