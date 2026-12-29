/**
 * The report of a release for the client: what it changes about personal data, what the responsible
 * person has settled and what is still open, and who does what next.
 *
 * Unlike `raport-zmiany` it leaves the company of the engineers. It therefore holds no paths, lines,
 * commits, table or column names as they stand in the code: those are in the technical file, joined
 * by the number of the entry. Pure: no files, no clock, no network.
 *
 * It repeats answers of people and never adds one. A missing answer is "nie ustalono", and a legal
 * basis is not proposed, least of all from the name of a field.
 */
import { createHash } from 'node:crypto';
import {
  isInnerRecipient,
  isKnownService,
  serviceLabel,
  RECORD_COLUMNS,
  StonekeepError,
  UNDETERMINED,
  dataCategoryLabel,
  isUndetermined,
  saysNothing,
  type UnreadReason,
  type ChangeItem,
  type ChangeKind,
  type ChangeReview,
  type Unchecked,
  type DataMapField,
  type FieldPolicy,
  type ReviewSnapshot,
} from '@stonekeep/core';
import { checkText, plainName, type ReportLabels, issuedBy } from './build.js';
import { REPORT_VERSION } from './types.js';

export const ANSWERS = ['purpose', 'owner', 'recipients', 'retention', 'noticeReview'] as const;
export type Answer = (typeof ANSWERS)[number];

export interface ReleaseEntry {
  /** `Z1`: the same number in the technical file. */
  no: string;
  /** Digest. Joins the entry with the one in an earlier report of the same client and project. */
  key: string;
  what: string;
  /** Name of the field in plain words and the group of data, e.g. `numer PESEL (klienci)`. */
  about: string;
  category: string | null;
  /** Who gets it, for a change of a way. */
  to: string | null;
  state: 'stopped' | 'open' | 'settled';
  question: string | null;
  /** Only for a field that is new or changed. Null: nobody has answered. */
  answers: Record<Answer, string | null> | null;
  /** Accepted for a time. */
  exception: { owner: string; reason: string; until: string } | null;
}

export interface ReleaseReport {
  version: typeof REPORT_VERSION;
  kind: 'release';
  simulation: boolean;
  title: string;
  client: string;
  /** Who made the report: firm, role, contact, as typed. */
  issuer?: string | undefined;
  project: string;
  createdOn: string;
  from: { label: string; on: string | null };
  to: { label: string; on: string | null };
  /** Same digest: compared with the same earlier version. */
  fromKey: string;
  scopeKey: string;
  state: 'incomplete' | 'stopped' | 'to_decide' | 'settled' | 'no_change';
  /**
   * Why the version is stopped. `rule`: a rule that stood in the earlier version, so it was agreed. Anything else
   * is named in `reasons`: an agency must not read in its own report that it broke what nobody agreed.
   */
  stoppedBy?: { rule: boolean; reasons: string[] } | undefined;
  gaps: string[];
  /** The earlier version had no data map, see `comparedWith` of `ChangeReview`. */
  firstList?: 'schema' | 'list' | undefined;
  entries: ReleaseEntry[];
  /** Further changes that ask nothing, as counted sentences. */
  facts: string[];
  /** Against the report given as the previous one. */
  since: {
    on: string;
    settled: string[];
    gone: string[];
    stillOpen: number;
    appeared: string[];
  } | null;
  /** `files`: of `new`, the files that this version changed and nobody has read. */
  /** `open`: places where something goes out and nobody knows what. `old`: what an earlier version left open. */
  notChecked: {
    new: number;
    old?: number | undefined;
    files: number;
    open: number;
    sentences: string[];
  };
  next: { who: string; what: string }[];
}

export interface ReleaseReportInput {
  client: string;
  issuer?: string | undefined;
  project: string;
  /** YYYY-MM-DD */
  today: string;
  from: { label: string; on: string | null };
  to: { label: string; on: string | null };
  review: ChangeReview;
  /** Fields of both versions: the id alone does not say where the name of the table ends. */
  fields?: readonly Pick<DataMapField, 'id' | 'entity' | 'field' | 'schema'>[] | undefined;
  policy?: ReviewSnapshot['policy'];
  /** Role that sets the rules, from the file of rules. */
  responsible?: string | undefined;
  labels?: (ReportLabels & { fields?: Readonly<Record<string, string>> | undefined }) | undefined;
  previous?: ReleaseReport | undefined;
  demonstration?: boolean | undefined;
  /** The technical details are written too, so the report can point to them. */
  technical?: boolean | undefined;
}

const LOG = 'dziennik zdarzeń programu';

/** In the words of the client. Kinds without a sentence are counted in `facts` or are technical. */
const FIELD_KINDS: Partial<Record<ChangeKind, string>> = {
  'unmapped-field': 'Dane, których nie ma jeszcze w spisie',
  'new-field': 'Nowe dane',
  'new-field-decided': 'Nowe dane',
  renamed: 'Zmieniona nazwa danych',
  'meaning-changed': 'Dane zmieniły znaczenie',
  'decision-changed': 'Zmieniono wcześniejszą decyzję',
  'retention-changed': 'Zmienił się okres przechowywania',
};
/** Without an earlier version to compare with, nothing in the list may be called new. */
const ON_FIRST_LIST = 'Dane w pierwszym spisie';
const WAY_KINDS: Partial<Record<ChangeKind, readonly [string, string]>> = {
  'new-recipient': ['Nowy odbiorca danych', 'Czy ta firma ma dostawać te dane i na jakiej umowie?'],
  'new-ai-transfer': [
    'Dane mogą trafić do usługi AI',
    'Czy usługa AI ma dostawać te dane? Jeśli tak, na jakiej umowie?',
  ],
  'new-path': ['Nowe miejsce, w którym dane mogą się zapisać', 'Kto to czyta i jak długo to leży?'],
  'masking-removed': ['Danych już się nie zakrywa', 'Czy odbiorca ma widzieć pełną wartość?'],
};
/** No mask was taken away: the places that hide the field are still there, and a new one does not. */
const UNMASKED_ELSEWHERE = [
  'W nowym miejscu danych się nie zakrywa, choć gdzie indziej są zakryte',
  'Czy w tym miejscu ma być widać pełną wartość?',
] as const;
/** The same kind of change, when the data leaves and the code does not say where to. */
const TO_UNKNOWN = [
  'Dane mogą wychodzić pod nieustalony adres',
  'Dokąd trafiają te dane i na jakiej umowie?',
] as const;
/** A system of the client's own: there is no contract to ask about. */
const TO_OWN = [
  'Dane mogą trafić do kolejnego własnego systemu',
  'Do czego ten system potrzebuje tych danych?',
] as const;
/** An address inside the network of the client: whose system it is, the code does not say. */
const TO_INNER = ['Dane mogą trafić do kolejnego systemu w sieci wewnętrznej', TO_OWN[1]] as const;
const OTHER: Partial<Record<ChangeKind, string>> = {
  'control-changed': 'Zmieniono zasady kontroli',
  'exception-ended': 'Skończył się czas, na który dopuszczono przekazywanie danych',
};
const FACT: Partial<Record<ChangeKind, string>> = {
  'new-place': 'Znany odbiorca dostaje te same dane w kolejnym miejscu programu',
  'field-removed': 'Dane, których ta wersja już nie przechowuje',
  'recipient-removed': 'Odbiorca, który według programu nie dostaje już tych danych',
  'path-removed': 'Miejsce, do którego program już nie przekazuje danych',
};

const CALLS = 'połączenia z siecią, których nie opisano';
interface Group {
  what: string;
  about: string;
  question: string;
  accepted: string;
}
/** Many files or calls are one question for the client; the engineers have the list. */
const TOGETHER: Partial<Record<ChangeKind, Group>> = {
  'unread-file': {
    what: 'Niesprawdzone zmiany',
    about: 'pliki programu',
    question: 'Kto sprawdzi te pliki ręcznie?',
    accepted: 'Niesprawdzone pliki, które dopuszczono wyjątkiem',
  },
  'unknown-recipient': {
    what: 'Nieznany odbiorca',
    about: CALLS,
    question: 'Dokąd idą te połączenia i czy są w nich dane osobowe?',
    accepted: 'Połączenia z siecią, które dopuszczono wyjątkiem',
  },
};
/** Calls of `openai` and the like: who gets them is known, and what is in them is not. */
const TO_SERVICES = {
  what: 'Nieznana treść zapytań',
  about: 'zapytania do znanych usług',
  question: 'Co jest w tych zapytaniach i czy są w nich dane osobowe?',
  next: 'ustala, co jest w zapytaniach do znanych usług',
};
const TO_ANYBODY = {
  what: 'Nieznany odbiorca albo treść',
  about: CALLS,
  question: 'Dokąd idą te połączenia, co w nich jest i czy są to dane osobowe?',
  next: 'ustala, dokąd idą połączenia, których nie opisano, i co w nich jest',
};
/** What these items have in common, when the words of their kind do not fit all of them. */
function wordsForCalls(calls: readonly ChangeItem[]): typeof TO_SERVICES | undefined {
  const known = calls.filter(isKnownService).length;
  if (known === 0) return undefined;
  return known === calls.length ? TO_SERVICES : TO_ANYBODY;
}
const MAX_NAMES = 3;
/** Services and hosts by name, so that the client knows what the question is about. Never a name from the code. */
function namesOfCalls(calls: readonly ChangeItem[]): string {
  const said = calls.map((i) =>
    isKnownService(i)
      ? serviceLabel(i.recipient ?? '')
      : i.isHost && i.recipient !== undefined
        ? spokenRecipient(i)
        : undefined,
  );
  const names = [...new Set(said.filter((x) => x !== undefined))].sort();
  if (names.length === 0) return '';
  const isMore = names.length > MAX_NAMES || said.includes(undefined);
  return `: ${names.slice(0, MAX_NAMES).join(', ')}${isMore ? ' i inne' : ''}`;
}
/** Why a file was not read, in the words of the client. */
const UNREAD: Readonly<Record<UnreadReason, string>> = {
  language: 'napisane w języku, którego Stonekeep nie czyta',
  markup: 'przeczytano tylko skrypt, a nie wygląd strony',
  'unknown-type': 'nieznany rodzaj pliku',
  form: 'opis bazy w postaci, której Stonekeep nie czyta',
  syntax: 'z błędem, przez który nie da się ich odczytać',
  size: 'za duże',
  binary: 'nie są tekstem',
  'not-regular': 'nie są zwykłymi plikami (potok albo urządzenie)',
  generated: 'utworzone automatycznie',
  excluded: 'pominięte w ustawieniach',
  directory: 'w katalogach, których Stonekeep nie czyta',
  settings: 'kodu tego projektu nie włączono do kontroli',
  test: 'testy programu',
  library: 'gotowe biblioteki',
  link: 'prowadzą do innych plików',
  submodule: 'z osobnego projektu',
  'not-finished': 'analizy nie udało się dokończyć',
  renamed: 'kod pod nazwą albo w miejscu, których Stonekeep nie czyta',
};

const digest = (...parts: readonly string[]): string =>
  createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 16);

const flat = (x: string | undefined): string => (x ?? '').replace(/\s+/g, ' ').trim();

/** One identity for a field before and after somebody decided about it. */
function keyOf(i: ChangeItem, scope: ChangeReview['scope']): string {
  const family =
    i.kind === 'new-field-decided' || i.kind === 'unmapped-field'
      ? 'new-field'
      : i.answer !== undefined
        ? 'retyped'
        : i.kind;
  return digest(
    scope.organization ?? '',
    scope.project,
    family,
    i.fieldId,
    i.sink ?? '',
    (i.recipient ?? '').toLowerCase(),
  );
}

export function buildReleaseReport(input: ReleaseReportInput): {
  report: ReleaseReport;
  /** Number of the entry -> the item of the review, for the technical file. */
  numbered: { no: string; item: ChangeItem }[];
} {
  const { review, today, policy, previous } = input;
  for (const [name, value] of Object.entries({ client: input.client, project: input.project }))
    if (value.trim() === '') throw new StonekeepError('CONFIG', `Report: "${name}" is required`);
  checkText('Nazwa klienta', input.client);
  checkText('Nazwa projektu', input.project);
  checkText('Oznaczenie wersji', input.to.label);
  for (const group of [input.labels?.tables, input.labels?.fields])
    Object.values(group ?? {}).forEach((v, n) => {
      checkText(`Nazwy, pozycja ${n + 1}`, v);
    });
  const scopeKey = digest(review.scope.organization ?? '', review.scope.project);
  const fromKey = digest(scopeKey, review.comparedWith.commit ?? review.comparedWith.label);
  if (previous) {
    if (
      previous.client !== input.client ||
      previous.project !== input.project ||
      previous.scopeKey !== scopeKey
    )
      throw new StonekeepError('CONFIG', 'The previous report is about another client or project');
    if (previous.fromKey !== fromKey)
      throw new StonekeepError(
        'CONFIG',
        'The previous report was compared with another earlier version, so the two lists do not match',
      );
  }

  const fieldOf = new Map((input.fields ?? []).map((f) => [f.id, f]));
  const about = (id: string, wholeTable = false): string => {
    const [first = '', ...rest] = id.split('.');
    const known = fieldOf.get(id);
    const table = known?.entity ?? first;
    const column = known?.field ?? rest.join('.');
    const tables = input.labels?.tables ?? {};
    const fields = input.labels?.fields ?? {};
    const named = Object.hasOwn(fields, id) ? flat(fields[id]) : '';
    const full = known ? id.slice(0, -known.field.length - 1) : table;
    const key = Object.hasOwn(tables, full) ? full : table;
    const group = Object.hasOwn(tables, key) ? (plainName(tables[key], key) ?? '') : '';
    const spoken = (s: string): string => s.replace(/_+/g, ' ').trim().slice(0, 60);
    const field = named || (column === '*' ? 'całe dane' : spoken(column)) || spoken(id);
    // two tables of one name: the client has to see that these are two lists of people
    const twins = new Set(
      [...fieldOf.values()].filter((f) => f.entity === table).map((f) => f.schema ?? ''),
    );
    const which =
      key !== full && twins.size > 1 ? `, część ${spoken(known?.schema ?? 'główna')}` : '';
    const where = `${group || spoken(table)}${which}`;
    return column === '*' && wholeTable ? where : `${field} (${where})`;
  };
  const answersOf = (id: string): Record<Answer, string | null> => {
    const p: FieldPolicy | undefined =
      policy && Object.hasOwn(policy.fields, id) ? policy.fields[id] : undefined;
    const text = (name: string, value: string | undefined): string | null => {
      const v = flat(value);
      if (v === '' || isUndetermined(v)) return null;
      checkText(`${name}, pole ${id.slice(0, 80)}`, v);
      return v;
    };
    const to = p?.recipients?.map((r) => text('Odbiorca', r));
    return {
      purpose: text('Cel', p?.purpose),
      owner: text('Właściciel', p?.owner),
      recipients:
        to === undefined || to.includes(null)
          ? null
          : to.length === 0
            ? 'nikt spoza firmy'
            : to.join(', '),
      retention: text('Okres', p?.retention),
      noticeReview:
        p?.noticeReview === 'tak'
          ? 'tak, trzeba ją przejrzeć'
          : p?.noticeReview === 'nie'
            ? 'nie wymaga zmiany'
            : null,
    };
  };
  const exceptionOf = (i: ChangeItem): ReleaseEntry['exception'] => {
    const e = i.accepted.exception ?? i.proposed.exception;
    if (e?.state !== 'valid' || i.decision !== 'show') return null;
    checkText('Wyjątek: kto odpowiada', e.owner);
    checkText('Wyjątek: powód', e.reason);
    return { owner: e.owner, reason: e.reason, until: e.expiresOn };
  };

  const declares = (id: string, recipient: string | undefined): boolean => {
    if (recipient === undefined) return false;
    const p = policy && Object.hasOwn(policy.fields, id) ? policy.fields[id] : undefined;
    const said = [p?.purpose, p?.owner].every((x) => !saysNothing(x));
    const same = (x: string): string => flat(x).toLowerCase();
    return said && (p?.recipients ?? []).some((r) => same(r) === same(recipient));
  };
  const newFields = new Set(
    review.items.filter((i) => i.kind === 'new-field-decided').map((i) => i.fieldId),
  );
  const entries: (Omit<ReleaseEntry, 'no'> & { item: ChangeItem })[] = [];
  const counted = new Map<string, number>();
  /** What is gone, by name: "1" alone makes the owner ask which. */
  const gone = new Map<string, string[]>();
  for (const i of review.items) {
    const base = {
      item: i,
      key: keyOf(i, review.scope),
      about: about(i.fieldId),
      // nobody has assessed the field: `unknown` is a word of the program and no kind of data
      category:
        i.category === undefined || i.category === 'unknown'
          ? null
          : dataCategoryLabel('pl', i.category),
      to: null,
      answers: null,
      exception: exceptionOf(i),
    };
    const field = FIELD_KINDS[i.kind];
    const way =
      i.kind === 'new-path' && i.sink === 'unknown'
        ? TO_UNKNOWN
        : i.kind === 'new-recipient' && i.sink === 'own'
          ? TO_OWN
          : i.kind === 'new-recipient' && isInnerRecipient(i)
            ? TO_INNER
            : i.kind === 'new-recipient' && i.isName
              ? TO_UNKNOWN
              : i.kind === 'masking-removed' && i.elsewhere
                ? UNMASKED_ELSEWHERE
                : WAY_KINDS[i.kind];
    const other = OTHER[i.kind];
    const fact = FACT[i.kind];
    const stopped = i.decision === 'block';
    if (field !== undefined) {
      const isRule = i.origin === 'retention';
      const answers = isRule ? null : answersOf(i.fieldId);
      const missing = answers === null || ANSWERS.some((a) => answers[a] === null);
      // `retention-changed` and the like wait for a person even when every answer is there
      const asks = isRule || (i.decision !== 'show' && i.kind !== 'new-field');
      entries.push({
        ...base,
        what:
          review.comparedWith.firstMap === 'list' && i.kind.startsWith('new-field')
            ? ON_FIRST_LIST
            : i.answer !== undefined
              ? `Typ pola zmienił się od odpowiedzi: ${i.before ?? ''} → ${i.after ?? ''}`
              : field,
        answers,
        state: stopped ? 'stopped' : missing || asks ? 'open' : 'settled',
        question: !asks
          ? null
          : i.answer !== undefined
            ? 'W tym polu zmieści się teraz więcej niż wtedy. Czy odpowiedź nadal jest prawdziwa?'
            : 'Kto zatwierdził tę zmianę i dlaczego?',
      });
    } else if (way) {
      // The person who answers for the field has named this recipient: that is the answer. Only this
      // one: another recipient, a log or an AI service that the rules forbid stays a question.
      const mayBreak =
        i.decision === 'review' && Boolean(i.accepted.mayBreak ?? i.proposed.mayBreak);
      // a purpose for the field does not say what is in it: nobody has assessed it
      const named =
        i.decision !== 'block' && !mayBreak && !i.unassessed && declares(i.fieldId, i.recipient);
      if (named && newFields.has(i.fieldId)) continue; // stands in the answers of the new field
      // Only the name of a value in the code says which field it is, and several tables have such a
      // field: each of them gets an entry, and none of the entries may read as a fact about its table.
      const others = i.likely ? (i.maybe ?? []).filter((id) => id !== i.fieldId) : [];
      const whichTable =
        others.length > 0
          ? `Kod nie mówi, z której tabeli są te dane: równie dobrze może to być ${others.map((id) => about(id)).join(' albo ')}. `
          : '';
      entries.push({
        ...base,
        ...(others.length > 0 && {
          about: `${base.about}, jeśli to ta tabela (kod podaje tylko nazwę pola)`,
        }),
        what: way[0],
        to: i.recipient !== undefined ? spokenRecipient(i) : i.sink === 'log' ? LOG : NOT_KNOWN,
        state: stopped ? 'stopped' : i.decision === 'review' && !named ? 'open' : 'settled',
        question:
          i.decision === 'show' || named
            ? null
            : mayBreak
              ? `To może łamać zakaz klienta. ${way[1]}`
              : i.unassessed
                ? `Nikt nie ocenił, co jest w tym polu. ${way[1]}`
                : `${whichTable}${way[1]}`,
      });
    } else if (other !== undefined && i.decision !== 'show') {
      entries.push({
        ...base,
        what: other,
        about: i.kind === 'control-changed' ? 'zasady uzgodnione dla projektu' : base.about,
        to: i.recipient === undefined ? null : spokenRecipient(i),
        state: stopped ? 'stopped' : 'open',
        question:
          i.kind === 'control-changed'
            ? 'Czy klient zgodził się na tę zmianę zasad?'
            : 'Przedłużyć, czy zakończyć przekazywanie?',
      });
    } else if (TOGETHER[i.kind] !== undefined) {
      const group = TOGETHER[i.kind];
      if (group === undefined) continue;
      if (i.decision === 'show') {
        if (base.exception) counted.set(group.accepted, (counted.get(group.accepted) ?? 0) + 1);
        continue;
      }
      const same = review.items.filter((x) => x.kind === i.kind && x.decision !== 'show');
      const words = wordsForCalls(same) ?? group;
      const known = i.kind === 'unknown-recipient' ? namesOfCalls(same) : '';
      entries.push({
        ...base,
        key: digest(review.scope.organization ?? '', review.scope.project, i.kind),
        what: words.what,
        about: `${words.about}${known} (${same.length})`,
        state: same.some((x) => x.decision === 'block') ? 'stopped' : 'open',
        question: words.question,
      });
    } else if (fact !== undefined) gone.set(fact, [...(gone.get(fact) ?? []), base.about]);
  }
  const rank = { stopped: 0, open: 1, settled: 2 };
  entries.sort((a, b) => rank[a.state] - rank[b.state]);
  // several edits of the rules are one question for the client
  const single = (kind: ChangeKind): boolean =>
    kind === 'control-changed' || TOGETHER[kind] !== undefined;
  const shown = entries.filter(
    (e, n) => !single(e.item.kind) || entries.findIndex((x) => x.item.kind === e.item.kind) === n,
  );
  const numbered = shown.map(({ item, ...e }, n) => ({ no: `Z${n + 1}`, item, entry: e }));
  const list: ReleaseEntry[] = numbered.map(({ no, entry }) => ({ no, ...entry }));

  const gaps = [...new Set(review.gaps.map(withoutPlace))];
  // `pr` only notes it; a client would read an empty list as a result
  if (review.comparedWith.self === true)
    gaps.push('Porównano wersję z nią samą, więc nie wiadomo, co się zmieniło');
  const waiting = list.filter((e) => e.state !== 'settled');
  const state: ReleaseReport['state'] =
    gaps.length > 0
      ? 'incomplete'
      : list.some((e) => e.state === 'stopped')
        ? 'stopped'
        : waiting.length > 0
          ? 'to_decide'
          : list.length > 0
            ? 'settled'
            : 'no_change';

  const was = new Map(previous?.entries.map((e) => [e.key, e]));
  const now = new Map(list.map((e) => [e.key, e]));
  const line = (e: ReleaseEntry): string => `${e.what}: ${e.about}${e.to ? `, ${e.to}` : ''}`;
  // a way that ended says nothing about the others: the reader must not think that nothing goes there
  const still = (to: string | null, gone: string): string => {
    // several recipients can have the same words: an inner address, one that nobody knows
    const all = review.receives.filter(
      ({ recipient, ...x }) =>
        (recipient === null ? LOG : spokenRecipient({ recipient, ...x })) === to,
    );
    const left = [...new Set(all.flatMap((x) => x.fields).map((id) => about(id)))].filter(
      (x) => x !== gone,
    );
    return left.length === 0
      ? ''
      : `, ale ${to === LOG ? 'do tego dziennika' : 'do tego odbiorcy'} nadal trafia: ${left.join(', ')}`;
  };
  const since = previous && {
    on: previous.createdOn,
    settled: list
      .filter((e) => e.state === 'settled' && (was.get(e.key)?.state ?? 'settled') !== 'settled')
      .map(line),
    gone: previous.entries
      .filter((e) => e.state !== 'settled' && !now.has(e.key))
      .map((e) => line(e) + still(e.to, e.about)),
    stillOpen: waiting.filter((e) => was.has(e.key)).length,
    appeared: waiting.filter((e) => !was.has(e.key)).map(line),
  };

  const unread = review.unread;
  const named = new Set(unread.map((u) => u.file));
  // a new file in an unread form is in both lists
  const fresh = review.unchecked.filter(
    (u) => u.isNew && !(u.kind === 'file' && u.file !== undefined && named.has(u.file)),
  );
  const count = (kind: string): number => fresh.filter((u) => u.kind === kind).length;
  const openPlaces = review.openValues.reduce((n, x) => n + x.lines.length, 0);
  const oldFiles = review.unchecked.filter((u) => !u.isNew && u.kind === 'file').length;
  const noCode = review.unchecked.some((u) => u.kind === 'code' && u.text.startsWith('Kodu nie'));
  const old = review.unchecked.filter((u) => !u.isNew);
  /** How many there are, and the first names: a number alone raises a question nobody answers. */
  const named5 = (what: string, all: readonly string[]): string[] =>
    all.length > 0
      ? [
          `${what}: ${all.length}. To: ${all.slice(0, 5).join(', ')}${all.length > 5 ? ` i jeszcze ${all.length - 5}` : ''}`,
        ]
      : [];
  const certain = fresh.filter((u) => !u.unsure);
  const unsure = fresh.filter((u) => u.unsure);
  const listed = (what: string, all: readonly Unchecked[], kind: 'field' | 'table'): string[] =>
    named5(
      what,
      all
        .filter((u) => u.kind === kind)
        .map((u) => {
          const id = /„([^”]+)”/.exec(u.text)?.[1] ?? '';
          return kind === 'table' ? about(`${id}.*`, true) : about(id);
        }),
    ).map((s) => `${s}.`);
  const reasons = new Map<string, number>();
  for (const { reason } of unread)
    reasons.set(UNREAD[reason], (reasons.get(UNREAD[reason]) ?? 0) + 1);
  const sentences = [
    ...(unread.length > 0
      ? [
          `Pliki zmienione w tej wersji, których nie sprawdzono: ${unread.length} (${[...reasons].map(([why, n]) => `${why}: ${n}`).join('; ')}). Mogą z nich wychodzić dane osobowe.`,
        ]
      : []),
    ...(count('file') > 0
      ? [
          `Nowe miejsca, których program nie umie odczytać: ${count('file')}. Mogą tam być dane osobowe.`,
        ]
      : []),
    ...(openPlaces > 0
      ? [
          `Miejsca, w których program coś wysyła albo zapisuje, a nie ustalono, czy są to dane osobowe: ${openPlaces}.`,
        ]
      : []),
    ...[
      ...listed('Nowe dane, których nazwa nie mówi, co w nich jest', certain, 'field'),
      ...listed('Dane do wyjaśnienia, o których nie wiadomo, czy są nowe', unsure, 'field'),
    ].map((s) => `${s} Programista powinien powiedzieć, co tam trafia.`),
    ...listed('Nowe tabele, których nikt jeszcze nie ocenił', certain, 'table'),
    ...listed('Tabele bez oceny, o których nie wiadomo, czy są nowe', unsure, 'table'),
    ...listed(
      'Pola z poprzedniej wersji, o których nikt jeszcze nie powiedział, co w nich jest',
      old,
      'field',
    ),
    ...listed('Tabele z poprzedniej wersji bez oceny', old, 'table'),
    ...(oldFiles > 0
      ? [`Miejsca z poprzedniej wersji, których program nie umie odczytać: ${oldFiles}.`]
      : []),
    ...(unread.length + fresh.length + old.filter((u) => u.kind !== 'code').length > 0
      ? [
          input.technical === true
            ? 'Dokładne miejsca są w pliku szczegoly-techniczne.txt, który ma zespół programistów.'
            : 'Dokładne miejsca poda zespół programistów.',
        ]
      : []),
    noCode
      ? 'Nie sprawdzono, dokąd program wysyła dane: firmy zewnętrzne, usługi AI, dzienniki zdarzeń.'
      : 'Drogę danych w programie sprawdzono w plikach TypeScript, JavaScript, PHP i Python, także między funkcjami, ale tylko tam, gdzie program umiał ją prześledzić. Kodu bibliotek i innych języków nie sprawdzono.',
    'Nie sprawdzono baz danych, kopii zapasowych, ustawień na serwerze ani umów z odbiorcami.',
  ];

  const responsible = flat(input.responsible);
  if (responsible) checkText('Osoba odpowiedzialna', responsible);
  const who = responsible || 'osoba odpowiedzialna za dane u klienta';
  const unsettled = list.some((e) => e.state !== 'settled' && e.answers !== null);
  const ways = numbered.some(
    (e) => e.entry.state !== 'settled' && e.entry.answers === null && !TOGETHER[e.item.kind],
  );
  const unnamed = numbered.some((e) => e.item.kind === 'unknown-recipient');
  const calls = review.items.filter((i) => i.kind === 'unknown-recipient' && i.decision !== 'show');
  const next: ReleaseReport['next'] = [
    ...(gaps.length > 0
      ? [{ who: 'zespół programistów', what: 'uzupełnia braki i przygotowuje raport jeszcze raz' }]
      : []),
    ...(unsettled ? [{ who, what: `odpowiada na pytania oznaczone „${UNDETERMINED}”` }] : []),
    ...(ways
      ? [{ who, what: 'decyduje o zmianach, które czekają na zgodę, albo prosi o ich wycofanie' }]
      : []),
    ...(list.some((e) => e.answers?.noticeReview?.startsWith('tak'))
      ? [{ who, what: 'sprawdza treść informacji dla osób, których dane dotyczą' }]
      : []),
    ...(unnamed
      ? [
          {
            who: 'zespół programistów',
            what: wordsForCalls(calls)?.next ?? 'ustala, dokąd idą połączenia, których nie opisano',
          },
        ]
      : []),
    ...(count('file') + count('field') + count('table') + unread.length > 0
      ? [
          {
            who: 'zespół programistów',
            what: 'wyjaśnia, co jest w miejscach, których nie sprawdzono',
          },
        ]
      : []),
    ...(waiting.length > 0
      ? [
          {
            who: 'zespół programistów',
            what: 'zapisuje odpowiedzi i przysyła następny raport, w którym widać, co już ustalono',
          },
        ]
      : []),
  ];
  const { client, project } = input;
  return {
    report: {
      version: REPORT_VERSION,
      kind: 'release',
      simulation: input.demonstration === true,
      title: 'Dane osobowe w nowej wersji',
      client,
      ...issuedBy(input.issuer),
      project,
      createdOn: today,
      from: input.from,
      to: input.to,
      fromKey,
      scopeKey,
      state,
      ...(state === 'stopped' && { stoppedBy: whoStopped(review) }),
      gaps,
      ...(review.comparedWith.firstMap && { firstList: review.comparedWith.firstMap }),
      entries: list,
      facts: [
        ...named5(
          RECORD_COLUMNS,
          (review.record ?? []).map((id) => about(id)),
        ),
        ...[...gone].flatMap(([text, names]) => named5(text, [...new Set(names)])),
        ...[...counted].map(([text, n]) => `${text}: ${n}`),
      ],
      since: since ?? null,
      notChecked: {
        new: count('file') + count('field') + count('table') + unread.length,
        old: old.filter((u) => ['file', 'field', 'table'].includes(u.kind)).length,
        files: unread.length,
        open: openPlaces,
        sentences,
      },
      next:
        next.length > 0 ? next : [{ who, what: 'czyta raport i potwierdza, że opis się zgadza' }],
    },
    numbered: numbered.flatMap(({ no, item }) =>
      TOGETHER[item.kind]
        ? review.items
            .filter((x) => x.kind === item.kind && x.decision !== 'show')
            .map((x) => ({ no, item: x }))
        : [{ no, item }],
    ),
  };
}

/** Kinds that the program stops by itself, whatever the rules of the client say. */
const OWN_STOP: ReadonlySet<ChangeKind> = new Set([
  'unmapped-field',
  'control-changed',
  'open-question',
]);
function whoStopped(review: ChangeReview): NonNullable<ReleaseReport['stoppedBy']> {
  const stopped = review.items.filter((i) => i.decision === 'block');
  const isOwnPolicy = (because: string): boolean => because.startsWith('stonekeep.policy.yaml:');
  const byRule = (i: ChangeItem, v: ChangeItem['accepted']): boolean =>
    v.decision === 'block' && v.grave !== true && !isOwnPolicy(v.because) && !OWN_STOP.has(i.kind);
  const isAgreed = (i: ChangeItem): boolean =>
    review.policy.accepted !== null && byRule(i, i.accepted);
  const reasons = stopped
    .filter((i) => !isAgreed(i))
    .map((i) =>
      i.kind === 'unmapped-field'
        ? 'w programie są dane, których nie ma jeszcze w spisie'
        : i.kind === 'control-changed'
          ? 'zmieniono zasady kontroli'
          : [i.accepted, i.proposed].some((v) => v.decision === 'block' && v.grave === true)
            ? 'dane szczególnie wrażliwe (np. PESEL, zdrowie, finanse) mogą trafić do nowego odbiorcy, a nikt nie zapisał na to decyzji'
            : isOwnPolicy(i.because)
              ? 'nie spełniono warunku, który zespół zapisał w projekcie'
              : 'zatrzymuje ją zasada, którą dodano dopiero w tej wersji',
    );
  return { rule: stopped.some(isAgreed), reasons: [...new Set(reasons)] };
}

const NOT_KNOWN = 'odbiorca nieustalony';
/** For the client: a host or a name that a person has given, and no name from the code. */
const spokenRecipient = (i: Pick<ChangeItem, 'recipient' | 'isHost' | 'isName'>): string =>
  isInnerRecipient(i)
    ? 'adres wewnętrzny'
    : i.isName || i.recipient === undefined
      ? NOT_KNOWN
      : flat(i.recipient).slice(0, 80);

/** The part after the colon names files. The engineers have it in the technical file. */
const withoutPlace = (gap: string): string => gap.replace(/ \([^)]*\)/g, '').split(':')[0] ?? gap;

/** Reads `raport-wydania.json` again. Refuses anything else than a report of this kind and version. */
export function parseReleaseReport(text: string): ReleaseReport {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new StonekeepError('CONFIG', 'The previous report is not valid JSON');
  }
  const r = raw as Partial<ReleaseReport> | null;
  const texts = [r?.client, r?.project, r?.createdOn, r?.fromKey, r?.scopeKey];
  const known =
    r?.kind === 'release' &&
    r.version === REPORT_VERSION &&
    texts.every((x) => typeof x === 'string') &&
    Array.isArray(r.entries) &&
    r.entries.every(
      (e: Partial<ReleaseEntry> | null) =>
        [e?.key, e?.what, e?.about].every((x) => typeof x === 'string') &&
        ['stopped', 'open', 'settled'].includes(e?.state ?? ''),
    );
  if (!known)
    throw new StonekeepError(
      'CONFIG',
      'The previous report is not a report of a release (version 1)',
    );
  return r as ReleaseReport;
}
