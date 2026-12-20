/** What both proofs need: a throw-away database and folder, PHP, and a list of checks. */
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** One line on the screen. */
export const say = (text) => process.stdout.write(`${text}\n`);
export const complain = (text) => process.stderr.write(`${text}\n`);

export const here = dirname(fileURLToPath(import.meta.url));
export const root = join(here, '..', '..');
const mysql = createRequire(join(root, 'packages/core/package.json'))('mysql2/promise');
const { PHP = 'php', PHP_EXT, STONEKEEP_TEST_MARIADB_URL: ADMIN } = process.env;

/** `needs`: environment variables with the unpacked programs. */
/**
 * Is the unpacked program whole? Windows cleans its temporary folder by the date of the files, and an
 * archive gives back old dates: then PHP dies in the middle without a word.
 */
export function whole(name, folder, files) {
  const there = readdirSync(folder, { recursive: true, withFileTypes: true }).filter((f) =>
    f.isFile(),
  ).length;
  if (there >= files) return;
  complain(
    `${name}: ${there} of ${files} files are there, so it was cleaned up or not unpacked completely. Unpack it again, outside of the temporary folder: ${folder}`,
  );
  process.exit(2);
}
export function throwAway(name, needs, scripts) {
  const missing = [...needs, 'STONEKEEP_TEST_MARIADB_URL'].filter((v) => !process.env[v]);
  if (missing.length > 0) {
    complain(`Set ${missing.join(', ')}. See the top of this file.`);
    process.exit(2);
  }
  const admin = new URL(ADMIN);
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(admin.hostname)) {
    complain('Only a test server on this computer: the script creates and drops a database.');
    process.exit(2);
  }
  const id = `${name}_${process.pid.toString(36)}_${Date.now().toString(36)}`;
  const dir = mkdtempSync(join(tmpdir(), `sk-${name}-`));
  const env = {
    ...process.env,
    SP_DB: `sk_sklepy_${id}`,
    SP_USER: `sk_s_${id}`.slice(0, 32),
    SP_PASSWORD: randomBytes(16).toString('hex'),
    SP_HOST: `${admin.hostname}:${admin.port || 3306}`,
    SP_DIR: join(dir, 'www'),
    SP_LOG: join(dir, 'debug.log'),
    // Whatever wants to reach another computer gets "connection refused" at once.
    ...Object.fromEntries(
      ['http_proxy', 'https_proxy', 'HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY'].map((k) => [
        k,
        'http://127.0.0.1:9',
      ]),
    ),
    NO_PROXY: '',
    ...(PHP_EXT ? { OPENSSL_CONF: join(PHP_EXT, '..', 'extras', 'ssl', 'openssl.cnf') } : {}),
  };
  const slash = (p) => p.replaceAll('\\', '/');
  const ini = join(dir, 'php.ini');
  mkdirSync(join(dir, 'cache'));
  const modules = 'mysqli pdo_mysql openssl mbstring curl gd intl zip fileinfo exif soap'.split(
    ' ',
  );
  writeFileSync(
    ini,
    [
      ...(PHP_EXT
        ? [
            `extension_dir="${slash(PHP_EXT)}"`,
            ...modules.map((m) => `extension=${m}`),
            'zend_extension=opcache',
          ]
        : []),
      ...['opcache.enable_cli=1', `opcache.file_cache="${slash(join(dir, 'cache'))}"`],
      ...['memory_limit=512M', 'max_input_vars=20000', 'date.timezone=Europe/Warsaw'],
      // PrestaShop switches the display of errors off, so the log is the only place that names one.
      ...['display_errors=stderr', 'log_errors=1', 'zend.exception_ignore_args=1'],
      `error_log="${slash(join(dir, 'php.log'))}"`,
      'disable_functions=mail,fsockopen,pfsockopen',
    ].join('\n'),
  );
  const sql = async (text) => {
    const c = await mysql.createConnection({ uri: ADMIN, multipleStatements: true });
    try {
      return (await c.query(text))[0];
    } finally {
      await c.end();
    }
  };
  const php = (script, args = [], { input = '', cwd, done } = {}) => {
    const at = script.includes('/') ? script : join(here, scripts, script);
    const r = spawnSync(PHP, ['-c', ini, at, ...args], {
      ...{ env, input, cwd, encoding: 'utf8', maxBuffer: 50_000_000 },
    });
    // PrestaShop can end with an error after it said that it is installed.
    if (r.status !== 0 && !(done && r.stdout.includes(done))) {
      const log = join(dir, 'php.log');
      const said = `${r.stderr}${r.stdout} ${existsSync(log) ? readFileSync(log, 'utf8').slice(-700) : ''}`;
      const text = said
        .replace(/<(?:style|script)[\s\S]*?<\/(?:style|script)>|<[^>]*>/g, ' ')
        .replace(/\s+/g, ' ');
      throw new Error(
        `${script}, exit ${r.status ?? r.signal}: ${(text.trim() || said).slice(0, 900)}`,
      );
    }
    return r.stdout.trim();
  };
  const list = { passed: 0, failed: 0 };
  const check = (what, got, wanted) => {
    const ok = JSON.stringify(got) === JSON.stringify(wanted);
    list[ok ? 'passed' : 'failed'] += 1;
    say(`${ok ? 'OK    ' : 'FAILED'} ${what}`);
    if (!ok)
      say(`         got    ${JSON.stringify(got)}\n         wanted ${JSON.stringify(wanted)}`);
  };
  return {
    ...{ dir, env, sql, php, check },
    url: `mysql://${env.SP_USER}:${env.SP_PASSWORD}@${env.SP_HOST}/${env.SP_DB}`,
    create: (charset) =>
      sql(
        `CREATE DATABASE ${env.SP_DB} CHARACTER SET ${charset}; CREATE USER ${env.SP_USER}@'127.0.0.1' IDENTIFIED BY '${env.SP_PASSWORD}';
         GRANT ALL ON ${env.SP_DB}.* TO ${env.SP_USER}@'127.0.0.1'; GRANT PROCESS ON *.* TO ${env.SP_USER}@'127.0.0.1'`,
      ),
    /** Checksums of all tables but `except`, to prove that nothing was changed. */
    async content(except = /$^/) {
      const tables = (
        await sql(
          `SELECT TABLE_NAME AS t FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${env.SP_DB}' ORDER BY 1`,
        )
      ).filter(({ t }) => !except.test(t));
      const sums = await sql(
        `CHECKSUM TABLE ${tables.map(({ t }) => `${env.SP_DB}.${t}`).join(', ')}`,
      );
      return sums.map((s) => `${s.Table} ${s.Checksum}`);
    },
    async end() {
      if (process.env.KEEP === '1') say(`kept: ${dir} ${env.SP_DB}`);
      else {
        await sql(
          `DROP DATABASE IF EXISTS ${env.SP_DB}; DROP USER IF EXISTS ${env.SP_USER}@'127.0.0.1'`,
        );
        rmSync(dir, { recursive: true, force: true });
      }
      say(`\n${list.passed} passed, ${list.failed} failed`);
      process.exitCode = list.failed === 0 && list.passed > 0 ? 0 : 1;
    },
  };
}

export const last = (text) => JSON.parse(text.split('\n').at(-1));
