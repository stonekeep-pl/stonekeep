/**
 * A word before a long run: on a big project or a far database nothing is printed for many seconds, and a
 * person cannot tell working from hanging. One line on stderr says what is happening, and it is wiped as soon
 * as the command prints anything or asks. Only where a person watches: a terminal, and no CI. A pipe, a file,
 * a log of a build and every result for a program (JSON, SARIF) never get it. The work of most commands is
 * synchronous, so nothing can be drawn while it runs: the word is said once, before.
 */

/** What the line needs of a stream; `process.stderr` has it. */
export interface StatusStream {
  isTTY?: boolean | undefined;
  columns?: number | undefined;
  write(text: string): unknown;
}

type Env = Readonly<Record<string, string | undefined>>;

/** Names by which the common build services say that nobody watches. */
const CI_NAMES = [
  'CI',
  'GITHUB_ACTIONS',
  'GITLAB_CI',
  'TF_BUILD',
  'JENKINS_URL',
  'TEAMCITY_VERSION',
];
const isSet = (value: string | undefined): boolean =>
  value !== undefined && value !== '' && value !== '0' && value.toLowerCase() !== 'false';

/** True where a line that is written and wiped again reaches a person and nothing else. */
export function watched(stream: StatusStream, env: Env): boolean {
  return (
    stream.isTTY === true && env['TERM'] !== 'dumb' && !CI_NAMES.some((name) => isSet(env[name]))
  );
}

export interface Status {
  /** Shows the text, in place of the one before. `''` wipes the line. Undefined where nobody watches. */
  say?: (text: string) => void;
  /** The same by the name of the work, as a command gives it (`Io.progress`). */
  working?: (what: Working | '', lang?: 'pl' | 'en') => void;
  /** Wipes the line, if one stands. */
  clear: () => void;
  /** A writer that wipes the line before its own text, so that no result ever stands behind it. */
  before: (write: (text: string) => void) => (text: string) => void;
}

export function statusLine(stream: StatusStream, env: Env): Status {
  let width = 0;
  const clear = (): void => {
    if (width === 0) return;
    // spaces, not an escape sequence: every terminal understands them
    stream.write(`\r${' '.repeat(width)}\r`);
    width = 0;
  };
  const say = (text: string): void => {
    clear();
    // one line, and never as wide as the terminal: a wrapped line cannot be wiped with spaces
    const line = (text.split('\n')[0] ?? '').slice(0, Math.max(0, (stream.columns ?? 80) - 1));
    if (line === '') return;
    stream.write(line);
    width = line.length;
  };
  return {
    ...(watched(stream, env)
      ? { say, working: (what, lang = 'pl') => say(what === '' ? '' : WORKING[lang][what]) }
      : {}),
    clear,
    before: (write) => (text) => {
      clear();
      write(text);
    },
  };
}

/** What a command may be doing while nothing is printed. */
export type Working = keyof (typeof WORKING)['pl'];

/** The words, by what is being done. Short: they have to fit a narrow terminal. */
export const WORKING = {
  pl: {
    schemas: 'Stonekeep: czytam schematy projektu...',
    compare: 'Stonekeep: czytam obie wersje projektu i jego kod...',
    discover: 'Stonekeep: łączę się z bazą i czytam listę tabel...',
    person: 'Stonekeep: łączę się z bazą i szukam danych tej osoby...',
    mask: 'Stonekeep: łączę się z bazami i czytam tabele...',
    breach: 'Stonekeep: łączę się z bazą i liczę rekordy...',
  },
  en: {
    schemas: 'Stonekeep: reading the schemas of the project...',
    compare: 'Stonekeep: reading both versions of the project and its code...',
    discover: 'Stonekeep: connecting to the database and reading its tables...',
    person: 'Stonekeep: connecting to the database and looking for this person...',
    mask: 'Stonekeep: connecting to the databases and reading the tables...',
    breach: 'Stonekeep: connecting to the database and counting records...',
  },
} as const;
