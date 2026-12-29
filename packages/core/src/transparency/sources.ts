/**
 * What the project itself says about each field today: the retention rules, the recipients in the
 * policy and in the record of processing, and the dates by which someone has to look again. These
 * are read from the files people already keep; this module writes none of them.
 */
import { existsSync, readFileSync } from 'node:fs';
import { StonekeepError } from '../errors.js';
import { describePolicyIssuePl, parseRetentionPolicy } from '../retention/rules-file.js';
import type { RetentionRule } from '../retention/types.js';
import { readPolicy } from '../policy.js';
import { parseRopa, type RopaConfig } from '../ropa.js';
import { readOwnFile } from '../json-text.js';
import type { DataMap } from '../types.js';
import { parseYamlText } from '../yaml-text.js';
import { periodPl } from './notice-parse.js';

export interface RuleFact {
  ruleId: string;
  /** `60m` or `30d`. */
  norm: string;
  endsAt: 'exact' | 'end_of_calendar_year';
  confirmed: boolean;
}

export interface FieldFacts {
  retention: RuleFact[];
  /** Recipients named in the policy of the field and in its processing activities. */
  recipients: string[];
  /** `true` when the policy states the recipients (also an empty list). */
  recipientsStated: boolean;
  activities: string[];
}

export interface DatedItem {
  source: 'policy' | 'exception' | 'rule';
  /** Policy field, exception or rule id. */
  ref: string;
  field?: string;
  due: string;
  owner?: string;
}

export interface ProjectSources {
  fields: Record<string, FieldFacts>;
  dated: DatedItem[];
  /** The files that were read, for the report. */
  read: string[];
}

export interface SourcePaths {
  policy?: string | undefined;
  ropa?: string | undefined;
  retention?: string | undefined;
}

const sameTable = (scope: string, entity: string): boolean =>
  scope === entity || entity.endsWith(`.${scope}`) || scope.endsWith(`.${entity}`);

function periodNorm(rule: RetentionRule): string {
  const p = rule.period as { years?: number; months?: number; days?: number };
  if (p.days !== undefined) return `${p.days}d`;
  return `${(p.years ?? 0) * 12 + (p.months ?? 0)}m`;
}

/** `5 lat, do końca roku kalendarzowego` for a report. */
export function ruleFactPl(f: RuleFact): string {
  return `${periodPl(f.norm)}${f.endsAt === 'end_of_calendar_year' ? ' (do końca roku kalendarzowego)' : ''}, reguła ${f.ruleId}${f.confirmed ? '' : ' (przykład, niepotwierdzona)'}`;
}

/** The fingerprint a review compares: changes when a period or a rule is replaced. */
export const retentionFingerprint = (facts: FieldFacts | undefined): string[] =>
  (facts?.retention ?? []).map((r) => `${r.ruleId}:${r.norm}:${r.endsAt}`).sort();

export const recipientsFingerprint = (facts: FieldFacts | undefined): string[] =>
  [...(facts?.recipients ?? [])].map((r) => r.trim().toLowerCase()).sort();

export function loadSources(map: DataMap, paths: SourcePaths): ProjectSources {
  const fields: Record<string, FieldFacts> = {};
  for (const f of map.fields) {
    fields[f.id] = { retention: [], recipients: [], recipientsStated: false, activities: [] };
  }
  const dated: DatedItem[] = [];
  const read: string[] = [];

  let ropa: RopaConfig | undefined;
  if (paths.ropa !== undefined && existsSync(paths.ropa)) {
    let raw: unknown;
    try {
      raw = parseYamlText(readOwnFile(paths.ropa));
    } catch {
      throw new StonekeepError('CONFIG', `Plik ${paths.ropa} nie jest poprawnym YAML-em.`);
    }
    ropa = parseRopa(raw, paths.ropa);
    read.push(paths.ropa);
  }
  if (paths.policy !== undefined && existsSync(paths.policy)) {
    const policy = readPolicy(paths.policy);
    read.push(paths.policy);
    for (const [id, fp] of Object.entries(policy.fields)) {
      const facts = fields[id];
      if (fp.recipients !== undefined && facts !== undefined) {
        for (const one of fp.recipients) facts.recipients.push(one);
        facts.recipientsStated = true;
      }
      if (fp.activity !== undefined && facts !== undefined) facts.activities.push(fp.activity);
      if (fp.reviewBy !== undefined) {
        dated.push({
          source: 'policy',
          ref: id,
          field: id,
          due: fp.reviewBy,
          ...(fp.owner !== undefined ? { owner: fp.owner } : {}),
        });
      }
    }
    for (const e of policy.exceptions) {
      dated.push({
        source: 'exception',
        ref: `${e.field}/${e.rule}`,
        field: e.field,
        due: e.expiresOn,
        owner: e.approvedBy,
      });
    }
  }
  if (ropa !== undefined) {
    for (const a of ropa.activities) {
      for (const f of map.fields) {
        const facts = fields[f.id];
        if (facts === undefined) continue;
        const covered =
          a.fields.includes(f.id) ||
          a.entities.some((e) => e === f.entity || sameTable(e, f.entity)) ||
          facts.activities.includes(a.id);
        if (!covered) continue;
        facts.activities.push(a.id);
        for (const one of a.recipients) facts.recipients.push(one);
      }
    }
  }
  if (paths.retention !== undefined && existsSync(paths.retention)) {
    const parsed = parseRetentionPolicy(readFileSync(paths.retention, 'utf8'));
    if (!parsed.ok) {
      throw new StonekeepError(
        'CONFIG',
        `Reguły przechowywania (${paths.retention}) zostały odrzucone, więc nie wiadomo, jakie okresy obowiązują:\n${parsed.issues.map((i) => `  - ${describePolicyIssuePl(i)}`).join('\n')}`,
      );
    }
    read.push(paths.retention);
    for (const rule of parsed.policy.rules) {
      dated.push({ source: 'rule', ref: rule.id, due: rule.reviewBy, owner: rule.owner });
      for (const f of map.fields) {
        const facts = fields[f.id];
        if (
          facts === undefined ||
          !sameTable(rule.scope.table, f.entity) ||
          !rule.scope.columns.includes(f.field)
        )
          continue;
        facts.retention.push({
          ruleId: rule.id,
          norm: periodNorm(rule),
          endsAt: rule.period.endsAt,
          confirmed: rule.confirmation.status === 'confirmed',
        });
      }
    }
  }
  for (const facts of Object.values(fields)) {
    facts.recipients = [...new Set(facts.recipients)];
    facts.activities = [...new Set(facts.activities)];
  }
  return { fields, dated, read };
}
