/** Polish forms of counted nouns, and days as people write them. No `Intl`: the page is the same everywhere. */

/** `1 zmiana`, `2 zmiany`, `5 zmian`, `12 zmian`, `22 zmiany`: the form alone. */
export function form(n: number, one: string, few: string, many: string): string {
  const a = Math.abs(n);
  if (a === 1) return one;
  const unit = a % 10;
  const tens = a % 100;
  return unit >= 2 && unit <= 4 && !(tens >= 12 && tens <= 14) ? few : many;
}

/** The number with its noun. */
export const counted = (n: number, one: string, few: string, many: string): string =>
  `${n} ${form(n, one, few, many)}`;

export const changesPl = (n: number): string => counted(n, 'zmiana', 'zmiany', 'zmian');
export const fieldsPl = (n: number): string => counted(n, 'pole', 'pola', 'pól');
export const daysPl = (n: number): string => counted(n, 'dzień', 'dni', 'dni');
export const thingsPl = (n: number): string => counted(n, 'rzecz', 'rzeczy', 'rzeczy');
/** `w 1 tabeli`, `w 3 tabelach`. */
export const inTablesPl = (n: number): string => `w ${n} ${n === 1 ? 'tabeli' : 'tabelach'}`;
/** `z 1 sprawdzonej zmiany`, `z 9 sprawdzonych zmian`. */
export const ofCheckedPl = (n: number): string =>
  `z ${n} ${n === 1 ? 'sprawdzonej zmiany' : 'sprawdzonych zmian'}`;

const MONTHS =
  'stycznia lutego marca kwietnia maja czerwca lipca sierpnia września października listopada grudnia'.split(
    ' ',
  );
const SHORT = 'sty lut mar kwi maj cze lip sie wrz paź lis gru'.split(' ');

/** `2026-12-14` -> `14 grudnia 2026`. */
export function dayPl(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  const month = MONTHS[Number(m?.[2]) - 1];
  return m && month ? `${Number(m[3])} ${month} ${m[1] ?? ''}` : iso;
}
/** `2026-12` -> `gru`. */
export const monthShort = (month: string): string => SHORT[Number(month.slice(5, 7)) - 1] ?? month;
