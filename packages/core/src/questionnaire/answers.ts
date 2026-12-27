import { factOf, factsAsked, type Fact } from './fit.js';
import { StonekeepError } from '../errors.js';
import {
  AUTO_ACTOR,
  NEEDS_EVIDENCE,
  answerOf,
  checkRole,
  clone,
  dayOf,
  emptyAnswer,
  type Answer,
  type AnswerStatus,
  type Evidence,
  type QuestionnaireFile,
} from './model.js';

/** The state of a file on disk, as the caller sees it: its SHA-256, or `null` when it is gone. */
export type FileLookup = (source: string) => string | null | undefined;

export interface TimeContext {
  /** The moment of the run (ISO, UTC). Tests pass a fixed one. */
  now: string;
  /** Looks up an evidence file. Without it the files are not compared. */
  lookup?: FileLookup | undefined;
}

/**
 * Why a piece of evidence no longer holds, or `undefined` when it does. The validity is the last
 * day on which the evidence may be relied on.
 */
export function evidenceProblem(
  e: Evidence,
  asOf: string,
  lookup?: FileLookup,
): string | undefined {
  if (e.validUntil < asOf)
    return `dowód ${e.id} wygasł ${e.validUntil}; trzeba sprawdzić go ponownie`;
  if (e.source !== '' && e.sha256 !== undefined && lookup !== undefined) {
    const now = lookup(e.source);
    if (now === null)
      return `plik dowodu ${e.id} (${e.source}) nie istnieje; trzeba sprawdzić go ponownie`;
    if (now !== undefined && now !== e.sha256)
      return `plik dowodu ${e.id} (${e.source}) zmienił się od chwili zapisania dowodu; trzeba sprawdzić go ponownie`;
  }
  return undefined;
}

export interface Assessment {
  id: string;
  /** What a person set, or `null` when nobody has answered. */
  stored: AnswerStatus | null;
  /** What holds today: the stored status, lowered when its evidence no longer holds. */
  effective: AnswerStatus | null;
  /** Why the effective status differs from the stored one, or why a gap is open. */
  reasons: string[];
  /** Evidence that does not hold, by id. */
  problems: Record<string, string>;
  gap: boolean;
}

const byId = (q: QuestionnaireFile): Map<string, Evidence> =>
  new Map(q.evidence.map((e) => [e.id, e]));

export function assessQuestion(q: QuestionnaireFile, id: string, ctx: TimeContext): Assessment {
  const answer = answerOf(q, id);
  const evidence = byId(q);
  const asOf = dayOf(ctx.now);
  const problems: Record<string, string> = {};
  for (const eid of answer.evidence) {
    const e = evidence.get(eid);
    const why =
      e === undefined ? `dowód ${eid} nie istnieje` : evidenceProblem(e, asOf, ctx.lookup);
    if (why !== undefined) problems[eid] = why;
  }
  const reasons: string[] = [];
  let effective = answer.status;
  if (answer.status !== null && NEEDS_EVIDENCE.has(answer.status)) {
    if (answer.evidence.length === 0) {
      effective = 'brak dowodu';
      reasons.push('odpowiedź nie ma żadnego dowodu');
    } else if (Object.keys(problems).length > 0) {
      effective = 'wymaga przeglądu';
      for (const one of Object.values(problems)) reasons.push(one);
    }
  }
  if (effective === 'wymaga przeglądu' && answer.autoReason !== undefined && reasons.length === 0)
    reasons.push(answer.autoReason);
  if (effective === null) reasons.push('nikt jeszcze nie ocenił odpowiedzi');
  else if (effective !== 'potwierdzone' && reasons.length === 0) {
    const by = answer.role === '' ? 'bez wskazanej roli' : `w roli „${answer.role}”`;
    const why = answer.note === '' ? '' : `: ${answer.note}`;
    reasons.push(
      effective === 'częściowo'
        ? `odpowiedź częściowa, ocena osoby ${by}${why}`
        : effective === 'brak dowodu'
          ? `brak dowodu, ocena osoby ${by}${why}`
          : `osoba ${by} zdecydowała, że wymaga przeglądu${why}`,
    );
  }
  return {
    id,
    stored: answer.status,
    effective,
    reasons,
    problems,
    gap: effective !== 'potwierdzone',
  };
}

export function assessQuestionnaire(q: QuestionnaireFile, ctx: TimeContext): Assessment[] {
  return q.questions.map((question) => assessQuestion(q, question.id, ctx));
}

export interface AutoChange {
  id: string;
  from: AnswerStatus;
  to: AnswerStatus;
  reason: string;
}

/**
 * Apply what `assessQuestion` says: a status that no longer holds is lowered, with the reason
 * and a line in the history written by the tool. A person decides again afterwards.
 */
export function refreshQuestionnaire(
  q: QuestionnaireFile,
  ctx: TimeContext,
): { questionnaire: QuestionnaireFile; changes: AutoChange[] } {
  const next = clone(q);
  const changes: AutoChange[] = [];
  for (const a of assessQuestionnaire(next, ctx)) {
    if (a.stored === null || a.effective === null || a.stored === a.effective) continue;
    const answer = next.answers[a.id] as Answer;
    const reason = a.reasons.join('; ');
    answer.status = a.effective;
    answer.autoReason = reason;
    answer.history.push({
      at: ctx.now,
      actor: AUTO_ACTOR,
      from: a.stored,
      to: a.effective,
      note: reason,
      auto: true,
    });
    changes.push({ id: a.id, from: a.stored, to: a.effective, reason });
  }
  return { questionnaire: next, changes };
}

export interface AnswerInput {
  status?: AnswerStatus | null | undefined;
  text?: string | undefined;
  /** Replaces the attached evidence when given. */
  evidence?: readonly string[] | undefined;
  /** The role of the person who decides. */
  role?: string | undefined;
  note?: string | undefined;
  /** The role the answer is attributed to (defaults to `role`). */
  responsible?: string | undefined;
  /** A line for the history only (not for the answer), e.g. that a newer decision was overwritten. */
  historyNote?: string | undefined;
}

/**
 * Record a decision of a person. A status that claims something is shown (`potwierdzone`,
 * `częściowo`) needs evidence that holds today; without it the most a person can set is
 * `brak dowodu` or `wymaga przeglądu`.
 */
export function recordAnswer(
  q: QuestionnaireFile,
  id: string,
  input: AnswerInput,
  ctx: TimeContext,
): QuestionnaireFile {
  if (!q.questions.some((x) => x.id === id))
    throw new StonekeepError('CONFIG', `W ankiecie nie ma pytania ${id}.`);
  const actor = checkRole(input.role);
  const next = clone(q);
  const before = next.answers[id] ?? emptyAnswer();
  const answer: Answer = { ...before, history: [...before.history] };
  const known = byId(next);
  const evidence = input.evidence === undefined ? answer.evidence : unique(input.evidence);
  for (const eid of evidence)
    if (!known.has(eid))
      throw new StonekeepError('CONFIG', `Nie ma dowodu ${eid}. Zobacz: stonekeep ankieta status.`);
  const status = input.status === undefined ? answer.status : input.status;
  const asOf = dayOf(ctx.now);

  if (status !== null && NEEDS_EVIDENCE.has(status)) {
    if (evidence.length === 0)
      throw new StonekeepError(
        'CONFIG',
        `Status „${status}” wymaga dowodu. Bez dowodu można ustawić „brak dowodu” albo „wymaga przeglądu”. Dodaj --evidence E-001.`,
      );
    for (const eid of evidence) {
      const why = evidenceProblem(known.get(eid) as Evidence, asOf, ctx.lookup);
      if (why !== undefined)
        throw new StonekeepError(
          'CONFIG',
          `Status „${status}” nie może opierać się na dowodzie, który nie obowiązuje: ${why}.`,
        );
    }
  }

  const text = input.text ?? answer.text;
  const note = input.note ?? answer.note;
  const responsible = input.responsible ?? (answer.role === '' ? actor : answer.role);
  const changed =
    status !== answer.status ||
    text !== answer.text ||
    note !== answer.note ||
    responsible !== answer.role ||
    evidence.join(',') !== answer.evidence.join(',');
  if (!changed) return next;

  answer.history.push({
    at: ctx.now,
    actor,
    from: answer.status,
    to: status,
    ...historyNoteOf(input),
  });
  answer.status = status;
  answer.text = text;
  answer.note = note;
  answer.evidence = [...evidence];
  answer.role = responsible;
  answer.decidedAt = asOf;
  delete answer.autoReason;
  next.answers[id] = answer;
  return next;
}

function historyNoteOf(input: AnswerInput): { note: string } | Record<string, never> {
  const parts = [input.note, input.historyNote].filter((x) => x !== undefined && x !== '');
  return parts.length === 0 ? {} : { note: parts.join(' | ').slice(0, 2000) };
}

/**
 * The status a person last set: an automatic lowering for expired evidence is not a decision
 * of a person, so it does not count as one when two versions of a sheet are compared.
 */
export function humanStatus(answer: Answer): Answer['status'] {
  let i = answer.history.length;
  while (i > 0 && answer.history[i - 1]?.auto === true) i -= 1;
  const first = answer.history[i];
  return first?.auto === true ? first.from : answer.status;
}

const unique = <T>(list: readonly T[]): T[] => [...new Set(list)];

export function nextEvidenceId(q: QuestionnaireFile): string {
  let max = 0;
  for (const e of q.evidence) max = Math.max(max, Number(e.id.slice(2)));
  return `E-${String(max + 1).padStart(3, '0')}`;
}

/** Topic of a fact that only repeats a form: it may be attached by a person and is offered to no question. */
export const NOT_CONFIRMED = 'niepotwierdzone';

export type EvidenceDraft = Omit<Evidence, 'id'>;

/**
 * Add a piece of evidence found by the tool. When the same thing (same kind and source) was
 * recorded before and nothing changed, the earlier record is kept; otherwise a new record is
 * made that points to the one it replaces. Returns the id to propose.
 */
export function addEvidence(
  q: QuestionnaireFile,
  draft: EvidenceDraft,
  ctx: TimeContext,
): { questionnaire: QuestionnaireFile; id: string; reused: boolean } {
  const asOf = dayOf(ctx.now);
  const same = [...q.evidence]
    .reverse()
    .find((e) => e.kind === draft.kind && e.source === draft.source && e.title === draft.title);
  if (
    same !== undefined &&
    same.origin === draft.origin &&
    same.sha256 === draft.sha256 &&
    same.fact === draft.fact &&
    same.validUntil >= asOf
  )
    return { questionnaire: q, id: same.id, reused: true };
  const next = clone(q);
  const id = nextEvidenceId(next);
  next.evidence.push({ id, ...draft, ...(same !== undefined ? { supersedes: same.id } : {}) });
  return { questionnaire: next, id, reused: false };
}

// ---------------------------------------------------------------------------------------------
// Which evidence fits which question

const TOPIC_WORDS: readonly [topic: string, pattern: RegExp][] = [
  [
    'mapa',
    /(?<!\p{L})map(?:a|ę|y|ie|ą)(?!\p{L})|mapow|rejestr|kategori|jakie dane|zakres danych|czynno[sś]ci przetwarzania|inwentaryz/iu,
  ],
  ['cel', /\bcel|cele|podstaw[ay] prawn|zgod[aęy]|uzasadnion/i],
  ['retencja', /retencj|okres(?:y|ów)? przechowywania|jak długo|przechowuj|archiw/i],
  ['usuwanie', /usuw|usuni[eę]c|kasowan|zapomnie|anonimiz|niszczen/i],
  [
    'podprocesory',
    /podpowierz|podmiot(?:y|ów)? przetwarzaj|podwykonaw|dalsze powierz|dostawc[ay] us[łl]ug|odbiorc|trzecie? kraj|poza (?:eog|ue)/i,
  ],
  [
    'dostep',
    /dost[eę]p|uprawnie|upoważnie|upowa[zż]nie|logowan|hasł|(?<!\p{L})mfa(?!\p{L})|uwierzytelni|(?<!\p{L})rol[eiaę](?!\p{L})/iu,
  ],
  ['kopie', /kopi[ei]\s+zapasow|backup|odtwarzan|ci[aą]gło[sś][cć] dzia/i],
  ['szyfrowanie', /szyfrowan|tls|https|klucz/i],
  ['incydent', /incydent|narusze[nń]|wyciek|zgłoszen[^ ]* do uodo|72 godz/i],
  ['aktualnosc', /aktualn|przegl[aą]d|audyt|kontrol|monitor/i],
];

/** The topics a question is about, read from its words. */
export function topicsOf(text: string, section = ''): string[] {
  const haystack = `${section} ${text}`;
  return TOPIC_WORDS.filter(([, re]) => re.test(haystack)).map(([t]) => t);
}

/**
 * Suggest evidence for a question that asks for what the evidence states (see `fit.ts`); a shared word is no
 * reason. A suggestion is not an answer: it is stored apart and counts for nothing until a person attaches it
 * with a status.
 */
export function proposeEvidence(q: QuestionnaireFile, ctx: TimeContext): QuestionnaireFile {
  const next = clone(q);
  const asOf = dayOf(ctx.now);
  next.proposals = {};
  for (const question of next.questions) {
    const asked = new Set<Fact | undefined>(factsAsked(question.text));
    // where nobody read the code, the systems that a deletion reaches still name who has the data
    if (asked.has('odbiorcy') && !next.evidence.some((e) => e.kind === 'odbiorcy'))
      asked.add('konfiguracja');
    const ids = next.evidence
      .filter(
        (e) =>
          e.origin === 'narzędzie' &&
          e.validUntil >= asOf &&
          !next.evidence.some((other) => other.supersedes === e.id) &&
          !e.topics.includes(NOT_CONFIRMED) &&
          asked.has(factOf(e)),
      )
      .map((e) => e.id);
    if (ids.length > 0) next.proposals[question.id] = ids;
    question.topics = [
      ...new Set([...question.topics, ...topicsOf(question.text, question.section)]),
    ];
  }
  return next;
}
