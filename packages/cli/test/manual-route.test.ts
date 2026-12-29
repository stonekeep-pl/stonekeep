/** Manual steps of one request: instruction, person, day, confirmation. Files only, no provider. */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { addDays, dateInZone, parseRequestDecisions, responseDeadline } from '@stonekeep/core';
import { assessRequest, type AssessableReport } from '@stonekeep/connectors';
import { main } from '../src/index.js';

const dir = mkdtempSync(join(tmpdir(), 'stonekeep-manual-'));
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});
const today = dateInZone(new Date().toISOString());
const ID = '0b8f7c1e-1111-4222-8333-444455556666';
const DECISIONS = join(dir, 'decyzje.yaml');

/** A run in which everything automatic is done and two things wait for people. */
function report(): AssessableReport {
  const startedAt = new Date().toISOString();
  const base: AssessableReport = {
    id: ID,
    startedAt,
    dryRun: false,
    connectors: [
      {
        connector: 'przelewy24',
        type: 'przelewy24',
        status: 'skipped',
        coverage: [
          {
            resource: 'transaction',
            state: 'manual_required',
            reason: 'no_erase_api',
            count: null,
          },
          { resource: 'blik_alias', state: 'manual_required', reason: 'no_erase_api', count: null },
        ],
      },
      {
        connector: 'poczta',
        type: 'own-plugin',
        status: 'succeeded',
        coverage: [
          { resource: 'mail', state: 'no_match', reason: 'not_found_by_exact_id', count: 0 },
        ],
      },
    ],
  };
  return {
    ...base,
    operation: 'delete',
    finishedAt: startedAt,
    planned: ['przelewy24', 'poczta'],
    request: assessRequest(base),
  };
}
beforeEach(() => {
  rmSync(DECISIONS, { force: true });
  writeFileSync(join(dir, 'raport.json'), JSON.stringify(report()));
});

async function status(...args: string[]) {
  const io = { stdout: '', stderr: '' };
  const code = await main(['request-status', 'raport.json', ...args], {
    stdout: (t) => (io.stdout += t),
    stderr: (t) => (io.stderr += t),
    cwd: dir,
    env: {},
  });
  return { code, ...io };
}
const FILE = ['--decisions', 'decyzje.yaml'];
const ASSIGN = [...FILE, '--assign-to', 'kierownik sklepu', '--received', today];
const confirm = (step: string) => [
  ...FILE,
  '--confirm',
  step,
  '--role',
  'kierownik sklepu',
  '--evidence',
  'P24-2026-14',
];
const steps = async (...args: string[]) =>
  (
    JSON.parse((await status(...FILE, '--json', ...args)).stdout) as {
      manualSteps: Record<string, unknown>[];
    }
  ).manualSteps;

describe('manual steps of a request', () => {
  it('shows what to do and that nobody does it yet', async () => {
    const r = await status();
    expect(r.code).toBe(4);
    expect(r.stdout).toContain('przelewy24:transaction (nikt nie jest wyznaczony)');
    expect(r.stdout).toContain('przekaż wniosek do Przelewy24');
    expect(r.stdout).toContain('--assign-to');
    expect(r.stdout).not.toContain('poczta:');
  });

  it('the whole way: person and day, one confirmation missing, all confirmed', async () => {
    const given = await status(...ASSIGN);
    expect(given.code).toBe(4);
    expect(given.stdout).toMatch(
      /przelewy24:blik_alias \(przydzielone, robi: kierownik sklepu, do \d{4}-\d{2}-\d{2}\)/,
    );
    const [task] = parseRequestDecisions(readFileSync(DECISIONS, 'utf8')).tasks;
    expect(task).toMatchObject({ report: ID, assignedOn: today });
    expect(String(task?.dueOn) > today && String(task?.dueOn) <= addDays(today, 31)).toBe(true);

    const one = await status(...confirm('przelewy24:transaction'));
    expect(one.code).toBe(4);
    expect(one.stdout).toContain('przelewy24:transaction (potwierdzone');
    expect(one.stdout).toContain('Wniosku nie można jeszcze zamknąć');
    const all = await status(...confirm('przelewy24:blik_alias'));
    expect(all.code).toBe(0);
    expect(all.stdout).toContain('Wniosek można zamknąć');
    expect(all.stdout).toContain('P24-2026-14');
    expect(all.stderr).not.toContain('Uwaga');
  });

  it('assigning settles nothing, and a day that has passed is named', async () => {
    const past = { report: ID, assignedTo: 'sklep', assignedOn: '2026-01-01', dueOn: '2026-01-02' };
    const tasks = ['transaction', 'blik_alias'].map((resource) => ({
      ...past,
      connector: 'przelewy24',
      resource,
    }));
    writeFileSync(DECISIONS, JSON.stringify({ version: 1, tasks }));
    const r = await status(...FILE);
    expect(r.code).toBe(4);
    expect(r.stdout).toContain('PO TERMINIE, robi: sklep, do 2026-01-02');
  });

  it('a task of another request does not count and is named', async () => {
    await status(...ASSIGN);
    writeFileSync(DECISIONS, readFileSync(DECISIONS, 'utf8').replaceAll(ID, 'inny-raport'));
    expect((await steps()).map((s) => s.state)).toEqual(['unassigned', 'unassigned']);
    expect((await status(...FILE)).stderr).toContain('żadna decyzja z pliku nie pasuje');
  });

  it('a damaged report is judged, not a crash', async () => {
    const r = report();
    writeFileSync(
      join(dir, 'raport.json'),
      JSON.stringify({ ...r, connectors: [null, ...r.connectors] }),
    );
    expect((await status()).code).toBe(4);
  });

  it('one step for another person; comments of the file stay', async () => {
    writeFileSync(DECISIONS, '# moja uwaga\nversion: 1\nconfirmations: []\n');
    await status(...ASSIGN, '--step', 'przelewy24:blik_alias', '--due', addDays(today, 3));
    expect(await steps()).toMatchObject([
      { resource: 'transaction', state: 'unassigned' },
      { resource: 'blik_alias', state: 'assigned', dueOn: addDays(today, 3) },
    ]);
    await status(...ASSIGN);
    expect((await steps()).map((s) => s.state)).toEqual(['assigned', 'assigned']);
    expect(readFileSync(DECISIONS, 'utf8')).toContain('# moja uwaga');
    expect((await status(...ASSIGN)).stderr).toContain('Nie ma czego przydzielić');
  });

  it.each([
    ['a step that is not there', confirm('przelewy24:nic'), 'nie jest otwartym krokiem'],
    [
      'a confirmation with an address in it',
      [...confirm('przelewy24:transaction').slice(0, -1), 'mail od anna@example.test'],
      'W --evidence podaj',
    ],
    ['a confirmation without a role', [...FILE, '--confirm', 'przelewy24:transaction'], '--role'],
    ['no day of receipt', [...FILE, '--assign-to', 'sklep'], '--received'],
    ['a day in the past', [...ASSIGN, '--due', '2026-01-01'], 'już minął'],
    ['no decisions file', ['--assign-to', 'sklep', '--received', today], '--decisions'],
  ])('%s is refused and nothing is written', async (_n, args, message) => {
    const r = await status(...args);
    expect(r.code).toBe(2);
    expect(r.stderr).toContain(message);
    expect(r.stderr).not.toContain('anna@');
    expect(() => readFileSync(DECISIONS)).toThrow();
  });

  const EXTENDED = ['--reason', 'wiele wniosków naraz', '--told-on', today];
  const decisions = () => parseRequestDecisions(readFileSync(DECISIONS, 'utf8'));
  const reportFrom = (day: string): void =>
    writeFileSync(
      join(dir, 'raport.json'),
      JSON.stringify({ ...report(), startedAt: `${day}T10:00:00.000Z` }),
    );

  it('more than a month needs a reason and the day on which the person was told', async () => {
    const due = ['--due', addDays(today, 50)];
    for (const some of [[], EXTENDED.slice(0, 2), EXTENDED.slice(2)]) {
      const r = await status(...ASSIGN, ...due, ...some);
      expect([r.code, /--reason.*--told-on/s.test(r.stderr)]).toEqual([2, true]);
      expect(() => readFileSync(DECISIONS)).toThrow();
    }
    const r = await status(...ASSIGN, ...due, ...EXTENDED);
    expect(r.code).toBe(4);
    expect(decisions().extensions).toEqual([
      { report: ID, personToldOn: today, reason: 'wiele wniosków naraz' },
    ]);
    expect(r.stdout).toContain(`przedłużono (wiele wniosków naraz), osobę zawiadomiono ${today}`);
    expect(r.stdout).not.toContain('Terminy, które się nie zgadzają');
  });

  it('after a missed month nothing is extended: the date is only an internal one', async () => {
    const received = addDays(today, -40);
    const base = [...FILE, '--assign-to', 'sklep', '--received', received];
    const args = [...base, '--due', addDays(today, 5)];
    const told = await status(...args, ...EXTENDED);
    expect([told.code, told.stderr.includes('w ciągu pierwszego miesiąca')]).toEqual([2, true]);
    // the program proposes no day there
    const open = await status(...base);
    expect([open.code, open.stderr.includes('--due')]).toEqual([2, true]);
    expect((await status(...base, '--due', addDays(today, 31))).code).toBe(2);
    expect(() => readFileSync(DECISIONS)).toThrow();
    const late = await status(...args);
    expect(late.code).toBe(4);
    for (const word of ['minął', 'prawo nie daje już czasu', 'bez zbędnej zwłoki', 'wewnętrzn'])
      expect(late.stdout).toContain(word);
    expect(late.stdout).not.toContain('przedłużono');
  });

  it('the request cannot arrive tomorrow, nor after the run that answers it', async () => {
    const assign = [...FILE, '--assign-to', 'sklep', '--received'];
    const future = await status(...assign, addDays(today, 1));
    expect([future.code, future.stderr.includes('jeszcze nie nadszedł')]).toEqual([2, true]);
    reportFrom(addDays(today, -5));
    const after = await status(...assign, today);
    expect([after.code, after.stderr.includes('późniejszy niż raport')]).toEqual([2, true]);
    expect((await status(...assign, addDays(today, -5))).code).toBe(4);
  });

  it('one request has one day of receipt, kept once', async () => {
    const early = addDays(today, -3);
    reportFrom(today);
    const first = [...FILE, '--assign-to', 'sklep', '--received', early];
    await status(...first, '--step', 'przelewy24:transaction');
    const other = await status(...ASSIGN, '--step', 'przelewy24:blik_alias');
    expect([other.code, other.stderr.includes(`zapisano już ${early}`)]).toEqual([2, true]);
    expect(decisions().tasks).toHaveLength(1);
    // the day is known now, so nobody types it again
    expect((await status(...FILE, '--assign-to', 'magazyn')).code).toBe(4);
    expect(decisions().requests).toEqual([{ report: ID, receivedOn: early }]);
    expect(decisions().tasks).toHaveLength(2);
  });

  it('the rule holds for a file that somebody edited, and the file is not called protected', async () => {
    await status(...ASSIGN);
    const written = readFileSync(DECISIONS, 'utf8');
    writeFileSync(DECISIONS, written.replace(/dueOn: \S+/, 'dueOn: 2031-06-30'));
    const r = await status(...FILE);
    expect(r.stdout).toMatch(/Terminy, które się nie zgadzają[\s\S]*2031-06-30/);
    expect(r.stdout).toContain('Plik decyzji też nie jest chroniony przed zmianą');
    const json = JSON.parse((await status(...FILE, '--json')).stdout) as { dateProblems: string[] };
    expect(json.dateProblems).toHaveLength(1);
    const step = { report: ID, connector: 'przelewy24', resource: 'transaction' };
    const task = { ...step, assignedTo: 'sklep', assignedOn: today, dueOn: '2031-06-30' };
    // without the day of the request the longest period that is possible still holds
    writeFileSync(DECISIONS, JSON.stringify({ version: 1, tasks: [task] }));
    const old = await status(...FILE);
    expect(old.stdout).toContain('2031-06-30');
    expect(old.stdout).toContain('nie ma dnia wpływu wniosku');
    const days = [today, addDays(today, -2)].map((receivedOn) => ({ report: ID, receivedOn }));
    writeFileSync(DECISIONS, JSON.stringify({ version: 1, requests: days }));
    expect((await status(...FILE)).stdout).toContain('dwa różne dni wpływu');
  });

  it('three months after the request are the end: a later day is refused, and nothing is written', async () => {
    const last = responseDeadline(`${today}T12:00:00Z`, { extended: true }).deadline;
    const late = await status(...ASSIGN, '--due', addDays(last, 1));
    expect([late.code, late.stderr.includes(`czyli do ${last}`)]).toEqual([2, true]);
    const within = await status(...ASSIGN, '--due', last, ...EXTENDED);
    expect(within.code).toBe(4);
  });

  it('the day of receipt stands beside every deadline, and the note says that it counts', async () => {
    await status(...ASSIGN);
    // Somebody moves it by hand: the deadline moves along, so nobody may overlook where it comes from.
    const r = await status(...FILE);
    const steps = r.stdout.split('\n').filter((l) => l.includes('robi: kierownik sklepu, do '));
    expect(steps).toHaveLength(2);
    for (const line of steps) expect(line).toContain(`), wniosek wpłynął ${today}`);
    expect(r.stdout).toContain(
      `Od dnia wpływu (${today}) liczy się każdy termin: porównaj go z samym wnioskiem.`,
    );
    const text = readFileSync(DECISIONS, 'utf8').replace(/dueOn: \S+/, 'dueOn: 2031-06-30');
    writeFileSync(DECISIONS, text);
    expect((await status(...FILE)).stdout).toMatch(
      new RegExp(`2031-06-30 jest po ostatnim możliwym dniu \\(.*wniosek wpłynął ${today}\\)`),
    );
  });

  it('a field that nobody reads is named, also by the report', async () => {
    const step = { report: ID, connector: 'przelewy24', resource: 'transaction' };
    const typo = { ...step, confirmedBy: 'sklep', confirmedOn: today, evidance: 'zgłoszenie 7' };
    writeFileSync(
      DECISIONS,
      JSON.stringify({
        version: 1,
        confirmations: [typo],
        requests: [{ report: ID, receivedOn: today, 'anna@example.test': 1 }],
      }),
    );
    const said = 'Uwaga: tych pól z pliku decyzji program nie zna i ich nie czyta:';
    const r = await status(...FILE);
    expect(r.stderr).toContain(`${said} confirmations[0].evidance, requests[0].(pominięto)`);
    expect(r.stderr).not.toContain('anna@');
    let err = '';
    const made = await main(
      [
        ...['report', 'create', '--client', 'Sklep', '--project', 'sklep', '--case', 'A-1'],
        ...['--deletion', 'raport.json', '--decisions', 'decyzje.yaml', '-o', 'raport-z-polem'],
      ],
      { stdout: () => {}, stderr: (t) => (err += t), cwd: dir, env: {} },
    );
    expect([made, err.includes(`${said} confirmations[0].evidance`)]).toEqual([0, true]);
    await status(...confirm('przelewy24:transaction'));
    rmSync(DECISIONS);
    expect((await status(...ASSIGN, ...EXTENDED)).stderr).not.toContain(said);
  });

  it('told on a day that has not come: the sentence says so, and the month keeps its real end', async () => {
    const received = addDays(today, -19);
    const end = responseDeadline(`${received}T12:00:00Z`).deadline;
    const r = await status(
      ...[...FILE, '--assign-to', 'sklep', '--received', received, '--due', addDays(today, 40)],
      ...['--reason', 'wiele wniosków naraz', '--told-on', addDays(today, 2)],
    );
    expect(r.code).toBe(2);
    expect(r.stderr).toContain(
      `dzień zawiadomienia osoby ${addDays(today, 2)} jeszcze nie nadszedł`,
    );
    expect(r.stderr).toContain(`od ${received} do ${end}`);
  });

  it('the help names --due once, and a wrong day is refused in Polish', async () => {
    let out = '';
    const io = { stdout: (t: string) => (out += t), stderr: () => {}, cwd: dir, env: {} };
    await main(['request-status', '--help'], io);
    expect(out).toMatch(/^stonekeep(\.cmd)? request-status /);
    expect(out.match(/^ +--due /gm)).toHaveLength(1);
    for (const args of [
      [...FILE, '--assign-to', 'sklep', '--received', '2026-02-30'],
      [...ASSIGN, '--due', 'jutro'],
      [...ASSIGN, '--reason', 'wiele wniosków', '--told-on', '31.12.2026'],
    ]) {
      const r = await status(...args);
      expect(r.code).toBe(2);
      expect(r.stderr).toContain(
        `W ${String(args.at(-2))} podaj prawdziwy dzień w postaci RRRR-MM-DD`,
      );
      expect(r.stderr).not.toMatch(/calendar|has passed/);
    }
  });
});
