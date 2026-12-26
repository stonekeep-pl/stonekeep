import type { ScanTexts } from './scan-text-pl.js';

const quoted = (words: readonly string[], open: string, close: string): string =>
  `${open}${words.join(' ')}${close}`;
export const EN: ScanTexts = {
  scanned: (files, all, found) =>
    `Stonekeep scan: ${files} files, ${all} schema fields, ${found} personal data fields`,
  wrote: (file) => `Wrote ${file}`,
  wroteList: (file, list) =>
    `Also wrote ${list} (the list of files that init created, with the hash of the map). Commit both files: git add ${file} ${list}`,
  wroteCopy: (copy) => `Commit the copy of the earlier map (${copy}) too: git add ${copy}`,
  dryRun: 'Dry run: datamap not written.',
  disclaimer:
    'Note: classification is heuristic and needs human review. Stonekeep helps you track personal data; it does not guarantee legal compliance.',
  ok: (found, files) =>
    `OK    Stonekeep check: ${found} personal data fields detected, all mapped (${files} files scanned)`,
  unmapped: (n) => `FAIL  Stonekeep check: ${n} unmapped personal data field${n === 1 ? '' : 's'}`,
  resolve:
    '\nTo resolve, either:\n' +
    '  - run `stonekeep scan` and commit the updated stonekeep-datamap.json (reviewers then see the new PII in the diff), or\n' +
    '  - add an entry under "overrides" in stonekeep.config.json (set "category", or "ignore": true if it is not personal data).\n',
  what: (place) => place.what,
  because: (r) => {
    const context =
      r.context === 'table'
        ? ', and the table is about people'
        : r.context === 'fields'
          ? ', and other columns of the table describe a person'
          : '';
    switch (r.by) {
      case 'decision':
        return 'a person decided it in stonekeep.config.json';
      case 'format':
        return `its declared format is ${quoted(r.words, '"', '"')}`;
      case 'type':
        return `its type is ${quoted(r.words, '"', '"')}${context}`;
      case 'comment':
        return `the comment in the schema says so${context}`;
      default:
        return `its name says ${quoted(r.words, '"', '"')}${context}`;
    }
  },
  probable: (n) =>
    `Probable: ${n}. Recognised by name, type or format. Nobody has confirmed them yet.`,
  confirmed: (n) => `Confirmed by a person: ${n} (category set in stonekeep.config.json).`,
  toCheck: (n, tables) =>
    `Look yourself: ${n} field${n === 1 ? '' : 's'} whose name does not settle it (${tables} table${tables === 1 ? '' : 's'}). Not counted as found, does not stop the check:`,
  toCheckHow:
    'Personal data? Set its "category" under "overrides" in stonekeep.config.json. Not personal? Set "ignore": true.',
  why: {
    free_text: 'free text, people may write personal data here',
    unclear: 'the name can mean personal data, the table does not settle it',
    unrecognised: 'not recognised, in a table about people',
    retyped:
      'settled for a narrower type, and now it can hold more; still right? a new map is enough (stonekeep scan)',
  },
  questions: (n) => `${n} fields to look at:`,
  asPersonal: 'personal data:',
  oneDecision: 'no personal data (keep only those you are sure of, and write why):',
  noteHere: 'reason: ',
  notAssessed: (n) =>
    `Tables not assessed: ${n}. Nothing in them speaks of people, and nobody has confirmed that yet:`,
  notAssessedHow:
    'No personal data there? Paste the line into "overrides" in stonekeep.config.json. A new column in such a table comes back as a question.',
  passedThings: (tables) =>
    `Passed over as lists of things: ${tables}. Nothing to do. If one of them holds data about people, put its columns into "overrides" in stonekeep.config.json.`,
  passedKeys: (tables) => `Tables with nothing but keys and the time of writing: ${tables}.`,
  passedRecord: (tables) =>
    `Amounts, dates and the like in tables about people: ${tables}. There is nothing to decide. They belong to the person of the row, so a copy and a deletion cover them. If one says more, give it a category under "overrides".`,
  nothingRead: '',
  notWhole:
    'The scan does not cover the whole repository: fix the files above or list them under "exclude". Until then `stonekeep scan` ends with 4 and `stonekeep check` fails (0 for both with --allow-incomplete).',
  partialMap: (kept) =>
    `The data map is marked as incomplete ("incomplete": true), and ropa, porady, dokumenty, the reports and MCP say so. ${kept > 0 ? `Fields of the earlier map that this scan could not confirm were kept: ${kept}. ` : ''}A complete scan writes the map without the mark, and without those fields if they are gone.`,
  mapLeft: 'The existing data map was left as it is.',
  mapNotWritten: 'No data map was written.',
  unreadSources: (n) =>
    `${n} schema source${n === 1 ? '' : 's'} could not be read, so the check does not cover the whole repository:`,
  unreadHow:
    'Fix the files above, list them under "exclude" in stonekeep.config.json if they hold no schema, or pass --allow-incomplete.',
  stale: (n, scan) =>
    `${n} datamap entr${n === 1 ? 'y no longer exists' : 'ies no longer exist'} in code (run ${scan} to refresh):`,
  changed: (n) => `${n} field${n === 1 ? '' : 's'} changed category:`,
  unmappedField: (id, category, confidence) =>
    `Unmapped personal data field "${id}" (category: ${category}, confidence ${confidence}). Run \`stonekeep scan\` and commit stonekeep-datamap.json, or add an override in stonekeep.config.json.`,
  changedField: (id, was, is) => `"${id}" is mapped as ${was} but now detected as ${is}.`,
  newVersion:
    'The data map is of version 2 now, because it keeps the types of the columns that were decided about. Stonekeep 0.9.0 cannot read it any more, so use one version in one team. The way back: stonekeep migracja --undo (copy: stonekeep-mapa-kopia.json).',
  olderWrote:
    'An older Stonekeep wrote this data map and dropped the types of the columns that were decided about. Run "stonekeep scan" with this version, commit the map, and update the older one everywhere.',
  passedOrder: (columns) =>
    `Columns taken as keeping the rows in order (keys, time of writing, counters): ${columns}.`,
  moreTables: (n) =>
    `  ... and ${n} more tables (all of them, with the lines to paste: stonekeep scan --pytania; full list: --json)`,
  oneLineOneTable:
    'One pasted line settles only the columns it names. A new column in that table comes back as a question, and the line changes nothing that was found.',
  whereItGoes:
    'Where a line goes: in stonekeep.config.json, between the braces of "overrides". A comma stands between two lines and none after the last. A line "no personal data" is pasted the same way. An example with two lines (the names are made up, paste your own):\n' +
    '  "overrides": {\n' +
    '    "table_a.column_1": { "category": "other" },\n' +
    '    "table_b.column_2": { "category": "contact" }\n' +
    '  }',
  categoryCodes: (codes) =>
    `Codes that "category" takes: ${codes.map(([code]) => code).join(', ')}.`,
  noReason: (n) =>
    `Columns settled as "no personal data" without a reason: ${n}. The decisions hold. In stonekeep.config.json they have an empty "reason: ". Write there why that is so and who decided it.`,
  maybe: (category) => ` (perhaps ${category})`,
  notChecked: (n) =>
    `Not checked: ${n} place${n === 1 ? '' : 's'} Stonekeep saw and could not read:`,
  notCheckedHow:
    'Personal data may be there. Look at these places yourself, or export the schema to SQL.',
  more: (n) => `  ... and ${n} more (see --json)`,
  notFound:
    'A field that is not listed was not recognised as personal data in the files that were read. That is no proof that it holds none.',
  category: (code) => code,
};
