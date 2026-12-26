/**
 * `stonekeep ropa przetwarzajacy`: the record of a processor (GDPR Art. 30(2)), printed from
 * `stonekeep.ropa-processor.yaml`, which a person writes. Local files only.
 *
 * Exit codes: 0 fine, 1 with `--strict` when a part the paragraph asks for is left open, 2 wrong use.
 */
import { existsSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import {
  errorMessage,
  ownFile,
  printable,
  processorRecord as r,
  transparency as t,
  writeFileAtomic,
} from '@stonekeep/core';
import type { Io } from './index.js';

const HELP = `stonekeep ropa przetwarzajacy: rejestr kategorii czynności przetwarzania (art. 30 ust. 2 RODO)

Rejestr podmiotu przetwarzającego, np. software house'u: dla kogo przetwarzacie dane i w jakim zakresie.
Plik stonekeep.ropa-processor.yaml pisze człowiek. Polecenie drukuje z niego rejestr i wymienia części,
których art. 30 ust. 2 wymaga, a plik nie podaje.

Użycie:
  stonekeep ropa przetwarzajacy --init                 Zapisz plik startowy do uzupełnienia
  stonekeep ropa przetwarzajacy [-o <plik>] [--strict] Wydrukuj rejestr (Markdown)

Opcje:
      --projekt <folder>  Folder projektu (domyślnie bieżący)
      --rejestr <plik>    Plik rejestru (domyślnie stonekeep.ropa-processor.yaml)
      --format md|json    Postać wyniku (domyślnie md)
      --date <data>       Dzień, na który rejestr jest aktualny (domyślnie dziś)
  -o, --out <plik>        Zapisz do pliku
      --strict            Kod 1, gdy zostały otwarte punkty

Dokument jest projektem dla człowieka. Stonekeep nie stwierdza zgodności z RODO.
`;

export function runProcessorRecordCommand(argv: readonly string[], io: Io): number {
  try {
    const { values, positionals } = parseArgs({
      args: [...argv],
      allowPositionals: true,
      strict: true,
      options: {
        init: { type: 'boolean', default: false },
        strict: { type: 'boolean', default: false },
        projekt: { type: 'string' },
        rejestr: { type: 'string' },
        format: { type: 'string' },
        date: { type: 'string' },
        out: { type: 'string', short: 'o' },
        help: { type: 'boolean', short: 'h', default: false },
      },
    });
    if (values.help) {
      io.stdout(HELP);
      return 0;
    }
    if (positionals.length > 0) throw new Error(`nieoczekiwany argument „${positionals[0] ?? ''}”`);
    const format = values.format ?? 'md';
    if (format !== 'md' && format !== 'json')
      throw new Error(`nieznany --format „${format}” (md albo json)`);
    const root = resolve(io.cwd, values.projekt ?? '.');
    const path =
      values.rejestr !== undefined
        ? resolve(io.cwd, values.rejestr)
        : ownFile(root, resolve(root, r.PROCESSOR_RECORD_FILENAME));
    const shown = (p: string): string => relative(io.cwd, p) || p;

    if (values.init) {
      if (existsSync(path)) throw new Error(`${shown(path)} już istnieje; uzupełnij ten plik`);
      writeFileAtomic(path, r.processorRecordTemplate());
      io.stdout(
        `Zapisano ${shown(path)}. Zastąp każde TODO, potem: stonekeep ropa przetwarzajacy\n`,
      );
      return 0;
    }

    const asOf =
      values.date !== undefined ? t.checkDate(values.date, '--date') : t.todayOf(new Date());
    const record = r.buildProcessorRecord(r.readProcessorRecord(path), asOf);
    const output =
      format === 'json'
        ? `${JSON.stringify(record, null, 2)}\n`
        : r.renderProcessorRecordMarkdown(record);
    if (values.out !== undefined) {
      const outPath = resolve(io.cwd, values.out);
      writeFileAtomic(outPath, output);
      io.stdout(
        `Zapisano ${shown(outPath)}: administratorów ${record.controllers.length}, otwartych punktów ${record.issues.length}\n`,
      );
    } else io.stdout(output);
    for (const issue of record.issues) io.stderr(`uwaga: ${printable(issue)}\n`);
    return values.strict && record.issues.length > 0 ? 1 : 0;
  } catch (error) {
    io.stderr(`error: ${errorMessage(error)}\n`);
    return 2;
  }
}
