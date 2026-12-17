import type { ResourceCoverage } from '../coverage.js';
import { HttpError } from '../http.js';

/**
 * Spellings under which a provider with a case-sensitive search may hold this address. They are
 * only searched for: whether two spellings are one person is never decided here.
 */
export function emailForms(...emails: readonly (string | null | undefined)[]): string[] {
  const forms = emails.flatMap((e) => {
    const address = e?.trim() ?? '';
    return address.includes('@') ? [address, address.toLowerCase()] : [];
  });
  return [...new Set(forms)];
}

/** Ids a person typed into one field, separated by commas or spaces. */
export const idList = (value: string | undefined): string[] =>
  (value ?? '').split(/[\s,]+/).filter((id) => id !== '');

/** Something about this resource is open, and `cause` tells the person what to do. */
export const open = (
  resource: string,
  cause: NonNullable<ResourceCoverage['cause']>,
  count: number | null = null,
): ResourceCoverage => ({ resource, state: 'unknown', reason: 'not_measured', count, cause });

/** The result, or undefined when the key may not read this kind of record. */
export async function unlessForbidden<T>(read: Promise<T>): Promise<T | undefined> {
  try {
    return await read;
  } catch (error) {
    if (error instanceof HttpError && error.status === 403) return undefined;
    throw error;
  }
}

/** A test key or a sandbox: nothing it finds or misses is about real people. */
export const TEST_DATA: ResourceCoverage = open('live_data', 'test_mode');
