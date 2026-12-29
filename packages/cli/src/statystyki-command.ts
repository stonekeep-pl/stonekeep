/**
 * `stonekeep statystyki [foldery]`: one page with what the program stopped, what waits for people and what
 * is known about the data, for one project or for all clients of an agency. Counted from the files of each
 * project and its local git history: nothing was collected while people worked, and this command sends
 * nothing (`panel wyslij` sends the same JSON, when a person says so).
 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { StonekeepError, dateInZone, errorMessage, printableText } from '@stonekeep/core';
import { settledLanguage, typed, unexpected } from './hint.js';
import { parseProblemPl, polishOnlyProblem } from './usage-pl.js';
import type { Io } from './index.js';
import { resultProblem, saveResult } from './save-result.js';
import { collect, isMissing, type Statistics } from './stats/model.js';
import { GENERATOR, renderStatisticsHtml } from './stats/page.js';

const HELP = `stonekeep statystyki: strona z liczbami o pracy programu (alias: stats)

Liczy z tego, co projekt już ma: z plików na dysku i z lokalnej historii git. Program niczego nie zbiera
w trakcie pracy, a to polecenie niczego nie wysyła. Te same liczby wysyła agencji osobne polecenie,
stonekeep panel wyslij, po połączeniu projektu z panelem. Zmiany z historii ocenia na nowo obecną
wersją, według zasad zapisanych w każdej wersji, i mówi o tym na stronie. Brak źródła to „brak danych”,
a nie zero.

Użycie:
  stonekeep statystyki [folder ...] [-o <plik.html>]

Kilka folderów daje jedną stronę z filtrem projektu, na przykład dla wszystkich klientów agencji.

Opcje:
  -o, --out <plik>       Plik strony (domyślnie stonekeep-statystyki.html). Zastępuje tylko własny plik
  --json                 Wypisz te same liczby jako JSON zamiast zapisywać stronę
  --zapisz json=<plik>   Zapisz liczby jako JSON obok strony
  --miesiace <n>         Ile miesięcy historii czytać (domyślnie 12, najwyżej 36)
  --zmiany <n>           Oceń na nowo tylko tyle najnowszych zmian w każdym projekcie. Domyślnie
                         każdą zmianę z czytanych miesięcy; strona mówi, gdy coś zostało ucięte
  --limit-czasu <s>      Ile sekund wolno liczyć historię, razem (domyślnie 600). Jedna zmiana to
                         od 0,15 do 0,6 s; postęp jest wypisywany na stderr
  --przeglady <folder>   Folder w projekcie z zapisanymi wynikami stonekeep pr --format json
                         (domyślnie stonekeep-przeglady); data z początku nazwy pliku: RRRR-MM-DD
  --wnioski <folder>     Folder w projekcie z raportami wniosków osób: raporty stonekeep delete
                         i pliki spraw, także w podfolderach (domyślnie stonekeep-wnioski)

Kody wyjścia:
  0  strona albo JSON powstały
  2  polecenia nie dało się wykonać
`;

const OPTIONS = {
  out: { type: 'string', short: 'o' },
  json: { type: 'boolean', default: false },
  zapisz: { type: 'string' },
  miesiace: { type: 'string', default: '12' },
  zmiany: { type: 'string' },
  'limit-czasu': { type: 'string', default: '600' },
  przeglady: { type: 'string', default: 'stonekeep-przeglady' },
  wnioski: { type: 'string', default: 'stonekeep-wnioski' },
  lang: { type: 'string' },
  help: { type: 'boolean', short: 'h', default: false },
} as const;

/** Today, or the fixed moment that reproducible builds use. */
function today(io: Io): string {
  const seconds = io.env['SOURCE_DATE_EPOCH'];
  if (seconds === undefined || seconds === '') return dateInZone(new Date().toISOString());
  if (!/^\d{1,11}$/.test(seconds))
    throw new StonekeepError('CONFIG', 'SOURCE_DATE_EPOCH must be a number of seconds');
  return dateInZone(new Date(Number(seconds) * 1000).toISOString());
}

/** What decides which numbers are counted: the same for the page, for `--json` and for `panel wyslij`. */
export interface StatisticsChoice {
  miesiace: string;
  zmiany?: string | undefined;
  'limit-czasu': string;
  przeglady: string;
  wnioski: string;
}
export const STATISTICS_DEFAULTS: StatisticsChoice = {
  miesiace: '12',
  'limit-czasu': '600',
  przeglady: 'stonekeep-przeglady',
  wnioski: 'stonekeep-wnioski',
};

function checkFolders(values: StatisticsChoice): void {
  if (!/^[\w.-]+(?:\/[\w.-]+)*$/.test(values.przeglady) || values.przeglady.includes('..'))
    throw new StonekeepError(
      'CONFIG',
      '--przeglady to nazwa folderu wewnątrz projektu, np. stonekeep-przeglady',
    );
  if (!/^[\w.-]+(?:\/[\w.-]+)*$/.test(values.wnioski) || values.wnioski.includes('..'))
    throw new StonekeepError(
      'CONFIG',
      '--wnioski to nazwa folderu wewnątrz projektu, np. stonekeep-wnioski',
    );
}

/**
 * The numbers of these project folders and their JSON text, exactly as `statystyki --json` prints it.
 * `panel wyslij` sends this text and nothing else, so there is one place that makes it.
 */
export async function statisticsJson(
  roots: readonly string[],
  values: StatisticsChoice,
  io: Io,
): Promise<{ stats: Statistics; json: string }> {
  const number = (name: 'miesiace' | 'zmiany' | 'limit-czasu', min: number, max: number) => {
    const given = values[name] ?? '';
    const n = Number(given);
    if (!/^\d{1,5}$/.test(given) || n < min || n > max)
      throw new StonekeepError('CONFIG', `--${name} wymaga liczby od ${min} do ${max}`);
    return n;
  };
  checkFolders(values);
  const timed = (io.env['SOURCE_DATE_EPOCH'] ?? '') === '';
  const stats = await collect([...roots], {
    today: today(io),
    windowMonths: number('miesiace', 1, 36),
    ...(values.zmiany !== undefined && { maxChanges: number('zmiany', 0, 2000) }),
    progress: (line) => io.stderr(`statystyki: ${printableText(line)}\n`),
    seconds: number('limit-czasu', 1, 3600),
    reviewsFolder: values.przeglady,
    requestsFolder: values.wnioski,
    timed,
    warn: (line) => io.stderr(`uwaga: ${printableText(line)}\n`),
  });
  return { stats, json: `${printableText(JSON.stringify(stats, null, 2))}\n` };
}

export async function runStatisticsCommand(args: readonly string[], io: Io): Promise<number> {
  const fail = (message: string): number => {
    io.stderr(`error: ${typed(message, io.env)}\n`);
    return 2;
  };
  let parsed;
  try {
    parsed = parseArgs({ args: [...args], allowPositionals: true, strict: true, options: OPTIONS });
  } catch (error) {
    return fail(
      settledLanguage(undefined, io.cwd) === 'en'
        ? errorMessage(error)
        : parseProblemPl(error, Object.keys(OPTIONS)),
    );
  }
  const { values, positionals } = parsed;
  if (values.help) {
    io.stdout(typed(HELP, io.env));
    return 0;
  }
  const language = polishOnlyProblem('statystyki', values.lang);
  if (language !== undefined) return fail(language);
  try {
    const roots = (positionals.length === 0 ? ['.'] : positionals).map((p) => resolve(io.cwd, p));
    for (const root of roots)
      if (!statSync(root, { throwIfNoEntry: false })?.isDirectory())
        return fail(`nie ma takiego folderu projektu: ${root}`);
    if (new Set(roots).size !== roots.length) return fail('ten sam folder podano dwa razy');
    checkFolders(values);
    let jsonFile: string | undefined;
    if (values.zapisz !== undefined) {
      if (!values.zapisz.startsWith('json=') || values.zapisz.length === 5)
        return fail('--zapisz wymaga zapisu json=<plik>');
      jsonFile = resolve(io.cwd, values.zapisz.slice(5));
    }
    const out = resolve(io.cwd, values.out ?? 'stonekeep-statystyki.html');
    const writesPage = !values.json || values.out !== undefined;
    // said before the history is judged, not after it
    for (const [flag, path] of [
      ['--zapisz', jsonFile],
      ['--out', writesPage ? out : undefined],
    ] as const) {
      const problem = path === undefined ? undefined : resultProblem(io.cwd, path);
      if (problem !== undefined) return fail(`${flag}: ${problem}`);
    }
    if (writesPage && existsSync(out)) {
      // never over a file of somebody else: only over a page that this command wrote
      const head = statSync(out).isFile() ? readFileSync(out, 'utf8').slice(0, 2000) : '';
      if (!head.includes(GENERATOR))
        return fail(
          `${out} już istnieje i nie jest stroną tego polecenia. Podaj inny plik: -o <plik.html>`,
        );
    }
    const started = Date.now();
    const { stats, json } = await statisticsJson(roots, values, io);
    if (jsonFile !== undefined) saveResult(io.cwd, jsonFile, json);
    if (writesPage) saveResult(io.cwd, out, renderStatisticsHtml(stats));
    if (values.json) io.stdout(json);
    else {
      const without = stats.projects.filter((p) => isMissing(p.history)).length;
      io.stdout(
        `Zapisano ${out}. Projekty: ${stats.projects.length}${without > 0 ? `, bez historii git: ${without}` : ''}. Czas: ${((Date.now() - started) / 1000).toFixed(1)} s. Niczego nie wysłano.\n`,
      );
    }
    return 0;
  } catch (error) {
    if (!(error instanceof StonekeepError)) return unexpected(error, io);
    return fail(error.message);
  }
}
