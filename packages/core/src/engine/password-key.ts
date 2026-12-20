/**
 * Marks made with the password of the database. They are printed for a person, stand in files beside the
 * config and travel to other programs, so whoever has one could try passwords against it. A slow key makes
 * every try cost 128 MB of memory and a good part of a second, instead of a hundred thousand a second.
 */
import { createHash, createHmac, scryptSync } from 'node:crypto';

const COST = { N: 2 ** 17, r: 8, p: 1 } as const;
/** One key for each password and server in this process: it is slow on purpose. */
const made = new Map<string, Buffer>();

/**
 * `place`: what the server says about itself. It is the salt, so a list of keys prepared for one database
 * is of no use for another. It is no secret, and every run on the same server comes to the same one.
 */
export function passwordMark(password: string, place: string, values: readonly string[]): string {
  const id = createHash('sha256')
    .update(JSON.stringify([password, place]))
    .digest('hex');
  let key = made.get(id);
  if (key === undefined) {
    const salt = createHash('sha256').update(`stonekeep/engine/finish/v2\u0000${place}`).digest();
    key = scryptSync(password, salt, 32, { ...COST, maxmem: 256 * COST.N * COST.r });
    made.set(id, key);
  }
  return createHmac('sha256', key).update(JSON.stringify(values)).digest('hex').slice(0, 32);
}
