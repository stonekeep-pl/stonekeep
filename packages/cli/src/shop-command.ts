import { readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  StonekeepError,
  buildWooPlan,
  parseWooReport,
  parseWooShopRules,
  renderWooPlanPl,
} from '@stonekeep/core';
import type { Io } from './index.js';

export interface ShopFlags {
  /** YAML with the shop id, the claims period and the documented basis for keeping orders. */
  shopRules?: string | undefined;
  /** When the request arrived: YYYY-MM-DD or an instant with an offset. */
  requestDate?: string | undefined;
  /** The random id that was given to the plugin. */
  requestRef?: string | undefined;
  /** A person checked who makes the request. */
  identityConfirmed: boolean;
  /** `text` (default) or `json`. */
  format?: string | undefined;
}

/** A report is a few kilobytes. Anything much bigger is another file. */
const MAX_BYTES = 1_000_000;
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** Errors do not repeat the path: people name such files after the customer. */
function readSmallFile(io: Io, file: string, what: string): string {
  const path = resolve(io.cwd, file);
  let size: number;
  try {
    size = statSync(path).size;
  } catch {
    throw new StonekeepError('IO', `${what} not found`);
  }
  if (size > MAX_BYTES) throw new StonekeepError('CONFIG', `${what} is too large`);
  try {
    return readFileSync(path, 'utf8');
  } catch {
    throw new StonekeepError('IO', `${what} cannot be read`);
  }
}

/**
 * `stonekeep shop plan <raport.json>`: turn a local WooCommerce report into a plan for one request.
 * Reads files, contacts nothing and changes nothing. Exit 0 means the plan was made; it never means
 * that the request can be closed.
 */
export function runShopCommand(args: readonly string[], flags: ShopFlags, io: Io): number {
  const [action, file, ...extra] = args;
  if (action !== 'plan' || file === undefined)
    throw new StonekeepError('CONFIG', 'Usage: stonekeep shop plan <report.json>');
  if (extra.length > 0)
    throw new StonekeepError(
      'CONFIG',
      'One plan covers one shop: run the command for each report separately',
    );
  const format = flags.format ?? 'text';
  if (format !== 'text' && format !== 'json')
    throw new StonekeepError('CONFIG', '--format must be text or json');
  if (flags.requestRef !== undefined && !UUID.test(flags.requestRef))
    throw new StonekeepError('CONFIG', '--request-ref must be the UUID given to the plugin');

  const report = parseWooReport(readSmallFile(io, file, 'The shop report'));
  const rules =
    flags.shopRules === undefined
      ? null
      : parseWooShopRules(readSmallFile(io, flags.shopRules, 'The shop rules file'));
  const plan = buildWooPlan(
    report,
    {
      receivedAt: flags.requestDate ?? null,
      requestRef: flags.requestRef ?? null,
      identityConfirmed: flags.identityConfirmed,
    },
    rules,
  );
  io.stdout(format === 'json' ? `${JSON.stringify(plan, null, 2)}\n` : renderWooPlanPl(plan));
  return 0;
}
