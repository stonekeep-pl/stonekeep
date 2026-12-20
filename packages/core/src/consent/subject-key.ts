/**
 * One person, one key: the same id can be spelled in several ways. The ledger stores only a keyed
 * hash of it, so a spelling that was not foreseen can never be found again.
 *
 * Only spellings that always mean the same id are joined. `042` and `42`, or `Anna@x.pl` and
 * `anna@x.pl`, are two customers in some shops, so they are pointed out and never joined.
 */

/** What PostgreSQL accepts as a `uuid`: braces and any hyphens after four digits are optional. */
const UUID = /^\{?[0-9a-f]{4}(?:-?[0-9a-f]{4}){7}\}?$/i;

const bare = (id: string): string | undefined => {
  const trimmed = id.trim();
  if (!UUID.test(trimmed) || trimmed.startsWith('{') !== trimmed.endsWith('}')) return undefined;
  return trimmed.replace(/[{}-]/g, '').toLowerCase();
};

const hyphenated = (hex: string): string =>
  hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');

/** The spelling that is stored: a UUID as PostgreSQL prints it, anything else unchanged. */
export function canonicalSubjectKey(id: string): string {
  const hex = bare(id);
  return hex === undefined ? id : hyphenated(hex);
}

/** The canonical key first, then spellings of the same id that an older version may have stored. */
export function sameKeySpellings(id: string): string[] {
  const hex = bare(id);
  if (hex === undefined) return [id];
  const uuid = hyphenated(hex);
  return [...new Set([uuid, uuid.toUpperCase(), hex, hex.toUpperCase(), `{${uuid}}`, id])];
}

/** Keys that may be the same person, or somebody else. Never act on them without asking. */
export function similarKeys(id: string): string[] {
  if (bare(id) !== undefined) return [];
  const trimmed = id.trim();
  const at = trimmed.lastIndexOf('@');
  const variants = [trimmed, trimmed.toLowerCase(), trimmed.normalize('NFC')];
  if (at > 0) variants.push(trimmed.slice(0, at) + trimmed.slice(at).toLowerCase());
  // `0*(\d+)` is quadratic on zeros followed by a letter: take all digits, then drop the zeros.
  const digits = /^\+?(\d+)(?:\.0+)?$/.exec(trimmed)?.[1];
  const number = digits?.replace(/^0+(?=\d)/, '');
  if (number !== undefined) variants.push(number, `0${number}`, `${number}.0`);
  return [...new Set(variants)].filter((v) => v !== id && v !== '');
}

/** What the React SDK makes: a random UUID, or 32 hex digits in a browser without `randomUUID`. */
const VISITOR_ID =
  /^(?:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|[0-9a-f]{32})$/;

/**
 * The ledger key for a logged-out visitor, from the header `x-stonekeep-consent-id`. Anybody can
 * send any header, so the value is never a key by itself: with the number of a customer in it, a
 * stranger would write consents for that customer. The prefix keeps visitors apart from the people
 * of the database. `undefined` for anything the SDK does not make.
 */
export function anonymousSubject(header: string | null | undefined): string | undefined {
  return typeof header === 'string' && VISITOR_ID.test(header) ? `anon:${header}` : undefined;
}
