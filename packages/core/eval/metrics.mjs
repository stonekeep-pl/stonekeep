// Pure scoring helpers for the synthetic Polish detection corpus. No I/O, no dependencies
// beyond node:crypto. These numbers describe a synthetic corpus, not real-world accuracy.
import { createHash } from 'node:crypto';

/**
 * @typedef {{id: string, family: string, lang?: string, expected: string|null}} EvalCase
 *   `expected` is a category, null (must not be reported) or "ambiguous".
 * @typedef {{case: EvalCase, predicted: string|null, parsed: boolean}} EvalResult
 * @typedef {{tp: number, fp: number, fn: number, precision: number|null, recall: number|null, f1: number|null}} Counts
 */

/** Fixed before any rule tuning; changing it would move families between the parts. */
export const SPLIT_SALT = 'stonekeep-pl-v1';
/** Share of families held out of rule tuning. */
export const HELDOUT_SHARE = 0.4;

/**
 * Deterministic split by family: a family is never in both parts.
 * @param {string} family
 * @param {string} [salt]
 * @returns {'tune'|'heldout'}
 */
export function splitOf(family, salt = SPLIT_SALT) {
  const h = createHash('sha256').update(`${salt}\0${family}`).digest();
  return h.readUInt32BE(0) / 2 ** 32 < HELDOUT_SHARE ? 'heldout' : 'tune';
}

/** @returns {number|null} a/b, or null when b is 0 (0/0 is "not defined", never 1). */
function ratio(a, b) {
  return b === 0 ? null : a / b;
}

/** @returns {Counts} */
function counts(tp, fp, fn) {
  return {
    tp,
    fp,
    fn,
    precision: ratio(tp, tp + fp),
    recall: ratio(tp, tp + fn),
    // F1 = 2TP / (2TP + FP + FN); undefined only when all three are 0.
    f1: ratio(2 * tp, 2 * tp + fp + fn),
  };
}

const isAmbiguous = (r) => r.case.expected === 'ambiguous';

/**
 * Micro and per-category precision/recall/F1.
 * - exact category match: TP for that category
 * - wrong category: FP for the predicted one and FN for the expected one
 * - expected null but reported: FP for the predicted category (a false alarm)
 * - expected category but not reported: FN
 * Ambiguous cases are only counted (how many were flagged); parse losses are counted
 * separately and take no part in precision or recall.
 * @param {EvalResult[]} results
 */
export function score(results) {
  /** @type {Map<string, {tp: number, fp: number, fn: number}>} */
  const cats = new Map();
  const cat = (name) => {
    let c = cats.get(name);
    if (!c) cats.set(name, (c = { tp: 0, fp: 0, fn: 0 }));
    return c;
  };
  let parseLoss = 0;
  let scored = 0;
  let negatives = 0;
  let falseAlarms = 0;
  const amb = { total: 0, flagged: 0, parseLoss: 0 };

  for (const r of results) {
    if (isAmbiguous(r)) {
      amb.total++;
      if (!r.parsed) amb.parseLoss++;
      else if (r.predicted !== null) amb.flagged++;
      continue;
    }
    if (!r.parsed) {
      parseLoss++;
      continue;
    }
    scored++;
    const { expected } = r.case;
    const { predicted } = r;
    if (expected === null) {
      negatives++;
      if (predicted !== null) {
        falseAlarms++;
        cat(predicted).fp++;
      }
    } else if (predicted === expected) {
      cat(expected).tp++;
    } else if (predicted === null) {
      cat(expected).fn++;
    } else {
      cat(predicted).fp++;
      cat(expected).fn++;
    }
  }

  let tp = 0;
  let fp = 0;
  let fn = 0;
  /** @type {Record<string, Counts>} */
  const perCategory = {};
  for (const name of [...cats.keys()].sort()) {
    const c = cats.get(name);
    tp += c.tp;
    fp += c.fp;
    fn += c.fn;
    perCategory[name] = counts(c.tp, c.fp, c.fn);
  }
  const nonAmbiguous = scored + parseLoss;
  return {
    micro: counts(tp, fp, fn),
    perCategory,
    scored,
    negatives,
    falseAlarms,
    parseLoss: { count: parseLoss, total: nonAmbiguous, rate: ratio(parseLoss, nonAmbiguous) },
    ambiguous: amb,
  };
}

/**
 * Classification errors grouped by class and family, most frequent first.
 * Classes: parse loss, missed, false alarm, wrong category. Ties sort by class, then family.
 * @param {EvalResult[]} results
 * @returns {{errorClass: string, family: string, count: number, ids: string[]}[]}
 */
export function errorTable(results) {
  const rows = new Map();
  for (const r of results) {
    if (isAmbiguous(r)) continue;
    let errorClass;
    if (!r.parsed) errorClass = 'parse loss';
    else if (r.case.expected === null) errorClass = r.predicted === null ? null : 'false alarm';
    else if (r.predicted === null) errorClass = 'missed';
    else errorClass = r.predicted === r.case.expected ? null : 'wrong category';
    if (errorClass === null) continue;
    const key = `${errorClass}\0${r.case.family}`;
    let row = rows.get(key);
    if (!row) rows.set(key, (row = { errorClass, family: r.case.family, count: 0, ids: [] }));
    row.count++;
    row.ids.push(r.case.id);
  }
  const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  return [...rows.values()]
    .map((row) => ({ ...row, ids: row.ids.sort(cmp) }))
    .sort(
      (a, b) => b.count - a.count || cmp(a.errorClass, b.errorClass) || cmp(a.family, b.family),
    );
}
