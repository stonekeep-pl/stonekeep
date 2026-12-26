/**
 * The fingerprint a closing is given on. It is no signature: it shows that the file was changed beside
 * the program, not who changed it. The history of the repository is what shows who wrote.
 *
 * Format 2 of the file takes in who closed and when, and the day of the next audit: a hand that moves
 * the closing to another role or day, or the next audit to a later one, is seen. Format 1 did not, and
 * its formula is kept only to tell whether a closing of an old file held when the file is read.
 */
import { createHash } from 'node:crypto';
import { compareStrings } from '../text.js';
import type { AuditFile } from './file.js';

const hash12 = (value: unknown): string =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 12);

export const sortedEntries = <T>(record: Readonly<Record<string, T>>): [string, T][] =>
  Object.entries(record).sort(([a], [b]) => compareStrings(a, b));

type Content = Pick<AuditFile, 'own' | 'previous' | 'controls' | 'findings'>;

const content = (file: Content): unknown[] => [
  sortedEntries(file.own).map(([id, o]) => [id, o.question, o.why, o.source, o.by, o.on]),
  file.previous === undefined
    ? null
    : [file.previous.by, file.previous.on, sortedEntries(file.previous.results)],
  sortedEntries(file.controls).map(([id, a]) => [
    id,
    a.result,
    a.evidence ?? null,
    a.note ?? null,
    a.by,
    a.on,
    sortedEntries(a.seen),
  ]),
  sortedEntries(file.findings).map(([id, f]) => [
    id,
    f.control,
    f.severity,
    f.text,
    f.action,
    f.owner,
    f.due,
    f.by,
    f.on,
    f.postponed.map((p) => [p.from, p.reason, p.by, p.on]),
    f.done === undefined ? null : [f.done.evidence, f.done.by, f.done.on],
  ]),
];

/** As format 1 computed it: answers and findings, without the closing itself and the next audit. */
export const coversOfV1 = (file: Content): string => hash12(content(file));

/**
 * What a closing was given on: every answer and every finding with its author, day, deadline and state,
 * who closed and on which day, and the day set for the next audit.
 */
export const coversOf = (
  file: Content & {
    closed?: { by: string; on: string } | undefined;
    review?: { until: string; by: string; on: string } | undefined;
  },
): string =>
  hash12([
    2,
    ...content(file),
    file.closed === undefined ? null : [file.closed.by, file.closed.on],
    file.review === undefined ? null : [file.review.until, file.review.by, file.review.on],
  ]);
