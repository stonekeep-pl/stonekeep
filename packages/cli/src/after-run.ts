/**
 * What a person reads first and last about a real deletion: that it succeeded although the request is still
 * open, when her data were looked for, and where copies of them live on. Shared by `delete` and by
 * `request-status`, which reads a saved file, so nothing in it is trusted to have the right shape.
 */
import {
  groupNextActions,
  searchTime,
  systemNamePl,
  type AssessableReport,
  type RequestAssessment,
} from '@stonekeep/connectors';

type Connector = AssessableReport['connectors'][number];

const databaseOf = (report: Pick<AssessableReport, 'connectors'>): Connector | undefined =>
  report.connectors.find((c) => (c as Connector | null)?.connector === 'postgres');

const rowsPl = (n: number): string => {
  const few = n % 10 >= 2 && n % 10 <= 4 && !(n % 100 >= 12 && n % 100 <= 14);
  return `${n} ${n === 1 ? 'wiersz' : few ? 'wiersze' : 'wierszy'}`;
};

/** Rows the real run changed in the database, or undefined when anything speaks against "it succeeded". */
function changedRows(
  report: Pick<AssessableReport, 'connectors' | 'dryRun'> & { status?: unknown; stopped?: unknown },
): number | undefined {
  const db = databaseOf(report);
  const steps: unknown = db?.database?.steps;
  if (
    (report as { dryRun?: unknown }).dryRun !== false ||
    report.status !== 'completed' ||
    report.stopped !== undefined ||
    db?.status !== 'succeeded' ||
    db.database?.subjectFound !== true ||
    db.database.unverified === true ||
    !Array.isArray(steps)
  )
    return undefined;
  let n = 0;
  for (const s of steps as ({ rows?: unknown; remaining?: unknown } | null)[]) {
    if (typeof s?.rows !== 'number' || (s.remaining ?? 0) !== 0) return undefined;
    n += s.rows;
  }
  // Kept records are in the steps with all their rows; `totalRows` counts those that were changed.
  const total: unknown = db.database.totalRows;
  const changed = typeof total === 'number' ? Math.min(n, total) : n;
  return changed > 0 ? changed : undefined;
}

/**
 * The first sentence. Exit code 4 and "the request cannot be closed yet" were read as a failure of a run that
 * had deleted everything it promised. Undefined when it cannot be said, also when the file contradicts itself.
 */
export function succeededPl(
  report: Pick<AssessableReport, 'connectors' | 'dryRun'> & {
    status?: unknown;
    stopped?: unknown;
    mode?: unknown;
  },
  request: RequestAssessment,
  /** This command ends with code 4 when the request is open. */
  endsWith4: boolean,
): string | undefined {
  const rows = changedRows(report);
  if (rows === undefined || request.problems !== undefined) return undefined;
  const done = `${report.mode === 'anonymize' ? 'Czyszczenie danych' : 'Usuwanie'} w bazie się udało: ${rowsPl(rows)}.`;
  if (request.canConfirm) return done;
  const open = [
    ...new Set(
      groupNextActions(request.nextActions).map((a) =>
        [
          ...(a.connector === undefined ? [] : [systemNamePl(a.connector, report.connectors)]),
          ...(a.resource === undefined ? [] : [a.resource]),
        ].join(': '),
      ),
    ),
  ].filter((name) => name !== '');
  const shown = open.slice(0, 5);
  const more = open.length - shown.length;
  return (
    `${done} Wniosek jest jeszcze otwarty, bo człowiek musi coś sprawdzić albo zatwierdzić` +
    `${shown.length > 0 ? `: ${shown.join('; ')}${more > 0 ? ` i jeszcze ${more}` : ''}` : ''}.` +
    (endsWith4 ? ' Tylko to znaczy kod wyjścia 4: nie jest to błąd usuwania.' : '')
  );
}

/** When her data were looked for. `undefined` when nobody looked: a run that found nobody or stopped before. */
export function searchedAtPl(
  report: Pick<AssessableReport, 'connectors' | 'dryRun'>,
): string | undefined {
  const database = databaseOf(report)?.database;
  if (database?.subjectFound !== true) return undefined;
  const at = searchTime(database.searchedAt);
  if (at === undefined)
    return 'Raport nie podaje, o której szukano danych tej osoby w bazie: zapisała go starsza wersja programu. Zapisów późniejszych niż szukanie nie obejmuje.';
  return (report as { dryRun?: unknown }).dryRun === false
    ? `Danych tej osoby szukano w bazie ${at.day} o ${at.time} (czas polski), przed zmianą. Późniejszych zapisów to nie obejmuje: jeśli w tym czasie działał sklep albo import, sprawdź tabele bez powiązania jeszcze raz.`
    : `Danych tej osoby szukano w bazie ${at.day} o ${at.time} (czas polski). Późniejszych zapisów to nie obejmuje.`;
}

/**
 * Where her data live on after a real run, and what to do after a restore. SQLite has its own text about the
 * file (`sqlite-pl.ts`).
 */
export function copiesPl(
  report: Pick<AssessableReport, 'connectors' | 'dryRun'>,
): string | undefined {
  const db = databaseOf(report);
  const server = (db as { server?: unknown } | undefined)?.server ?? db?.database?.server;
  if (
    (report as { dryRun?: unknown }).dryRun !== false ||
    db?.status !== 'succeeded' ||
    db.database?.subjectFound !== true ||
    server === 'sqlite'
  )
    return undefined;
  const log =
    server === undefined ? 'archiwum dziennika bazy (WAL)' : 'dziennik binarny serwera (binlog)';
  return (
    `Czego ten przebieg nie zmienił i nie widzi: kopie zapasowe, ${log} i repliki, które się spóźniają. Dane tej osoby nadal tam są. Usuń je także stamtąd, a gdzie się nie da, zapisz w sprawie dlaczego i kiedy ta kopia wygaśnie.\n` +
    'Po odtworzeniu bazy z kopii sprzed usunięcia dane tej osoby wrócą. Usuń je wtedy jeszcze raz (nowa próba, potem --apply), zanim ktokolwiek zacznie z tej bazy korzystać: później jej numer może mieć już inna osoba. To nie zastępuje usunięcia danych z kopii.'
  );
}
