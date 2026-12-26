/**
 * The record of a processor: "rejestr kategorii czynności przetwarzania", GDPR Art. 30(2). A software
 * house keeps one for the clients whose data it processes. What goes in is what the paragraph lists:
 * (a) who the processor and each controller are, with representatives and the data protection officer,
 * (b) the categories of processing done for each controller, (c) transfers to third countries, each with
 * the name of the country, and for transfers under the second subparagraph of Art. 49(1) the documented
 * safeguards, (d) where possible a general description of the security measures of Art. 32(1).
 *
 * The paragraph asks for the documentation of safeguards only in that one case. For any other transfer
 * the description is welcome and its absence is a note: the ground of Chapter V has to exist, but this
 * record is not where the regulation wants it written.
 *
 * Nothing of it can be read from a schema: which clients a firm has is known to people. So the file is
 * written by a person, and the program checks that no part the paragraph asks for is left open.
 */
import { existsSync } from 'node:fs';
import { z } from 'zod';
import { StonekeepError, errorMessage } from './errors.js';
import { readOwnFile, refuseLongLists } from './json-text.js';
import { formatArticle, art } from './legal.js';
import { formatZodError } from './rules.js';
import { parseYamlText } from './yaml-text.js';

export const PROCESSOR_RECORD_FILENAME = 'stonekeep.ropa-processor.yaml';

const text = z.string().trim().min(1);
const contact = z.object({ name: text, contact: text }).strict();
const transfer = z
  .object({
    country: text,
    safeguard: text.optional(),
    /** The transfer rests on the second subparagraph of Art. 49(1): compelling legitimate interests. */
    art49Second: z.literal(true).optional(),
  })
  .strict();

export const processorRecordSchema = z
  .object({
    version: z.literal(1),
    processor: z.object({ name: text, contact: text, representative: contact.optional() }).strict(),
    /** The data protection officer of the processor, when one is designated. */
    dpo: contact.optional(),
    /** Measures of Art. 32(1) that hold for every controller. */
    securityMeasures: z.array(text).default([]),
    controllers: z
      .array(
        z
          .object({
            id: z.string().regex(/^[a-z0-9][a-z0-9_-]*$/, 'id: małe litery, cyfry, - i _'),
            name: text,
            contact: text,
            representative: contact.optional(),
            dpo: contact.optional(),
            /** Categories of processing carried out on behalf of this controller. */
            processing: z.array(text).min(1),
            transfers: z.array(transfer).default([]),
            /** Replaces the measures of the whole record for this controller. */
            securityMeasures: z.array(text).optional(),
          })
          .strict(),
      )
      .min(1),
  })
  .strict()
  .superRefine((record, ctx) => {
    const seen = new Set<string>();
    record.controllers.forEach((c, i) => {
      if (seen.has(c.id))
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['controllers', i, 'id'],
          message: `id „${c.id}” jest użyte dwa razy`,
        });
      seen.add(c.id);
    });
  });

export type ProcessorRecordConfig = z.output<typeof processorRecordSchema>;

export function parseProcessorRecord(raw: unknown, source = '(inline)'): ProcessorRecordConfig {
  const parsed = processorRecordSchema.safeParse(raw);
  if (!parsed.success)
    throw new StonekeepError(
      'CONFIG',
      `Nieprawidłowy plik rejestru ${source}:\n${formatZodError(parsed.error)}`,
    );
  return parsed.data;
}

export function readProcessorRecord(path: string): ProcessorRecordConfig {
  if (!existsSync(path))
    throw new StonekeepError(
      'CONFIG',
      `Nie ma pliku ${path}\nUtwórz go: stonekeep ropa przetwarzajacy --init`,
    );
  let raw: unknown;
  try {
    raw = parseYamlText(readOwnFile(path));
    refuseLongLists(raw);
  } catch (error) {
    throw new StonekeepError('CONFIG', `Nie można odczytać ${path}: ${errorMessage(error)}`);
  }
  return parseProcessorRecord(raw, path);
}

export interface ProcessorRecord extends ProcessorRecordConfig {
  asOf: string;
  /** Parts that Art. 30(2) asks for and the file leaves open. */
  issues: string[];
  /** Things a person may want to look at; they do not make the record incomplete. */
  notes: string[];
}

const open = (value: string): boolean => /\bTODO\b/i.test(value);

export function buildProcessorRecord(config: ProcessorRecordConfig, asOf: string): ProcessorRecord {
  const issues: string[] = [];
  const notes: string[] = [];
  const check = (where: string, values: readonly (string | undefined)[]): void => {
    if (values.some((v) => v !== undefined && open(v))) issues.push(`${where}: zostało „TODO”`);
  };
  const person = (c?: { name: string; contact: string }): (string | undefined)[] => [
    c?.name,
    c?.contact,
  ];
  check('podmiot przetwarzający', [
    config.processor.name,
    config.processor.contact,
    ...person(config.processor.representative),
    ...person(config.dpo),
    ...config.securityMeasures,
  ]);
  if (config.dpo === undefined)
    notes.push(
      'nie podano inspektora ochrony danych podmiotu przetwarzającego; rejestr wymaga go, gdy został wyznaczony',
    );
  for (const c of config.controllers) {
    const where = `administrator ${c.id}`;
    check(where, [
      c.name,
      c.contact,
      ...person(c.representative),
      ...person(c.dpo),
      ...c.processing,
      ...(c.securityMeasures ?? []),
      ...c.transfers.flatMap((t) => [t.country, t.safeguard]),
    ]);
    for (const t of c.transfers)
      if (t.safeguard !== undefined) continue;
      else if (t.art49Second === true)
        issues.push(
          `${where}: przekazanie do „${t.country}” na podstawie art. 49 ust. 1 akapit drugi RODO nie ma dokumentacji zabezpieczeń (pole safeguard); ${formatArticle(art(30, 2, 'c'), 'pl')} wymaga jej w rejestrze`,
        );
      else
        notes.push(
          `${where}: przekazanie do „${t.country}” nie ma opisu zabezpieczeń. Rejestr wymaga go tylko dla przekazań z art. 49 ust. 1 akapit drugi (wtedy dopisz art49Second: true); podstawa z rozdziału V RODO musi istnieć niezależnie od rejestru`,
        );
    if ((c.securityMeasures ?? config.securityMeasures).length === 0)
      notes.push(
        `${where}: brak ogólnego opisu środków bezpieczeństwa; ${formatArticle(art(30, 2, 'd'), 'pl')} wymaga go, „jeżeli jest to możliwe”`,
      );
  }
  return { ...config, asOf, issues, notes };
}

export function processorRecordTemplate(): string {
  return `# Rejestr kategorii czynności przetwarzania (art. 30 ust. 2 RODO): podmiot przetwarzający.
# Plik pisze człowiek. \`stonekeep ropa przetwarzajacy\` drukuje z niego rejestr i wymienia otwarte punkty.
# Zastąp każde TODO. Jeden wpis w „controllers” na każdego administratora, dla którego przetwarzacie dane.

version: 1
processor:
  name: TODO nazwa firmy
  contact: TODO adres i e-mail do spraw ochrony danych
  # representative: { name: ..., contact: ... }   # przedstawiciel w UE, gdy firma nie ma siedziby w UE
# dpo: { name: ..., contact: ... }                # inspektor ochrony danych, gdy jest wyznaczony

# Środki z art. 32 ust. 1, wspólne dla wszystkich administratorów (ogólny opis)
securityMeasures:
  - TODO np. szyfrowanie dysków i kopii zapasowych
  - TODO np. dostęp do środowisk klientów tylko z kontem imiennym i drugim składnikiem

controllers:
  - id: klient-1
    name: TODO nazwa administratora
    contact: TODO adres albo e-mail administratora
    # representative: { name: ..., contact: ... }
    # dpo: { name: ..., contact: ... }
    # Kategorie przetwarzań wykonywanych w imieniu tego administratora
    processing:
      - TODO np. utrzymanie i rozwój sklepu internetowego
      - TODO np. hosting bazy danych i kopie zapasowe
    # Przekazania do państwa trzeciego albo organizacji międzynarodowej; puste, gdy ich nie ma
    transfers: []
    #  - { country: USA, safeguard: standardowe klauzule umowne 2021/914 }
    # Przekazanie na podstawie art. 49 ust. 1 akapit drugi RODO: rejestr musi mieć dokumentację zabezpieczeń
    #  - { country: ..., art49Second: true, safeguard: ... }
`;
}

const line = (c: { name: string; contact: string }): string => `${c.name}, ${c.contact}`;
const cell = (value: string): string => value.replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ');

export function renderProcessorRecordMarkdown(record: ProcessorRecord): string {
  const out: string[] = [];
  const p = (...lines: string[]): void => void out.push(...lines, '');
  p('# Rejestr kategorii czynności przetwarzania');
  p(
    `Podstawa: ${formatArticle(art(30, 2), 'pl')}. Rejestr podmiotu przetwarzającego: czynności wykonywane w imieniu administratorów. Stan na dzień ${record.asOf}.`,
  );
  p(
    '> To projekt dokumentu dla człowieka, wydrukowany z pliku, który napisał człowiek. Stonekeep sprawdza tylko, czy żadna wymagana część nie została pusta. Nie stwierdza zgodności z RODO.',
  );
  if (record.issues.length > 0) {
    p('## Otwarte punkty');
    p(...record.issues.map((i) => `- ${i}`));
  }
  p(`## Podmiot przetwarzający (${formatArticle(art(30, 2, 'a'), 'pl')})`);
  p(
    `- Nazwa i dane kontaktowe: ${line(record.processor)}`,
    `- Przedstawiciel: ${record.processor.representative ? line(record.processor.representative) : 'nie dotyczy albo nie podano'}`,
    `- Inspektor ochrony danych: ${record.dpo ? line(record.dpo) : 'nie podano'}`,
  );
  p('## Administratorzy i kategorie przetwarzań');
  for (const c of record.controllers) {
    const measures = c.securityMeasures ?? record.securityMeasures;
    p(`### ${c.name} (\`${c.id}\`)`);
    p(
      '| Część rejestru | Treść |',
      '| --- | --- |',
      `| Administrator: nazwa i dane kontaktowe (lit. a) | ${cell(line(c))} |`,
      `| Przedstawiciel administratora (lit. a) | ${c.representative ? cell(line(c.representative)) : 'nie dotyczy albo nie podano'} |`,
      `| Inspektor ochrony danych administratora (lit. a) | ${c.dpo ? cell(line(c.dpo)) : 'nie podano'} |`,
      `| Kategorie przetwarzań wykonywanych w imieniu administratora (lit. b) | ${c.processing.map(cell).join('; ')} |`,
      `| Przekazania do państwa trzeciego lub organizacji międzynarodowej (lit. c) | ${
        c.transfers.length === 0
          ? 'brak'
          : c.transfers
              .map((t) =>
                cell(
                  `${t.country}${t.art49Second === true ? ' (art. 49 ust. 1 akapit drugi)' : ''}${
                    t.safeguard !== undefined
                      ? `: ${t.safeguard}`
                      : t.art49Second === true
                        ? ': dokumentacja zabezpieczeń do uzupełnienia'
                        : ''
                  }`,
                ),
              )
              .join('; ')
      } |`,
      `| Ogólny opis środków bezpieczeństwa z art. 32 ust. 1 (lit. d) | ${
        measures.length === 0 ? 'nie podano' : measures.map(cell).join('; ')
      } |`,
    );
  }
  if (record.notes.length > 0) {
    p('## Uwagi');
    p(...record.notes.map((n) => `- ${n}`));
  }
  return `${out.join('\n').trimEnd()}\n`;
}
