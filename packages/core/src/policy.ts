/**
 * `stonekeep.policy.yaml`: why a personal-data field is kept, who answers for it and until when
 * the answer holds. People write it, Stonekeep only reads it and asks about what is missing.
 *
 * The policy is a separate file, not a part of the data map, because `stonekeep scan` regenerates
 * the map from the code: a decision stored there would be lost with the next scan. The map format
 * is unchanged and a project without a policy works as before.
 *
 * There is no legal-basis field on purpose: a legal basis belongs to a processing activity, not to
 * a column, and `stonekeep.ropa.yaml` already records it. `activity` links the two, so one answer
 * has one place. `parsePolicy` refuses `legalBasis` like any other unknown key.
 */
import { readFileSync, statSync } from 'node:fs';
import { Document, LineCounter, Scalar, isMap, isScalar, isSeq, parseDocument } from 'yaml';
import type { Node, ToStringOptions } from 'yaml';
import { z } from 'zod';
import { StonekeepError, errorMessage } from './errors.js';
import { OWN_FILE_LIMITS, megabytes } from './json-text.js';
import {
  NOTICE_REVIEW,
  REVIEW_RULES,
  isUndetermined,
  printable,
  printableText,
} from './review-types.js';
import type {
  DataPolicy,
  FieldPolicy,
  PolicyException,
  ReviewRule,
  ReviewSnapshot,
} from './review-types.js';
import { categorySchema } from './rules.js';
import { decodeSource } from './scanner.js';
import { compareStrings } from './text.js';
import type { DataMap } from './types.js';

export const POLICY_FILENAME = 'stonekeep.policy.yaml';

// ---------------------------------------------------------------------------
// Schema

/** Calendar date, checked against the calendar: `2026-02-30` is refused, not moved to March. */
function isCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(`${value}T00:00:00Z`);
  return !Number.isNaN(time) && new Date(time).toISOString().slice(0, 10) === value;
}

const EMAIL = /[^\s@]@[^\s@]/;
/** Control characters and direction overrides could rewrite a terminal line or a report. */
const UNSAFE = /[\p{Cc}\u2028\u2029\u202a-\u202e\u2066-\u2069]/u;

// The file is committed and read by many, so a personal e-mail address has no place in it. A
// person's name cannot be told from a team's name cheaply: that stays with the reviewer.
const checked = (max: number) =>
  z
    .string()
    .trim()
    .min(1, 'must not be empty')
    .max(max, `must have at most ${max} characters`)
    .refine((v) => !EMAIL.test(v), 'must not contain an e-mail address: name a role or a team');
const label = checked(120).refine(
  (v) => !UNSAFE.test(v),
  'must be one line without control characters',
);
const prose = checked(1000).refine(
  (v) => !UNSAFE.test(v.replace(/[\r\n\t]/g, ' ')),
  'must not contain control characters',
);
const date = z
  .string()
  .trim()
  .refine(isCalendarDate, 'must be a calendar date written as YYYY-MM-DD')
  // `9999-12-31` would be an exception without an end
  .refine((v) => v >= '2000' && v < '2100', 'must be a date between 2000 and 2099');

/** An empty value (`purpose:`) is how a draft says "not decided yet". */
const undecided = <T extends z.ZodTypeAny>(schema: T) =>
  z.preprocess(
    (v) => (v === null || (typeof v === 'string' && v.trim() === '') ? undefined : v),
    schema.optional(),
  );

const fieldPolicySchema = z
  .object({
    purpose: undecided(prose),
    owner: undecided(label),
    category: undecided(categorySchema),
    reviewBy: undecided(date),
    /** `[]` is a decision (nobody receives the field), an empty value is not. */
    recipients: undecided(z.array(label)),
    activity: undecided(
      z
        .string()
        .regex(/^[a-z0-9][a-z0-9_-]*$/, 'must be an activity id: lowercase kebab/snake case'),
    ),
    retention: undecided(prose),
    noticeReview: undecided(z.enum(NOTICE_REVIEW)),
  })
  .strict();

const exceptionSchema = z
  .object({
    // not trimmed: it has to equal the id in the map
    field: z.string().refine((v) => v.trim() !== '', 'must not be empty'),
    rule: z
      .enum(REVIEW_RULES)
      // otherwise an exception could hide that another one has ended or that the rules were changed
      .refine(
        (r): r is PolicyException['rule'] => r !== 'exception-expired' && r !== 'policy-changed',
        (r) => ({
          message:
            r === 'exception-expired'
              ? 'an expired exception cannot be excepted: renew it'
              : 'a change of the policy rules cannot be excepted',
        }),
      ),
    reason: prose,
    approvedBy: label,
    expiresOn: date,
  })
  .strict();

const policySchema = z
  .object({
    version: z.literal(1),
    blocking: undecided(z.array(z.enum(REVIEW_RULES))),
    fields: undecided(z.record(z.preprocess((v) => v ?? {}, fieldPolicySchema))),
    exceptions: undecided(z.array(exceptionSchema)),
  })
  .strict();

// ---------------------------------------------------------------------------
// Reading

interface Problem {
  line: number;
  message: string;
}

const MAX_PROBLEMS = 20;

function refuse(source: string, problems: readonly Problem[], notShown = 0): never {
  // one broken line can give the same YAML error many times
  const all = [...new Set(problems.map((p) => `  - line ${p.line}: ${p.message}`))];
  const lines = all.slice(0, MAX_PROBLEMS);
  const more = all.length - lines.length + notShown;
  if (more > 0) lines.push(`  - and ${more} more`);
  throw new StonekeepError('CONFIG', `Invalid policy ${source}:\n${lines.join('\n')}`);
}

/**
 * YAML features that make a file mean something other than what a reviewer sees in the diff. Walks
 * with a stack, not by recursion, and compares keys with a set: the parser's own duplicate check
 * is quadratic.
 */
function findYamlTraps(root: Node, lineAt: (node: Node) => number): Problem[] {
  const problems: Problem[] = [];
  const stack: Node[] = [root];
  for (let node = stack.pop(); node !== undefined; node = stack.pop()) {
    const line = lineAt(node);
    const report = (message: string): void => void problems.push({ line, message });
    if (!isMap(node) && !isSeq(node) && !isScalar(node)) {
      report('YAML aliases (*name) are not allowed: write the value out');
      continue;
    }
    if (node.anchor !== undefined) report('YAML anchors (&name) are not allowed');
    if (node.tag !== undefined) report('YAML tags (!name) are not allowed');
    if (isSeq(node)) {
      for (const item of node.items) stack.push(item as Node);
    } else if (isMap(node)) {
      const seen = new Set<unknown>();
      for (const pair of node.items) {
        const key = pair.key as Node;
        const name = isScalar(key) ? key.value : undefined;
        const keyLine = lineAt(key);
        if (seen.has(name)) {
          problems.push({ line: keyLine, message: 'duplicate key: one of the two would be lost' });
        }
        seen.add(name);
        // Objects drop or misread this key, so the entry would disappear without a word.
        if (name === '__proto__') problems.push({ line: keyLine, message: 'key is not allowed' });
        stack.push(key);
        if (pair.value) stack.push(pair.value as Node);
      }
    }
  }
  return problems.sort((a, b) => a.line - b.line);
}

/** Node of the deepest part of `path` that exists in the file. */
function nodeAt(root: Node, path: readonly (string | number)[]): Node {
  let found = root;
  let node: unknown = root;
  for (const part of path) {
    if (isMap(node)) {
      const pair = node.items.find((p) => isScalar(p.key) && p.key.value === String(part));
      if (!pair) break;
      found = pair.key as Node;
      node = pair.value;
    } else if (isSeq(node)) {
      node = node.items[Number(part)];
      if (!node) break;
      found = node as Node;
    } else break;
  }
  return found;
}

function describeIssue(issue: z.ZodIssue): string {
  switch (issue.code) {
    case 'unrecognized_keys': {
      const schema =
        issue.path.length === 0
          ? policySchema
          : issue.path[0] === 'fields'
            ? fieldPolicySchema
            : exceptionSchema;
      return `unknown key. Known keys here: ${Object.keys(schema.shape).join(', ')}`;
    }
    case 'invalid_type':
      if (issue.received === 'undefined' || issue.received === 'null') return 'is required';
      return (
        `expected ${issue.expected}, got ${issue.received}` +
        (issue.expected === 'string' ? ': put the value in quotes' : '')
      );
    case 'invalid_literal':
      return 'must be 1, the only policy version this release reads';
    case 'invalid_enum_value':
      return `must be one of: ${issue.options.join(', ')}`;
    default:
      return issue.message;
  }
}

/** The limit is in OWN_FILE_LIMITS, the same for `policy --init`, which writes the file. */
function tooLargePolicy(source: string): StonekeepError {
  return new StonekeepError(
    'CONFIG',
    `Policy ${source} is too large: more than ${megabytes(OWN_FILE_LIMITS.policy)}, the limit for the policy of a project, which people write. Check that it is the right file. A project with more decisions is checked in parts, one folder at a time.`,
  );
}

/**
 * Parse the text of a policy file. Errors name the line and the place, never the value or the key
 * that was written there: logs of a failed check are often public.
 */
export function parsePolicy(yamlText: string, source = '(inline)'): DataPolicy {
  if (Buffer.byteLength(yamlText) > OWN_FILE_LIMITS.policy) throw tooLargePolicy(source);
  const counter = new LineCounter();
  let doc: ReturnType<typeof parseDocument>;
  try {
    doc = parseDocument(yamlText, {
      // Fixed to YAML 1.2: dates stay text and `no` is not `false`. `stringKeys` keeps `1.10`.
      schema: 'core',
      stringKeys: true,
      uniqueKeys: false,
      // pretty errors quote the file
      prettyErrors: false,
      // not 'silent': that also hides the error about a second document in the file
      logLevel: 'error',
      lineCounter: counter,
    });
  } catch {
    // deep nesting overflows the parser's stack
    throw new StonekeepError('CONFIG', `Cannot parse policy ${source}: too deeply nested`);
  }
  const lineAt = (offset: number): number => Math.max(1, counter.linePos(offset).line);
  if (doc.errors.length > 0) {
    refuse(
      source,
      doc.errors.map((e) => ({
        line: lineAt(e.pos[0]),
        // the code only: some messages quote the file
        message: `invalid YAML (${e.code.toLowerCase().replaceAll('_', ' ')})`,
      })),
    );
  }
  if (doc.directives?.yaml.version !== '1.2') {
    // `%YAML 1.1` turns `no` into false and dates into timestamps
    refuse(source, [{ line: 1, message: 'remove the %YAML directive: only YAML 1.2 is read' }]);
  }
  const root = doc.contents;
  if (root === null || (isScalar(root) && root.value === null)) {
    refuse(source, [{ line: 1, message: 'the file is empty. It needs at least "version: 1"' }]);
  }
  const lineOf = (node: Node): number => lineAt(node.range?.[0] ?? 0);
  const traps = findYamlTraps(root, lineOf);
  if (traps.length > 0) refuse(source, traps);

  const parsed = policySchema.safeParse(doc.toJS());
  if (!parsed.success) {
    const places = parsed.error.issues.flatMap((issue) =>
      (issue.code === 'unrecognized_keys' ? issue.keys : [undefined]).map((key) => ({
        issue,
        key,
      })),
    );
    // finding a line costs a search, so a hostile file gets it for the first problems only
    const problems = places.slice(0, MAX_PROBLEMS).map(({ issue, key }): Problem => {
      const message = describeIssue(issue);
      const path = key === undefined ? issue.path : [...issue.path, key];
      const line = lineOf(nodeAt(root, path));
      // a field id is free text typed by a person: the line number replaces it
      const place = issue.path.map((p, at) => (issue.path[0] === 'fields' && at === 1 ? '*' : p));
      return { line, message: place.length > 0 ? `${place.join('.')}: ${message}` : message };
    });
    refuse(source, problems, places.length - problems.length);
  }
  return normalize({
    version: 1,
    blocking: parsed.data.blocking ?? [],
    fields: parsed.data.fields ?? {},
    exceptions: parsed.data.exceptions ?? [],
  });
}

/**
 * Read a policy file. The file is optional, so a caller using the default path checks that it
 * exists first. A missing file is an error here: a mistyped path must not switch off the rules.
 */
export function readPolicy(path: string): DataPolicy {
  let text: string | undefined;
  try {
    const found = statSync(path);
    if (!found.isFile()) throw new Error('not a file');
    if (found.size > OWN_FILE_LIMITS.policy) throw tooLargePolicy(path);
    text = decodeSource(readFileSync(path));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new StonekeepError('CONFIG', `Policy not found: ${path}`);
    }
    throw new StonekeepError('CONFIG', `Cannot read policy ${path}: ${errorMessage(error)}`);
  }
  if (text === undefined) {
    throw new StonekeepError('CONFIG', `Cannot read policy ${path}: not a text file`);
  }
  return parsePolicy(text, path);
}

// ---------------------------------------------------------------------------
// Writing

const unique = <T extends string>(values: readonly T[]): T[] =>
  [...new Set(values)].sort(compareStrings);

function compareExceptions(a: PolicyException, b: PolicyException): number {
  return (
    compareStrings(a.field, b.field) ||
    compareStrings(a.rule, b.rule) ||
    compareStrings(a.expiresOn, b.expiresOn) ||
    compareStrings(a.approvedBy, b.approvedBy) ||
    compareStrings(a.reason, b.reason)
  );
}

/** One order for everything, so two files that say the same give the same result. */
function normalize(policy: DataPolicy): DataPolicy {
  // No prototype: `fields['constructor']` must be a missing decision, not a function.
  const fields = Object.create(null) as Record<string, FieldPolicy>;
  for (const id of Object.keys(policy.fields).sort(compareStrings)) {
    const f = policy.fields[id] ?? {};
    fields[id] = {
      ...(f.purpose !== undefined && { purpose: f.purpose }),
      ...(f.owner !== undefined && { owner: f.owner }),
      ...(f.category !== undefined && { category: f.category }),
      ...(f.reviewBy !== undefined && { reviewBy: f.reviewBy }),
      ...(f.recipients !== undefined && { recipients: unique(f.recipients) }),
      ...(f.activity !== undefined && { activity: f.activity }),
      ...(f.retention !== undefined && { retention: f.retention }),
      ...(f.noticeReview !== undefined && { noticeReview: f.noticeReview }),
    };
  }
  return {
    version: 1,
    blocking: unique(policy.blocking),
    fields,
    exceptions: policy.exceptions
      .map(({ field, rule, reason, approvedBy, expiresOn }) => ({
        field,
        rule,
        reason,
        approvedBy,
        expiresOn,
      }))
      .sort(compareExceptions),
  };
}

const YAML_OUTPUT = {
  // quotes `no` and dates, so tools that still read YAML 1.1 see the same text
  compat: 'yaml-1.1',
  aliasDuplicateObjects: false,
} as const;
const YAML_FORMAT: ToStringOptions = { lineWidth: 0, nullStr: '' };

/**
 * Deterministic, sorted output. Comments of an existing file are not part of `DataPolicy`, so
 * writing the result over a file that people edit would lose them.
 */
export function serializePolicy(policy: DataPolicy): string {
  return new Document(normalize(policy), YAML_OUTPUT).toString(YAML_FORMAT);
}

/** The policy file with answers for more fields. Comments and everything else in it stay. */
export function withFieldPolicies(
  yamlText: string | undefined,
  fields: Readonly<Record<string, FieldPolicy>>,
): string {
  if (yamlText !== undefined) parsePolicy(yamlText);
  const doc = parseDocument(yamlText ?? 'version: 1\n');
  for (const [id, answers] of Object.entries(fields))
    for (const [key, value] of Object.entries(answers))
      doc.setIn(['fields', id, key], doc.createNode(value));
  const text = doc.toString({ lineWidth: 0, nullStr: '' });
  parsePolicy(text);
  return text;
}

const DRAFT_HEADER = ` Decyzje o danych osobowych w tym projekcie.
 Stonekeep zadaje pytania, a odpowiedzi wpisuje osoba odpowiedzialna za dane.
 Puste miejsce oznacza, że decyzji jeszcze nie ma. Plik zatwierdzajcie w tym samym
 pull requeście co mapę danych. \`stonekeep scan\` go nie zmienia.

 purpose    – po co przechowujecie to pole, własnymi słowami
 owner      – rola lub zespół, np. "zespół zamówień". Bez nazwisk i adresów e-mail
 reviewBy   – data ponownego przeglądu decyzji, RRRR-MM-DD

 Opcjonalnie przy polu:
 category   – uzgodniona kategoria danych, jeśli ma być inna niż wykryta
 recipients – systemy lub firmy, które dostają to pole, np. [kurier].
              [] oznacza decyzję, że nikt go nie dostaje
 activity   – identyfikator czynności z pliku stonekeep.ropa.yaml
 retention  – jak długo trzymacie to pole, własnymi słowami
 noticeReview – czy trzeba przejrzeć informację dla osób: tak, nie albo nie ustalono

 „nie ustalono” to dozwolona odpowiedź. Pytanie zostaje wtedy otwarte.

 Podstawy prawnej tu nie wpisujecie. Należy do czynności przetwarzania, więc jest
 w pliku stonekeep.ropa.yaml.`;

const DRAFT_BLOCKING = ` Reguły, które zatrzymują sprawdzenie. Pusta lista: Stonekeep tylko pyta.
 Przykład: [decision-missing, recipient-added]`;

const DRAFT_EXCEPTIONS = ` Wyjątki od reguł. Każdy ma powód, rolę osoby, która go przyjęła, i datę końca.
 Wyjątek działa do końca dnia expiresOn, potem reguła znów obowiązuje.
 Przykład:
   - field: tabela.pole
     rule: decision-missing
     reason: powód wyjątku
     approvedBy: rola lub zespół
     expiresOn: RRRR-MM-DD`;

/**
 * Starter file for a project without a policy: every field of the map with empty decisions. What
 * the scanner detected appears only in comments, so nothing looks decided before a person did it.
 */
export function draftPolicy(map: DataMap, blocking: readonly ReviewRule[] = []): string {
  const categories = new Map(map.fields.map((f) => [f.id, f.category]));
  const ids = [...categories.keys()].sort(compareStrings);
  const empty = { purpose: null, owner: null, reviewBy: null };
  const fields = Object.create(null) as Record<string, typeof empty>;
  for (const id of ids) fields[id] = empty;
  const doc = new Document(
    { version: 1, blocking: [...blocking], fields, exceptions: [] },
    YAML_OUTPUT,
  );
  doc.commentBefore = DRAFT_HEADER;
  const comment = (path: string[], text: string): void => {
    const key = nodeAt(doc.contents as Node, path);
    key.commentBefore = text;
  };
  comment(['blocking'], DRAFT_BLOCKING);
  comment(['exceptions'], DRAFT_EXCEPTIONS);
  const entries = doc.get('fields');
  if (isMap(entries)) {
    for (const { key } of entries.items) {
      if (key instanceof Scalar) {
        // between double quotes the text below writes such a character as YAML does
        if (printable(String(key.value)) !== key.value) key.type = 'QUOTE_DOUBLE';
        key.commentBefore = ` Wykryta kategoria: ${categories.get(String(key.value)) ?? ''}`;
      }
    }
  }
  return printableText(doc.toString(YAML_FORMAT));
}

/** Lines (from 1, both ends included) that hold the decision of each field. Empty on a broken file. */
export function policyFieldLines(text: string): Map<string, readonly [from: number, to: number]> {
  const counter = new LineCounter();
  const doc = parseDocument(text, { lineCounter: counter });
  const fields = doc.errors.length > 0 ? undefined : doc.get('fields');
  const out = new Map<string, readonly [number, number]>();
  if (!isMap(fields)) return out;
  for (const { key, value } of fields.items) {
    const from = (key as Node).range?.[0];
    // `range[1]` is the end of the value itself, without the comment before the next field
    const to = (value as Node | null)?.range?.[1];
    if (!isScalar(key) || from === undefined) continue;
    out.set(String(key.value), [
      counter.linePos(from).line,
      counter.linePos(Math.max(from, (to ?? from + 1) - 1)).line,
    ]);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Exceptions

function assertToday(today: string): void {
  // Dates are compared as text. Any other format would keep an ended exception alive.
  if (!isCalendarDate(today)) {
    throw new StonekeepError('CONFIG', 'today must be a calendar date written as YYYY-MM-DD');
  }
}

/**
 * True while an exception covers this field and rule. The last day, `expiresOn`, still counts.
 * After it the answer is false, so the rule applies again, and `expiredExceptions` lists it.
 */
export function isExcepted(
  policy: DataPolicy | undefined,
  fieldId: string,
  rule: ReviewRule,
  today: string,
): boolean {
  assertToday(today);
  return (policy?.exceptions ?? []).some(
    (e) => e.field === fieldId && e.rule === rule && e.expiresOn >= today,
  );
}

/**
 * Exceptions past their last day, one `exception-expired` finding each. One that was renewed (a
 * later entry for the same field and rule is still valid) is history and not listed.
 */
export function expiredExceptions(
  policy: DataPolicy | undefined,
  today: string,
): PolicyException[] {
  assertToday(today);
  return (policy?.exceptions ?? [])
    .filter((e) => e.expiresOn < today && !isExcepted(policy, e.field, e.rule, today))
    .sort(compareExceptions);
}

// ---------------------------------------------------------------------------
// Gaps

export interface PolicyGaps {
  /** Fields of the map without a purpose or an owner. All of them when there is no policy. */
  undecided: { fieldId: string; missing: ('purpose' | 'owner')[] }[];
  /** Field ids that only the policy knows: a typo, or a field that was removed or renamed. */
  dangling: string[];
  /** `activity` values that `stonekeep.ropa.yaml` does not have. Empty when there is no such file. */
  unknownActivities: { fieldId: string; activity: string }[];
}

/** An exception for these rules names a field that is not in the map, and that is correct. */
const RULES_ABOUT_ABSENT_FIELDS: ReadonlySet<ReviewRule> = new Set([
  'field-removed',
  'possible-rename',
  'policy-dangling',
]);

/** What one version of the files leaves open. Says nothing about whether a decision is right. */
export function policyGaps(snapshot: ReviewSnapshot): PolicyGaps {
  const decisions = new Map(Object.entries(snapshot.policy?.fields ?? {}));
  const ids = new Set(snapshot.map.fields.map((f) => f.id));
  // without a ROPA file there is nothing to check the references against
  const activities = snapshot.activities && new Set(snapshot.activities);

  const undecided: PolicyGaps['undecided'] = [];
  for (const fieldId of unique([...ids])) {
    const decision = decisions.get(fieldId);
    const missing = (['purpose', 'owner'] as const).filter(
      (k) => !decision?.[k]?.trim() || isUndetermined(decision[k]),
    );
    if (missing.length > 0) undecided.push({ fieldId, missing });
  }

  const named = [
    ...decisions.keys(),
    ...(snapshot.policy?.exceptions ?? [])
      .filter((e) => !RULES_ABOUT_ABSENT_FIELDS.has(e.rule))
      .map((e) => e.field),
  ];
  const unknownActivities: PolicyGaps['unknownActivities'] = [];
  for (const fieldId of unique([...decisions.keys()])) {
    const activity = decisions.get(fieldId)?.activity;
    if (activity !== undefined && activities && !activities.has(activity)) {
      unknownActivities.push({ fieldId, activity });
    }
  }
  return { undecided, dangling: unique(named.filter((id) => !ids.has(id))), unknownActivities };
}

/** The same hygiene for other files that people and the program write together (`stonekeep.dpia.yaml`). */
export { checked as checkedText, date as calendarDate, UNSAFE as UNSAFE_TEXT };
