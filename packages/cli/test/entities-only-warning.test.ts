/** A map with fields known from Doctrine entities alone: the commands of the database say so. */
import { expect, it } from 'vitest';
import { knownFromEntitiesOnly } from '../src/engine-commands.js';

const field = (id: string, source: string): { id: string; source: string } => ({ id, source });

it('says nothing for a map without such fields', () => {
  expect(knownFromEntitiesOnly([])).toBeUndefined();
  expect(
    knownFromEntitiesOnly([field('pacjenci.pesel', 'sql'), field('User.email', 'prisma')]),
  ).toBeUndefined();
});

it('names the fields, says what the commands do with them and what to do', () => {
  const text = knownFromEntitiesOnly([
    field('pacjenci.pesel', 'sql'),
    field('Pacjent.kodOpiekuna', 'doctrine'),
  ]);
  expect(text).toMatch(
    /^ostrzeżenie: mapa danych zna jedno pole tylko z encji Doctrine: Pacjent\.kodOpiekuna\. /,
  );
  expect(text).toContain('nie biorą takich pól z mapy');
  expect(text).toContain('stonekeep scan');
  expect(text?.endsWith('\n')).toBe(true);
  expect(text).not.toContain('—');
});

it('shows five of many and counts the rest', () => {
  const many = Array.from({ length: 12 }, (_, i) => field(`Pacjent.p${i}`, 'doctrine'));
  const text = knownFromEntitiesOnly(many) ?? '';
  expect(text).toContain(
    'pola (12) tylko z encji Doctrine: Pacjent.p0, Pacjent.p1, Pacjent.p2, Pacjent.p3, Pacjent.p4 i 7 innych.',
  );
});
