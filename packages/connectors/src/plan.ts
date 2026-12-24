/**
 * The plan a person saw, as a short code. A dry run prints it, `--apply` gives it back, and the
 * engine compares both inside its transaction before the first change.
 *
 * `plan1-<minute>-<digest>-<hints>`: the digest of 128 bits decides. The hints, 12 bits for each
 * part, only tell what changed. The code is not a signature: it binds a run to a plan, it does not
 * prove who saw it.
 */
import { createHash } from 'node:crypto';
import type { PlanFacts } from '@stonekeep/core/engine';

/** Long enough for a weekend, short enough that the person still remembers what was shown. */
export const PLAN_HOURS = 72;
/** Computers disagree by minutes. */
const CLOCK_TOLERANCE_MS = 5 * 60_000;

const PARTS = [
  'database',
  'schema',
  'config',
  'rules',
  'rows',
  'accounts',
  'person',
  'mode',
] as const;
type Part = (typeof PARTS)[number];

const PART_PL: Readonly<Record<Part, string>> = {
  database: 'inna baza danych albo inny serwer',
  schema:
    'struktura bazy (tabele, klucze, wyzwalacze, funkcje lub prawa) albo główna wersja serwera PostgreSQL',
  config: 'konfiguracja łącznika',
  rules: 'kolumny z danymi osobowymi (mapa, reguły) albo decyzja reguł przechowywania',
  rows: 'liczba wierszy osoby, same wiersze albo miejsca, w których są jej dane',
  accounts: 'wpisy tej osoby u dostawcy, konto dostawcy albo lista systemów',
  person: 'osoba albo jej identyfikatory',
  mode: 'sposób wykonania (usunięcie lub wyczyszczenie danych, opcje)',
};

export interface PlanAccount {
  connector: string;
  state: AccountState;
  /** Digest of the account id. Null when the provider did not name the account. */
  mark: string | null;
}

export type AccountState =
  /** A person accepted exactly this account. */
  | 'accepted'
  | 'not_accepted'
  /** The provider refused to say whose key it is. */
  | 'unreadable'
  /** The connector has no way to ask. */
  | 'not_supported';

export interface PlanRecord {
  version: 1;
  code: string;
  issuedAt: string;
  expiresAt: string;
  /** Rows of the person by table and action. */
  rows: Record<string, number>;
  accounts: PlanAccount[];
  /**
   * False when nothing secret could key the mark of the person: no ledger secret, no database password
   * and no answer of the server about itself. Then two people with equal rows have the same code.
   */
  coversPerson: boolean;
}

const sha = (value: unknown): string =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');
const sorted = (o: Readonly<Record<string, unknown>>): [string, unknown][] =>
  Object.entries(o).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

export interface PlanInput {
  facts: PlanFacts | undefined;
  accounts: readonly PlanAccount[];
  /** For each service: a keyed mark of every record that would be changed, and what happens to it. */
  records: readonly (readonly (readonly [mark: string, does: string])[])[];
  /** Keyed code of the person and the ids used at the providers. */
  person: string | undefined;
  /** Everything else that decides how the run works. */
  mode: readonly unknown[];
}

export function makePlan(input: PlanInput, issued: Date): PlanRecord {
  const { facts } = input;
  const values: Record<Part, unknown> = {
    database: facts?.database,
    schema: facts?.schema,
    config: facts?.config,
    rules: [facts?.rules, facts?.retention],
    rows: [sorted(facts?.rows ?? {}), facts?.keys],
    // Accepting an account later changes the verdict, not what the run does.
    accounts: input.accounts.map((a, i) => [a.connector, a.mark, input.records[i] ?? []]),
    person: input.person,
    mode: input.mode,
  };
  const digests = PARTS.map((p) => sha([p, values[p] ?? null]));
  const minute = Math.floor(issued.getTime() / 60_000);
  return {
    version: 1,
    code: [
      'plan1',
      minute.toString(36),
      sha(digests).slice(0, 32),
      digests.map((d) => d.slice(0, 3)).join(''),
    ].join('-'),
    issuedAt: new Date(minute * 60_000).toISOString(),
    expiresAt: new Date((minute + PLAN_HOURS * 60) * 60_000).toISOString(),
    rows: { ...facts?.rows },
    accounts: [...input.accounts],
    coversPerson: input.person !== undefined || facts?.keys !== undefined,
  };
}

const CODE = /^plan1-([0-9a-z]{1,8})-([0-9a-f]{32})-([0-9a-f]{24})$/;

/** What differs from the plan a person saw, in Polish. Empty: nothing. */
export function comparePlan(expected: unknown, now: PlanRecord, at: Date): string[] {
  const seen = (typeof expected === 'string' ? { code: expected } : expected) as {
    code?: unknown;
    rows?: unknown;
  } | null;
  const code = CODE.exec(typeof seen?.code === 'string' ? seen.code.trim() : '');
  const current = CODE.exec(now.code);
  if (!code || !current) return ['to nie jest kod planu: skopiuj go z próby bez --apply'];
  const issued = parseInt(code[1] ?? '', 36) * 60_000;
  if (issued - at.getTime() > CLOCK_TOLERANCE_MS)
    return ['plan ma datę z przyszłości: sprawdź zegar komputera'];
  if (at.getTime() - issued > PLAN_HOURS * 3_600_000)
    return [`plan jest starszy niż ${PLAN_HOURS} godziny: obejrzyj nowy`];
  if (code[2] === current[2]) return [];
  const hint = (c: RegExpExecArray, i: number): string => (c[3] ?? '').slice(i * 3, i * 3 + 3);
  const changed = PARTS.filter((_, i) => hint(code, i) !== hint(current, i));
  if (changed.length === 0) return ['coś innego niż w planie, kod nie mówi co'];
  return changed.map((p) =>
    p === 'rows' ? `${PART_PL.rows}${rowDifference(seen?.rows, now.rows)}` : PART_PL[p],
  );
}

/**
 * The plan of a run that was checked against the one a person saw and agreed to: the same plan, so it
 * keeps the code and the time of that one. Whoever approved the code has to find it in the report, also
 * when the run starts hours later.
 */
export function asAgreed(expected: unknown, now: PlanRecord): PlanRecord {
  const seen = typeof expected === 'string' ? expected : (expected as { code?: unknown }).code;
  const code = CODE.exec(typeof seen === 'string' ? seen.trim() : '');
  if (code === null) return now;
  const issued = parseInt(code[1] ?? '', 36) * 60_000;
  return {
    ...now,
    code: code[0],
    issuedAt: new Date(issued).toISOString(),
    expiresAt: new Date(issued + PLAN_HOURS * 3_600_000).toISOString(),
  };
}

/** Only with the whole plan: the code holds no numbers. */
function rowDifference(before: unknown, now: Readonly<Record<string, number>>): string {
  if (typeof before !== 'object' || before === null) return '';
  const old = before as Record<string, unknown>;
  const list = [...new Set([...Object.keys(old), ...Object.keys(now)])]
    .filter((k) => old[k] !== now[k])
    .map((k) => `${k}: ${typeof old[k] === 'number' ? old[k] : 'brak'} -> ${now[k] ?? 'brak'}`);
  return list.length > 0 ? ` (${list.join(', ')})` : '';
}
