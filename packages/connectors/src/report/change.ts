/**
 * The report of a change: which personal data came into the schema, which left it, who answers for it
 * and since when, what nobody has decided yet and what was not looked at.
 *
 * It is not about a person's request. There is no case, no deadline and nothing to close, so the words
 * of the other report (`build.ts`) do not appear here. Pure: no files, no clock, no network.
 *
 * Names of fields and the place in the code are part of it, because the question is about them. Texts of
 * people come from the policy file only, and pass the same filter as everywhere in the reports.
 */
import {
  StonekeepError,
  dataCategoryLabel,
  isUndetermined,
  saysNothing,
  looksPersonal,
  type DataMapField,
  type FieldPolicy,
  type ReviewFinding,
  type ReviewNote,
  type ReviewResult,
  type ReviewSnapshot,
} from '@stonekeep/core';
import { checkText, issuedBy, plainName, sensitiveKind, type ReportLabels } from './build.js';
import { commitLabel, type ReportContext } from './context.js';
import { REPORT_VERSION, type ChangeReport, type ChangedField } from './types.js';

export interface ChangeReportInput {
  /** Name of the business, as typed. */
  client: string;
  /** Who makes the report: firm, role, contact. */
  issuer?: string | undefined;
  project: string;
  /** Number of the change where the team keeps it, e.g. `PR-12`. */
  reference?: string | undefined;
  /** YYYY-MM-DD in the controller's time zone. */
  today: string;
  demonstration?: boolean | undefined;
  labels?: ReportLabels | undefined;
  context: ReportContext;
  base: ReviewSnapshot & { baseMapFound: boolean };
  /** How the user named the base, and the day of that version. */
  comparedWith: { label: string; on: string | null };
  head: ReviewSnapshot;
  review: ReviewResult;
  /** What the scanner leaves to a person, with the reason as a sentence. */
  unsure: {
    /** Tables nobody has assessed. */
    notAssessed?: number | undefined;
    toCheck: readonly {
      id: string;
      entity: string;
      location: { file: string; line: number };
      why: string;
    }[];
    notRead: readonly { file: string; line?: number; what: string }[];
  };
  /** Field id -> day of the decision. Null or missing: not committed, or not known. */
  decidedOn: ReadonlyMap<string, string | null>;
}

const LEFT_OUT = '(pominięto)';
/** Longer lists are cut: the reader asks one person for the rest. */
const MOST = 300;
const WHAT_FOR = 'Po co są te dane i kto za nie odpowiada?';

export function buildChangeReport(input: ChangeReportInput): ChangeReport {
  const { client, project, reference, today, head, base, review } = input;
  for (const [name, value] of Object.entries({ client, project }))
    if (value.trim() === '') throw new StonekeepError('CONFIG', `Report: "${name}" is required`);
  checkText('Nazwa klienta', client);
  checkText('Nazwa projektu', project);
  checkText('Numer zmiany', reference);
  Object.values(input.labels?.tables ?? {}).forEach((value, i) => {
    checkText(`Nazwy, „tables”, pozycja ${i + 1}`, value);
  });

  const now = new Map(head.map.fields.map((f) => [f.id, f]));
  const before = new Map(base.map.fields.map((f) => [f.id, f]));
  const policyOf = (id: string): FieldPolicy | undefined =>
    head.policy && Object.hasOwn(head.policy.fields, id) ? head.policy.fields[id] : undefined;
  const decision = (id: string): ChangedField['decision'] => {
    const p = policyOf(id);
    const purpose = flat(p?.purpose);
    const owner = flat(p?.owner);
    if (saysNothing(purpose) || saysNothing(owner)) return null;
    const recipients = p?.recipients?.map(flat) ?? null;
    // refuses with the name of the field, never with the text
    checkText(`Cel pola ${shownName(id)}`, purpose);
    checkText(`Właściciel pola ${shownName(id)}`, owner);
    recipients?.forEach((r) => {
      checkText(`Odbiorca pola ${shownName(id)}`, r);
    });
    return {
      purpose,
      owner,
      recipients,
      on: input.decidedOn.get(id) ?? null,
      reviewBy: p?.reviewBy ?? null,
    };
  };
  const field = (f: DataMapField): ChangedField => ({
    name: shownName(f.id),
    what: dataCategoryLabel('pl', f.category),
    table: plainName(labelOf(input.labels, f.entity), f.entity) ?? null,
    file: shownFile(f.location.file),
    line: f.location.line,
    decision: null,
  });

  const findings = review.findings;
  const of = (rule: ReviewFinding['rule']): ReviewFinding[] =>
    findings.filter((f) => f.rule === rule && f.hiddenBy === undefined);
  const added = of('field-added').flatMap((f) => {
    const found = now.get(f.fieldId);
    return found ? [{ ...field(found), decision: decision(f.fieldId) }] : [];
  });
  const removed = of('field-removed').flatMap((f) => {
    const found = before.get(f.fieldId);
    return found ? [field(found)] : [];
  });
  const isNew = new Set(of('field-added').map((f) => f.fieldId));
  const isGone = new Set(of('field-removed').map((f) => f.fieldId));
  const other = uniqueByText(findings.flatMap((f) => otherChange(f, { policyOf, isNew, isGone })));

  const gaps = (review.notes ?? []).flatMap(gapOf);
  const openCount =
    added.filter((f) => f.decision === null).length + other.filter((o) => o.question).length;
  const nothing = added.length + removed.length + other.length === 0;
  return {
    version: REPORT_VERSION,
    kind: 'change',
    simulation: input.demonstration === true,
    title: 'Co zmieniło się w danych osobowych',
    client: client.trim(),
    ...issuedBy(input.issuer),
    project: project.trim(),
    reference: reference?.trim() || null,
    createdOn: today,
    comparedWith: {
      label: sensitiveKind(input.comparedWith.label) ? LEFT_OUT : input.comparedWith.label,
      on: input.comparedWith.on,
    },
    firstList: !base.baseMapFound,
    state:
      gaps.length > 0
        ? 'incomplete'
        : openCount > 0
          ? 'to_decide'
          : nothing
            ? 'no_change'
            : 'decided',
    openCount,
    added: byDecision(added),
    removed,
    other,
    gaps,
    toCheck: {
      total: input.unsure.toCheck.length,
      fields: input.unsure.toCheck.slice(0, MOST).map((f) => ({
        name: shownName(f.id),
        table: plainName(labelOf(input.labels, f.entity), f.entity) ?? null,
        file: shownFile(f.location.file),
        line: f.location.line,
        why: f.why,
      })),
    },
    notRead: {
      total: input.unsure.notRead.length,
      places: input.unsure.notRead.slice(0, MOST).map((n) => ({
        file: shownFile(n.file),
        line: n.line ?? null,
        what: looksPersonal(n.what) ? LEFT_OUT : n.what,
      })),
    },
    scope: scopeOf(input, added),
    proof: {
      tool: { name: input.context.tool.name, version: input.context.tool.version },
      commit: commitLabel(input.context),
      dataMap: input.context.dataMap?.sha256 ?? null,
      policy: input.context.policy?.sha256 ?? null,
    },
  };
}

const flat = (text: string | undefined): string => (text ?? '').replace(/\s+/g, ' ').trim();

const labelOf = (labels: ReportLabels | undefined, table: string): string | undefined =>
  labels?.tables && Object.hasOwn(labels.tables, table) ? labels.tables[table] : undefined;

/** A column may be called like a value of a person. The path of an API operation is fine. */
function shownName(id: string): string {
  const kind = sensitiveKind(id);
  return id.length > 200 || (kind !== undefined && kind !== 'ścieżka pliku') ? LEFT_OUT : id;
}

const shownFile = (path: string): string => (looksPersonal(path) ? LEFT_OUT : path);

/** Open ones first: they are what the reader is asked about. */
const byDecision = (fields: ChangedField[]): ChangedField[] =>
  [...fields].sort((a, b) => Number(a.decision !== null) - Number(b.decision !== null));

const uniqueByText = (list: ChangeReport['other']): ChangeReport['other'] => {
  const out = new Map<string, string | null>();
  // one open question keeps the line open
  for (const { text, question } of list) out.set(text, out.get(text) ?? question);
  return [...out].map(([text, question]) => ({ text, question }));
};

/** Everything except a field that simply came or went. A question only where an answer is missing. */
function otherChange(
  f: ReviewFinding,
  about: {
    policyOf(id: string): FieldPolicy | undefined;
    isNew: ReadonlySet<string>;
    isGone: ReadonlySet<string>;
  },
): ChangeReport['other'] {
  const name = shownName(f.fieldId);
  const policy = about.policyOf(f.fieldId);
  const decided = [policy?.purpose, policy?.owner].every(
    (x) => flat(x) !== '' && !isUndetermined(x),
  );
  const value = (v: string | undefined): string => (v === undefined ? 'brak' : shownName(v));
  const category = (v: string | undefined): string => dataCategoryLabel('pl', v ?? '');
  const say = (text: string, question: string | null = null): ChangeReport['other'] => [
    { text, question },
  ];
  if (f.hiddenBy !== undefined) {
    return f.rule === 'field-added' || f.rule === 'field-removed'
      ? say(
          `Dane są w projekcie, ale pominięto je w spisie: ${name}`,
          'Dlaczego mają być pominięte i kto tak zdecydował?',
        )
      : [];
  }
  switch (f.rule) {
    case 'field-added':
    case 'decision-missing':
    case 'field-removed':
      return []; // in the lists of fields
    case 'possible-rename':
      return say(`Dane mogły tylko zmienić nazwę: ${value(f.before)}, teraz ${value(f.after)}`);
    case 'meaning-changed': {
      const [was, is] = [category(f.before), category(f.after)];
      // the rule or the kind of source changed: the same data, found in another way
      if (was === (f.before ?? '') || is === (f.after ?? '') || was === is) return [];
      return say(
        `Zmienił się rodzaj danych: ${name}. Było: ${was}. Jest: ${is}`,
        policy?.category === f.after ? null : 'Czy ta zmiana jest zamierzona?',
      );
    }
    case 'decision-changed':
      return say(
        `Zmieniono wcześniejszą decyzję: ${name}`,
        decided || about.isNew.has(f.fieldId) ? null : WHAT_FOR,
      );
    case 'recipient-added':
      return say(
        `Nowy odbiorca danych: ${value(f.after)}${f.fieldId.startsWith('connector:') ? '' : `, dostaje ${name}`}`,
        policy?.recipients?.some((r) => flat(r) === f.after)
          ? null
          : 'Czy ma dostawać te dane i na jakiej umowie?',
      );
    case 'recipient-removed':
      return say(`Odbiorca nie dostaje już danych: ${value(f.before)}, wcześniej ${name}`);
    case 'review-overdue':
      return say(
        `Minął termin sprawdzenia decyzji (${value(f.before)}): ${name}`,
        'Czy decyzja nadal obowiązuje?',
      );
    case 'exception-expired':
      return say(`Skończył się uzgodniony wyjątek: ${name}`, 'Przedłużyć go czy usunąć?');
    case 'policy-changed':
      return say(
        'Zmieniono zasady kontroli danych w projekcie',
        'Kto zatwierdził tę zmianę i z jakiego powodu?',
      );
    case 'policy-dangling':
      if (about.isGone.has(f.fieldId)) return [];
      return say(`Zapisana decyzja dotyczy danych, których nie ma w spisie: ${name}`);
  }
}

/** A note that means: this report does not show the whole change. */
function gapOf(note: ReviewNote): string[] {
  const items = note.items.slice(0, 20).map(shownName).join(', ');
  const rest = note.items.length > 20 ? ` i jeszcze ${note.items.length - 20}` : '';
  switch (note.code) {
    case 'map-outdated':
      return [
        `W projekcie są dane, których nie ma w spisie: ${items}${rest}. Raport ich nie ocenia`,
      ];
    case 'map-stale':
      return [`Spis wymienia dane, których nie ma już w projekcie: ${items}${rest}`];
    case 'scan-incomplete':
      // messages of the scanner hold the path of a file and a line
      return note.items.slice(0, 20).map((x) => `Pliku nie udało się odczytać. ${fileOf(x)}`);
    case 'base-unreadable':
      return [`W poprzedniej wersji uszkodzone są pliki: ${items}${rest}`];
    case 'map-incomplete':
      return ['Spis danych pochodzi z niepełnego skanu, więc może w nim brakować danych'];
    case 'base-map-elsewhere':
      return ['Nie wiadomo, z którym spisem w poprzedniej wersji porównać ten projekt'];
    case 'policy-misplaced':
      return [`Plik z decyzjami leży w złym miejscu i nie został odczytany: ${items}`];
    case 'base-is-head': // in the scope, where it stands beside "nothing has changed"
    case 'map-category-differs':
    case 'base-name-unclear': // nothing is missing: the fields are in the report, as new ones
    case 'base-map-moved':
    case 'base-map-outside': // the schemas were compared, and the report says so
    case 'base-rules-adopted':
    case 'rules-newer':
      return [];
  }
}

/** The path and line out of an English message of the scanner. */
function fileOf(message: string): string {
  const path =
    /(?:in|read|parse|Skipped) ((?:[^\s:"]|\\ )+\.(?:sql|prisma|[cm]?ts|json|ya?ml))/i.exec(
      message,
    )?.[1];
  const line = /near line (\d+)/.exec(message)?.[1];
  if (path === undefined || looksPersonal(path)) return 'Szczegóły pokaże stonekeep check';
  return line === undefined ? path : `${path}, wiersz ${line}`;
}

function scopeOf(input: ChangeReportInput, added: readonly ChangedField[]): ChangeReport['scope'] {
  return {
    checked: ['Nazwy pól w plikach schematu', 'Zapisane decyzje: cel, odpowiedzialny, odbiorcy'],
    notChecked: [
      'Kod programu: czy dane zaczęły trafiać do innej firmy, do usługi AI albo do dziennika i czy nadal są maskowane. Sprawdza to stonekeep pr (jedna zmiana) albo stonekeep wydanie (cała wersja), gdy projekt ma sekcję flows (stonekeep flows --init)',
      ...(input.review.notes?.some((n) => n.code === 'base-is-head')
        ? ['Zmiany zapisane już w repozytorium: porównano wersję z nią samą']
        : []),
      ...(input.context.commit === null
        ? ['Wersja projektu: raport powstał poza repozytorium']
        : input.context.dirty
          ? ['Raport obejmuje zmiany jeszcze niezapisane w repozytorium: mogą się zmienić']
          : []),
      ...(added.some((f) => f.decision !== null && f.decision.on === null)
        ? ['Data części decyzji: nie ma jej w historii projektu']
        : []),
      'Wartości w bazie: raport powstał z nazw pól',
      ...((input.unsure.notAssessed ?? 0) > 0
        ? [
            `Tabele, w których nic nie wskazuje na ludzi i których nikt jeszcze nie ocenił: ${input.unsure.notAssessed}`,
          ]
        : []),
      'Pola, o które program nie pyta, np. techniczne: oceniono je tylko po nazwie',
      'Treść dzienników zdarzeń, poczta, arkusze i kopie zapasowe',
      'Czy decyzja jest zgodna z prawem i kto ją zatwierdził: raport pokazuje tylko, co zapisano',
    ],
  };
}
