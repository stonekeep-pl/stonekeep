/** A number that may be hers by chance and her address in a text are asked about apart. */
import type { UncoveredTable } from '@stonekeep/core/engine';
import { expect, it } from 'vitest';
import { askDecisions } from '../src/decisions.js';
import type { Io } from '../src/index.js';

it('a weak column and a strong one of one table are two questions', async () => {
  const place: UncoveredTable = {
    table: 'zdarzenia',
    reason: 'looks_linked',
    columns: ['ref', 'tresc'],
    guess: ['ref'],
    values: ['tresc'],
    rows: 61,
    hits: [
      { column: 'ref', rows: 1 },
      { column: 'tresc', rows: 60 },
    ],
  };
  let out = '';
  const said = ['2', '1'];
  const io = {
    stdout: (t: string) => void (out += t),
    stderr: () => undefined,
    cwd: '.',
    env: {},
    ask: () => Promise.resolve(said.shift() ?? ''),
  } satisfies Io;
  const r = await askDecisions(
    [],
    [place],
    { table: 'klienci', key: 'id' },
    '2026-12-23',
    io,
    () => [],
  );
  expect(out).not.toContain('61 wierszach');
  expect(out).toMatch(/kolumna ref ma numer tej osoby/);
  expect(out).toMatch(/kolumna tresc zawiera/);
  expect(r.places).toEqual([{ table: 'zdarzenia', column: 'ref', answer: 'hers' }]);
});
