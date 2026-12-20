/**
 * One meaning has one name in every command. What an option was called before still works, is not in the help
 * and prints nothing: scripts of others use it.
 */
export const OLD_NAMES = {
  przejrzystosc: {
    kto: 'role',
    powod: 'reason',
    termin: 'due',
    'na-dzien': 'date',
    mapa: 'datamap',
    wersja: 'release',
  },
  wydanie: { output: 'out', version: 'release' },
  panel: { typ: 'type', raport: 'report', ocena: 'status', osoba: 'person', output: 'out' },
} as const satisfies Record<string, Readonly<Record<string, string>>>;

/** The arguments of one command with the names of today. */
export function withNewNames(command: keyof typeof OLD_NAMES, args: readonly string[]): string[] {
  const names = new Map<string, string>(Object.entries(OLD_NAMES[command]));
  const end = args.indexOf('--');
  return args.map((arg, n) => {
    const [, name = '', value = ''] = /^--([a-z-]+)(=[\s\S]*)?$/.exec(arg) ?? [];
    const now = end >= 0 && n > end ? undefined : names.get(name);
    return now === undefined ? arg : `--${now}${value}`;
  });
}
