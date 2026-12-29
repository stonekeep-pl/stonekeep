/**
 * „Ten sam schemat, nowy odbiorca”: pokaz na 90 sekund. Trzy stany jednego sklepu na jednej stronie:
 * było, ryzykowna zmiana, poprawione. Baza się nie zmienia. Zmienia się jeden plik, który wysyła znane
 * pole do nowego odbiorcy.
 *
 *   node examples/sklep-wisla/odbiorca.mjs [--out <nowy folder>]   przygotowuje stronę
 *   node examples/sklep-wisla/odbiorca.mjs --reset [--out <folder>] usuwa ją
 *   node examples/sklep-wisla/odbiorca.mjs --zapis                 odświeża zapis w odbiorca/zapis
 *
 * Strona pokazuje prawdziwe wyjście poleceń i słowa raportu. Gdy program powie co innego niż opowieść,
 * skrypt kończy się błędem i strona nie powstaje. Wszystkie dane są zmyślone, niczego nie wysyłamy.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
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
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { strona } from './odbiorca/strona.mjs';
import { makeFolder, opisResetu, reset, spisz, whatIsMissing } from './przebieg/srodowisko.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const CLI = join(HERE, '../../packages/cli/bin/stonekeep.js');
export const ZAPIS = join(HERE, 'odbiorca/zapis');
const PLIKI = ['pokaz.html', 'raport-ryzyko', 'raport-poprawka'];

/**
 * Zdania na stronie opisują tylko ten przykład. Gdy ktoś zmieni jego pliki, np. wyśle telefon przez funkcję
 * z innego pliku, program może tego nie zobaczyć, a strona powiedziałaby nieprawdę. Wtedy strona nie powstaje.
 */
const SUMA_PRZYKLADU = 'f5ba151f913c31d410f6ba19f43ca383694f4ef1fc57fdbaad421ef740ba8c2a';
const ZRODLA = [
  'projekt/migracje',
  'projekt/retencja/reguly.yaml',
  'wydania/a',
  'wydania/nazwy.yaml',
  'odbiorca/ryzyko',
  'odbiorca/poprawka',
];
export function sumaPrzykladu(katalog = HERE) {
  const pliki = ZRODLA.flatMap((z) => {
    const f = join(katalog, z);
    if (statSync(f).isFile()) return [z];
    return readdirSync(f, { recursive: true, withFileTypes: true })
      .filter((e) => e.isFile())
      .map((e) => relative(katalog, join(e.parentPath, e.name)).replaceAll('\\', '/'));
  }).sort();
  const h = createHash('sha256');
  for (const p of pliki)
    h.update(`${p}\n${readFileSync(join(katalog, p), 'utf8').replaceAll('\r\n', '\n')}\n`);
  return h.digest('hex');
}

const dzis = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Warsaw' }).format();
function sprawdz(warunek, co) {
  if (!warunek) throw new Error(`pokaz nie zgadza się z opowieścią: ${co}`);
}

/** Składa trzy stany w `out`. `dzien` (RRRR-MM-DD) trafia do raportów i na stronę. */
export function zbuduj(out, { dzien = dzis(), zapis = false } = {}) {
  if (sumaPrzykladu() !== SUMA_PRZYKLADU)
    throw new Error(
      `pliki przykładu są inne niż przygotowane, a zdania na stronie opisują tylko tamte. Przywróć pliki albo popraw zdania i wpisz nową sumę: ${sumaPrzykladu()}`,
    );
  const projekt = join(out, 'projekt');
  mkdirSync(projekt, { recursive: true });
  const env = {
    ...process.env,
    SOURCE_DATE_EPOCH: String(Date.parse(`${dzien}T11:00:00Z`) / 1000),
    GIT_AUTHOR_DATE: `${dzien}T12:00:00+01:00`,
    GIT_COMMITTER_DATE: `${dzien}T12:00:00+01:00`,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
  };
  const run = (program, args, kody) => {
    const r = spawnSync(program, args, { cwd: projekt, env, encoding: 'utf8', maxBuffer: 2 ** 26 });
    if (r.error) throw r.error;
    if (!kody.includes(r.status))
      throw new Error(`${args.slice(0, 2).join(' ')} (${r.status}): ${r.stderr}${r.stdout}`);
    return { kod: r.status, tekst: r.stdout.trimEnd() };
  };
  const git = (...args) =>
    run(
      'git',
      [
        ...['-c', 'user.name=Sklep', '-c', 'user.email=sklep@example.test'],
        ...['-c', 'core.autocrlf=false', ...args],
      ],
      [0],
    ).tekst;
  const stonekeep = (kod, ...args) => run(process.execPath, [CLI, ...args], [kod]);
  const zapisz = (nazwa) => {
    git('add', '-A');
    git('commit', '-q', '-m', nazwa);
    git('tag', nazwa);
  };
  /** Dokąd kod wysyła telefon klienta, według programu. */
  const dokad = () =>
    JSON.parse(stonekeep(0, 'flows', '--json').tekst)
      .findings.filter((f) => f.source.fieldIds.includes('users.telefon'))
      .map((f) => f.sink.recipient.name);

  git('init', '-q', '-b', 'main');
  for (const [z, na] of [
    ['projekt/migracje', 'migracje'],
    ['projekt/retencja/reguly.yaml', 'retencja/reguly.yaml'],
    ['wydania/a', '.'],
  ])
    cpSync(join(HERE, z), join(projekt, na), { recursive: true });
  run(process.execPath, [CLI, 'scan'], [0]);
  zapisz('przed');
  const bylo = {
    id: 'bylo',
    polecenie: 'stonekeep check --lang pl',
    ...stonekeep(0, 'check', '--lang', 'pl'),
  };
  bylo.dokad = dokad();
  sprawdz(bylo.dokad.join() === 'Kurier Bałtyk', 'telefon trafia tylko do kuriera');

  const zmiana = (id, zKtorego, wersja, kod, ...wiecej) => {
    cpSync(join(HERE, 'odbiorca', id), projekt, { recursive: true });
    zapisz(id);
    const baza = git('diff', '--stat', 'przed', id, '--', 'migracje', 'stonekeep-datamap.json');
    sprawdz(baza === '', 'baza i mapa danych są bez zmian');
    stonekeep(0, 'check');
    const pr = stonekeep(kod, 'pr', '--base', 'przed');
    const folder = join(out, `raport-${id}`);
    stonekeep(
      kod,
      ...['wydanie', '--base', 'przed', '--client', 'Sklep Wisła', '--version', wersja],
      ...['--issuer', 'Studio Fala, opiekun projektu (przykład)'],
      ...['--project', 'Sklep internetowy', '--labels', join(HERE, 'wydania/nazwy.yaml')],
      ...['--demonstration', '-o', folder, ...wiecej],
    );
    return {
      ...{ id, polecenie: 'stonekeep pr --base przed', ...pr, dokad: dokad() },
      diff: git('diff', '-U0', zKtorego, id, '--', 'src')
        .split('\n')
        .filter((l) => /^[+-](?![+-]{2} )/.test(l) && l.length > 1),
      raport: {
        ...JSON.parse(readFileSync(join(folder, 'raport-wydania.json'), 'utf8')),
        plik: `raport-${id}/raport-wydania.html`,
      },
    };
  };
  const ryzyko = zmiana('ryzyko', 'przed', 'z asystentem', 1);
  sprawdz(
    ryzyko.dokad.join() === 'Kurier Bałtyk,Asystent Fala' && ryzyko.tekst.includes('[zablokuj]'),
    'telefon miał trafić do usługi AI i zmiana jest zatrzymana',
  );
  sprawdz(ryzyko.raport.state === 'stopped', 'raport mówi: wersja zatrzymana');
  const poprzedni = join(out, 'raport-ryzyko/raport-wydania.json');
  const poprawka = zmiana('poprawka', 'ryzyko', 'po poprawce', 0, '--previous', poprzedni);
  sprawdz(poprawka.dokad.join() === 'Kurier Bałtyk', 'telefon trafia znowu tylko do kuriera');
  sprawdz(
    poprawka.diff.some((l) => l.includes('ASYSTENT_URL, { status: zamowienie.status }')),
    'asystent dostaje sam status',
  );
  sprawdz(
    poprawka.raport.state === 'no_change' && poprawka.raport.since.gone.length === 1,
    'raport mówi, co wycofano',
  );
  const html = strona({ dzien, zapis, stany: [bylo, ryzyko, poprawka] });
  writeFileSync(join(out, 'pokaz.html'), html);
  return { bylo, ryzyko, poprawka };
}

/** The saved copy for the day when something does not start. It opens without a server. */
export function zapiszKopie(cel = ZAPIS, dzien = dzis()) {
  const work = mkdtempSync(join(tmpdir(), 'stonekeep-odbiorca-'));
  try {
    zbuduj(work, { dzien, zapis: true });
    rmSync(cel, { recursive: true, force: true });
    mkdirSync(cel, { recursive: true });
    for (const p of PLIKI) cpSync(join(work, p), join(cel, p), { recursive: true });
    writeFileSync(join(cel, 'dzien.txt'), `${dzien}\n`);
  } finally {
    rmSync(work, { recursive: true, force: true, maxRetries: 5 });
  }
}

async function main() {
  const { values } = parseArgs({
    options: {
      out: { type: 'string', default: 'stonekeep-odbiorca' },
      reset: { type: 'boolean', default: false },
      zapis: { type: 'boolean', default: false },
    },
  });
  const out = resolve(values.out);
  const say = (line) => process.stdout.write(`${line}\n`);
  if (values.reset) return say(opisResetu(reset(out)));
  const brak = await whatIsMissing({
    out,
    builds: [
      { file: join(HERE, '../../packages/cli/dist/index.js'), how: 'pnpm install && pnpm build' },
    ],
  });
  if (brak.length > 0)
    throw new Error(
      `na tym komputerze brakuje:\n${brak.map((b) => `  - ${b}`).join('\n')}` +
        (existsSync(ZAPIS) ? `\nZapis wcześniejszego przebiegu: ${join(ZAPIS, 'pokaz.html')}` : ''),
    );
  if (values.zapis) {
    zapiszKopie();
    return say(`Odświeżono ${relative(process.cwd(), ZAPIS)}.`);
  }
  makeFolder(out);
  let r;
  try {
    r = zbuduj(out);
  } finally {
    spisz(out);
  }
  for (const s of Object.values(r)) say(`${s.id}: ${s.polecenie} (kod ${s.kod})`);
  say(`\nOtwórz: ${join(out, 'pokaz.html')}\nPo pokazie: to samo polecenie z --reset.`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1]))
  main().catch((error) => {
    process.stderr.write(`error: ${error.message}\n`);
    process.exitCode = 1;
  });
