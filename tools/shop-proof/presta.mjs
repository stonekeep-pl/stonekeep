#!/usr/bin/env node
/**
 * Stonekeep on a real PrestaShop: installs it from the unpacked `prestashop.zip` into a new folder with
 * its own GDPR modules, makes synthetic people (an account, a guest with the same address, the same
 * address in a second shop of a multistore, somebody else), and compares what Stonekeep finds with the
 * facts, with PrestaShop's own export and deletion, and with a search of the whole database.
 *
 *   PRESTASHOP=<folder> PHP=<php> PHP_EXT=<folder with extensions, on Windows> \
 *   STONEKEEP_TEST_MARIADB_URL=mysql://root:…@127.0.0.1:3306/ node tools/shop-proof/presta.mjs
 *
 * Local addresses only. The database, its login and the folder are made here and removed at the end
 * (KEEP=1 leaves them). Exit 0: every check passed.
 */
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { last, root, say, throwAway } from './lib.mjs';
import { search } from './search.mjs';

const shop = throwAway('presta', ['PRESTASHOP'], 'presta');
const { dir, env, php, check, url } = shop;
const PREFIX = 'pol_';
const EMAIL = 'anna@example.test';
const { unzipSync, strFromU8 } = createRequire(join(root, 'package.json'))('fflate');

const work = join(dir, 'praca');
mkdirSync(work);
/** The command line of Stonekeep from its sources, with the rights of the shop's own login. */
const stonekeep = (args, values = {}) => {
  const r = spawnSync(
    process.execPath,
    [
      ...['--import', pathToFileURL(join(root, 'packages/cli/test/sources-loader.mjs')).href],
      ...['--input-type=module', '-e'],
      `const { main } = await import(${JSON.stringify(pathToFileURL(join(root, 'packages/cli/src/index.ts')).href)});
       process.exitCode = await main(process.argv.slice(1), { stdout: (t) => process.stdout.write(t), stderr: (t) => process.stderr.write(t), cwd: process.cwd(), env: process.env });`,
      ...['--', ...args],
    ],
    {
      ...{ cwd: work, encoding: 'utf8', maxBuffer: 50_000_000 },
      env: { ...process.env, STONEKEEP_DATABASE_URL: url, ...values },
    },
  );
  return { code: r.status, out: r.stdout, err: r.stderr };
};
/** The result of the database in a JSON report, wherever this version keeps it. */
const part = (value, name) => {
  if (value === null || typeof value !== 'object') return undefined;
  if (name in value) return value[name];
  for (const v of Object.values(value)) {
    const found = part(v, name);
    if (found !== undefined) return found;
  }
  return undefined;
};
const places = async (...texts) =>
  Object.keys(await search(url, texts)).map((p) => p.slice(PREFIX.length));

try {
  say('installing…');
  // A cleaner of temporary files takes out the old ones, and PHP then dies without a word.
  if (!existsSync(join(process.env.PRESTASHOP, 'vendor', 'autoload.php')))
    throw new Error('PRESTASHOP is not a complete shop: vendor/autoload.php is missing');
  cpSync(process.env.PRESTASHOP, env.SP_DIR, { recursive: true });
  await shop.create('utf8mb4');
  php('language.php');
  php(
    join(env.SP_DIR, 'install/index_cli.php').replaceAll('\\', '/'),
    [
      ...['--language=en', '--country=pl', '--timezone=Europe/Warsaw', '--domain=127.0.0.1:8098'],
      ...[
        `--db_server=${env.SP_HOST}`,
        `--db_user=${env.SP_USER}`,
        `--db_password=${env.SP_PASSWORD}`,
      ],
      ...[`--db_name=${env.SP_DB}`, '--db_create=0', `--prefix=${PREFIX}`, '--engine=InnoDB'],
      ...['--name=Sklep', '--email=admin@example.test', `--password=Q${env.SP_PASSWORD}a1!`],
      ...['--fixtures=0', '--rewrite=0', '--ssl=0'],
    ],
    { cwd: join(env.SP_DIR, 'install'), done: 'Installation successful' },
  );
  const made = last(php('people.php'));
  const { anna, guest, second, bartek } = made.who;
  say(`PrestaShop ${made.version}`);
  const before = await shop.content();

  say('\n== what Stonekeep finds');
  const found = JSON.parse(
    stonekeep(['shop', 'find', '--subject-env', 'KTO', '--json'], {
      KTO: ` ${EMAIL.toUpperCase()}`,
    }).out,
  ).people;
  check('one address: the account, the guest and the account of the second shop', found, [
    { id: String(anna), guest: false, shop: '1', orders: 2 },
    { id: String(guest), guest: true, shop: '1', orders: 1 },
    { id: String(second), guest: false, shop: '2', orders: 1 },
  ]);
  const config = stonekeep(['shop', 'config']);
  writeFileSync(join(work, 'stonekeep.connector.yaml'), config.out);
  check(
    'the config finds the prefix and does not print a value',
    [
      config.code,
      config.out.includes(`subject: { table: ${PREFIX}customer, key: id_customer }`),
      /example|Anna|600100/.test(config.out + config.err),
    ],
    [0, true, false],
  );

  const dry = stonekeep(['delete', '--subject-env', 'KTO', '--json'], { KTO: String(anna) });
  const plan = JSON.parse(dry.out);
  const rows = Object.fromEntries(
    part(plan, 'steps')
      .filter((s) => s.rows > 0)
      .map((s) => [s.table.slice(PREFIX.length), s.rows]),
  );
  check('the plan counts every record of hers, and keeps the orders', Object.entries(rows).sort(), [
    ...[
      ['address', 1],
      ['cart', 2],
      ['connections', 1],
      ['customer', 1],
      ['customer_group', 1],
    ],
    ...[
      ['customer_thread', 1],
      ['guest', 1],
      ['orders', 2],
      ['product_comment', 1],
    ],
  ]);
  const open = part(plan, 'uncovered');
  check(
    'the table of a courier module is named with her one row',
    open.find((u) => u.table === `${PREFIX}kurier_paczki`)?.rows,
    1,
  );
  check(
    'places with people that nobody connected stay on the list',
    ['mail', 'log', 'order_payment', 'emailsubscription'].every((t) =>
      open.some((u) => u.table === PREFIX + t),
    ),
    true,
  );
  check(
    'writing straight into the database of the shop is refused',
    part(plan, 'refusals').map((f) => f.why),
    ['platform'],
  );

  check(
    'a message without an author is a question, because staff answers are in the same table',
    open.find((u) => u.table === `${PREFIX}customer_message`)?.reason,
    'shared_rows',
  );
  const zip = join(work, 'kopia.zip');
  const asked = stonekeep(['export', '--subject-env', 'KTO', '-o', zip], { KTO: String(anna) });
  check(
    'the copy asks about it first and writes no file',
    [asked.code, existsSync(zip)],
    [5, false],
  );
  // somebody read the message and says that it is hers
  writeFileSync(
    join(work, 'stonekeep.connector.yaml'),
    config.out.replace(
      `  ${PREFIX}customer_message:\n`,
      `  ${PREFIX}customer_message:\n    copyRows: [{ column: message, action: keep, reason: napisała to klientka }]\n`,
    ),
  );
  stonekeep(['export', '--subject-env', 'KTO', '-o', zip], { KTO: String(anna) });
  const files = unzipSync(readFileSync(zip));
  const copy = (table) => JSON.parse(strFromU8(files[`data/${PREFIX}${table}.json`])).rows.length;
  // before PrestaShop itself starts again, because that writes its settings
  check(
    'looking and copying changed no table of the shop',
    (await shop.content()).filter((x) => !before.includes(x)),
    [],
  );
  const native = last(php('native.php', ['export', String(anna)]));
  check(
    'the copy has the same orders, addresses, messages and visits as the one of PrestaShop',
    [...[copy('orders'), copy('address'), copy('customer_message'), copy('connections')]],
    [native.orders, native.addresses, native.messages, native.connections],
  );
  const text = Object.values(files)
    .map((f) => strFromU8(f))
    .join('\n');
  check('nobody else is in the copy', /bartek/i.test(text), false);

  say('\n== what the GDPR module of PrestaShop does');
  php('native.php', ['delete', String(anna)]);
  const left = await places(EMAIL, '600100200', 'Polna 1', '5260250274');
  const address = await shop.sql(
    `SELECT firstname, phone, vat_number FROM ${env.SP_DB}.${PREFIX}address WHERE id_customer = ${anna}`,
  );
  check(
    'the account is gone, but with orders her address stays: name, phone, tax number',
    [
      JSON.parse(
        stonekeep(['shop', 'find', '--subject-env', 'KTO', '--json'], { KTO: EMAIL }).out,
      ).people.map((p) => p.id),
      address.map((a) => ({ ...a })),
    ],
    [
      [String(guest), String(second)],
      [{ firstname: 'Anna', phone: '600100200', vat_number: '5260250274' }],
    ],
  );
  const log = await shop.sql(
    `SELECT client_name FROM ${env.SP_DB}.${PREFIX}psgdpr_log WHERE id_customer = ${anna}`,
  );
  check(
    'its own log keeps her full name',
    log.map((l) => l.client_name),
    ['Anna Testowa'],
  );
  check(
    'the courier module and the other two records of this address are untouched',
    [left.includes('kurier_paczki.telefon'), left.includes('customer.email')],
    [true, true],
  );
  const after = stonekeep(['delete', '--subject-env', 'KTO', '--json'], { KTO: String(bartek) });
  check(
    'Bartek is as he was',
    part(JSON.parse(after.out), 'steps')
      .filter((s) => s.rows > 0 && /orders|address$|customer$/.test(s.table))
      .map((s) => s.rows),
    [1, 1, 1],
  );
} finally {
  await shop.end();
}
