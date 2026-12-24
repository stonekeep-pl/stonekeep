/**
 * Why rights through a role fail on MySQL 8.0 and not on 8.4: one file, plain SQL through mysql2, under a
 * minute. It tells the possible causes apart on the server it is given, and prints only what it asked.
 *
 *   STONEKEEP_TEST_MYSQL_URL=mysql://root:…@127.0.0.1:3306/ node tools/mysql-proof/roles-80.mjs
 *
 * Every database, login and role it makes starts with `sk_r80`, and all of them are dropped at the end, also
 * after a failure. Passwords of its logins are random and never printed. MySQL only: MariaDB names roles
 * otherwise, and passes these tests anyway.
 *
 * For each way of holding the rights it asks four things:
 *   connect  connecting with the database as the default one (what the program does)
 *   query    connecting without it, then reading a table by its full name
 *   all      the same after `SET ROLE ALL`: is the role there, but not yet active at the check?
 *   seen     whether information_schema shows the table
 *   use      connecting without it, `USE` it, read the table by its bare name, then `SELECT DATABASE()`
 *            (what the program does since 24.12): `ok` names the database the session stands in
 * and prints CURRENT_ROLE() and the grants of the session. Causes it separates:
 *   1. the check of the default database at connect comes before the default role is active
 *      (connect fails, query works);
 *   2. a grant on a name with `\_` or on a pattern does not count through a role at all
 *      (form E or P fails through a role, form L and U work; the same forms work on the login itself);
 *   3. nesting (only "role in role" fails);
 *   4. a login whose own rights were taken away first (only "revoked first" fails);
 *   5. the login's own exact grant together with a role on a pattern (H5);
 *   6. what the tests add to every login: a global PROCESS of its own, and the host as the server sees the
 *      client (`USER()`) instead of `%`.
 */
import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const say = (text) => process.stdout.write(`${text}\n`);
const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const fromCore = createRequire(join(root, 'packages/core/package.json'));
const { default: mysql } = await import(pathToFileURL(fromCore.resolve('mysql2/promise')).href);

const url = process.env.STONEKEEP_TEST_MYSQL_URL;
if (!url) {
  process.stderr.write('Set STONEKEEP_TEST_MYSQL_URL to an administrator of the server.\n');
  process.exit(2);
}
const admin = await mysql.createConnection({
  uri: url,
  multipleStatements: true,
  allowPublicKeyRetrieval: true,
});
const [[about]] = await admin.query(
  'SELECT VERSION() AS v, @@version_compile_os AS os, @@version_comment AS made',
);
if (/mariadb/i.test(about.v)) {
  process.stderr.write('MariaDB: not what this script is for.\n');
  process.exit(2);
}
const [vars] = await admin.query(
  "SHOW GLOBAL VARIABLES WHERE Variable_name IN ('partial_revokes', 'activate_all_roles_on_login', 'mandatory_roles', 'lower_case_table_names', 'sql_mode', 'default_password_lifetime')",
);
say(`server  ${about.v} · ${about.made} · ${about.os}`);
for (const v of vars) say(`        ${v.Variable_name} = ${v.Value}`);

const tag = randomBytes(3).toString('hex');
// With `_` in the name, as the databases of the tests and of hostings have it; and without, as the minimal case.
const UNDER = `sk_r80_${tag}`;
const PLAIN = `skr80${tag}`;
const host = new URL(url).hostname === 'localhost' ? 'localhost' : '%';
const [[me]] = await admin.query("SELECT SUBSTRING_INDEX(USER(), '@', -1) AS h");
/** The host of the client as the server sees it: the tests create their logins there. */
const seen = me.h;
say(`        this client is seen as ${seen}`);
const esc = (n) => n.replaceAll('_', '\\_');
const FORMS = {
  L: { db: PLAIN, on: PLAIN, says: 'a name without `_`' },
  U: { db: UNDER, on: UNDER, says: 'the name, `_` not escaped' },
  E: { db: UNDER, on: esc(UNDER), says: 'the name, `_` escaped (as the tests)' },
  P: { db: UNDER, on: `${esc(UNDER.slice(0, UNDER.lastIndexOf('_') + 1))}%`, says: 'a pattern' },
};
const made = { users: [], roles: [] };
const q = (s) => `\`${s.replaceAll('`', '``')}\``;
const who = (u, at = host) => `'${u}'@'${at}'`;

/** One way of holding the rights. `own`: grants of the login; `roles`: outermost first, the last holds `role`. */
const CASES = [];
for (const f of Object.keys(FORMS)) {
  CASES.push({ name: `login itself, ${f}`, form: f, own: [[f, 'ALL']], roles: [] });
  CASES.push({ name: `default role, ${f}`, form: f, own: [], roles: [[f, 'ALL']], depth: 1 });
  CASES.push({ name: `role in role, ${f}`, form: f, own: [], roles: [[f, 'ALL']], depth: 2 });
}
CASES.push({
  name: 'default role, E, revoked first',
  form: 'E',
  own: [],
  roles: [['E', 'ALL']],
  depth: 1,
  revoked: true,
});
CASES.push({
  name: 'default role, L, revoked first',
  form: 'L',
  own: [],
  roles: [['L', 'ALL']],
  depth: 1,
  revoked: true,
});
CASES.push({
  name: 'H5: login E ALL, default role P',
  form: 'E',
  own: [['E', 'ALL']],
  roles: [['P', 'SELECT, SHOW VIEW, UPDATE, DELETE']],
  depth: 1,
});
CASES.push({ name: 'H5 without the role', form: 'E', own: [['E', 'ALL']], roles: [] });
for (const f of ['L', 'E']) {
  CASES.push({
    name: `default role, ${f}, own PROCESS`,
    form: f,
    own: [],
    roles: [[f, 'ALL']],
    depth: 1,
    process: true,
  });
  CASES.push({
    name: `default role, ${f}, seen host`,
    form: f,
    own: [],
    roles: [[f, 'ALL']],
    depth: 1,
    at: true,
  });
}
CASES.push({
  name: 'as the tests: E, PROCESS, seen host',
  form: 'E',
  own: [['E', 'USAGE']],
  roles: [['E', 'ALL']],
  depth: 1,
  process: true,
  at: true,
});
CASES.push({
  name: 'as the tests: in a role, same',
  form: 'E',
  own: [['E', 'USAGE']],
  roles: [['E', 'ALL']],
  depth: 2,
  process: true,
  at: true,
});
CASES.push({
  name: 'as the tests: H5',
  form: 'E',
  own: [['E', 'ALL']],
  roles: [['P', 'SELECT, SHOW VIEW, UPDATE, DELETE']],
  depth: 1,
  process: true,
  at: true,
});

const results = [];
const started = Date.now();
try {
  for (const db of [UNDER, PLAIN])
    await admin.query(
      `CREATE DATABASE ${q(db)}; CREATE TABLE ${q(db)}.t (id int PRIMARY KEY); INSERT INTO ${q(db)}.t VALUES (1)`,
    );
  for (const [i, c] of CASES.entries()) {
    const user = `sk_r80_${tag}_u${i}`;
    const at = c.at ? seen : host;
    const login = who(user, at);
    const password = randomBytes(18).toString('base64url');
    made.users.push(user);
    await admin.query(`CREATE USER ${login} IDENTIFIED BY '${password}'`);
    if (c.process) await admin.query(`GRANT PROCESS ON *.* TO ${login}`);
    if (c.revoked)
      await admin.query(
        `GRANT ALL ON ${q(FORMS[c.form].on)}.* TO ${login}; REVOKE ALL PRIVILEGES, GRANT OPTION FROM ${login}`,
      );
    for (const [f, rights] of c.own)
      await admin.query(`GRANT ${rights} ON ${q(FORMS[f].on)}.* TO ${login}`);
    if (c.roles.length > 0) {
      const chain = Array.from({ length: c.depth }, (_, k) => `sk_r80_${tag}_r${i}_${k}`);
      made.roles.push(...chain);
      for (const r of chain) await admin.query(`CREATE ROLE '${r}'`);
      const last = chain.at(-1);
      for (const [f, rights] of c.roles)
        await admin.query(`GRANT ${rights} ON ${q(FORMS[f].on)}.* TO '${last}'`);
      for (let k = 1; k < chain.length; k++)
        await admin.query(`GRANT '${chain[k]}' TO '${chain[k - 1]}'`);
      await admin.query(
        `GRANT '${chain[0]}' TO ${login}; SET DEFAULT ROLE '${chain[0]}' TO ${login}`,
      );
    }
    const db = FORMS[c.form].db;
    const base = new URL(url);
    base.username = user;
    base.password = password;
    base.pathname = '/';
    const withDb = new URL(base);
    withDb.pathname = `/${db}`;
    const out = {
      case: c.name,
      connect: '',
      use: '',
      query: '',
      all: '',
      seen: '',
      role: '',
      grants: [],
    };
    const attempt = async (fn) => {
      try {
        return await fn();
      } catch (e) {
        return e.code ?? e.message;
      }
    };
    out.connect = await attempt(async () => {
      const x = await mysql.createConnection({ uri: withDb.href, allowPublicKeyRetrieval: true });
      await x.query('SELECT count(*) FROM t');
      await x.end();
      return 'ok';
    });
    out.use = await attempt(async () => {
      const x = await mysql.createConnection({ uri: base.href, allowPublicKeyRetrieval: true });
      try {
        await x.query(`USE ${q(db)}`);
        await x.query('SELECT count(*) FROM t');
        const [[d]] = await x.query('SELECT DATABASE() AS d');
        return `ok ${d.d === db ? 'same' : `OTHER: ${d.d}`}`;
      } finally {
        await x.end();
      }
    });
    const plain = await attempt(() =>
      mysql.createConnection({ uri: base.href, allowPublicKeyRetrieval: true }),
    );
    if (typeof plain === 'string') out.query = plain;
    else {
      out.query = await attempt(
        async () => (await plain.query(`SELECT count(*) FROM ${q(db)}.t`), 'ok'),
      );
      const [[r]] = await plain.query('SELECT CURRENT_ROLE() AS r');
      out.role = r.r;
      const [[s]] = await plain.query(
        'SELECT count(*) AS n FROM information_schema.TABLES WHERE TABLE_SCHEMA = ?',
        [db],
      );
      out.seen = Number(s.n) > 0 ? 'yes' : 'no';
      const [g] = await plain.query('SHOW GRANTS');
      out.grants = g.map((row) => Object.values(row)[0].replace(` TO \`${user}\`@\`${at}\``, ''));
      out.all = await attempt(async () => {
        await plain.query('SET ROLE ALL');
        await plain.query(`SELECT count(*) FROM ${q(db)}.t`);
        return 'ok';
      });
      await plain.end();
    }
    results.push(out);
  }
} finally {
  for (const u of made.users)
    await admin.query(`DROP USER IF EXISTS ${who(u)}, ${who(u, seen)}`).catch(() => undefined);
  for (const r of made.roles)
    await admin.query(`DROP ROLE IF EXISTS '${r}'`).catch(() => undefined);
  for (const db of [UNDER, PLAIN])
    await admin.query(`DROP DATABASE IF EXISTS ${q(db)}`).catch(() => undefined);
  await admin.end();
}

say(
  '\nforms   ' +
    Object.entries(FORMS)
      .map(([k, f]) => `${k}: ${f.says}`)
      .join(' · '),
);
const pad = (s, n) => String(s).padEnd(n);
say(
  `\n${pad('case', 34)} ${pad('connect', 26)} ${pad('use', 26)} ${pad('query', 26)} ${pad('all', 26)} ${pad('seen', 5)} current role`,
);
for (const r of results)
  say(
    `${pad(r.case, 34)} ${pad(r.connect, 26)} ${pad(r.use, 26)} ${pad(r.query, 26)} ${pad(r.all, 26)} ${pad(r.seen, 5)} ${r.role}`,
  );
say('\ngrants of the session (without SET ROLE):');
for (const r of results) say(`  ${r.case}:\n    ${r.grants.join('\n    ')}`);
say(
  `\n${results.length} cases in ${((Date.now() - started) / 1000).toFixed(1)} s; everything made here is dropped.`,
);
