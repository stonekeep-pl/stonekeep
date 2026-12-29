/**
 * Words of a field name. The rules compare concepts, not spellings: `nrTelKlienta`, `telefon_nr`,
 * `PHONENUMBER` and `numery_telefonow` all hold the words "number" and "phone". The vocabulary is
 * the section `words` of the rules file; nothing here knows a single name.
 */
import { normalizeName } from './normalize.js';

/** Endings of Polish nouns and adjectives. `telefon~` covers telefonu, telefony, telefonow, ... */
const ENDINGS = new Set(
  (
    ' a u y i e o ow em om ami ach owi ie iem ia ii iu iom iami iach ej ego emu ym im ych ich ymi imi ' +
    'ni nia nie niu'
  ).split(' '),
);
/** The last consonant of a stem changes when a word for people gets its plural: `zawodnicy`. */
const PLURALS = [
  ['cy', 'k'],
  ['scy', 'sk'],
  ['ci', 't'],
  ['sci', 'st'],
  ['rzy', 'r'],
  ['dzy', 'g'],
  ['dzi', 'd'],
  ['si', 's'],
] as const;
const MIN_STEM = 3;
/** A longer name is no name that a person wrote; it is not read as words. */
const MAX_NAME = 200;
/** Shorter parts of a run-together name (`nrtel`) must be listed in the vocabulary as they are. */
const MIN_RUN = 6;
const MAX_PARTS = 5;
/** `przeciwwsk` stands for one known word only; shorter cuts are left alone. */
const MIN_PREFIX = 5;
/** Four letters (`diag`, `pacj`) are enough only for the beginning of a long Polish stem. */
const MIN_STEM_PREFIX = 4;
const LONG_STEM = 7;
/** One typing error is forgiven in words of this length. */
const MIN_TYPO = 7;
/** Two neighbouring letters swapped are recognised earlier (`emial`). */
const MIN_SWAP = 5;
/** `strImie`, `txtEmail`: the type in front of a camelCase name (Hungarian notation). */
const TYPE_PREFIX =
  /^_*(?:str|txt|sz|vc|nvc|fld|lbl|obj|int|lng|bln|dbl|cur|var|col|chr|[bcdfilmns])(?=[A-Z][a-z]{2})/;

const DOER = /^[a-z]{3,}(?:[aiu]j?acego|[aiu]j?acych|[aiu]j?acemu|biorc(?:a|y|e|ow|om|ami|ach))$/;

/** One letter added, left out or swapped. Not changed: that turns "proration" into "probation". */
function oneEditApart(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  const x = a.slice(i);
  const y = b.slice(i);
  if (x.length === 0 || y.length === 0) return false; // another ending is not a typing error
  return (
    x.slice(1) === y ||
    x === y.slice(1) ||
    (x.length > 1 && x[0] === y[1] && x[1] === y[0] && x.slice(2) === y.slice(2))
  );
}

export interface NameWord {
  text: string;
  /** Concepts and roles (`@person.pl`) of the word. Empty: the vocabulary does not know it. */
  concepts: readonly string[];
}

export interface Vocabulary {
  /** Concepts of one lowercase ASCII word. */
  lookup(word: string): readonly string[];
  /** `guess: false` takes listed words only, without cut or misspelled ones. */
  words(name: string, options?: { guess?: boolean }): readonly NameWord[];
}

/** `forms` maps a concept to its spellings, separated by spaces; `stem~` takes Polish endings. */
export function compileVocabulary(forms: Readonly<Record<string, string>>): Vocabulary {
  const exact = new Map<string, string[]>();
  const stems = new Map<string, string[]>();
  for (const [concept, list] of Object.entries(forms)) {
    for (const form of list.split(/\s+/).filter((f) => f.length > 0)) {
      const isStem = form.endsWith('~');
      const key = isStem ? form.slice(0, -1) : form;
      const into = isStem ? stems : exact;
      into.set(key, [...(into.get(key) ?? []), concept]);
    }
  }

  const listed = (word: string): readonly string[] => {
    const whole = exact.get(word) ?? [];
    for (let n = word.length; n >= MIN_STEM; n--) {
      const concepts = stems.get(word.slice(0, n));
      if (concepts && ENDINGS.has(word.slice(n))) return [...new Set([...whole, ...concepts])];
    }
    if (whole.length > 0) return whole;
    for (const [ending, before] of PLURALS) {
      const concepts = word.endsWith(ending)
        ? stems.get(word.slice(0, -ending.length) + before)
        : undefined;
      if (concepts) return concepts;
    }
    // an English plural nobody listed: `cardholders`
    const singular =
      word.length >= MIN_RUN && word.endsWith('s') ? exact.get(word.slice(0, -1)) : [];
    if (singular && singular.length > 0) return singular;
    // `zglaszajacego`, `kredytobiorcy`: Polish makes a word for the person who does it
    return DOER.test(word) ? ['@person.pl'] : [];
  };
  /** All spellings by their first letter, for the guesses below. */
  const byLetter = new Map<string, [spelling: string, concepts: string[]][]>();
  for (const entry of [...exact, ...stems]) {
    const letter = entry[0].charAt(0);
    byLetter.set(letter, [...(byLetter.get(letter) ?? []), entry]);
  }
  /** The concepts of all candidates, if they agree; a word that could be two things stays unknown. */
  const agreed = (candidates: readonly (readonly string[])[]): readonly string[] => {
    const [first] = candidates;
    return first && candidates.every((c) => c.join() === first.join()) ? first : [];
  };
  const guessed = (word: string): readonly string[] => {
    if (!/^[a-z]+$/.test(word)) return [];
    if (word.length >= MIN_STEM_PREFIX) {
      const longer = (byLetter.get(word.charAt(0)) ?? []).filter(
        ([s]) => s.length >= word.length + 2 && s.startsWith(word),
      );
      const enough =
        word.length >= MIN_PREFIX || longer.every(([s]) => s.length >= LONG_STEM && stems.has(s));
      if (longer.length > 0) return enough ? agreed(longer.map(([, c]) => c)) : [];
    }
    if (word.length < MIN_SWAP) return [];
    for (let i = 0; i + 1 < word.length; i++) {
      const swapped = word.slice(0, i) + word.charAt(i + 1) + word.charAt(i) + word.slice(i + 2);
      const found = swapped === word ? [] : listed(swapped);
      if (found.length > 0) return found;
    }
    if (word.length < MIN_TYPO) return [];
    const near: (readonly string[])[] = [];
    for (const [s, c] of exact)
      if (s.length >= MIN_TYPO && s[0] === word[0] && oneEditApart(word, s)) near.push(c);
    for (const [s, c] of stems) {
      if (s.length < MIN_TYPO - 1 || s[0] !== word[0]) continue;
      for (const n of [s.length, s.length - 1, s.length + 1])
        if (ENDINGS.has(word.slice(n)) && oneEditApart(word.slice(0, n), s)) {
          near.push(c);
          break;
        }
    }
    return agreed(near);
  };

  const cache = new Map<string, readonly string[]>();
  const lookup = (word: string): readonly string[] => {
    let found = cache.get(word);
    if (!found) {
      found = listed(word);
      if (found.length === 0) found = guessed(word);
      cache.set(word, found);
    }
    return found;
  };

  /** `numertelefonu` -> numer, telefonu. Only when known words cover all of it. */
  const splitRun = (run: string): string[] | undefined => {
    if (run.length < MIN_RUN || run.length > 60) return undefined;
    const best: (string[] | undefined)[] = [[]];
    for (let end = 1; end <= run.length; end++) {
      for (let start = 0; start < end; start++) {
        const before = best[start];
        if (!before || before.length >= MAX_PARTS) continue;
        const part = run.slice(start, end);
        // a one-letter word or a guessed ending inside a run would cut ordinary words to pieces
        const joins = part === 'i' && start > 0 && end < run.length; // imieinazwisko
        if (!joins && listed(part).every((c) => c === '@filler')) continue;
        if (!joins && (part.length < 2 || (part.length <= 3 && !exact.has(part)))) continue;
        const current = best[end];
        if (!current || before.length + 1 < current.length) best[end] = [...before, part];
      }
    }
    return best[run.length];
  };

  const tokenize = (normalized: string, guess: boolean): NameWord[] => {
    const toWord = (text: string): NameWord => ({
      text,
      concepts: guess ? lookup(text) : listed(text),
    });
    return normalized
      .split('_')
      .filter((part) => part.length > 0)
      .flatMap((part) => {
        if (listed(part).length > 0) return [toWord(part)];
        // `adres2`, `telefon1`: the digit is an index, unless the vocabulary lists the whole (`l4`)
        return (part.match(/[a-z]+|[0-9]+/g) ?? []).flatMap((chunk) =>
          listed(chunk).length > 0 ? [toWord(chunk)] : (splitRun(chunk) ?? [chunk]).map(toWord),
        );
      });
  };
  const known = (words: readonly NameWord[]): number =>
    words.reduce((n, w) => n + (w.concepts.length > 0 ? w.text.length : 0), 0);

  const read = (written: string, guess: boolean): readonly NameWord[] => {
    if (written.length > MAX_NAME) return [];
    const name = written.replace(TYPE_PREFIX, '');
    const usual = tokenize(normalizeName(name), guess);
    // `IPAddress` ends the abbreviation before the last capital, `PESELklienta` after it.
    if (!/[A-Z]{2}[a-z]/.test(name)) return usual;
    const other = tokenize(normalizeName(name.replace(/([A-Z]{2,})([a-z])/g, '$1_$2')), guess);
    return known(other) > known(usual) ? other : usual;
  };
  // a schema asks for the same names and tables again and again
  const seen = new Map<string, readonly NameWord[]>();
  return {
    lookup,
    words(written, { guess = true } = {}) {
      const key = `${guess ? '+' : '-'}${written}`;
      const words = seen.get(key) ?? read(written, guess);
      seen.set(key, words);
      return words;
    },
  };
}
