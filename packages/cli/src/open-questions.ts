import { printable, scan, type ResolvedConfig } from '@stonekeep/core';
import type { Io } from './index.js';

const SHOWN = 5;

/**
 * The record and the documents are written from the data map. Fields the scanner only asks about are
 * not in the map, so whoever writes a document has to hear that it says nothing about them.
 */
export function noteOpenQuestions(config: ResolvedConfig, io: Io, lang: 'pl' | 'en'): void {
  let ids: string[];
  try {
    ids = scan(config).toCheck.map((f) => printable(f.id));
  } catch {
    return; // the command works from the map and does not need the schema files
  }
  if (ids.length === 0) return;
  const names = ids.slice(0, SHOWN).join(', ') + (ids.length > SHOWN ? ', …' : '');
  io.stderr(
    lang === 'pl'
      ? `uwaga: pola, co do których Stonekeep nie ma pewności i których nie ma w tym wyniku: ${ids.length} (${names}). Rozstrzygnij je: stonekeep scan --pytania pokaże gotowy wpis dla każdej tabeli, a wpis wkleja się do „overrides” w stonekeep.config.json\n`
      : `warning: fields Stonekeep is not sure about, missing from this result: ${ids.length} (${names}). Settle them: stonekeep scan --pytania --lang en prints an entry for every table, and the entry goes into "overrides" in stonekeep.config.json\n`,
  );
}
