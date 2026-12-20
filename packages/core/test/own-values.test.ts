/** One value in the ways programs write it, and what only looks like it. PostgreSQL gets the same pattern. */
import { describe, expect, it } from 'vitest';
import { patternOf } from '../src/engine/own-values.js';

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
