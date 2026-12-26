/**
 * What the files of the project show for the audit: the data map, the record of processing, the field
 * policy, the impact assessments, the record of a processor and, when they are given, the retention
 * rules and a report of `stonekeep flows`. Each entry names its file and, where one is known, its line.
 *
 * These are facts. None of them answers a control point: a missing retention period is a fact, whether
 * the firm keeps data too long is a judgement of a person.
 *
 * The text of the entries (without the place) is what an answer of a person is given on. Comparing it
 * with the entries of today says which answers have to be looked at again, and why.
 */
import { createHash } from 'node:crypto';
import { assess as assessDpia, gatherFacts, type DpiaFile } from '../dpia/index.js';
import type { PathReport } from '../flows/paths/report.js';
import { tableId } from '../identity.js';
import type { RetentionPolicy } from '../retention/types.js';
import type { DataPolicy } from '../review-types.js';
import type { ProcessorRecordConfig } from '../ropa-processor.js';
import {
  dataCategoryLabel,
  legalBasisLabel,
  ropaIssueText,
  specialConditionLabel,
} from '../ropa-render.js';
import { SPECIAL_CATEGORIES, UNKNOWN_BASIS, buildRopa, type RopaConfig } from '../ropa.js';
import { compareStrings } from '../text.js';
import type { DataMap } from '../types.js';
import { EVIDENCE_KEYS, type EvidenceKey } from './controls.js';

export interface EvidenceEntry {
  text: string;
  /** `migracje/001.sql:12` or `stonekeep.ropa.yaml:9`. */
  where?: string | undefined;
}

export interface Evidence {
  key: EvidenceKey;
  label: string;
  /** False: the file this would come from is not there, so the program knows nothing. */
  known: boolean;
  /** For `known: false`: what is missing and how to get it. */
  missing?: string | undefined;
  /** Comes only with an option (`--drogi`, `--reguly`): a run without it must not make answers older. */
  optional: boolean;
  /** The file the entries come from, for an empty list. */
  source: string;
  entries: EvidenceEntry[];
}

export type ProjectEvidence = Readonly<Record<EvidenceKey, Evidence>>;

/** A file of the project as it was read: the name to show and, for YAML, its text for line numbers. */
export interface SourceFile<T> {
  name: string;
  value: T;
  text?: string | undefined;
}
/** The same, for a file that may not be there. */
export interface MaybeFile<T> {
  name: string;
  value?: T | undefined;
  text?: string | undefined;
}

export interface EvidenceInputs {
  map: MaybeFile<DataMap>;
  ropa: MaybeFile<RopaConfig>;
  policy?: SourceFile<DataPolicy> | undefined;
  /** The file of `stonekeep dpia`; an absent one is an assessment nobody started. */
  dpia: { name: string; value: DpiaFile; text?: string | undefined; exists: boolean };
  processor: MaybeFile<ProcessorRecordConfig>;
  paths?: SourceFile<PathReport> | undefined;
  rules?: SourceFile<RetentionPolicy> | undefined;
  today: string;
}

const LABELS: Readonly<Record<EvidenceKey, string>> = {
  czynnosci: 'Czynności w rejestrze',
  podstawy: 'Cele i podstawy prawne w rejestrze',
  szczegolne: 'Pola z danymi szczególnych kategorii',
  pola: 'Pola z danymi osobowymi',
  tabele: 'Tabele z danymi osobowymi',
  kategorie: 'Kategorie danych w czynnościach',
  odbiorcy: 'Odbiorcy danych',
  przekazania: 'Przekazania do państw trzecich w rejestrze',
  okresy: 'Okresy przechowywania w rejestrze',
  reguly: 'Reguły przechowywania',
  srodki: 'Środki bezpieczeństwa w rejestrze',
  iod: 'Inspektor ochrony danych w rejestrze',
  dpia: 'Oceny skutków dla ochrony danych',
  luki: 'Otwarte pozycje rejestru',
  przetwarzajacy: 'Rejestr podmiotu przetwarzającego',
  drogi: 'Możliwe drogi danych w kodzie',
};

export const evidenceLabel = (key: EvidenceKey): string => LABELS[key];

const DPIA_STATE: Readonly<Record<string, string>> = {
  'przed-decyzja': 'nie zdecydowano, czy ocena jest potrzebna',
  niepotrzebna: 'zdecydowano, że oceny się nie przeprowadza',
  robocza: 'ocena w toku, brakuje odpowiedzi',
  'do-przejrzenia': 'ocena do ponownego przejrzenia',
  zakonczona: 'ocena zakończona',
};

/** The number of the first line that matches, from 1. */
function lineOf(text: string | undefined, pattern: RegExp): number | undefined {
  if (text === undefined) return undefined;
  const index = text.split(/\r?\n/).findIndex((line) => pattern.test(line));
  return index < 0 ? undefined : index + 1;
}
const escapeRe = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const at = (name: string, line: number | undefined): string =>
  line === undefined ? name : `${name}:${line}`;

/** Everything the program can show, by key. */
export function gatherEvidence(input: EvidenceInputs): ProjectEvidence {
  const { map, ropa, processor } = input;
  const noMap = `nie ma mapy danych (${map.name}); tworzy ją \`stonekeep scan\``;
  const noRopa = `nie ma rejestru czynności (${ropa.name}); zaczyna go \`stonekeep ropa --init --lang pl\``;
  const out = {} as Record<EvidenceKey, Evidence>;
  const put = (
    key: EvidenceKey,
    source: string,
    entries: EvidenceEntry[] | string,
    optional = false,
  ): void => {
    out[key] =
      typeof entries === 'string'
        ? { key, label: LABELS[key], known: false, missing: entries, optional, source, entries: [] }
        : { key, label: LABELS[key], known: true, optional, source, entries };
  };
  const mapValue = map.value;
  const emptyMap: DataMap = { version: 1, fields: [] };

  // --- the data map alone ---------------------------------------------------------------------
  const activityOfTable = new Map<string, string[]>();
  const project =
    ropa.value === undefined
      ? undefined
      : gatherFacts({
          map: mapValue ?? emptyMap,
          ropa: ropa.value,
          policy: input.policy?.value,
          paths: input.paths?.value,
        });
  for (const a of project?.activities ?? [])
    for (const f of a.fields)
      activityOfTable.set(f.table, [...new Set([...(activityOfTable.get(f.table) ?? []), a.id])]);

  if (mapValue === undefined) {
    put('pola', map.name, noMap);
    put('tabele', map.name, noMap);
  } else {
    const fields = [...mapValue.fields].sort((x, y) => compareStrings(x.id, y.id));
    put(
      'pola',
      map.name,
      fields.map((f) => ({
        text: `${f.id}: ${dataCategoryLabel('pl', f.category)}`,
        where: `${f.location.file}:${f.location.line}`,
      })),
    );
    const tables = new Map<string, string>();
    for (const f of fields)
      if (!tables.has(tableId(f))) tables.set(tableId(f), `${f.location.file}:${f.location.line}`);
    put(
      'tabele',
      map.name,
      [...tables].map(([table, where]) => ({
        text:
          ropa.value === undefined
            ? table
            : `${table}: ${
                activityOfTable.has(table)
                  ? `czynność ${(activityOfTable.get(table) ?? []).join(', ')}`
                  : 'bez czynności w rejestrze'
              }`,
        where,
      })),
    );
  }

  // --- the record of processing ---------------------------------------------------------------
  const ropaLine = (id: string): string =>
    at(
      ropa.name,
      lineOf(ropa.text, new RegExp(`^\\s*-?\\s*id:\\s*['"]?${escapeRe(id)}['"]?\\s*$`)),
    );
  if (project === undefined || ropa.value === undefined) {
    for (const key of [
      'czynnosci',
      'podstawy',
      'kategorie',
      'odbiorcy',
      'przekazania',
      'okresy',
      'srodki',
      'iod',
      'luki',
      'dpia',
    ] as const)
      put(key, ropa.name, noRopa);
    put(
      'szczegolne',
      map.name,
      mapValue === undefined
        ? noMap
        : mapValue.fields
            .filter((f) => SPECIAL_CATEGORIES.has(f.category))
            .sort((x, y) => compareStrings(x.id, y.id))
            .map((f) => ({
              text: `${f.id}: ${dataCategoryLabel('pl', f.category)}; brak rejestru, więc brak wyjątku z art. 9 ust. 2`,
              where: `${f.location.file}:${f.location.line}`,
            })),
    );
  } else {
    const acts = project.activities;
    put(
      'czynnosci',
      ropa.name,
      acts.map((a) => ({ text: `${a.id}: ${a.name}`, where: ropaLine(a.id) })),
    );
    put(
      'podstawy',
      ropa.name,
      acts.map((a) => ({
        text: `${a.id}: ${a.purposes.join(', ') || 'brak celu'}; podstawa: ${
          a.legalBasis
            .map((b) =>
              b === UNKNOWN_BASIS
                ? 'TODO (nie wskazano)'
                : legalBasisLabel('pl', b as Parameters<typeof legalBasisLabel>[1]),
            )
            .join(', ') || 'nie wskazano'
        }`,
        where: ropaLine(a.id),
      })),
    );
    const categories: EvidenceEntry[] = [];
    const special: EvidenceEntry[] = [];
    for (const a of acts) {
      const seen = new Set<string>();
      for (const f of a.fields) {
        if (!seen.has(f.category)) {
          seen.add(f.category);
          categories.push({
            text: `${a.id}: ${dataCategoryLabel('pl', f.category)}`,
            where: f.where,
          });
        }
        if (SPECIAL_CATEGORIES.has(f.category))
          special.push({
            text: `${f.id}: ${dataCategoryLabel('pl', f.category)}; czynność ${a.id}, wyjątek z art. 9 ust. 2 w rejestrze: ${
              a.specialConditions
                .map((c) =>
                  specialConditionLabel('pl', c as Parameters<typeof specialConditionLabel>[1]),
                )
                .join(', ') || 'nie wskazano'
            }`,
            where: f.where,
          });
      }
      for (const extra of a.extraCategories)
        categories.push({ text: `${a.id}: ${extra} (wpisane w rejestrze)`, where: ropaLine(a.id) });
    }
    const assigned = new Set(acts.flatMap((a) => a.fields.map((f) => f.id)));
    for (const f of mapValue?.fields ?? [])
      if (SPECIAL_CATEGORIES.has(f.category) && !assigned.has(f.id))
        special.push({
          text: `${f.id}: ${dataCategoryLabel('pl', f.category)}; bez czynności w rejestrze`,
          where: `${f.location.file}:${f.location.line}`,
        });
    put('kategorie', ropa.name, categories);
    put(
      'szczegolne',
      map.name,
      mapValue === undefined ? noMap : special.sort((x, y) => compareStrings(x.text, y.text)),
    );
    put(
      'odbiorcy',
      ropa.name,
      acts.flatMap((a) =>
        a.recipients.map((r) => ({
          text: `${a.id}: ${r.name}${r.source === 'polityka' ? ' (z polityki pól)' : ''}`,
          where: r.source === 'polityka' ? (input.policy?.name ?? ropa.name) : ropaLine(a.id),
        })),
      ),
    );
    put(
      'przekazania',
      ropa.name,
      acts.flatMap((a) =>
        a.transfers.map((t) => ({
          text: `${a.id}: ${t.country}; zabezpieczenie: ${t.safeguard ?? 'nie wskazano'}`,
          where: ropaLine(a.id),
        })),
      ),
    );
    put(
      'okresy',
      ropa.name,
      acts.map((a) => ({
        text: `${a.id}: ${a.retention.trim() || 'nie wskazano'}`,
        where: ropaLine(a.id),
      })),
    );
    const shared = new Set(ropa.value.securityMeasures);
    const measures: EvidenceEntry[] = ropa.value.securityMeasures.map((m) => ({
      text: `wspólne: ${m}`,
      where: at(ropa.name, lineOf(ropa.text, /^securityMeasures:/)),
    }));
    for (const a of acts)
      for (const m of a.measures)
        if (!shared.has(m)) measures.push({ text: `${a.id}: ${m}`, where: ropaLine(a.id) });
    put('srodki', ropa.name, measures);
    const dpo = ropa.value.dpo;
    put('iod', ropa.name, [
      dpo === undefined || dpo.name.trim().startsWith('TODO')
        ? { text: 'rejestr nie wymienia inspektora ochrony danych', where: ropa.name }
        : {
            // the role, not the name: the report goes to people who need not know who it is
            text: `rejestr wymienia inspektora ochrony danych (odcisk wpisu ${stateId([dpo.name, JSON.stringify(dpo)]).slice(0, 8)}; zmienia się, gdy zmienią się dane inspektora w rejestrze)`,
            where: at(ropa.name, lineOf(ropa.text, /^dpo:/)),
          },
    ]);
    const built = buildRopa(ropa.value, mapValue ?? emptyMap, { asOf: input.today });
    put(
      'luki',
      ropa.name,
      built.issues.map((issue) => ({
        text: ropaIssueText(issue, 'pl').replace(/`/g, ''),
        where: issue.activity !== undefined ? ropaLine(issue.activity) : ropa.name,
      })),
    );
    const statuses = assessDpia(project, input.dpia.value, input.today);
    put(
      'dpia',
      input.dpia.name,
      statuses
        .filter((s) => s.facts !== undefined)
        .map((s) => ({
          text: `${s.id}: ${DPIA_STATE[s.state] ?? s.state}`,
          where: input.dpia.exists
            ? at(
                input.dpia.name,
                lineOf(input.dpia.text, new RegExp(`^ {2}['"]?${escapeRe(s.id)}['"]?:\\s*$`)),
              )
            : `${input.dpia.name} (pliku jeszcze nie ma)`,
        })),
    );
  }

  // --- the record of a processor --------------------------------------------------------------
  if (processor.value === undefined)
    put(
      'przetwarzajacy',
      processor.name,
      `nie ma rejestru podmiotu przetwarzającego (${processor.name}); zaczyna go \`stonekeep ropa przetwarzajacy --init\``,
    );
  else
    put(
      'przetwarzajacy',
      processor.name,
      processor.value.controllers.map((c) => ({
        text: `${c.id}: ${c.processing.join(', ')}${
          c.transfers.length > 0
            ? `; przekazania: ${c.transfers.map((t) => `${t.country} (${t.safeguard ?? 'bez zabezpieczenia'})`).join(', ')}`
            : ''
        }`,
        where: at(
          processor.name,
          lineOf(processor.text, new RegExp(`^\\s*-?\\s*id:\\s*['"]?${escapeRe(c.id)}['"]?\\s*$`)),
        ),
      })),
    );

  // --- what comes only with an option ---------------------------------------------------------
  if (input.rules === undefined)
    put(
      'reguly',
      '--reguly',
      'nie podano pliku reguł przechowywania (opcja --reguly <plik>, ten sam plik co dla `stonekeep retention plan --rules`)',
      true,
    );
  else
    put(
      'reguly',
      input.rules.name,
      input.rules.value.rules.map((r) => ({
        text: `${r.id}: ${r.purpose}`,
        where: at(
          input.rules?.name ?? '',
          lineOf(input.rules?.text, new RegExp(`id:\\s*['"]?${escapeRe(r.id)}['"]?\\s*,?\\s*$`)),
        ),
      })),
      true,
    );
  if (input.paths === undefined)
    put(
      'drogi',
      '--drogi',
      'nie podano raportu dróg danych (opcja --drogi <plik>, plik z `stonekeep flows --format json`)',
      true,
    );
  else {
    const own = new Set(['own_service', 'own_storage']);
    const seen = new Set<string>();
    const entries: EvidenceEntry[] = [];
    for (const finding of input.paths.value.findings) {
      const { recipient } = finding.sink;
      if (own.has(recipient.kind)) continue;
      // data read from a request has no field of the map behind it: it is named as the code names it
      const fields =
        finding.source.fieldIds.length > 0
          ? finding.source.fieldIds
          : [`${finding.source.entity}.${finding.source.field}`];
      for (const field of fields) {
        const text = `${field} -> ${recipient.kind}: ${recipient.name}`;
        if (seen.has(text)) continue;
        seen.add(text);
        entries.push({
          text,
          where: `${finding.sink.location.file}:${finding.sink.location.line}`,
        });
      }
    }
    put(
      'drogi',
      input.paths.name,
      entries.sort((x, y) => compareStrings(x.text, y.text)),
      true,
    );
  }
  for (const key of EVIDENCE_KEYS)
    if (!Object.hasOwn(out, key)) throw new Error(`no evidence ${key}`);
  return out;
}

// ---------------------------------------------------------------------------
// States: what an answer was given on

/** The texts of one kind of evidence, sorted. `undefined`: the program knew nothing. */
export const stateOf = (e: Evidence): string[] | undefined =>
  e.known ? [...new Set(e.entries.map((x) => x.text))].sort(compareStrings) : undefined;

/** The name of a state in the file: twelve hex digits of its content. A hand cannot change one without the other. */
export const stateId = (state: readonly string[]): string =>
  createHash('sha256').update(JSON.stringify(state)).digest('hex').slice(0, 12);

/** In `seen`: the program knew nothing about this on the day of the answer. */
export const UNKNOWN_STATE = 'brak';

const quote = (values: readonly string[], limit = 6): string =>
  values
    .slice(0, limit)
    .map((v) => `„${v}”`)
    .join(', ') + (values.length > limit ? ` i jeszcze ${values.length - limit}` : '');

export interface StateDiff {
  /** Sentences that make the answer older. */
  changes: string[];
  /** Sentences the reader should know that make nothing older. */
  notes: string[];
}

/** What is different between the state an answer was given on and the evidence of today. */
export function diffState(before: readonly string[] | undefined, now: Evidence): StateDiff {
  const after = stateOf(now);
  if (before === undefined && after === undefined) return { changes: [], notes: [] };
  if (after === undefined) {
    const text = `${now.label}: w dniu odpowiedzi program je widział, dziś ${now.missing ?? 'ich nie widzi'}`;
    return now.optional
      ? { changes: [], notes: [`${text}; nie porównano`] }
      : { changes: [text], notes: [] };
  }
  if (before === undefined) {
    const text = `${now.label}: w dniu odpowiedzi program ich nie widział, dziś pokazuje ${after.length}`;
    return now.optional
      ? { changes: [], notes: [`${text}; odpowiedź ich nie uwzględniała`] }
      : { changes: [text], notes: [] };
  }
  const was = new Set(before);
  const is = new Set(after);
  const added = after.filter((v) => !was.has(v));
  const removed = before.filter((v) => !is.has(v));
  const changes: string[] = [];
  if (added.length > 0) changes.push(`${now.label}: doszło ${quote(added)}`);
  if (removed.length > 0) changes.push(`${now.label}: nie ma już ${quote(removed)}`);
  return { changes, notes: [] };
}
