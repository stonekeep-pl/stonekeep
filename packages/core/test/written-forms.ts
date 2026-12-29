/**
 * Texts made out of a pattern itself: every branch, every sign of a class, every repetition it allows. A list
 * written by hand holds only the forms its author thought of; this one grows with the pattern.
 */

/** The same throws for the same seed. */
export const dice = (seed: number) => (): number => {
  let t = (seed = (seed + 0x6d2b79f5) | 0);
  t = Math.imul(t ^ (t >>> 15), 1 | t);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

type Node =
  | { one: readonly string[] }
  | { not: ReadonlySet<string> }
  | { any: readonly Node[][] }
  | { times: Node; from: number; to: number };

/** Signs that stand for "any other": letters, digits, separators, escapes, a new line, other alphabets. */
const OTHERS = (
  'abcxyz0123456789 .,;:!?@+-_%&#/\\"\'()[]{}<>=|*~^$`\n\t' + '\u00a0\u2009\u2011\u200bąęłżéüßжσ中'
).split('');

/** Only what `patternOf` uses. Anything else stops the test instead of being passed over. */
export function parse(pattern: string): Node[][] {
  let at = 0;
  const sign = (): string => {
    const c = pattern[at++] ?? '';
    if (c !== '\\') return c;
    const next = pattern[at++] ?? '';
    if (next === 'u') {
      const hex = pattern.slice(at, at + 4);
      at += 4;
      return String.fromCharCode(parseInt(hex, 16));
    }
    const named = { t: '\t', r: '\r', n: '\n' }[next];
    if (named !== undefined) return named;
    if (/[a-z0-9]/i.test(next)) throw new Error(`unknown escape \\${next}`);
    return next;
  };
  const set = (): Node => {
    const not = pattern[at] === '^';
    if (not) at++;
    const all: string[] = [];
    while (pattern[at] !== ']') {
      const from = sign();
      if (pattern[at] === '-' && pattern[at + 1] !== ']') {
        at++;
        const to = sign();
        for (let c = from.charCodeAt(0); c <= to.charCodeAt(0); c++)
          all.push(String.fromCharCode(c));
      } else all.push(from);
    }
    at++;
    return not ? { not: new Set(all) } : { one: all };
  };
  const branches = (): Node[][] => {
    const out: Node[][] = [[]];
    while (at < pattern.length && pattern[at] !== ')') {
      const c = pattern[at];
      const here = out.at(-1) ?? [];
      if (c === '|') {
        at++;
        out.push([]);
        continue;
      }
      let node: Node;
      if (c === '(' && pattern.startsWith('(?!', at)) {
        // What must not follow: it writes nothing, and the pattern itself decides whether a text counts.
        at += 3;
        branches();
        at++;
        node = { one: [''] };
      } else if (c === '(') {
        if (!pattern.startsWith('(?:', at)) throw new Error('unknown group');
        at += 3;
        node = { any: branches() };
        at++;
      } else if (c === '[') {
        at++;
        node = set();
      } else if (c === '^' || c === '$') {
        at++;
        node = { one: [''] };
      } else if (c === '.') throw new Error('any sign at all');
      else node = { one: [sign()] };
      const times = /^(?:\*|\+|\?|\{(\d+)(?:,(\d+))?\})/.exec(pattern.slice(at));
      if (times) {
        at += times[0].length;
        const [whole, from, to] = times;
        const [a, b] =
          whole === '*'
            ? [0, 3]
            : whole === '+'
              ? [1, 3]
              : whole === '?'
                ? [0, 1]
                : [Number(from), Number(to ?? from)];
        node = { times: node, from: a, to: b };
      }
      here.push(node);
    }
    return out;
  };
  const all = branches();
  if (at !== pattern.length) throw new Error('not read to the end');
  return all;
}

/** One text the pattern allows, in small and large letters. */
export function write(branches: readonly Node[][], roll: () => number): string {
  const one = <T>(list: readonly T[]): T => list[Math.floor(roll() * list.length)] as T;
  const text = (node: Node): string => {
    if ('one' in node) return one(node.one);
    if ('not' in node) return one(OTHERS.filter((c) => !node.not.has(c)));
    if ('any' in node) return one(node.any).map(text).join('');
    // Long repetitions are rare, or every text would be a row of separators.
    const n = roll() < 0.5 ? node.from : node.from + Math.floor(roll() * (node.to - node.from + 1));
    return Array.from({ length: n }, () => text(node.times)).join('');
  };
  const around = (): string =>
    Array.from({ length: Math.floor(roll() * 4) }, () => one(OTHERS)).join('');
  const plain = around() + one(branches).map(text).join('') + around();
  return roll() < 0.5
    ? plain
    : plain.replace(/[a-z]/g, (c) => (roll() < 0.5 ? c.toUpperCase() : c));
}

/** Values of every kind, also with signs that mean something to `LIKE` or to a pattern. */
export const VALUES = [
  ['mail', 'anna@example.pl'],
  ['mail', 'Anna.Kowalska+sklep@example.co.uk'],
  ['mail', 'a+b+@example.pl'],
  ['mail', 'a_b%c@example.pl'],
  ['mail', "o'neil\\x@example.pl"],
  ['mail', 'zażółć@przykład.pl'],
  ['mail', 'İLKER.Işık@example.com.tr'],
  ['mail', 'Jörg.Straße@example.de'],
  ['mail', 'ΣΑΣ@example.gr'],
  ['phone', '+48 600 700 811'],
  ['phone', '600700811'],
  ['phone', '0049 (30) 1234-56789'],
  ['phone', '+380 44 123 45 67'],
  ['phone', '600 700 800 wew. 12'],
  ['phone', '123 45 67'],
  ['phone', '222 33 44'],
  ['phone', '22 123 45 67 w. 7'],
  ['number', '900102-03456'],
  ['number', 'AB 123456'],
  ['number', 'PL 525-000-11-22'],
  ['number', 'żół_1%23'],
  ['text', 'cus_9f3a21'],
  ['text', '12345678'],
  ['text', 'KLIENT-İ77'],
  ['text', '11111111-1111-4111-8111-111111111111'],
  ['text', '100%_pewny\\1'],
] as const;
