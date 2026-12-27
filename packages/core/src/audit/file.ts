/**
 * `stonekeep.audyt.yaml`: what people answered to the control points, the findings with their corrective
 * actions, and the states of the project facts each answer was given on. The file is committed. It holds
 * roles and no names, no e-mail addresses and never a value of the data.
 *
 * A state of facts is kept under a name made of its own content. Two branches that record the same state
 * write the same lines, so they merge; a hand that changes a state without its name is found when the
 * file is read.
 */
import { existsSync } from 'node:fs';
import { stringify } from 'yaml';
import { z } from 'zod';
import { StonekeepError, errorMessage } from '../errors.js';
import { readOwnFile, refuseLongLists } from '../json-text.js';
import { UNSAFE_TEXT, calendarDate, checkedText } from '../policy.js';
import { formatZodError } from '../rules.js';
import { compareStrings } from '../text.js';
import { parseYamlText } from '../yaml-text.js';
import {
  CONTROLS,
  EVIDENCE_KEYS,
  OWN_PREFIX,
  RETIRED,
  controlById,
  ownControl,
  type Control,
} from './controls.js';
import { coversOf, coversOfV1 } from './covers.js';
import { UNKNOWN_STATE, stateId } from './evidence.js';

export const AUDIT_FILENAME = 'stonekeep.audyt.yaml';

/**
 * The format this version writes. 2: the fingerprint of a closing takes in who closed, when, and the day
 * of the next audit; some points rest on more kinds of facts; two points about the officer's contact
 * became one. A file of format 1 is still read and is brought to format 2, with a note for each thing
 * that could not be carried.
 */
export const AUDIT_VERSION = 2;

export const RESULTS = ['spelnione', 'czesciowo', 'niespelnione', 'nie-dotyczy'] as const;
export type Result = (typeof RESULTS)[number];

export const RESULT_PL: Readonly<Record<Result, string>> = {
  spelnione: 'spełnione',
  czesciowo: 'częściowo',
  niespelnione: 'niespełnione',
  'nie-dotyczy': 'nie dotyczy',
};

const oneLine = (max: number) =>
  checkedText(max).refine(
    (v) => !UNSAFE_TEXT.test(v),
    'must be one line without control characters',
  );
/** "@" that no letter or digit follows names a mailbox ("rodo@"), not a person: the commands let it pass. */
export const MAILBOX_NAME = /@(?![\p{L}\p{N}])/gu;
const proseRules = checkedText(4000);
const prose = z
  .string()
  .trim()
  .superRefine((v, ctx) => {
    const checked = proseRules.safeParse(v.replace(MAILBOX_NAME, ' '));
    if (!checked.success)
      for (const issue of checked.error.issues)
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: issue.message });
    else if (UNSAFE_TEXT.test(v.replace(/[\r\n\t]/g, ' ')))
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'must not contain control characters' });
  });
const role = oneLine(80);

/** How much a finding weighs, said by a person in a word. There is no number and no default. */
export const SEVERITIES = ['duza', 'srednia', 'mala'] as const;
export type Severity = (typeof SEVERITIES)[number];
export const SEVERITY_PL: Readonly<Record<Severity, string>> = {
  duza: 'duża',
  srednia: 'średnia',
  mala: 'mała',
};
const stamp = { by: role, on: calendarDate };
const stateRef = z.string().regex(/^([0-9a-f]{12}|brak)$/);

const answerSchema = z
  .object({
    result: z.enum(RESULTS),
    /** What the person points to: where the evidence is. Needed for `spelnione` and `czesciowo`. */
    evidence: prose.optional(),
    /** For `nie-dotyczy`: why. For the others: a remark. */
    note: prose.optional(),
    ...stamp,
    /** Kind of project facts to the state the answer was given on. */
    seen: z.record(z.enum(EVIDENCE_KEYS), stateRef).default({}),
  })
  .strict();

const findingSchema = z
  .object({
    control: z.string(),
    severity: z.enum(SEVERITIES),
    text: prose,
    action: prose,
    /** The role that carries the action out. */
    owner: role,
    due: calendarDate,
    /** The role that wrote the finding down. */
    ...stamp,
    /** Each time the deadline was moved: the day it had before. */
    postponed: z
      .array(z.object({ from: calendarDate, reason: prose, ...stamp }).strict())
      .default([]),
    /** The action was accepted as done: by whom, when, on what evidence. */
    done: z
      .object({ evidence: prose, ...stamp })
      .strict()
      .optional(),
  })
  .strict();

/** The results of a closed audit, by point: what the next audit is compared with. No texts. */
const results = z.record(z.enum(RESULTS));

const ownSchema = z
  .object({ question: oneLine(400), why: prose, source: oneLine(300), ...stamp })
  .strict();

const fileSchema = z
  .object({
    version: z.union([z.literal(1), z.literal(2)]),
    /** Points the firm added for itself. They follow the same rules as the points of the program. */
    own: z
      .record(
        z
          .string()
          .regex(/^wlasny-[a-z0-9]+(-[a-z0-9]+)*$/)
          .max(60),
        ownSchema,
      )
      .default({}),
    controls: z.record(answerSchema).default({}),
    findings: z.record(z.string().regex(/^[a-z0-9][a-z0-9-]*-\d+$/), findingSchema).default({}),
    closed: z
      .object({ ...stamp, covers: z.string().regex(/^[0-9a-f]{12}$/), results })
      .strict()
      .optional(),
    /** The closing before this one, on an earlier day: only who, when and the results. */
    previous: z
      .object({ ...stamp, results })
      .strict()
      .optional(),
    /** The day the firm set for its next audit. */
    review: z
      .object({ until: calendarDate, ...stamp })
      .strict()
      .optional(),
    states: z.record(z.string().regex(/^[0-9a-f]{12}$/), z.array(z.string().max(2000))).default({}),
  })
  .strict();

type Parsed = z.output<typeof fileSchema>;
/** The file as the program works on it: always in the format of today. */
export type AuditFile = Omit<Parsed, 'version'> & { version: typeof AUDIT_VERSION };
export type StoredAnswer = z.output<typeof answerSchema>;
export type StoredFinding = z.output<typeof findingSchema>;

export const emptyAudit = (): AuditFile => ({
  version: AUDIT_VERSION,
  own: {},
  controls: {},
  findings: {},
  states: {},
});

/** The points of this audit: the list of the program and then the firm's own, in the order of the file. */
export const controlsOf = (file: Pick<AuditFile, 'own'>): Control[] => [
  ...CONTROLS,
  ...Object.entries(file.own).map(([id, own]) => ownControl(id, own)),
];
export const controlIn = (file: Pick<AuditFile, 'own'>, id: string): Control | undefined =>
  controlById(id) ??
  (Object.hasOwn(file.own, id)
    ? ownControl(id, file.own[id] as AuditFile['own'][string])
    : undefined);

const broken = (source: string, what: string): never => {
  throw new StonekeepError(
    'CONFIG',
    `Plik ${source}: ${what} Przywróć plik z repozytorium albo popraw go i uruchom polecenie jeszcze raz.`,
  );
};

/**
 * A file of format 1 as format 2. Nothing a person wrote is changed in meaning: an answer to a point that
 * rests on more facts today says that it did not see them, an answer to a point that is gone is left out
 * and named, and a finding of such a point moves to the point that took its place.
 */
function fromV1(old: Parsed): { file: AuditFile; notes: string[] } {
  const notes = [
    'plik ma format 1 (zapisała go wcześniejsza wersja programu); przy następnym zapisie dostanie format 2',
  ];
  const held = old.closed !== undefined && old.closed.covers === coversOfV1(old);
  let controls: Parsed['controls'] = {};
  for (const [id, answer] of Object.entries(old.controls)) {
    if (Object.hasOwn(RETIRED, id)) {
      notes.push(
        `odpowiedzi na punkt „${id}” nie przeniesiono: punkt połączono z „${RETIRED[id] ?? ''}”, który trzeba ocenić na nowo (dawna odpowiedź: ${RESULT_PL[answer.result]}, ${answer.by}, ${answer.on})`,
      );
      continue;
    }
    controls[id] = answer;
  }
  // the point that took in others asks more than it did: its old answer cannot stand for the new question
  const widened = new Set(Object.values(RETIRED));
  for (const [id, answer] of Object.entries(controls))
    if (widened.has(id))
      notes.push(
        `odpowiedzi na punkt „${id}” nie przeniesiono: pytanie obejmuje teraz więcej (dawna odpowiedź: ${RESULT_PL[answer.result]}, ${answer.by}, ${answer.on})`,
      );
  controls = Object.fromEntries(Object.entries(controls).filter(([id]) => !widened.has(id)));
  let added = 0;
  for (const [id, answer] of Object.entries(controls)) {
    const control = controlIn(old, id);
    if (control === undefined) continue;
    const seen = { ...answer.seen };
    for (const key of control.facts)
      if (!Object.hasOwn(seen, key)) {
        seen[key] = UNKNOWN_STATE;
        added += 1;
      }
    controls[id] = { ...answer, seen };
  }
  if (added > 0)
    notes.push(
      'część punktów opiera się dziś na większej liczbie faktów z projektu niż w formacie 1; `stonekeep audyt sprawdz` wymieni odpowiedzi, które tych faktów nie widziały',
    );
  const findings: Parsed['findings'] = {};
  for (const [id, finding] of Object.entries(old.findings)) {
    const target = RETIRED[finding.control];
    if (target === undefined || !Object.hasOwn(RETIRED, finding.control)) {
      findings[id] = finding;
      continue;
    }
    const taken = [...Object.keys(old.findings), ...Object.keys(findings)]
      .filter((other) => other.slice(0, other.lastIndexOf('-')) === target)
      .map(findingNo);
    const moved = `${target}-${Math.max(0, ...taken) + 1}`;
    findings[moved] = { ...finding, control: target };
    notes.push(
      `ustalenie „${id}” ma teraz nazwę „${moved}”: punkt „${finding.control}” połączono z „${target}”`,
    );
  }
  const file: AuditFile = { ...old, version: AUDIT_VERSION, controls, findings };
  if (old.closed !== undefined) {
    if (held) file.closed = { ...old.closed, covers: coversOf(file) };
    else
      notes.push(
        'zakończenie zapisane w pliku nie zgadzało się z odpowiedziami już w formacie 1; wymaga potwierdzenia',
      );
  }
  return { file, notes };
}

export function parseAudit(text: string, source: string): AuditFile {
  return parseAuditNoted(text, source).file;
}

/** The file, and what the reader should know about how it was read (an older format). */
export function parseAuditNoted(
  text: string,
  source: string,
): { file: AuditFile; notes: string[] } {
  if (/^(<{7}|={7}|>{7})( |\r?$)/m.test(text))
    throw new StonekeepError(
      'CONFIG',
      `Plik ${source} zawiera znaczniki konfliktu po scaleniu gałęzi (<<<<<<<, =======, >>>>>>>). Rozstrzygnij konflikt: przy każdym punkcie zostaw jedną odpowiedź, a z listy „states” zostaw wpisy obu stron. Potem uruchom \`stonekeep audyt sprawdz\`.`,
    );
  let raw: unknown;
  try {
    raw = parseYamlText(text, { schema: 'core' });
    refuseLongLists(raw);
  } catch (error) {
    throw new StonekeepError(
      'CONFIG',
      `Nie można odczytać ${source}: ${errorMessage(error)}. Gdy plik powstał ze scalenia dwóch gałęzi, ten sam punkt albo to samo ustalenie może w nim być dwa razy: zostaw jedno. Inaczej przywróć plik z repozytorium.`,
    );
  }
  const version = (raw as { version?: unknown } | null)?.version;
  if (typeof version === 'number' && version > AUDIT_VERSION)
    throw new StonekeepError(
      'CONFIG',
      `Plik ${source} ma format ${version}, a ta wersja programu czyta formaty 1 i ${AUDIT_VERSION}. Zapisała go nowsza wersja Stonekeep: zaktualizuj program. Pliku nie zmieniono.`,
    );
  const parsed = fileSchema.safeParse(raw);
  if (!parsed.success)
    throw new StonekeepError(
      'CONFIG',
      `Plik ${source} nie ma oczekiwanego formatu:\n${formatZodError(parsed.error)}`,
    );
  const { file, notes } =
    parsed.data.version === 1
      ? fromV1(parsed.data)
      : { file: { ...parsed.data, version: AUDIT_VERSION } as AuditFile, notes: [] };
  for (const [id, state] of Object.entries(file.states))
    if (stateId(state) !== id)
      broken(
        source,
        `stan faktów „${id}” został zmieniony ręcznie: jego treść nie zgadza się z nazwą. Stanów nie poprawia się w pliku, pochodzą z projektu.`,
      );
  for (const id of Object.keys(file.own))
    if (!id.startsWith(OWN_PREFIX) || controlById(id) !== undefined)
      broken(source, `punkt własny „${id}” ma nazwę punktu z listy programu.`);
  for (const [id, answer] of Object.entries(file.controls)) {
    const control = controlIn(file, id);
    if (control === undefined)
      return broken(source, `nie ma punktu kontrolnego „${id}”. Punkty: stonekeep audyt punkty.`);
    for (const [key, ref] of Object.entries(answer.seen)) {
      // an answer that points at no state would count as given on anything
      if (ref !== UNKNOWN_STATE && !Object.hasOwn(file.states, ref))
        broken(
          source,
          `odpowiedź na punkt „${id}” wskazuje stan faktów „${ref}” (${key}), którego w pliku nie ma.`,
        );
    }
    for (const key of control.facts)
      // "ai" came to one point after format 2 was first written: an answer without it was given unseen
      if (!Object.hasOwn(answer.seen, key) && key !== 'ai')
        broken(
          source,
          `odpowiedź na punkt „${id}” nie mówi, na jakim stanie faktów „${key}” ją podano. Bez tego program nie wie, czy jest aktualna.`,
        );
    if (answer.result === 'nie-dotyczy' && answer.note === undefined)
      broken(source, `punkt „${id}” ma wynik „nie dotyczy” bez uzasadnienia (note).`);
    if (
      (answer.result === 'spelnione' || answer.result === 'czesciowo') &&
      answer.evidence === undefined
    )
      broken(
        source,
        `punkt „${id}” ma wynik „${RESULT_PL[answer.result]}” bez wskazanego dowodu (evidence).`,
      );
  }
  for (const [id, finding] of Object.entries(file.findings)) {
    if (controlIn(file, finding.control) === undefined)
      broken(source, `ustalenie „${id}” dotyczy punktu „${finding.control}”, którego nie ma.`);
    if (id.slice(0, id.lastIndexOf('-')) !== finding.control)
      broken(
        source,
        `ustalenie „${id}” ma w nazwie inny punkt niż w polu control („${finding.control}”).`,
      );
  }
  return { file, notes };
}

/** A missing file is an audit nobody started. A broken file is an error, never an empty audit. */
export function readAudit(path: string): AuditFile {
  return readAuditNoted(path).file;
}

export function readAuditNoted(path: string): { file: AuditFile; notes: string[] } {
  if (!existsSync(path)) return { file: emptyAudit(), notes: [] };
  let text: string;
  try {
    text = readOwnFile(path);
  } catch (error) {
    throw new StonekeepError('CONFIG', `Nie można odczytać ${path}: ${errorMessage(error)}`);
  }
  return parseAuditNoted(text, path);
}

const HEADER = `# Audyt ochrony danych: odpowiedzi ludzi na punkty kontrolne i ustalenia.
# Plik zapisuje \`stonekeep audyt\` w całości; komentarze dopisane ręcznie nie zostają.
# Zatwierdzajcie go w repozytorium razem z mapą danych i rejestrem czynności.
#
# controls  odpowiedź na punkt: result (spelnione, czesciowo, niespelnione, nie-dotyczy),
#           evidence (dowód wskazany przez człowieka), note (uwaga albo uzasadnienie)
# by        rola osoby, która odpowiedziała (np. IOD, właściciel sklepu). Bez nazwisk i adresów e-mail
# on        dzień odpowiedzi
# seen      na jakim stanie faktów z projektu podano odpowiedź (nazwy z listy „states”)
# own       punkty własne firmy: pytanie, powód, źródło. Obowiązują je te same zasady co punkty programu
# findings  ustalenia: co stwierdzono, waga (severity: duza, srednia, mala), działanie naprawcze,
#           kto je wykonuje (owner), termin (due), kto zapisał ustalenie (by),
#           kto przyjął wykonanie i na jakim dowodzie (done)
# version   format pliku. Format 2 czyta też pliki formatu 1 i mówi, czego nie dało się przenieść
# closed    kto i kiedy zakończył audyt; covers to odcisk odpowiedzi, ustaleń, samego zakończenia
#           (rola, dzień) i dnia następnego audytu;
#           results to same wyniki punktów z tego dnia, do porównania z następnym audytem.
#           Odcisk nie jest podpisem: pokazuje zmianę zrobioną obok programu, a kto pisał, mówi historia git
# previous  wyniki poprzedniego zakończenia (z wcześniejszego dnia); bez treści odpowiedzi
# states    stany faktów z projektu. Nie poprawiajcie ich ręcznie: nazwa stanu wynika z jego treści
#
# Program nie certyfikuje i nie poświadcza zgodności z przepisami. Po zmianie w projekcie
# \`stonekeep audyt sprawdz\` powie, które odpowiedzi trzeba przejrzeć jeszcze raz.
`;

const without = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(without);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([, v]) => v !== undefined)
      .map(([k, v]) => [k, without(v)]),
  );
};

export const findingNo = (id: string): number => Number(id.slice(id.lastIndexOf('-') + 1));

/**
 * The text of the file. The order is fixed (points as in the catalogue, findings by point and number,
 * states by name) so that the same answers always give the same bytes and two branches touch different
 * lines. States no answer stands on are left out. What comes out is read again before it is returned.
 */
export function renderAudit(file: AuditFile): string {
  const order = new Map(controlsOf(file).map((c, i) => [c.id, i]));
  const byOrder = <T>(record: Readonly<Record<string, T>>): Record<string, T> =>
    Object.fromEntries(
      Object.entries(record).sort(([a], [b]) => (order.get(a) ?? 0) - (order.get(b) ?? 0)),
    );
  const controls = Object.fromEntries(
    Object.entries(file.controls).sort(([a], [b]) => (order.get(a) ?? 0) - (order.get(b) ?? 0)),
  );
  const findings = Object.fromEntries(
    Object.entries(file.findings)
      .sort(
        ([a, x], [b, y]) =>
          (order.get(x.control) ?? 0) - (order.get(y.control) ?? 0) || findingNo(a) - findingNo(b),
      )
      .map(([id, f]) => [id, f.postponed.length > 0 ? f : { ...f, postponed: undefined }]),
  );
  const used = new Set(Object.values(file.controls).flatMap((a) => Object.values(a.seen)));
  const states = Object.fromEntries(
    Object.entries(file.states)
      .filter(([id]) => used.has(id))
      .sort(([a], [b]) => compareStrings(a, b)),
  );
  const body = without({
    version: AUDIT_VERSION,
    ...(Object.keys(file.own).length > 0 ? { own: file.own } : {}),
    ...(Object.keys(controls).length > 0 ? { controls } : {}),
    ...(Object.keys(findings).length > 0 ? { findings } : {}),
    closed:
      file.closed === undefined
        ? undefined
        : { ...file.closed, results: byOrder(file.closed.results) },
    previous:
      file.previous === undefined
        ? undefined
        : { ...file.previous, results: byOrder(file.previous.results) },
    review: file.review,
    ...(Object.keys(states).length > 0 ? { states } : {}),
  });
  const out = `${HEADER}${stringify(body, { lineWidth: 0 })}`;
  parseAudit(out, AUDIT_FILENAME);
  return out;
}
