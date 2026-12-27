import { dateInZone } from '../dsar/calendar.js';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { z } from 'zod';
import { writeFileAtomic } from '../atomic.js';
import { StonekeepError } from '../errors.js';

export const QUESTIONNAIRE_FILENAME = 'stonekeep.ankieta.json';
export const MAX_QUESTIONNAIRE_BYTES = 20 * 1024 * 1024;

/** The four answers. Only a person sets one; the tool may only propose evidence. */
export const ANSWER_STATUSES = [
  'potwierdzone',
  'częściowo',
  'brak dowodu',
  'wymaga przeglądu',
] as const;
export type AnswerStatus = (typeof ANSWER_STATUSES)[number];

/** Written into the history when the tool changes a status by itself. */
export const AUTO_ACTOR = 'stonekeep (automat)';

/** Statuses that claim something is shown: they need evidence that is still valid. */
export const NEEDS_EVIDENCE: ReadonlySet<AnswerStatus> = new Set(['potwierdzone', 'częściowo']);

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((v) => new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v, 'nie ma takiej daty');
const isoTime = z.string().regex(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/);
const line = z.string().max(4000);
const short = z.string().max(300);
const statusSchema = z.enum(ANSWER_STATUSES);

const questionSchema = z
  .object({
    id: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/),
    section: short,
    text: z.string().min(1).max(4000),
    topics: z.array(z.string().max(40)).max(12),
  })
  .strict();

export const EVIDENCE_KINDS = [
  'mapa-danych',
  'kontrola',
  'polityka',
  'retencja',
  'konfiguracja',
  'rejestr',
  'dokument',
  'plik',
  // from the code: who can get which data, and what a log holds
  'odbiorcy',
  'dziennik',
] as const;

const evidenceSchema = z
  .object({
    id: z.string().regex(/^E-\d{3,6}$/),
    /** Who found it: the tool (a fact it can repeat) or a person (a document they point to). */
    origin: z.enum(['narzędzie', 'człowiek']),
    kind: z.enum(EVIDENCE_KINDS),
    title: short,
    /** What was found, in a sentence. For a person's evidence: what the document shows. */
    fact: line,
    /** Path inside the project, with `/`. Empty when the fact was computed and has no file. */
    source: z.string().max(260),
    sha256: z
      .string()
      .regex(/^[0-9a-f]{64}$/)
      .optional(),
    version: short,
    collectedAt: isoDate,
    validUntil: isoDate,
    /** A role, never a person's name. */
    role: short,
    scope: line,
    topics: z.array(z.string().max(40)).max(12),
    limitation: line.optional(),
    /** The file stays in the project: it is named and hashed, but a package does not carry it. */
    noCopy: z.literal(true).optional(),
    supersedes: z
      .string()
      .regex(/^E-\d{3,6}$/)
      .optional(),
  })
  .strict();

const historySchema = z
  .object({
    at: isoTime,
    actor: short,
    from: statusSchema.nullable(),
    to: statusSchema.nullable(),
    note: line.optional(),
    auto: z.literal(true).optional(),
  })
  .strict();

const answerSchema = z
  .object({
    status: statusSchema.nullable(),
    text: line,
    evidence: z.array(z.string().regex(/^E-\d{3,6}$/)).max(50),
    role: short,
    decidedAt: isoDate.nullable(),
    note: line,
    /** Why the tool moved the status by itself; cleared by the next decision of a person. */
    autoReason: line.optional(),
    history: z.array(historySchema).max(1000),
  })
  .strict();

const fileSchema = z
  .object({
    kind: z.literal('stonekeep-ankieta'),
    version: z.literal(1),
    title: short,
    customer: short,
    createdAt: isoDate,
    source: z
      .object({
        file: short,
        format: z.enum(['csv', 'xlsx', 'json']),
        sha256: z.string().regex(/^[0-9a-f]{64}$/),
      })
      .strict(),
    questions: z.array(questionSchema).max(5000),
    evidence: z.array(evidenceSchema).max(5000),
    answers: z.record(answerSchema),
    /** Evidence the tool suggests for a question. It counts for nothing until a person attaches it. */
    proposals: z.record(z.array(z.string().regex(/^E-\d{3,6}$/))),
  })
  .strict();

export type Question = z.infer<typeof questionSchema>;
export type Evidence = z.infer<typeof evidenceSchema>;
export type HistoryEntry = z.infer<typeof historySchema>;
export type Answer = z.infer<typeof answerSchema>;
export type QuestionnaireFile = z.infer<typeof fileSchema>;

export const emptyAnswer = (): Answer => ({
  status: null,
  text: '',
  evidence: [],
  role: '',
  decidedAt: null,
  note: '',
  history: [],
});

export const sha256Of = (data: string | Uint8Array): string =>
  createHash('sha256').update(data).digest('hex');

/** Read a status written by a person: case, accents and spaces do not matter. */
export function parseStatus(text: string): AnswerStatus | null | 'invalid' {
  const key = text
    .trim()
    .toLocaleLowerCase('pl')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/ł/g, 'l')
    .replace(/\s+/g, ' ');
  if (key === '') return null;
  const found = ANSWER_STATUSES.find(
    (s) => s.normalize('NFD').replace(/\p{M}/gu, '').replace(/ł/g, 'l') === key,
  );
  return found ?? 'invalid';
}

export function parseQuestionnaire(json: unknown, source = 'plik ankiety'): QuestionnaireFile {
  const parsed = fileSchema.safeParse(json);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    throw new StonekeepError(
      'CONFIG',
      `${source} nie jest poprawnym plikiem ankiety Stonekeep (${first?.path.join('.') ?? ''}: ${first?.message ?? ''})`,
    );
  }
  const q = parsed.data;
  const ids = new Set(q.questions.map((x) => x.id));
  if (ids.size !== q.questions.length)
    throw new StonekeepError('CONFIG', `${source}: powtórzone numery pytań`);
  const evidenceIds = new Set(q.evidence.map((e) => e.id));
  if (evidenceIds.size !== q.evidence.length)
    throw new StonekeepError('CONFIG', `${source}: powtórzone numery dowodów`);
  for (const [id, a] of Object.entries(q.answers)) {
    if (!ids.has(id))
      throw new StonekeepError('CONFIG', `${source}: odpowiedź do nieznanego pytania`);
    for (const e of a.evidence)
      if (!evidenceIds.has(e))
        throw new StonekeepError('CONFIG', `${source}: odpowiedź wskazuje nieznany dowód ${e}`);
  }
  return q;
}

export function readQuestionnaireFile(path: string): QuestionnaireFile {
  if (!existsSync(path))
    throw new StonekeepError(
      'CONFIG',
      `Nie ma pliku ankiety: ${path}. Zacznij od \`stonekeep ankieta import <plik>\`.`,
    );
  if (!statSync(path).isFile())
    throw new StonekeepError('CONFIG', 'Plik ankiety nie jest zwykłym plikiem.');
  if (statSync(path).size > MAX_QUESTIONNAIRE_BYTES)
    throw new StonekeepError('CONFIG', 'Plik ankiety jest za duży.');
  let json: unknown;
  try {
    json = JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    throw new StonekeepError('CONFIG', 'Plik ankiety nie jest poprawnym JSON.');
  }
  return parseQuestionnaire(json);
}

export function serializeQuestionnaire(q: QuestionnaireFile): string {
  return `${JSON.stringify(q, null, 2)}\n`;
}

/** Write the file in one step: a stopped run leaves the old file or the new one. */
export function writeQuestionnaireFile(path: string, q: QuestionnaireFile): void {
  writeFileAtomic(path, serializeQuestionnaire(parseQuestionnaire(q)));
}

export const answerOf = (q: QuestionnaireFile, id: string): Answer =>
  q.answers[id] ?? emptyAnswer();

export const clone = <T>(value: T): T => structuredClone(value);

/** `2026-12-17T10:00:00.000Z` → `2026-12-17`. */
/** The calendar day in Poland: terms and decisions are dated by it, not by UTC. */
export const dayOf = (iso: string): string => dateInZone(iso);

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function checkDate(value: string, what: string): string {
  if (!isoDate.safeParse(value).success)
    throw new StonekeepError(
      'CONFIG',
      `${what}: oczekiwano daty RRRR-MM-DD, jest „${value.slice(0, 30)}”`,
    );
  return value;
}

/** A role, not a person: no e-mail address, no control characters, not empty. */
export function checkRole(value: string | undefined): string {
  const role = (value ?? '').trim();
  // eslint-disable-next-line no-control-regex
  if (role === '' || role.length > 120 || /[\u0000-\u001f]/.test(role) || role.includes('@'))
    throw new StonekeepError(
      'CONFIG',
      'Podaj rolę osoby odpowiedzialnej (np. „inspektor ochrony danych”), bez imienia i nazwiska i bez adresu e-mail. Opcja: --role.',
    );
  return role;
}
