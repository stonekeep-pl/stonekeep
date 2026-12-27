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
import {
  CLEARLY_PERSONAL,
  assess as assessDpia,
  gapsOf,
  gatherFacts,
  type DpiaFile,
} from '../dpia/index.js';
import type { PathReport } from '../flows/paths/report.js';
import { tableId } from '../identity.js';
import { openness } from '../normalize.js';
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
import type { DataMap, DataMapField, SchemaField } from '../types.js';
import { EVIDENCE_KEYS, type EvidenceKey } from './controls.js';

export interface EvidenceEntry {
  text: string;
  /** `migracje/001.sql:12` or `stonekeep.ropa.yaml:9`. */
  where?: string | undefined;
  /**
   * The entry says that something is open (a table outside the record, a basis nobody named), and of
   * which sort. Such an entry speaks against "spełnione" at the points that name its kind.
   */
  gap?: string | undefined;
  /** What the entry is an instance of ("zgoda": an activity that rests on consent), for points that ask for it. */
  mark?: string | undefined;
  /** The entry says that the thing is not there ("the record names no officer"). */
  none?: true | undefined;
  /** A field of a special category: never among the entries a short list leaves out unnamed. */
  special?: true | undefined;
}

export interface Evidence {
  key: EvidenceKey;
  label: string;
  /** False: the file this would come from is not there, so the program knows nothing. */
  known: boolean;
  /** For `known: false`: what is missing and how to get it. */
  missing?: string | undefined;
  /** For `known: false`: the file is there and could not be read. Not the same as no file. */
  unreadable?: true | undefined;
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
  /**
   * The file of `stonekeep dpia`; an absent one is an assessment nobody started. `unreadable`: the file
   * is there and this version could not read it, with the reason.
   */
  dpia: {
    name: string;
    value?: DpiaFile | undefined;
    text?: string | undefined;
    exists: boolean;
    unreadable?: string | undefined;
  };
  processor: MaybeFile<ProcessorRecordConfig>;
  paths?: SourceFile<PathReport> | undefined;
  rules?: SourceFile<RetentionPolicy> | undefined;
  /**
   * Every column of the schemas of the project, also those nobody took for personal data. Absent: the
   * schemas were not read, and the program cannot say which tables the data map leaves out.
   */
  schema?: readonly SchemaField[] | undefined;
  /** Lines about the age of the report of the code (`dpia.gapsOf` with the fingerprint of the code). */
  pathGaps?: readonly string[] | undefined;
  today: string;
}

const LABELS: Readonly<Record<EvidenceKey, string>> = {
  czynnosci: 'Czynności w rejestrze',
  podstawy: 'Cele i podstawy prawne w rejestrze',
  szczegolne: 'Pola z danymi szczególnych kategorii',
  pola: 'Pola z danymi osobowymi',
  tabele: 'Tabele z danymi osobowymi',
  nierozpoznane: 'Tabele powiązane z danymi osobowymi, w których program danych nie rozpoznał',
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
  ai: 'Dane wysyłane z kodu do usług sztucznej inteligencji',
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

/** A field the scanner recognised clearly or a person set; any other is a question. */
const certain = (f: DataMapField): boolean =>
  f.confidence >= CLEARLY_PERSONAL || f.rule === 'override';
/** The last name of a table, as a foreign key writes it. */
const bare = (table: string): string => (table.split('.').pop() ?? table).toLowerCase();
/** A column that holds whatever somebody types or sends, with no limit: a text, JSON, a file. */
const unlimited = (rawType: string | undefined): boolean => {
  const holds = openness(rawType);
  return holds === 'any' || (holds === 'text' && !/\(\s*\d+/.test(rawType ?? ''));
};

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
    unreadable = false,
  ): void => {
    out[key] =
      typeof entries === 'string'
        ? {
            key,
            label: LABELS[key],
            known: false,
            missing: entries,
            ...(unreadable ? { unreadable: true as const } : {}),
            optional,
            source,
            entries: [],
          }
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

  /** Tables in which every field is a guess of the scanner. */
  const doubtful = new Set<string>();
  const noSchema =
    'nie odczytano schematów projektu (plików SQL, Prisma i podobnych), więc program nie wie, które tabele mapa danych pomija';
  if (mapValue === undefined) {
    put('pola', map.name, noMap);
    put('tabele', map.name, noMap);
    put('nierozpoznane', map.name, noMap);
  } else {
    const typeOf = new Map(
      (input.schema ?? []).map((f) => [`${bare(f.entity)}.${f.field}`.toLowerCase(), f.rawType]),
    );
    const fields = [...mapValue.fields].sort(
      (x, y) =>
        Number(SPECIAL_CATEGORIES.has(y.category)) - Number(SPECIAL_CATEGORIES.has(x.category)) ||
        compareStrings(x.id, y.id),
    );
    put(
      'pola',
      map.name,
      fields.map((f) => {
        const label = dataCategoryLabel('pl', f.category);
        const type = typeOf.get(`${bare(tableId(f))}.${f.field}`.toLowerCase());
        return {
          // a guess of the scanner is a question to a person, and a free text is no "name and login"
          text: !certain(f)
            ? `${f.id}: czy to dane osoby? Program rozpoznał pole niepewnie jako „${label}” (pewność ${f.confidence.toFixed(2)})`
            : unlimited(type)
              ? `${f.id}: tekst swobodny (${type ?? ''}); po nazwie przypisano mu „${label}”, ale w takim polu może być wszystko, także dane szczególnych kategorii`
              : `${f.id}: ${label}`,
          where: `${f.location.file}:${f.location.line}`,
          ...(SPECIAL_CATEGORIES.has(f.category) ? { special: true as const } : {}),
        };
      }),
    );
    const tables = new Map<string, { where: string; certain: boolean }>();
    for (const f of fields) {
      const found = tables.get(tableId(f)) ?? {
        where: `${f.location.file}:${f.location.line}`,
        certain: false,
      };
      if (certain(f)) found.certain = true;
      tables.set(tableId(f), found);
    }
    for (const [table, t] of tables) if (!t.certain) doubtful.add(table);
    put(
      'tabele',
      map.name,
      [...tables]
        .sort(([x], [y]) => compareStrings(x, y))
        .map(([table, t]): EvidenceEntry => {
          const doubt = t.certain
            ? ''
            : 'czy to dane osoby? Program nie rozpoznał pewnie żadnego pola tej tabeli; ';
          if (ropa.value === undefined)
            return {
              text: `${table}${doubt === '' ? '' : `: ${doubt.slice(0, -2)}`}`,
              where: t.where,
            };
          if (activityOfTable.has(table))
            return {
              text: `${table}: czynność ${(activityOfTable.get(table) ?? []).join(', ')}`,
              where: t.where,
            };
          return {
            text: `${table}: ${doubt}bez czynności w rejestrze`,
            where: t.where,
            // a table of guesses is a question, no table of personal data outside the record
            ...(t.certain ? { gap: 'poza-rejestrem' } : {}),
          };
        }),
    );
    if (input.schema === undefined || input.schema.length === 0)
      put('nierozpoznane', 'schematy projektu', noSchema);
    else {
      // tables the data map does not know, reached by a foreign key from one it knows, in any number of steps
      const known = new Set([...tables.keys()].map(bare));
      const first = new Map<string, SchemaField>();
      const links: { from: string; to: string; at: SchemaField }[] = [];
      for (const f of input.schema) {
        const table = bare(f.entity);
        if (!first.has(table)) first.set(table, f);
        if (f.references !== undefined) links.push({ from: table, to: bare(f.references), at: f });
      }
      const reached = new Map<string, { other: string; at: SchemaField }>();
      for (let grew = true; grew;) {
        grew = false;
        for (const link of links)
          for (const [mine, other] of [
            [link.from, link.to],
            [link.to, link.from],
          ] as const) {
            if (known.has(mine) || reached.has(mine) || !first.has(mine)) continue;
            if (!known.has(other) && !reached.has(other)) continue;
            reached.set(mine, { other, at: link.at });
            grew = true;
          }
      }
      put(
        'nierozpoznane',
        'schematy projektu',
        [...reached]
          .sort(([x], [y]) => compareStrings(x, y))
          .map(([table, r]) => ({
            text: `${table}: nie rozpoznano w niej danych osobowych, a łączy się kluczem obcym z tabelą ${r.other}; sprawdź, czy jej wiersze dotyczą osoby`,
            where: `${r.at.location.file}:${r.at.location.line}`,
            gap: 'nierozpoznana',
          })),
      );
    }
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
              gap: 'wyjatek',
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
        ...(a.legalBasis.length === 0 || a.legalBasis.includes(UNKNOWN_BASIS)
          ? { gap: 'podstawa' }
          : {}),
        ...((a.legalBasis as readonly string[]).includes('consent') ? { mark: 'zgoda' } : {}),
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
            ...(a.specialConditions.length === 0 ? { gap: 'wyjatek' } : {}),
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
          gap: 'wyjatek',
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
          ...(t.safeguard === undefined ? { gap: 'zabezpieczenie' } : {}),
        })),
      ),
    );
    put(
      'okresy',
      ropa.name,
      acts.map((a) => ({
        text: `${a.id}: ${a.retention.trim() || 'nie wskazano'}`,
        where: ropaLine(a.id),
        ...(a.retention.trim() === '' || a.retention.trim().startsWith('TODO')
          ? { gap: 'okres' }
          : {}),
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
        ? {
            text: 'rejestr nie wymienia inspektora ochrony danych',
            where: ropa.name,
            gap: 'brak-inspektora',
            none: true,
          }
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
      built.issues.map((issue): EvidenceEntry =>
        issue.code === 'uncovered-entity' && doubtful.has(issue.subject ?? '')
          ? {
              // the record's own check calls it personal data; the scanner only guessed
              text: `czy to dane osoby? Program nie rozpoznał pewnie żadnego pola tabeli ${issue.subject ?? ''}; jeśli to dane osoby, żadna czynność w rejestrze jej nie obejmuje`,
              where: ropa.name,
            }
          : {
              text: ropaIssueText(issue, 'pl').replace(/`/g, ''),
              where: issue.activity !== undefined ? ropaLine(issue.activity) : ropa.name,
              gap: 'rejestr',
            },
      ),
    );
    const dpiaFile = input.dpia.value;
    if (input.dpia.unreadable !== undefined || dpiaFile === undefined)
      // a file that is there and cannot be read is never "no assessment": the program says it could not look
      put(
        'dpia',
        input.dpia.name,
        `nie odczytano pliku ocen skutków (${input.dpia.name}): ${(input.dpia.unreadable ?? 'nieznany powód').replace(/\s+/g, ' ').replace(/\.$/, '')}`,
        false,
        true,
      );
    else
      put(
        'dpia',
        input.dpia.name,
        assessDpia(project, dpiaFile, input.today)
          .filter((s) => s.facts !== undefined)
          .map((s) => ({
            text: `${s.id}: ${DPIA_STATE[s.state] ?? s.state}`,
            where: input.dpia.exists
              ? at(
                  input.dpia.name,
                  lineOf(input.dpia.text, new RegExp(`^ {2}['"]?${escapeRe(s.id)}['"]?:\\s*$`)),
                )
              : `${input.dpia.name} (pliku jeszcze nie ma)`,
            ...(s.state === 'przed-decyzja'
              ? { gap: 'decyzja' }
              : s.state === 'robocza' || s.state === 'do-przejrzenia'
                ? { gap: 'ocena' }
                : {}),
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
  if (input.paths === undefined) {
    const noPaths =
      'nie podano raportu dróg danych (opcja --drogi <plik>, plik z `stonekeep flows --format json`)';
    put('drogi', '--drogi', noPaths, true);
    put('ai', '--drogi', noPaths, true);
  } else {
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
          ...(recipient.kind === 'ai_service' ? { mark: 'ai' } : {}),
        });
      }
    }
    // what the report did not read or could not follow is said with the ways it found: "no way found"
    // in a file nobody read says nothing
    const limits = (input.pathGaps ?? gapsOf(input.paths.value)).map((gap): EvidenceEntry => ({
      text: `raport nie objął: ${gap}`,
      where: input.paths?.name,
      gap: 'pokrycie',
    }));
    put(
      'drogi',
      input.paths.name,
      [...entries.sort((x, y) => compareStrings(x.text, y.text)), ...limits],
      true,
    );
    // the same ways, only those that end at an AI service: where a decision without a person may start
    put(
      'ai',
      input.paths.name,
      entries.filter((e) => e.mark === 'ai'),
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
