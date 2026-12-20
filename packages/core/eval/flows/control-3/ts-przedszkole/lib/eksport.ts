import { writeFileSync, appendFileSync } from 'node:fs';
import { prisma } from './db';

export async function zapiszListe(grupa: string) {
  const dzieci = await prisma.dziecko.findMany({ where: { grupa }, include: { rodzic: true } });
  const wiersze = dzieci.map((d) => `${d.lastName};${d.firstName};${d.rodzic.phone}`);
  writeFileSync(`lista-${grupa}.csv`, wiersze.join('\n')); // EXPECT: identity -> export; contact -> export
  const liczby = dzieci.map((d) => d.id).join(',');
  appendFileSync('dziennik.txt', `grupa ${grupa}: ${liczby}\n`); // EXPECT-NONE
  const bezPesel = dzieci.map(({ pesel, diagnosis, ...r }) => `${r.id};${r.grupa}`);
  writeFileSync('grupy.csv', bezPesel.join('\n')); // EXPECT-NONE
  return dzieci.length;
}

export async function eksportDlaUrzedu() {
  const dzieci = await prisma.dziecko.findMany();
  const wynik: string[] = [];
  for (const d of dzieci) {
    if (!d.diagnosis) continue;
    wynik.push([d.pesel, d.grupa].join(','));
  }
  writeFileSync('urzad.csv', wynik.join('\n')); // EXPECT: government_id -> export
  const ile = dzieci.filter((d) => d.diagnosis).length;
  appendFileSync('dziennik.txt', `z diagnozą: ${ile}\n`); // EXPECT-NONE
}
