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
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { engineCli, here, last, part, root, say, throwAway, whole } from './lib.mjs';
import { search } from './search.mjs';

const { unzipSync, strFromU8 } = createRequire(join(root, 'package.json'))('fflate');

if (process.env.WORDPRESS) whole('WordPress 7.2', process.env.WORDPRESS, 4_230);
if (process.env.WOOCOMMERCE) whole('WooCommerce 11.3.2', process.env.WOOCOMMERCE, 5_454);
const shop = throwAway('woo', ['WORDPRESS', 'WOOCOMMERCE'], 'woo');
const { env, php, check, url } = shop;
const { WORDPRESS, WOOCOMMERCE } = process.env;
const site = env.SP_DIR;
const PREFIX = 'sklep7_';
Object.assign(env, { SP_PREFIX: PREFIX, SP_SITE: '127.0.0.1:8099' });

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
      { input: `${EMAIL}\n${user ?? ''}\n` },
    ),
  );
const counts = (r) => Object.fromEntries(r.groups.map((g) => [g.id, g.count]));
/** Where texts of the person are, without the table prefix. */
const places = async (...texts) =>
  Object.keys(await search(url, texts)).map((p) => p.slice(PREFIX.length));
/** Options and background jobs change with every start of WordPress. */
const content = () => shop.content(/options$|actionscheduler/);

try {
  say('installing…');
  cpSync(WORDPRESS, site, { recursive: true });
  cpSync(WOOCOMMERCE, join(site, 'wp-content/plugins/woocommerce'), { recursive: true });
  cpSync(
    join(root, 'integrations/woocommerce/stonekeep-report'),
    join(site, 'wp-content/plugins/stonekeep-report'),
    { recursive: true },
  );
  cpSync(join(here, 'woo/wp-config.php'), join(site, 'wp-config.php'));
  await shop.create('utf8mb4');
  say(php('install.php'));
  say(php('activate.php'));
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
    say(`\n== orders: ${mode}`);
    php('seed.php', [mode]);
    const made = last(php('people.php'));
    const { anna } = made.users;
    // In the table of customers of WooCommerce: a guest with her e-mail, and another customer whose
    // customer_id is her id of WordPress. Both number ranges count from 1, so they meet.
    const lookup = `${env.SP_DB}.${PREFIX}wc_customer_lookup`;
    const fields = (
      await shop.sql(
        `SELECT COLUMN_NAME AS c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${env.SP_DB}' AND TABLE_NAME = '${PREFIX}wc_customer_lookup' ORDER BY ORDINAL_POSITION`,
      )
    ).map((r) => r.c);
    const has = async (where) =>
      (await shop.sql(`SELECT customer_id FROM ${lookup} WHERE ${where}`)).length > 0;
    const put = async (values) => {
      const cols = fields.map((c) => `\`${c}\``).join(', ');
      const pick = fields
        .map((c) =>
          c in values ? (values[c] === null ? 'NULL' : `'${String(values[c])}'`) : `\`${c}\``,
        )
        .join(', ');
      await shop.sql(
        `INSERT INTO ${lookup} (${cols}) SELECT ${pick} FROM ${lookup} WHERE user_id = ${made.users.bartek}`,
      );
    };
    if (!(await has(`customer_id = ${anna}`)))
      await put({
        customer_id: anna,
        user_id: null,
        username: '',
        email: 'cezary@example.test',
        first_name: 'Cezary',
      });
    // A row of WooCommerce for a guest comes later, from a background job; here it is at once. The report of
    // the plugin counts it among her rows of analytics.
    const guestAdded = !(await has("user_id IS NULL AND email = 'Anna@Example.test'"));
    if (guestAdded)
      await put({
        customer_id:
          Number((await shop.sql(`SELECT MAX(customer_id) AS m FROM ${lookup}`))[0].m) + 1,
        user_id: null,
        username: '',
        email: 'Anna@Example.test',
        first_name: 'Anna',
      });
    const table = () =>
      shop.sql(`SELECT * FROM ${lookup} ORDER BY customer_id`).then((r) => JSON.stringify(r));
    const lookupBefore = await table();
    const before = await content();
    // The engine looks too, as a shop of ours would run it: how many questions a person gets. Only said.
    const work = join(shop.dir, `engine-${mode}`);
    mkdirSync(work, { recursive: true });
    const stonekeep = engineCli(work, url);
    writeFileSync(join(work, 'stonekeep.connector.yaml'), stonekeep(['shop', 'config']).out);
    const dry = stonekeep(['delete', '--subject-env', 'KTO', '--json'], { KTO: String(anna) });
    const plan = dry.out.trim() === '' ? {} : JSON.parse(dry.out);
    say(
      `       steps of the engine: ${(part(plan, 'steps') ?? [])
        .filter((s) => s.rows > 0)
        .map((s) => `${s.table.slice(PREFIX.length)} ${s.action} ${s.rows}`)
        .join(', ')}`,
    );
    say(
      `       questions of the engine: uncovered ${(part(plan, 'uncovered') ?? []).length}, decisions ${(part(plan, 'decisions') ?? []).length} (exit ${dry.code}): ${(
        part(plan, 'uncovered') ?? []
      )
        .map(
          (u) =>
            `${u.table.slice(PREFIX.length)} ${u.reason}${u.why ? ` (${u.why})` : ''}${(u.columns ?? []).length > 0 ? ` [${u.columns.join(' ')}]` : ''}`,
        )
        .sort()
        .join(', ')}`,
    );
    // Whose row of wc_customer_lookup the engine takes: its step, its copy, and an apply that is refused.
    const step = (part(plan, 'steps') ?? []).find(
      (s) => s.table === `${PREFIX}wc_customer_lookup` && s.rows > 0,
    );
    say(`       wc_customer_lookup in the plan: ${JSON.stringify(step ?? null)}`);
    const zip = join(work, 'kopia.zip');
    const exported = stonekeep(['export', '--subject-env', 'KTO', '-o', zip], {
      KTO: String(anna),
    });
    if (!existsSync(zip)) {
      // The copy asks about the row first. As a person who keeps it in her copy would answer, in a folder of its own.
      say(
        `       the copy asks first (exit ${exported.code}): ${exported.out.replace(/\s+/g, ' ').slice(0, 300)}`,
      );
      const kept = join(work, 'kopia');
      mkdirSync(kept, { recursive: true });
      const config = readFileSync(join(work, 'stonekeep.connector.yaml'), 'utf8');
      const line = `  ${PREFIX}wc_customer_lookup:\n`;
      writeFileSync(
        join(kept, 'stonekeep.connector.yaml'),
        config.includes(line)
          ? config.replace(
              line,
              `${line}    copyRows: [{ column: customer_id, action: keep, reason: to jej wiersz }]\n`,
            )
          : config,
      );
      engineCli(kept, url)(['export', '--subject-env', 'KTO', '-o', zip], { KTO: String(anna) });
    }
    const files = existsSync(zip) ? unzipSync(readFileSync(zip)) : {};
    const file = files[`data/${PREFIX}wc_customer_lookup.json`];
    const copied = file === undefined ? [] : JSON.parse(strFromU8(file)).rows;
    const all = JSON.parse(await table());
    const ids = (rows) => rows.map((x) => Number(x.customer_id)).sort((x, y) => x - y);
    say(
      `       wc_customer_lookup: ${all.map((x) => `${x.customer_id}/${x.user_id ?? 'NULL'}/${x.first_name}`).join(' ')}; her id ${anna}; copied ${ids(copied).join(' ')}`,
    );
    check(
      'the engine takes from wc_customer_lookup the row whose user_id is hers, and only it',
      [step?.rows ?? 0, ids(copied)],
      [1, ids(all.filter((x) => Number(x.user_id) === anna))],
    );
    const tried = stonekeep(['delete', '--apply', '--subject-env', 'KTO'], { KTO: String(anna) });
    check(
      'an apply into the database of the shop is refused, and wc_customer_lookup stays byte for byte',
      [tried.code === 0, await table()],
      [false, lookupBefore],
    );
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
      ...{
        tokens: 1,
        downloads: 2,
        sessions: 0,
        analytics: guestAdded ? 2 : 1,
        unknown_extension: null,
      },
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
            { input: `bartek@example.test\n${made.users.bartek}\n` },
          ),
        ),
      ).orders,
      1,
    );
  }

  say('\n== more than ten orders (WooCommerce issue 70568)');
  php('seed.php', ['hpos']);
  const many = last(php('people.php', ['12']));
  const total = many.orders.account.length + 1;
  check('all are counted', counts(report(many.users.anna)).orders, total);
  php('native.php', ['erase', EMAIL, 'yes']);
  const skipped = report(many.users.anna);
  const still = counts(skipped).orders;
  say(`       the eraser of WooCommerce left ${still} of ${total} orders after one complete run`);
  check('the new report shows what was skipped', still > 0, true);

  const log = readFileSync(env.SP_LOG, 'utf8')
    .split('\n')
    .filter((l) => /stonekeep/i.test(l));
  check('no PHP message of the plugin', log, []);
} finally {
  await shop.end();
}
