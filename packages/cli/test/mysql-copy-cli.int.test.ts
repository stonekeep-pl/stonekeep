/**
 * What a person does on a shop with MySQL or MariaDB, through the command line and nothing else: look at the
 * plan of a copy and get the file, look at the plan of a deletion and run it with its code. For a while no
 * confirmed copy could be made on these servers, and every test of the connector alone was green.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  mysqlHarness,
  run as sql,
  SERVERS,
  type Place,
} from '../../core/test/integration/mysql-harness.js';
import { MysqlSession } from '../../core/src/engine/mysql.js';
import { EXIT_STOPPED } from '../src/engine-commands.js';
import type { Io } from '../src/index.js';
import { main as program } from '../src/index.js';
import { main } from './agreed.js';

const { strFromU8, unzipSync } = createRequire(new URL('../../core/package.json', import.meta.url))(
  'fflate',
) as typeof import('fflate');
const SHOP = `CREATE TABLE klienci (id int PRIMARY KEY, email varchar(190), imie varchar(60));
  INSERT INTO klienci VALUES (1, 'anna@example.test', 'Anna'), (2, 'bartek@example.test', 'Bartek');
  CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int NOT NULL, adres varchar(190), FOREIGN KEY (klient_id) REFERENCES klienci (id));
  INSERT INTO zamowienia VALUES (10, 1, 'ulica Anny'), (11, 1, 'Łódź, Żabia 1'), (20, 2, 'ulica Bartka');`;
const plain = Object.getOwnPropertyDescriptor(MysqlSession.prototype, 'query')
  ?.value as MysqlSession['query'];

// Without a server the file would have no test at all, and that is an error, not a skip.
if (SERVERS.length === 0)
  it.skip('MySQL and MariaDB: not proven, no server was given (STONEKEEP_TEST_MYSQL_URL, STONEKEEP_TEST_MARIADB_URL)', () =>
    undefined);

describe.skipIf(SERVERS.length === 0).each(SERVERS)('$name', (server) => {
  const harness = mysqlHarness(server);
  const dir = mkdtempSync(join(tmpdir(), `stonekeep-copy-${server.name}-`));
  const zip = join(dir, 'kopia.zip');
  let p: Place;
  afterAll(async () => {
    await harness.stop();
    rmSync(dir, { recursive: true, force: true });
  });
  beforeEach(async () => {
    rmSync(zip, { force: true });
    p = await harness.place();
    await sql(p.admin, SHOP);
    writeFileSync(
      join(dir, 'stonekeep.connector.yaml'),
      `version: 1\nconnector: ${server.name}\nsubject: { table: klienci, key: id }\n`,
    );
    writeFileSync(join(dir, 'stonekeep-datamap.json'), JSON.stringify({ version: 1, fields: [] }));
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const run = async (
    ...argv: string[]
  ): Promise<{ code: number; stdout: string; stderr: string }> => {
    let [stdout, stderr] = ['', ''];
    const code = await main(argv, {
      stdout: (t) => (stdout += t),
      stderr: (t) => (stderr += t),
      cwd: dir,
      env: { STONEKEEP_DATABASE_URL: p.url, KTO: '1' },
    } satisfies Io);
    return { code, stdout, stderr };
  };
  const EXPORT = ['export', '--subject-env', 'KTO'];
  const DELETE = ['delete', '--subject-env', 'KTO'];
  const inZip = (): string =>
    Object.values(unzipSync(readFileSync(zip)))
      .map((f) => strFromU8(f))
      .join('\n');
  const people = async (): Promise<unknown[]> =>
    (await sql<{ id: number }>(p.admin, 'SELECT id FROM klienci ORDER BY id')).map((r) => r.id);

  it('names the database, and changes it only when a person says that name back', async () => {
    const { hostname, port, pathname, password } = new URL(p.url);
    const name = decodeURIComponent(pathname.slice(1));
    const here = async (argv: string[], ask?: Io['ask']) => {
      let [stdout, stderr] = ['', ''];
      const code = await program([...DELETE, ...argv], {
        stdout: (t) => (stdout += t),
        stderr: (t) => (stderr += t),
        cwd: dir,
        env: { STONEKEEP_DATABASE_URL: p.url, KTO: '1' },
        ...(ask ? { ask } : {}),
      });
      return { code, stdout, stderr };
    };
    const plan = join(dir, `plan-${name}.json`);
    const dry = await here(['-o', plan]);
    expect(dry.stdout).toMatch(new RegExp(`Baza danych: „${name}” \\((?:MySQL|MariaDB)\\)`));
    expect(dry.stdout).toContain(`${hostname}:${port}`);
    const saved = JSON.parse(readFileSync(plan, 'utf8')) as { target: Record<string, unknown> };
    expect(saved.target).toMatchObject({ server: server.name, database: name, port: Number(port) });
    if (password !== '') expect(JSON.stringify(saved)).not.toContain(password);

    const silent = await here(['--apply', '--plan', plan]);
    expect([silent.code, await people()]).toEqual([2, [1, 2]]);
    expect(silent.stderr).toContain('--database');
    const other = await here(['--apply', '--plan', plan, '--database', `${name}_kopia`]);
    expect([other.code, await people()]).toEqual([2, [1, 2]]);
    const yes = await here(['--apply', '--plan', plan], () => Promise.resolve('tak'));
    expect([yes.code, await people()]).toEqual([5, [1, 2]]);
    const typed = await here(['--apply', '--plan', plan], () => Promise.resolve(name));
    expect([typed.code, await people()]).toEqual([0, [2]]);
  });

  it('a copy: the plan, then the file with her rows and nobody else in it', async () => {
    const dry = await run(...EXPORT, '--dry-run');
    expect([dry.code, dry.stderr, existsSync(zip)]).toEqual([0, '', false]);
    expect(dry.stdout).toMatch(/zamowienia +2 wiersze/);
    const only = `Przeszukano tylko bazy, które widzi to konto: ${p.name}. O innych bazach`;
    expect(dry.stdout).toContain(only);
    const real = await run(...EXPORT, '-o', 'kopia.zip');
    expect([real.code, real.stderr, existsSync(zip)]).toEqual([0, '', true]);
    for (const hers of ['anna@example.test', 'ulica Anny', 'Łódź, Żabia 1'])
      expect(inZip()).toContain(hers);
    expect(inZip()).not.toMatch(/bartek|Bartka/i);
    // Who opens the file later reads there for which databases "complete" was said.
    const manifest = Object.entries(unzipSync(readFileSync(zip))).find(([f]) =>
      f.endsWith('manifest.json'),
    );
    expect(JSON.parse(strFromU8(manifest?.[1] ?? new Uint8Array()))).toMatchObject({
      complete: true,
      databases: [p.name],
    });
  });

  it('a copy: a row that came after the plan was shown stops it, and no file is made', async () => {
    let transactions = 0;
    vi.spyOn(MysqlSession.prototype, 'query').mockImplementation(async function (
      this: MysqlSession,
      ...args
    ) {
      const text = typeof args[0] === 'string' ? args[0] : args[0].text;
      // Two for the plan on the screen (the rehearsal and the plan itself), then those of the file.
      if (text.startsWith('START TRANSACTION') && (transactions += 1) === 3)
        await sql(p.admin, "INSERT INTO zamowienia VALUES (12, 1, 'nowe')");
      return plain.apply(this, args);
    });
    const r = await run(...EXPORT, '-o', 'kopia.zip');
    expect([transactions > 2, r.code, existsSync(zip)]).toEqual([true, EXIT_STOPPED, false]);
    expect(r.stderr).toContain('Od pokazania planu baza się zmieniła (zamowienia)');
  });

  it('a deletion: the plan, its code, the run with that code, and the same code a second time', async () => {
    const dry = await run(...DELETE, '--mode', 'delete');
    const code = /plan1-[0-9a-z]+-[0-9a-f]+-[0-9a-f]+/.exec(dry.stdout)?.[0] ?? '';
    expect([dry.code, dry.stderr, code === '']).toEqual([0, '', false]);
    expect(await people()).toEqual([1, 2]);
    const real = await run(...DELETE, '--mode', 'delete', '--apply', '--plan', code);
    expect(real.code).toBe(0);
    // Said as soon as COMMIT was answered, for a run that dies before its report.
    expect(real.stderr).toMatch(/^Jeśli ten przebieg [^\n]*--finish-earlier-erasure \S+\n$/);
    const label = server.name === 'mariadb' ? 'MariaDB' : 'MySQL';
    expect(real.stdout).toContain(`[${label}]`);
    // The list of the request names the same server; only lines to paste say `connector: postgres`.
    expect(real.stdout).toMatch(new RegExp(`^  ${label} +klienci `, 'm'));
    expect(real.stdout).not.toMatch(/^ {2}postgres /m);
    expect(await people()).toEqual([2]);
    expect(await sql(p.admin, 'SELECT id FROM zamowienia')).toEqual([{ id: 20 }]);
    await run(...DELETE, '--mode', 'delete', '--apply', '--plan', code);
    expect(await people()).toEqual([2]);
  });

  it('an accepted function: the printed line is the whole answer, until the function is another one', async () => {
    const WRITER = (n: number): string =>
      `CREATE FUNCTION wyslij (x int) RETURNS int DETERMINISTIC MODIFIES SQL DATA BEGIN SET SESSION sql_safe_updates = 0; RETURN x + ${n}; END`;
    await sql(
      p.admin,
      `CREATE TABLE slad (kto int) ENGINE=MyISAM; ${WRITER(1)}; CREATE TRIGGER t AFTER DELETE ON klienci FOR EACH ROW SET @x = wyslij(OLD.id)`,
    );
    await sql(
      server.admin,
      server.name === 'mysql'
        ? `GRANT SHOW_ROUTINE ON *.* TO ${p.login}`
        : `GRANT SELECT ON mysql.proc TO ${p.login}`,
    );
    const config = join(dir, 'stonekeep.connector.yaml');
    const yaml = readFileSync(config, 'utf8');
    const plan = async (approvals = ''): Promise<{ stdout: string; line: string }> => {
      writeFileSync(config, `${yaml}${approvals}\n`);
      const { stdout } = await run(...DELETE, '--mode', 'delete');
      const line = /retentionApprovals: \[.*?\](?=\.)/s.exec(stdout)?.[0] ?? '';
      return { stdout, line: line.replaceAll('RRRR-MM-DD', '2026-01-01') };
    };
    const first = await plan();
    expect(first.line).toMatch(/trigger-function:wyslij#[0-9a-f]{16}/);
    expect(first.stdout).not.toContain('od akceptacji');
    expect((await plan(first.line)).stdout).not.toContain('ODMOWA');

    await sql(p.admin, `DROP FUNCTION wyslij; ${WRITER(2)}`);
    const changed = await plan(first.line);
    expect(changed.stdout).toContain('Zmieniona od akceptacji: wyslij.');
    expect(changed.line).not.toBe(first.line);
    const unmarked = await plan(first.line.replace(/#[0-9a-f]{16}/, ''));
    expect(unmarked.stdout).toContain('Bez znacznika treści w konfiguracji: wyslij.');

    const { stdout } = await plan(changed.line);
    const code = /plan1-[0-9a-z]+-[0-9a-f]+-[0-9a-f]+/.exec(stdout)?.[0] ?? '';
    const real = await run(...DELETE, '--mode', 'delete', '--apply', '--plan', code);
    expect([real.code, await people()]).toEqual([0, [2]]);
  });

  it('a procedure in a database this login does not see is named, and no line offered that cannot help', async () => {
    const other = await harness.place();
    await sql(other.admin, 'CREATE PROCEDURE p (x int) BEGIN END');
    await sql(
      p.admin,
      `CREATE TRIGGER t AFTER DELETE ON klienci FOR EACH ROW CALL "${other.name}".p(OLD.id)`,
    );
    const { stdout } = await run(...DELETE, '--mode', 'delete');
    expect(stdout).toContain(`ODMOWA     ${other.name}.p`);
    expect(stdout).toContain(`nie widzi jego treści: ${other.name}.p`);
    expect(stdout).not.toContain('trigger-function:');
    // Nothing of PostgreSQL: no empty list of ways out, no advice about its owner.
    expect(stdout).not.toContain('()');
    expect(stdout).not.toContain('kontem właściciela');
  });

  it('a function this login may start and not read is said before and after (W3)', async () => {
    await sql(
      p.admin,
      `CREATE TABLE slad (kto varchar(30)) ENGINE=MyISAM; INSERT INTO slad VALUES ('Bartek');
       CREATE FUNCTION f (x int) RETURNS int DETERMINISTIC MODIFIES SQL DATA BEGIN DELETE FROM slad WHERE kto = 'Bartek'; RETURN x; END;
       CREATE TRIGGER t AFTER DELETE ON klienci FOR EACH ROW SET @x = f(OLD.id)`,
    );
    await sql(server.admin, `GRANT EXECUTE ON "${p.name.replaceAll('_', '\\_')}".* TO ${p.login}`);
    const config = join(dir, 'stonekeep.connector.yaml');
    const yaml = readFileSync(config, 'utf8');
    const first = await run(...DELETE, '--mode', 'delete');
    expect(first.stdout).toContain('Program nie widzi treści: f.');
    const line = (/retentionApprovals: \[.*?\](?=\.)/s.exec(first.stdout)?.[0] ?? '').replaceAll(
      'RRRR-MM-DD',
      '2026-01-01',
    );
    expect(line).toMatch(/trigger-function:f#/);
    writeFileSync(config, `${yaml}${line}\n`);
    // Its text is hidden, so it has to be older than the seconds in which a change could go unnoticed.
    await new Promise((ok) => setTimeout(ok, 3100));
    const plan = await run(...DELETE, '--mode', 'delete');
    // It has not run yet: the dry run may not say so.
    expect(plan.stdout).not.toContain('Uruchomiły się');
    expect(plan.stdout).toContain(
      'Przy usuwaniu uruchomi się funkcja tej bazy f (klienci), której treści program nie widzi.',
    );
    const code = /plan1-[0-9a-z]+-[0-9a-f]+-[0-9a-f]+/.exec(plan.stdout)?.[0] ?? '';
    const real = await run(...DELETE, '--mode', 'delete', '--apply', '--plan', code);
    expect(real.stdout).toContain(
      'Uruchomiła się funkcja tej bazy f (klienci), której treści program nie widział.',
    );
  });

  it('a deletion: a code of a plan that is not true any more changes nothing', async () => {
    const dry = await run(...DELETE, '--mode', 'delete');
    const code = /plan1-[0-9a-z]+-[0-9a-f]+-[0-9a-f]+/.exec(dry.stdout)?.[0] ?? '';
    await sql(p.admin, "INSERT INTO zamowienia VALUES (12, 1, 'nowe')");
    const real = await run(...DELETE, '--mode', 'delete', '--apply', '--plan', code);
    expect([real.code, await people()]).toEqual([EXIT_STOPPED, [1, 2]]);
  });
});
