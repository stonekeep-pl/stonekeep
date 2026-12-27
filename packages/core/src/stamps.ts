/**
 * Who may sign an entry of a person and which day it may carry. One place for the commands that keep
 * such entries in a file of the project (`dpia`, `audyt`), so that they answer alike.
 *
 * A role is a word a person typed. Nothing here knows who sits at the keyboard: the rules catch a
 * mistake and a careless edit, and the history of the repository is what shows who wrote.
 */

/**
 * A role as it is compared: compatibility forms folded (full-width letters, ligatures), marks and case
 * dropped, and only letters kept. `I.O.D.`, `I O D` and `ｉｏｄ` are `iod`.
 */
export function roleKey(role: string): string {
  return roleWords(role).join('');
}

/** The words of a role, folded the same way. */
export function roleWords(role: string): string[] {
  return role
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/ł/g, 'l')
    .split(/[^\p{L}]+/u)
    .filter((word) => word !== '');
}

export const sameRole = (a: string, b: string): boolean => {
  const key = roleKey(a);
  return key !== '' && key === roleKey(b);
};

/** Short names of the data protection officer, as a whole role or as one word of it. */
const OFFICER_SHORT = new Set(['iod', 'iodo', 'dpo', 'abi', 'dsb', 'dpd']);
/**
 * Written in full, in any spacing and in any case of the Polish noun: "inspektor ochrony danych",
 * "inspektorka ochrony danych", "zastępca inspektora ochrony danych", "inspektor danych osobowych",
 * "inspektor ds. ochrony danych".
 */
const OFFICER_FULL =
  /inspektor(ka|ki|a|em|owi|ze)?(ds|do|spraw)*(ochrony)?danych|dataprotection(officer|lead)|datenschutzbeauftragt|deleguealaprotectiondesdonnees/;
/** The word alone, with nothing that says of what. */
const INSPECTOR_ALONE = /^(inspektor(ka)?|inspector)$/;

/**
 * Does the role name the data protection officer? Only clear forms count: the short names and the
 * name in full. An inspector of another kind ("inspektor BHP", "inspektor nadzoru") is somebody else,
 * and a sentence that he judged the points about himself would be false.
 */
export function isOfficerRole(role: string): boolean {
  const words = roleWords(role);
  const key = words.join('');
  return (
    OFFICER_SHORT.has(key) ||
    words.some((word) => OFFICER_SHORT.has(word)) ||
    OFFICER_FULL.test(key)
  );
}

/**
 * The role is the bare word "inspektor": perhaps the data protection officer, perhaps not. Nothing is
 * refused for it; the command that takes such a role says what it could not tell.
 */
export const isBareInspector = (role: string): boolean => INSPECTOR_ALONE.test(roleKey(role));

/** The sentence for that case, to be put after the name of the thing the role just did. */
export const BARE_INSPECTOR_PL =
  'rola „inspektor” nie mówi, czego inspektor. Jeśli to inspektor ochrony danych, wpisz „inspektor ochrony danych” albo „IOD”: inspektor ochrony danych doradza i nie decyduje w imieniu administratora (art. 39 ust. 1 RODO) ani nie ocenia własnej pozycji (art. 38 ust. 6 RODO).';

export type DayProblem =
  /** The entry is dated after the day of the command. */
  | 'after-today'
  /** A decision is dated before the newest entry it rests on. */
  | 'before-covered';

/**
 * The day of an entry against the day of the command and against the entries it rests on. Days are
 * `YYYY-MM-DD`, which compare as text. `today` is the day the command runs for: the clock, or the day a
 * person gave for an example or a test; the rule is the same for both.
 */
export function dayProblem(
  day: string,
  today: string | undefined,
  covered: readonly string[] = [],
): DayProblem | undefined {
  if (today !== undefined && day > today) return 'after-today';
  return covered.some((other) => other > day) ? 'before-covered' : undefined;
}

/** The newest of the days, or nothing for none. */
export const newestDay = (days: readonly (string | undefined)[]): string | undefined =>
  days.reduce<string | undefined>(
    (newest, day) => (day !== undefined && (newest === undefined || day > newest) ? day : newest),
    undefined,
  );

/** The problem in Polish, for a message or a line of a check. */
export function dayProblemPl(problem: DayProblem, day: string, other: string): string {
  return problem === 'after-today'
    ? `wpis ma datę ${day}, późniejszą niż dzień polecenia (${other})`
    : `wpis ma datę ${day}, wcześniejszą niż najnowsza odpowiedź, której dotyczy (${other})`;
}
