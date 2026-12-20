import fs from 'node:fs';
import { prisma } from './db.js';

export async function anonymize(id) {
  await prisma.candidate.update({ // EXPECT-NONE
    where: { id },
    data: { firstName: 'anon', lastName: 'anon', email: `anon-${id}@example.invalid`, phone: null, cvText: '' },
  });
}

export async function purge(stage) {
  const { count } = await prisma.candidate.deleteMany({ where: { stage } });
  console.log(`purged ${count} candidates at stage ${stage}`); // EXPECT-NONE
}

export async function exportForManager(file) {
  const candidates = await prisma.candidate.findMany();
  const slim = candidates.map(({ id, position, stage, score }) => ({ id, position, stage, score }));
  fs.writeFileSync(file, JSON.stringify(slim)); // EXPECT-NONE

  const rows = [];
  for (const c of candidates) {
    const { phone, ...rest } = c;
    rows.push(JSON.stringify(rest));
  }
  fs.writeFileSync(`${file}.full`, rows.join('\n')); // EXPECT: identity -> export; contact -> export; location -> export
}

export function probe(c) {
  console.log(Reflect.get(c, 'email')); // EXPECT-GAP
}
