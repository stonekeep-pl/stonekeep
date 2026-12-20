/**
 * Regular expressions and globs that come from a project. The engine of JavaScript can need years for
 * `^(a+)+$`, and nothing in the same thread can stop it. Here an expression is never tried path by path:
 * all positions it can have reached are moved through it together, as the bits of one number, so every
 * piece is looked at a limited number of times. The answer is that of `RegExp.test`, without flags.
 * What cannot be done this way (`\1`) is refused when the expression is read, not when it runs.
 */
import { StonekeepError, errorMessage } from './errors.js';

/** All that the rules need. A `RegExp` is one too. */
export interface Matcher {
  test(text: string): boolean;
  /** Where the match begins and its text. Of several at one place the longest, also for `.*?`. */
  exec(text: string): { index: number; 0: string } | null;
}

/** The longest built-in expression has about 600 characters. */
export const MAX_PATTERN = 2000;
/** Pieces looked at for one name. Ordinary rules need a few hundred, also for a long name. */
const MAX_STEPS = 50_000;
/** Identifiers have 128 characters at most in the databases we know, paths up to 4096. */
const MAX_TEXT = 8192;

/** One character of the text, or a place between two: `^`, `$`, `\b` and `\B`. */
interface Place {
  is: 'char' | 'place';
  as: string;
  fits: (text: string, at: number) => boolean;
}
type Piece =
  | Place
  | { is: 'all' | 'any'; of: Piece[] }
  | { is: 'times'; of: Piece; min: number; max: number }
  | { is: 'look'; of: Piece; behind: boolean; not: boolean };

const isWord = (text: string, at: number): boolean => /^\w/.test(text.charAt(at));
const PLACES: Record<string, (text: string, at: number) => boolean> = {
  '^': (_, at) => at === 0,
  $: (text, at) => at === text.length,
  '\\b': (text, at) => isWord(text, at - 1) !== isWord(text, at),
  '\\B': (text, at) => isWord(text, at - 1) === isWord(text, at),
};

/** One character, a class or an escape. Alone it is harmless, so `RegExp` itself says what it means. */
const SINGLE =
  /\[(?:\\[^]|[^\]\\])*\]|\\(?:x[\da-fA-F]{2}|u[\da-fA-F]{4}|c[a-zA-Z]|0(?!\d)|[^\dkc])|[^\\]/y;
const COUNT = /(?:([*+?])|\{(\d+)(?:(,)(\d*))?\})\??/y;
const GROUP = /\((?:\?(?:(:|<[^=!>]+>)|(<?)([=!])))?/y;

/** Cuts an expression that `RegExp` accepts into pieces. `undefined`: it holds something we do not run. */
function read(source: string): Piece | undefined {
  let at = 0;
  const next = (re: RegExp): RegExpExecArray | null => {
    re.lastIndex = at;
    const found = re.exec(source);
    if (found) at = re.lastIndex;
    return found;
  };
  const one = (): Piece | undefined => {
    for (const [written, fits] of Object.entries(PLACES))
      if (source.startsWith(written, at)) {
        at += written.length;
        return { is: 'place', as: written, fits };
      }
    const group = next(GROUP);
    if (group) {
      const of = source.charAt(at) === '?' ? undefined : either();
      at++; // `)`
      const [, , behind, sign] = group;
      return of && sign !== undefined
        ? { is: 'look', of, behind: behind === '<', not: sign === '!' }
        : of;
    }
    const single = next(SINGLE)?.[0];
    if (single === undefined) return undefined;
    const re = single.length > 1 || single === '.' ? new RegExp(`^${single}$`) : undefined;
    return {
      is: 'char',
      as: single,
      fits: (text, i) => (re ? re.test(text.charAt(i)) : text.charAt(i) === single),
    };
  };
  const either = (): Piece | undefined => {
    const ways: Piece[] = [];
    for (;;) {
      const of: Piece[] = [];
      while (at < source.length && source.charAt(at) !== '|' && source.charAt(at) !== ')') {
        const piece = one();
        if (!piece) return undefined;
        const count = next(COUNT);
        if (!count) of.push(piece);
        else {
          const [, sign, from, open, to] = count;
          const min = sign === undefined ? Number(from) : sign === '+' ? 1 : 0;
          const max =
            sign === undefined
              ? open === undefined
                ? min
                : to === ''
                  ? Infinity
                  : Number(to)
              : sign === '?'
                ? 1
                : Infinity;
          of.push({ is: 'times', of: piece, min, max });
        }
      }
      ways.push({ is: 'all', of });
      if (source.charAt(at) !== '|') break;
      at++;
    }
    return { is: 'any', of: ways };
  };
  return either();
}

/** Where an expression stands, for the message: `rule "x" match[0]`. */
export function safePattern(source: string, where: string): Matcher {
  try {
    new RegExp(source);
  } catch (error) {
    // the message of the engine quotes the expression, and that may be a line of any file
    const why = errorMessage(error).split('/: ').pop() ?? '';
    throw new StonekeepError('RULES', `Invalid regular expression in ${where}: ${why}`);
  }
  if (source.length > MAX_PATTERN)
    throw new StonekeepError(
      'RULES',
      `Wyrażenie w ${where} ma ${source.length} znaków, a może mieć najwyżej ${MAX_PATTERN}. Podziel je na kilka wpisów w „match”.`,
    );
  const whole = read(source);
  if (!whole)
    throw new StonekeepError(
      'RULES',
      `Wyrażenie w ${where} używa odwołania do grupy (\\1, \\k) albo innego zapisu, którego Stonekeep nie wykonuje, bo jego czasu nie da się ograniczyć. Zapisz je bez tego.`,
    );
  return {
    test: (text) => run(whole, text, where) !== undefined,
    exec: (text) => {
      const range = run(whole, text, where, 'range');
      return range ? { index: range[0], 0: text.slice(...range) } : null;
    },
  };
}

/** Where the characters of one text stand. All rules are asked about one name after another. */
let marked: { text: string; marks: Map<string, bigint> } = { text: '', marks: new Map() };

function marksOf(piece: Place, text: string): bigint {
  if (marked.text !== text) marked = { text, marks: new Map() };
  const found = marked.marks.get(piece.as);
  if (found !== undefined) return found;
  let bits = '0';
  for (let at = text.length - (piece.is === 'char' ? 1 : 0); at >= 0; at--)
    bits += piece.fits(text, at) ? '1' : '0';
  const marks = BigInt(`0b${bits}`);
  marked.marks.set(piece.as, marks);
  return marks;
}

/** Where the first match is, or undefined. Its end costs a second way through the text. */
function run(
  whole: Piece,
  text: string,
  where: string,
  want?: 'range',
): [from: number, to: number] | undefined {
  const tooLong = (): StonekeepError =>
    new StonekeepError(
      'RULES',
      `Wyrażenie w ${where} wymaga zbyt wielu kroków dla jednej nazwy. Uprość je: skróć listę „|”, która stoi w powtórzeniu, albo podziel ją na kilka wpisów w „match”.`,
    );
  if (text.length > MAX_TEXT) throw tooLong();
  const everywhere = (1n << BigInt(text.length + 1)) - 1n;
  /** The same places for every way that leads to a look around, so each looks once. */
  const looks = new Map<Piece, bigint>();
  let steps = 0;
  /** From all of these positions at once, to all that can come after the piece (or before it). */
  const move = (piece: Piece, from: bigint, back: boolean): bigint => {
    if (from === 0n) return 0n;
    if (++steps > MAX_STEPS) throw tooLong();
    switch (piece.is) {
      case 'char': {
        const here = marksOf(piece, text);
        return back ? (from >> 1n) & here : (from & here) << 1n;
      }
      case 'place':
        return from & marksOf(piece, text);
      case 'look': {
        // where a match can begin is found by walking back from everywhere
        const here = looks.get(piece) ?? move(piece.of, everywhere, !piece.behind);
        looks.set(piece, here);
        return from & (piece.not ? everywhere ^ here : here);
      }
      case 'all': {
        let now = from;
        for (const p of back ? [...piece.of].reverse() : piece.of) now = move(p, now, back);
        return now;
      }
      case 'any':
        return piece.of.reduce((all, p) => all | move(p, from, back), 0n);
      case 'times': {
        let now = from;
        // A step ahead is a step in the text: after its length nothing changes any more.
        for (let n = 0; n < piece.min; n++) {
          const then = move(piece.of, now, back);
          if (then === now) break;
          now = then;
        }
        let all = now;
        for (let n = piece.min; n < piece.max && now !== 0n; n++) {
          now = move(piece.of, now, back) & ~all;
          all |= now;
        }
        return all;
      }
    }
  };
  let starts = move(whole, everywhere, true);
  if (starts === 0n) return undefined;
  let from = 0;
  for (; (starts & 1n) === 0n; from++) starts >>= 1n;
  if (want !== 'range') return [from, from];
  return [from, move(whole, 1n << BigInt(from), false).toString(2).length - 1];
}

/**
 * A gitignore-style glob over POSIX relative paths. `**` spans directories, `*` and `?` stay within a
 * segment. A pattern without a `/` matches at any depth.
 */
export function globMatcher(glob: string): Matcher {
  let pattern = glob.replace(/\\/g, '/').replace(/^\.\//, '');
  const anchored = pattern.startsWith('/') || pattern.replace(/\/$/, '').includes('/');
  pattern = pattern.replace(/^\//, '').replace(/\/$/, '');
  let re = '';
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern.charAt(i);
    if (c === '*') {
      if (pattern[i + 1] === '*') {
        const slash = pattern[i + 2] === '/';
        re += slash ? '(?:.*/)?' : '.*';
        i += slash ? 2 : 1;
      } else {
        re += '[^/]*';
      }
    } else if (c === '?') {
      re += '[^/]';
    } else {
      re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    }
  }
  const whole = safePattern(
    `^${anchored ? '' : '(?:.*/)?'}${re}(?:/.*)?$`,
    `„${glob.slice(0, 80)}”`,
  );
  // Most paths lack one of the fixed parts, and looking for those costs almost nothing.
  const parts = pattern.split(/\*\*\/|[*?]/).filter((part) => part !== '');
  const may = (path: string): boolean => parts.every((part) => path.includes(part));
  return {
    test: (path) => may(path) && whole.test(path),
    exec: (path) => (may(path) ? whole.exec(path) : null),
  };
}
