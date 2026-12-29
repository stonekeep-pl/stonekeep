/**
 * Does the project use MongoDB? Read from what lies in its folder, never from a server: `init` says then
 * that there is a command for such a database and how far it goes. Nothing here opens a connection.
 */
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { mongo } from '@stonekeep/core';

const PACKAGES = ['mongodb', 'mongoose', '@typegoose/typegoose', '@nestjs/mongoose'];
const PRISMA = ['prisma/schema.prisma', 'schema.prisma'];

const text = (path: string): string => {
  try {
    return statSync(path).size > 1_000_000 ? '' : readFileSync(path, 'utf8');
  } catch {
    return '';
  }
};

/** At most four signs, each a short phrase for the sentence of `init`. */
export function mongoSigns(root: string, english = false): string[] {
  const out: string[] = [];
  try {
    const manifest = JSON.parse(text(join(root, 'package.json')) || '{}') as Record<
      string,
      unknown
    >;
    const listed = new Set(
      ['dependencies', 'devDependencies', 'optionalDependencies'].flatMap((k) =>
        Object.keys((manifest[k] as Record<string, unknown> | undefined) ?? {}),
      ),
    );
    for (const name of PACKAGES)
      if (listed.has(name)) out.push(`${english ? 'package' : 'pakiet'} ${name}`);
  } catch {
    // a package.json that cannot be read is said by the scan
  }
  for (const file of PRISMA)
    if (/\bprovider\s*=\s*"mongodb"/.test(text(join(root, file))))
      out.push(`${english ? 'Prisma provider in' : 'provider Prismy w'} ${file}`);
  return out.slice(0, 4);
}

const DOC = 'https://github.com/stonekeep-pl/stonekeep/blob/main/packages/docs/mongodb.md';

export const mongoSeenPl = (signs: readonly string[]): string =>
  `W projekcie widać bazę MongoDB (${signs.join(', ')}). Schematy Mongoose, walidatory i modele Prismy czyta zwykły skan. Samą bazę czyta osobne polecenie „stonekeep mongo”: pokazuje kolekcje i nazwy pól, znajduje dokumenty jednej osoby i robi ich kopię. Niczego w bazie nie usuwa. Tę część sprawdzono na jednym prawdziwym serwerze, MongoDB ${mongo.CHECKED_SERVER}; czego nie sprawdzono, mówi opis: ${DOC}`;
export const mongoSeenEn = (signs: readonly string[]): string =>
  `The project seems to use MongoDB (${signs.join(', ')}). Mongoose schemas, validators and Prisma models are read by the ordinary scan. The database itself is read by a command of its own, "stonekeep mongo": it shows collections and field names, finds the documents of one person and makes a copy of them. It deletes nothing in the database. This part was checked on one real server, MongoDB ${mongo.CHECKED_SERVER}; what was not checked is in the description: ${DOC}`;
