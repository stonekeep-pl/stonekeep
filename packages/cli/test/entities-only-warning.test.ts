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
    /^ostrzeżenie: mapa danych zna jedno pole tylko ze schematu w kodzie \(encje Doctrine, tabele Drizzle\): Pacjent\.kodOpiekuna\. /,
  );
  expect(text).toContain('nie biorą takich pól z mapy');
  expect(text).toContain('stonekeep scan');
  expect(text?.endsWith('\n')).toBe(true);
  expect(text).not.toContain('—');
});

it('counts tables of Drizzle as well', () => {
  expect(knownFromEntitiesOnly([field('uczniowie.pesel', 'drizzle')])).toContain('uczniowie.pesel');
});

it('counts models written in Python as well, and names them', () => {
  const text = knownFromEntitiesOnly([
    field('sklep_klient.pesel', 'django'),
    field('zamowienia.telefon', 'sqlalchemy'),
  ]);
  expect(text).toContain(
    'pola (2) tylko ze schematu w kodzie (modele Django, SQLAlchemy i SQLModel): sklep_klient.pesel, zamowienia.telefon.',
  );
  expect(
    knownFromEntitiesOnly([field('Pacjent.pesel', 'doctrine'), field('a.pesel', 'django')]),
  ).toContain('(encje Doctrine, tabele Drizzle, modele Django, SQLAlchemy i SQLModel)');
});

it('shows five of many and counts the rest', () => {
  const many = Array.from({ length: 12 }, (_, i) => field(`Pacjent.p${i}`, 'doctrine'));
  const text = knownFromEntitiesOnly(many) ?? '';
  expect(text).toContain(
    'pola (12) tylko ze schematu w kodzie (encje Doctrine, tabele Drizzle): Pacjent.p0, Pacjent.p1, Pacjent.p2, Pacjent.p3, Pacjent.p4 i 7 innych.',
  );
});
