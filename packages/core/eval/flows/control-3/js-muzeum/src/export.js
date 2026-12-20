import { createWriteStream } from 'node:fs';
import { db } from './db.js';
import { grupy } from './schema.js';

export async function eksportGrup() {
  const lista = await db.select().from(grupy);
  const out = createWriteStream('grupy.csv');
  lista.forEach((g) => out.write(`${g.id},${g.liczebnosc}\n`)); // EXPECT-NONE
  lista.forEach((g) => out.write(`${g.email}\n`)); // EXPECT: contact -> export
  const bezKontaktu = lista.filter((g) => !g.phone).length;
  out.write(`bez telefonu: ${bezKontaktu}\n`); // EXPECT-NONE
  out.end();
}
