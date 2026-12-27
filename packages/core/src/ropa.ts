/**
 * Record of processing activities (GDPR Art. 30(1)) built from a controller-maintained
 * description of processing activities (`stonekeep.ropa.yaml`) and the committed
 * datamap. The datamap supplies the categories of personal data per activity, and
 * the builder reports gaps such as PII tables that no activity covers.
 *
 * Output contains identifiers and the text the controller wrote, never data values.
 */
import { existsSync } from 'node:fs';
import { z } from 'zod';
import { dateInZone } from './dsar/calendar.js';
import { StonekeepError, errorMessage } from './errors.js';
import { tableId } from './identity.js';
import { readOwnFile, refuseLongLists } from './json-text.js';
import { printable } from './review-types.js';
import { formatZodError } from './rules.js';
import { compareStrings } from './text.js';
import type { DataMap, DataMapField } from './types.js';
import { parseYamlText } from './yaml-text.js';

export const ROPA_FILENAME = 'stonekeep.ropa.yaml';

/** GDPR Art. 6(1) points (a)-(f). */
export const LEGAL_BASES = [
  'consent',
  'contract',
  'legal_obligation',
  'vital_interests',
  'public_task',
  'legitimate_interests',
] as const;
export type LegalBasis = (typeof LEGAL_BASES)[number];
/** Nobody has said yet what the legal basis is. The record then counts as unfinished. */
export const UNKNOWN_BASIS = 'TODO';

/** GDPR Art. 9(2) points (a)-(j). */
export const SPECIAL_CATEGORY_CONDITIONS = [
  'explicit_consent',
  'employment_social_security',
  'vital_interests',
  'non_profit_body',
  'made_public',
  'legal_claims',
  'substantial_public_interest',
  'health_care',
  'public_health',
  'archiving_research',
] as const;
export type SpecialCategoryCondition = (typeof SPECIAL_CATEGORY_CONDITIONS)[number];

/** Datamap categories that GDPR Art. 9 treats as special categories of data. */
export const SPECIAL_CATEGORIES: ReadonlySet<string> = new Set(['special_category', 'health']);

export const ROPA_LANGUAGES = ['en', 'pl'] as const;
export type RopaLanguage = (typeof ROPA_LANGUAGES)[number];

/**
 * A transfer whose existence is not known (an answer saved before the choice of the provider's
 * seat was asked). It is a question, not a country: documents turn it into a blank to fill in.
 */
export const TRANSFER_UNKNOWN = 'TODO: czy dostawca przekazuje dane poza EOG';

const text = z.string().trim().min(1);
const contactSchema = z.object({ name: text, contact: text }).strict();

const transferSchema = z
  .object({
    /** Third country or international organisation. */
    country: text,
    /** Safeguard, e.g. "adequacy decision", "SCC 2021/914". */
    safeguard: text.optional(),
    /**
     * The transfer rests on the second subparagraph of Art. 49(1). Only then does Art. 30(1)(e) ask
     * the record for the documentation of suitable safeguards.
     */
    art49Second: z.literal(true).optional(),
  })
  .strict();

const activitySchema = z
  .object({
    id: z.string().regex(/^[a-z0-9][a-z0-9_-]*$/, 'activity id must be lowercase kebab/snake case'),
    name: text,
    purposes: z.array(text).min(1),
    legalBasis: z.array(z.enum([...LEGAL_BASES, UNKNOWN_BASIS])).min(1),
    /** Required when the activity covers special-category or health data. */
    specialCategoryConditions: z.array(z.enum(SPECIAL_CATEGORY_CONDITIONS)).default([]),
    dataSubjects: z.array(text).min(1),
    /** Datamap entities (tables, models, schemas) used by this activity. */
    entities: z.array(text).default([]),
    /** Individual datamap field ids (`Entity.field`) in addition to `entities`. */
    fields: z.array(text).default([]),
    /** Categories of personal data not visible in schemas (e.g. paper records). */
    extraDataCategories: z.array(text).default([]),
    recipients: z.array(text).default([]),
    transfers: z.array(transferSchema).default([]),
    retention: text,
    /** Overrides the record-wide `securityMeasures` for this activity. */
    securityMeasures: z.array(text).optional(),
  })
  .strict();

export const ropaSchema = z
  .object({
    version: z.literal(1),
    language: z.enum(ROPA_LANGUAGES).default('en'),
    controller: z
      .object({
        name: text,
        address: text.optional(),
        contact: text,
        representative: contactSchema.optional(),
        jointControllers: z.array(contactSchema).default([]),
        /**
         * The role that decides for the controller (e.g. "właściciel", "zarząd"): a role, no name.
         * `stonekeep dpia` takes decisions from this role only.
         */
        decisionRole: text.optional(),
      })
      .strict(),
    dpo: contactSchema.optional(),
    /** Art. 32 technical and organisational measures that apply to every activity. */
    securityMeasures: z.array(text).default([]),
    activities: z.array(activitySchema).min(1),
  })
  .strict()
  .superRefine((ropa, ctx) => {
    const seen = new Set<string>();
    ropa.activities.forEach((a, i) => {
      if (seen.has(a.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['activities', i, 'id'],
          message: `duplicate activity id "${a.id}"`,
        });
      }
      seen.add(a.id);
    });
  });

export type RopaInput = z.input<typeof ropaSchema>;
export type RopaConfig = z.output<typeof ropaSchema>;
export type RopaActivityConfig = RopaConfig['activities'][number];

export function parseRopa(raw: unknown, source = '(inline)'): RopaConfig {
  const parsed = ropaSchema.safeParse(raw);
  if (!parsed.success) {
    throw new StonekeepError(
      'CONFIG',
      `Invalid ROPA file ${source}:\n${formatZodError(parsed.error)}`,
    );
  }
  return parsed.data;
}

export function readRopaFile(path: string): RopaConfig {
  if (!existsSync(path)) {
    throw new StonekeepError(
      'CONFIG',
      `ROPA file not found: ${path}\nRun \`stonekeep ropa --init\` to create a starter file.`,
    );
  }
  let raw: unknown;
  try {
    raw = parseYamlText(readOwnFile(path));
    refuseLongLists(raw);
  } catch (error) {
    throw new StonekeepError('CONFIG', `Cannot parse ${path}: ${errorMessage(error)}`);
  }
  return parseRopa(raw, path);
}

// ---------------------------------------------------------------------------
// Builder

export interface RopaDataCategory {
  category: string;
  /** Datamap field ids in this category, sorted. */
  fields: string[];
}

export interface RopaActivity extends Omit<RopaActivityConfig, 'securityMeasures' | 'fields'> {
  dataCategories: RopaDataCategory[];
  securityMeasures: string[];
  /** True when any data category is a GDPR Art. 9 special category. */
  specialCategories: boolean;
}

export type RopaIssueCode =
  | 'todo'
  | 'unknown-entity'
  | 'unknown-field'
  | 'no-personal-data'
  | 'missing-special-category-condition'
  /** A transfer under Art. 49(1) second subparagraph without the documentation Art. 30(1)(e) asks for. */
  | 'transfer-without-safeguard'
  /** Advice only: a transfer whose ground of Chapter V the record does not name. No gap of the record. */
  | 'transfer-safeguard-unnamed'
  | 'no-security-measures'
  | 'uncovered-entity'
  /** The map comes from a scan that did not read every schema file. */
  | 'incomplete-map';

export interface RopaIssue {
  code: RopaIssueCode;
  /** Activity id, or undefined for record-wide issues. */
  activity?: string;
  /** Entity or field id the issue is about. */
  subject?: string;
  message: string;
}

export interface Ropa {
  language: RopaLanguage;
  /** ISO date (YYYY-MM-DD) the record is stated as of. */
  asOf: string;
  controller: RopaConfig['controller'];
  dpo: RopaConfig['dpo'];
  activities: RopaActivity[];
  /** Datamap entities with personal data that no activity references. */
  uncoveredEntities: string[];
  issues: RopaIssue[];
  /**
   * Advice that is no gap of the record: nothing here is an open point, and `--strict` does not look
   * at it. Today: transfers whose safeguard the record does not name.
   */
  advice: RopaIssue[];
}

export interface BuildRopaOptions {
  /** ISO date for the "as of" line. Defaults to today (UTC). */
  asOf?: string;
  /** Override the language set in the ROPA file. */
  language?: RopaLanguage;
}

function groupByCategory(fields: readonly DataMapField[]): RopaDataCategory[] {
  const by = new Map<string, Set<string>>();
  for (const f of fields) {
    const set = by.get(f.category) ?? new Set<string>();
    set.add(f.id);
    by.set(f.category, set);
  }
  return [...by.entries()]
    .map(([category, ids]) => ({ category, fields: [...ids].sort(compareStrings) }))
    .sort((a, b) => compareStrings(a.category, b.category));
}

/** Places in the file that still hold a `TODO` of the starter file, e.g. `controller.name`. */
function unfinished(value: unknown, path: string): string[] {
  if (typeof value === 'string') return value.trim().startsWith('TODO') ? [path] : [];
  if (Array.isArray(value)) return value.flatMap((v) => unfinished(v, path));
  if (value === null || typeof value !== 'object') return [];
  return Object.entries(value).flatMap(([key, v]) =>
    unfinished(v, path === '' ? key : `${path}.${key}`),
  );
}

/** The same for the whole file: a record with such places is still partly a form. */
export const todoPlaces = (config: RopaConfig): string[] => unfinished(config, '');

/** Combine the controller's activity descriptions with the datamap into an Art. 30 record. */
export function buildRopa(
  config: RopaConfig,
  datamap: DataMap,
  options: BuildRopaOptions = {},
): Ropa {
  const { activities: described, ...record } = config;
  const issues: RopaIssue[] = [
    ...unfinished(record, '').map((subject) => ({ subject })),
    ...described.flatMap((a) =>
      unfinished(a, `activities.${a.id}`).map((subject) => ({ subject, activity: a.id })),
    ),
  ].map((i): RopaIssue => ({ code: 'todo', ...i, message: `"${i.subject}" is still a TODO.` }));
  if (datamap.incomplete === true)
    issues.unshift({
      code: 'incomplete-map',
      message:
        'The data map comes from a scan that did not read every schema file, so categories of data may be missing. Run `stonekeep scan` until it is complete.',
    });
  /** By the table as its id names it (`app.users`); an activity may also list just `users`. */
  const byTable = new Map<string, DataMapField[]>();
  const byId = new Map<string, DataMapField>();
  for (const f of datamap.fields) {
    byId.set(f.id, f);
    const list = byTable.get(tableId(f)) ?? [];
    list.push(f);
    byTable.set(tableId(f), list);
  }

  const advice: RopaIssue[] = [];
  const covered = new Set<string>();
  const activities = config.activities.map((a): RopaActivity => {
    const selected = new Map<string, DataMapField>();
    for (const entity of a.entities) {
      const tables = byTable.has(entity)
        ? [entity]
        : [...byTable].filter(([, [f]]) => f?.entity === entity).map(([table]) => table);
      if (tables.length === 0) {
        issues.push({
          code: 'unknown-entity',
          activity: a.id,
          subject: entity,
          message: `Entity "${entity}" has no personal data fields in the datamap (check the name, or run \`stonekeep scan\`).`,
        });
        continue;
      }
      for (const table of tables) {
        covered.add(table);
        for (const f of byTable.get(table) ?? []) selected.set(f.id, f);
      }
    }
    for (const id of a.fields) {
      const f = byId.get(id);
      if (!f) {
        issues.push({
          code: 'unknown-field',
          activity: a.id,
          subject: id,
          message: `Field "${id}" is not in the datamap.`,
        });
        continue;
      }
      covered.add(tableId(f));
      selected.set(f.id, f);
    }

    const dataCategories = groupByCategory([...selected.values()]);
    const specialCategories = dataCategories.some((c) => SPECIAL_CATEGORIES.has(c.category));
    if (dataCategories.length === 0 && a.extraDataCategories.length === 0) {
      issues.push({
        code: 'no-personal-data',
        activity: a.id,
        message: `Activity "${a.id}" lists no personal data: add "entities", "fields" or "extraDataCategories".`,
      });
    }
    if (specialCategories && a.specialCategoryConditions.length === 0) {
      issues.push({
        code: 'missing-special-category-condition',
        activity: a.id,
        message: `Activity "${a.id}" processes special-category or health data but names no GDPR Art. 9(2) condition in "specialCategoryConditions".`,
      });
    }
    for (const t of a.transfers) {
      if (t.safeguard !== undefined) continue;
      // Art. 30(1)(e): the record documents safeguards only "in the case of transfers referred to in
      // the second subparagraph of Article 49(1)". For any other transfer naming the ground is advice.
      if (t.art49Second === true)
        issues.push({
          code: 'transfer-without-safeguard',
          activity: a.id,
          subject: t.country,
          message: `Transfer to "${t.country}" in activity "${a.id}" rests on Art. 49(1) second subparagraph and has no documentation of suitable safeguards (GDPR Art. 30(1)(e)).`,
        });
      else
        advice.push({
          code: 'transfer-safeguard-unnamed',
          activity: a.id,
          subject: t.country,
          message: `Advice: the record does not name the ground of the transfer to "${t.country}" in activity "${a.id}" (e.g. an adequacy decision, Art. 45, or standard contractual clauses, Art. 46). The record need not document it (Art. 30(1)(e)), but the transfer needs one, and a named ground is easier to show.`,
        });
    }
    const securityMeasures = a.securityMeasures ?? config.securityMeasures;
    if (securityMeasures.length === 0) {
      issues.push({
        code: 'no-security-measures',
        activity: a.id,
        message: `Activity "${a.id}" has no security measures: set "securityMeasures" at the top level or on the activity.`,
      });
    }

    return {
      id: a.id,
      name: a.name,
      purposes: a.purposes,
      legalBasis: a.legalBasis,
      specialCategoryConditions: a.specialCategoryConditions,
      dataSubjects: a.dataSubjects,
      entities: a.entities,
      extraDataCategories: a.extraDataCategories,
      recipients: a.recipients,
      transfers: a.transfers,
      retention: a.retention,
      dataCategories,
      securityMeasures,
      specialCategories,
    };
  });

  const uncoveredEntities = [...byTable.keys()].filter((e) => !covered.has(e)).sort(compareStrings);
  for (const entity of uncoveredEntities) {
    issues.push({
      code: 'uncovered-entity',
      subject: entity,
      message: `Entity "${entity}" holds personal data but no processing activity references it.`,
    });
  }

  return {
    language: options.language ?? config.language,
    asOf: options.asOf ?? dateInZone(new Date().toISOString()),
    controller: config.controller,
    dpo: config.dpo,
    activities,
    uncoveredEntities,
    issues,
    advice,
  };
}

/** A starter ROPA file listing every PII entity in one TODO activity, for the controller to split up. */
export function ropaTemplate(datamap: DataMap, language: RopaLanguage = 'en'): string {
  const entities = [...new Set(datamap.fields.map(tableId))].sort(compareStrings);
  const pl = language === 'pl';
  // JSON strings are valid YAML scalars, so values containing ": " stay strings.
  const q = (en: string, polish: string) => JSON.stringify(pl ? polish : en);
  const list = (items: string[], indent: string) =>
    items.length === 0
      ? ` []\n`
      : `\n${items.map((i) => `${indent}- ${printable(JSON.stringify(i))}`).join('\n')}\n`;
  // The words after the colons are values of the file, so they stay as the program reads them.
  const head = pl
    ? `# Rejestr czynności przetwarzania (art. 30 ust. 1 RODO). Prowadzi go administrator.
# \`stonekeep ropa\` łączy ten plik z stonekeep-datamap.json w jeden dokument.
# Podziel czynność TODO poniżej na prawdziwe (jedna na każdy cel) i sprawdź każdą wartość.
# Podstawy prawne (legalBasis): ${LEGAL_BASES.join(', ')}
# Warunki z art. 9 ust. 2 (specialCategoryConditions): ${SPECIAL_CATEGORY_CONDITIONS.join(', ')}`
    : `# Record of processing activities (GDPR Art. 30(1)), maintained by the controller.
# \`stonekeep ropa\` combines it with stonekeep-datamap.json into a document.
# Split the TODO activity below into real ones (one per purpose) and review every value.
# Legal bases: ${LEGAL_BASES.join(', ')}
# Art. 9(2) conditions: ${SPECIAL_CATEGORY_CONDITIONS.join(', ')}`;
  return `${head}
version: 1
language: ${language}
controller:
  name: ${q('TODO: controller name', 'TODO: nazwa administratora')}
  address: ${q('TODO: address', 'TODO: adres')}
  contact: ${q('TODO: email or phone', 'TODO: e-mail lub telefon')}
dpo:
  name: ${q('TODO: data protection officer', 'TODO: inspektor ochrony danych')}
  contact: "TODO"
securityMeasures:
  - ${q('TODO: e.g. encryption at rest and in transit', 'TODO: np. szyfrowanie w spoczynku i w tranzycie')}
activities:
  - id: todo
    name: ${q('TODO: processing activity name', 'TODO: nazwa czynności przetwarzania')}
    purposes:
      - ${q('TODO: purpose', 'TODO: cel przetwarzania')}
    legalBasis:
      - ${UNKNOWN_BASIS}
    dataSubjects:
      - ${q('TODO: e.g. customers', 'TODO: np. klienci')}
    entities:${list(entities, '      ')}    recipients: []
    transfers: []
    retention: ${q('TODO: e.g. 6 years after the contract ends', 'TODO: np. 6 lat od zakończenia umowy')}
`;
}
