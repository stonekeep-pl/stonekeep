/**
 * `stonekeep.dpia.yaml`: what people answered in the pre-check, the risk analysis and the impact
 * assessment of each processing activity, with the role of who answered and the day. Beside the answers
 * stand the facts of the project they were given on, so a reviewer sees both in one diff and the program
 * can say later which answer is older than the facts.
 *
 * The file is committed. It holds roles and no names, no e-mail addresses and never a value of the data.
 */
import { existsSync } from 'node:fs';
import { isMap, parseDocument } from 'yaml';
import { z } from 'zod';
import { StonekeepError, errorMessage } from '../errors.js';
import { readOwnFile, refuseLongLists } from '../json-text.js';
import { UNSAFE_TEXT, calendarDate, checkedText } from '../policy.js';
import { formatZodError } from '../rules.js';
import { parseYamlText } from '../yaml-text.js';
import { SCREENING_ANSWERS } from './criteria.js';
import type { FactsSnapshot, SnapshotContent } from './facts.js';
import { sameSnapshot, tablesGone } from './facts.js';
import { LEVELS } from './risks.js';

export const DPIA_FILENAME = 'stonekeep.dpia.yaml';

const oneLine = (max: number) =>
  checkedText(max).refine(
    (v) => !UNSAFE_TEXT.test(v),
    'must be one line without control characters',
  );
const prose = checkedText(4000).refine(
  (v) => !UNSAFE_TEXT.test(v.replace(/[\r\n\t]/g, ' ')),
  'must not contain control characters',
);
const role = oneLine(80);
const level = z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]);
const id = z.string().regex(/^[a-z0-9][a-z0-9_-]*$/);
const stamp = { by: role, on: calendarDate };
const factsRef = z.number().int().positive();
const names = z.array(z.string().max(400));

const snapshotSchema = z
  .object({
    id: factsRef,
    on: calendarDate,
    purposes: names,
    legalBasis: names,
    subjects: names,
    fields: z.record(z.string()),
    extraCategories: names,
    recipients: names,
    transfers: names,
    retention: z.string(),
    measures: names,
    paths: names.optional(),
    pathGaps: names.optional(),
    specialConditions: names.optional(),
    tables: names.optional(),
  })
  .strict();

/**
 * A measure is a sentence. One that is not in place yet carries who answers for it and until when,
 * both; the day it is in place the two leave and the sentence stays. Whether a measure works is part of
 * what the answer about Art. 36 and the closing decision were given on: see `coversState`.
 */
const measureSchema = z.union([
  oneLine(400),
  z.object({ text: oneLine(400), owner: role, due: calendarDate }).strict(),
]);
export type StoredMeasure = z.output<typeof measureSchema>;
export const measureText = (m: StoredMeasure): string => (typeof m === 'string' ? m : m.text);
export const measurePlanned = (m: StoredMeasure): m is Exclude<StoredMeasure, string> =>
  typeof m !== 'string';

export const REVIEW_TOPICS = ['skala', 'uzycie', 'dostawca', 'odstepstwo'] as const;
export type ReviewTopic = (typeof REVIEW_TOPICS)[number];

/**
 * Art. 35(11): the day until which a person looks at the assessment again, and what that person said
 * about the things no file shows. `open` holds the answers that a "yes" sends back for another look.
 */
const reviewSchema = z
  .object({
    until: calendarDate,
    ...stamp,
    // a topic of a later version of the program is kept and asks nothing here
    changes: z.record(z.string().max(40), z.enum(['tak', 'nie'])).default({}),
    open: z.array(z.string().max(80)).default([]),
  })
  .strict();

const answerSchema = z.object({ text: prose, ...stamp, facts: factsRef }).strict();

const riskSchema = z
  .object({
    /** Only for a risk that a person added. */
    title: oneLine(200).optional(),
    harm: prose.optional(),
    likelihood: level.optional(),
    severity: level.optional(),
    measures: z.array(measureSchema).default([]),
    /** With every measure in place, also the ones that do not work yet. */
    residualLikelihood: level.optional(),
    residualSeverity: level.optional(),
    /** Today, with the measures that work. Only while a measure is planned; else the two above are today. */
    nowLikelihood: level.optional(),
    nowSeverity: level.optional(),
    /** Why the suggested risk does not apply here. */
    notApplicable: prose.optional(),
    ...stamp,
    facts: factsRef,
  })
  .strict()
  .superRefine((r, ctx) => {
    const planned = r.measures.some(measurePlanned);
    const now = r.nowLikelihood !== undefined && r.nowSeverity !== undefined;
    if ((r.nowLikelihood === undefined) !== (r.nowSeverity === undefined))
      ctx.addIssue({ code: 'custom', message: '`nowLikelihood` and `nowSeverity` come together' });
    else if (planned && !now && r.residualLikelihood !== undefined)
      ctx.addIssue({
        code: 'custom',
        message:
          'a measure with `due` is not in place yet, so the risk needs `nowLikelihood` and `nowSeverity`: the values of today',
      });
    else if (!planned && now)
      ctx.addIssue({
        code: 'custom',
        message:
          '`nowLikelihood` and `nowSeverity` stand only beside a measure that is not in place yet (`owner`, `due`). Use `stonekeep dpia ryzyko … --wykonano`',
      });
  });

const screeningSchema = z
  .object({
    answers: z
      .record(
        z.object({ answer: z.enum(SCREENING_ANSWERS), ...stamp, note: prose.optional() }).strict(),
      )
      .default({}),
    /** The decision of a person whether the assessment is carried out. */
    decision: z
      .object({
        answer: z.enum(['tak', 'nie']),
        reason: prose,
        ...stamp,
        /** The criteria that were met on that day. */
        indicated: z.array(z.string()),
        /** Fingerprint of this entry. Absent in a file written before it was kept. */
        covers: z
          .string()
          .regex(/^[0-9a-f]{12}$/)
          .optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

const covers = z.string().regex(/^[0-9a-f]{12}$/);

/** Does the controller follow the advice of the officer: all of it, a part, none. */
export const RESPONSES = ['tak', 'czesciowo', 'nie'] as const;
export type DpoResponse = (typeof RESPONSES)[number];

const assessmentSchema = z
  .object({
    screening: screeningSchema.default({ answers: {} }),
    answers: z.record(answerSchema).default({}),
    risks: z.record(riskSchema).default({}),
    /** Art. 35(2). `none`: no data protection officer is designated. */
    dpo: z
      .object({
        opinion: prose.optional(),
        none: z.literal(true).optional(),
        ...stamp,
        covers,
        /** Does the controller follow the advice, and if not, why (WP 248 rev.01, III.D.b). */
        response: z
          .object({ answer: z.enum(RESPONSES), reason: prose.optional(), ...stamp, covers })
          .strict()
          .refine((r) => r.answer === 'tak' || r.reason !== undefined, {
            message: 'advice that is not followed in full needs a `reason`',
          })
          .optional(),
      })
      .strict()
      .refine((d) => (d.opinion === undefined) !== (d.none === undefined), {
        message: 'needs either `opinion` or `none: true`',
      })
      .optional(),
    /** Art. 36(1): does a high risk remain after the measures? */
    priorConsultation: z
      .object({ answer: z.enum(SCREENING_ANSWERS), reason: prose, ...stamp, covers })
      .strict()
      .optional(),
    decision: z
      .object({
        ...stamp,
        covers,
        /** The risks the assessment had on that day: one taken out of the file by hand is named. */
        risks: z.array(z.string().max(80)).optional(),
      })
      .strict()
      .optional(),
    /** Own risks a person took out of the analysis, with the reason. */
    removedRisks: z
      .array(z.object({ id, title: oneLine(200), reason: prose, ...stamp }).strict())
      .optional(),
    /** Tables that left the activity after an answer was given on them, with what a person said. */
    removedTables: z.record(z.object({ reason: prose, ...stamp }).strict()).optional(),
    /** "No other risks to people": the answer to the last question of the risk analysis. */
    otherRisks: z
      .object({ ...stamp, facts: factsRef })
      .strict()
      .optional(),
    review: reviewSchema.optional(),
    /** The activity whose answers were carried over after a split. */
    movedFrom: id.optional(),
    facts: z.array(snapshotSchema).default([]),
  })
  .strict();

const fileSchema = z
  .object({ version: z.literal(1), assessments: z.record(assessmentSchema).default({}) })
  .strict();

export type DpiaFile = z.output<typeof fileSchema>;
export type Assessment = z.output<typeof assessmentSchema>;
export type StoredAnswer = z.output<typeof answerSchema>;
export type StoredRisk = z.output<typeof riskSchema>;
export type RiskLevel = (typeof LEVELS)[number];

export const emptyAssessment = (): Assessment => ({
  screening: { answers: {} },
  answers: {},
  risks: {},
  facts: [],
});

export function parseDpia(text: string, source: string): DpiaFile {
  let raw: unknown;
  try {
    raw = parseYamlText(text, { schema: 'core' });
    refuseLongLists(raw);
  } catch (error) {
    throw new StonekeepError(
      'CONFIG',
      `Nie można odczytać ${source}: ${errorMessage(error)}. Przywróć plik z repozytorium.`,
    );
  }
  const parsed = fileSchema.safeParse(raw);
  if (!parsed.success)
    throw new StonekeepError(
      'CONFIG',
      `Plik ${source} nie ma oczekiwanego formatu:\n${formatZodError(parsed.error)}`,
    );
  for (const [activity, a] of Object.entries(parsed.data.assessments)) {
    const known = new Set(a.facts.map((f) => f.id));
    if (known.size !== a.facts.length)
      throw new StonekeepError(
        'CONFIG',
        `Plik ${source}: czynność ${activity} ma dwa stany faktów o tym samym numerze.`,
      );
    // an answer that points at no facts would count as given on anything
    const refs = [
      ...Object.values(a.answers),
      ...Object.values(a.risks),
      ...(a.otherRisks !== undefined ? [a.otherRisks] : []),
    ].map((x) => x.facts);
    if (refs.some((ref) => !known.has(ref)))
      throw new StonekeepError(
        'CONFIG',
        `Plik ${source}: odpowiedź w czynności ${activity} wskazuje stan faktów, którego w pliku nie ma. Przywróć plik z repozytorium.`,
      );
  }
  return parsed.data;
}

/** A missing file is a project that has not started. A broken file is an error, never an empty one. */
export function readDpia(path: string): { file: DpiaFile; text: string | undefined } {
  if (!existsSync(path)) return { file: { version: 1, assessments: {} }, text: undefined };
  let text: string;
  try {
    text = readOwnFile(path);
  } catch (error) {
    throw new StonekeepError('CONFIG', `Nie można odczytać ${path}: ${errorMessage(error)}`);
  }
  return { file: parseDpia(text, path), text };
}

const HEADER = ` Ocena skutków dla ochrony danych (art. 35 RODO): odpowiedzi ludzi.
 Plik zapisuje \`stonekeep dpia\`. Zatwierdzajcie go w repozytorium razem z mapą danych i rejestrem.

 by     rola osoby, która odpowiedziała (np. IOD, właściciel sklepu). Bez nazwisk i adresów e-mail
 on     dzień odpowiedzi
 facts  numer stanu faktów z listy „facts” tej czynności: co program widział w projekcie tego dnia
 review until  dzień, do którego człowiek przegląda ocenę ponownie (art. 35 ust. 11 RODO)
 covers odcisk tego, na czym oparto wpis. Zmiana wpisu ręką zmienia odcisk i program prosi o ponowne
        potwierdzenie. Odcisk to nie podpis: kto i kiedy wpisał, dowodzi historia repozytorium

 Faktów (pola, odbiorcy, okresy) tu nie poprawiajcie: pochodzą z mapy danych i z rejestru czynności.
 Po zmianie w projekcie \`stonekeep dpia sprawdz\` powie, które odpowiedzi trzeba przejrzeć jeszcze raz.`;

/**
 * The file with one assessment replaced. Comments above and in the other assessments stay; the text
 * that comes out is read again before it is returned, so nothing is written that cannot be read.
 */
export function withAssessment(
  text: string | undefined,
  activity: string,
  assessment: Assessment | undefined,
): string {
  const doc = parseDocument(text ?? 'version: 1\n', { schema: 'core' });
  if (text === undefined) doc.commentBefore = HEADER;
  if (!isMap(doc.get('assessments'))) doc.set('assessments', doc.createNode({}));
  // `assessments: {}` written by hand would put every answer on one line
  const all = doc.get('assessments');
  if (isMap(all)) all.flow = false;
  if (assessment === undefined) doc.deleteIn(['assessments', activity]);
  else {
    const used = new Set(
      [
        ...Object.values(assessment.answers),
        ...Object.values(assessment.risks),
        ...(assessment.otherRisks !== undefined ? [assessment.otherRisks] : []),
      ].map((x) => x.facts),
    );
    const last = assessment.facts[assessment.facts.length - 1]?.id;
    // a state of the facts that no answer stands on any more says nothing; the newest one stays, and so
    // does one that knew a table which has left since and that nobody has explained yet
    const newest = assessment.facts[assessment.facts.length - 1];
    const explained = new Set(Object.keys(assessment.removedTables ?? {}));
    const facts = assessment.facts.filter(
      (f) =>
        used.has(f.id) ||
        f.id === last ||
        (newest !== undefined && tablesGone(f, newest).some((table) => !explained.has(table))),
    );
    const { answers, risks, ...rest } = assessment;
    doc.setIn(
      ['assessments', activity],
      doc.createNode(
        clean({
          ...rest,
          // an activity nobody assesses holds the pre-check and nothing else
          ...(Object.keys(answers).length > 0 ? { answers } : {}),
          ...(Object.keys(risks).length > 0 ? { risks } : {}),
          facts: facts.length > 0 ? facts : undefined,
        }),
      ),
    );
  }
  const out = doc.toString({ lineWidth: 0 });
  parseDpia(out, DPIA_FILENAME);
  return out;
}

/** Without the keys that hold nothing: the file shows only what somebody said. */
function clean(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(clean);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([, v]) => v !== undefined)
      .map(([k, v]) => [k, clean(v)]),
  );
}

/** The number of the stored state that says the same as the facts of today; a new one when none does. */
export function factsRefFor(
  assessment: Assessment,
  now: SnapshotContent,
  today: string,
): { ref: number; facts: FactsSnapshot[] } {
  const found = [...assessment.facts].reverse().find((f) => sameSnapshot(f, now));
  if (found !== undefined) return { ref: found.id, facts: assessment.facts };
  const ref = Math.max(0, ...assessment.facts.map((f) => f.id)) + 1;
  return { ref, facts: [...assessment.facts, { id: ref, on: today, ...now }] };
}

/** A copy without the named keys. */
export const omit = <T extends object, K extends keyof T>(value: T, ...keys: K[]): Omit<T, K> =>
  Object.fromEntries(
    Object.entries(value).filter(([key]) => !(keys as PropertyKey[]).includes(key)),
  ) as Omit<T, K>;
