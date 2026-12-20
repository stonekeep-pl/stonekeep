#!/usr/bin/env node
/**
 * The WooCommerce plugin on a real shop: installs WordPress and WooCommerce from unpacked folders into
 * a new folder, makes synthetic customers and orders in every order storage, and compares the report
 * with the facts, with WordPress's own exporter and eraser, and with a search of the whole database.
 *
 *   WORDPRESS=<folder> WOOCOMMERCE=<folder> PHP=<php> PHP_EXT=<folder with extensions, on Windows> \
 *   STONEKEEP_TEST_MARIADB_URL=mysql://root:…@127.0.0.1:3306/ node tools/shop-proof/woo.mjs
 *
 * Local addresses only. The database, its login and the folder are made here and removed at the end
 * (KEEP=1 leaves them). Exit 0: every check passed.
 */
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { search } from './search.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');
const mysql = createRequire(join(root, 'packages/core/package.json'))('mysql2/promise');
const {
  WORDPRESS,
  WOOCOMMERCE,
  PHP = 'php',
  PHP_EXT,
  STONEKEEP_TEST_MARIADB_URL: ADMIN,
} = process.env;
if (!WORDPRESS || !WOOCOMMERCE || !ADMIN) {
  console.error(
    'Set WORDPRESS, WOOCOMMERCE and STONEKEEP_TEST_MARIADB_URL. See the top of this file.',
  );
  process.exit(2);
}
const admin = new URL(ADMIN);
if (!['127.0.0.1', 'localhost', '[::1]'].includes(admin.hostname)) {
  console.error(
    'Only a test server on this computer: the script creates and drops a database there.',
  );
  process.exit(2);
}

const id = `${process.pid.toString(36)}_${Date.now().toString(36)}`;
const dir = mkdtempSync(join(tmpdir(), 'sk-woo-'));
const site = join(dir, 'wp');
const PREFIX = 'sklep7_';
const env = {
  ...process.env,
  SP_DB: `sk_sklepy_wp_${id}`,
  SP_USER: `sk_s_wp_${id}`.slice(0, 32),
  SP_PASSWORD: randomBytes(16).toString('hex'),
  SP_HOST: `${admin.hostname}:${admin.port || 3306}`,
  SP_PREFIX: PREFIX,
  SP_SITE: '127.0.0.1:8099',
  SP_DIR: site,
  SP_LOG: join(dir, 'debug.log'),
};
const url = `mysql://${env.SP_USER}:${env.SP_PASSWORD}@${env.SP_HOST}/${env.SP_DB}`;

const sql = async (text) => {
  const c = await mysql.createConnection({ uri: ADMIN, multipleStatements: true });
  try {
    return (await c.query(text))[0];
  } finally {
    await c.end();
  }
};
const ini = join(dir, 'php.ini');
const slash = (p) => p.replaceAll('\\', '/');
const php = (script, args = [], input = '') => {
  const r = spawnSync(PHP, ['-c', ini, join(here, 'woo', script), ...args], {
    env,
    input,
    encoding: 'utf8',
    maxBuffer: 50_000_000,
  });
  if (r.status !== 0) throw new Error(`${script} ${args[0] ?? ''}: ${r.stderr.slice(0, 800)}`);
  return r.stdout.trim();
};
const last = (text) => JSON.parse(text.split('\n').at(-1));

let failed = 0;
let passed = 0;
const check = (name, got, wanted) => {
  const ok = JSON.stringify(got) === JSON.stringify(wanted);
  ok ? (passed += 1) : (failed += 1);
  console.log(
    `${ok ? 'OK    ' : 'FAILED'} ${name}${ok ? '' : `\n         got    ${JSON.stringify(got)}\n         wanted ${JSON.stringify(wanted)}`}`,
  );
};

const EMAIL = 'anna@example.test';
const report = (user) =>
  JSON.parse(
    php(
      'cli.php',
      [
        'stonekeep',
        'raport',
        '--shop-id=3f0c2b0e-6d0a-4c53-9d57-0b7d5c1e8a11',
        '--claims-months=24',
      ],
      `${EMAIL}\n${user ?? ''}\n`,
    ),
  );
const counts = (r) => Object.fromEntries(r.groups.map((g) => [g.id, g.count]));
/** Where texts of the person are, without the table prefix. */
const places = async (...texts) =>
  Object.keys(await search(url, texts)).map((p) => p.slice(PREFIX.length));
/** Everything the shop holds, so that a report can prove that it changed nothing. */
const content = async () => {
  const tables = await sql(
    `SELECT TABLE_NAME AS t FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${env.SP_DB}' AND TABLE_NAME NOT LIKE '%options' AND TABLE_NAME NOT LIKE '%actionscheduler%' ORDER BY 1`,
  );
  const sums = await sql(`CHECKSUM TABLE ${tables.map(({ t }) => `${env.SP_DB}.${t}`).join(', ')}`);
  return sums.map((s) => `${s.Table} ${s.Checksum}`);
};

try {
  console.log('installing…');
  cpSync(WORDPRESS, site, { recursive: true });
  cpSync(WOOCOMMERCE, join(site, 'wp-content/plugins/woocommerce'), { recursive: true });
  cpSync(
    join(root, 'integrations/woocommerce/stonekeep-report'),
    join(site, 'wp-content/plugins/stonekeep-report'),
    { recursive: true },
  );
  cpSync(join(here, 'woo/wp-config.php'), join(site, 'wp-config.php'));
  mkdirSync(join(dir, 'cache'));
  writeFileSync(
    ini,
    [
      ...(PHP_EXT
        ? [
            `extension_dir="${slash(PHP_EXT)}"`,
            ...[
              'mysqli',
              'openssl',
              'mbstring',
              'curl',
              'gd',
              'intl',
              'zip',
              'fileinfo',
              'exif',
            ].map((e) => `extension=${e}`),
            'zend_extension=opcache',
          ]
        : []),
      ...['opcache.enable_cli=1', `opcache.file_cache="${slash(join(dir, 'cache'))}"`],
      ...[
        'memory_limit=512M',
        'display_errors=stderr',
        'log_errors=0',
        'allow_url_fopen=0',
        'disable_functions=mail',
      ],
    ].join('\n'),
  );
  await sql(
    `CREATE DATABASE ${env.SP_DB} CHARACTER SET utf8mb4; CREATE USER ${env.SP_USER}@'127.0.0.1' IDENTIFIED BY '${env.SP_PASSWORD}'; GRANT ALL ON ${env.SP_DB}.* TO ${env.SP_USER}@'127.0.0.1'`,
  );
  console.log(php('install.php'));
  console.log(php('activate.php'));
  writeFileSync(env.SP_LOG, '');

  for (const [mode, storage] of [
    [
      'legacy',
      { mode: 'legacy', authoritative: 'legacy', secondCopy: 'absent', ordersPendingSync: null },
    ],
    [
      'hpos',
      { mode: 'hpos', authoritative: 'hpos', secondCopy: 'absent', ordersPendingSync: null },
    ],
    [
      'sync',
      { mode: 'both_in_sync', authoritative: 'hpos', secondCopy: 'in_sync', ordersPendingSync: 0 },
    ],
  ]) {
    console.log(`\n== orders: ${mode}`);
    php('seed.php', [mode]);
    const made = last(php('people.php'));
    const { anna } = made.users;
    const before = await content();
    const r = report(anna);
    check('the report changes no table of the shop', await content(), before);
    check('the storage is told', r.storage, storage);
    check(
      'orders of the account, of the guest and of another account with the same address',
      r.orderLinks,
      {
        account: made.orders.account.length,
        guestWithEmail: made.orders.guest.length,
        otherAccountWithEmail: made.orders.other_account.length,
      },
    );
    check('every group is counted', counts(r), {
      ...{ account: 1, orders: 3, refunds: 1, shipping: 1, notes: counts(r).notes },
      ...{ tokens: 1, downloads: 2, sessions: 0, analytics: 1, unknown_extension: null },
    });
    check(
      'fields and tables of extensions are named',
      [
        ['_billing_nip', '_paczkomat_telefon'].every((f) => r.unrecognised.fields.includes(f)),
        r.unrecognised.tables,
      ],
      [true, ['paczki_kurier']],
    );
    check(
      'no value of a person is in the report',
      /example\.test|Anna|Testowa|600100200|5260250274|Polna|4242/i.test(JSON.stringify(r)),
      false,
    );
    const byMail = report(undefined);
    check(
      'without a confirmed account only guest orders count, and the account is named as unconfirmed',
      [counts(byMail).orders, byMail.groups.find((g) => g.id === 'account').limits],
      [1, ['account_not_confirmed']],
    );

    const native = last(php('native.php', ['export', EMAIL]));
    check(
      'WordPress exports one order more: the one of the other account',
      native['woocommerce-customer-orders'],
      {
        woocommerce_orders: counts(r).orders + r.orderLinks.otherAccountWithEmail,
      },
    );

    php('native.php', ['erase', EMAIL, 'no']);
    check('its eraser keeps orders by default', counts(report(anna)).orders, 3);
    php('native.php', ['erase', EMAIL, 'yes']);
    const after = report(anna);
    check('with orders included nothing of them is tied to the person any more', after.orderLinks, {
      ...{ account: 0, guestWithEmail: 0, otherAccountWithEmail: 0 },
    });
    check(
      'and the report says that such orders cannot be found again',
      after.limits.includes('anonymised_orders_not_attributable'),
      true,
    );
    const left = await places('5260250274', EMAIL, '600100200');
    check(
      'what the eraser left: the tax number, the courier, the account, its analytics row',
      [
        left.includes(mode === 'legacy' ? 'postmeta.meta_value' : 'wc_orders_meta.meta_value'),
        left.includes('paczki_kurier.telefon'),
        left.includes('users.user_email'),
        left.includes('wc_customer_lookup.email'),
        counts(after).tokens,
      ],
      [true, true, true, true, 1],
    );
    check(
      'Bartek is as he was',
      counts(
        JSON.parse(
          php(
            'cli.php',
            ['stonekeep', 'raport', '--shop-id=3f0c2b0e-6d0a-4c53-9d57-0b7d5c1e8a11'],
            `bartek@example.test\n${made.users.bartek}\n`,
          ),
        ),
      ).orders,
      1,
    );
  }

  console.log('\n== more than ten orders (WooCommerce issue 70568)');
  php('seed.php', ['hpos']);
  const many = last(php('people.php', ['12']));
  const total = many.orders.account.length + 1;
  check('all are counted', counts(report(many.users.anna)).orders, total);
  php('native.php', ['erase', EMAIL, 'yes']);
  const skipped = report(many.users.anna);
  const still = counts(skipped).orders;
  console.log(
    `       the eraser of WooCommerce left ${still} of ${total} orders after one complete run`,
  );
  check('the new report shows what was skipped', still > 0, true);

  const log = readFileSync(env.SP_LOG, 'utf8')
    .split('\n')
    .filter((l) => /stonekeep/i.test(l));
  check('no PHP message of the plugin', log, []);
} finally {
  if (process.env.KEEP !== '1') {
    await sql(
      `DROP DATABASE IF EXISTS ${env.SP_DB}; DROP USER IF EXISTS ${env.SP_USER}@'127.0.0.1'`,
    );
    rmSync(dir, { recursive: true, force: true });
  } else console.log(`kept: ${dir} ${env.SP_DB}`);
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
