/**
 * `stonekeep pr --base <ref>`: what this change does to personal data and what the rules of the
 * client say about it. Local git objects and files only.
 *
 * Exit codes, the same as of `check`: 0 nothing blocks (a review may still be required), 1 something
 * blocks or the comparison is not complete, 2 the command could not run.
 */
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import {
  StonekeepError,
  changeToGithub,
  changeToGitlab,
  changeToSarif,
  errorMessage,
  renderChangeMarkdown,
  renderChangeText,
  type ChangeReview,
} from '@stonekeep/core';
import { compareRevisions } from './changes.js';
import { settledLanguage, typed, unexpected } from './hint.js';
import { mapProblemPl } from './parser-pl.js';
import { parseProblemPl } from './usage-pl.js';
import type { Io } from './index.js';
import { resultProblem, saveResult } from './save-result.js';

const FORMATS = ['text', 'markdown', 'json', 'sarif', 'github', 'gitlab'] as const;
type PrFormat = (typeof FORMATS)[number];

const HELP = `stonekeep pr: co ta zmiana robi z danymi osobowymi (alias: zmiany)

Porównuje bieżącą wersję z wersją bazową i pokazuje nowe pola, nowych odbiorców, przekazania do AI,
zdjęte maskowanie i zmiany okresów. Każdą zmianę ocenia według zasad klienta z pliku
stonekeep.change-policy.yaml: pokaż, wymagaj przeglądu albo zablokuj. Niczego nie wysyła.

Użycie:
  stonekeep pr [katalog] --base <gałąź lub wersja>

Opcje:
  --base <ref>          Wersja bazowa z lokalnego repozytorium, np. origin/main
  --format <f>          text (domyślnie), markdown, json, sarif, github, gitlab
  --zapisz <f>=<plik>   Zapisz też wynik w innym formacie; można podać kilka razy
  --przeglad-zatrzymuje Zakończ kodem 1 także wtedy, gdy zmiana wymaga przeglądu
  --allow-incomplete    Przyjmij, że części plików schematu nie odczytano
  -c, --config <plik>   Konfiguracja projektu
  -d, --datamap <plik>  Mapa danych

Kody wyjścia:
  0  nic nie blokuje; zmiana może nadal wymagać przeglądu
  1  coś blokuje albo porównanie jest niepełne
  2  polecenia nie dało się wykonać, np. błędny plik zasad
`;

const isFormat = (f: string): f is PrFormat => (FORMATS as readonly string[]).includes(f);

export function renderChanges(
  changes: ChangeReview,
  format: PrFormat,
  pathPrefix?: string,
): string {
  const json = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;
  const o = { pathPrefix };
  switch (format) {
    case 'text':
      return renderChangeText(changes);
    case 'markdown':
      return renderChangeMarkdown(changes);
    case 'json':
      return json(changes);
    case 'sarif':
      return json(changeToSarif(changes, o));
    case 'github':
      return changeToGithub(changes, o);
    case 'gitlab':
      return json(changeToGitlab(changes, o));
  }
}

const PR_OPTIONS = {
  base: { type: 'string' },
  format: { type: 'string', default: 'text' },
  zapisz: { type: 'string', multiple: true, default: [] as string[] },
  'przeglad-zatrzymuje': { type: 'boolean', default: false },
  'allow-incomplete': { type: 'boolean', default: false },
  config: { type: 'string', short: 'c' },
  datamap: { type: 'string', short: 'd' },
  help: { type: 'boolean', short: 'h', default: false },
} as const;

export async function runPrCommand(args: readonly string[], io: Io): Promise<number> {
  const fail = (message: string): number => {
    io.stderr(`error: ${typed(message, io.env)}\n`);
    return 2;
  };
  let parsed;
  try {
    parsed = parseArgs({
      args: [...args],
      allowPositionals: true,
      strict: true,
      options: PR_OPTIONS,
    });
  } catch (error) {
    return fail(
      settledLanguage(undefined, io.cwd) === 'en'
        ? errorMessage(error)
        : parseProblemPl(error, Object.keys(PR_OPTIONS)),
    );
  }
  const { values, positionals } = parsed;
  if (values.help) {
    io.stdout(typed(HELP, io.env));
    return 0;
  }
  if (positionals.length > 1) return fail('podaj najwyżej jeden katalog projektu');
  if (!values.base) return fail('podaj wersję bazową, np. stonekeep pr --base origin/main');
  const { format } = values;
  if (!isFormat(format)) return fail(`nieznany --format (dozwolone: ${FORMATS.join(', ')})`);
  const files: { format: PrFormat; path: string }[] = [];
  for (const entry of values.zapisz) {
    const at = entry.indexOf('=');
    const f = entry.slice(0, at);
    if (at < 1 || !isFormat(f) || at === entry.length - 1)
      return fail(`--zapisz wymaga zapisu format=plik (formaty: ${FORMATS.join(', ')})`);
    files.push({ format: f, path: resolve(io.cwd, entry.slice(at + 1)) });
  }
  // said before the comparison, not after a minute of it
  const project = resolve(io.cwd, positionals[0] ?? '.');
  for (const f of files) {
    const problem = resultProblem(project, f.path);
    if (problem !== undefined) return fail(`--zapisz: ${problem}`);
  }
  try {
    const from = (p: string | undefined) => (p === undefined ? undefined : resolve(io.cwd, p));
    // a result for a program gets no word, also where a person happens to watch
    if (format === 'text' || format === 'markdown')
      io.progress?.('compare', settledLanguage(undefined, io.cwd) === 'en' ? 'en' : 'pl');
    const { changes, review } = await compareRevisions(resolve(io.cwd, positionals[0] ?? '.'), {
      base: values.base,
      config: from(values.config),
      datamap: from(values.datamap),
      allowIncomplete: values['allow-incomplete'],
    });
    for (const f of files)
      saveResult(project, f.path, renderChanges(changes, f.format, review.pathPrefix));
    io.stdout(renderChanges(changes, format, review.pathPrefix));
    if (!changes.ok) return 1;
    return values['przeglad-zatrzymuje'] && changes.decision === 'review' ? 1 : 0;
  } catch (error) {
    if (!(error instanceof StonekeepError)) return unexpected(error, io);
    const isEnglish = settledLanguage(undefined, io.cwd) === 'en';
    return fail(isEnglish ? error.message : mapProblemPl(error.message));
  }
}
