/**
 * Which edits leave everything else as it is. The analysis after the edit sees where fields arrive; it
 * does not see that a condition turned round or that a helper is called with other things as well. These
 * rules look at the ways that were followed and refuse such edits beforehand.
 */
import type { Escape, RawFinding } from './engine.js';
import { candidates, crosses, type Edit } from './fix.js';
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

export class EditRules {
  findings: readonly { id: string; raw: RawFinding }[] = [];
  private readonly isPure: (name: string) => boolean;
  private readonly byFile = new Map<string, Fn[]>();

  constructor(private readonly known: Known) {
    this.isPure = pureNames(known.program);
    for (const fn of known.program.fns.values()) {
      if (fn.module === true) continue;
      const list = this.byFile.get(fn.file);
      if (list) list.push(fn);
      else this.byFile.set(fn.file, [fn]);
    }
  }

  candidates(raw: RawFinding): Edit[] {
    return candidates(raw, (file) => this.known.texts.get(file), this.isPure);
  }

  /** Edits for this path that change nothing else, the least intrusive first. */
  safe(raw: RawFinding, id: string): Edit[] {
    return this.candidates(raw).filter((e) => this.obstacles(e, raw, id).length === 0);
  }

  obstacles(e: Edit, raw: RawFinding, id: string): Obstacle[] {
    const out = new Map<string, Obstacle>();
    const add = (why: Obstacle['why'], title: string, pos: Pos): void => {
      const o = out.get(`${why}|${title}`) ?? { why, title, places: [] };
      const at = place(pos);
      if (!o.places.some((p) => p.file === at.file && p.line === at.line)) o.places.push(at);
      out.set(`${why}|${title}`, o);
    };
    const nameOf = ({ taint }: Escape | RawFinding): string =>
      `${taint.field.entity}.${taint.field.field}`;
    for (const x of this.findings)
      if (x.id !== id && crosses(e, x.raw)) {
        const { kind, recipient, pos } = x.raw.sink;
        add('other', `${nameOf(x.raw)} -> ${kind}:${recipient.name}`, pos);
      }
    for (const x of this.known.escapes) if (crosses(e, x)) add('other', nameOf(x), x.pos);
    for (const x of this.known.tests) if (crosses(e, x)) add('test', '', x.pos);
    const inside = new Map(this.around(e.at).map((fn) => [fn.id, fn]));
    const { field } = raw.taint;
    for (const s of raw.taint.steps) {
      // the value itself came in as a parameter, so here stands whatever a caller gives
      const fn = s.to === undefined || s.isHolder === true ? undefined : inside.get(s.to);
      if (!fn) continue;
      const key = `${field.entity}\u0000${field.field}`;
      for (const call of this.known.callsOf(fn.id, s.param, key))
        if (!call.gives) add('callers', fn.name, call.pos);
    }
    return [...out.values()];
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
  private around(at: Pos): Fn[] {
    return (this.byFile.get(at.file) ?? [])
      .filter((fn) => fn.pos.start <= at.start && fn.pos.end >= at.end)
      .sort((a, b) => a.pos.end - a.pos.start - (b.pos.end - b.pos.start));
  }
}
