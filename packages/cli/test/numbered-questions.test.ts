/**
 * "To jej dane?" "tak" was answer 1: the rows stay. Whoever meant "yes, hers, delete" got the opposite. In a
 * question with numbers only a number counts, or an answer typed out; anything else is asked again and
 * nothing is written down.
 */
import { describe, expect, it } from 'vitest';
import type { Decision, UncoveredTable } from '@stonekeep/core/engine';
import { answerNumber, askDecisions, type Question } from '../src/decisions.js';
import { Interrupted } from '../src/hint.js';

const ANSWERS = [
  'Nie wiem. Wiersze zostają, sprawa zostanie otwarta.',
  'To jej dane: usuń 2 wiersze.',
  'To nie są jej dane: wiersze zostają, raport to zapisze.',
];
const NO_ANSWER = [
  'tak',
  'TAK',
  't',
  'y',
  'yes',
  'nie',
  'n',
  'no',
  'x',
  '0',
  '9',
  '1.',
  '-1',
  '1 2',
];

describe('the number of an answer', () => {
  it('is a number of the list, Enter, or the words of one answer', () => {
    expect(answerNumber('', ANSWERS)).toBe(1);
    expect(answerNumber('2', ANSWERS)).toBe(2);
    expect(answerNumber('to jej dane', ANSWERS)).toBe(2);
    expect(answerNumber('To jej dane: usuń 2 wiersze.', ANSWERS)).toBe(2);
    expect(answerNumber('Nie wiem', ANSWERS)).toBe(1);
    // the same words begin two answers: that is no answer
    expect(answerNumber('To jej dane', [...ANSWERS, 'To jej dane: zostaw.'])).toBeUndefined();
  });
  it.each(NO_ANSWER)('"%s" is none', (typed) => {
    expect(answerNumber(typed, ANSWERS)).toBeUndefined();
  });
});

const T = { table: 'tabela', rows: 2 };
const place = (over: object): UncoveredTable => ({
  ...T,
  reason: 'looks_linked',
  columns: ['kto'],
  ...over,
});
const decision = (over: object): Question => ({ ...T, ...over }) as unknown as Decision;
const key = { name: 'kto', columns: ['kto'], rows: 2, others: 0, required: false };
/** Every kind of question of the dialog, one at a time. */
const KINDS: [string, Question[], UncoveredTable[], boolean?][] = [
  ['records', [decision({ kind: 'retention', record: 'accounting' })], []],
  ['shared rows', [decision({ kind: 'shared', keys: ['inny_id'] })], []],
  ['whose rows', [decision({ kind: 'owner', owned: [], keys: [key] })], []],
  [
    'whose rows, several tables',
    [
      decision({ kind: 'owner', owned: [], keys: [key] }),
      decision({ table: 'druga', kind: 'owner', owned: [], keys: [key] }),
    ],
    [],
  ],
  ['rows of a copy', [decision({ kind: 'copy', why: 'names_other', column: 'kto' })], [], true],
  ['only named, in a copy', [], [place({ reason: 'only_named' })], true],
  ['a place', [], [place({ match: 'id', links: ['kto'] })]],
  ['a place with several columns', [], [place({ columns: ['kto', 'email'] })]],
  ['rows of other people', [], [place({ theirs: true })]],
  ['other customers', [], [place({ people: true })]],
  ['a number of two people', [], [place({ sharedKey: true })]],
  ['another number of hers', [], [place({ side: { from: ['nr'] } })]],
  ['rows of nobody', [], [place({ nobody: { parent: 'jej', columns: ['klient_id'] } })]],
  ['several kinds of people', [], [place({ kinds: ['typ'] })]],
  [
    'a link nobody declared',
    [],
    [place({ reason: 'undeclared_link', parent: 'jej', match: 'id' })],
  ],
  ['files', [], [{ table: 'pliki', reason: 'not_searched', why: 'type', columns: ['skan'] }]],
  ['a place with nothing found', [], [{ table: 'inna', reason: 'not_linked', columns: ['mail'] }]],
];

describe.each(KINDS)('the question about %s', (_, decisions, uncovered, forCopy = false) => {
  const talk = async (typed: (n: number) => string) => {
    let out = '';
    const asked: string[] = [];
    const answers = await askDecisions(
      decisions,
      uncovered,
      { table: 'osoby', key: 'id' },
      '2026-12-28',
      {
        stdout: (t) => (out += t),
        stderr: () => undefined,
        cwd: '.',
        env: {},
        ask: (q) => {
          asked.push(q);
          return Promise.resolve(typed(asked.length));
        },
      },
      () => ['kto'],
      false,
      forCopy,
    ).catch((error: unknown) => error);
    return { answers, out, asked };
  };

  it('takes no "tak": it asks again, and then ends with nothing written down', async () => {
    for (const word of ['tak', 't', 'nie']) {
      const { answers, asked, out } = await talk(() => word);
      expect(answers).toBeInstanceOf(Interrupted);
      expect(asked.length).toBeGreaterThan(1);
      expect(asked[0]).toMatch(/Numer odpowiedzi \(Enter = 1, nic /);
      expect(out).toContain(`„${word}” nie mówi, o którą odpowiedź chodzi. Wpisz numer od 1 do `);
      // The last thing said is how to answer next time.
      expect(out.trimEnd().split('\n').at(-1)).toMatch(
        /Uruchom to samo polecenie jeszcze raz i wpisz samą cyfrę, od 1 do \d, albo naciśnij Enter\.$/,
      );
    }
  });

  it('a word and then the number is the number, and Enter is answer 1', async () => {
    const enter = await talk(() => '');
    const one = await talk(() => '1');
    const late = await talk((n) => (n === 1 ? 'tak' : '1'));
    expect(one.answers).toEqual(enter.answers);
    expect(late.answers).toEqual(enter.answers);
    expect(enter.answers).not.toBeInstanceOf(Error);
  });
});
