import { createHash } from 'node:crypto';

/** Id of a path, of one form of it, or of a decision about it: the same parts give the same id. */
export const digest = (parts: readonly string[]): string =>
  createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 16);
