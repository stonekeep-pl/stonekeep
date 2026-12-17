/**
 * Canonical JSON for signed manifests: object keys sorted by code point, two-space indent, LF line
 * ends, one final LF, UTF-8. Only strings, finite integers, booleans, null, arrays and plain objects
 * are allowed, so the same value always gives the same bytes on every system.
 */
import { StonekeepError } from '../errors.js';

const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

function render(value: unknown, indent: string): string {
  if (value === null) return 'null';
  if (typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value);
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value))
      throw new StonekeepError('SAFETY', 'Canonical JSON allows only integers');
    return String(value);
  }
  const inner = `${indent}  `;
  if (Array.isArray(value)) {
    if (value.length === 0) return '[]';
    return `[\n${value.map((v) => `${inner}${render(v, inner)}`).join(',\n')}\n${indent}]`;
  }
  if (typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    const keys = Object.keys(value).sort(compare);
    if (keys.length === 0) return '{}';
    const body = keys.map(
      (k) =>
        `${inner}${JSON.stringify(k)}: ${render((value as Record<string, unknown>)[k], inner)}`,
    );
    return `{\n${body.join(',\n')}\n${indent}}`;
  }
  throw new StonekeepError('SAFETY', 'Canonical JSON cannot hold this value');
}

/** The bytes that are signed and stored. `undefined` members are not allowed: use null. */
export function canonicalJson(value: unknown): Uint8Array {
  return new TextEncoder().encode(`${render(value, '')}\n`);
}
