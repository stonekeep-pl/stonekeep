import { z } from 'zod';
import { StonekeepError } from './errors.js';
import { readJson } from './json-text.js';
import { safePattern, type Matcher } from './pattern.js';
import { COARSE_TYPES, type CoarseType } from './types.js';
import { compileVocabulary, type Vocabulary } from './words.js';

const coarseTypeSchema = z.enum(COARSE_TYPES);
const typeAdjustmentsSchema = z.record(coarseTypeSchema, z.number().min(-1).max(1));

export const categorySchema = z
  .string()
  .regex(/^[a-z][a-z0-9_]*$/, 'category must be lowercase snake_case');

/** A regular expression on the normalized name, or a set of concepts in any order. */
const matchSchema = z.union([
  z.object({ pattern: z.string().min(1), confidence: z.number().min(0).max(1) }).strict(),
  z
    .object({
      /** Every entry must be met by a word of its own; `a|b` means either. Needs `words.forms`. */
      words: z.array(z.string().min(1)).min(1),
      /** No other meaningful word may stand in the name (`name`, but not `event_name`). */
      alone: z.boolean().default(false),
      /**
       * The word must be what the column is, not what it belongs to: first in Polish
       * (`lekarz_prowadzacy`), last in English (`legal_guardian`).
       */
      head: z.boolean().default(false),
      /** Concepts that give the name another meaning (`dowod` with `zakup` is a receipt). */
      not: z.string().optional(),
      /** Only for columns of this coarse type. */
      type: coarseTypeSchema.optional(),
      /** Only when the table name holds this concept; `a|b` means either. */
      table: z.string().min(1).optional(),
      /** Only when another field of the table holds this concept: `nr` next to `ulica`. */
      near: z.string().min(1).optional(),
      confidence: z.number().min(0).max(1),
    })
    .strict(),
]);

/** What the other words of a name, or its table, can say against a match. */
export const DOUBTS = ['thing', 'company', 'technical', 'reference'] as const;
export type Doubt = (typeof DOUBTS)[number];

export const ruleSchema = z
  .object({
    id: z.string().regex(/^[a-z][a-z0-9_-]*$/, 'rule id must be lowercase kebab/snake case'),
    category: categorySchema,
    description: z.string().optional(),
    match: z.array(matchSchema).min(1),
    exclude: z.array(z.string().min(1)).default([]),
    formats: z.array(z.string().min(1)).default([]),
    formatConfidence: z.number().min(0).max(1).default(0.98),
    typeAdjustments: typeAdjustmentsSchema.optional(),
    /** Other words that speak against this rule. Needs `words`. */
    doubts: z.array(z.enum(DOUBTS)).default([]),
    /** The same for the table: `adres` in `magazyny` is the address of a building. */
    tableDoubts: z.array(z.enum(['thing', 'company', 'catalog', 'animal'])).default([]),
    /** Concepts that are normal here and raise no doubt (`photo_url`). */
    usual: z.string().default(''),
    /** Column types that hold such data whatever the name is (`inet`), and how sure that is. */
    types: z.array(z.string().min(1)).default([]),
    typeConfidence: z.number().min(0).max(1).default(0.6),
  })
  .strict();

const twoLanguages = z
  .object({ pl: z.string().default(''), en: z.string().default('') })
  .strict()
  .default({});

/**
 * The vocabulary. All lists are words separated by spaces, lowercase and without diacritics;
 * `stem~` also takes the Polish endings.
 */
export const wordsSchema = z
  .object({
    /** Concept -> its spellings, inflected forms and abbreviations in any language. */
    forms: z.record(z.string().regex(/^[a-z][a-z0-9-]*$/), z.string()),
    /** Words for people, companies and things, for table names and for the rest of a name. */
    person: twoLanguages,
    /** A thing with a first name, a sex and illnesses of its own, none of them personal data. */
    animal: twoLanguages,
    company: twoLanguages,
    thing: twoLanguages,
    /** Tables of events in the life of a person: `wizyty`, `logins`. A weak sign. */
    about: z.string().default(''),
    /**
     * Concepts that make a table a dictionary when they name it and no column leads to a person:
     * `leki` lists medicines, `leki_pacjenta` or a `leki` with `pacjent_id` does not.
     */
    dictionary: z.string().default(''),
    /** Tables that describe nobody: dictionaries, templates, translations. */
    catalog: z.string().default(''),
    /** Head words that take their meaning from the other word: `adresy_klientow`. */
    carrier: z.string().default(''),
    /** Words that make the field say something ABOUT the data: `email_count`, `telefon_format`. */
    never: z.string().default(''),
    /** The same, but only behind the matched word: `email_verified`, not `verified_email`. */
    neverAfter: z.string().default(''),
    /** Words of settings and infrastructure: `email_template`, `smtp_password`. */
    technical: z.string().default(''),
    /** A question as the first word: `is_`, `has_`, `czy_`. */
    question: z.string().default(''),
    /** Words without a meaning of their own. */
    filler: z.string().default(''),
    /** Bookkeeping of the program: `created_at`, `sort_order`. Never a question for a person. */
    system: z.string().default(''),
    /** First words of table names that name a part of the program: `szkola_oceny`, `wp_comments`. */
    module: z.string().default(''),
    /**
     * Concepts that count like an unknown word where nothing else explains a column: `complaint`.
     */
    telling: z.string().default(''),
    /** Names of free-text fields: nobody can tell from the name what people write there. */
    freeText: z.string().default(''),
  })
  .strict();

/**
 * Hints from the table or model a field belongs to. They only move matches that are ambiguous
 * on their own (`name`, `city`, `age`): `users.name` is a person's name, `products.name` is not.
 */
export const entityHintsSchema = z
  .object({
    /** Patterns for entities that describe people (`users`, `klienci`). */
    person: z.array(z.string().min(1)).default([]),
    /** Patterns for entities that describe things (`products`, `categories`). */
    nonPerson: z.array(z.string().min(1)).default([]),
    /** Added to an ambiguous match in a person entity. */
    personBoost: z.number().min(0).max(1).default(0.2),
    /** Subtracted from an ambiguous match in a non-person entity. */
    nonPersonPenalty: z.number().min(0).max(1).default(0.15),
    /** A match counts as ambiguous when its confidence is below this. */
    ambiguousBelow: z.number().min(0).max(1).default(0.7),
  })
  .strict();

export const rulesFileSchema = z
  .object({
    $schema: z.string().optional(),
    version: z.literal(1),
    description: z.string().optional(),
    ignore: z.array(z.string().min(1)).default([]),
    typeAdjustments: typeAdjustmentsSchema.default({}),
    entityHints: entityHintsSchema.optional(),
    words: wordsSchema.optional(),
    rules: z.array(ruleSchema),
  })
  .strict();

export type RuleDefinition = z.input<typeof ruleSchema>;
export type RulesFile = z.output<typeof rulesFileSchema>;

export interface WordsMatcher {
  /** One entry per word that must be there: the concepts that satisfy it. */
  words: string[][];
  alone: boolean;
  head: boolean;
  not: Set<string>;
  type: CoarseType | undefined;
  table: string[] | undefined;
  near: string[] | undefined;
  confidence: number;
}

export interface CompiledRule {
  id: string;
  /** Written by the team (`extraRules`). Where it is clear, it wins over the built-in rules. */
  own?: true;
  category: string;
  matchers: { re: Matcher; confidence: number }[];
  wordMatchers: WordsMatcher[];
  doubts: Set<Doubt>;
  tableDoubts: Set<string>;
  usual: Set<string>;
  types: Set<string>;
  typeConfidence: number;
  exclude: Matcher[];
  formats: Set<string>;
  formatConfidence: number;
  typeAdjustments: Partial<Record<CoarseType, number>>;
}

export interface CompiledEntityHints {
  person: Matcher[];
  nonPerson: Matcher[];
  personBoost: number;
  nonPersonPenalty: number;
  ambiguousBelow: number;
}

export interface RuleSet {
  ignore: Matcher[];
  typeAdjustments: Partial<Record<CoarseType, number>>;
  rules: CompiledRule[];
  entityHints?: CompiledEntityHints;
  vocabulary?: Vocabulary;
  /** Concepts that name a dictionary table. */
  dictionary?: ReadonlySet<string>;
  /** Concepts that are a question in a table about people, whatever else the word may mean. */
  telling?: ReadonlySet<string>;
}

export const DEFAULT_RULES_URL = new URL('../rules/default-rules.json', import.meta.url);

/** How an expression is made ready. `where` names its place for the message. */
type Compile = (pattern: string, where: string) => Matcher;
/** Our own rules are checked by our tests, and the engine of JavaScript is many times faster. */
const trusted: Compile = (pattern) => new RegExp(pattern);
const builtIn = new WeakSet<RulesFile>();

function formatZodError(error: z.ZodError): string {
  return error.issues
    .map((issue) => `  - ${issue.path.join('.') || '(root)'}: ${issue.message}`)
    .join('\n');
}

export function parseRulesFile(json: unknown, source: string): RulesFile {
  const parsed = rulesFileSchema.safeParse(json);
  if (!parsed.success) {
    throw new StonekeepError(
      'RULES',
      `Invalid rules file ${source}:\n${formatZodError(parsed.error)}`,
    );
  }
  return parsed.data;
}

export function readRulesFile(path: string | URL): RulesFile {
  return parseRulesFile(readJson(path, 'RULES', 'Cannot read rules file'), String(path));
}

export function loadDefaultRules(): RulesFile {
  const rules = readRulesFile(DEFAULT_RULES_URL);
  builtIn.add(rules);
  return rules;
}

export function compileRule(
  rule: z.output<typeof ruleSchema>,
  compile: Compile = safePattern,
): CompiledRule {
  return {
    id: rule.id,
    category: rule.category,
    matchers: rule.match.flatMap((m, i) =>
      'pattern' in m
        ? [
            {
              re: compile(m.pattern, `rule "${rule.id}" match[${i}]`),
              confidence: m.confidence,
            },
          ]
        : [],
    ),
    wordMatchers: rule.match.flatMap((m) =>
      'words' in m
        ? [
            {
              words: m.words.map((w) => w.split('|')),
              alone: m.alone,
              head: m.head,
              not: new Set((m.not ?? '').split(/\s+/).filter((w) => w.length > 0)),
              type: m.type,
              table: m.table?.split('|'),
              near: m.near?.split('|'),
              confidence: m.confidence,
            },
          ]
        : [],
    ),
    doubts: new Set(rule.doubts),
    tableDoubts: new Set(rule.tableDoubts),
    usual: new Set(rule.usual.split(/\s+/).filter((w) => w.length > 0)),
    types: new Set(rule.types.map((t) => t.toLowerCase())),
    typeConfidence: rule.typeConfidence,
    exclude: rule.exclude.map((p, i) => compile(p, `rule "${rule.id}" exclude[${i}]`)),
    formats: new Set(rule.formats.map((f) => f.toLowerCase())),
    formatConfidence: rule.formatConfidence,
    typeAdjustments: rule.typeAdjustments ?? {},
  };
}

/**
 * Compile a rules file plus optional extra rules. An extra rule whose `id`
 * matches an existing rule replaces it; otherwise it is appended.
 */
export function compileRuleSet(file: RulesFile, extraRules: readonly unknown[] = []): RuleSet {
  const extras = extraRules.map((r, i) => {
    const parsed = ruleSchema.safeParse(r);
    if (!parsed.success) {
      throw new StonekeepError(
        'CONFIG',
        `Invalid extraRules[${i}]:\n${formatZodError(parsed.error)}`,
      );
    }
    return parsed.data;
  });
  // extra rules, and a rules file of a project, are written by whoever wrote the project
  const compile = builtIn.has(file) ? trusted : safePattern;
  const byId = new Map(file.rules.map((r) => [r.id, r]));
  for (const extra of extras) byId.set(extra.id, extra);
  const ruleSet: RuleSet = {
    ignore: file.ignore.map((p, i) => compile(p, `ignore[${i}]`)),
    typeAdjustments: file.typeAdjustments,
    rules: [...byId.values()].map((rule) =>
      extras.includes(rule)
        ? { ...compileRule(rule), own: true as const }
        : compileRule(rule, compile),
    ),
  };
  const words = file.words;
  if (words) {
    const { forms, person, animal, company, thing, dictionary, telling, ...lists } = words;
    const concepts = (text: string) => new Set(text.split(/\s+/).filter((w) => w.length > 0));
    ruleSet.dictionary = concepts(dictionary);
    ruleSet.telling = concepts(telling);
    ruleSet.vocabulary = compileVocabulary({
      ...forms,
      '@person.pl': person.pl,
      '@person.en': person.en,
      '@animal.pl': animal.pl,
      '@animal.en': animal.en,
      '@company.pl': company.pl,
      '@company.en': company.en,
      '@thing.pl': thing.pl,
      '@thing.en': thing.en,
      ...Object.fromEntries(Object.entries(lists).map(([k, v]) => [`@${k}`, v])),
    });
  }
  const hints = file.entityHints;
  if (hints) {
    ruleSet.entityHints = {
      person: hints.person.map((p, i) => compile(p, `entityHints.person[${i}]`)),
      nonPerson: hints.nonPerson.map((p, i) => compile(p, `entityHints.nonPerson[${i}]`)),
      personBoost: hints.personBoost,
      nonPersonPenalty: hints.nonPersonPenalty,
      ambiguousBelow: hints.ambiguousBelow,
    };
  }
  return ruleSet;
}

export { formatZodError };
