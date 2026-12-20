/** The matcher for expressions of a project answers as `RegExp` does, and its cost has a limit. */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { globMatcher, safePattern } from '../src/pattern.js';
import { loadDefaultRules } from '../src/index.js';

const words = fc
  .array(fc.constantFrom('a', 'b', 'ab', '_', '1', 'e', 'mail', 'é', '\n', ' '), { maxLength: 8 })
  .map((p) => p.join(''));

/** Expressions of all the pieces that are supported, also nested and repeated. */
const { expression } = fc.letrec<{ expression: string; piece: string }>((tie) => ({
  piece: fc.oneof(
    { depthSize: 'small', withCrossShrink: true },
    fc.constantFrom(
      'a',
      'b',
      '_',
      '.',
      '1',
      'é',
      '[ab]',
      '[^a]',
      '[a-z\\d]',
      '[\\]_-]',
      '[]',
      '[^]',
      '\\d',
      '\\w',
      '\\W',
      '\\s',
      '\\S',
      '\\.',
      '\\x61',
      '\\u0062',
      '\\n',
      '^',
      '$',
      '\\b',
      '\\B',
      '{',
      '}',
      ']',
      '()',
    ),
    fc
      .tuple(tie('expression'), fc.constantFrom('(', '(?:', '(?<n>', '(?=', '(?!', '(?<=', '(?<!'))
      .map(([e, open]) => (open === '(?<n>' && e.includes('(?<n>') ? `(?:${e})` : `${open}${e})`)),
    fc
      .tuple(
        tie('expression'),
        fc.constantFrom('*', '+', '?', '{2}', '{1,3}', '{0,}', '{2,}', '*?', '+?', '??', '{0,2}?'),
      )
      .map(([e, count]) => `(?:${e})${count}`),
  ),
  expression: fc.oneof(
    { depthSize: 'small' },
    tie('piece'),
    fc.array(tie('piece'), { maxLength: 4 }).map((p) => p.join('')),
    fc.tuple(tie('piece'), tie('piece')).map(([x, y]) => `${x}|${y}`),
  ),
}));

describe('safePattern', () => {
  it('finds what RegExp finds, from the same place', () => {
    fc.assert(
      fc.property(expression, words, (source, text) => {
        let native: RegExp;
        try {
          native = new RegExp(source);
        } catch {
          return; // two groups of one name, a place that is repeated
        }
        const safe = safePattern(source, 'test');
        expect(safe.test(text)).toBe(native.test(text));
        expect(safe.exec(text)?.index).toBe(native.exec(text)?.index);
      }),
      { numRuns: 4000 },
    );
  });

  it('takes the whole match of an ordinary rule', () => {
    const at = safePattern('(^|_)(phone|mobile)(_|$)', 'test').exec('home_phone_no');
    expect(at).toEqual({ index: 4, 0: '_phone_' });
  });

  it('reads every expression of the built-in rules, with the same answer', () => {
    const file = loadDefaultRules();
    const names = [
      'email',
      'user_name',
      'adres_e_mail',
      'created_by',
      'signed_by',
      'nr_pesel',
      'x1',
    ];
    const all = [
      ...file.ignore,
      ...(file.entityHints?.person ?? []),
      ...(file.entityHints?.nonPerson ?? []),
      ...file.rules.flatMap((r) => [
        ...r.match.flatMap((m) => ('pattern' in m ? [m.pattern] : [])),
        ...r.exclude,
      ]),
    ];
    expect(all.length).toBeGreaterThan(80);
    for (const source of all) {
      const safe = safePattern(source, 'test');
      for (const name of names) {
        const native = new RegExp(source).exec(name);
        const found = safe.exec(name);
        expect([source, name, found?.index, found?.[0]]).toEqual([
          source,
          name,
          native?.index,
          native?.[0],
        ]);
      }
    }
  });

  it.each([
    ['^(a+)+$', `${'a'.repeat(400)}b`],
    ['^(a|a)*$', `${'a'.repeat(400)}b`],
    ['^(a|aa)+$', `${'a'.repeat(400)}b`],
    ['(.*)(.*)(.*)(.*)(.*)x$', 'a'.repeat(400)],
    ['^(?=(a+)+$)(?!(a+)+b$)c', `${'a'.repeat(400)}b`],
    ['(?<=^(a+)+)b$', `${'a'.repeat(400)}c`],
  ])('%s needs no time for a long name', (source, text) => {
    const started = Date.now();
    expect(safePattern(source, 'test').test(text)).toBe(false);
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it('stops after a number of steps, and says whose expression it is', () => {
    const long = `^(?:${[...Array(480).keys()].map((i) => i.toString(36)).join('|')})*!$`;
    const started = Date.now();
    expect(() => safePattern(long, 'rule "x" match[0]').test(`${'abcab'.repeat(80)}!`)).toThrow(
      /rule "x" match\[0\].*zbyt wielu kroków/,
    );
    expect(Date.now() - started).toBeLessThan(3000);
  });

  it.each(['(a)\\1', '(?<n>a)\\k<n>', '\\8'])('refuses %s when it is read', (source) => {
    expect(() => safePattern(source, 'ignore[0]')).toThrow(/ignore\[0\].*Zapisz je bez tego/);
  });

  it('refuses an expression of thousands of characters', () => {
    expect(() => safePattern('a|'.repeat(3000), 'ignore[0]')).toThrow(/6000 znaków/);
  });

  it('does not quote a broken one', () => {
    expect(() => safePattern('(TAJNE', 'ignore[0]')).toThrow(
      /^Invalid regular expression in ignore\[0\]: (?!.*TAJNE)/,
    );
  });
});

describe('globMatcher', () => {
  it('answers as the expression it was before', () => {
    const part = fc.constantFrom('a', 'b', '*', '**', '?', '/', '**/', '.', '(', '+', '$');
    fc.assert(
      fc.property(
        fc.array(part, { minLength: 1, maxLength: 7 }).map((p) => p.join('')),
        fc.array(fc.constantFrom('a', 'b', '/', '.', '(', '$', 'ab'), { maxLength: 8 }),
        (glob, path) => {
          expect(globMatcher(glob).test(path.join(''))).toBe(before(glob).test(path.join('')));
        },
      ),
      { numRuns: 3000 },
    );
  });
});

/** `globToRegExp` of 0.9.0 */
function before(glob: string): RegExp {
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
      } else re += '[^/]*';
    } else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${anchored ? '' : '(?:.*/)?'}${re}(?:/.*)?$`);
}
