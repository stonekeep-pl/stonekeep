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
import { clearTimeout } from 'node:timers';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** The last line on the screen says where a proof was when its time was over. */
let at = 'the start';
/** One line on the screen. */
export const say = (text) => {
  if (text.trim() !== '') at = text.trim().split('\n').at(-1);
  process.stdout.write(`${text}\n`);
};
export const complain = (text) => process.stderr.write(`${text}\n`);

export const here = dirname(fileURLToPath(import.meta.url));
export const root = join(here, '..', '..');
const mysql = createRequire(join(root, 'packages/core/package.json'))('mysql2/promise');
const { PHP = 'php', PHP_EXT, STONEKEEP_TEST_MARIADB_URL: ADMIN } = process.env;

// Nothing here may wait for ever: one step has 15 minutes, the whole proof an hour.
const { STEP_SECONDS = '900', PROOF_SECONDS = '3600' } = process.env;
const end = Date.now() + Number(PROOF_SECONDS) * 1000;
const left = () => Math.max(1, Math.min(Number(STEP_SECONDS) * 1000, end - Date.now()));
let stopped;
const over = (step, ms) => {
  stopped = `the time is over (${Math.ceil(ms / 1000)} s) in the step: ${step}, after "${at}"`;
  return new Error(stopped);
};
/** A program with a limit of time. A timer here could not stop it, because it would never get its turn. */
export function run(step, program, args, options) {
  const limit = left();
  const r = spawnSync(program, args, { ...options, timeout: limit, killSignal: 'SIGKILL' });
  if (r.error?.code === 'ETIMEDOUT') throw over(step, limit);
  if (r.error) throw r.error;
  return r;
}
/** The same for questions to the database. */
export async function within(step, connection, work, limit = left()) {
  let timer;
  const late = new Promise((_, reject) => {
    timer = setTimeout(() => {
      connection.destroy();
      reject(over(step, limit));
    }, limit);
  });
  try {
    return await Promise.race([work(), late]);
  } finally {
    clearTimeout(timer);
  }
}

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
/** `needs`: environment variables with the unpacked programs. */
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
  const sql = async (text, limit) => {
    const c = await mysql.createConnection({ uri: ADMIN, multipleStatements: true });
    const ask = async () => {
      const [rows] = await c.query(text);
      await c.end();
      return rows;
    };
    return within(`SQL ${text.trim().slice(0, 40)}…`, c, ask, limit).catch((error) => {
      c.destroy();
      throw error;
    });
  };
  const php = (script, args = [], { input = '', cwd, done } = {}) => {
    const file = script.includes('/') ? script : join(here, scripts, script);
    const r = run(`php ${script} ${args[0] ?? ''}`.trim(), PHP, ['-c', ini, file, ...args], {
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
          // Cleaning up has a time of its own, also when that of the proof is over.
          120_000,
        );
        rmSync(dir, { recursive: true, force: true });
      }
      if (stopped) {
        list.failed += 1;
        say(`FAILED ${stopped}`);
      }
      say(`\n${list.passed} passed, ${list.failed} failed`);
      process.exitCode = list.failed === 0 && list.passed > 0 ? 0 : 1;
    },
  };
}

export const last = (text) => JSON.parse(text.split('\n').at(-1));

/** The command line of Stonekeep from its sources in `work`, with the rights of the shop's own login. */
export const engineCli =
  (work, url) =>
  (args, values = {}) => {
    const r = run(
      `stonekeep ${args.slice(0, 2).join(' ')}`,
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
export const part = (value, name) => {
  if (value === null || typeof value !== 'object') return undefined;
  if (name in value) return value[name];
  for (const v of Object.values(value)) {
    const found = part(v, name);
    if (found !== undefined) return found;
  }
  return undefined;
};
