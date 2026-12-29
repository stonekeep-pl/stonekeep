/**
 * `stonekeep statystyki`: a zero on the first screen only when the program has looked at everything. Each
 * test here is a case where a number was wrong or said less than it knew, made the way it was found: a
 * shallow copy, a limit of changes, a case file that is refused, a recipient that comes back, a survey
 * nobody has answered, a project without code.
 */
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { looksPersonal } from '@stonekeep/core';
import { main, type Io } from '../src/index.js';
import {
  collect,
  isMissing,
  NO_CODE,
  type ProjectStats,
  type Statistics,
} from '../src/stats/model.js';
import { renderStatisticsHtml } from '../src/stats/page.js';

const TODAY = '2026-12-22';
const EXAMPLES = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'examples');
const FROM_WALK = join(EXAMPLES, 'statystyki', 'z-przebiegu');
const EPOCH = String(Date.parse(`${TODAY}T11:00:00Z`) / 1000);
let work: string;

beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), 'stonekeep-zasieg-'));
});
afterEach(() => rmSync(work, { recursive: true, force: true, maxRetries: 3 }));

async function run(argv: string[], cwd = work) {
  let out = '';
  let err = '';
  const io: Io = {
    stdout: (t) => (out += t),
    stderr: (t) => (err += t),
    cwd,
    env: { SOURCE_DATE_EPOCH: EPOCH },
  };
  const code = await main(argv, io);
  return { code, out, err };
}

function project(name: string) {
  const dir = join(work, name);
  mkdirSync(dir, { recursive: true });
  const git = (args: string[], day = '2026-10-01') =>
    execFileSync(
      'git',
      [
        '-c',
        'user.name=T',
        '-c',
        'user.email=t@example.test',
        '-c',
        'commit.gpgsign=false',
        '-c',
        'core.autocrlf=false',
        ...args,
      ],
      {
        cwd: dir,
        stdio: 'pipe',
        env: {
          ...process.env,
          GIT_AUTHOR_DATE: `${day}T12:00:00+01:00`,
          GIT_COMMITTER_DATE: `${day}T12:00:00+01:00`,
        },
      },
    );
  const write = (file: string, text: string) => {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), text);
  };
  const commit = (day: string, message = 'zmiana') => {
    git(['add', '-A'], day);
    git(['commit', '-q', '-m', message], day);
  };
  return { dir, git, write, commit, scan: () => run(['scan', dir]) };
}

const SCHEMA =
  'CREATE TABLE users (\n  id integer PRIMARY KEY,\n  email text NOT NULL,\n  imie text\n);\n';

/**
 * Five versions, so four changes: a column that nobody put into the map (the program stops it), the map
 * brought up to date, and `more` changes of a note that touch no data.
 */
async function history(name: string, more = 2) {
  const p = project(name);
  p.git(['init', '-q', '-b', 'main']);
  p.write(
    'stonekeep.config.json',
    `{\n  "project": "${name}",\n  "datamap": "stonekeep-datamap.json"\n}\n`,
  );
  p.write('db/001.sql', SCHEMA);
  await p.scan();
  p.commit('2026-10-05', 'start');
  p.write('db/002.sql', 'ALTER TABLE users ADD COLUMN telefon varchar(32);\n');
  p.commit('2026-11-10', 'telefon');
  await p.scan();
  p.commit('2026-12-01', 'mapa');
  for (let i = 0; i < more; i++) {
    p.write('NOTATKA.md', `notatka ${i}\n`);
    p.commit(i < 15 ? `2026-12-${String(5 + i).padStart(2, '0')}` : '2026-12-20', `notatka ${i}`);
  }
  return p;
}

async function stats(dirs: string[], more: string[] = []) {
  const html = join(work, 'strona.html');
  const json = join(work, 'liczby.json');
  const r = await run(['statystyki', ...dirs, '-o', html, '--zapisz', `json=${json}`, ...more]);
  expect(r.code).toBe(0);
  return {
    ...r,
    page: readFileSync(html, 'utf8'),
    data: JSON.parse(readFileSync(json, 'utf8')) as Statistics,
  };
}

/** A cell of the first screen, by its class, for a view. */
function cell(page: string, cls: string, view = 'p1'): string {
  const from = page.indexOf(`class="pv" data-p="${view}"`);
  const start = page.indexOf(`<div class="k ${cls}"`, from);
  if (from === -1 || start === -1) throw new Error(`no cell ${cls} in ${view}`);
  const next = page.indexOf('<div class="k k-', start + 10);
  return page.slice(start, next === -1 ? start + 6000 : next);
}
/** What a person reads: the text without its tags. */
const read = (html: string): string => html.replace(/<[^>]+>/g, '');
const history0 = (s: ProjectStats | undefined) => {
  if (s === undefined || isMissing(s.history)) throw new Error('no history');
  return s.history;
};
const allPeriod = (s: ProjectStats | undefined) => {
  const c = s?.periods.find((p) => p.key === 'all')?.changes;
  if (c === undefined || isMissing(c)) throw new Error('no changes');
  return c;
};
const kinds = (s: ProjectStats | undefined): string[] =>
  s === undefined || isMissing(s.waiting) ? [] : s.waiting.map((g) => g.kind);

describe('1. a shallow copy of the repository', () => {
  it('git clone --depth 3: says that the history is cut, in the first cells, with the command', async () => {
    const p = await history('pelna');
    const whole = await stats([p.dir]);
    // the truth: four changes, and the one with the column outside the map was stopped
    expect(allPeriod(whole.data.projects[0])).toMatchObject({ checked: 4, stopped: 1 });
    expect(history0(whole.data.projects[0])).toMatchObject({ shallow: false, shallowCut: false });
    expect(kinds(whole.data.projects[0])).not.toContain('history-cut');
    expect(whole.page).not.toContain('class="kuciete"');
    expect(whole.page).not.toContain('class="uciete"');

    const clone = join(work, 'plytka');
    execFileSync('git', ['clone', '-q', '--depth', '3', pathToFileURL(p.dir).href, clone], {
      stdio: 'pipe',
    });
    const { data, page } = await stats([clone]);
    const [s] = data.projects;
    expect(history0(s)).toMatchObject({
      commits: 3,
      replayed: 2,
      changesInWindow: 2,
      shallow: true,
      shallowCut: true,
      from: '2026-12-01',
    });
    // the copy holds two changes and none of them was stopped: a zero of what is here, not of the project
    expect(allPeriod(s)).toMatchObject({ checked: 2, stopped: 0 });
    const changes = cell(page, 'k-zmiany');
    expect(changes).toContain('class="kuciete"');
    expect(changes).toContain('Historia jest ucięta');
    expect(changes).toContain('tylko zmiany od 1&nbsp;grudnia&nbsp;2026');
    expect(read(changes)).toContain('git fetch --unshallow');
    expect(changes).toContain('Bez porównania z wcześniejszym okresem: historia jest niepełna.');
    // a thing to do, first in the list, with the command
    if (s === undefined || isMissing(s.waiting)) throw new Error('nothing waits');
    expect(s.waiting[0]).toMatchObject({
      kind: 'history-cut',
      level: 'now',
      command: 'git fetch --unshallow',
      items: [{ since: '2026-12-01' }],
    });
    expect(cell(page, 'k-teraz')).toContain('historia zmian ucięta');
    expect(page).toContain('<b>Historia zmian jest niepełna.</b>');
    // no period has an earlier one to compare with
    for (const period of s.periods)
      if (!isMissing(period.changes)) expect(period.changes.previous).toBeUndefined();
    expect(page).not.toContain('niż w poprzednich');
  }, 240_000);

  it('a copy that reaches behind the counted months is not cut', async () => {
    const p = await history('pelna');
    const clone = join(work, 'glebsza');
    execFileSync('git', ['clone', '-q', '--depth', '4', pathToFileURL(p.dir).href, clone], {
      stdio: 'pipe',
    });
    // one month back from 22 December: the copy ends on 10 November, before that
    const { data, page } = await stats([clone], ['--miesiace', '1']);
    expect(history0(data.projects[0])).toMatchObject({
      shallow: true,
      shallowCut: false,
      replayed: 3,
    });
    expect(kinds(data.projects[0])).not.toContain('history-cut');
    expect(page).not.toContain('class="kuciete"');
  }, 240_000);
});

describe('2. how many changes are judged', () => {
  it('every change of the counted months by default, also more than sixty', async () => {
    const p = await history('dluga', 60);
    const { data, page } = await stats([p.dir]);
    const [s] = data.projects;
    expect(data.limits.changes).toBeNull();
    expect(history0(s)).toMatchObject({ replayed: 62, changesInWindow: 62, cut: 'none' });
    // the stopped change is the oldest but one: a limit of sixty would not have seen it
    expect(allPeriod(s)).toMatchObject({ checked: 62, stopped: 1 });
    expect(cell(page, 'k-zmiany')).not.toContain('class="kuciete"');
    expect(page).toContain('z 62 sprawdzonych zmian');
  }, 600_000);

  it('--zmiany cuts, and then the cells say so and from which day they looked', async () => {
    const p = await history('ucieta');
    const { data, page } = await stats([p.dir], ['--zmiany', '2']);
    const [s] = data.projects;
    expect(data.limits.changes).toBe(2);
    expect(history0(s)).toMatchObject({ replayed: 2, changesInWindow: 4, cut: 'count' });
    expect(allPeriod(s)).toMatchObject({ checked: 2, stopped: 0 });
    const changes = cell(page, 'k-zmiany');
    expect(changes).toContain('class="kuciete"');
    expect(changes).toContain(
      'Oceniono 2 najnowszych z 4 zmian, tylko od 5&nbsp;grudnia&nbsp;2026: tyle pozwala --zmiany.',
    );
    // The user's own limit is no thing to do. What stands in the code against the rules is judged in the
    // whole code of today, so the count of things to do leaves nothing out and gives no cut as a reason.
    expect(kinds(s)).not.toContain('history-cut');
    expect(cell(page, 'k-teraz')).not.toContain('policzono tylko wśród zmian');
    // this project has a schema and no code: so there is no number of things in the code, and the reason
    // given is that no code was read, never the limit
    expect(s?.standing).toMatchObject({
      missing: true,
      why: expect.stringContaining('nie przeczytał tu żadnego pliku kodu') as string,
    });
    expect(read(changes)).toContain(
      'Dziś w kodzie bez decyzji: brak danych, bo program nie przeczytał tu żadnego pliku kodu',
    );
    expect(read(changes)).not.toMatch(/bez decyzji: \d/);
    if (s === undefined) throw new Error('no project');
    for (const period of s.periods)
      if (!isMissing(period.changes)) expect(period.changes.previous).toBeUndefined();
  }, 240_000);

  it('says on the way how far it is', async () => {
    const p = await history('postep');
    const lines: string[] = [];
    await collect([p.dir], {
      today: TODAY,
      windowMonths: 12,
      seconds: 600,
      timed: false,
      reviewsFolder: 'stonekeep-przeglady',
      requestsFolder: 'stonekeep-wnioski',
      warn: () => undefined,
      progress: (line) => lines.push(line),
      progressEveryMs: 0,
    });
    expect(lines.length).toBeGreaterThanOrEqual(4);
    for (const line of lines) expect(line).toMatch(/^postep: oceniono [0-4] z 4 zmian z historii$/);
    expect(lines).toContain('postep: oceniono 3 z 4 zmian z historii');
  }, 240_000);
});

describe('3. a case file that the commands of cases refuse', () => {
  const PHONE = '+48 601 202 303';
  const LATER = '2027-02-10';
  const count = async (dir: string) => {
    const warned: string[] = [];
    const data = await collect([dir], {
      today: LATER,
      windowMonths: 12,
      seconds: 600,
      timed: false,
      reviewsFolder: 'stonekeep-przeglady',
      requestsFolder: 'stonekeep-wnioski',
      warn: (line) => warned.push(line),
    });
    return { data, warned, page: renderStatisticsHtml(data), json: JSON.stringify(data) };
  };
  const theCase = () =>
    JSON.parse(readFileSync(join(FROM_WALK, 'wniosek', 'sprawa.json'), 'utf8')) as {
      id: string;
      events: Record<string, unknown>[];
    };

  it('a phone number in a reason: the request is counted from its days, and it is overdue', async () => {
    const p = project('telefon');
    p.write('db/001.sql', SCHEMA);
    await p.scan();
    const c = theCase();
    const first = c.events[0];
    if (first === undefined) throw new Error('no event');
    first['reason'] = `osoba prosi o telefon ${PHONE}`;
    expect(looksPersonal(String(first['reason']))).toBe(true);
    p.write('stonekeep-wnioski/sprawa.json', JSON.stringify(c));
    const { data, warned, page, json } = await count(p.dir);
    const [s] = data.projects;
    if (s === undefined || isMissing(s.requests)) throw new Error('no requests');
    // received on 26 December 2026, so its month ended on 26 January 2027
    expect(s.requests).toMatchObject({ casesUnread: 0, casesRefused: 1, leftOut: 0 });
    expect(s.requests.cases).toMatchObject({ total: 1, open: 1, overdue: 1 });
    expect(kinds(s)).toContain('request-overdue');
    // the terminal says the real cause and the key, never the number
    const line = warned.find((w) => w.includes('sprawa.json')) ?? '';
    expect(line).toContain('„reason”');
    expect(line).toContain('długi numer');
    expect(line).toContain('policzono z dat');
    for (const text of [page, json, warned.join('\n')]) {
      expect(text).not.toContain('601');
      expect(text).not.toContain(c.id);
    }
    expect(page).toContain(
      '<td class="n">1</td><th scope="row">sprawa policzona z dat, choć polecenia spraw odrzucą jej plik',
    );
    expect(cell(page, 'k-wnioski')).toContain('<b>1</b><span>po terminie odpowiedzi</span>');
  }, 120_000);

  it('a file that cannot be read at all is a thing to do, and the zero beside it says so', async () => {
    const p = project('nieodczytany');
    p.write('db/001.sql', SCHEMA);
    await p.scan();
    cpSync(join(FROM_WALK, 'wniosek', 'sprawa.json'), join(p.dir, 'stonekeep-wnioski', 'a.json'));
    const c = theCase();
    c.id = 'DRUGA-SPRAWA-7';
    c.events = [{ ...c.events[0], type: 'przyjeto' }];
    p.write('stonekeep-wnioski/Anna Nowak.json', JSON.stringify(c));
    // on 22 December the readable case is open and not overdue
    const warned: string[] = [];
    const data = await collect([p.dir], {
      today: TODAY,
      windowMonths: 12,
      seconds: 600,
      timed: false,
      reviewsFolder: 'stonekeep-przeglady',
      requestsFolder: 'stonekeep-wnioski',
      warn: (line) => warned.push(line),
    });
    const page = renderStatisticsHtml(data);
    const [s] = data.projects;
    if (s === undefined || isMissing(s.requests) || isMissing(s.waiting)) throw new Error('none');
    expect(s.requests).toMatchObject({ casesUnread: 1, casesRefused: 0 });
    expect(s.requests.cases).toMatchObject({ total: 1, open: 1, overdue: 0 });
    expect(s.waiting.find((g) => g.kind === 'file-unread')).toMatchObject({
      level: 'now',
      items: [
        {
          text: expect.stringContaining('plik sprawy nieodczytany') as string,
          command: 'stonekeep report create --case-file <sprawa.json>',
        },
      ],
    });
    expect(cell(page, 'k-teraz')).toContain('<b>1</b><span>plik nieodczytany');
    expect(cell(page, 'k-wnioski')).toContain(
      '<b>0</b><span>po terminie odpowiedzi, bez 1 nieodczytanego pliku</span>',
    );
    // the name of the file is on the terminal only
    expect(warned.join('\n')).toContain('nie odczytano pliku sprawy Anna Nowak.json');
    expect(page).not.toContain('Nowak');
    expect(JSON.stringify(data)).not.toContain('Nowak');
    expect(JSON.stringify(data)).not.toContain('DRUGA-SPRAWA');

    // alone, it leaves no number of cases at all: missing, and still the thing to do
    rmSync(join(p.dir, 'stonekeep-wnioski', 'a.json'));
    const alone = await count(p.dir);
    const [t] = alone.data.projects;
    if (t === undefined || isMissing(t.requests)) throw new Error('no requests');
    expect(t.requests.cases).toMatchObject({ missing: true });
    expect(kinds(t)).toContain('file-unread');
    expect(cell(alone.page, 'k-wnioski')).toContain('brak danych');
    expect(cell(alone.page, 'k-wnioski')).not.toContain('<b>0</b>');
  }, 120_000);
});

describe('4. a recipient that lost the data and gets them again', () => {
  const FILES: Record<string, string> = {
    'package.json': JSON.stringify({ name: 'sklep-raty', dependencies: { pg: '8' } }),
    'db/001_init.sql':
      'CREATE TABLE klienci (\n  id SERIAL PRIMARY KEY,\n  email TEXT NOT NULL,\n  pesel TEXT\n);\n',
    'src/db.ts': `import { Pool } from 'pg';\nexport const pool = new Pool({ connectionString: process.env.DATABASE_URL });\n`,
  };
  const code = (sends: boolean): string => `import { pool } from './db';
const RATY_URL = process.env.RATY_URL ?? '';
export async function wniosek(): Promise<number> {
  const { rows } = await pool.query('SELECT email, pesel FROM klienci');
${sends ? "  await fetch(RATY_URL, { method: 'POST', body: JSON.stringify({ pesel: rows[0].pesel }) });\n" : ''}  return rows.length;
}
`;

  it('is new in the period at whose start it got nothing, and the table says both days', async () => {
    const p = project('powrot');
    p.git(['init', '-q', '-b', 'main']);
    for (const [path, text] of Object.entries(FILES)) p.write(path, text);
    await run(['init', '--ci', 'none'], p.dir);
    await run(['flows', '--init'], p.dir);
    const file = join(p.dir, 'stonekeep.config.json');
    const config = JSON.parse(readFileSync(file, 'utf8')) as {
      flows: { targets?: Record<string, unknown> };
    };
    config.flows.targets = {
      ...config.flows.targets,
      RATY_URL: { name: 'Raty Odra', kind: 'external_service' },
    };
    writeFileSync(file, JSON.stringify(config, null, 2));
    await run(['scan'], p.dir);
    p.commit('2026-10-01', 'start');
    p.write('src/raty.ts', code(true));
    p.commit('2026-10-10', 'raty');
    p.write('src/raty.ts', code(false));
    p.commit('2026-10-20', 'bez rat');
    p.write('src/raty.ts', code(true));
    p.commit('2026-12-10', 'raty znowu');
    const { data, page } = await stats([p.dir]);
    const [s] = data.projects;
    if (s === undefined || isMissing(s.recipients)) throw new Error('no recipients');
    // 30 days before 22 December it got nothing; 90 days before, the judged history has not begun
    expect(s.recipients).toEqual([
      expect.objectContaining({
        name: 'Raty Odra',
        since: '2026-12-10',
        earlierUntil: '2026-10-20',
        newIn: ['30'],
      }),
    ]);
    expect(page).toContain(
      'ponownie od 10&nbsp;grudnia&nbsp;2026, wcześniej do 20&nbsp;października&nbsp;2026',
    );
    const recipients = cell(page, 'k-odb');
    expect(recipients).toMatch(/data-o="30">.*?\+1<\/span> 1 nowy w tym okresie/s);
    expect(recipients).toMatch(/data-o="90">.*?żadnego nowego w tym okresie/s);
  }, 240_000);
});

describe('5 and 6, and the words: what a zero stands beside', () => {
  it('survey: answers and questions without one are said apart, as ankieta status has them', async () => {
    const p = project('ankieta');
    p.write('db/001.sql', SCHEMA);
    await p.scan();
    cpSync(join(FROM_WALK, 'stonekeep.ankieta.json'), join(p.dir, 'stonekeep.ankieta.json'));
    const { data, page } = await stats([p.dir]);
    const [s] = data.projects;
    if (s === undefined || isMissing(s.survey)) throw new Error('no survey');
    const status = (await run(['ankieta', 'status'], p.dir)).out;
    const said = (key: string): number =>
      Number(new RegExp(`^  ${key}: (\\d+)$`, 'm').exec(status)?.[1] ?? 0);
    expect(status).toContain('20 pytań');
    expect(s.survey).toMatchObject({
      questions: 20,
      unanswered: said('bez oceny'),
      withEvidence: said('potwierdzone'),
      withoutEvidence: said('brak dowodu'),
      needsReview: said('wymaga przeglądu'),
    });
    expect(s.survey.unanswered).toBe(19);
    const risk = cell(page, 'k-ryzyko');
    const q = s.survey;
    expect(read(risk)).toContain(
      `1 z 20pytań ankiety z odpowiedzią; potwierdzone: ${q.withEvidence}; częściowo: ${q.partial}; brak dowodu: ${q.withoutEvidence}; wymaga przeglądu: ${q.needsReview}`,
    );
    expect(q.withEvidence + q.partial + q.withoutEvidence + q.needsReview).toBe(1);
    expect(page).not.toContain('z 20 odpowiedzi');
    expect(page).toContain('Pytań w ankiecie: <b>20</b>.');
  }, 120_000);

  it('a project without code the program reads: recipients are missing, the record is beside', async () => {
    const dir = join(work, 'rumianek');
    cpSync(join(EXAMPLES, 'sklep-rumianek', 'projekt'), dir, { recursive: true });
    const git = (args: string[], day: string) =>
      execFileSync(
        'git',
        [
          '-c',
          'user.name=T',
          '-c',
          'user.email=t@example.test',
          '-c',
          'core.autocrlf=false',
          ...args,
        ],
        {
          cwd: dir,
          stdio: 'pipe',
          env: {
            ...process.env,
            GIT_AUTHOR_DATE: `${day}T12:00:00+01:00`,
            GIT_COMMITTER_DATE: `${day}T12:00:00+01:00`,
          },
        },
      );
    git(['init', '-q', '-b', 'main'], '2026-10-01');
    git(['add', '-A'], '2026-10-01');
    git(['commit', '-q', '-m', 'start'], '2026-10-01');
    writeFileSync(join(dir, 'NOTATKA.md'), 'notatka\n');
    git(['add', '-A'], '2026-11-03');
    git(['commit', '-q', '-m', 'notatka'], '2026-11-03');
    const { data, page } = await stats([dir]);
    const [s] = data.projects;
    if (s === undefined || isMissing(s.declared) || isMissing(s.waiting)) throw new Error('none');
    expect(history0(s)).toMatchObject({ replayed: 1, cut: 'none' });
    expect(s.recipients).toEqual({ missing: true, reason: 'not-evaluated', why: NO_CODE });
    const recipients = cell(page, 'k-odb');
    expect(recipients).toContain('brak danych');
    expect(recipients).not.toContain('class="wielka"');
    expect(recipients).toContain(
      `W rejestrze czynności wpisanych odbiorców: <b>${s.declared.named}</b>.`,
    );
    expect(s.declared.named).toBe(5);

    // (a) the project has no answers at all, and its record covers every table. Ten of the eleven fields
    // have their purpose there; the eleventh is of a special category (Art. 9), which a purpose alone
    // does not carry.
    const undecided = s.waiting.find((g) => g.kind === 'undecided');
    expect(undecided?.items).toHaveLength(11);
    expect(undecided?.purposeInRecord).toBe(10);
    expect(undecided?.special).toHaveLength(1);
    expect(undecided?.next).toContain('Cel 10 z tych pól jest już w rejestrze czynności');
    expect(undecided?.next).toContain('Pola szczególnej kategorii (art. 9)');
    expect(cell(page, 'k-teraz')).toContain('cel do przepisania z rejestru czynności: 10 pól');
    expect(cell(page, 'k-dane')).toContain('w tym 10 z celem w rejestrze czynności');

    // (d) no remote here: the command names a base that this repository has
    expect(s.collected).toMatchObject({
      missing: true,
      command: expect.stringContaining('stonekeep pr --base HEAD~1 ') as string,
    });
    expect(page).not.toContain('origin/main');

    // (b) a zero of risks beside answers that the project has outgrown, and with no risk described
    if (isMissing(s.dpia)) throw new Error('no assessment');
    const stale: Statistics = structuredClone(data);
    const d = stale.projects[0]?.dpia;
    if (d === undefined || isMissing(d)) throw new Error('no assessment');
    d.stale = 12;
    d.risks.highToday = 0;
    const withStale = renderStatisticsHtml(stale);
    // the big sign is what is known: twelve answers to assess again, and never a zero of risks before it
    expect(read(cell(withStale, 'k-ryzyko'))).toContain(
      '12odpowiedzi oceny skutków do ponownej oceny, bo projekt się zmienił; według dawnych odpowiedzi: 0 ryzyk z oceną 3 lub 4',
    );
    expect(cell(withStale, 'k-ryzyko')).not.toContain('<b>0</b><span>ryzyk');
    // risks that nobody assessed: their number leads, not a zero of grave ones
    const bare: Statistics = structuredClone(data);
    const b = bare.projects[0]?.dpia;
    if (b === undefined || isMissing(b)) throw new Error('no assessment');
    b.stale = 0;
    b.risks = { described: 5, notAssessed: 2, highBefore: 0, highToday: 0, highAfter: 0 };
    expect(read(cell(renderStatisticsHtml(bare), 'k-ryzyko'))).toContain(
      '2ryzyka bez oceny z 5 opisanych; wśród ocenionych: 0 ryzyk z oceną 3 lub 4',
    );
    expect(withStale).toContain(
      '12 odpowiedzi oceny jest nieaktualnych, więc ta liczba może nie odpowiadać projektowi',
    );
    d.risks = { described: 0, notAssessed: 0, highBefore: 0, highToday: 0, highAfter: 0 };
    const withNone = renderStatisticsHtml(stale);
    expect(cell(withNone, 'k-ryzyko')).toContain(
      'ocena skutków nie opisuje jeszcze żadnego ryzyka',
    );
    expect(cell(withNone, 'k-ryzyko')).not.toContain('ryzyk z oceną 3 lub 4');
    expect(withNone).toContain(
      'ocena nie opisuje jeszcze żadnego ryzyka, więc nie ma czego liczyć',
    );
  }, 240_000);

  it('(a) counts only the fields whose purpose the record really gives', async () => {
    const p = project('rejestr');
    p.write('db/001.sql', SCHEMA);
    await p.scan();
    const activity = (id: string, purpose: string, field: string): string =>
      `  - id: ${id}\n    name: Czynność ${id}\n    purposes: [${purpose}]\n    legalBasis: [contract]\n    dataSubjects: [klienci]\n    fields: [${field}]\n    recipients: []\n    retention: 3 lata (przykład)\n`;
    // two fields without an answer: the record gives the purpose of one, and leaves the other to fill in
    p.write(
      'stonekeep.ropa.yaml',
      `version: 1\nlanguage: pl\ncontroller:\n  name: Sklep (przykład)\n  contact: kontakt@sklep.example\nactivities:\n${activity('konta', 'kontakt w sprawie zamówienia', 'users.email')}${activity('inne', '"TODO: cel"', 'users.imie')}`,
    );
    const { data, page } = await stats([p.dir]);
    const [s] = data.projects;
    if (s === undefined || isMissing(s.waiting)) throw new Error('nothing waits');
    const undecided = s.waiting.find((g) => g.kind === 'undecided');
    expect(undecided?.items.map((i) => i.text)).toEqual([
      'users.email: brak celu i osoby odpowiedzialnej (cel jest w rejestrze czynności)',
      'users.imie: brak celu i osoby odpowiedzialnej',
    ]);
    expect(undecided?.purposeInRecord).toBe(1);
    expect(cell(page, 'k-teraz')).toContain('w tym 1 z celem w rejestrze czynności');
    expect(undecided?.next).toContain('Cel 1 z tych pól jest już w rejestrze czynności');
    expect(undecided?.next).toContain('Przy pozostałych wpisuje cel i właściciela.');
    // the purpose itself is a text of a person and stays in its file
    expect(page).not.toContain('kontakt w sprawie');
    expect(JSON.stringify(data)).not.toContain('kontakt w sprawie');

    // without a record nothing is said about it, and the step is the old one
    rmSync(join(p.dir, 'stonekeep.ropa.yaml'));
    const without = await stats([p.dir]);
    const plain = without.data.projects[0]?.waiting;
    if (plain === undefined || isMissing(plain)) throw new Error('nothing waits');
    expect(plain.find((g) => g.kind === 'undecided')?.purposeInRecord).toBeUndefined();
    expect(plain.find((g) => g.kind === 'undecided')?.next).toContain(
      'wpisuje cel i właściciela każdego pola',
    );
    expect(without.page).not.toContain('z celem w rejestrze');
  }, 120_000);

  it('(d) a copy with a remote gets the main branch of the remote as the base', async () => {
    const p = await history('zrodlo', 0);
    const clone = join(work, 'kopia');
    execFileSync('git', ['clone', '-q', pathToFileURL(p.dir).href, clone], { stdio: 'pipe' });
    const { data } = await stats([clone]);
    expect(data.projects[0]?.collected).toMatchObject({
      command: expect.stringContaining('stonekeep pr --base origin/main ') as string,
    });
  }, 240_000);

  it('(c) a number of changes says changes, and the list of questions says things', async () => {
    const p = await history('jednostki', 0);
    const { data, page } = await stats([p.dir]);
    const c = allPeriod(data.projects[0]);
    expect(cell(page, 'k-zmiany')).toMatch(/zmian(?:a|y)? do decyzji człowieka/);
    expect(page).toMatch(/<th scope="row">zmian(?:a|y)? do decyzji człowieka<\/th>/);
    if (c.askedThings > 0)
      expect(page).toMatch(
        /Pytania do człowieka w tym okresie: \d+ rzecz(?:y)? w \d+ zmian(?:ie|ach)<\/summary>/,
      );
    expect(page).not.toMatch(/Pytania do człowieka w tym okresie \(\d+\)/);
  }, 240_000);

  it('(e) without git the count of things to do says that stopped changes are not in it', async () => {
    const p = project('bez-git');
    p.write('db/001.sql', SCHEMA);
    await p.scan();
    const { data, page } = await stats([p.dir]);
    const [s] = data.projects;
    expect(s?.history).toMatchObject({ missing: true });
    const now = cell(page, 'k-teraz');
    expect(now).toContain(
      'Bez miejsc w kodzie, które łamią zakaz albo regułę: brak danych, bo folder nie jest repozytorium git',
    );
    expect(page).toContain('<b>Bez historii zmian.</b>');
    // and no command that needs two versions
    expect(s?.collected).toMatchObject({ missing: true });
    expect(page).not.toContain('stonekeep pr --base');
  }, 120_000);
});
