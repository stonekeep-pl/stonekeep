import {
  addDays,
  responseDeadline,
  unknownDecisionFields,
  type RequestDecisions,
} from '@stonekeep/core';

/** After a missed month nothing is extended. Somebody still has to do the work, and soon. */
const INTERNAL_DAYS = 30;

/** When a request arrived and whether its period was extended, as the decisions file says for one report. */
export interface RequestDates {
  receivedOn?: string;
  /** Counts only with a reason, and when the person was told within the first month. */
  extension?: { personToldOn: string; reason: string };
  /** What is wrong with these entries, in Polish. */
  problems: string[];
}

export const isDay = (v: unknown): v is string => {
  if (typeof v !== 'string') return false;
  try {
    return addDays(v, 0) === v;
  } catch {
    return false;
  }
};

/** Last day for the answer: one month, or three when the period was extended (art. 12(3)). */
export const lastDay = (receivedOn: string, extended = false): string =>
  responseDeadline(`${receivedOn}T12:00:00Z`, extended ? { extended: true } : {}).deadline;

/** Why this day cannot be the one on which the request arrived. */
export function receiptProblem(
  day: string,
  { today, reportDay }: { today: string; reportDay: string | undefined },
): string | undefined {
  if (day > today) return `dzień wpływu wniosku ${day} jeszcze nie nadszedł`;
  if (reportDay !== undefined && day > reportDay)
    return `dzień wpływu wniosku ${day} jest późniejszy niż raport z wykonania (${reportDay})`;
  return undefined;
}

/** Why the period is not extended by this notice. */
export function noticeProblem(
  personToldOn: string,
  receivedOn: string,
  today: string,
): string | undefined {
  const first = lastDay(receivedOn);
  if (personToldOn >= receivedOn && personToldOn <= first && personToldOn <= today)
    return undefined;
  const rule = `osobę trzeba zawiadomić o przedłużeniu w ciągu pierwszego miesiąca, czyli od ${receivedOn} do ${first}`;
  return personToldOn > today
    ? `dzień zawiadomienia osoby ${personToldOn} jeszcze nie nadszedł; ${rule} (art. 12 ust. 3 RODO)`
    : `${rule}, a podano ${personToldOn} (art. 12 ust. 3 RODO)`;
}

/** Anybody can edit the file, so the rules are checked when it is read and not only when it is written. */
export function datesOf(
  decisions: RequestDecisions,
  report: string | undefined,
  at: { today: string; reportDay: string | undefined },
): RequestDates {
  const own = (list: readonly Record<string, unknown>[]) =>
    list.filter((e) => e['report'] === report && report !== undefined);
  const problems: string[] = [];
  const days = own(decisions.requests).map((r) => r['receivedOn']);
  const good = [...new Set(days.filter(isDay))].sort();
  if (good.length < new Set(days).size) problems.push('dzień wpływu wniosku nie jest datą');
  if (good.length > 1)
    problems.push(
      `w pliku są dwa różne dni wpływu jednego wniosku: ${good.join(', ')}. Liczy się wcześniejszy`,
    );
  const [receivedOn] = good;
  if (receivedOn === undefined) return { problems };
  const wrong = receiptProblem(receivedOn, at);
  if (wrong !== undefined) problems.push(wrong);
  for (const e of own(decisions.extensions)) {
    const { personToldOn, reason } = e;
    if (!isDay(personToldOn) || typeof reason !== 'string' || reason.trim() === '') {
      problems.push(
        'przedłużenie bez powodu albo bez dnia, w którym zawiadomiono osobę, nie liczy się',
      );
      continue;
    }
    const late = noticeProblem(personToldOn, receivedOn, at.today);
    if (late !== undefined) problems.push(`przedłużenie nie liczy się: ${late}`);
    else return { receivedOn, extension: { personToldOn, reason: reason.trim() }, problems };
  }
  return { receivedOn, problems };
}

/** The month is over and nothing extended it: a day for a task is then only an agreement inside the firm. */
export const isMissed = (dates: RequestDates, today: string): boolean =>
  dates.receivedOn !== undefined &&
  dates.extension === undefined &&
  lastDay(dates.receivedOn) < today;

export const missedPl = (receivedOn: string): string =>
  `Termin odpowiedzi minął ${lastDay(receivedOn)} i prawo nie daje już czasu: o przedłużeniu trzeba było zawiadomić osobę wcześniej. ` +
  'Odpowiedz bez zbędnej zwłoki. Dni przy krokach to tylko ustalenia wewnętrzne dla tego, kto je robi, a nie nowy termin dla osoby.';

/** The last day that a manual step may get. */
export const lastDayForStep = (dates: RequestDates, today: string): string =>
  dates.receivedOn === undefined
    ? addDays(today, INTERNAL_DAYS)
    : isMissed(dates, today)
      ? addDays(today, INTERNAL_DAYS)
      : lastDay(dates.receivedOn, dates.extension !== undefined);

/** Days of the tasks that the period does not allow, whoever wrote them. */
export function taskProblems(
  tasks: readonly { name: string; assignedOn?: string; dueOn?: string }[],
  dates: RequestDates,
  today: string,
): string[] {
  return tasks.flatMap(({ name, assignedOn, dueOn }) => {
    if (dueOn === undefined) return [];
    // Without the day of the request: it arrived at the latest when the step was given to somebody.
    const last =
      dates.receivedOn !== undefined
        ? isMissed(dates, today)
          ? addDays(
              assignedOn !== undefined && isDay(assignedOn) ? assignedOn : today,
              INTERNAL_DAYS,
            )
          : lastDay(dates.receivedOn, dates.extension !== undefined)
        : assignedOn !== undefined && isDay(assignedOn)
          ? lastDay(assignedOn, true)
          : undefined;
    return last === undefined || dueOn <= last
      ? []
      : [
          `${name}: ${dueOn} jest po ostatnim możliwym dniu (${last}${dates.receivedOn !== undefined ? `; wniosek wpłynął ${dates.receivedOn}` : ''})`,
        ];
  });
}

/** Goes to every command that reads the decisions file. */
export function unknownFieldsPl(decisions: RequestDecisions): string {
  const unknown = unknownDecisionFields(decisions);
  return unknown.length === 0
    ? ''
    : `Uwaga: tych pól z pliku decyzji program nie zna i ich nie czyta: ${unknown.join(', ')}. Sprawdź pisownię.\n`;
}
