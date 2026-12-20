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
  plan: exact('plan\\d{1,2}-[0-9a-z]{1,8}-[0-9a-f]{32}-[0-9a-f]{24}'),
  instant: exact('20\\d\\d-\\d\\d-\\d\\dT\\d\\d:\\d\\d:\\d\\d(?:\\.\\d{1,3})?Z'),
  version: exact('\\d{1,4}\\.\\d{1,4}\\.\\d{1,4}(?:-[a-z]{1,10}(?:\\.\\d{1,4})?)?'),
} as const;

/** File and field, with `[]` for a place in a list. Only what the program itself fills. */
export const MADE: Readonly<Record<string, RegExp>> = {
  'raport.json.id': FORMS.run,
  'raport.json.startedAt': FORMS.instant,
  'raport.json.finishedAt': FORMS.instant,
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

/** Without Polish marks and compatibility forms: `Faliński` and `Falinski` are one name. */
const plain = (text: string): string =>
  text.normalize('NFKD').replace(/\p{M}/gu, '').replace(/ł/g, 'l').replace(/Ł/g, 'L');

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

/**
 * One value of the person as it may be written: any white space between its words, turned round, with an
 * initial ("J. Nox", "Nox J."), and each word of a name from four letters on alone. A word that also
 * stands in the name of the client or the project does not count alone: it is in every report. A short
 * number counts as a whole text, after `=` and `#`, and after a word for a person or a number.
 */
function writtenForms(value: string, names: ReadonlySet<string>): RegExp[] {
  const v = plain(value).trim();
  if (/^\d{1,8}$/.test(v))
    return [
      new RegExp(
        `^${v}$|(?:[=#]\\s*|(?<!\\p{L})(?:klien|osob|numer|nr|id)\\p{L}*\\.?\\s*(?::\\s*)?)${v}(?![\\p{L}\\d])`,
        'iu',
      ),
    ];
  const asWritten = v.split(/\s+/).map(escaped);
  const forms = [asWritten.join('\\s+')];
  const words = v.includes('@') || /\d/.test(v) ? [] : (v.match(/\p{L}{2,}/gu) ?? []);
  if (words.length > 1) forms.push([...asWritten].reverse().join(',?\\s+'));
  const short = words.slice(0, 6); // each pair: a long line would make thousands of patterns
  for (const a of short)
    for (const b of short)
      if (a !== b) {
        const initial = a.slice(0, 1);
        forms.push(`${initial}(?:\\.\\s*|\\s+)${b}`, `${b},?\\s+${initial}(?:\\.|(?![\\p{L}\\d]))`);
      }
  const alone = (v.includes('@') ? [] : (v.match(/\p{L}{4,}/gu) ?? [])).filter(
    (w) => !names.has(w.toLowerCase()),
  );
  return [...forms, ...alone].map(whole);
}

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
  /** `form`: a field of the program holds something that the program does not write. */
  why: 'person' | 'form';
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
): Found | undefined {
  const forms = (values: readonly string[]): RegExp[] =>
    values.flatMap((v) => writtenForms(v, names));
  const all = forms(known);
  const long = forms(known.filter((v) => !isShort(v)));
  const numbers = new Set(known.map((v) => v.trim()).filter((v) => /^\d{3,}$/.test(v)));
  const says = (text: string, patterns: readonly RegExp[]): boolean => {
    const simple = plain(text);
    return patterns.some((p) => p.test(simple));
  };
  const isKnown = (text: string): boolean => {
    const open = decoded(text);
    return says(open, all) || fromBase64(open).some((t) => says(t, READABLE.test(t) ? all : long));
  };
  const check = (text: string, at: string): Found | undefined => {
    if (isKnown(text)) return { at, why: 'person' };
    const form = Object.hasOwn(MADE, at) ? MADE[at] : undefined;
    if (form !== undefined) return form.test(text) ? undefined : { at, why: 'form' };
    const searched =
      at === HINTS ? text.replace(RESUME_CODE, (_, names?: string) => ` x ${names ?? ''} `) : text;
    return looksPersonal(searched) || looksPersonal(decoded(searched))
      ? { at, why: 'person' }
      : undefined;
  };
  const walk = (v: unknown, at: string): Found | undefined => {
    if (typeof v === 'string') return check(v, at);
    // A number typed without quotes is still a number of somebody. One or two digits say nothing.
    if (typeof v === 'number') {
      const personal = numbers.has(String(v)) || looksPersonal(String(v));
      return personal && !MEASURES.test(at) ? { at, why: 'person' } : undefined;
    }
    if (typeof v !== 'object' || v === null) return undefined;
    const list = Array.isArray(v);
    for (const [key, inner] of Object.entries(v)) {
      // The place in a list is not a word that somebody wrote; the name of a field is.
      const found =
        !list && (isKnown(key) || looksPersonal(decoded(key)))
          ? { at: `${at}.(nazwa)`, why: 'person' as const }
          : walk(inner, list ? `${at}[]` : `${at}.${key}`);
      if (found !== undefined) return found;
    }
    return undefined;
  };
  return walk(value, file);
}
