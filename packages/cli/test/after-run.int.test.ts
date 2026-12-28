/**
 * What a person learns from a real deletion: that it succeeded, what is still open, when her data were looked
 * for, where copies of them live on, and that an account at a service nobody asked keeps the request open.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  CONNECTOR_YAML,
  FIXTURE_DIR,
  loadFixture,
  pg,
  sql,
  startHarness,
  type PgHarness,
} from '../../core/test/integration/harness.js';
import { canAsk } from '../src/index.js';
import { printDecisions } from '../src/decisions.js';
import { main } from './agreed.js';
import { needsPlan, planned } from './planned.js';

const dir = mkdtempSync(join(tmpdir(), 'stonekeep-after-run-'));
type Query = (this: pg.Client, ...args: unknown[]) => Promise<unknown>;
const plain = Reflect.get(pg.Client.prototype, 'query') as Query;
let harness: PgHarness;
let url: string;
let seq = 0;

beforeAll(async () => {
  harness = await startHarness();
});
afterAll(async () => {
  await harness.stop();
  rmSync(dir, { recursive: true, force: true });
});
beforeEach(async () => {
  url = await harness.newDatabase();
  await loadFixture(url);
  config();
});
afterEach(() => {
  Reflect.set(pg.Client.prototype, 'query', plain);
});

const approve = (...resources: string[]): string =>
  `retentionApprovals:\n${resources.map((r) => `  - { connector: postgres, resource: '${r}', reference: 'ROPA: faktury', approvedBy: właściciel sklepu, approvedOn: '2020-01-01' }\n`).join('')}`;
function config(extra = ''): void {
  writeFileSync(
    join(dir, 'stonekeep.connector.yaml'),
    readFileSync(CONNECTOR_YAML, 'utf8').replace(
      'datamap: stonekeep-datamap.json',
      `datamap: ${JSON.stringify(join(FIXTURE_DIR, 'stonekeep-datamap.json'))}`,
    ) + `\n${extra}`,
  );
}
interface Result {
  code: number;
  stdout: string;
  stderr: string;
}
async function run(argv: string[]): Promise<Result> {
  if (needsPlan(argv)) return run(await planned(argv, run));
  let stdout = '';
  let stderr = '';
  const code = await main(argv, {
    stdout: (t) => (stdout += t),
    stderr: (t) => (stderr += t),
    cwd: dir,
    env: { STONEKEEP_DATABASE_URL: url },
  });
  return { code, stdout, stderr };
}
/** A real deletion with its saved report. */
async function erase(subject: string, ...more: string[]): Promise<Result & { file: string }> {
  const file = `raport-${++seq}.json`;
  return { ...(await run(['delete', '--subject', subject, '--apply', '-o', file, ...more])), file };
}
/** The program is done, with texts beside it that nobody read: the fixture has notes and tickets (`last-word`). */
const CLOSES = /Wniosek: Program nie ma już nic do zrobienia\. Zanim zamkniesz wniosek, sprawdź/;
interface Saved {
  startedAt: string;
  finishedAt: string;
  connectors: { database: { searchedAt?: string; notFound?: { table: string }[] } }[];
}
const saved = (file: string): Saved => JSON.parse(readFileSync(join(dir, file), 'utf8')) as Saved;

describe('an account at a service that no connector of the config handles', () => {
  it('keeps the request open, whatever is approved, until a person confirms it for this report', async () => {
    config(
      approve(
        ...['invoices', 'elsewhere:stripe_customer_id', 'elsewhere:auth0_user_id'],
        ...['stripe_customer_id', 'users'],
      ),
    );
    const done = await erase('1', '--require-closable');
    expect(done.code).toBe(4);
    expect(done.stdout).not.toMatch(CLOSES);

    const status = await run(['request-status', done.file]);
    expect(status.code).toBe(4);
    for (const step of [
      'postgres:elsewhere:stripe_customer_id',
      'postgres:elsewhere:auth0_user_id',
    ])
      expect(status.stdout).toContain(step);
    expect(status.stdout).toContain('Kroki, które robi człowiek:');
    // The number went with her row, so the step says where to take it from.
    expect(status.stdout).toContain('W bazie tego numeru już nie ma: weź go z kopii danych');

    const confirm = (step: string): Promise<Result> =>
      run([
        ...['request-status', done.file, '--decisions', `decyzje-${done.file}.yaml`],
        ...['--confirm', step, '--role', 'właściciel sklepu', '--evidence', 'RODO-2026-014'],
      ]);
    expect((await confirm('postgres:elsewhere:stripe_customer_id')).code).toBe(4);
    const all = await confirm('postgres:elsewhere:auth0_user_id');
    expect(all.stdout).toMatch(CLOSES);
    expect(all.code).toBe(0);
  });

  it('the plan says it while the number can still be written down', async () => {
    const dry = await run(['delete', '--subject', '1']);
    expect(dry.stdout).toContain('Zapisz ten numer przed wykonaniem planu');
  });

  it('a person without such a number has no such step, and her request closes', async () => {
    config(approve('invoices'));
    const done = await erase('3', '--require-closable');
    expect(done.stdout).not.toContain('elsewhere:');
    expect(done.stdout).toMatch(CLOSES);
    expect(done.code).toBe(0);
  });
});

describe('the time of the search', () => {
  const NEWSLETTER = `CREATE TABLE newsletter (id int PRIMARY KEY, email text);
    INSERT INTO newsletter VALUES (1, 'ktos@inny.example')`;

  it('stands in the report, in the output and in request-status, and is before the change', async () => {
    await sql(url, NEWSLETTER);
    const done = await erase('1');
    const report = saved(done.file);
    const at = report.connectors[0]?.database.searchedAt ?? '';
    expect(at >= report.startedAt && at <= report.finishedAt).toBe(true);
    const time = new Date(at).toLocaleTimeString('sv-SE', { timeZone: 'Europe/Warsaw' });
    expect(done.stdout).toContain(`newsletter (email): sprawdzono o ${time}, nie ma tu tej osoby.`);
    for (const out of [done.stdout, (await run(['request-status', done.file])).stdout]) {
      expect(out).toContain(`o ${time} (czas polski), przed zmianą.`);
      expect(out).toContain('Późniejszych zapisów to nie obejmuje');
    }
  });

  it('a row that came after its table was searched stays, and the time is all that says so', async () => {
    await sql(url, NEWSLETTER);
    let came = '';
    // Between the search and the transaction that deletes, as the shop would do it.
    Reflect.set(pg.Client.prototype, 'query', async function (this: pg.Client, ...args: unknown[]) {
      if (came === '' && /^BEGIN ISOLATION LEVEL READ COMMITTED/.test(String(args[0]))) {
        came = new Date().toISOString();
        await plain.call(
          this,
          `INSERT INTO newsletter VALUES (2, 'alice.liddell@wonderland-mail.net')`,
        );
      }
      return plain.apply(this, args);
    });
    const done = await erase('1');
    Reflect.set(pg.Client.prototype, 'query', plain);
    expect(done.code).toBe(0);
    expect(await sql(url, 'SELECT id FROM newsletter ORDER BY id')).toHaveLength(2);
    const database = saved(done.file).connectors[0]?.database;
    expect(database?.notFound?.map((p) => p.table)).toContain('newsletter');
    expect(database?.searchedAt !== undefined && database.searchedAt <= came).toBe(true);
  });

  it('a report of a version that did not save it says so', async () => {
    const done = await erase('1');
    const report = saved(done.file);
    delete report.connectors[0]?.database.searchedAt;
    writeFileSync(join(dir, 'bez-godziny.json'), JSON.stringify(report));
    const r = await run(['request-status', 'bez-godziny.json']);
    expect(r.stdout).toContain('Raport nie podaje, o której szukano');
  });
});

describe('the words after a real run', () => {
  it('begin with the success and what is open, and end with the copies', async () => {
    const done = await erase('1', '--require-closable');
    expect(done.code).toBe(4);
    expect(done.stdout.split('\n')[1]).toMatch(
      /^Usuwanie w bazie się udało: \d+ wierszy\. Wniosek jest jeszcze otwarty, .*postgres: invoices.*kod wyjścia 4: nie jest to błąd usuwania\.$/,
    );
    const status = await run(['request-status', done.file]);
    expect(status.code).toBe(4);
    expect(status.stdout).toMatch(/^Usuwanie w bazie się udało: /);
    for (const { stdout } of [done, status]) {
      expect(stdout).toContain('kopie zapasowe, archiwum dziennika bazy (WAL) i repliki');
      expect(stdout).toContain('Usuń je wtedy jeszcze raz');
      expect(stdout).toContain('To nie zastępuje usunięcia danych z kopii.');
    }
    // A program that reads the JSON gets the same beside it.
    const code = await run(['delete', '--subject', '2', '--apply', '--json']);
    expect(code.stderr).toContain('kopie zapasowe, archiwum dziennika bazy (WAL)');
    expect(() => JSON.parse(code.stdout) as unknown).not.toThrow();
  });

  it('claim no success for a dry run, a stopped run, or a file that contradicts itself', async () => {
    const dry = await run(['delete', '--subject', '1', '-o', 'proba.json']);
    expect(dry.stdout).not.toMatch(/się udało|kopie zapasowe/);
    expect((await run(['request-status', 'proba.json'])).stdout).not.toMatch(/się udało/);

    const done = await erase('1');
    const cut = saved(done.file) as unknown as { planned: string[] };
    cut.planned.push('stripe');
    writeFileSync(join(dir, 'uciety.json'), JSON.stringify(cut));
    const r = await run(['request-status', 'uciety.json']);
    expect(r.code).toBe(4);
    expect(r.stdout).toContain('Raport jest niespójny');
    expect(r.stdout).not.toContain('się udało');
  });
});

describe('the lines of the plan', () => {
  it('say what is cleared in a row that stays, and whose row it is', async () => {
    const { stdout } = await run(['delete', '--subject', '1']);
    expect(stdout).toMatch(
      /zachowaj +invoices +1 wiersz, wyczyść w nim: order_id, user_id, billing_email/,
    );
    expect(stdout).toMatch(/odłącz +users +1 wiersz innej osoby, wyczyść w nim: manager_id/);
    // what stays on the invoice stands right below it, with the name of the person
    expect(stdout).toMatch(/\n +zostaje w nim: .*billing_name.*\n/);
    // the most important limit is a line of its own, right before the end of the plan
    expect(stdout).toMatch(
      /\nNIE SZUKANO w tekstach: imienia, nazwiska i adresu\. Przejrzyj sam: .*support_tickets\.body.*\n.*PRÓBA: w bazie niczego nie zmieniono/,
    );
    expect(stdout).toContain(
      'users: 1 wiersz innej osoby zostaje; zniknie w nim tylko powiązanie z osobą z wniosku (manager_id).',
    );
    // a list in brackets beside "zachowaj" was read as "these stay"
    expect(stdout).not.toMatch(/zachowaj.*\[/);
  });

  it('one table with two questions is asked about once', () => {
    let out = '';
    const place = (table: string) => ({
      table,
      reason: 'not_linked' as const,
      rows: 1,
      columns: ['body'],
    });
    printDecisions(
      [
        {
          kind: 'owner',
          table: 'support_tickets',
          owned: [],
          keys: [
            { name: 'requester_id', columns: ['requester_id'], rows: 2, others: 0, required: true },
          ],
        },
      ],
      [place('support_tickets'), place('newsletter')],
      { table: 'users', key: 'id' },
      { stdout: (t) => (out += t), stderr: () => undefined, cwd: '.', env: {} },
    );
    expect(out).toContain('support_tickets (body): najpierw odpowiedz na pytanie wyżej.');
    expect(out).not.toContain('--place "support_tickets.body=hers"');
    expect(out).toContain('--place "newsletter.body=hers"');
  });
});

describe('the alarm about rows outside the plan', () => {
  const trigger = (body: string): Promise<unknown> =>
    sql(
      url,
      `CREATE TABLE dziennik (d jsonb);
       CREATE FUNCTION proba() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN ${body} RETURN OLD; END $$;
       CREATE TRIGGER proba AFTER DELETE ON users FOR EACH ROW EXECUTE FUNCTION proba()`,
    );

  it('deleted rows of somebody else: no line that accepts it, because none would help', async () => {
    await trigger('DELETE FROM addresses WHERE user_id = 2;');
    const r = await erase('1');
    expect(r.code).toBe(5);
    expect(r.stdout).toMatch(/Zatrzymano: UWAGA: .*addresses\. Mogą należeć do innych osób/);
    expect(r.stdout).toContain('Tego nie da się zatwierdzić (addresses)');
    expect(r.stdout).not.toContain('retentionApprovals');
    expect(r.stdout).not.toContain('się udało');
    expect(await sql(url, 'SELECT id FROM addresses')).toHaveLength(3);
  });

  it('a row written to a log: the warning, the check, and only then the line', async () => {
    await trigger('INSERT INTO dziennik VALUES (to_jsonb(OLD));');
    config('unrelatedTables: { dziennik: { reason: dziennik zmian, columns: [d] } }');
    const r = await erase('1');
    expect(r.code).toBe(5);
    const at = [
      'UWAGA:',
      'Najpierw ktoś musi przeczytać',
      'niczego nie naprawia',
      'trigger-table:',
    ];
    const places = at.map((x) => r.stdout.indexOf(x));
    expect(places.every((p) => p >= 0)).toBe(true);
    expect([...places].sort((a, b) => a - b)).toEqual(places);
  });
});

it('a retained table with no row in this run may keep an older one, so its approval is asked for with the reason', async () => {
  // The first run keeps the invoice, clears its link and leaves her name: the rule names only the e-mail.
  expect((await erase('1', '--mode', 'anonymize')).code).toBe(0);
  const [invoice] = await sql<{ user_id: number | null; billing_name: string }>(
    url,
    'SELECT user_id, billing_name FROM invoices WHERE id = 100',
  );
  expect(invoice).toEqual({ user_id: null, billing_name: 'Alice Liddell' });
  // The invoice keeps its order, which stays, so the next run finds it there and asks. Without that link too, as an
  // earlier version left it, nothing leads to it any more.
  expect((await run(['delete', '--subject', '1'])).stdout).toContain(
    '--place "invoices.order_id=hers"',
  );
  await sql(url, 'UPDATE invoices SET order_id = NULL WHERE id = 100');
  const done = await erase('1');
  const r = await run(['request-status', done.file]);
  expect(r.stdout).toMatch(/invoices +zachowano +0\n/);
  expect(r.stdout).toContain('Ten przebieg nie znalazł tu wierszy tej osoby. Nie znaczy to, że');
  expect(r.code).toBe(4);
});

it('a question is asked only where somebody sees it', async () => {
  expect(canAsk({ isTTY: true }, { isTTY: true })).toBe(true);
  // `stonekeep delete --apply > log.txt` in a terminal: the question went into the file
  expect(canAsk({ isTTY: true }, {})).toBe(false);
  expect(canAsk({}, { isTTY: true })).toBe(false);
  const r = await main(['delete', '--subject', '1', '--apply'], {
    stdout: () => undefined,
    stderr: (t) => expect(t).toMatch(/nie jest terminalem\. Niczego nie zmieniono\./),
    cwd: dir,
    env: { STONEKEEP_DATABASE_URL: url },
  });
  expect(r).toBe(2);
});
