import { readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  StonekeepError,
  buildWooPlan,
  loadOptional,
  parseWooReport,
  parseWooShopRules,
  renderWooPlanPl,
} from '@stonekeep/core';
import { loadConfig } from '@stonekeep/core/scan';
import type { MysqlConnector } from '@stonekeep/core/engine';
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
 * `stonekeep shop config`: looks at the tables of a shop and prints a connector config for them.
 * Reads the structure only, never a row, and writes no file.
 */
export async function runShopConfig(args: readonly string[], io: Io): Promise<number> {
  if (args.length > 1) throw new StonekeepError('CONFIG', 'Usage: stonekeep shop config');
  const shop = await (await shopDatabase(io)).shop();
  if (!shop) throw notAShop();
  io.stdout(shop.yaml);
  io.stderr(
    `Sklep: ${shop.platform === 'woocommerce' ? 'WooCommerce' : 'PrestaShop'}, przedrostek tabel: ${shop.prefix === '' ? '(brak)' : shop.prefix}\n` +
      `Tabele spoza tej konfiguracji: ${shop.extensions.length}. Podgląd (stonekeep delete bez --apply) wymieni te, w których mogą być dane osoby.\n`,
  );
  return 0;
}

const notAShop = (): StonekeepError =>
  new StonekeepError(
    'CONFIG',
    'To nie jest baza WooCommerce ani PrestaShop. Konfigurację napisz ręcznie: https://github.com/stonekeep-pl/stonekeep/blob/main/packages/docs/mysql.md',
  );

/** `stonekeep shop find`: who has this address. The address comes from the environment only. */
export async function runShopSearch(
  args: readonly string[],
  flags: { env?: string | undefined; json?: boolean | undefined },
  io: Io,
): Promise<number> {
  const email = flags.env === undefined ? undefined : io.env[flags.env];
  if (args.length > 1 || email === undefined || !email.includes('@'))
    throw new StonekeepError(
      'CONFIG',
      'Usage: stonekeep shop find --subject-env EMAIL, with the address in that variable',
    );
  const people = await (await shopDatabase(io)).shopPeople(email);
  if (!people) throw notAShop();
  if (flags.json === true) io.stdout(`${JSON.stringify({ people }, null, 2)}\n`);
  else {
    io.stdout(`Wpisy w sklepie z tym adresem: ${people.length}\n`);
    for (const p of people)
      io.stdout(
        `  ${p.guest && p.id === '0' ? 'zamówienia bez konta' : `numer ${p.id}, ${p.guest ? 'gość' : 'konto'}`}${p.shop === undefined ? '' : `, sklep ${p.shop}`}, zamówień: ${p.orders}\n`,
      );
    if (people.length > 1)
      io.stdout(
        'Dla sklepu to osobne wpisy. Ten sam adres nie dowodzi, że to ta sama osoba: zdecyduj o każdym osobno.\n',
      );
  }
  return 0;
}

async function shopDatabase(io: Io): Promise<MysqlConnector> {
  const engine = await loadOptional(
    ['mysql2', '@faker-js/faker'],
    () => import('@stonekeep/core/engine'),
  );
  const url = engine.requireEnv(io.env, 'STONEKEEP_DATABASE_URL', 'database URL');
  const { config } = engine.parseConnectorConfig(
    'version: 1\nconnector: mysql\nsubject: { table: x, key: x }\n',
  );
  const { ruleSet } = loadConfig(io.cwd);
  return new engine.MysqlConnector({
    config,
    url,
    pii: { datamap: undefined, ruleSet, minConfidence: 1, overrides: {} },
  });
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
