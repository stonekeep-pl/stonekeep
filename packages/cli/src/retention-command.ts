import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { StonekeepError, dateInZone } from '@stonekeep/core';
import {
  RETENTION_EXPLANATION_PL,
  RETENTION_OUTCOME_PL,
  calculateRetentionPlan,
  describePolicyIssuePl,
  parseRetentionFacts,
  parseRetentionPolicy,
  type MissingFact,
  type PolicyIssue,
  type RetentionDecision,
  type RetentionFacts,
  type RetentionPlan,
} from '@stonekeep/core/retention';
import type { Io } from './index.js';

export interface RetentionPlanFlags {
  /** The customer's rules (YAML or JSON). */
  rules?: string | undefined;
  /** Facts about one person's records (YAML or JSON). */
  facts?: string | undefined;
  /** The person asked for erasure (Art. 17 GDPR). Default: periodic review. */
  request: boolean;
  json: boolean;
}

const GROUP_PL = {
  invoice: 'faktura',
  order: 'zamówienie',
  marketing_profile: 'profil marketingowy',
} as const;
const PLACE_PL = {
  ksef: 'KSeF',
  accounting_service: 'program do faktur',
  backup: 'kopie zapasowe',
  other: 'inny system',
} as const;
const EXISTS_PL = { yes: 'jest', no: 'nie ma', unknown: 'nie wiadomo, sprawdź' } as const;
const HOLD_PL = {
  dispute: 'spór lub reklamacja',
  claim: 'roszczenie',
  proceedings: 'postępowanie lub kontrola',
  limitation_changed: 'zmieniony bieg przedawnienia',
  restriction_requested: 'żądanie ograniczenia przetwarzania',
} as const;

const missingPl = (m: MissingFact): string => {
  if (m.fact === 'date') return `data ${m.event} (${m.column})`;
  if (m.fact === 'flag') return `informacja ${m.flag}`;
  if (m.fact === 'linked_documents') return 'lista korekt (linkedDocuments, pusta gdy ich nie ma)';
  if (m.fact === 'withdrawal') return `jasna data ${m.event} w rekordzie ${m.table}/${m.recordId}`;
  return `dane dokumentu ${m.table}/${m.recordId}`;
};

function detailPl(d: RetentionDecision): string {
  switch (d.outcome) {
    case 'keep_until':
      return ` ${d.until === null ? 'bez daty końcowej' : `do ${d.until} włącznie`} (reguły: ${d.basis.join(', ')})`;
    case 'blocked':
      return ` (${d.holds.map((h) => HOLD_PL[h]).join(', ')})`;
    case 'unknown':
      return ` (brakuje: ${d.missing.map(missingPl).join('; ')})`;
    default:
      return '';
  }
}

/** The plan cannot check these statements, so the person who reads it has to see them as statements. */
function noCorrectionsPl(records: readonly RetentionFacts[]): string | null {
  const named = records
    .filter((r) => r.linkedDocuments?.length === 0)
    .map((r) => `${r.table}/${r.recordId}`);
  return named.length > 0
    ? `Według podanych faktów bez korekt: ${named.join(', ')}. Plan tego nie sprawdza.`
    : null;
}

function printPlan(
  plan: Extract<RetentionPlan, { status: 'calculated' }>,
  records: readonly RetentionFacts[],
  io: Io,
): void {
  const out = (line: string): void => {
    io.stdout(`${line}\n`);
  };
  out('Plan przechowywania (tylko obliczenie, niczego nie usunięto)');
  out(`Dzień: ${plan.inputs.calculatedFor}`);
  out(
    `Tryb: ${plan.mode === 'erasure_request' ? 'żądanie usunięcia danych' : 'przegląd okresowy'}`,
  );
  out(
    `Wersja polityki: ${plan.inputs.policyVersion} (skrót ${plan.inputs.policyDigest.slice(0, 12)})`,
  );
  let record = '';
  for (const d of plan.decisions) {
    const name = `${d.groups.map((g) => GROUP_PL[g]).join(', ')} ${d.columns[0].split('.')[0] ?? ''}/${d.recordId}`;
    if (name !== record) out(`\n${name}`);
    record = name;
    out(`  ${RETENTION_OUTCOME_PL[d.outcome]}${detailPl(d)}`);
    out(`    kolumny: ${d.columns.map((c) => c.split('.')[1]).join(', ')}`);
    out(`    dlaczego: ${d.explanations.map((e) => RETENTION_EXPLANATION_PL[e]).join('; ')}`);
    if (d.unnamedGroups)
      out(`    nienazwane grupy z regułami: ${d.unnamedGroups.map((g) => GROUP_PL[g]).join(', ')}`);
    if (d.restrictUse) out('    nie wolno używać tych danych do marketingu');
  }
  if (plan.otherCopies.length > 0) {
    out('\nKopie poza tą bazą, plan ich nie zmienia:');
    for (const c of plan.otherCopies) {
      out(`  ${c.table}/${c.recordId}: ${PLACE_PL[c.place]}, ${EXISTS_PL[c.exists]}`);
    }
  }
  const stated = noCorrectionsPl(records);
  if (stated !== null) out(`\n${stated}`);
  if (plan.execution.allowed) out('\nWykonanie: nic go nie blokuje, decyzję podejmuje człowiek.');
  else {
    out('\nWykonanie: zabronione');
    for (const e of plan.execution.explanations) out(`  - ${e}`);
  }
  out('\nPo zmianie reguł, faktów, bazy lub konfiguracji albo w innym dniu oblicz plan od nowa.');
  out('To nie jest porada prawna. Podstawy i okresy potwierdza osoba odpowiedzialna.');
}

function read(io: Io, flag: string, path: string | undefined): string {
  if (path === undefined) throw new StonekeepError('CONFIG', `Missing --${flag} <file>`);
  const file = resolve(io.cwd, path);
  if (!existsSync(file)) throw new StonekeepError('CONFIG', `--${flag}: file not found: ${path}`);
  return readFileSync(file, 'utf8');
}

/**
 * `stonekeep retention plan --rules <file> --facts <file> [--request] [--json]`. Reads two files,
 * contacts nothing and changes nothing. The database schema is not read, so a plan that erases
 * something always ends with execution forbidden. Exit 0 for a calculated plan, 2 for refused rules.
 */
export function runRetentionPlan(flags: RetentionPlanFlags, io: Io, now = new Date()): number {
  const parsed = parseRetentionPolicy(read(io, 'rules', flags.rules));
  const refuse = (issues: readonly PolicyIssue[]): number => {
    if (flags.json) io.stdout(`${JSON.stringify({ status: 'refused', issues }, null, 2)}\n`);
    else {
      io.stderr('Nie obliczono planu. Popraw plik z regułami:\n');
      for (const issue of issues) io.stderr(`  - ${describePolicyIssuePl(issue)}\n`);
    }
    return 2;
  };
  if (!parsed.ok) return refuse(parsed.issues);
  const facts = parseRetentionFacts(read(io, 'facts', flags.facts));
  const plan = calculateRetentionPlan({
    policy: parsed.policy,
    facts: facts.records,
    rowCounts: facts.rowCounts,
    day: dateInZone(now.toISOString()),
    mode: flags.request ? 'erasure_request' : 'scheduled',
  });
  if (plan.status === 'refused') return refuse(plan.issues);
  if (flags.json) io.stdout(`${JSON.stringify(plan, null, 2)}\n`);
  else printPlan(plan, facts.records, io);
  return 0;
}
