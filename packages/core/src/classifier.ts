import { coarseType, normalizeName } from './normalize.js';
import type { CompiledRule, Doubt, RuleSet } from './rules.js';
import type { Classification, Reason } from './types.js';
import type { NameWord } from './words.js';

export interface ClassifyInput {
  /** Candidate names (e.g. property name and mapped column name). */
  names: readonly string[];
  rawType?: string | undefined;
  format?: string | undefined;
  /**
   * Table, model or schema the field belongs to. Used only to settle names that are ambiguous
   * on their own (`name`, `city`, `age`), through the rule set's `entityHints` and `words`.
   */
  entity?: string | undefined;
  /** Physical table name, asked when the name of the model says nothing. */
  table?: string | undefined;
  /**
   * What the other fields of the table say: true when one of them can only describe a person
   * (first name, birth date, email), `linked` when one only leads to a person (`user_id`), false
   * when there is neither. Counts when the table name is silent.
   */
  people?: boolean | 'linked' | undefined;
  /**
   * Count a match although the name or the table speaks of a company or a thing. That is no finding;
   * it tells `needsALook` what would be there if a person were behind the company.
   */
  anyOwner?: true | undefined;
  /**
   * Ask only where something speaks for personal data. A list for a person holds everything that is
   * not known to be harmless; a command that deletes or masks reads each question as "yes" and must
   * not overwrite a column only because nobody knows its name.
   */
  onlyLikely?: true | undefined;
  /** Concepts in the names of the other fields of the table, see `conceptsNearby`. */
  near?: ReadonlySet<string> | undefined;
  /** Comment on the field. Read when its name says nothing; never returned. */
  comment?: string | undefined;
}

/** `about`: things that happen to people, such as visits. `unknown`: the name does not say. */
export type EntityKind = 'person' | 'about' | 'company' | 'thing' | 'catalog' | 'unknown';

/** A table of things or companies takes this much, so a clear name ends as a question. */
const DOUBT = 0.5;
/** A clear name is a little less clear with other words around it (`email_backup_list`). */
const OTHER_WORDS = 0.05;
/** An ambiguous name in a table without any sign of people. */
const NO_PEOPLE = 0.05;
/** A type or a comment is weaker evidence than the name itself. */
const INDIRECT_MAX = 0.6;
/** Anything weaker is no answer at all. */
const MIN_SIGNAL = 0.25;
/** Longer comments are explanations: the words in them may speak of something else. */
const COMMENT_WORDS = 5;

/** Below this a name is only a possibility (`waga`, `kraj`). */
const DOUBTFUL = 0.5;
/** From here on a name speaks for itself. */
const CLEAR = 0.8;

const round2 = (n: number): number => Math.round(n * 100) / 100;
const clamp01 = (n: number): number => Math.min(1, Math.max(0, n));
const is = (word: NameWord, role: string): boolean => word.concepts.includes(role);

const KINDS = ['animal', 'thing', 'company', 'person'] as const;
function kindOf(word: NameWord): (typeof KINDS)[number] | undefined {
  return KINDS.find((kind) => is(word, `@${kind}.pl`) || is(word, `@${kind}.en`));
}

/**
 * What a table describes. The head word decides: the last one in English (`user_roles` are roles),
 * the first one in Polish (`role_uzytkownikow` are roles too). A carrier such as "address" takes the
 * meaning of the other word; any other unknown head leaves the question open (`customer_orders`).
 */
export function entityKind(
  entity: string | undefined,
  ruleSet: RuleSet,
  people?: ClassifyInput['people'],
): EntityKind {
  if (entity === undefined) return 'unknown';
  const { kinds } = memoryOf(ruleSet);
  const key = `${people === false ? '-' : '+'}${entity}`;
  const known = kinds.get(key) ?? judgeEntity(entity, ruleSet, people);
  kinds.set(key, known);
  return known;
}

const entityWords = (entity: string, ruleSet: RuleSet): readonly NameWord[] =>
  (ruleSet.vocabulary?.words(entity, { guess: false }) ?? []).filter(
    (w) => !is(w, '@filler') && !/^\d+$/.test(w.text),
  );

/** `leki`, `religie`: a list of such things, unless a column leads to the person who has them. */
export function isDictionary(entity: string, ruleSet: RuleSet): boolean {
  const words = entityWords(entity, ruleSet);
  return words.length > 0 && words.every((w) => w.concepts.some((c) => ruleSet.dictionary?.has(c)));
}

function judgeEntity(
  entity: string,
  ruleSet: RuleSet,
  people: ClassifyInput['people'],
): EntityKind {
  const all = entityWords(entity, ruleSet);
  if (all.some((w) => is(w, '@catalog'))) return 'catalog';
  // `klub_zawodnicy`, `szkola_oceny`, `wp_comments`: the first word names a module of the program
  const [first, ...rest] = all;
  const says = rest.some((w) => kindOf(w) ?? is(w, '@about'));
  // `firmy_klientow` are companies: the second word says whose
  const owned = rest.some((w) => /ow$/.test(w.text));
  const isModule =
    first !== undefined &&
    !owned &&
    (is(first, '@module')
      ? says || kindOf(first) === 'person'
      : says && kindOf(first) === 'company');
  const words = isModule && rest.length > 0 ? rest : all;
  const kinds = words.map(kindOf);
  const polish = words.some(isPolish);
  const order = polish ? words.map((_, i) => i) : words.map((_, i) => words.length - 1 - i);
  for (const i of order) {
    const word = words[i];
    const kind = kinds[i];
    // `psy.imie`, `pets.birth_date`: every such field describes the animal
    if (kind) return kind === 'animal' ? 'catalog' : kind;
    if (word && !is(word, '@carrier')) break;
  }
  const name = normalizeName(entity);
  const hints = ruleSet.entityHints;
  if (hints?.nonPerson.some((re) => re.test(name))) return 'thing';
  if (hints?.person.some((re) => re.test(name))) return 'person';
  if (kinds.includes('person')) return 'unknown';
  if (people === false && isDictionary(entity, ruleSet)) return 'catalog';
  return words.some((w) => is(w, '@about')) ? 'about' : 'unknown';
}

interface NameView {
  /** Spellings the patterns are tested on. */
  texts: string[];
  words: readonly NameWord[];
  /** All concepts of all words, to leave out most rules at once. */
  concepts: ReadonlySet<string>;
}

/** Schemas repeat the same names and tables many times; what they mean depends on the rules only. */
interface Memory {
  views: Map<string, NameView | undefined>;
  kinds: Map<string, EntityKind>;
}
const memories = new WeakMap<RuleSet, Memory>();
function memoryOf(ruleSet: RuleSet): Memory {
  let memory = memories.get(ruleSet);
  if (!memory) memories.set(ruleSet, (memory = { views: new Map(), kinds: new Map() }));
  return memory;
}

/** Undefined for a name that the rules ignore or that has no letter. */
function viewOf(name: string, ruleSet: RuleSet): NameView | undefined {
  const { views } = memoryOf(ruleSet);
  if (views.has(name)) return views.get(name);
  const text = normalizeName(name);
  let view: NameView | undefined;
  if (text.length > 0 && !ruleSet.ignore.some((re) => re.test(text))) {
    const words = ruleSet.vocabulary?.words(name) ?? [];
    const joined = words.map((w) => w.text).join('_');
    view = {
      texts: joined === '' || joined === text ? [text] : [text, joined],
      words,
      concepts: new Set(words.flatMap((w) => w.concepts)),
    };
  }
  views.set(name, view);
  return view;
}

interface Hit {
  score: number;
  reason: Reason;
}

/** The words a regular expression matched, found by counting letters: the texts may differ in `_`. */
function wordsInMatch(
  match: RegExpExecArray,
  text: string,
  words: readonly NameWord[],
): Set<number> {
  const letters = (s: string): number => s.replace(/_/g, '').length;
  const from = letters(text.slice(0, match.index));
  const to = from + letters(match[0]);
  const covered = new Set<number>();
  let at = 0;
  words.forEach((w, i) => {
    if (at < to && at + w.text.length > from) covered.add(i);
    at += w.text.length;
  });
  return covered;
}

/** Give every wanted concept a word of its own. Names are short, so plain backtracking will do. */
function assign(
  wanted: readonly string[][],
  words: readonly NameWord[],
  taken: ReadonlySet<number> = new Set(),
): Set<number> | undefined {
  const [first, ...rest] = wanted;
  if (!first) return new Set(taken);
  for (let i = 0; i < words.length; i++) {
    if (taken.has(i) || !words[i]?.concepts.some((c) => first.includes(c))) continue;
    const found = assign(rest, words, new Set([...taken, i]));
    if (found) return found;
  }
  return undefined;
}

const isPolish = (w?: NameWord): boolean => w?.concepts.some((c) => c.endsWith('.pl')) === true;
const isPersonWord = (w: NameWord): boolean => kindOf(w) === 'person';
const isEmptyWord = (w: NameWord): boolean => is(w, '@filler') || /^\d+$/.test(w.text);

/** Is the matched word the one the column is named after, and not its owner? */
function isHead(words: readonly NameWord[], covered: ReadonlySet<number>): boolean {
  const meant = words.map((w, i) => ({ w, i })).filter(({ w }) => !isEmptyWord(w));
  const polish = [...covered].some((i) => isPolish(words[i]));
  const head = polish ? meant[0] : meant[meant.length - 1];
  return head !== undefined && covered.has(head.i);
}

/**
 * What the words around a match say. `undefined`: the field does not hold the data of a person, only
 * something about it (`email_count`), or it belongs to something else (`adres_magazynu`).
 */
function weigh(
  rule: CompiledRule,
  words: readonly NameWord[],
  covered: ReadonlySet<number>,
  anyOwner: boolean,
): { minus: number; aboutPerson: boolean } | undefined {
  const last = Math.max(-1, ...covered);
  const doubts = new Set<Doubt>();
  let minus = 0;
  let aboutPerson = false;
  let company = false;
  for (const [i, word] of words.entries()) {
    if (covered.has(i) || word.concepts.some((c) => rule.usual.has(c))) continue;
    if (is(word, '@never') || (i > last && is(word, '@neverAfter'))) return undefined;
    // "has_allergies" is the sensitive fact itself; "is_email_public" is a setting
    if (i === 0 && is(word, '@question')) minus += Math.abs(rule.typeAdjustments.boolean ?? DOUBT);
    if (is(word, '@technical')) doubts.add('technical');
    if (is(word, 'id')) doubts.add('reference');
    const kind = kindOf(word);
    if (kind === 'person') aboutPerson = true;
    else if (kind === 'company' && !anyOwner) company = true;
    else if (kind && !anyOwner) doubts.add('thing');
  }
  if (company && !aboutPerson) doubts.add('company');
  if ([...doubts].some((d) => rule.doubts.has(d))) return undefined;
  if (words.some((w, i) => !covered.has(i) && !isEmptyWord(w) && !isPersonWord(w)))
    minus += OTHER_WORDS;
  return { minus, aboutPerson };
}

/**
 * Rule-based classification. Returns the best-scoring rule or `undefined`.
 * Ties are resolved by rule order. This is a heuristic, not a legal opinion.
 */
export function classify(input: ClassifyInput, ruleSet: RuleSet): Classification | undefined {
  const byName = classifyNames(input, input.names, ruleSet);
  if (byName && byName.confidence >= INDIRECT_MAX) return byName;
  const { vocabulary } = ruleSet;
  if (!vocabulary) return byName;

  // A custom type (`kontakt email_address`) or a short comment can say what the name does not.
  const weaker: (Classification | undefined)[] = [byName];
  const indirect = (text: string, by: Reason['by']): void => {
    const found = classifyNames({ ...input, format: undefined }, [text], ruleSet);
    if (!found) return;
    // the words of a comment are not repeated: people write examples there
    const reason: Reason = { ...found.reason, by, words: by === 'comment' ? [] : [text] };
    weaker.push({ ...found, confidence: Math.min(found.confidence, INDIRECT_MAX), reason });
  };
  const typeName = /^(?:\w+\.)?([a-z_]\w*)(?:\[\])?$/i.exec(input.rawType ?? '')?.[1];
  const ownType = /^(unknown|string)$/.test(coarseType(input.rawType));
  const telling = typeName === undefined ? undefined : viewOf(typeName, ruleSet)?.concepts.size;
  if (typeName !== undefined && telling && ownType && typeName.toLowerCase() !== 'name')
    indirect(typeName, 'type');
  const clause = shortComment(input.comment);
  if (clause !== undefined) indirect(clause, 'comment');
  return weaker.reduce((best, c) =>
    c !== undefined && (best === undefined || c.confidence > best.confidence) ? c : best,
  );
}

/**
 * What the other fields of a table speak of, for the matchers with `near`. `names` holds the names
 * of every field; the result has one set per field, without the words of the field itself.
 */
export function conceptsNearby(
  names: readonly (readonly string[])[],
  ruleSet: RuleSet,
): ReadonlySet<string>[] {
  const own = names.map(
    (n) =>
      new Set(
        n
          .flatMap((name) => ruleSet.vocabulary?.words(name, { guess: false }) ?? [])
          .flatMap((w) => w.concepts),
      ),
  );
  const count = new Map<string, number>();
  for (const set of own) for (const c of set) count.set(c, (count.get(c) ?? 0) + 1);
  return own.map(
    (set) => new Set([...count].filter(([c, n]) => n > (set.has(c) ? 1 : 0)).map(([c]) => c)),
  );
}

/** A short comment names the field; a longer one explains it, and its words may mean anything. */
function shortComment(comment: string | undefined): string | undefined {
  const clause = comment?.split(/[.,;:()\n]/)[0]?.trim() ?? '';
  const short = clause.length > 0 && clause.split(/\s+/).length <= COMMENT_WORDS;
  return short && !/[@\d]/.test(clause) ? clause : undefined;
}

/** `varchar (255)` -> `varchar`. No pattern: `\s*\(` is quadratic on a long run of spaces. */
export function beforeBracket(type: string): string {
  const open = type.indexOf('(');
  return (open === -1 ? type : type.slice(0, open)).trimEnd();
}

function classifyNames(
  input: ClassifyInput,
  names: readonly string[],
  ruleSet: RuleSet,
): Classification | undefined {
  const { vocabulary, entityHints } = ruleSet;
  const views = [...new Set(names.map((name) => viewOf(name, ruleSet)))].filter(
    (view) => view !== undefined,
  );
  const format = input.format?.toLowerCase();
  const declared = beforeBracket(input.rawType?.toLowerCase() ?? '');
  const type = /^(date|date-time|time)$/.test(format ?? '') ? 'date' : coarseType(input.rawType);
  const byEntity = entityKind(input.entity, ruleSet, input.people);
  const kind = byEntity === 'unknown' ? entityKind(input.table, ruleSet, input.people) : byEntity;
  const tableConcepts = new Set(
    input.entity === undefined
      ? []
      : (vocabulary?.words(input.entity, { guess: false }) ?? []).flatMap((w) => w.concepts),
  );

  const said = shortComment(input.comment);
  /** A short comment can say that the name means something else (`komórka organizacyjna`). */
  const commentView = said === undefined ? undefined : viewOf(said, ruleSet);

  /** Moves a match that is ambiguous by name; a clear name (`email`) stays as it is. */
  const context = (
    score: number,
    aboutPerson: boolean,
  ): { plus: number; from?: 'table' | 'fields' } => {
    if (score >= (entityHints?.ambiguousBelow ?? 0) || !entityHints) return { plus: 0 };
    if (aboutPerson) return { plus: entityHints.personBoost };
    if (kind === 'person') return { plus: entityHints.personBoost, from: 'table' };
    if (kind !== 'unknown' && kind !== 'about')
      return { plus: -entityHints.nonPersonPenalty, from: 'table' };
    // the other fields are weaker evidence than the name of the table
    if (input.people === true) return { plus: entityHints.personBoost / 2, from: 'fields' };
    if (kind === 'about' && score < DOUBTFUL)
      return { plus: entityHints.personBoost / 2, from: 'table' };
    // a key that leads to a person (`pacjent_id`) is a sign of people too
    return { plus: input.people === false ? -NO_PEOPLE : 0 };
  };

  const hitsOf = (rule: CompiledRule, view: NameView): Hit[] => {
    const { words } = view;
    const hits: Hit[] = [];
    const hit = (score: number, covered: ReadonlySet<number>, text: string): void => {
      const around =
        words.length > 0
          ? weigh(rule, words, covered, input.anyOwner === true)
          : { minus: 0, aboutPerson: false };
      if (!around) return;
      const { plus, from } = context(score, around.aboutPerson);
      const doubts: string[] = [];
      // an ambiguous name is settled by its own rules (`alone`), not by a small change
      let minus = score < CLEAR && around.minus === OTHER_WORDS ? 0 : around.minus;
      // the address of a warehouse or the tax number of a company is not about a person
      const ofThings = kind === 'thing' || kind === 'company' || kind === 'catalog';
      const tableDoubt = ofThings ? kind : tableConcepts.has('vet') ? 'animal' : undefined;
      if (
        tableDoubt &&
        input.anyOwner !== true &&
        !around.aboutPerson &&
        rule.tableDoubts.has(tableDoubt) &&
        (kind === 'catalog' ||
          tableDoubt === 'animal' ||
          score >= (entityHints?.ambiguousBelow ?? 0))
      ) {
        doubts.push(tableDoubt);
        minus += DOUBT;
      }
      const matched = words.filter((_, i) => covered.has(i)).map((w) => w.text);
      hits.push({
        score: score + plus - minus,
        reason: {
          by: 'name',
          words: matched.length > 0 ? matched : [text],
          ...(from !== undefined && plus > 0 ? { context: from } : {}),
          ...(doubts.length > 0 ? { doubts } : {}),
        },
      });
    };
    const texts = [...view.texts, ...(commentView?.texts ?? [])];
    if (texts.some((text) => rule.exclude.some((re) => re.test(text)))) return hits;
    for (const text of view.texts) {
      for (const m of rule.matchers) {
        const match = m.re.exec(text);
        if (match) hit(m.confidence, wordsInMatch(match, text, words), text);
      }
    }
    for (const m of rule.wordMatchers) {
      if (!m.words.every((some) => some.some((c) => view.concepts.has(c)))) continue;
      // a type nobody knows (a domain, a composite) may well hold text
      if (m.type !== undefined && m.type !== type && type !== 'unknown') continue;
      if (m.table?.some((c) => tableConcepts.has(c)) === false) continue;
      if (m.near?.some((c) => input.near?.has(c) === true) === false) continue;
      if ([...m.not].some((c) => view.concepts.has(c) || commentView?.concepts.has(c))) continue;
      const covered = assign(m.words, words);
      if (!covered) continue;
      const matched = new Set([...covered].flatMap((i) => words[i]?.concepts ?? []));
      const others = words.filter(
        (w, i) =>
          !covered.has(i) &&
          !w.concepts.some((c) => matched.has(c) || rule.usual.has(c)) &&
          !isEmptyWord(w) &&
          !isPersonWord(w) &&
          !is(w, '@carrier') &&
          !(w.concepts.length === 1 && is(w, 'number')) &&
          // `klient_miasto` in `klienci` repeats the table; `message_age` in `messages` does not help
          !(kind === 'person' && w.concepts.some((c) => tableConcepts.has(c))),
      );
      if (m.alone && others.length > 0) continue;
      if (m.head && !isHead(words, covered)) continue;
      hit(m.confidence, covered, names[0] ?? '');
    }
    return hits;
  };

  let best: Classification | undefined;
  /** The best answer comes from a rule that the team wrote and that is clear about this name. */
  let settled = false;
  for (const rule of ruleSet.rules) {
    const hits = views.flatMap((view) => hitsOf(rule, view));
    if (rule.types.has(declared)) {
      const { plus } = context(rule.typeConfidence, false);
      hits.push({ score: rule.typeConfidence + plus, reason: { by: 'type', words: [declared] } });
    }
    if (format !== undefined && rule.formats.has(format))
      hits.push({ score: rule.formatConfidence, reason: { by: 'format', words: [format] } });
    let top: Hit | undefined;
    for (const h of hits) if (!top || h.score > top.score) top = h;
    if (!top || top.score <= 0) continue;
    const adjustment = rule.typeAdjustments[type] ?? ruleSet.typeAdjustments[type] ?? 0;
    const confidence = round2(clamp01(top.score + adjustment));
    const own = rule.own === true && confidence >= CLEAR;
    if (confidence < MIN_SIGNAL || (settled && !own)) continue;
    if (best === undefined || confidence > best.confidence || (own && !settled)) {
      settled = own;
      best = { category: rule.category, rule: rule.id, confidence, reason: top.reason };
    }
  }
  return best;
}

/** Does the column lead to a person: `user_id`, `pacjent`, `created_by`? */
export function leadsToPerson(
  names: readonly string[],
  rawType: string | undefined,
  ruleSet: RuleSet,
): boolean {
  const type = coarseType(rawType);
  return names.some((name) => {
    const words = ruleSet.vocabulary?.words(name, { guess: false }) ?? [];
    const meant = words.filter((w) => !isEmptyWord(w));
    return (
      meant.some(isPersonWord) &&
      (meant.some((w) => is(w, 'id')) || (meant.length === 1 && type !== 'boolean'))
    );
  });
}

/**
 * The telephone of a warehouse or the IP address of a printer: contact data, and perhaps of nobody.
 * It may be the number of one employee, so it is a question and not a finding.
 */
export function mayBeNobodys(
  input: ClassifyInput,
  found: Classification,
  ruleSet: RuleSet,
): boolean {
  if (!/^(?:contact|online_identifier)$/.test(found.category) || input.people) return false;
  const kind = entityKind(input.entity, ruleSet, false);
  if (kind !== 'thing' && kind !== 'company') return false;
  if (input.near?.has('@person.pl') || input.near?.has('@person.en')) return false;
  return !input.names.some((name) =>
    (ruleSet.vocabulary?.words(name, { guess: false }) ?? []).some(isPersonWord),
  );
}

/** Why a person should look at a field that is no finding. */
export type ToCheckReason =
  /** People write what they like here (`uwagi`, `notes`); the name cannot say what is inside. */
  | 'free_text'
  /** The name may mean personal data, and the table does not settle it. */
  | 'unclear'
  /** The table is about people and nothing is known about this field. */
  | 'unrecognised';

export interface Question {
  why: ToCheckReason;
  /** What it may be, when the name gives a hint. */
  category?: string;
}
/** Outside a table named after people a weaker match is no reason to ask (`waga` of a parcel). */
const HINT = 0.4;
/** Roles of words that say nothing about a person, in any table. */
const HARMLESS = ['@system', '@technical', '@plain', '@question', '@thing.pl', '@thing.en'];
/** A match this strong becomes a question when only its owner is in doubt. */
const CLEAR_ENOUGH = 0.7;

/** In a table named after people every word that is not bookkeeping; elsewhere text nobody knows. */
function likely(
  kind: EntityKind,
  ofThings: boolean,
  input: ClassifyInput,
  type: string,
  all: readonly (readonly NameWord[])[],
  found: Classification | undefined,
  tells: (w: NameWord) => boolean,
): boolean {
  const named = kind === 'person';
  if (!named && (input.people !== true || ofThings)) return false;
  if (found) return true;
  if (!named && !/^(?:string|json|unknown)$/.test(type)) return false;
  return all.every((words) =>
    words.some(
      (w) =>
        !isPersonWord(w) &&
        !is(w, '@system') &&
        !is(w, '@technical') &&
        !is(w, '@plain') &&
        (named || w.concepts.length === 0 || tells(w)),
    ),
  );
}

/**
 * For a field that is no finding: is it a question for a person? Only where people are involved, and
 * never for the bookkeeping of the program, so that the list stays short enough to be read.
 */
export function needsALook(
  input: ClassifyInput,
  found: Classification | undefined,
  ruleSet: RuleSet,
): Question | undefined {
  const { vocabulary } = ruleSet;
  if (!vocabulary) return undefined;
  const byEntity = entityKind(input.entity, ruleSet, input.people);
  const kind = byEntity === 'unknown' ? entityKind(input.table, ruleSet, input.people) : byEntity;
  const ask = (why: ToCheckReason, c = found): Question =>
    c ? { why, category: c.category } : { why };
  const all = input.names.map((name) =>
    vocabulary.words(name).filter((w) => !isEmptyWord(w) && w.text.length > 1),
  );
  const tableWords = input.entity === undefined ? [] : entityWords(input.entity, ruleSet);
  // the owner of a dog is a person; the sex and the illness are the dog's
  if (tableWords.some((w) => is(w, 'vet')) && !all.some((words) => words.some(isPersonWord)))
    return undefined;
  const ofThings = kind === 'catalog' || kind === 'thing' || kind === 'company';
  const leads = Boolean(input.people);
  // Clear, were it not for a company or a thing. A company may be one person, and so may the owner
  // of a thing whose row leads to a person: silence would be a wrong answer.
  const whose =
    leads || !ofThings || kind === 'company'
      ? classify({ ...input, anyOwner: true }, ruleSet)
      : undefined;
  const involved = kind === 'person' || kind === 'about' || leads;
  // `tenant` is a company in one program and the person who rents a flat in another
  const occupier = input.names.some((name) =>
    vocabulary.words(name, { guess: false }).some((w) => is(w, 'occupier')),
  );
  if (whose && whose.confidence >= CLEAR_ENOUGH && (involved || kind === 'company' || occupier))
    return ask('unclear', whose);
  // what a command may not overwrite it must not count as covered either
  if (input.onlyLikely && ofThings) return undefined;
  // `sedzia` of a match, `autor` of a book: a person, whatever the table is about
  if (found?.category === 'identity' && found.confidence >= HINT && kind !== 'catalog')
    return ask('unclear');
  if (kind === 'catalog' || !involved) return undefined;
  const type = coarseType(input.rawType);
  const says = (words: readonly NameWord[], role: string): boolean =>
    words.some((w) => is(w, role));
  const tells = (w: NameWord): boolean => w.concepts.some((c) => ruleSet.telling?.has(c));
  // a key leads to a table that is read on its own; `insurance_member_id` is the number itself
  if (all.some((words) => says(words, 'id') && !words.some(tells))) return undefined;
  const about = (words: readonly NameWord[]): boolean =>
    ['@never', '@neverAfter', '@technical', '@question'].some((role) => says(words, role));

  const isText = type === 'string' || type === 'json' || type === 'unknown';
  if (isText && all.some((words) => says(words, '@freeText') && !about(words)))
    return ask('free_text');
  if (input.onlyLikely && !likely(kind, ofThings, input, type, all, found, tells)) return undefined;
  if (found && (kind === 'person' || found.confidence >= HINT)) return ask('unclear');
  const delicate = tableWords.some((w) => w.concepts.some((c) => ruleSet.delicate?.has(c)));
  if (type === 'date') {
    // when something happened, unless what happened is the point
    const bookkeeping = input.names.some((n) => /(?:_at|_on|At|On)$/.test(n));
    if (bookkeeping || (!delicate && !all.some((words) => words.some(tells)))) return undefined;
  }
  // Nothing is passed over without a reason. The reason is that every word speaks of the program, of
  // a thing or of time; a word with a meaning of its own, or one nobody knows, is a question.
  const harmless = (w: NameWord): boolean =>
    !tells(w) && (HARMLESS.some((role) => is(w, role)) || /^\d+$/.test(w.text));
  /** Means something only with another word: `nr_koszulki`, `campaign_name`, `comment_karma`. */
  const leans = (w: NameWord): boolean =>
    isPersonWord(w) ||
    (!tells(w) &&
      (['number', 'code', 'name', 'nazw'].some((c) => is(w, c)) ||
        tableWords.some((t) => t.text === w.text)));
  const explained = (words: readonly NameWord[]): boolean =>
    words.some(harmless) && words.every((w) => harmless(w) || leans(w));
  // `pole7`, `attr_3`: known words that say nothing at all
  const opaque = input.names.every((n) => /\d$/.test(n)) && all.every((words) => words.length <= 1);
  // `email_template`: every word is known, and together they speak of a setting
  const setting = (words: readonly NameWord[]): boolean =>
    words.length > 1 && about(words) && words.every((w) => w.concepts.length > 0 && !tells(w));
  if (!delicate && !opaque && all.some((words) => explained(words) || setting(words)))
    return undefined;
  return ask('unrecognised', undefined);
}
