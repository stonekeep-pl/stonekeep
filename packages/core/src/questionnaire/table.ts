import { StonekeepError } from '../errors.js';
import { MAX_TABLE_ROWS } from './csv.js';
import {
  assessQuestionnaire,
  recordAnswer,
  topicsOf,
  type Assessment,
  type TimeContext,
} from './answers.js';
import { ANSWER_STATUSES, answerOf, clone, parseStatus, type QuestionnaireFile } from './model.js';

export const COLUMNS = {
  id: 'ID',
  section: 'Sekcja',
  question: 'Pytanie',
  facts: 'Ustalenia narzędzia (fakty)',
  evidence: 'Dowody (ID)',
  validity: 'Ważność dowodów',
  status: 'Status',
  answer: 'Odpowiedź',
  role: 'Rola odpowiedzialna',
  decidedAt: 'Data decyzji',
  note: 'Uwagi',
} as const;

export const EXPORT_HEADERS: readonly string[] = Object.values(COLUMNS);
/** Position of the status column in the export, for a list of allowed values in a spreadsheet. */
export const STATUS_COLUMN = EXPORT_HEADERS.indexOf(COLUMNS.status);

export const EVIDENCE_HEADERS = [
  'ID',
  'Pochodzenie',
  'Rodzaj',
  'Tytuł',
  'Ustalenie',
  'Źródło (ścieżka w projekcie)',
  'Plik w pakiecie',
  'SHA-256 pliku',
  'Wersja',
  'Data ustalenia',
  'Ważny do',
  'Rola odpowiedzialna',
  'Zakres sprawdzenia',
  'Ograniczenia',
] as const;

/** Rows of the questionnaire: facts of the tool apart from the decisions of people. */
export function questionnaireRows(q: QuestionnaireFile, ctx: TimeContext): string[][] {
  const assessments = new Map(assessQuestionnaire(q, ctx).map((a) => [a.id, a]));
  const evidence = new Map(q.evidence.map((e) => [e.id, e]));
  const rows: string[][] = [[...EXPORT_HEADERS]];
  for (const question of q.questions) {
    const answer = answerOf(q, question.id);
    const a = assessments.get(question.id) as Assessment;
    const attached = answer.evidence.map((id) => evidence.get(id)).filter((e) => e !== undefined);
    const proposed = (q.proposals[question.id] ?? []).filter((id) => !answer.evidence.includes(id));
    const facts = [
      ...attached.map((e) => `Dowód ${e.id}: ${e.fact}`),
      ...proposed.flatMap((id) => {
        const e = evidence.get(id);
        return e === undefined
          ? []
          : [`Propozycja narzędzia ${e.id} (czeka na decyzję osoby): ${e.fact}`];
      }),
    ].join('\n');
    const validity = attached
      .map((e) => {
        const why = a.problems[e.id];
        return why === undefined
          ? `${e.id}: ważny do ${e.validUntil}`
          : `${e.id}: NIE OBOWIĄZUJE (${why})`;
      })
      .join('\n');
    rows.push([
      question.id,
      question.section,
      question.text,
      facts,
      answer.evidence.join(', '),
      validity,
      a.effective ?? '',
      answer.text,
      answer.role,
      answer.decidedAt ?? '',
      withReasons(answer.note, a),
    ]);
  }
  return rows;
}

/** The tool's reasons go after the person's note, in a mark that is not read back as an edit. */
const REASON_MARK = /\n?\[Stonekeep: [\s\S]*\]$/;
function withReasons(note: string, a: Assessment): string {
  const reasons = a.stored !== a.effective || a.effective === 'wymaga przeglądu' ? a.reasons : [];
  return reasons.length === 0
    ? note
    : `${note}${note === '' ? '' : '\n'}[Stonekeep: ${reasons.join('; ')}]`;
}

export function evidenceRows(
  q: QuestionnaireFile,
  fileOf: (id: string) => string = () => '',
): string[][] {
  return [
    [...EVIDENCE_HEADERS],
    ...q.evidence.map((e) => [
      e.id,
      e.origin,
      e.kind,
      e.title,
      e.fact,
      e.source,
      fileOf(e.id),
      e.sha256 ?? '',
      e.version,
      e.collectedAt,
      e.validUntil,
      e.role,
      e.scope,
      e.limitation ?? '',
    ]),
  ];
}

// ---------------------------------------------------------------------------------------------
// Reading a table that came back from a person or from a customer

const normalize = (s: string): string =>
  s
    .trim()
    .toLocaleLowerCase('pl')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/ł/g, 'l')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

export type Field =
  'id' | 'section' | 'question' | 'status' | 'answer' | 'role' | 'note' | 'evidence';

const HEADER_NAMES: Record<Field, readonly string[]> = {
  id: ['id', 'lp', 'l p', 'nr', 'numer', 'no', 'numer pytania', 'nr pytania'],
  section: ['sekcja', 'kategoria', 'obszar', 'dzial', 'section', 'category', 'temat'],
  question: ['pytanie', 'tresc pytania', 'question', 'wymaganie', 'kontrola', 'requirement'],
  status: ['status', 'status odpowiedzi'],
  answer: ['odpowiedz', 'answer', 'odpowiedz dostawcy', 'komentarz dostawcy'],
  role: ['rola odpowiedzialna', 'rola', 'role', 'odpowiedzialny'],
  note: ['uwagi', 'uwaga', 'komentarz', 'note', 'notes', 'comment'],
  evidence: ['dowody id', 'dowody', 'dowod', 'evidence'],
};

export interface TableRow {
  id: string | undefined;
  section: string;
  question: string;
  status: string;
  answer: string;
  role: string;
  note: string;
  evidence: string;
  /** Row number in the file, counting the header as 1. */
  line: number;
}

export interface ReadTable {
  rows: TableRow[];
  /** Which columns were recognised, in Polish, for a message. */
  recognised: string[];
  /** True when the file carries the columns that Stonekeep writes. */
  hasDecisionColumns: boolean;
  /** The columns the file has, so that a missing column is not read as an emptied one. */
  has: ReadonlySet<Field>;
}

/** Find the header line and the columns we know. Needs a question column. */
export function readTable(grid: readonly (readonly string[])[]): ReadTable {
  if (grid.length > MAX_TABLE_ROWS + 1) throw new StonekeepError('CONFIG', 'Za dużo wierszy.');
  for (let h = 0; h < Math.min(grid.length, 10); h += 1) {
    const header = (grid[h] as readonly string[]).map(normalize);
    const at = {} as Partial<Record<Field, number>>;
    for (const field of Object.keys(HEADER_NAMES) as Field[]) {
      const names = HEADER_NAMES[field];
      const index = header.findIndex((cell) => names.includes(cell));
      if (index >= 0) at[field] = index;
    }
    if (at.question === undefined) continue;
    const rows: TableRow[] = [];
    for (let r = h + 1; r < grid.length; r += 1) {
      const line = grid[r] as readonly string[];
      const cell = (field: Field): string => {
        const i = at[field];
        return i === undefined ? '' : (line[i] ?? '').replace(/\r\n?/g, '\n').trim();
      };
      const question = cell('question');
      if (question === '' && cell('id') === '') continue;
      rows.push({
        id: cell('id') === '' ? undefined : cell('id'),
        section: cell('section'),
        question,
        status: cell('status'),
        answer: cell('answer'),
        role: cell('role'),
        note: cell('note'),
        evidence: cell('evidence'),
        line: r + 1,
      });
    }
    const names: Record<Field, string> = {
      id: 'numer',
      section: 'sekcja',
      question: 'pytanie',
      status: 'status',
      answer: 'odpowiedź',
      role: 'rola',
      note: 'uwagi',
      evidence: 'dowody',
    };
    return {
      rows,
      recognised: (Object.keys(at) as Field[]).map((f) => names[f]),
      hasDecisionColumns: at.status !== undefined || at.evidence !== undefined,
      has: new Set(Object.keys(at) as Field[]),
    };
  }
  throw new StonekeepError(
    'CONFIG',
    'Nie znaleziono nagłówka z kolumną „Pytanie” w pierwszych 10 wierszach pliku.',
  );
}

export interface NewQuestionnaireMeta {
  title: string;
  customer: string;
  createdAt: string;
  sourceFile: string;
  sourceFormat: 'csv' | 'xlsx' | 'json';
  sourceSha256: string;
}

const squash = (s: string): string => s.replace(/\s+/g, ' ').trim();
const MAX_QUESTION = 4000;

/** Make a new questionnaire from the questions of a customer's file. Answers in it are not taken over. */
export function createQuestionnaire(
  table: ReadTable,
  meta: NewQuestionnaireMeta,
): { questionnaire: QuestionnaireFile; warnings: string[] } {
  const warnings: string[] = [];
  const questions: QuestionnaireFile['questions'] = [];
  const used = new Set<string>();
  let counter = 0;
  for (const row of table.rows) {
    if (row.question === '') {
      warnings.push(`Wiersz ${row.line}: brak treści pytania, pominięto.`);
      continue;
    }
    let id =
      row.id !== undefined && /^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/.test(row.id) ? row.id : undefined;
    if (row.id !== undefined && id === undefined)
      warnings.push(`Wiersz ${row.line}: numer „${row.id.slice(0, 20)}” zastąpiono własnym.`);
    while (id === undefined || used.has(id)) {
      if (id !== undefined)
        warnings.push(`Wiersz ${row.line}: powtórzony numer ${id}, nadano nowy.`);
      counter += 1;
      id = `P-${String(counter).padStart(3, '0')}`;
    }
    used.add(id);
    questions.push({
      id,
      section: row.section.slice(0, 300),
      text: row.question.slice(0, MAX_QUESTION),
      topics: topicsOf(row.question, row.section),
    });
  }
  if (questions.length === 0) throw new StonekeepError('CONFIG', 'W pliku nie ma żadnego pytania.');
  if (table.hasDecisionColumns && table.rows.some((r) => r.status !== '' || r.answer !== ''))
    warnings.push(
      'Plik ma już wypełnione kolumny odpowiedzi. Nie przejęto ich: odpowiedź bez dowodu w Stonekeep ustawia osoba poleceniem „odpowiedz”.',
    );
  return {
    questionnaire: {
      kind: 'stonekeep-ankieta',
      version: 1,
      title: meta.title,
      customer: meta.customer,
      createdAt: meta.createdAt,
      source: { file: meta.sourceFile, format: meta.sourceFormat, sha256: meta.sourceSha256 },
      questions,
      evidence: [],
      answers: {},
      proposals: {},
    },
    warnings,
  };
}

export interface MergeResult {
  questionnaire: QuestionnaireFile;
  /** What changed, one line each, in Polish. */
  changes: string[];
  /** Rows that were not applied and why. The rest of the file was applied. */
  rejected: string[];
  warnings: string[];
}

/**
 * Take the edits of people from a table that was exported earlier. A cell is an edit when it
 * differs from what the file holds. The columns with facts of the tool are not read. A row that
 * breaks a rule (no evidence for “potwierdzone”, unknown status, no role) is rejected as a whole.
 */
export function mergeTable(
  q: QuestionnaireFile,
  table: ReadTable,
  ctx: TimeContext,
  options: { role?: string | undefined } = {},
): MergeResult {
  let current = clone(q);
  const changes: string[] = [];
  const rejected: string[] = [];
  const warnings: string[] = [];
  const known = new Map(current.questions.map((x) => [x.id, x]));
  const evidenceIds = new Set(current.evidence.map((e) => e.id));
  const seen = new Set<string>();

  for (const row of table.rows) {
    if (row.id === undefined) {
      warnings.push(`Wiersz ${row.line}: brak numeru pytania, pominięto.`);
      continue;
    }
    if (seen.has(row.id)) {
      rejected.push(`Wiersz ${row.line}: powtórzony numer ${row.id}.`);
      continue;
    }
    seen.add(row.id);
    const question = known.get(row.id);
    if (question === undefined) {
      if (/^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/.test(row.id) && row.question !== '') {
        current.questions.push({
          id: row.id,
          section: row.section.slice(0, 300),
          text: row.question.slice(0, MAX_QUESTION),
          topics: topicsOf(row.question, row.section),
        });
        changes.push(`${row.id}: nowe pytanie z pliku.`);
      } else rejected.push(`Wiersz ${row.line}: nieznane pytanie ${row.id.slice(0, 20)}.`);
      continue;
    }
    if (squash(row.question) !== squash(question.text))
      warnings.push(
        `${row.id}: treść pytania w pliku jest inna niż zapisana. Zostawiono zapisaną.`,
      );

    const stored = answerOf(current, row.id);
    const edits: Parameters<typeof recordAnswer>[2] = {};
    let touched = false;

    if (row.status !== '') {
      const status = parseStatus(row.status);
      if (status === 'invalid') {
        rejected.push(
          `${row.id}: nieznany status „${row.status.slice(0, 30)}”. Dozwolone: ${ANSWER_STATUSES.join(', ')}.`,
        );
        continue;
      }
      if (status !== null && status !== stored.status) {
        edits.status = status;
        touched = true;
      }
    }
    if (table.has.has('answer') && row.answer !== stored.text) {
      edits.text = row.answer;
      touched = true;
    }
    if (table.has.has('evidence')) {
      const ids = [...new Set([...row.evidence.matchAll(/E-\d{3,6}/g)].map((m) => m[0]))];
      const unknown = ids.filter((id) => !evidenceIds.has(id));
      if (unknown.length > 0) {
        rejected.push(`${row.id}: nieznany dowód ${unknown.join(', ')}.`);
        continue;
      }
      if (ids.join(',') !== stored.evidence.join(',')) {
        edits.evidence = ids;
        touched = true;
      }
    }
    if (table.has.has('role') && row.role !== '' && row.role !== stored.role) {
      edits.responsible = row.role;
      touched = true;
    }
    if (table.has.has('note')) {
      const own = row.note.replace(REASON_MARK, '').trim();
      if (own !== stored.note) {
        edits.note = own;
        touched = true;
      }
    }
    if (!touched) continue;
    try {
      edits.role = options.role ?? row.role;
      current = recordAnswer(current, row.id, edits, ctx);
      const after = answerOf(current, row.id);
      changes.push(
        `${row.id}: ${
          stored.status === after.status
            ? `zmieniono odpowiedź, uwagi albo dowody (status: ${after.status ?? 'bez oceny'})`
            : `${stored.status ?? 'bez oceny'} → ${after.status ?? 'bez oceny'}`
        }${edits.evidence !== undefined ? `, dowody: ${after.evidence.join(', ') || 'brak'}` : ''}.`,
      );
    } catch (error) {
      rejected.push(`${row.id}: ${(error as Error).message}`);
    }
  }
  for (const id of known.keys())
    if (!seen.has(id)) warnings.push(`${id}: pytania nie ma w pliku. Zostawiono je w ankiecie.`);
  return { questionnaire: current, changes, rejected, warnings };
}
