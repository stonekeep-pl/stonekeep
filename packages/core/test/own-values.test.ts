/** One value in the ways programs write it, and what only looks like it. PostgreSQL gets the same pattern. */
import { describe, expect, it } from 'vitest';
import { likeOf, patternOf } from '../src/engine/own-values.js';
import { VALUES, dice, parse, write } from './written-forms.js';

const finds = (kind: 'mail' | 'phone', value: string, text: string): boolean =>
  new RegExp(patternOf(kind, value) ?? '(?!)').test(text.toLowerCase());

describe('an e-mail', () => {
  it.each([
    'anna@example.pl',
    'napisz do: ANNA@Example.pl.',
    'https://x.pl/?email=anna%40example.pl&a=1',
    'https://x.pl/?u=https%3A%2F%2Fy.pl%3Femail%3Danna%40example.pl',
    '<a href="mailto:anna&#64;example.pl">',
    'anna&#064;example.pl',
    'anna&#x40;example.pl',
    'anna&commat;example.pl',
    '{"email":"anna\\u0040example.pl"}',
    '{"tekst":"tel.\\nanna@example.pl"}',
    '\\u0022anna\\u0040example.pl\\u0022',
  ])('%s', (text) => {
    expect(finds('mail', 'anna@example.pl', text)).toBe(true);
  });

  it.each([
    'hanna@example.pl',
    'hanna%40example.pl',
    'anna@example.pl.example.com',
    'anna@example.plus',
    'anna%41example.pl',
    'anna.example.pl',
  ])('not %s', (text) => {
    expect(finds('mail', 'anna@example.pl', text)).toBe(false);
  });

  it('a plus in the address is written in other ways as well', () => {
    for (const text of [
      'anna+sklep@example.pl',
      'anna%2Bsklep%40example.pl',
      'anna&#43;sklep&#64;example.pl',
    ])
      expect([text, finds('mail', 'anna+sklep@example.pl', text)]).toEqual([text, true]);
    expect(finds('mail', 'anna+sklep@example.pl', 'anna sklep@example.pl')).toBe(false);
  });
});

describe('a phone', () => {
  it.each([
    '600700800',
    '+48 600 700 800',
    '+48\u00a0600\u00a0700\u00a0800',
    '600\u2009700\u202f800',
    '600\u2011700\u2013800',
    '600&nbsp;700&#160;800',
    'tel%3A%2B48%20600%20700%20800',
    'tel:%20600700800',
    '{"tel":"600\\u00a0700\\u00a0800"}',
    '0048 (600) 700-800',
  ])('%s', (text) => {
    expect(finds('phone', '+48 600-700-800', text)).toBe(true);
  });

  it.each(['1600700800', '6007008001', '49600700800', '600 700 80', '600x700x800'])(
    'not %s',
    (text) => {
      expect(finds('phone', '+48 600-700-800', text)).toBe(false);
    },
  );
});

/**
 * `LIKE` of PostgreSQL for `%a%b%`: the pieces one after the other, each at its first place. A sign after `\` is
 * itself. An unmarked `_` would be any sign, and `likeOf` never writes one.
 */
const isLike = (text: string, like: string): boolean => {
  const pieces = [''];
  for (const [, sign, any, letter] of like.matchAll(/\\([^])|(%)|([^\\%])/g)) {
    if (letter === '_') throw new Error('any sign');
    if (any !== undefined) pieces.push('');
    else pieces.push(`${pieces.pop() ?? ''}${sign ?? letter ?? ''}`);
  }
  if (pieces.length < 3 || pieces[0] !== '' || pieces.at(-1) !== '') throw new Error('not %…%');
  const here = text.toLowerCase();
  let at = 0;
  return pieces.every((piece) => {
    const found = here.indexOf(piece, at);
    at = found + piece.length;
    return found >= 0;
  });
};

describe('the cheap look before the pattern', () => {
  it.each(VALUES)('never says no where the pattern matches: %s %s', (kind, value) => {
    const roll = dice(20261220);
    const pattern = patternOf(kind, value) ?? '';
    const forms = parse(pattern);
    const [matches, like] = [new RegExp(pattern), likeOf(kind, value)];
    const written = new Set<string>();
    for (let i = 0; i < 3_000; i++) {
      const text = write(forms, roll);
      // A large letter of another alphabet may become two small ones. Such a text is no form of hers.
      if (!matches.test(text.toLowerCase())) continue;
      written.add(text);
      if (!isLike(text, like)) expect([kind, value, text]).toBe('found by both');
    }
    expect(written.size).toBeGreaterThan(1_500);
  });

  it('a number is found without its separators as well', () => {
    expect(isLike('nr ab-123 456', likeOf('number', 'ab123456'))).toBe(true);
    // As another server writes the small letters of a word that ends elsewhere.
    expect(isLike('ας-12345', likeOf('number', 'ασ12345'))).toBe(true);
  });

  it('spares the pattern on an ordinary text', () => {
    expect(isLike('faktura wysłana do jan@example.pl', likeOf('mail', 'anna@example.pl'))).toBe(
      false,
    );
    expect(isLike('zamówienie 1024, 3 sztuki', likeOf('phone', '+48 600 700 811'))).toBe(false);
    // Signs that mean something in `LIKE` are themselves.
    expect(isLike('aXbYc@example.pl', likeOf('mail', 'a_b%c@example.pl'))).toBe(false);
  });
});
