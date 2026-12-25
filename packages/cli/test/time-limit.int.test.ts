/**
 * A table that was left out for lack of time was not looked at. The plan names it with what to do, and
 * neither the copy nor the deletion may be called complete, also when nothing else is open.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strFromU8, unzipSync } from 'fflate';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { pg, sql, startHarness, type PgHarness } from '../../core/test/integration/harness.js';
import { printDecisions } from '../src/decisions.js';
import { main, type Io } from '../src/index.js';

let harness: PgHarness;
let url: string;
const dir = mkdtempSync(join(tmpdir(), 'stonekeep-time-'));
beforeAll(async () => {
  harness = await startHarness();
  url = await harness.newDatabase();
}, 60_000);
afterAll(async () => {
  await harness.stop();
  rmSync(dir, { recursive: true, force: true });
});

async function run(
  args: string[],
  limit: number,
  more = '',
  rows = '',
): Promise<{ code: number; out: string }> {
  // Her address is nowhere else, so without the limit the request can be closed.
  await sql(
    url,
    `DROP TABLE IF EXISTS klienci, dziennik; CREATE TABLE klienci (id int PRIMARY KEY, email text);
     INSERT INTO klienci VALUES (1, 'ola@sklep.pl'), (2, 'jan@sklep.pl');
     CREATE TABLE dziennik (id int PRIMARY KEY, linia text${more}); INSERT INTO dziennik (id, linia) SELECT g, repeat('wpis ', 400) || g FROM generate_series(1, 4000) g${rows};`,
  );
  const file = join(dir, 'stonekeep.connector.yaml');
  writeFileSync(
    file,
    `version: 1\nconnector: postgres\nsubject: { table: klienci, key: id }\nconnection: { searchTimeoutMs: ${limit} }\n`,
  );
  let out = '';
  const io: Io = {
    stdout: (t) => (out += t),
    stderr: (t) => (out += t),
    cwd: dir,
    env: { STONEKEEP_DATABASE_URL: url, KTO: '1' },
    // The last answer is "nothing of hers here" wherever it is offered.
    ask: (q) => Promise.resolve(/^Zapisać je\?|Wykona/.test(q) ? 'tak' : '2'),
  };
  const code = await main([...args, '--subject-env', 'KTO', '--connector', file], io);
  return { code, out };
}
const COPY = ['export', '-o', join(dir, 'kopia.zip')];
const DELETE = ['delete', '--apply', '--require-closable'];
const complete = (): unknown =>
  (
    JSON.parse(
      strFromU8(
        unzipSync(readFileSync(join(dir, 'kopia.zip')))['manifest.json'] ?? new Uint8Array(),
      ),
    ) as { complete?: boolean }
  ).complete;

it('with enough time both are complete', async () => {
  expect((await run(COPY, 60_000)).code).toBe(0);
  expect(complete()).toBe(true);
  expect((await run(DELETE, 60_000)).code).toBe(0);
});

it('a table out of time: the copy is not complete, the request stays open, and the option is named', async () => {
  const copy = await run(COPY, 1);
  expect(copy.code).toBe(4);
  expect(complete()).toBe(false);
  const dry = await run(['delete'], 1);
  // A dry run closes nothing: it ends with 0 and says so.
  expect(dry.code).toBe(0);
  expect(dry.out).toContain('wniosku nie można zamknąć');
  const done = await run(DELETE, 1);
  expect(done.code).toBe(4);
  for (const { out } of [copy, dry, done]) {
    expect(out).toMatch(/dziennik.*zabrakło czasu/);
    expect(out).toContain('searchTimeoutMs');
  }
});

it('a column of JSON beside it raises no question that could settle the table unread', async () => {
  const done = await run(DELETE, 1, ', dane jsonb');
  expect(done.code).toBe(4);
  expect(done.out).not.toContain('Nie ma tu danych');
  // The database holds no large object, and a slow table is no reason to ask about them.
  expect(done.out).not.toContain('pg_largeobject');
  expect(readFileSync(join(dir, 'stonekeep.connector.yaml'), 'utf8')).not.toContain('unrelated');
  expect((await run(COPY, 1, ', dane jsonb')).code).toBe(4);
});

it('--json names it too', async () => {
  const { out } = await run(['delete', '--json'], 1);
  const report = JSON.parse(out.slice(out.indexOf('{\n'))) as {
    connectors: { database?: { uncovered?: unknown[] } }[];
  };
  expect(report.connectors[0]?.database?.uncovered).toContainEqual({
    table: 'dziennik',
    reason: 'not_searched',
    why: 'time',
  });
});

it('no line is offered that would end the search of a column the program can read', () => {
  const told = (why: 'time' | 'unknown' | 'type'): string => {
    let out = '';
    const io: Io = { stdout: (t) => (out += t), stderr: () => undefined, cwd: dir, env: {} };
    const place = {
      table: 'zdarzenia',
      reason: 'not_searched' as const,
      columns: ['id', 'linia'],
      why,
    };
    printDecisions([], [place], { table: 'klienci', key: 'id' }, io, () => ['id', 'linia'], false);
    return out;
  };
  expect(told('time')).not.toContain('notSearched');
  expect(told('unknown')).not.toContain('notSearched');
  expect(told('type')).toContain('notSearched');
});

it('a dry run in the terminal looks once, and a second time only after an answer', async () => {
  type Query = (this: pg.Client, ...args: unknown[]) => Promise<unknown>;
  const plain = Reflect.get(pg.Client.prototype, 'query') as Query;
  let looks = 0;
  Reflect.set(pg.Client.prototype, 'query', function (this: pg.Client, ...args: unknown[]) {
    const text = typeof args[0] === 'string' ? args[0] : (args[0] as { text?: string }).text;
    if (text?.includes('"dziennik"') && text.includes('LIKE ANY')) looks++;
    return plain.apply(this, args);
  });
  try {
    const quiet = await run(['delete'], 60_000);
    expect(quiet.code).toBe(0);
    expect(quiet.out).toContain('Plan usunięcia');
    expect(looks).toBe(1);
  } finally {
    Reflect.set(pg.Client.prototype, 'query', plain);
  }
});

it('a stop because the time ran out says so, with what to change', async () => {
  // Her address stands in the log. The plan names it; the run after it has no time to look there.
  const log = `; INSERT INTO dziennik VALUES (0, 'mail do ola@sklep.pl')`;
  const dry = await run(['delete'], 60_000, '', log);
  const code = /plan1-[0-9a-z]+-[0-9a-f]+-[0-9a-f]+/.exec(dry.out)?.[0] ?? '';
  expect(dry.out).toContain('dziennik');
  const late = await run(['delete', '--apply', '--plan', code], 1, '', log);
  expect(late.code).toBe(5);
  const said = late.out.slice(late.out.indexOf('To nie jest już plan'));
  expect(said).toMatch(/zabrakło czasu na przeszukanie: [^.]*dziennik/);
  expect(said).toContain('searchTimeoutMs');
  expect(late.out).not.toContain('Usuń przyczynę błędu');
  expect(late.out).toMatch(/Następny krok: Zabrakło czasu.*searchTimeoutMs/);
});
