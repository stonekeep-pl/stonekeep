/**
 * A limit of time for work that the files of a project decide about. The work asks `tick` in its loops, so
 * it really stops, in the middle of a file too. Only for work without `await`: there is one limit at a time.
 */
export class TimeUp extends Error {}

let until = Infinity;
let asked = 0;

export function withinTime<T>(ms: number, work: () => T): T {
  const before = until;
  until = Math.min(before, Date.now() + ms);
  try {
    return work();
  } finally {
    until = before;
  }
}

/** The clock is looked at once in many calls. */
export function tick(): void {
  if (++asked % 64 === 0 && Date.now() > until) throw new TimeUp();
}
