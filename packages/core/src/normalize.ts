import type { CoarseType, Openness } from './types.js';

/**
 * Normalize an identifier to lowercase snake_case so a single rule pattern
 * covers `phoneNumber`, `PhoneNumber`, `phone_number`, `PHONE-NUMBER`, ...
 * Diacritics are folded to ASCII (`imię` -> `imie`, `születési_dátum` ->
 * `szuletesi_datum`, `łódź` -> `lodz`, `straße` -> `strasse`) so European names match.
 */
const UNDECOMPOSED: Record<string, string> = {
  ł: 'l',
  Ł: 'L',
  ß: 'ss',
  ø: 'o',
  Ø: 'O',
  đ: 'd',
  Đ: 'D',
  æ: 'ae',
  Æ: 'Ae',
  œ: 'oe',
  Œ: 'Oe',
};

export function normalizeName(name: string): string {
  return (
    name
      // letters that Unicode does not decompose into a base letter and a mark
      .replace(/[łŁßøØđĐæÆœŒ]/g, (c) => UNDECOMPOSED[c] ?? c)
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
      // `HTTPServer` -> `HTTP_Server`. A lookahead, not `([A-Z]+)([A-Z][a-z])`: that pattern
      // backtracks quadratically on a long run of capitals.
      .replace(/([A-Z])(?=[A-Z][a-z])/g, '$1_')
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((part) => part.length > 0)
      .join('_')
  );
}

/** How much a column of this type can hold. Undefined: the source does not say. */
export function openness(rawType: string | undefined): Openness | undefined {
  const raw = (rawType ?? '').trim();
  if (/^(?:uuid|uniqueidentifier|enum)\b/i.test(raw)) return 'closed';
  if (/^(?:inet|cidr|macaddr8?|point|geometry|geography)\b/i.test(raw)) return 'address';
  if (/^(?:hstore|xml)\b/i.test(raw)) return 'any';
  if (/^tsvector\b/i.test(raw)) return 'text';
  if (/\[\s*\d*\s*\]|\barray\b/i.test(raw)) {
    const each = openness(raw.replace(/\[\s*\d*\s*\]|\barray\b/gi, ''));
    return each === 'closed' ? 'closed' : 'any';
  }
  const size = /^(?:n?var)?char(?:acter)?(?:\s+varying)?\s*\(\s*(\d+)/i.exec(raw);
  if (size !== null && Number(size[1]) <= 50) return 'short';
  const type = coarseType(rawType);
  if (type === 'unknown') return undefined;
  return type === 'string' ? 'text' : type === 'json' || type === 'binary' ? 'any' : 'closed';
}

/** Map a declared type from any supported source to a coarse type. */
export function coarseType(rawType: string | undefined): CoarseType {
  if (rawType === undefined) return 'unknown';
  // Drop `| null` and `| undefined` from a TypeScript union. Split on `|` instead of a regex with
  // `\s*` on both sides of it, which backtracks quadratically on a long run of spaces.
  const t = rawType
    .toLowerCase()
    .split('|')
    .map((part) => part.trim())
    .filter((part, i) => i === 0 || (part !== 'null' && part !== 'undefined'))
    .join(' | ');
  if (/^(bool|boolean)\b|^bit\b|tinyint\s*\(\s*1\s*\)/.test(t)) return 'boolean';
  if (/date|time|timestamp/.test(t)) return 'date';
  if (
    /^(int|integer|smallint|bigint|tinyint|mediumint|serial|bigserial|smallserial|numeric|decimal|float|double|real|number|money)\b/.test(
      t,
    )
  )
    return 'number';
  if (/^(json|jsonb|object)\b/.test(t)) return 'json';
  if (/blob|bytea|binary|bytes|buffer/.test(t)) return 'binary';
  if (/char|text|string|uuid|citext|enum|clob|inet|cidr/.test(t)) return 'string';
  return 'unknown';
}
