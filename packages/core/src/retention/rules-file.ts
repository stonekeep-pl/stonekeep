import { parseYamlText } from '../yaml-text.js';
import { z } from 'zod';
import { addDays } from '../dsar/calendar.js';
import { StonekeepError } from '../errors.js';
import {
  FACT_FLAGS,
  HOLD_KINDS,
  COPY_PLACES,
  PERIOD_ENDS,
  RECORD_GROUPS,
  RULE_KINDS,
  START_EVENTS,
  type ColumnRef,
  type PolicyIssue,
  type PolicyIssueCode,
  type RetentionFacts,
  type RetentionPolicy,
  type RetentionRule,
} from './types.js';

/**
 * The customer's rules file and the facts file. Both are read strictly: an unknown key or a missing
 * source, version, owner or column list refuses the file. Messages name places and codes, never
 * values, because a facts file could hold data somebody put there by mistake.
 */

export function isIsoDate(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  try {
    return addDays(value, 0) === value;
  } catch {
    return false;
  }
}

const ident = z.string().regex(/^[A-Za-z_][A-Za-z0-9_$]*$/);
const columnRef = z.string().regex(/^[A-Za-z_][A-Za-z0-9_$]*\.[A-Za-z_][A-Za-z0-9_$]*$/);
const text = z.string().trim().min(1);
const isoDate = z.string().refine(isIsoDate);
const unit = z.number().int().positive().max(40_000);

const eventSource = z
  .object({ event: z.enum(START_EVENTS), column: columnRef, required: z.boolean() })
  .strict();

const period = z
  .object({
    years: unit.optional(),
    months: unit.optional(),
    days: unit.optional(),
    endsAt: z.enum(PERIOD_ENDS),
  })
  .strict()
  .refine((p) => [p.years, p.months, p.days].filter((v) => v !== undefined).length === 1);

const ruleSchema = z
  .object({
    id: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]*$/),
    group: z.enum(RECORD_GROUPS),
    kind: z.enum(RULE_KINDS),
    purpose: text,
    scope: z.object({ table: ident, columns: z.array(ident).min(1) }).strict(),
    appliesWhen: z
      .array(z.object({ flag: z.enum(FACT_FLAGS), is: z.boolean() }).strict())
      .optional(),
    start: z.object({ pick: z.literal('latest'), events: z.array(eventSource).min(1) }).strict(),
    period,
    endsEarlyOn: z.array(eventSource).optional(),
    consentBased: z.boolean().optional(),
    holdsNotApplicable: z
      .array(z.object({ hold: z.enum(HOLD_KINDS), why: text }).strict())
      .optional(),
    dataHeldIn: z
      .array(z.object({ table: ident, columns: z.array(ident).min(1) }).strict())
      .optional(),
    requiredLinks: z.array(columnRef).optional(),
    keepForLinkedDocument: z.array(ident).optional(),
    priority: z.number().int().optional(),
    source: z.object({ title: text, url: text, version: text, readOn: isoDate }).strict(),
    confirmation: z.union([
      z.object({ status: z.literal('example') }).strict(),
      z.object({ status: z.literal('confirmed'), by: text, on: isoDate }).strict(),
    ]),
    reviewBy: isoDate,
    owner: text,
  })
  .strict();

const policySchema = z
  .object({
    version: z.literal(1),
    policyVersion: text,
    rules: z.array(ruleSchema).min(1),
    noRuleNeeded: z
      .array(z.object({ table: ident, columns: z.array(ident).min(1), why: text }).strict())
      .optional(),
  })
  .strict();

const CODE_BY_RULE_FIELD: Record<string, PolicyIssueCode> = {
  scope: 'scope_whole_table',
  source: 'rule_source_incomplete',
  owner: 'rule_owner_missing',
  reviewBy: 'rule_review_date_invalid',
  period: 'rule_period_invalid',
};

function schemaIssues(raw: unknown, error: z.ZodError): PolicyIssue[] {
  const rules = (raw as { rules?: unknown } | null)?.rules;
  return error.issues.map((issue) => {
    const [top, index, field] = issue.path;
    const path = issue.path.join('.');
    const inRule = top === 'rules' && typeof index === 'number';
    if (!inRule) {
      const code = top === 'policyVersion' ? 'policy_version_missing' : 'rule_malformed';
      return { code, ...(path !== '' && { path }) };
    }
    const id = Array.isArray(rules)
      ? (rules[index] as { id?: unknown } | null | undefined)?.id
      : undefined;
    // `scope.table` with a bad name is a malformed rule, missing or wild columns are not.
    const wholeTable = field === 'scope' && issue.path[3] !== 'table';
    const code =
      field === 'scope' && !wholeTable
        ? 'rule_malformed'
        : (CODE_BY_RULE_FIELD[String(field)] ?? 'rule_malformed');
    return { code, ...(typeof id === 'string' && { ruleId: id }), path };
  });
}

const refParts = (ref: string): [string, string] => {
  const [table = '', column = ''] = ref.split('.');
  return [table, column];
};

/** Two conditions that can never hold for the same record. */
const exclude = (a: RetentionRule, b: RetentionRule): boolean =>
  (a.appliesWhen ?? []).some((x) =>
    (b.appliesWhen ?? []).some((y) => x.flag === y.flag && x.is !== y.is),
  );

const samePeriod = (a: RetentionRule, b: RetentionRule): boolean => {
  const key = (r: RetentionRule): string =>
    JSON.stringify([
      r.period.years ?? 0,
      r.period.months ?? 0,
      r.period.days ?? 0,
      r.period.endsAt,
      r.start.events.map((e) => [e.event, e.column, e.required]),
      (r.endsEarlyOn ?? []).map((e) => [e.event, e.column]),
    ]);
  return key(a) === key(b);
};

/**
 * What the check reads of a catalog; the engine's `Catalog` fits. Written out here, because the file of
 * the engine names types of `pg` and this one is read through the main entry, which needs no other package.
 */
export interface PolicyCatalog {
  tables: ReadonlyMap<string, { columns: readonly { name: string }[] }>;
  foreignKeys: readonly { table: string; columns: readonly string[] }[];
}

/** Checks a policy from any origin. The columns are compared with the database when a catalog is given. */
export function checkRetentionPolicy(raw: unknown, catalog?: PolicyCatalog): PolicyIssue[] {
  const parsed = policySchema.safeParse(raw);
  if (!parsed.success) return schemaIssues(raw, parsed.error);
  const policy = parsed.data as unknown as RetentionPolicy;
  const issues: PolicyIssue[] = [];
  const ids = new Set<string>();

  const missingColumn = (ref: string): boolean => {
    const [table, column] = refParts(ref);
    return catalog?.tables.get(table)?.columns.some((c) => c.name === column) !== true;
  };
  const checkScope = (table: string, columns: readonly string[], ruleId?: string): void => {
    if (!catalog) return;
    const at = ruleId !== undefined ? { ruleId } : {};
    if (!catalog.tables.has(table)) {
      issues.push({ code: 'scope_table_unknown', ...at, table });
      return;
    }
    for (const c of columns) {
      const column = `${table}.${c}`;
      if (missingColumn(column)) issues.push({ code: 'scope_column_unknown', ...at, column });
    }
  };

  for (const rule of policy.rules) {
    const at = { ruleId: rule.id };
    if (ids.has(rule.id)) issues.push({ code: 'rule_id_duplicate', ...at });
    ids.add(rule.id);
    checkScope(rule.scope.table, rule.scope.columns, rule.id);

    const events = [...rule.start.events, ...(rule.endsEarlyOn ?? [])];
    if (catalog) {
      for (const e of events) {
        if (missingColumn(e.column))
          issues.push({ code: 'event_column_unknown', ...at, column: e.column });
      }
    }
    if (
      rule.period.endsAt === 'exact' &&
      rule.start.events.some((e) => e.event === 'tax_year_end_of_payment_deadline')
    ) {
      issues.push({ code: 'rule_start_period_mismatch', ...at });
    }
    if (
      rule.kind !== 'maximum' &&
      (rule.endsEarlyOn ?? rule.priority ?? rule.consentBased) !== undefined
    )
      issues.push({ code: 'rule_kind_mismatch', ...at });
    if (rule.kind !== 'obligation' && rule.keepForLinkedDocument !== undefined)
      issues.push({ code: 'rule_kind_mismatch', ...at });
    for (const c of rule.keepForLinkedDocument ?? []) {
      if (!rule.scope.columns.includes(c))
        issues.push({ code: 'scope_column_unknown', ...at, column: `${rule.scope.table}.${c}` });
    }
    if (rule.kind === 'maximum' && rule.dataHeldIn !== undefined)
      issues.push({ code: 'rule_kind_mismatch', ...at });
    for (const held of rule.dataHeldIn ?? []) checkScope(held.table, held.columns, rule.id);
    for (const link of rule.requiredLinks ?? []) {
      const [table, column] = refParts(link);
      const known =
        table === rule.scope.table &&
        (!catalog ||
          catalog.foreignKeys.some((fk) => fk.table === table && fk.columns.includes(column)));
      if (!known) issues.push({ code: 'required_link_unknown', ...at, column: link });
    }
  }

  const maximums = policy.rules.filter((r) => r.kind === 'maximum');
  maximums.forEach((a, i) => {
    for (const b of maximums.slice(i + 1)) {
      if (a.scope.table !== b.scope.table || a.group !== b.group) continue;
      if ((a.priority ?? 0) !== (b.priority ?? 0) || exclude(a, b) || samePeriod(a, b)) continue;
      for (const c of a.scope.columns) {
        if (b.scope.columns.includes(c))
          issues.push({ code: 'rules_conflict', ruleId: a.id, column: `${a.scope.table}.${c}` });
      }
    }
  });
  for (const entry of policy.noRuleNeeded ?? []) {
    checkScope(entry.table, entry.columns);
    for (const rule of policy.rules) {
      if (rule.scope.table !== entry.table) continue;
      for (const c of entry.columns) {
        if (rule.scope.columns.includes(c))
          issues.push({ code: 'rules_conflict', ruleId: rule.id, column: `${entry.table}.${c}` });
      }
    }
  }
  return issues;
}

export const POLICY_ISSUE_PL: Record<PolicyIssueCode, string> = {
  scope_whole_table:
    'zakres musi wymieniać kolumny; cała tabela, pusta lista i „*” są niedozwolone',
  scope_table_unknown: 'tabela z zakresu nie istnieje w bazie',
  scope_column_unknown: 'kolumna z zakresu nie istnieje albo nie należy do zakresu reguły',
  event_column_unknown: 'kolumna z datą zdarzenia nie istnieje w bazie',
  required_link_unknown:
    'wymagane powiązanie nie jest kluczem obcym tej tabeli widocznym dla silnika',
  rule_id_duplicate: 'identyfikator reguły się powtarza',
  rule_source_incomplete: 'źródło musi mieć tytuł, adres, wersję i datę odczytu',
  rule_owner_missing: 'brakuje właściciela reguły (roli)',
  rule_review_date_invalid: 'brakuje poprawnej daty przeglądu (RRRR-MM-DD)',
  rule_period_invalid:
    'okres musi mieć dokładnie jedną jednostkę (lata, miesiące albo dni) i endsAt',
  rule_start_period_mismatch:
    'termin płatności podatku liczy się do końca roku: ustaw endsAt: end_of_calendar_year',
  rule_kind_mismatch:
    'endsEarlyOn, priority i consentBased są tylko dla reguł maximum, keepForLinkedDocument tylko dla obligation, a dataHeldIn nie dla maximum',
  rules_conflict: 'dwa zapisy przeczą sobie w tej samej kolumnie',
  policy_version_missing: 'brakuje wersji polityki (policyVersion)',
  rule_malformed: 'brakujące pole, nieznana nazwa albo niedozwolona wartość',
  table_without_rules: 'fakty opisują tabelę, której nie obejmuje żadna reguła tej grupy',
};

export function describePolicyIssuePl(issue: PolicyIssue): string {
  const where = [
    issue.ruleId !== undefined ? `reguła ${issue.ruleId}` : undefined,
    issue.column ?? issue.table,
    issue.path !== undefined ? `miejsce ${issue.path}` : undefined,
  ].filter((v) => v !== undefined);
  return `${where.length > 0 ? `${where.join(', ')}: ` : ''}${POLICY_ISSUE_PL[issue.code]} [${issue.code}]`;
}

export type RetentionPolicyFile =
  | { ok: true; policy: RetentionPolicy }
  | { ok: false; issues: readonly [PolicyIssue, ...PolicyIssue[]] };

function parseFile(source: string, what: string): unknown {
  try {
    // `core`: dates stay text, so a wrong one is reported instead of silently converted.
    return parseYamlText(source.replace(/^\uFEFF/, ''), { schema: 'core' });
  } catch {
    // The parser's message can quote the content.
    throw new StonekeepError('CONFIG', `${what} is not valid YAML or JSON`);
  }
}

/** Read the customer's rules (YAML or JSON). Nothing is filled in: a gap is an issue. */
export function parseRetentionPolicy(source: string, catalog?: PolicyCatalog): RetentionPolicyFile {
  const raw = parseFile(source, 'The retention rules file');
  const [first, ...rest] = checkRetentionPolicy(raw, catalog);
  if (first) return { ok: false, issues: [first, ...rest] };
  return { ok: true, policy: policySchema.parse(raw) as unknown as RetentionPolicy };
}

// ---------------------------------------------------------------------------
// Facts file

const answer = z.enum(['yes', 'no', 'unknown']);
const factDate = z.union([
  // A bad date is kept as text here; the plan counts it as unknown and blocks.
  z.object({ state: z.literal('known'), date: z.string() }).strict(),
  z.object({ state: z.literal('not_occurred') }).strict(),
  z
    .object({ state: z.literal('unknown'), why: z.enum(['missing', 'empty', 'not_a_date']) })
    .strict(),
]);
const hold = z.union([
  z.object({ state: z.enum(['none', 'open', 'unknown']) }).strict(),
  z
    .object({
      state: z.literal('closed'),
      closedOn: z.string(),
      periodEnds: z.record(isoDate).optional(),
    })
    .strict(),
]);
/** Letters, digits, `-` and `_`: an e-mail address or a full name does not fit. */
const recordId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const factsSchema = z
  .object({
    version: z.literal(1),
    records: z
      .array(
        z
          .object({
            recordId,
            group: z.enum(RECORD_GROUPS).optional(),
            groups: z.array(z.enum(RECORD_GROUPS)).min(1).optional(),
            groupsNotApplicable: z
              .array(z.object({ group: z.enum(RECORD_GROUPS), why: text }).strict())
              .optional(),
            table: ident,
            dates: z.record(z.enum(START_EVENTS), factDate).default({}),
            holds: z.record(z.enum(HOLD_KINDS), hold).default({}),
            flags: z.record(z.enum(FACT_FLAGS), answer).default({}),
            linkedDocuments: z
              .array(
                z
                  .object({
                    table: ident,
                    recordId,
                    relation: z.enum(['corrected_by', 'corrects', 'refunded_by']),
                  })
                  .strict(),
              )
              .optional(),
            otherCopies: z
              .array(z.object({ place: z.enum(COPY_PLACES), exists: answer }).strict())
              .optional(),
          })
          .strict()
          .refine((r) => (r.group === undefined) !== (r.groups === undefined), { path: ['groups'] })
          .refine(
            (r) =>
              !r.groupsNotApplicable?.some(
                (n) => n.group === r.group || r.groups?.includes(n.group),
              ),
            { path: ['groupsNotApplicable'] },
          ),
      )
      .min(1),
    rowCounts: z.record(ident, z.number().int().nonnegative()).default({}),
  })
  .strict();

export interface RetentionFactsFile {
  records: RetentionFacts[];
  /** Rows of this person per table, counted in the database. `0`: checked, there are none. */
  rowCounts: Record<string, number>;
}

/** Read the facts about one person's records (YAML or JSON). */
export function parseRetentionFacts(source: string): RetentionFactsFile {
  const parsed = factsSchema.safeParse(parseFile(source, 'The retention facts file'));
  if (!parsed.success) {
    const places = [...new Set(parsed.error.issues.map((i) => i.path.join('.') || '(top level)'))];
    throw new StonekeepError(
      'CONFIG',
      `Invalid retention facts file. Check: ${places.slice(0, 10).join(', ')}. ` +
        'A record id may only have letters, digits, "-" and "_".',
    );
  }
  return {
    records: parsed.data.records as unknown as RetentionFacts[],
    rowCounts: parsed.data.rowCounts,
  };
}

export const columnOf = (table: string, column: string): ColumnRef => `${table}.${column}`;
