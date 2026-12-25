/** Which names of columns say that a number counts something. An unknown word is always a no. */
import { expect, it } from 'vitest';
import { countsThings, isFlag, isSmall } from '../src/engine/chance.js';

it.each([
  'precision',
  'decimals',
  'display_precision',
  'decimalPlaces',
  'precyzja',
  'scale',
  'pos',
])('%s counts', (name) => expect(countsThings(name)).toBe(true));

it.each(['recyclable', 'is_gift', 'hasInvoice', 'czy_paragon', 'aktywna'])(
  '%s is a flag, and no count',
  (name) => expect([isFlag(name), countsThings(name)]).toEqual([true, false]),
);

it.each(
  (
    'polecajacy skladajacy wnioskujacy wysylajacy placacy zamawial zapisany patron submitted klient_nr ' +
    'nr_klienta kto dla ref strona klient owner user salon_id dotyczy wystawil unit display precision_by ' +
    'scale_owner pos_id responsible accountable liable recoverable'
  ).split(' '),
)('%s may be somebody', (name) =>
  expect([countsThings(name), isFlag(name)]).toEqual([false, false]),
);

it('four digits are no chance', () => {
  expect(['1', '999', '1000', '48213', 'x'].map(isSmall)).toEqual([
    true,
    true,
    false,
    false,
    false,
  ]);
});
