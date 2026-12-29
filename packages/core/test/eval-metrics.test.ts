import { describe, expect, it } from 'vitest';

interface Counts {
  tp: number;
  fp: number;
  fn: number;
  precision: number | null;
  recall: number | null;
  f1: number | null;
}
interface Metrics {
  splitOf: (family: string, salt?: string) => 'tune' | 'heldout';
  score: (results: R[]) => {
    micro: Counts;
    perCategory: Record<string, Counts>;
    scored: number;
    negatives: number;
    falseAlarms: number;
    parseLoss: { count: number; total: number; rate: number | null };
    ambiguous: { total: number; flagged: number; parseLoss: number };
  };
  errorTable: (
    results: R[],
  ) => { errorClass: string; family: string; count: number; ids: string[] }[];
}
// The module is plain ESM without declarations; the path is a variable so tsc does not resolve it.
const metricsPath = '../eval/metrics.mjs';
const { errorTable, score, splitOf } = (await import(metricsPath)) as Metrics;

type R = {
  case: { id: string; family: string; expected: string | null };
  predicted: string | null;
  parsed: boolean;
};
const r = (
  id: string,
  family: string,
  expected: string | null,
  predicted: string | null,
  parsed = true,
): R => ({
  case: { id, family, expected },
  predicted,
  parsed,
});

describe('splitOf', () => {
  it('is deterministic and independent of call order', () => {
    const families = Array.from({ length: 50 }, (_, i) => `family-${i}`);
    const first = families.map((f) => splitOf(f));
    expect(
      [...families]
        .reverse()
        .map((f) => splitOf(f))
        .reverse(),
    ).toEqual(first);
    expect(families.map((f) => splitOf(f, 'stonekeep-pl-v1'))).toEqual(first);
  });

  it('holds out roughly 40% of families and depends on the salt', () => {
    const families = Array.from({ length: 2000 }, (_, i) => `f${i}`);
    const share = families.filter((f) => splitOf(f) === 'heldout').length / families.length;
    expect(share).toBeGreaterThan(0.35);
    expect(share).toBeLessThan(0.45);
    expect(families.some((f) => splitOf(f) !== splitOf(f, 'other-salt'))).toBe(true);
  });

  it('returns one part per family, so a family is never in both', () => {
    expect(['tune', 'heldout']).toContain(splitOf('imie-nazwisko'));
    expect(splitOf('imie-nazwisko')).toBe(splitOf('imie-nazwisko'));
  });
});

describe('score', () => {
  const results: R[] = [
    r('1', 'a', 'contact', 'contact'), // TP contact
    r('2', 'a', 'contact', 'contact'), // TP contact
    r('3', 'b', 'contact', null), // FN contact
    r('4', 'b', 'identity', 'contact'), // FP contact, FN identity
    r('5', 'c', 'identity', 'identity'), // TP identity
    r('6', 'c', null, 'identity'), // FP identity (false alarm)
    r('7', 'd', null, null), // true negative
    r('8', 'e', 'ambiguous', 'contact'), // ambiguous, flagged
    r('9', 'e', 'ambiguous', null), // ambiguous, not flagged
    r('10', 'f', 'contact', null, false), // parse loss
  ];

  // contact:  TP 2, FP 1 (case 4), FN 1 (case 3)  -> P 2/3, R 2/3, F1 = 4/(4+1+1) = 2/3
  // identity: TP 1, FP 1 (case 6), FN 1 (case 4)  -> P 1/2, R 1/2, F1 = 2/(2+1+1) = 1/2
  // micro:    TP 3, FP 2, FN 2                    -> P 3/5, R 3/5, F1 = 6/(6+2+2) = 3/5
  it('computes per-category and micro metrics with wrong category counted on both sides', () => {
    const s = score(results);
    expect(s.perCategory.contact).toMatchObject({ tp: 2, fp: 1, fn: 1 });
    expect(s.perCategory.contact?.precision).toBeCloseTo(2 / 3);
    expect(s.perCategory.contact?.f1).toBeCloseTo(2 / 3);
    expect(s.perCategory.identity).toMatchObject({
      tp: 1,
      fp: 1,
      fn: 1,
      precision: 0.5,
      recall: 0.5,
      f1: 0.5,
    });
    expect(s.micro).toMatchObject({ tp: 3, fp: 2, fn: 2 });
    expect(s.micro.precision).toBeCloseTo(0.6);
    expect(s.micro.recall).toBeCloseTo(0.6);
    expect(s.micro.f1).toBeCloseTo(0.6);
  });

  it('reports ambiguous and parse-loss cases separately', () => {
    const s = score(results);
    expect(s.ambiguous).toEqual({ total: 2, flagged: 1, parseLoss: 0 });
    // 8 non-ambiguous cases (1-7 and 10), one of them lost in parsing; 7 scored.
    expect(s.parseLoss).toEqual({ count: 1, total: 8, rate: 1 / 8 });
    expect(s.scored).toBe(7);
    expect(s.negatives).toBe(2);
    expect(s.falseAlarms).toBe(1);
  });

  it('returns null, not 1, for 0/0', () => {
    const empty = score([]);
    expect(empty.micro).toEqual({ tp: 0, fp: 0, fn: 0, precision: null, recall: null, f1: null });
    expect(empty.parseLoss.rate).toBeNull();
    // Only true negatives: nothing predicted and nothing expected, so P, R and F1 are undefined.
    expect(score([r('1', 'a', null, null)]).micro.precision).toBeNull();
    // One miss only: no predictions, so precision is undefined while recall is 0/1.
    const miss = score([r('1', 'a', 'contact', null)]).micro;
    expect(miss.precision).toBeNull();
    expect(miss.recall).toBe(0);
    expect(miss.f1).toBe(0);
  });
});

describe('errorTable', () => {
  it('groups by class and family, most frequent first, ties by class then family', () => {
    const rows = errorTable([
      r('1', 'b', 'contact', null), // missed, b
      r('2', 'b', 'contact', null), // missed, b
      r('3', 'a', null, 'contact'), // false alarm, a
      r('4', 'a', 'identity', 'contact'), // wrong category, a
      r('5', 'c', 'contact', null, false), // parse loss, c
      r('6', 'c', 'contact', 'contact'), // correct, not an error
      r('7', 'c', 'ambiguous', 'contact'), // ambiguous, not an error
    ]);
    expect(rows.map((x) => [x.errorClass, x.family, x.count])).toEqual([
      ['missed', 'b', 2],
      ['false alarm', 'a', 1],
      ['parse loss', 'c', 1],
      ['wrong category', 'a', 1],
    ]);
    expect(rows[0]?.ids).toEqual(['1', '2']);
  });
});
