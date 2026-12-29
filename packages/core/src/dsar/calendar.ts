/**
 * Deadline of an answer to a data subject request (GDPR Art. 12(3)).
 *
 * The period is one month, not 30 days, and is counted under Regulation 1182/71, Art. 3: the day of
 * receipt does not count, the period ends on the same date of the next month (or on its last day),
 * and an end on a Saturday, Sunday or public holiday moves to the next working day.
 *
 * Two dates are always returned. `deadline` applies the move; `safeDate` does not. Whoever wants no
 * argument about holidays plans for `safeDate`. Nothing here suspends a period: that needs a person
 * (see `case.ts`). Calendar dates are `YYYY-MM-DD` strings in Polish time.
 *
 * Only Poland is supported: the holidays belong to a country, not to a time zone, and only the
 * Polish list was checked.
 */
import { StonekeepError } from '../errors.js';

export const DSAR_TIME_ZONE = 'Europe/Warsaw';
/** Art. 12(3): one month, and up to two more for complex or numerous requests. */
export const RESPONSE_MONTHS = 1;
export const EXTENSION_MONTHS = 2;

/** Act on days off work, consolidated text Dz.U. 2025 poz. 296, read on 2026-12-15. */
export const HOLIDAYS_CHECKED_UNTIL = 2028;

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
/** Offsets in use end at 14 hours; a larger one is a typing error. */
const INSTANT =
  /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(?:Z|[+-](?:0\d|1[0-3]):[0-5]\d|[+-]14:00)$/;

interface Ymd {
  y: number;
  m: number;
  d: number;
}

const pad = (n: number, width = 2): string => String(n).padStart(width, '0');
const format = ({ y, m, d }: Ymd): string => `${pad(y, 4)}-${pad(m)}-${pad(d)}`;
/** Plain date arithmetic runs in UTC, where every day has 24 hours. */
const utc = ({ y, m, d }: Ymd): Date => new Date(Date.UTC(y, m - 1, d));
const fromUtc = (t: Date): Ymd => ({
  y: t.getUTCFullYear(),
  m: t.getUTCMonth() + 1,
  d: t.getUTCDate(),
});
const lastDayOfMonth = (y: number, m: number): number => new Date(Date.UTC(y, m, 0)).getUTCDate();

function parseDate(date: string): Ymd {
  const m = DATE.exec(date);
  const ymd = { y: Number(m?.[1]), m: Number(m?.[2]), d: Number(m?.[3]) };
  if (!m || format(fromUtc(utc(ymd))) !== date) {
    throw new StonekeepError('CONFIG', `"${date}" is not a calendar date (YYYY-MM-DD)`);
  }
  return ymd;
}

export function addDays(date: string, days: number): string {
  const t = utc(parseDate(date));
  t.setUTCDate(t.getUTCDate() + days);
  return format(fromUtc(t));
}

/** Same date `months` later, or the last day of that month when the date does not exist there. */
export function addMonths(date: string, months: number): string {
  const { y, m, d } = parseDate(date);
  const index = y * 12 + (m - 1) + months;
  const year = Math.floor(index / 12);
  const month = (index % 12) + 1;
  return format({ y: year, m: month, d: Math.min(d, lastDayOfMonth(year, month)) });
}

/** Building a formatter is slow and a case asks for many dates. */
const formatters = new Map<string, Intl.DateTimeFormat>();
function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    formatters.set(timeZone, f);
  }
  return f;
}

/** The calendar date of an instant in a time zone. Accepts only instants with an offset or `Z`. */
export function dateInZone(instant: string, timeZone: string = DSAR_TIME_ZONE): string {
  const day = INSTANT.exec(instant)?.[1];
  const t = new Date(instant);
  if (day === undefined || Number.isNaN(t.getTime())) {
    throw new StonekeepError(
      'CONFIG',
      `"${instant}" is not a date and time with an offset, e.g. 2026-11-08T09:30:00+01:00`,
    );
  }
  // `Date` rolls 30 February over to 2 March; a deadline must not start from a guessed day.
  parseDate(day);
  const parts = formatterFor(timeZone).formatToParts(t);
  const get = (type: string): string => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/** Easter Sunday in the Gregorian calendar (Meeus/Jones/Butcher). */
function easterSunday(year: number): string {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const n = h + l - 7 * m + 114;
  return format({ y: year, m: Math.floor(n / 31), d: (n % 31) + 1 });
}

/**
 * Statutory days off in Poland (Act of 18 January 1951 on days off work). 24 December was added
 * from 2025. Returns date -> Polish name.
 */
export function polishHolidays(year: number): ReadonlyMap<string, string> {
  const easter = easterSunday(year);
  const on = (m: number, d: number): string => format({ y: year, m, d });
  return new Map([
    [on(1, 1), 'Nowy Rok'],
    [on(1, 6), 'Święto Trzech Króli'],
    [easter, 'Wielkanoc'],
    [addDays(easter, 1), 'Poniedziałek Wielkanocny'],
    [on(5, 1), 'Święto Państwowe (1 maja)'],
    [on(5, 3), 'Święto Narodowe Trzeciego Maja'],
    [addDays(easter, 49), 'Zielone Świątki'],
    [addDays(easter, 60), 'Boże Ciało'],
    [on(8, 15), 'Wniebowzięcie Najświętszej Maryi Panny'],
    [on(11, 1), 'Wszystkich Świętych'],
    [on(11, 11), 'Narodowe Święto Niepodległości'],
    ...(year >= 2025 ? ([[on(12, 24), 'Wigilia Bożego Narodzenia']] as const) : []),
    [on(12, 25), 'pierwszy dzień Bożego Narodzenia'],
    [on(12, 26), 'drugi dzień Bożego Narodzenia'],
  ]);
}

export type NonWorkingReason = 'saturday' | 'sunday' | 'public_holiday';

export function nonWorkingReason(date: string): NonWorkingReason | undefined {
  const ymd = parseDate(date);
  if (polishHolidays(ymd.y).has(date)) return 'public_holiday';
  const day = utc(ymd).getUTCDay();
  return day === 6 ? 'saturday' : day === 0 ? 'sunday' : undefined;
}

export interface SkippedDay {
  date: string;
  reason: NonWorkingReason;
}

/** Points where the calculation follows one reading of the law and a person should agree with it. */
export type DeadlineReview =
  /** The last day moved over a weekend or holiday. `safeDate` avoids the question. */
  | 'moved_to_working_day'
  /** The start date does not exist in the last month, so the month's last day was used. */
  | 'month_end'
  /** Extension: counted from receipt, not from the end of the first period. */
  | 'extension_from_receipt'
  /** Received close to midnight: the date depends on the time zone and on proof of receipt. */
  | 'received_near_midnight'
  /** The list of holidays was checked against the statute only up to `HOLIDAYS_CHECKED_UNTIL`. */
  | 'holidays_not_checked';

export interface ResponseDeadline {
  receivedOn: string;
  months: number;
  /** End of the period before any move to a working day. Meeting it is always in time. */
  safeDate: string;
  /** Last working day not after `safeDate`: the day to aim for. */
  recommendedDate: string;
  /** Last day of the period under Regulation 1182/71, Art. 3(4). The day ends at midnight. */
  deadline: string;
  skipped: SkippedDay[];
  review: DeadlineReview[];
  /** Provisions the calculation follows. */
  basis: readonly string[];
}

const BASIS = [
  'RODO art. 12 ust. 3',
  'Rozporządzenie (EWG, Euratom) nr 1182/71, art. 3 ust. 1, ust. 2 lit. c) i ust. 4',
] as const;

/** Move a date to the next working day when it falls on a weekend or a public holiday. */
export function nextWorkingDay(date: string): string {
  let d = date;
  while (nonWorkingReason(d) !== undefined) d = addDays(d, 1);
  return d;
}

/**
 * Deadline for a request received at `receivedAt`. With `extended` it is the longest date allowed
 * after a reasoned extension, which the person must be told about before the first deadline.
 */
export function responseDeadline(
  receivedAt: string,
  options: { extended?: boolean; timeZone?: typeof DSAR_TIME_ZONE } = {},
): ResponseDeadline {
  const timeZone = options.timeZone ?? DSAR_TIME_ZONE;
  if ((timeZone as string) !== DSAR_TIME_ZONE) {
    throw new StonekeepError(
      'CONFIG',
      `Only ${DSAR_TIME_ZONE} is supported: public holidays of other countries were not checked`,
    );
  }
  const receivedOn = dateInZone(receivedAt, timeZone);
  const extended = options.extended === true;
  const months = RESPONSE_MONTHS + (extended ? EXTENSION_MONTHS : 0);
  const safeDate = addMonths(receivedOn, months);

  const skipped: SkippedDay[] = [];
  let deadline = safeDate;
  for (;;) {
    const reason = nonWorkingReason(deadline);
    if (reason === undefined) break;
    skipped.push({ date: deadline, reason });
    deadline = addDays(deadline, 1);
  }

  let recommendedDate = safeDate;
  while (nonWorkingReason(recommendedDate) !== undefined)
    recommendedDate = addDays(recommendedDate, -1);

  const shifted = (minutes: number): string =>
    dateInZone(new Date(Date.parse(receivedAt) + minutes * 60_000).toISOString(), timeZone);
  const review: DeadlineReview[] = [];
  if (skipped.length > 0) review.push('moved_to_working_day');
  if (parseDate(safeDate).d !== parseDate(receivedOn).d) review.push('month_end');
  if (extended) review.push('extension_from_receipt');
  if (shifted(-60) !== receivedOn || shifted(60) !== receivedOn)
    review.push('received_near_midnight');
  if (parseDate(deadline).y > HOLIDAYS_CHECKED_UNTIL) review.push('holidays_not_checked');
  return {
    receivedOn,
    months,
    safeDate,
    recommendedDate,
    deadline,
    skipped,
    review,
    basis: BASIS,
  };
}

/** Whole days from `today` to `date`; negative once the date has passed. */
export function daysUntil(date: string, today: string): number {
  return Math.round(
    (utc(parseDate(date)).getTime() - utc(parseDate(today)).getTime()) / 86_400_000,
  );
}
