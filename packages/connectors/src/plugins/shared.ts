import { StonekeepError } from '@stonekeep/core';
import { z } from 'zod';
import type { ResourceCoverage } from '../coverage.js';
import { HttpError, type HttpClientOptions } from '../http.js';
import type { PluginContext } from '../types.js';

/** What a test or the caller may change in the HTTP client of a plugin. */
export const httpOptions = ({ logger, http }: PluginContext): Partial<HttpClientOptions> => ({
  ...(logger ? { logger } : {}),
  ...http,
});

/** Only a read, and the same read ends the same way: neither "run again" nor "the answer is lost" fits. */
export class EndlessListError extends StonekeepError {}

/**
 * Every row of a list that ends with a page that is not full. When a full page brings nothing new,
 * the provider ignores the page number: the list is not known to be complete, so it is refused. It is
 * refused too when it does not end: one person has no 50 000 records, and the memory is not endless.
 */
const MAX_PAGES = 500;
const MAX_ROWS = 50_000;
export async function allPages<T extends object>(
  perPage: number,
  read: (page: number) => Promise<unknown>,
  idOf: (row: Partial<T>) => unknown,
  unexpected: () => Error,
): Promise<Map<string, Partial<T>>> {
  const rows = new Map<string, Partial<T>>();
  for (let page = 1; ; page++) {
    const list = await read(page);
    if (!Array.isArray(list)) throw unexpected();
    const before = rows.size;
    for (const row of list as (Partial<T> | null)[]) {
      const id = row === null ? undefined : idOf(row);
      if (row === null || !(typeof id === 'number' || (typeof id === 'string' && id !== '')))
        throw unexpected();
      rows.set(String(id), row);
    }
    if (list.length < perPage) return rows;
    if (rows.size === before) throw unexpected();
    if (page >= MAX_PAGES || rows.size >= MAX_ROWS)
      throw new EndlessListError(
        'IO',
        `The list at the provider does not end: stopped after ${page} pages and ${rows.size} entries. Nothing was changed there ` +
          '(lista u dostawcy nie ma końca, więc nie wiadomo, czy jest pełna; niczego tam nie zmieniono)',
      );
  }
}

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

/** Undefined for an address without a readable host, e.g. `https://secure%2Epayu.com:x`. */
function hostOf(url: string): string | undefined {
  try {
    return new URL(url).hostname.replace(/\.$/, '');
  } catch {
    return undefined;
  }
}

/**
 * An entry marked as a sandbox (the default) must not reach real people because of its address. It is
 * refused when the config is read, so before any request and before the key is resolved.
 */
export const sandboxStaysSandbox =
  (hosts: { production: string }) =>
  (c: { environment: string; apiBase?: string | undefined }, ctx: z.RefinementCtx): void => {
    if (c.environment === 'sandbox' && c.apiBase !== undefined && hostOf(c.apiBase) === undefined)
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['apiBase'],
        message: 'is not a readable address (adresu nie da się odczytać)',
      });
    else if (
      c.environment === 'sandbox' &&
      c.apiBase !== undefined &&
      hostOf(c.apiBase) === hostOf(hosts.production)
    )
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['apiBase'],
        message:
          'this is the production address, but the entry is a sandbox. Remove apiBase, or set environment: production ' +
          '(adres produkcyjny w konfiguracji oznaczonej jako testowa)',
      });
  };

/** A test key or a sandbox: nothing it finds or misses is about real people. */
export const TEST_DATA: ResourceCoverage = open('live_data', 'test_mode');
