/**
 * Where a deletion works: which database, and which services outside it. Every output says it, and a change
 * needs both said back by a person: the wrong address changed 13 rows with exit code 0, and a restored copy
 * with the settings of production reaches the real services.
 */
import { StonekeepError, printable } from '@stonekeep/core';
import type { DatabaseTarget } from '@stonekeep/core/engine';

const SERVER_PL: Readonly<Record<DatabaseTarget['server'], string>> = {
  postgresql: 'PostgreSQL',
  mysql: 'MySQL',
  mariadb: 'MariaDB',
  sqlite: 'SQLite',
};

/** From a run or from a saved file, so every part may be anything. */
export function targetPl(value: unknown): string | undefined {
  const t = value as Partial<Record<keyof DatabaseTarget, unknown>> | null | undefined;
  if (typeof t?.database !== 'string') return undefined;
  const kind = SERVER_PL[t.server as DatabaseTarget['server']] as string | undefined;
  const at =
    typeof t.host === 'string'
      ? `, serwer ${printable(t.host)}${typeof t.port === 'number' ? `:${t.port}` : ''}`
      : '';
  const user = typeof t.user === 'string' ? `, użytkownik ${printable(t.user)}` : '';
  const other =
    typeof t.inAddress === 'string' ? `, w adresie nazwana „${printable(t.inAddress)}”` : '';
  return `Baza danych: „${printable(t.database)}”${other}${kind === undefined ? '' : ` (${kind})`}${at}${user}.`;
}

export interface Service {
  name: string;
  type: string;
  environment?: 'live' | 'test' | undefined;
}
const ENVIRONMENT_PL = {
  live: 'PRAWDZIWE KONTO',
  test: 'środowisko testowe',
  unknown: 'nie widać, czy to konto testowe: traktuj je jak PRAWDZIWE',
} as const;

/** The services this run would change, one line each. Empty without any. */
export function servicesPl(services: readonly Service[], dryRun: boolean): string {
  return services.length === 0
    ? ''
    : `Usługi, które ten przebieg też ${dryRun ? 'zmieni' : 'zmienia'}: ${services.length}\n${services
        .map((s) => `  ${s.name}: ${ENVIRONMENT_PL[s.environment ?? 'unknown']}\n`)
        .join('')}`;
}

export interface Said {
  apply: boolean;
  json: boolean;
  /** `--database` */
  database?: string | undefined;
  /** `--services` */
  services?: string[] | undefined;
  onlyDatabase?: boolean | undefined;
}

const NOTHING = 'Niczego nie zmieniono.';
const namesOf = (services: readonly Service[]): string => services.map((s) => s.name).join(',');

/**
 * What a command line has to hold where nobody can be asked. Before the first connection, so it does not know
 * the name of the database and only says where it stands.
 */
export function needsWords(flags: Said, services: readonly Service[], canAsk: boolean): void {
  if (flags.onlyDatabase && flags.services !== undefined)
    throw new StonekeepError('CONFIG', 'Podaj --services albo --only-database, nie oba naraz.');
  const given = flags.services
    ?.flatMap((s) => s.split(','))
    .map((s) => s.trim())
    .filter((s) => s !== '')
    .sort();
  const wanted = services.map((s) => s.name).sort();
  if (given !== undefined && given.join() !== wanted.join())
    throw new StonekeepError(
      'CONFIG',
      `${NOTHING} --services wymienia: ${given.map(printable).join(', ') || 'nic'}, a w konfiguracji są: ${wanted.join(', ') || 'żadne'}. Podaj dokładnie te, które mają się zmienić, albo --only-database.`,
    );
  if (!flags.apply || canAsk) return;
  const missing = [
    ...(flags.database === undefined
      ? [
          'nazwy bazy, którą zmienia: dodaj --database <nazwa>. Przeczytaj ją w pierwszych wierszach próby bez --apply i sprawdź, czy to ta baza',
        ]
      : []),
    ...(services.length > 0 && given === undefined
      ? [
          `zgody na zmiany w usługach poza bazą (${services.map((s) => `${s.name}: ${ENVIRONMENT_PL[s.environment ?? 'unknown']}`).join('; ')}): dodaj --services ${namesOf(services)}. Na odtworzonej kopii bazy usługi też są prawdziwe: wtedy dodaj --only-database`,
        ]
      : []),
  ];
  if (missing.length > 0)
    throw new StonekeepError(
      'CONFIG',
      `${NOTHING} Bez terminala, w którym można zapytać, --apply wymaga ${missing.join('. Wymaga też ')}.`,
    );
}

/** `--database` against the name the server gives. Also in a dry run: a wrong address is seen earlier. */
export function assertDatabase(flags: Said, target: DatabaseTarget | undefined): void {
  if (flags.database === undefined || target === undefined) return;
  if (flags.database.trim() !== target.database)
    throw new StonekeepError(
      'SAFETY',
      `${NOTHING} W --database podano „${printable(flags.database)}”, a adres prowadzi gdzie indziej. ${targetPl(target) ?? ''} Sprawdź adres bazy w zmiennej środowiskowej.`,
    );
}

const YES = /^(?:t|tak|y|yes)$/i;

/**
 * Asks for what the command line did not say. The name of the database is shown above and is not in the
 * question: whoever types it has read it. Undefined: go on.
 */
export async function askWhere(
  flags: Said,
  target: DatabaseTarget,
  services: readonly Service[],
  ask: (question: string) => Promise<string>,
  show: (text: string) => void,
): Promise<'stopped' | undefined> {
  show(`\n${targetPl(target) ?? ''}\n${servicesPl(services, true)}`);
  if (services.length > 0 && flags.services === undefined) {
    const answer = await ask(
      'Zmienić dane tej osoby także w tych usługach? Na odtworzonej kopii bazy usługi też są prawdziwe, a tych zmian nie da się cofnąć. [tak/nie] ',
    );
    if (!YES.test(answer.trim())) {
      show(`${NOTHING} Samą bazę zmienisz, dodając do próby i do wykonania: --only-database\n`);
      return 'stopped';
    }
  }
  if (flags.database !== undefined) return undefined;
  const typed = await ask(
    'Wykonać dokładnie ten plan? Tego nie da się cofnąć. Wpisz nazwę bazy danych podaną wyżej: ',
  );
  if (typed.trim() === target.database) return undefined;
  show(`${NOTHING} To nie jest nazwa tej bazy.\n`);
  return 'stopped';
}
