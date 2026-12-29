/**
 * Which edits leave everything else as it is. The analysis after the edit sees where fields arrive; it
 * does not see that a condition turned round or that a helper is called with other things as well. These
 * rules look at the ways that were followed and refuse such edits beforehand.
 */
import type { Escape, RawFinding } from './engine.js';
import { candidates, crosses, placesOf, type Edit } from './fix.js';
import type { Fn, Pos, Program } from './ir.js';
import { pureNames } from './pure.js';
import type { PathLocation } from './report.js';

export interface Obstacle {
  /**
   * `other`: another path goes through the same place. `test`: a condition, a length or a count depends
   * on the value. `callers`: the function is also called with something else.
   */
  why: 'other' | 'test' | 'callers';
  /** Field and recipient, or the name of the function; empty for `test`. */
  title: string;
  places: PathLocation[];
}

export interface UsedBy {
  /** Name of the function that is changed. */
  name: string;
  places: PathLocation[];
}

interface Known {
  program: Program;
  texts: ReadonlyMap<string, string>;
  escapes: readonly Escape[];
  tests: readonly Escape[];
  callsOf: (fn: string, param?: number, field?: string) => { pos: Pos; gives: boolean }[];
}

const place = (p: Pos): PathLocation => ({ file: p.file, line: p.line, column: p.column });

type Way = RawFinding | Escape;

/** Paths by the places they go through, so that an edit is compared only with those that come near it. */
class Ways<T> {
  private readonly byFile = new Map<string, { start: number; end: number; index: number }[]>();

  constructor(
    private readonly items: readonly T[],
    wayOf: (item: T) => Way,
  ) {
    items.forEach((item, index) => {
      const seen = new Set<string>();
      for (const { file, start, end } of placesOf(wayOf(item))) {
        const key = `${file}|${start}|${end}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const list = this.byFile.get(file);
        if (list) list.push({ start, end, index });
        else this.byFile.set(file, [{ start, end, index }]);
      }
    });
    for (const list of this.byFile.values()) list.sort((a, b) => a.start - b.start);
  }

  /** In the order they came in: through a place inside this one, or `isSame`, through this very place. */
  through(at: Pos, isSame: boolean): T[] {
    const list = this.byFile.get(at.file) ?? [];
    const found = new Set<number>();
    for (let i = firstFrom(list, at.start); i < list.length; i++) {
      const p = list[i];
      if (!p || p.start > (isSame ? at.start : at.end)) break;
      if (isSame ? p.end === at.end : p.end <= at.end) found.add(p.index);
    }
    return [...found].sort((a, b) => a - b).flatMap((i) => this.items[i] ?? []);
  }
}

/** The first place in the sorted list that starts here or later. */
function firstFrom(list: readonly { start: number }[], start: number): number {
  let [low, high] = [0, list.length];
  while (low < high) {
    const mid = (low + high) >> 1;
    if ((list[mid]?.start ?? 0) < start) low = mid + 1;
    else high = mid;
  }
  return low;
}

const keyOf = ({ at, key }: Edit): string =>
  `${at.file}|${at.start}|${at.end}|${key === undefined ? '' : `=${key}`}`;

/** `upTo`: the last end of this function and of all that start before it. */
interface Around {
  fn: Fn;
  start: number;
  upTo: number;
}

type Call = ReturnType<Known['callsOf']>[number];
interface Found {
  id: string;
  raw: RawFinding;
}

export class EditRules {
  private all: Ways<Found> | undefined;
  private readonly escapes: Ways<Escape>;
  private readonly tests: Ways<Escape>;
  /** One helper is reached by thousands of paths, and the edit in it is one and the same. */
  private readonly kept = {
    others: new Map<string, readonly Found[]>(),
    stopped: new Map<string, boolean>(),
    calls: new Map<string, readonly Call[]>(),
    around: new Map<string, readonly Fn[]>(),
  };
  private readonly isPure: (name: string) => boolean;
  private readonly byFile = new Map<string, Around[]>();

  constructor(private readonly known: Known) {
    this.isPure = pureNames(known.program);
    this.escapes = new Ways(known.escapes, (x) => x);
    this.tests = new Ways(known.tests, (x) => x);
    for (const fn of known.program.fns.values()) {
      if (fn.module === true) continue;
      const list = this.byFile.get(fn.file) ?? [];
      list.push({ fn, start: fn.pos.start, upTo: 0 });
      this.byFile.set(fn.file, list);
    }
    for (const list of this.byFile.values()) {
      list.sort((a, b) => a.start - b.start);
      let end = 0;
      for (const x of list) x.upTo = end = Math.max(end, x.fn.pos.end);
    }
  }

  set findings(all: readonly Found[]) {
    this.all = new Ways(all, (x) => x.raw);
    this.kept.others.clear();
    this.kept.stopped.clear();
  }

  candidates(raw: RawFinding): Edit[] {
    return candidates(raw, (file) => this.known.texts.get(file), this.isPure);
  }

  /** Edits for this path that change nothing else, the least intrusive first. */
  safe(raw: RawFinding, id: string): Edit[] {
    return this.candidates(raw).filter((e) => this.isFree(e, raw, id));
  }

  /** Is there an edit of this kind at all? */
  isFixable(raw: RawFinding, id: string): boolean {
    return this.candidates(raw).some((e) => this.isFree(e, raw, id));
  }

  /** The same as no `obstacles`, without a list of them. */
  private isFree(e: Edit, raw: RawFinding, id: string): boolean {
    const key = `${id}|${keyOf(e)}`;
    const isStopped = kept(
      this.kept.stopped,
      key,
      () =>
        this.others(e).some((x) => x.id !== id) ||
        [this.escapes, this.tests].some((x) => crossing(x, e).length > 0),
    );
    return !isStopped && this.givenOther(e, raw).next().done === true;
  }

  obstacles(e: Edit, raw: RawFinding, id: string): Obstacle[] {
    const out = new Map<string, Obstacle & { lines: Set<string> }>();
    const add = (why: Obstacle['why'], title: string, pos: Pos): void => {
      const o = out.get(`${why}|${title}`) ?? { why, title, places: [], lines: new Set<string>() };
      const line = `${pos.file}|${pos.line}`;
      if (!o.lines.has(line)) o.places.push(place(pos));
      o.lines.add(line);
      out.set(`${why}|${title}`, o);
    };
    const nameOf = ({ taint }: Way): string => `${taint.field.entity}.${taint.field.field}`;
    for (const x of this.others(e)) {
      if (x.id === id) continue;
      const { kind, recipient, pos } = x.raw.sink;
      add('other', `${nameOf(x.raw)} -> ${kind}:${recipient.name}`, pos);
    }
    for (const x of crossing(this.escapes, e)) add('other', nameOf(x), x.pos);
    for (const x of crossing(this.tests, e)) add('test', '', x.pos);
    for (const { fn, pos } of this.givenOther(e, raw)) add('callers', fn.name, pos);
    return [...out.values()].map(({ why, title, places }) => ({ why, title, places }));
  }

  private others(e: Edit): readonly Found[] {
    return kept(this.kept.others, keyOf(e), () =>
      this.all ? this.all.through(e.at, e.key !== undefined).filter((x) => crosses(e, x.raw)) : [],
    );
  }

  /** The value itself came in as a parameter, so here stands whatever a caller gives. */
  private *givenOther(e: Edit, raw: RawFinding): Generator<{ fn: Fn; pos: Pos }> {
    const inside = new Map(this.around(e.at).map((fn) => [fn.id, fn]));
    const { field } = raw.taint;
    for (const s of raw.taint.steps) {
      const fn = s.to === undefined || s.isHolder === true ? undefined : inside.get(s.to);
      if (!fn) continue;
      const key = `${field.entity}\u0000${field.field}`;
      const calls = kept(this.kept.calls, `${fn.id}|${s.param ?? ''}|${key}`, () =>
        this.known.callsOf(fn.id, s.param, key).filter((call) => !call.gives),
      );
      for (const { pos } of calls) yield { fn, pos };
    }
  }

  /** The function that an edit changes, when more than one place calls it. */
  usedBy(e: Edit): UsedBy | undefined {
    const [fn] = this.around(e.at);
    const calls = fn ? this.known.callsOf(fn.id) : [];
    return fn && calls.length > 1
      ? { name: fn.name, places: calls.map((c) => place(c.pos)) }
      : undefined;
  }

  /** Functions around a place, the innermost first. */
  private around(at: Pos): readonly Fn[] {
    return kept(this.kept.around, `${at.file}|${at.start}|${at.end}`, () => {
      const list = this.byFile.get(at.file) ?? [];
      const out: Fn[] = [];
      for (let i = firstFrom(list, at.start + 1) - 1; i >= 0; i--) {
        const x = list[i];
        if (!x || x.upTo < at.end) break;
        if (x.fn.pos.end >= at.end) out.unshift(x.fn);
      }
      return out.sort((a, b) => a.pos.end - a.pos.start - (b.pos.end - b.pos.start));
    });
  }
}

const crossing = (ways: Ways<Escape>, e: Edit): Escape[] =>
  ways.through(e.at, e.key !== undefined).filter((x) => crosses(e, x));

function kept<T>(all: Map<string, T>, key: string, make: () => T): T {
  const old = all.get(key);
  if (old !== undefined) return old;
  const value = make();
  all.set(key, value);
  return value;
}
