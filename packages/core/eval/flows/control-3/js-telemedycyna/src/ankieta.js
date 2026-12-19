import { appendFileSync, writeFile } from 'node:fs';
import { logger } from './logger.js';

export function zapiszAnkiete(wizyta, odpowiedzi) {
  appendFileSync('ankiety.log', `${wizyta.numer};${odpowiedzi.ocena}\n`); // EXPECT-NONE
  const linia = `${wizyta.pesel};${wizyta.diagnosis}\n`;
  appendFileSync('ankiety-pelne.log', linia); // EXPECT: government_id -> export; health -> export
  writeFile('ostatnia.txt', String(wizyta.phone), (err) => { // EXPECT: contact -> export
    if (err) logger.error({ err: err.message }); // EXPECT-NONE
  });
}
