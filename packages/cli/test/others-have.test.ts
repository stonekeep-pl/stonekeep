/** Her value that another customer has too: the question says so, offers nothing as hers, and the report says it. */
import type { UncoveredTable } from '@stonekeep/core/engine';
import { expect, it } from 'vitest';
import { askDecisions, printDecisions } from '../src/decisions.js';
import { printLooked } from '../src/engine-commands.js';
import type { Io } from '../src/index.js';

const SUBJECT = { table: 'klienci', key: 'id' };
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

it('the question and the list say that another customer has it, and offer nothing as hers', async () => {
  const place: UncoveredTable = {
    table: 'newsletter',
    reason: 'not_linked',
    columns: ['telefon'],
    othersHave: ['telefon'],
  };
  for (const said of ['', '2']) {
    const { io, out } = listen([said]);
    const r = await askDecisions([], [place], SUBJECT, '2026-12-23', io, () => ['id', 'telefon']);
    expect(out()).toMatch(/kolumnie telefon ma też inna osoba z tabeli klienci/);
    expect(out()).not.toMatch(/To jej dane|=hers/);
    expect(r.places).toEqual([]);
  }
  const { io, out } = listen();
  printDecisions([], [place], SUBJECT, io, () => ['id', 'telefon']);
  expect(out()).toMatch(/ma też inna osoba z tabeli klienci/);
  expect(out()).not.toMatch(/=hers|to jej dane/);
});

it('the report says which value of her own row another person has too', () => {
  const { io, out } = listen();
  printLooked({ shopWide: [{ table: 'klienci', column: 'telefon', values: 1, own: true }] }, io);
  expect(out()).toMatch(
    /klienci\.telefon: tę wartość tej osoby ma też inna osoba.*„może cudze”; wierszy tamtej osoby nie wymieniam/,
  );
  expect(out()).not.toContain('dane sklepu');
});
