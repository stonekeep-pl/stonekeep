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

describe('a phone with the number of a desk', () => {
  it.each([
    '600 700 800 wew. 12',
    '600700800 wewnętrzny 12',
    '+48 600-700-800 w. 12',
    '600 700 800 ext. 12',
    '600700800x12',
    '(600) 700 800 #12',
    '600 700 800, wew 1203 (recepcja)',
  ])('%s is that desk and no other', (value) => {
    const desk = /([0-9]+)[^0-9]*$/.exec(value)?.[1] ?? '';
    for (const text of [
      `tel. ${value}`,
      `600 700 800 wew. ${desk}`,
      `+48 600-700-800 w.${desk}`,
      `600700800&nbsp;ext. ${desk}`,
    ])
      expect([text, finds('phone', value, text)]).toEqual([text, true]);
    // Somebody else at another desk of the same phone, the phone alone, and digits run together.
    for (const text of ['600 700 800 wew. 99', '600700800', '600 700 800 #9', 'nr 070080012'])
      expect([text, finds('phone', value, text)]).toEqual([text, false]);
  });

  it('seven digits: only written as a phone, or after a word that says so', () => {
    for (const text of [
      '222 33 44',
      '222-33-44',
      'tel. 2223344',
      'Kom.: 2223344',
      'sms 2223344',
      'kontakt 2223344',
      'oddzwonić: 2223344',
    ])
      expect([text, finds('phone', '222 33 44', text)]).toEqual([text, true]);
    for (const text of ['zamówienie nr 2223344', 'faktura 2223344/2026', 'id=2223344'])
      expect([text, finds('phone', '222 33 44', text)]).toEqual([text, false]);
  });

  it('a phone without a desk is no phone with one, and a w alone is a word', () => {
    expect(finds('phone', '600 700 800', 'tel. 600 700 800')).toBe(true);
    expect(finds('phone', '600 700 800', 'zadzwoń 600 700 800 w 5 minut')).toBe(true);
    expect(finds('phone', '600 700 800', '600 700 800 wew. 15')).toBe(false);
    expect(finds('phone', '600 700 800', '600-700-800 w. 15')).toBe(false);
  });

  it('is cut only where a phone is left', () => {
    expect(finds('phone', '22 100 w. 2030', '22 100 2030')).toBe(true);
    expect(finds('phone', '123 45 67 wew. 12', 'tel. 123-45-67 wew. 12')).toBe(true);
    expect(finds('phone', '123 45 67', 'tel. 1234567')).toBe(true);
    expect(finds('phone', '123 45 67', 'nr 1234567')).toBe(false);
    expect(finds('phone', '123 45', 'nr 12345')).toBe(false);
  });
});

it.each([
  [
    'İLKER@example.com.tr',
    ['İLKER@example.com.tr', 'ilker@example.com.tr', 'ılker@example.com.tr'],
  ],
  ['ilker@example.com.tr', ['İLKER@example.com.tr', 'i\u0307lker@example.com.tr']],
  ['Straße@example.de', ['STRAẞE@example.de', 'straße@example.de']],
  ['ΟΔΟΣ@example.gr', ['οδος@example.gr', 'οδοσ@example.gr', 'ΟΔΟΣ@example.gr']],
])('%s in every way a server makes it small', (value, texts) => {
  const pattern = new RegExp(patternOf('mail', value) ?? '(?!)');
  // The server has made them small already, or left them as they are.
  for (const text of texts)
    for (const t of [text, text.toLowerCase()]) {
      const here = t.replace(/[A-Z]/g, (c) => c.toLowerCase());
      expect([here, pattern.test(here)]).toEqual([here, true]);
    }
  expect(pattern.test(`x${value.toLowerCase()}`)).toBe(false);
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
    // As the server writes the small letters of a word that ends elsewhere.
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
