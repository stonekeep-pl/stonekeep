/** The line a script prints for the config says what the dialog would write for the same answer. */
import type { UncoveredTable } from '@stonekeep/core/engine';
import { expect, it } from 'vitest';
import { askDecisions, printDecisions } from '../src/decisions.js';
import type { Io } from '../src/index.js';

const listen = (said: string[] = []) => {
  let out = '';
  const io = {
    stdout: (t: string) => void (out += t),
    stderr: () => undefined,
    cwd: '.',
    env: {},
    ask: () => Promise.resolve(said.shift() ?? ''),
  } satisfies Io;
  return { io, out: () => out };
};

it('a link is offered to the column of hers that matched, not to the key of the request', async () => {
  // The request names her by e-mail; the rows were found by her number.
  const subject = { table: 'klienci', key: 'email' };
  const place: UncoveredTable = {
    table: 'zamowienia',
    reason: 'looks_linked',
    columns: ['nr_klienta'],
    rows: 2,
    match: 'nr_klienta',
  };
  const columns = (): string[] => ['id', 'nr_klienta'];

  const talk = listen(['2']);
  const answers = await askDecisions([], [place], subject, '2026-12-25', talk.io, columns);
  expect(answers.config).toContainEqual({
    table: 'zamowienia',
    link: { column: 'nr_klienta', references: 'klienci.nr_klienta' },
  });

  const script = listen();
  printDecisions([], [place], subject, script.io, columns);
  expect(script.out()).toContain(
    'foreignKeys: [{ column: nr_klienta, references: klienci.nr_klienta }]',
  );
  expect(script.out()).not.toContain('klienci.email');
});
