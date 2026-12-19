import { StonekeepError } from '../errors.js';
import { MAX_TABLE_ROWS } from './csv.js';
import {
  assessQuestionnaire,
  humanStatus,
  recordAnswer,
  topicsOf,
  type Assessment,
  type TimeContext,
} from './answers.js';
import {
  ANSWER_STATUSES,
  answerOf,
  clone,
  parseStatus,
  sha256Of,
  type Answer,
  type QuestionnaireFile,
} from './model.js';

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
  version: 'Wersja wiersza',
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
      rowVersion(answer, a.effective),
    ]);
  }
  return rows;
}

// ---------------------------------------------------------------------------------------------
// Row version: a stale sheet must not silently undo a newer decision of a person

export const VERSION_FIELDS = ['status', 'answer', 'evidence', 'role', 'note'] as const;
export type VersionField = (typeof VERSION_FIELDS)[number];
/** Names of the fields in a message, in Polish. */
const FIELD_NAME: Record<VersionField, string> = {
  status: 'status',
  answer: 'odpowiedź',
  evidence: 'dowody',
  role: 'rola',
  note: 'uwagi',
};

const norm = (s: string): string => s.replace(/\r\n?/g, '\n').trim();
const short = (kind: string, value: string): string =>
  sha256Of(`${kind}\u0000${value}`).slice(0, 5);

/** The parts of an answer that a person decides, as text, in the form a sheet shows them. */
function humanFields(answer: Answer): { status: string } & Record<VersionField, string> {
  return {
    status: humanStatus(answer) ?? '',
    answer: norm(answer.text),
    evidence: answer.evidence.join(','),
    role: norm(answer.role),
    note: norm(answer.note),
  };
}

/**
 * A short fingerprint of the stored answer, one part for each kind of decision (and one for the
 * status as the sheet shows it, which may be lowered by the tool). It starts with a letter so
 * that a spreadsheet keeps it as text. It is a check against a stale sheet, not a signature.
 */
export function rowVersion(answer: Answer, shownStatus: string | null): string {
  const f = humanFields(answer);
  return `w${[
    short('status', f.status),
    short('shown', shownStatus ?? ''),
    short('answer', f.answer),
    short('evidence', f.evidence),
    short('role', f.role),
    short('note', f.note),
  ].join('')}`;
}

interface ParsedVersion {
  status: string;
  shown: string;
  answer: string;
  evidence: string;
  role: string;
  note: string;
}

/** Tolerates what spreadsheets do to a value: spaces, capitals, a leading apostrophe. */
export function parseRowVersion(cell: string): ParsedVersion | undefined {
  const m = /^w([0-9a-f]{30})$/.exec(
    cell
      .replace(/^['\u2019\u2018`]+/, '')
      .replace(/\s+/g, '')
      .toLowerCase(),
  );
  if (m === null) return undefined;
  const h = m[1] as string;
  const at = (i: number): string => h.slice(i * 5, i * 5 + 5);
  return {
    status: at(0),
    shown: at(1),
    answer: at(2),
    evidence: at(3),
    role: at(4),
    note: at(5),
  };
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
  'id' | 'section' | 'question' | 'status' | 'answer' | 'role' | 'note' | 'evidence' | 'version';

const HEADER_NAMES: Record<Field, readonly string[]> = {
  id: ['id', 'lp', 'l p', 'nr', 'numer', 'no', 'numer pytania', 'nr pytania'],
  section: ['sekcja', 'kategoria', 'obszar', 'dzial', 'section', 'category', 'temat'],
  question: ['pytanie', 'tresc pytania', 'question', 'wymaganie', 'kontrola', 'requirement'],
  status: ['status', 'status odpowiedzi'],
  answer: ['odpowiedz', 'answer', 'odpowiedz dostawcy', 'komentarz dostawcy'],
  role: ['rola odpowiedzialna', 'rola', 'role', 'odpowiedzialny'],
  note: ['uwagi', 'uwaga', 'komentarz', 'note', 'notes', 'comment'],
  evidence: ['dowody id', 'dowody', 'dowod', 'evidence'],
  version: ['wersja wiersza', 'wersja', 'row version'],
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
  /** The “Wersja wiersza” cell as it came, empty when the file has none. */
  version: string;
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
        version: cell('version'),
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
      version: 'wersja wiersza',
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
  options: { role?: string | undefined; overrideNewer?: boolean | undefined } = {},
): MergeResult {
  let current = clone(q);
  const changes: string[] = [];
  const rejected: string[] = [];
  const warnings: string[] = [];
  const known = new Map(current.questions.map((x) => [x.id, x]));
  const evidenceIds = new Set(current.evidence.map((e) => e.id));
  const seen = new Set<string>();
  let missingVersion = 0;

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

    // What the sheet says about its own age. Without a usable version, any cell that differs
    // from the stored answer counts as an edit, as before.
    let version: ParsedVersion | undefined;
    if (table.has.has('version') && row.version !== '') {
      version = parseRowVersion(row.version);
      if (version === undefined && !options.overrideNewer) {
        rejected.push(
          `${row.id}: uszkodzona „Wersja wiersza” (${row.version.slice(0, 40)}). Zostawiono zapisaną decyzję. Wyeksportuj arkusz od nowa albo użyj --nadpisz-nowsze.`,
        );
        continue;
      }
    } else if (table.has.has('version')) missingVersion += 1;
    const held = humanFields(stored);
    const sheet = {
      status: row.status,
      answer: row.answer,
      evidence: '',
      role: row.role,
      note: '',
    };
    const ids = [...new Set([...row.evidence.matchAll(/E-\d{3,6}/g)].map((m) => m[0]))];
    sheet.evidence = ids.join(',');
    sheet.note = row.note.replace(REASON_MARK, '').trim();
    const sheetEdited = (field: VersionField): boolean => {
      if (field === 'status' && row.status === '') return false;
      if (field === 'role' && row.role === '') return false;
      if (!table.has.has(field)) return false;
      if (version === undefined) return true;
      const status = field === 'status' ? parseStatus(row.status) : null;
      const value =
        field === 'status' ? (typeof status === 'string' ? status : row.status) : sheet[field];
      const was = field === 'status' ? version.shown : version[field];
      return (
        short(field === 'status' ? 'shown' : field, field === 'answer' ? norm(value) : value) !==
        was
      );
    };
    const storedChanged = (field: VersionField): boolean =>
      version !== undefined && short(field, held[field]) !== version[field];

    if (row.status !== '') {
      const status = parseStatus(row.status);
      if (status === 'invalid') {
        rejected.push(
          `${row.id}: nieznany status „${row.status.slice(0, 30)}”. Dozwolone: ${ANSWER_STATUSES.join(', ')}.`,
        );
        continue;
      }
      // A status the tool lowered by itself is not an edit when the sheet still shows the older one.
      if (
        status !== null &&
        status !== stored.status &&
        (version !== undefined || status !== humanStatus(stored)) &&
        sheetEdited('status')
      ) {
        edits.status = status;
        touched = true;
      }
    }
    if (table.has.has('answer') && row.answer !== stored.text && sheetEdited('answer')) {
      edits.text = row.answer;
      touched = true;
    }
    if (table.has.has('evidence')) {
      const unknown = ids.filter((id) => !evidenceIds.has(id));
      if (unknown.length > 0 && sheetEdited('evidence')) {
        rejected.push(`${row.id}: nieznany dowód ${unknown.join(', ')}.`);
        continue;
      }
      if (ids.join(',') !== stored.evidence.join(',') && sheetEdited('evidence')) {
        edits.evidence = ids;
        touched = true;
      }
    }
    if (row.role !== '' && row.role !== stored.role && sheetEdited('role')) {
      edits.responsible = row.role;
      touched = true;
    }
    if (table.has.has('note') && sheet.note !== stored.note && sheetEdited('note')) {
      edits.note = sheet.note;
      touched = true;
    }
    if (!touched) continue;

    // The row was edited in the sheet. Was the stored decision changed since the export?
    let newer = false;
    if (version !== undefined) {
      const theirs = VERSION_FIELDS.filter((f) => storedChanged(f));
      if (theirs.length > 0) {
        const mine = VERSION_FIELDS.filter((f) => sheetEdited(f));
        const shown = (v: string): string => `„${v.replace(/\s+/g, ' ').slice(0, 40)}”`;
        const detail = `W ankiecie od eksportu zmieniono: ${theirs
          .map((f) => `${FIELD_NAME[f]} ${shown(held[f])}`)
          .join(', ')}. W arkuszu zmieniono: ${mine
          .map((f) => `${FIELD_NAME[f]} ${shown(sheet[f])}`)
          .join(', ')}.`;
        if (!options.overrideNewer) {
          rejected.push(
            `${row.id}: arkusz jest starszy niż zapisana decyzja, wiersza nie zastosowano. ${detail} Zostawiono zapisane. Przyjmij arkusz mimo to: --nadpisz-nowsze.`,
          );
          continue;
        }
        newer = true;
        edits.historyNote = `nadpisano nowszą decyzję arkuszem (--nadpisz-nowsze); zmienione wcześniej: ${theirs.map((f) => FIELD_NAME[f]).join(', ')}`;
      }
    } else if (options.overrideNewer && row.version !== '') {
      newer = true;
      edits.historyNote = 'przyjęto arkusz z uszkodzoną wersją wiersza (--nadpisz-nowsze)';
    }
    try {
      edits.role = options.role ?? row.role;
      current = recordAnswer(current, row.id, edits, ctx);
      const after = answerOf(current, row.id);
      changes.push(
        `${row.id}: ${
          stored.status === after.status
            ? `zmieniono odpowiedź, uwagi albo dowody (status: ${after.status ?? 'bez oceny'})`
            : `${stored.status ?? 'bez oceny'} → ${after.status ?? 'bez oceny'}`
        }${edits.evidence !== undefined ? `, dowody: ${after.evidence.join(', ') || 'brak'}` : ''}${newer ? ' (nadpisano nowszą decyzję)' : ''}.`,
      );
    } catch (error) {
      rejected.push(`${row.id}: ${(error as Error).message}`);
    }
  }
  if (!table.has.has('version') && table.rows.length > 0)
    warnings.push(
      'Plik nie ma kolumny „Wersja wiersza”, więc nie da się sprawdzić, czy ktoś zmienił decyzje po eksporcie. Zastosowano wszystkie komórki różne od zapisanych. Najbezpieczniej wyeksportować arkusz od nowa.',
    );
  else if (missingVersion > 0)
    warnings.push(
      `${missingVersion} wierszy ma pustą „Wersję wiersza”: nie sprawdzono ich pod kątem nowszej decyzji.`,
    );
  for (const id of known.keys())
    if (!seen.has(id)) warnings.push(`${id}: pytania nie ma w pliku. Zostawiono je w ankiecie.`);
  return { questionnaire: current, changes, rejected, warnings };
}
