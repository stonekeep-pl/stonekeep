import { StonekeepError, coarseType, loadDefaultRules, normalizeName } from '@stonekeep/core';
import type { SchemaMetadata } from './metadata.js';
import type { Proposal } from './proposal.js';

/**
 * Local pseudonyms for entity and column names that reveal something by themselves
 * (`pacjenci_onkologia`, a client's name). The model sees `entity_1`, `column_2`; its answer is
 * mapped back on this machine.
 *
 * What sits beside a pseudonym could give the name away, so once a name is hidden:
 * - names that contain it or a form of it are hidden too (`pacjenci` also hides `pacjent_id`);
 * - a hidden column keeps its classification only when that is generic (email, phone...). Health,
 *   religion, national ids and custom rules become `personal_data`, with a constant confidence,
 *   because the rules are public and an exact score points at a pattern;
 * - custom categories, rule ids and type names are generalised in every column: a Prisma relation
 *   has the hidden model's name as its type;
 * - entities are sorted again, so a pseudonym does not keep its alphabetical position.
 *
 * What remains: forms these rules do not know (`similarNames` lists the likely ones for the
 * person to check), the other names in the same table, their classification and the shape of the
 * schema. Numbers follow the alphabetical order of the hidden names.
 */
export interface AliasedMetadata {
  metadata: SchemaMetadata;
  aliases: NameAliases;
}

type Column = SchemaMetadata['entities'][number]['columns'][number];
type Pii = NonNullable<Column['pii']>;

const escapeRegExp = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Pseudonym -> original name, in memory only. The map is a private field, so `JSON.stringify`,
 * `console.log` and object spread cannot write it out by accident.
 */
export class NameAliases {
  readonly #originals: Map<string, string>;
  readonly #pattern: RegExp | undefined;

  constructor(originals: ReadonlyMap<string, string>) {
    this.#originals = new Map(originals);
    if (originals.size > 0) {
      // Longest first: `entity_1_id` before `entity_1`.
      const names = [...originals.keys()].sort((a, b) => b.length - a.length).map(escapeRegExp);
      this.#pattern = new RegExp(`(?<![a-z0-9_$])(?:${names.join('|')})(?![0-9])`, 'gi');
    }
  }

  /** Number of names replaced. */
  get size(): number {
    return this.hiddenNames().length;
  }

  /** Original names that were replaced, sorted. For local display only. */
  hiddenNames(): string[] {
    return [...new Set(this.#originals.values())].sort();
  }

  isPseudonym(name: string): boolean {
    return this.#originals.has(name);
  }

  /** Put the original names back into an identifier, a `table.column` pair or free text. */
  restore(text: string): string {
    if (!this.#pattern) return text;
    return text.replace(this.#pattern, (m) => this.#originals.get(m.toLowerCase()) ?? m);
  }

  toJSON(): { hidden: number } {
    return { hidden: this.size };
  }
}

/** Rules that say no more than "an e-mail", "a phone number", with their built-in category. */
const GENERIC_RULES: Readonly<Record<string, string>> = {
  email: 'contact',
  phone: 'contact',
  'person-name': 'identity',
  username: 'identity',
  'online-identifier': 'online_identifier',
  'postal-address': 'location',
  'date-of-birth': 'demographic',
};
const UNDISCLOSED = { category: 'personal_data', rule: 'undisclosed' } as const;

function hiddenPii(pii: Pii): Pii {
  const generic = GENERIC_RULES[pii.rule] === pii.category;
  return generic
    ? { category: pii.category, rule: pii.rule, confidence: 1 }
    : { ...UNDISCLOSED, confidence: 1 };
}

const GENERIC_TYPE =
  /^(?:bool|boolean|bit|bit varying|varbit|(?:tiny|small|medium|big)?int|int[248]|integer|(?:small|big)?serial|numeric|decimal|float|float[48]|double|double precision|real|number|money|n?char|n?varchar|bpchar|character|character varying|(?:tiny|medium|long)?text|citext|string|uuid|uniqueidentifier|inet|cidr|macaddr|jsonb?|object|array|date|time|datetime2?|timestamp|timestamptz|timetz|(?:time|timestamp) with(?:out)? time zone|interval|year|(?:tiny|medium|long)?blob|bytea|bytes|binary|varbinary|buffer|enum|any|unknown|null|undefined)$/;

/** A type name without custom names: `Diagnoza[]` -> null. Hidden columns also lose the length. */
function neutralType(type: string | null, hidden: boolean): string | null {
  if (type === null) return null;
  const parts = type
    .toLowerCase()
    .replace(/\(\s*\d+(?:\s*,\s*\d+)?\s*\)/g, ' ')
    .replace(/\[\]/g, ' ')
    .split('|')
    .map((p) => p.trim().replace(/\s+/g, ' '));
  if (parts.every((p) => GENERIC_TYPE.test(p))) return hidden ? (parts[0] ?? null) : type;
  const coarse = coarseType(type);
  return coarse === 'unknown' ? null : coarse;
}

/** Words that only build names. Hiding `id` must not rename every `*_id`. */
const STRUCTURAL = /^(?:id|ids|uid|uuid|guid|ref|key|fk|pk|nr|no|is|has|at|by|on|to|of|in|and)$/;
/** Fixed terms in which a common word does not refer to the entity of that name. */
const FIXED_TERMS = /(^|_)(?:user_agent|sort_order|post_code|(?:ip|mac|email)_address)(?=_|$)/g;

/** English singular candidates: companies -> company, boxes -> box, diagnoses -> diagnosis. */
function englishForms(word: string): Set<string> {
  const out = new Set([word]);
  const add = (s: string): void => {
    if (s.length >= 2) out.add(s);
  };
  if (word.endsWith('ies')) add(`${word.slice(0, -3)}y`);
  if (word.endsWith('es')) {
    add(word.slice(0, -2));
    add(`${word.slice(0, -2)}is`);
  }
  if (word.endsWith('s') && !word.endsWith('ss')) add(word.slice(0, -1));
  return out;
}

const POLISH_ENDINGS =
  'iami iach owie ami ach owi iom iem ego emu ych ich ymi imi ow om em ie ia iu ej ym im a e i o u y'.split(
    ' ',
  );

/** Polish stem candidates: pacjenci, pacjenta, pacjentow -> pacjent; wizycie -> wizyt. */
function polishForms(word: string): Set<string> {
  const out = new Set([word]);
  for (const ending of POLISH_ENDINGS) {
    const stem = word.slice(0, -ending.length);
    if (!word.endsWith(ending) || stem.length < 4) continue;
    out.add(stem);
    if (stem.length < 5) continue;
    // Consonants that change before an ending: klient/klienci, pracownik/pracownicy.
    if (stem.endsWith('dz') || stem.endsWith('rz')) out.add(stem.slice(0, -1));
    else if (stem.endsWith('c')) {
      out.add(`${stem.slice(0, -1)}t`);
      out.add(`${stem.slice(0, -1)}k`);
    }
  }
  return out;
}

const overlap = (a: ReadonlySet<string>, b: ReadonlySet<string>): boolean =>
  [...a].some((x) => b.has(x));

interface HiddenWord {
  english: Set<string>;
  polish: Set<string>;
  /** Beginnings that give the word away when another word is glued to it (`acmeorders`). */
  prefixes: string[];
}

function hiddenWord(word: string): HiddenWord {
  const english = englishForms(word);
  const polish = polishForms(word);
  return {
    english,
    polish,
    prefixes: [
      ...[...english].filter((s) => s.length >= 4),
      ...[...polish].filter((s) => s.length >= 6),
    ],
  };
}

const sameWord = (hidden: HiddenWord, word: string): boolean =>
  overlap(hidden.english, englishForms(word)) || overlap(hidden.polish, polishForms(word));

/** The word with something glued after it. Ordinary words (`username`, `postal`) do not count. */
const isGlued = (hidden: HiddenWord, word: string): boolean =>
  !COMMON_WORDS.has(word) && hidden.prefixes.some((p) => word.startsWith(p));

const words = (name: string): string[] =>
  normalizeName(name)
    .split('_')
    .filter((w) => w.length > 0);
const compact = (name: string): string => words(name).join('');

/**
 * Does another name carry the hidden one? An ordinary word chosen as a column (`email`, `name`)
 * hides only itself: otherwise it would rename half of the schema. As an entity (`users`) it is
 * also hidden in `user_id`, because such columns name the table.
 */
function carrierTest(hiddenName: string, isEntity: boolean): (name: string) => boolean {
  const parts = words(hiddenName);
  const [only] = parts;
  if (only === undefined) return () => false;
  if (parts.length === 1 && (STRUCTURAL.test(only) || (!isEntity && isCommonWord(only))))
    return () => false;
  const hidden = parts.map(hiddenWord);
  const last = hidden.length - 1;
  const whole = compact(hiddenName);
  return (name) => {
    const list = normalizeName(name).replace(FIXED_TERMS, '$1').split('_');
    const asWords = list.some((_, start) =>
      hidden.every((h, i) => {
        const word = list[start + i];
        return word !== undefined && (sameWord(h, word) || (i === last && isGlued(h, word)));
      }),
    );
    return asWords || (whole.length >= 8 && compact(name).includes(whole));
  };
}

/**
 * Names still in `metadata` that resemble a hidden one and were not replaced: a short word glued
 * to another (`hivstatus`), one word of a longer hidden name, an ordinary word in another column.
 * For the person to check, locally; the list is not complete.
 */
export function similarNames(metadata: SchemaMetadata, aliases: NameAliases): string[] {
  const hidden = new Map<string, HiddenWord>();
  for (const name of aliases.hiddenNames()) {
    const parts = words(name);
    for (const w of parts) {
      if (!STRUCTURAL.test(w) && (parts.length === 1 || !isCommonWord(w)))
        hidden.set(w, hiddenWord(w));
    }
  }
  const resembles = (name: string): boolean =>
    words(name).some((word) =>
      [...hidden].some(
        ([w, h]) =>
          sameWord(h, word) ||
          [...h.english, ...h.prefixes].some(
            (s) =>
              word.startsWith(s) ||
              (s.length >= 3 && !isCommonWord(w) && !COMMON_WORDS.has(word) && word.includes(s)),
          ),
      ),
    );
  const out = new Set<string>();
  for (const name of metadata.entities.flatMap((e) => [e.name, ...e.columns.map((c) => c.name)])) {
    if (!aliases.isPseudonym(name) && resembles(name)) out.add(name);
  }
  return [...out].sort();
}

/**
 * Replace the chosen names by neutral pseudonyms. Each entry is an entity, a column (hidden in
 * every entity) or `entity.column`; case and separators do not matter. The same schema and list
 * always give the same pseudonyms. Throws on an entry that matches nothing: a typo must not
 * send the name it was meant to hide.
 */
export function aliasNames(
  metadata: SchemaMetadata,
  sensitive: readonly string[],
): AliasedMetadata {
  const entityNames = new Set(metadata.entities.map((e) => e.name));
  const columnNames = new Set(metadata.entities.flatMap((e) => e.columns.map((c) => c.name)));

  const chosenEntities = new Set<string>();
  const chosenColumns = new Set<string>();
  const unknown: string[] = [];
  for (const entry of sensitive.map((s) => s.trim()).filter((s) => s.length > 0)) {
    const wanted = normalizeName(entry);
    const same = (name: string): boolean =>
      name === entry || (wanted.length > 0 && normalizeName(name) === wanted);
    let found = false;
    for (const e of metadata.entities) {
      if (same(e.name)) {
        chosenEntities.add(e.name);
        found = true;
      }
      for (const c of e.columns) {
        if (same(c.name) || same(`${e.name}.${c.name}`)) {
          chosenColumns.add(c.name);
          found = true;
        }
      }
    }
    if (!found) unknown.push(entry);
  }
  if (unknown.length > 0) {
    throw new StonekeepError(
      'CONFIG',
      `Names to hide were not found in the schema: ${unknown.join(', ')}. Nothing was sent.`,
    );
  }

  const carriers = [
    ...[...chosenEntities].map((n) => carrierTest(n, true)),
    ...[...chosenColumns].filter((n) => !chosenEntities.has(n)).map((n) => carrierTest(n, false)),
  ];
  const withDerived = (names: ReadonlySet<string>, chosen: ReadonlySet<string>): string[] =>
    [...names].filter((n) => chosen.has(n) || carriers.some((carries) => carries(n))).sort();
  const hiddenEntities = withDerived(entityNames, chosenEntities);
  const hiddenColumns = withDerived(columnNames, chosenColumns);

  const taken = [...entityNames, ...columnNames].map((n) => n.toLowerCase());
  const originals = new Map<string, string>();
  const pseudonyms = (prefix: string): (() => string) => {
    let n = 0;
    return () => {
      let alias: string;
      do alias = `${prefix}_${++n}`;
      while (taken.some((t) => t.includes(alias)));
      return alias;
    };
  };
  const nextEntity = pseudonyms('entity');
  const nextColumn = pseudonyms('column');

  const entityAlias = new Map<string, string>();
  const entityWords: { alias: string; words: HiddenWord[] }[] = [];
  for (const name of hiddenEntities) {
    const alias = nextEntity();
    entityAlias.set(name, alias);
    originals.set(alias, name);
    entityWords.push({ alias, words: words(name).map(hiddenWord) });
  }
  const columnAlias = new Map<string, string>();
  for (const name of hiddenColumns) {
    // `patient_id` -> `entity_1_id`: the model still sees which entity the column points at.
    const link = /^(.+)_(id|uuid|ref)$/.exec(normalizeName(name));
    const owner = words(link?.[1] ?? '');
    const target = entityWords.find(
      (e) =>
        e.words.length === owner.length && e.words.every((h, i) => sameWord(h, owner[i] ?? '')),
    );
    const linked = target === undefined ? undefined : `${target.alias}_${link?.[2] ?? 'id'}`;
    const alias = linked !== undefined && !originals.has(linked) ? linked : nextColumn();
    columnAlias.set(name, alias);
    originals.set(alias, name);
  }

  const aliases = new NameAliases(originals);
  if (originals.size === 0) return { metadata, aliases };

  const rules = loadDefaultRules().rules;
  const knownRules = new Set(['override', ...rules.map((r) => r.id)]);
  const knownCategories = new Set(rules.map((r) => r.category));
  const visiblePii = (pii: Pii): Pii => ({
    category: knownCategories.has(pii.category) ? pii.category : UNDISCLOSED.category,
    rule: knownRules.has(pii.rule) ? pii.rule : UNDISCLOSED.rule,
    confidence: pii.confidence,
  });
  const entities = metadata.entities
    .map((e) => ({
      name: entityAlias.get(e.name) ?? e.name,
      columns: e.columns.map((c): Column => {
        const alias = columnAlias.get(c.name);
        const pii = c.pii && (alias === undefined ? visiblePii(c.pii) : hiddenPii(c.pii));
        return { name: alias ?? c.name, type: neutralType(c.type, alias !== undefined), pii };
      }),
    }))
    .sort((a, b) => (a.name < b.name ? -1 : 1));
  return { metadata: { entities }, aliases };
}

/** Map the model's answer back to the original names, on this machine. */
export function restoreProposal(proposal: Proposal, aliases: NameAliases): Proposal {
  const r = (s: string): string => aliases.restore(s);
  return {
    subject: { table: r(proposal.subject.table), key: r(proposal.subject.key) },
    retain: proposal.retain.map((t) => ({
      table: r(t.table),
      reason: r(t.reason),
      anonymize: t.anonymize.map(r),
    })),
    foreignKeys: proposal.foreignKeys.map((f) => ({
      table: r(f.table),
      column: r(f.column),
      references: r(f.references),
    })),
    mask: proposal.mask.map((m) => ({
      table: r(m.table),
      column: r(m.column),
      strategy: m.strategy,
    })),
    exclude: proposal.exclude.map(r),
    notes: proposal.notes.map(r),
  };
}

/** Beginnings of words that point at health, beliefs, origin, sex life, convictions, debt... */
const TELLING =
  /(?:^|_)(?:onkolog|oncolog|cancer|nowotw|pacjen|patient|psych|hiv(?![a-z])|aids|diagno|chorob|chory|disease|illness|symptom|objaw|leczen|terap|therap|ciaz|pregnan|aborc|abortion|recept|prescri|medic|medyc|medyk|szpital|hospital|klinik|clinic|lekar|doctor|physician|przychodn|niepelnospr|disabilit|uzalezn|addict|alkohol|alcohol|narkot|drug|szczepi|vaccin|health|zdrow|relig|wyznan|kosciol|church|parafi|parish|mosque|synagog|politycz|politic|partia(?![a-z])|zwiazek_zawod|zwiazki_zawod|trade_union|union_member|seksual|sexual|lgbt|gay|etniczn|ethnic|race|rasow|karaln|skazan|criminal|convict|wiezien|prison|biometr|genet|dna|dluzni|dlugi|debtor|windykac|komornik|maloletn|nieletn|przemoc|violence|ofiar|victim|sygnalist|whistleblow|zwolnien|dyscyplin|disciplin|azyl|asylum|uchodz|refugee)/;
/** Same words elsewhere that mean something ordinary. */
const ORDINARY = /(?:^|_)race_condition|health_?check|healthz/;

/** Words that say nothing unusual in a database schema: whole words, then beginnings. */
const COMMON_WORDS = new Set(
  (
    'a about access account acl action active activity actor added address admin after age agent agreement alert alias all allowed amount an and answer api app applied approved archive archived area article asset assigned at attachment attempt attribute audit auth author auto avatar back balance bank banner base batch before bic bill billing bin bio birth birthday blob block blog body book booking bool brand browser bucket build building bulk business button by cache calendar call campaign cancelled canceled card carrier cart case category cell cent change channel chat check checkout checksum child city claim class client closed code color column comment commit common company complete completed condition config confirmation confirmed connection consent contact content context contract cookie copy cost count counter country county coupon created creator credential credit cron csv currency current custom customer cvv daily dashboard data database date day deal debit default deleted delivered delivery department deposit depth description detail device diff digest direction disabled discount display district dob document domain done down draft due duration edit email employee enabled encrypted end entity entry error event example expire expired expires expiry export extension external extra failed family fax feature fee feed feedback field file filter final finished first flag floor flow folder follower footer foreign form format forum from full function gateway gdpr gender generated geo given global grade granted gross group guest handle happened hash header health height hidden history home host hour house html iban icon id identifier identity image import in inbox index info initial input insert installed integration interval invite invitation invoice ip is issue issued item job journal json key kind knex label language last lat latitude layout lead ledger left legal length level license licence like limit line link list lng local locale location lock locked log login logo logout lon long longitude lookup mail maiden manager map marketing max me media member membership menu merchant message meta metadata method middle migration min minute mobile mode model modified module money month name nationality net network new news newsletter next nick nickname no node nonce note notification number object of off offer office ok old on online open operation operator opt option or order origin original other otp out output owner package page paid parent part partial participant partner pass password path payload payment payout pdf pending people percent period permission person personal phone photo picture pin place plan platform plus point policy position post postal postcode preference price primary priority prisma privacy private process product profile project promo property provider province public published purchase push qty quantity query question queue quote race range rate rating raw read reason receipt received receiver recipient record ref reference refresh refund region registered registration related release reminder remote reply report request requester required reservation reset resource response result retry return revenue review revoked role room root route row rule run salary sale salt sample schedule schema score search second secret section security seen segment selected seller sender sent sequence serial server service session setting shared shipment shipped shipping shop short signature signed signup site size sku slot slug sms social sort source space start state statement static station status step stock stop storage store story street string sub subject submission subscriber subscription subtotal success summary supplier support surname survey suspended sync system table tag target task tax team telephone template tenant term test text theme thread thumbnail ticket tier time timeout timestamp timezone title to token tool top topic total town track tracking transaction transfer translation travel trial type uid unique unit unread until up update updated upload url usage use used user username uuid valid validated value variant vat vehicle vendor verification verified version view visibility visible visit visitor voucher warehouse webhook website week weight wallet width with work worker workspace year zip zone ' +
    'typeorm flyway stripe paypal payu google facebook github linkedin twitter auth oauth sso utm user_agent agent ua iso utc crm erp faq ' +
    'ssn passport nip regon pesel krs nr czy data daty dnia dni do dla i z na od w we ze rola role opis typ wiek plec imie imiona rok waga plik pliki lista stan sklep strona tresc tytul tag notatki notatka uwagi haslo login kod kody miasto miasta ulica ulice dom lokal kraj firma firmy osoba osoby grupa grupy polityka prywatnosci'
  ).split(' '),
);
const COMMON_BEGINNINGS =
  /^(?:adres|aktywn|anulow|cen[ay]|dokument|dostaw|dowod|element|fakt?ur|formularz|histori|identyfikator|ilosc|kategori|klien|kom[eo]nt|komork|kont[ao]|kontakt|koszt|kwot|magazyn|mail|miejscow|nazw|numer|obywatel|oddzial|ocen|oferta|ofert|pochodz|platn|plac|podatk|podmiot|powiat|poziom|pozycj|pracown|produkt|profil|przesyl|przelew|rabat|rachun|rejestr|reklam|rezerwac|rodzaj|sesj|status|suma|telef|token|towar|transakc|umow|urodz|urzadz|ustaw|usun|uzytkown|wartosc|wazn|wiadom|wojew|wynik|wysyl|zamow|zdjec|zgod|zgloszen|zmian|zwrot)/;

function isCommonWord(word: string): boolean {
  return (
    COMMON_WORDS.has(word) ||
    COMMON_WORDS.has(word.replace(/s$/, '')) ||
    COMMON_WORDS.has(word.replace(/es$/, '')) ||
    COMMON_WORDS.has(word.replace(/ies$/, 'y')) ||
    COMMON_BEGINNINGS.test(word)
  );
}

/** Built-in categories of Art. 9 RODO data. */
const SPECIAL = new Set(['health', 'special_category']);

/**
 * Names worth hiding, found locally: special-category classifications, telling words, and words
 * that are unusual in a schema (often a client, a person or a project). A suggestion from word
 * lists, never a guarantee: it misses names and flags harmless ones. The result can be passed to
 * `aliasNames`.
 */
export function suggestSensitiveNames(metadata: SchemaMetadata): string[] {
  const telling = (name: string): boolean => {
    const n = normalizeName(name);
    if (TELLING.test(n) && !ORDINARY.test(n)) return true;
    return n.split('_').some((w) => {
      if (/\d{4,}/.test(w)) return true;
      const word = w.replace(/\d+/g, '');
      return word.length > 2 && !isCommonWord(word);
    });
  };
  const out = new Set<string>();
  for (const e of metadata.entities) {
    if (telling(e.name)) out.add(e.name);
    for (const c of e.columns) {
      if ((c.pii && SPECIAL.has(c.pii.category)) || telling(c.name)) out.add(c.name);
    }
  }
  return [...out].sort();
}
