/**
 * Is there anything about a person in a file that leaves for the agency panel?
 *
 * The program writes ids, sums, codes and times of its own, and some of them hold long runs of digits.
 * They are known by the field AND by the form: in such a field the exact form passes, and anything else
 * is refused. Every other text is searched, also when it looks like an id, because a person typed it.
 * A value of the person that the caller knows is looked for everywhere, also in the fields of the program.
 */
import { looksPersonal } from '@stonekeep/core';

const UUID = '[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}';
const exact = (form: string): RegExp => new RegExp(`^(?:${form})$`);

/** The forms, as the code that makes them writes them. */
export const FORMS = {
  sum: exact('[0-9a-f]{64}'),
  /** `commitLabel`: a working tree with changes is said so in the text. */
  commit: exact('[0-9a-f]{40}(?:[0-9a-f]{24})?(?: \\(są niezatwierdzone zmiany\\))?'),
  run: exact(UUID),
  mark: exact('[0-9a-f]{16}'),
  /** `sealOf`: ties the number of a report to its plan. */
  seal: exact('[0-9a-f]{32}'),
  plan: exact('plan\\d{1,2}-[0-9a-z]{1,8}-[0-9a-f]{32}-[0-9a-f]{24}'),
  instant: exact('20\\d\\d-\\d\\d-\\d\\dT\\d\\d:\\d\\d:\\d\\d(?:\\.\\d{1,3})?Z'),
  version: exact('\\d{1,4}\\.\\d{1,4}\\.\\d{1,4}(?:-[a-z]{1,10}(?:\\.\\d{1,4})?)?'),
} as const;

/** File and field, with `[]` for a place in a list. Only what the program itself fills. */
export const MADE: Readonly<Record<string, RegExp>> = {
  'raport.json.id': FORMS.run,
  'raport.json.startedAt': FORMS.instant,
  'raport.json.finishedAt': FORMS.instant,
  'raport.json.seal': FORMS.seal,
  'raport.json.plan.code': FORMS.plan,
  'raport.json.plan.issuedAt': FORMS.instant,
  'raport.json.plan.expiresAt': FORMS.instant,
  'raport.json.plan.accounts[].mark': FORMS.mark,
  'raport.json.connectors[].database.plan.database': FORMS.sum,
  'raport.json.connectors[].database.plan.schema': FORMS.sum,
  'raport.json.connectors[].database.plan.config': FORMS.sum,
  'raport.json.connectors[].database.plan.rules': FORMS.sum,
  'raport.json.connectors[].database.plan.keys': FORMS.sum,
  'ocena.json.resources[].confirmation.report': FORMS.run,
  'ocena.json.manualSteps[].confirmation.report': FORMS.run,
  'raport-sprawy/manifest.json.runId': FORMS.run,
  'raport-sprawy/manifest.json.files[].sha256': FORMS.sum,
  'raport-sprawy/zalacznik-techniczny.json.runId': FORMS.run,
  'raport-sprawy/zalacznik-techniczny.json.deletionSha256': FORMS.sum,
  'raport-sprawy/zalacznik-techniczny.json.commit': FORMS.commit,
  'raport-sprawy/zalacznik-techniczny.json.tool.version': FORMS.version,
  'raport-sprawy/zalacznik-techniczny.json.dataMap.sha256': FORMS.sum,
  'raport-sprawy/zalacznik-techniczny.json.policy.sha256': FORMS.sum,
  'manifest.json.files[].sha256': FORMS.sum,
  'raport-wydania.json.fromKey': FORMS.mark,
  'raport-wydania.json.scopeKey': FORMS.mark,
  'raport-wydania.json.entries[].key': FORMS.mark,
  'szczegoly-techniczne.json.clientReport': FORMS.sum,
  'szczegoly-techniczne.json.commit': FORMS.commit,
  'szczegoly-techniczne.json.tool.version': FORMS.version,
  'szczegoly-techniczne.json.review.comparedWith.commit': FORMS.commit,
  'szczegoly-techniczne.json.review.policy.accepted.sha256': FORMS.sum,
  'szczegoly-techniczne.json.review.policy.proposed.sha256': FORMS.sum,
  'MANIFEST.json.files[].sha256': FORMS.sum,
  'MANIFEST.json.stonekeepVersion': FORMS.version,
  'odpowiedzi.createdAt': FORMS.instant,
  'odpowiedzi.inReplyTo.sha256': FORMS.sum,
  'odpowiedzi.inReplyTo.commit': FORMS.commit,
};

/** Numbers that the program counts or measures. A report may be 833 bytes long for customer 833 too. */
const MEASURES =
  /\.(?:version|size|bytes|count|totalRows|remaining|durationMs|attempts|status|questions|openCount|line|transfers|notChecked\.(?:files|new)|database\.steps\[\]\.rows|(?:plan\.rows|counts)\.[^.]+)$/;

/**
 * Sentences that the program writes and that hold the code to resume a run, as `checkFinishCode` reads it:
 * run, transaction, time in milliseconds, services if any, mark. Only the code is taken out: the names
 * of the services come from a person and stay in the text.
 */
const HINTS = 'raport.json.hints[]';
const RESUME_CODE = new RegExp(
  `(?<![\\w-])${UUID}\\.\\d{1,19}\\.\\d{13}(?:\\.([a-z][a-z0-9_,-]*))?\\.[0-9a-f]{32}(?!\\w)`,
  'g',
);

/** Letters of other alphabets that look like ours, and the ones they look like, in the same order. */
const ALIKE =
  '\u0430\u0432\u0501\u0435\u04bb\u043d\u0456\u0458\u043a\u04cf\u043c\u043e\u0440\u051b\u0455\u0442\u0443\u051d\u0445\u0441\u0433\u043f\u0438\u03b1\u03b2\u03b5\u03b7\u03b9\u03ba\u03bd\u03bf\u03c1\u03c4\u03c5\u03c7\u03c9\u03b3\u0131\u0251\u0261\u0142\u0410\u0412\u0415\u041d\u0406\u0408\u041a\u041c\u041e\u0420\u0405\u0422\u0423\u0425\u0421\u0391\u0392\u0395\u0396\u0397\u0399\u039a\u039c\u039d\u039f\u03a1\u03a4\u03a5\u03a7\u0141';
const OURS = 'abdehhijklmopqstywxcrnuabenikvoptuxwyiaglabehijkmopstyxcabezhikmnoptyxL';
const TWIN = new Map(ALIKE.split('').map((c, i) => [c, OURS[i] ?? c]));
/** Signs that take no place on the screen, and two that are only an empty place. */
const UNSEEN = /[\p{Cf}\u115f\u1160\u2800\u3164\uffa0]|(?!\s)\p{Cc}/gu;

/** As a person reads it: no invisible signs, marks or compatibility forms, one alphabet. */
const plain = (text: string): string =>
  text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(UNSEEN, '')
    .replace(/\P{ASCII}/gu, (c) => TWIN.get(c) ?? c);

/** `%40` is an `@`, also inside an address and when it was encoded twice. */
function decoded(text: string): string {
  let out = text;
  for (let i = 0; i < 2 && out.includes('%'); i++)
    out = out.replace(/(?:%[0-9a-f]{2})+/gi, (run) =>
      Buffer.from(run.replaceAll('%', ''), 'hex').toString('utf8'),
    );
  return out;
}

const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const whole = (form: string): RegExp => new RegExp(`(?<![\\p{L}\\d])${form}(?![\\p{L}\\d])`, 'iu');
/** An identifier so short that it stands everywhere: `1` in "pozycja 1" and "plik.js:1". */
export const tooShort = (value: string): boolean => /^\d{1,2}$/.test(value.trim());

const ENDING =
  '(?:a|e|i|o|u|y|ie|em|iem|im|ym|am|om|ow|owi|owie|ami|ach|ego|iego|emu|iemu|ej|iej|ich|ych|imi|ymi)?';
/** Before -e the last sound of many names changes: Marta, Marcie; Monika, Monice; Olga, Oldze. */
const CHANGED: readonly (readonly [end: string, e: string])[] = [
  ['st', 'sci'],
  ['ch', 'sz'],
  ['t', 'ci'],
  ['d', 'dzi'],
  ['k', 'c'],
  ['g', 'dz'],
  ['r', 'rz'],
];
/** Names that are also the everyday words of a report; they count only as they are written. */
const EVERYDAY = /^(?:now|star|mal|dobr)[aeiy]$/i;
/**
 * A word of a name in any case of Polish grammar: "Krzemieniecka", "pani Krzemienieckiej", "Marka" for
 * "Marek". By the stem, so it also accepts forms that nobody uses. `word` has only plain letters.
 */
function declined(word: string): string {
  if (word.length < 3 || EVERYDAY.test(word)) return word;
  const stem = word.replace(/[aeiouy]$/i, '');
  const loose = stem.replace(/(?<=[^aeiouy])(i?)e(?=[bcdklmnprstwz]$)/i, '$1e?');
  const [end, e] = CHANGED.find(([from]) => stem.toLowerCase().endsWith(from)) ?? [];
  const other = end === undefined ? '' : `|${stem.slice(0, -end.length)}${e ?? ''}e`;
  return `(?:${loose}${ENDING}${other})`;
}
/** Each word of a name in every case; whatever is not a letter as it stands. */
const anyCase = (part: string): string =>
  part.replace(/\p{L}+|[^\p{L}]+/gu, (x) => (/^\p{L}/u.test(x) ? declined(x) : escaped(x)));

/** The digits of a phone or another long number, with and without the prefix of the country. */
function digitsOf(value: string): string[] {
  const v = plain(value).trim();
  if (!/^[+\d][\d\s()./-]*$/.test(v)) return [];
  const digits = v.replace(/\D/g, '').replace(/^00(?=\d{9})/, '');
  if (digits.length < 7) return [];
  return digits.length === 11 && digits.startsWith('48') ? [digits, digits.slice(2)] : [digits];
}

/**
 * One value of the person as it may be written: any white space between its words, turned round, with an
 * initial ("J. Nox", "Nox J."), each word of a name from four letters on alone, and names in every case of
 * Polish grammar. A word that also stands in the name of the client or the project does not count alone:
 * it is in every report. A short number counts as a whole text, after `=` and `#`, and after a word for a
 * person or a number. A long number counts with anything short between its digits.
 */
function writtenForms(value: string, names: ReadonlySet<string>): RegExp[] {
  const v = plain(value).trim();
  const long = digitsOf(v).map(
    (d) =>
      new RegExp(`(?<!\\d)(?:(?:00)?48\\D{0,12})?${d.split('').join('\\D{0,12}')}(?!\\d)`, 'u'),
  );
  if (/^\d{1,8}$/.test(v))
    return [
      new RegExp(
        `^${v}$|(?:[=#]\\s*|(?<!\\p{L})(?:klien|osob|numer|nr|id)\\p{L}*\\.?\\s*(?::\\s*)?)${v}(?![\\p{L}\\d])`,
        'iu',
      ),
      ...long,
    ];
  const isName = !v.includes('@') && !/\d/.test(v);
  const asWritten = v.split(/\s+/).map(isName ? anyCase : escaped);
  const forms = [asWritten.join('\\s+')];
  const words = isName ? (v.match(/\p{L}{2,}/gu) ?? []) : [];
  if (words.length > 1) forms.push([...asWritten].reverse().join(',?\\s+'));
  const short = words.slice(0, 6); // each pair: a long line would make thousands of patterns
  for (const a of short)
    for (const b of short)
      if (a !== b) {
        const [initial, name] = [a.slice(0, 1), declined(b)];
        forms.push(
          `${initial}(?:\\.\\s*|\\s+)${name}`,
          `${name},?\\s+${initial}(?:\\.|(?![\\p{L}\\d]))`,
        );
      }
  const alone = (v.includes('@') ? [] : (v.match(/\p{L}{4,}/gu) ?? []))
    .map((w) => (isName ? declined(w) : w))
    .filter((w) => !inNames(w, names));
  return [...[...forms, ...alone].map(whole), ...long];
}

/** Does a word of the client or the project fit, in any case? */
const inNames = (form: string, names: ReadonlySet<string>): boolean => {
  const pattern = whole(form);
  return [...names].some((n) => pattern.test(n));
};
/** A word of the person that is not looked for alone, because the client or the project has it too. */
export const sharesWord = (value: string, names: ReadonlySet<string>): boolean =>
  !value.includes('@') &&
  (plain(value).match(/\p{L}{4,}/gu) ?? []).some((w) => inNames(declined(w), names));

/** Pieces of `text` that may be base64, decoded. Sums and signatures decode to noise. */
const fromBase64 = (text: string): string[] =>
  (text.match(/[A-Za-z0-9+/_-]{8,}={0,2}/g) ?? []).map((t) =>
    Buffer.from(t, 'base64').toString('utf8'),
  );
/** Whole text. In noise "#1" turns up by chance, so a short number is not looked for there. */
const READABLE = /^[^\p{Cc}\uFFFD]*$/u;
const isShort = (value: string): boolean => /^\d{1,8}$/.test(value.trim());

export interface Found {
  /** The field, without the value. */
  at: string;
  /**
   * `person`: one of the values that the caller knows. `unknown`: an e-mail address or a long number of
   * nobody knows whom. `form`: a field of the program holds something that the program does not write.
   */
  why: 'person' | 'unknown' | 'form';
}

/** This value and nothing longer: neither `a.kontakt@sklep.example` nor one more digit. */
const exactly = (value: string): RegExp =>
  new RegExp(`(?<![\\p{L}\\d@._%+-])${escaped(value)}(?![\\p{L}\\d@]|[._-][\\p{L}\\d])`, 'gu');
/** Values that may stand in the file, and which of them were needed. */
export interface Allowed {
  values: readonly string[];
  used: Set<string>;
}

/** The words of the names of a client and a project, as `findPerson` compares them. */
export const wordsOf = (...names: readonly unknown[]): ReadonlySet<string> =>
  new Set(
    names.flatMap((n) =>
      typeof n === 'string'
        ? (plain(n)
            .toLowerCase()
            .match(/\p{L}+/gu) ?? [])
        : [],
    ),
  );

/**
 * The first place with something about a person. `file`: the name under which `MADE` knows it. `names`:
 * words that belong to the client or the project.
 */
export function findPerson(
  file: string,
  value: unknown,
  known: readonly string[],
  names: ReadonlySet<string> = new Set(),
  allowed: Allowed = { values: [], used: new Set() },
): Found | undefined {
  const forms = (values: readonly string[]): RegExp[] =>
    values.flatMap((v) => writtenForms(v, names));
  const all = forms(known);
  const long = forms(known.filter((v) => !isShort(v)));
  const numbers = new Set(known.map((v) => v.trim()).filter((v) => /^\d{3,}$/.test(v)));
  /** Seven digits and more are no coincidence, also where the program counts bytes. */
  const longNumbers = new Set(known.flatMap(digitsOf).map((d) => d.replace(/^0+/, '')));
  const says = (text: string, patterns: readonly RegExp[]): boolean => {
    const simple = plain(text);
    return patterns.some((p) => p.test(simple));
  };
  const isKnown = (text: string): boolean => {
    const open = decoded(text.replace(UNSEEN, ''));
    return says(open, all) || fromBase64(open).some((t) => says(t, READABLE.test(t) ? all : long));
  };
  const personal = (t: string): boolean => looksPersonal(t) || looksPersonal(decoded(t));
  /** The values of the person were looked for before this, so none of hers can be let through. */
  const suspicious = (text: string): boolean => {
    if (!personal(text)) return false;
    let left = text;
    for (const v of allowed.values) {
      const without = left.replace(exactly(v), ' ');
      if (without !== left) allowed.used.add(v);
      left = without;
    }
    return personal(left);
  };
  const check = (text: string, at: string): Found | undefined => {
    if (isKnown(text)) return { at, why: 'person' };
    const form = Object.hasOwn(MADE, at) ? MADE[at] : undefined;
    if (form !== undefined) return form.test(text) ? undefined : { at, why: 'form' };
    const searched =
      at === HINTS ? text.replace(RESUME_CODE, (_, names?: string) => ` x ${names ?? ''} `) : text;
    const seen = searched.replace(UNSEEN, '');
    return suspicious(seen) ? { at, why: 'unknown' } : undefined;
  };
  const walk = (v: unknown, at: string): Found | undefined => {
    if (typeof v === 'string') return check(v, at);
    // A number typed without quotes is still a number of somebody. One or two digits say nothing.
    if (typeof v === 'number') {
      if (longNumbers.has(String(v))) return { at, why: 'person' };
      if (MEASURES.test(at)) return undefined;
      if (numbers.has(String(v))) return { at, why: 'person' };
      return suspicious(String(v)) ? { at, why: 'unknown' } : undefined;
    }
    if (typeof v !== 'object' || v === null) return undefined;
    const list = Array.isArray(v);
    for (const [key, inner] of Object.entries(v)) {
      // The place in a list is not a word that somebody wrote; the name of a field is.
      const found =
        !list && (isKnown(key) || personal(key))
          ? { at: `${at}.(nazwa)`, why: 'person' as const }
          : walk(inner, list ? `${at}[]` : `${at}.${key}`);
      if (found !== undefined) return found;
    }
    return undefined;
  };
  return walk(value, file);
}
