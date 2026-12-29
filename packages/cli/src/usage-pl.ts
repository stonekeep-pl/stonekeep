/**
 * A mistake in what was typed, in Polish: a command or an option nobody knows, an option without its
 * value. With the nearest name that exists, when one is near enough to be meant.
 */
import { errorMessage } from '@stonekeep/core/scan';

/** How many slips of a finger apart: a letter too many, too few, another one, or two that changed places. */
function distance(a: string, b: string): number {
  let before: number[] = [];
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next[j] = Math.min(
        (row[j] ?? 0) + 1,
        (next[j - 1] ?? 0) + 1,
        (row[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        next[j] = Math.min(next[j] ?? 0, (before[j - 2] ?? 0) + 1);
    }
    before = row;
    row = next;
  }
  return row[b.length] ?? 0;
}

/**
 * The known name that the typed one is a slip of: one letter away for a short word, two for a longer one.
 * `undefined` when none is that near, or when two are equally near: a guess would only mislead.
 */
export function nearest(typed: string, known: Iterable<string>): string | undefined {
  const word = typed.toLowerCase();
  const limit = word.length <= 4 ? 1 : 2;
  let best: string | undefined;
  let least = limit + 1;
  let tie = false;
  for (const name of known) {
    const d = distance(word, name);
    if (d < least) [best, least, tie] = [name, d, false];
    else if (d === least && name !== best) tie = true;
  }
  return tie ? undefined : best;
}

/** `error: …` for a command that does not exist. */
export function unknownCommandPl(command: string, known: Iterable<string>): string {
  const meant = nearest(command, known);
  return `nieznane polecenie „${command}”${meant === undefined ? '' : `. Czy chodziło o „${meant}”?`}`;
}

/**
 * What `parseArgs` of Node.js refused, in Polish. `options`: the names this command knows, without `--`.
 * A sentence of Node.js that is not known here stays as it is.
 */
/**
 * `--lang` of a command whose documents exist only in Polish: `pl` is what it does anyway. Any other word
 * is refused, because ignoring it would hand over a document in a language that was not asked for.
 */
export function polishOnlyProblem(command: string, lang: string | undefined): string | undefined {
  if (lang === undefined || lang === 'pl') return undefined;
  return lang === 'en'
    ? `stonekeep ${command} writes only in Polish: leave out --lang en`
    : `--lang przyjmuje tu tylko pl: dokumenty z polecenia stonekeep ${command} są po polsku`;
}

export function parseProblemPl(error: unknown, options: Iterable<string>): string {
  const message = errorMessage(error);
  const { code } = (error ?? {}) as { code?: string };
  // "Unknown option '--x'", "Option '-c, --config <value>' argument missing"
  const option = /'(?:-\w, )?(--?[\w-]+)/.exec(message)?.[1];
  if (option === undefined) return message;
  if (code === 'ERR_PARSE_ARGS_UNKNOWN_OPTION') {
    const meant = option.startsWith('--') ? nearest(option.slice(2), options) : undefined;
    return `nieznana opcja ${option}${meant === undefined ? '' : `. Czy chodziło o --${meant}?`}`;
  }
  if (code === 'ERR_PARSE_ARGS_INVALID_OPTION_VALUE') {
    if (/argument missing/.test(message)) return `opcja ${option} wymaga wartości`;
    if (/does not take an argument/.test(message)) return `opcja ${option} nie przyjmuje wartości`;
    if (/argument is ambiguous/.test(message))
      return `po opcji ${option} stoi coś, co wygląda jak następna opcja. Jeśli to jej wartość, zapisz ją ze znakiem równości, np. ${option}=wartość`;
  }
  return message;
}
