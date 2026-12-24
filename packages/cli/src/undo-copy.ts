import { createHash } from 'node:crypto';
import { dirname, sep } from 'node:path';
import { ownFile, writeFileAtomic } from '@stonekeep/core/scan';

export interface SavedFile {
  path: string;
  before: string;
  /** SHA-256 of the text that took its place. */
  after: string;
}

const NOTE: Readonly<Record<'migracja' | 'scan', string>> = {
  migracja:
    'Kopia plików sprzed „stonekeep migracja --apply”. Przywraca je „stonekeep migracja --undo”. Gdy nowe nazwy są w porządku, usuń ten plik.',
  scan: 'Kopia mapy danych sprzed wersji 2. Przywraca ją „stonekeep migracja --undo”. Dopóki ten plik istnieje, Stonekeep zauważy mapę zapisaną przez starszy program.',
};

/** The one file that `stonekeep migracja --undo` reads, whoever wrote it. */
export function saveForUndo(
  file: string,
  changed: readonly { path: string; before: string; after: string }[],
  madeBy: 'migracja' | 'scan' = 'scan',
): void {
  const files = changed.map(({ path, before, after }): SavedFile => ({
    path: path.split(sep).join('/'),
    before,
    after: createHash('sha256').update(after).digest('hex'),
  }));
  writeFileAtomic(
    ownFile(dirname(file), file),
    `${JSON.stringify({ $comment: NOTE[madeBy], version: 1, madeBy, files }, null, 2)}\n`,
  );
}
