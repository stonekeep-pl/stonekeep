/**
 * `stonekeep wydanie`: the report of a release for the client, and beside it the technical file for
 * the engineers. Both come from the comparison that `stonekeep pr` makes, so they cannot disagree.
 */
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import {
  StonekeepError,
  commitDate,
  dateInZone,
  errorMessage,
  parseReportLabels,
  printable,
  printableText,
  renderChangeText,
} from '@stonekeep/core';
import {
  buildReleaseReport,
  collectReportContext,
  parseReleaseReport,
  releaseStateWord,
  renderReleaseReportHtml,
  writeReportFolder,
} from '@stonekeep/connectors';
import { compareRevisions } from './changes.js';
import { settledLanguage, typed, unexpected } from './hint.js';
import { mapProblemPl } from './parser-pl.js';
import { parseProblemPl } from './usage-pl.js';
import { withNewNames } from './option-names.js';
import { projectName } from './project-name.js';
import type { Io } from './index.js';

const HELP = `stonekeep wydanie: raport dla klienta o danych osobowych w nowej wersji (alias: release)

Porównuje bieżącą wersję z poprzednią i zapisuje krótki raport po polsku: co się zmieniło, co ustalono,
na co nikt jeszcze nie odpowiedział i kto ma zrobić następny krok. W raporcie nie ma ścieżek plików
ani wartości danych. Szczegóły dla programistów trafiają do osobnego folderu.

Użycie:
  stonekeep wydanie --base <wersja> --client <nazwa> -o <nowy folder>

Opcje:
  --base <ref>          Poprzednia wersja z lokalnego repozytorium, np. v1.4.0
  --client <nazwa>      Nazwa klienta
  --issuer <kto>        Kto przygotował raport: firma, rola, kontakt; stoi na początku raportu
  -o, --out <folder>    Nowy folder na raport dla klienta
  --technical <folder>  Nowy folder na szczegóły dla programistów; nie wysyłaj go klientowi
  --project <nazwa>     Nazwa projektu (domyślnie z pliku zasad, z ustawień, z package.json albo nazwa folderu)
  --release <nazwa>     Oznaczenie nowej wersji w raporcie, np. 1.5.0
  --previous <plik>     raport-wydania.json z poprzedniego raportu o tym samym wydaniu
  --labels <plik>       Nazwy tabel i pól zrozumiałe dla klienta
  -d, --datamap <plik>  Mapa danych, jeśli leży obok projektu
  --demonstration       Oznacz raport jako przykład

Kody wyjścia:
  0  raport powstał i nic nie blokuje wersji
  1  raport powstał, ale coś blokuje wersję albo porównanie jest niepełne
  2  raport nie powstał
`;

const MAX_INPUT_BYTES = 20 * 1024 * 1024;
/** The true names, each sign that could not be seen written as JSON writes it. */
const json = (value: unknown): string => `${printableText(JSON.stringify(value, null, 2))}\n`;

/** Today, or the fixed moment that reproducible builds use. */
function today(io: Io): string {
  const seconds = io.env['SOURCE_DATE_EPOCH'];
  if (seconds === undefined || seconds === '') return dateInZone(new Date().toISOString());
  if (!/^\d{1,11}$/.test(seconds))
    throw new StonekeepError('CONFIG', 'SOURCE_DATE_EPOCH must be a number of seconds');
  return dateInZone(new Date(Number(seconds) * 1000).toISOString());
}

const inside = (parent: string, child: string): boolean => {
  const r = relative(parent, child);
  return r === '' || (!r.startsWith('..') && !isAbsolute(r));
};

const RELEASE_OPTIONS = {
  base: { type: 'string' },
  client: { type: 'string' },
  issuer: { type: 'string' },
  out: { type: 'string', short: 'o' },
  technical: { type: 'string' },
  project: { type: 'string' },
  release: { type: 'string' },
  previous: { type: 'string' },
  labels: { type: 'string' },
  datamap: { type: 'string', short: 'd' },
  demonstration: { type: 'boolean', default: false },
  help: { type: 'boolean', short: 'h', default: false },
} as const;

/**
 * About the texts of the report, not about the columns of the schema: `imie` and `nazwisko` as names of
 * fields are recognised, and a name that somebody typed into an answer or a name of a client is not.
 */
export const NAMES_NOTE_PL =
  'Uwaga: w tekstach, które trafiają do raportu (odpowiedzi z zasad, nazwa klienta i projektu, nazwy plików), program nie rozpoznaje wpisanych tam imion ani nazwisk. To nie dotyczy pól schematu: te rozpoznaje po nazwach. Przeczytaj raport, zanim go wyślesz.';

export async function runReleaseCommand(args: readonly string[], io: Io): Promise<number> {
  const fail = (message: string): number => {
    io.stderr(`error: ${typed(message, io.env)}\n`);
    return 2;
  };
  let values;
  try {
    ({ values } = parseArgs({
      args: withNewNames('wydanie', args),
      strict: true,
      options: RELEASE_OPTIONS,
    }));
  } catch (error) {
    return fail(
      settledLanguage(undefined, io.cwd) === 'en'
        ? errorMessage(error)
        : parseProblemPl(error, Object.keys(RELEASE_OPTIONS)),
    );
  }
  if (values.help) {
    io.stdout(typed(HELP, io.env));
    return 0;
  }
  const { base, client, out: output } = values;
  if (!base || !client || !output)
    return fail(
      'podaj --base, --client i -o, np. stonekeep wydanie --base v1.0 --client "Sklep" -o raport',
    );
  const read = (file: string, what: string): string => {
    const path = resolve(io.cwd, file);
    const found = existsSync(path) ? statSync(path) : undefined;
    if (!found?.isFile()) throw new StonekeepError('CONFIG', `${what} not found: ${file}`);
    if (found.size > MAX_INPUT_BYTES) throw new StonekeepError('CONFIG', `${what} is too large`);
    return readFileSync(path, 'utf8');
  };
  const target = resolve(io.cwd, output);
  const technical = values.technical === undefined ? undefined : resolve(io.cwd, values.technical);
  if (technical !== undefined) {
    if (inside(target, technical) || inside(technical, target))
      return fail('szczegóły techniczne i raport dla klienta muszą być w osobnych folderach');
    if (existsSync(technical)) return fail('folder na szczegóły techniczne musi być nowy');
  }
  try {
    const day = today(io);
    io.progress?.('compare', settledLanguage(undefined, io.cwd) === 'en' ? 'en' : 'pl');
    const { config, changes, review, proposed, checked } = await compareRevisions(io.cwd, {
      base,
      today: day,
      datamap: values.datamap === undefined ? undefined : resolve(io.cwd, values.datamap),
    });
    const context = collectReportContext(io.cwd);
    const on = (commit: string | null | undefined): string | null =>
      commit ? commitDate(io.cwd, commit) : null;
    const { report, numbered } = buildReleaseReport({
      client,
      issuer: values.issuer,
      project: values.project ?? proposed?.policy.project ?? projectName(config, io),
      today: day,
      from: { label: base, on: on(review.base.commit) },
      to: {
        label:
          values.release ??
          (context.dirty
            ? 'wersja ze zmianami, których nie ma jeszcze w repozytorium'
            : 'bieżąca wersja'),
        on: context.dirty ? null : on(context.commit),
      },
      review: changes,
      fields: [
        ...review.base.map.fields,
        ...review.head.map.fields,
        ...checked.toCheck,
        ...checked.identities.filter((f) => changes.record?.includes(f.id) === true),
        ...checked.notAssessed.map(({ table }) => {
          const [entity = table, schema] = table.replace(/^.*\//, '').split('.').reverse();
          return { id: `${table}.*`, entity, field: '*', ...(schema !== undefined && { schema }) };
        }),
      ],
      technical: technical !== undefined,
      policy: review.head.policy,
      responsible: proposed?.policy.setBy,
      labels:
        values.labels === undefined
          ? undefined
          : parseReportLabels(read(values.labels, 'Labels file')),
      previous:
        values.previous === undefined
          ? undefined
          : parseReleaseReport(read(values.previous, 'Previous report')),
      demonstration: values.demonstration,
    });
    const written = writeReportFolder(
      target,
      [
        { path: 'raport-wydania.html', content: renderReleaseReportHtml(report) },
        { path: 'raport-wydania.json', content: json(report) },
      ],
      { project: report.project, caseNumber: null, runId: null, simulation: report.simulation },
    );
    if (technical !== undefined) {
      mkdirSync(technical, { recursive: true });
      const entries = numbered.map(({ no, item }) => ({ no, ...item }));
      writeFileSync(
        join(technical, 'szczegoly-techniczne.json'),
        json({
          version: 1,
          kind: 'release-details',
          clientReport: written.manifestSha256,
          commit: context.commit,
          dirty: context.dirty,
          tool: context.tool,
          entries,
          review: changes,
        }),
        { flag: 'wx' },
      );
      const lines = entries.map(
        (e) =>
          `${e.no}  ${printable(`${e.fieldId}${e.recipient ? ` -> ${e.recipient}` : ''}  ${e.location ? `${e.location.file}:${e.location.line}` : '-'}`)}`,
      );
      writeFileSync(
        join(technical, 'szczegoly-techniczne.txt'),
        printableText(
          `Dla zespołu programistów. Nie wysyłaj klientowi.\n\n${lines.join('\n')}\n\n${renderChangeText(changes)}`,
        ),
        { flag: 'wx' },
      );
    }
    io.stdout(
      `Raport wydania: ${relative(io.cwd, target) || output}\n${releaseStateWord(report)}\n`,
    );
    for (const gap of report.gaps) io.stdout(`  brakuje: ${printable(gap)}\n`);
    for (const e of report.entries)
      io.stdout(
        `  ${e.no} [${{ stopped: 'zatrzymane', open: 'do decyzji', settled: 'ustalone' }[e.state]}] ${printable(`${e.what}: ${e.about}${e.to ? `, dokąd: ${e.to}` : ''}`)}\n`,
      );
    io.stdout(
      `Suma kontrolna raportu (SHA-256): ${written.manifestSha256}\nZapisz ją albo wyślij klientowi osobno: pozwala sprawdzić, że raport nie został zmieniony.\n`,
    );
    // the report for the client names no files, and whoever runs this has to know which one
    for (const gap of changes.gaps) io.stderr(`Dla zespołu: ${printable(gap)}\n`);
    io.stderr(`${NAMES_NOTE_PL}\n`);
    return changes.ok && report.state !== 'incomplete' ? 0 : 1;
  } catch (error) {
    if (!(error instanceof StonekeepError)) return unexpected(error, io);
    const isEnglish = settledLanguage(undefined, io.cwd) === 'en';
    return fail(isEnglish ? error.message : mapProblemPl(error.message));
  }
}
