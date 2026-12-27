/**
 * `stonekeep statystyki`: every number against a project small enough to count by hand, and what the page
 * must never do: draw a missing source as a zero, mix what was judged now with what was written then, or
 * let a word that a person typed come out.
 */
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { git, gitStarts, openGitRun, openPastTree } from '@stonekeep/core';
import { compareRevisions } from '../src/changes.js';
import { main, type Io } from '../src/index.js';
import { collect, isMissing, roleShown, type Statistics } from '../src/stats/model.js';
import { cmd, span } from '../src/stats/html.js';
import { auditOf, OWN_POINT } from '../src/stats/sources.js';
import { renderStatisticsHtml } from '../src/stats/page.js';
import { compared } from '../src/stats/overview.js';
import {
  changesPl,
  fieldsPl,
  form,
  inTablesPl,
  lab,
  LABELS,
  num,
  ofCheckedPl,
  type Label,
} from '../src/stats/words.js';

const TODAY = '2026-12-22';
const EXAMPLES = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'examples');
/** Files that a real walk of the example shop left: three runs of one request, its case, a survey. */
const FROM_WALK = join(EXAMPLES, 'statystyki', 'z-przebiegu');
const starts = (): number => gitStarts();
const failed = (out: Buffer | { stderr: string }): out is { stderr: string } =>
  !Buffer.isBuffer(out);
const EPOCH = String(Date.parse(`${TODAY}T11:00:00Z`) / 1000);
let work: string;

beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), 'stonekeep-staty-'));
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
const POLICY = (owner = 'zespół sklepu') =>
  `version: 1\nblocking: []\nfields:\n  users.email:\n    purpose: kontakt w sprawie zamówienia\n    owner: ${owner}\n    reviewBy: 2026-11-30\nexceptions: []\n`;

/** Three versions: a start, a column that nobody put into the map, and the map brought up to date. */
async function small(name = 'maly', owner?: string) {
  const p = project(name);
  p.git(['init', '-q', '-b', 'main']);
  p.write(
    'stonekeep.config.json',
    `{\n  "project": "${name}",\n  "datamap": "stonekeep-datamap.json"\n}\n`,
  );
  p.write('db/001.sql', SCHEMA);
  p.write('stonekeep.policy.yaml', POLICY(owner));
  await p.scan();
  p.commit('2026-10-05', 'start');
  p.write('db/002.sql', 'ALTER TABLE users ADD COLUMN telefon varchar(32);\n');
  p.commit('2026-11-10', 'telefon');
  await p.scan();
  p.commit('2026-12-01', 'mapa');
  return p;
}

async function stats(dirs: string[], more: string[] = []) {
  const html = join(work, 'strona.html');
  const r = await run([
    'statystyki',
    ...dirs,
    '-o',
    html,
    '--zapisz',
    `json=${join(work, 'liczby.json')}`,
    '--limit-czasu',
    '600',
    ...more,
  ]);
  expect(r.err.replace(/^(?:uwaga|statystyki):.*\n/gm, '')).toBe('');
  expect(r.code).toBe(0);
  return {
    ...r,
    page: readFileSync(html, 'utf8'),
    json: readFileSync(join(work, 'liczby.json'), 'utf8'),
    data: JSON.parse(readFileSync(join(work, 'liczby.json'), 'utf8')) as Statistics,
  };
}

describe('counts in Polish', () => {
  it('has the form of 1, 2, 5, 12 and 22', () => {
    expect([1, 2, 5, 12, 22].map(changesPl)).toEqual([
      '1 zmiana',
      '2 zmiany',
      '5 zmian',
      '12 zmian',
      '22 zmiany',
    ]);
    expect([1, 2, 5, 12, 22].map(fieldsPl)).toEqual([
      '1 pole',
      '2 pola',
      '5 pól',
      '12 pól',
      '22 pola',
    ]);
    expect([0, 1, 3, 13, 23, 112].map((n) => form(n, 'a', 'b', 'c'))).toEqual([
      'c',
      'a',
      'b',
      'c',
      'b',
      'c',
    ]);
    expect([1, 2].map(inTablesPl)).toEqual(['w 1 tabeli', 'w 2 tabelach']);
    expect([1, 9].map(ofCheckedPl)).toEqual(['z 1 sprawdzonej zmiany', 'z 9 sprawdzonych zmian']);
  });

  const NUMBERS = [0, 1, 2, 5, 12, 22] as const;
  const KEYS = Object.keys(LABELS) as Label[];

  it.each(KEYS)('label %s has its form for 0, 1, 2, 5, 12 and 22', (key) => {
    const [one, few, many] = LABELS[key];
    expect(NUMBERS.map((n) => lab(n, key))).toEqual([many, one, few, many, many, few]);
    expect(num(22, key)).toBe(`22 ${few}`);
    // three forms that are really written: none empty, none with a number of its own in front
    for (const text of [one, few, many]) expect(text).toMatch(/^[a-ząćęłńóśźż]/);
  });

  it('a few labels, word by word', () => {
    expect(NUMBERS.map((n) => num(n, 'recipientsCan'))).toEqual([
      '0 odbiorców może dostać dane',
      '1 odbiorca może dostać dane',
      '2 odbiorcy mogą dostać dane',
      '5 odbiorców może dostać dane',
      '12 odbiorców może dostać dane',
      '22 odbiorcy mogą dostać dane',
    ]);
    expect([1, 2, 5].map((n) => num(n, 'measures'))).toEqual([
      '1 środek do wdrożenia',
      '2 środki do wdrożenia',
      '5 środków do wdrożenia',
    ]);
    expect([1, 2, 5].map((n) => num(n, 'rowsDeleted'))).toEqual([
      '1 wiersz usunięty',
      '2 wiersze usunięte',
      '5 wierszy usuniętych',
    ]);
    expect([1, 2, 5].map((n) => num(n, 'actionsWaiting'))).toEqual([
      '1 działanie po audycie otwarte',
      '2 działania po audycie otwarte',
      '5 działań po audycie otwartych',
    ]);
    expect([1, 2, 5].map((n) => num(n, 'special'))).toEqual([
      '1 pole szczególnej kategorii (art. 9 RODO)',
      '2 pola szczególnych kategorii (art. 9 RODO)',
      '5 pól szczególnych kategorii (art. 9 RODO)',
    ]);
  });

  /** The committed example with every count of the sections set to one number. */
  const pageWith = (n: number): string => {
    const data = JSON.parse(
      readFileSync(join(EXAMPLES, 'statystyki', 'statystyki.json'), 'utf8'),
    ) as Statistics;
    const all = (value: unknown): unknown =>
      typeof value === 'number'
        ? n
        : Array.isArray(value)
          ? value.map(all)
          : typeof value === 'object' && value !== null
            ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, all(v)]))
            : value;
    for (const p of data.projects) {
      const open = p as unknown as Record<string, unknown>;
      for (const part of ['today', 'requests', 'declared', 'dpia', 'audit', 'survey'])
        open[part] = all(open[part]);
      for (const period of p.periods)
        if (!isMissing(period.changes)) {
          const { from, to } = period;
          Object.assign(period, { changes: all(period.changes), from, to });
        }
      if (!isMissing(p.recipients)) {
        const [first] = p.recipients;
        p.recipients = first === undefined ? [] : Array.from({ length: n }, () => ({ ...first }));
      }
    }
    return (
      renderStatisticsHtml(data)
        .replace(/<style[\s\S]*?<\/style>/g, ' ')
        // a list of rules by their names: a name is no counted noun
        .replace(/<ul class="podzial">[\s\S]*?<\/ul>/g, ' ')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/g, ' ')
        .replace(/\s+/g, ' ')
    );
  };

  it.each(NUMBERS)('the page with %i of everything has no noun in a wrong form', (n) => {
    const text = pageWith(n);
    const right = KEYS.map((key) => lab(n, key));
    const wrong: string[] = [];
    for (const key of KEYS)
      for (const other of LABELS[key]) {
        if (other === lab(n, key) || right.some((r) => r.startsWith(other))) continue;
        if (
          new RegExp(
            // `z 2 sprawdzonych zmian` is a genitive after `z`, and right
            `(?<![\\d.,]|[zZ] )${n} ${other.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![a-ząćęłńóśźż])`,
          ).test(text)
        )
          wrong.push(`${n} ${other}`);
      }
    expect(wrong).toEqual([]);
    // what the page said wrongly before, whatever builds the label
    if (n === 1)
      expect(text).not.toMatch(
        /(?<![\d.,])1 (środków|działań|wierszy|odbiorców|kolumn|ryzyk|pól|prób|przebiegów|wniosków|pytań|wpisów|przekazań|niewykonanych)(?![a-ząćęłńóśźż])/,
      );
    if (n === 2 || n === 22)
      expect(text).not.toMatch(
        new RegExp(
          // `1 z 22 pytań ankiety` is a genitive after `z`, and right
          `(?<![\\d.,]|[zZ] )${n} (środków|działań|wierszy|odbiorców|kolumn i|ryzyk|pól|prób|przebiegów|wniosków|pytań|wpisów|przekazań|niewykonanych) `,
        ),
      );
    // and the labels are there: as a row, or named in the line of zeros
    for (const key of ['rowsDeleted', 'measures', 'actionsDone', 'recipientsCan'] as const)
      expect(text).toContain(n === 0 && key !== 'recipientsCan' ? LABELS[key][2] : num(n, key));
  });

  it('puts the zeros into one line, and keeps the zero that a person looks for as a row', () => {
    const page = renderStatisticsHtml(
      JSON.parse(
        readFileSync(join(EXAMPLES, 'statystyki', 'statystyki.json'), 'utf8'),
      ) as Statistics,
    );
    const zeros = [...page.matchAll(/<p class="zera"><b>Zero:<\/b> ([^<]+)<\/p>/g)].map(
      (m) => m[1] ?? '',
    );
    expect(zeros.length).toBeGreaterThan(2);
    expect(zeros.join(' ')).toContain('wierszy zanonimizowanych');
    // no row of the ledger is a plain zero any more, but for the three that are good news
    const rows = [...page.matchAll(/<td class="n">0<\/td><th scope="row">([^<]+)</g)].map(
      (m) => m[1] ?? '',
    );
    const kept = new Set<string>([
      LABELS.casesOverdue[2],
      LABELS.measuresLate[2],
      LABELS.actionsLate[2],
    ]);
    const sections46 = rows.filter(
      (r) => !/zmian|zatrzyman|pytaniem|bez uwag|pól|kolumn|porówna/.test(r),
    );
    // and a zero of risks stays a row while answers of the assessment are stale: it says so itself
    const said = (r: string): boolean =>
      r.startsWith(`${LABELS.risksHighToday[2]}; `) && r.includes('nieaktualn');
    expect(sections46.filter((r) => !kept.has(r) && !said(r))).toEqual([]);
    expect(sections46.length).toBeGreaterThan(0);
  });

  it('says one day once', () => {
    expect(span('2026-12-27', '2026-12-27').replace(/&nbsp;/g, ' ')).toBe('27 grudnia 2026');
    expect(span('2026-12-01', '2026-12-27').replace(/&nbsp;/g, ' ')).toBe(
      '1 grudnia 2026 – 27 grudnia 2026',
    );
  });
});

describe('a project counted by hand', () => {
  it('gives the fields, the judged changes and what waits', async () => {
    const p = await small();
    const { data, page } = await stats([p.dir]);
    const [s] = data.projects;
    if (s === undefined || isMissing(s.today) || isMissing(s.history) || isMissing(s.waiting))
      throw new Error('a source is missing');
    // email, imie and telefon; one decision (email)
    expect(s.today).toMatchObject({
      fields: 3,
      inMap: 3,
      outsideMap: 0,
      special: 0,
      tables: 1,
      tablesRead: 1,
      columnsRead: 4,
      decided: 1,
      withPurpose: 1,
      withOwner: 1,
      withRetention: 0,
    });
    expect(s.today.byCategory).toEqual({ contact: 2, identity: 1 });
    expect(s.history).toMatchObject({
      commits: 3,
      replayed: 2,
      changesInWindow: 2,
      failed: 0,
      shallow: false,
      cut: 'none',
      from: '2026-10-05',
      to: '2026-12-01',
    });
    expect(s.history.ms).toBeUndefined();
    // the column outside of the map stops; the version with the map asks about the new field
    expect(s.replayed.map((r) => [r.date, r.outcome])).toEqual([
      ['2026-11-10', 'stopped'],
      ['2026-12-01', 'asked'],
    ]);
    expect(s.replayed[0]?.items).toMatchObject([
      {
        decision: 'block',
        kind: 'unmapped-field',
        fieldId: 'users.telefon',
        fate: 'mapped',
        fateOn: '2026-12-01',
        rule: 'pole poza mapą danych',
      },
    ]);
    expect(
      s.points.map((x) => [x.date, x.state.fields, x.state.outsideMap, x.state.decided]),
    ).toEqual([
      ['2026-10-05', 2, 0, 1],
      ['2026-11-10', 3, 1, 1],
      ['2026-12-01', 3, 0, 1],
    ]);
    const all = s.periods.find((x) => x.key === 'all');
    const month = s.periods.find((x) => x.key === '30');
    expect(all?.changes).toMatchObject({
      checked: 2,
      stopped: 1,
      asked: 1,
      clean: 0,
      incomplete: 0,
      stoppedThings: 1,
    });
    // 23 November to 22 December holds the last change only; the 30 days before hold the other
    expect(month?.changes).toMatchObject({
      checked: 1,
      stopped: 0,
      asked: 1,
      previous: { checked: 1, stopped: 1, from: '2026-10-24', to: '2026-11-22' },
    });
    expect(month?.dataBefore).toEqual({ date: '2026-11-10', fields: 3, decided: 1, special: 0 });
    expect(s.waiting.map((g) => [g.kind, g.items.length])).toEqual([
      ['review-overdue', 1],
      ['undecided', 2],
    ]);
    expect(s.waiting[0]?.items[0]).toEqual({
      text: 'users.email',
      owner: 'zespół sklepu',
      due: '2026-11-30',
    });
    expect(isMissing(s.collected)).toBe(true);
    expect(page).toContain(
      'Program przeszedł tę historię dziś i ocenił każdą dawną zmianę tak, jak ocenia nowe',
    );
    expect(page).toContain('Program zatrzymał <b>1</b> z 2 sprawdzonych zmian.');
    expect(page).toContain('W schemacie są <b>3 pola</b> z danymi osobowymi w 1 tabeli.');

    // the panel of the first screen says the same numbers, and each cell leads to a section that is there
    expect(page).toContain(
      '<p class="wielka">1</p><p class="kpod">zmiana zatrzymana z 2 sprawdzonych zmian, 5&nbsp;października&nbsp;2026',
    );
    expect(page).toContain(
      '<p class="wielka">0</p><p class="kpod">zmian zatrzymanych z 1 sprawdzonej zmiany, 23&nbsp;listopada&nbsp;2026',
    );
    expect(page).toContain(
      'Zatrzymanych: <span class="znak" aria-hidden="true">\u22121</span> o 1 mniej niż w poprzednich 30 dniach.',
    );
    expect(page).toContain(
      '<p class="wielka">3</p><p class="kpod">pola z danymi osobowymi w 1 tabeli</p>',
    );
    expect(page).toContain(
      '<p class="wielka">2</p><p class="kpod">sprawy czekają na człowieka (pozycji na liście: 3)',
    );
    expect(page).toContain('<li><b>2</b><span>bez celu albo osoby odpowiedzialnej</span></li>');
    const ids = new Set([...page.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]));
    const links = [...page.matchAll(/ href="#([^"]+)"/g)].map((m) => m[1]);
    expect(links).toHaveLength(6);
    expect(links.filter((l) => !ids.has(l))).toEqual([]);
    expect(ids.size).toBe([...page.matchAll(/ id="/g)].length);
    // the version a stopped change was compared with: the base for `stonekeep pr`
    expect(s.replayed[0]?.base).toMatch(/^[0-9a-f]{10}$/);
    expect(s.replayed[1]?.base).toBe(s.replayed[0]?.commit);
  });

  it('says a comparison in words with its sign, and keeps a command whole', () => {
    expect(compared(5, 3, 'w poprzednich 90 dniach')).toBe(
      '<span class="znak" aria-hidden="true">+2</span> o 2 więcej niż w poprzednich 90 dniach',
    );
    expect(compared(3, 3, 'w poprzednich 30 dniach')).toContain('tyle samo co w poprzednich');
    expect(compared(0, 4, 'x')).toContain('o 4 mniej niż x');
    // an option stays with its value; the text is what a person types
    expect(cmd('stonekeep pr --base 1a2b3c --json')).toBe(
      '<code class="cmd"><span>stonekeep</span> <span>pr</span> <span>--base 1a2b3c</span> <span>--json</span></code>',
    );
    expect(cmd('stonekeep pr --base 1a2b3c').replace(/<[^>]+>/g, '')).toBe(
      'stonekeep pr --base 1a2b3c',
    );
  });

  it('is a page without a script and without an address, and the same twice', async () => {
    const p = await small();
    const first = await stats([p.dir]);
    const again = await stats([p.dir]);
    expect(again.page).toBe(first.page);
    expect(again.json).toBe(first.json);
    expect(first.page).toContain(`content="default-src 'none'; style-src 'unsafe-inline'"`);
    expect(first.page).not.toMatch(
      /<script|https?:\/\/|javascript:|<link|<img|@import|url\((?!#)/i,
    );
    // the repository itself was only read
    expect(execFileSync('git', ['status', '--porcelain'], { cwd: p.dir }).toString()).toBe('');
    expect(
      execFileSync('git', ['worktree', 'list'], { cwd: p.dir }).toString().trim().split('\n'),
    ).toHaveLength(1);
  });

  it('keeps results written then apart from what is judged now', async () => {
    const p = await small();
    const review = {
      version: 1,
      kind: 'change-review',
      ok: false,
      decision: 'block',
      complete: true,
      items: [{ decision: 'block' }, { decision: 'show' }],
    };
    p.write('stonekeep-przeglady/2026-11-10-abc.json', JSON.stringify(review));
    p.write(
      'stonekeep-przeglady/2026-11-12-def.json',
      JSON.stringify({ ...review, decision: 'show', ok: true, items: [] }),
    );
    p.write(
      'stonekeep-przeglady/bez-daty.json',
      JSON.stringify({ ...review, decision: 'review', items: [] }),
    );
    p.write(
      'stonekeep-przeglady/jan-kowalski-stary.json',
      JSON.stringify({ ...review, version: 7 }),
    );
    p.write('stonekeep-przeglady/zepsuty.json', '{ "kind": ');
    const { data, page, err, json } = await stats([p.dir]);
    const c = data.projects[0]?.collected;
    expect(c).toEqual({
      files: 3,
      leftOut: 2,
      undated: 1,
      tally: { checked: 3, clean: 1, asked: 1, stopped: 1, incomplete: 0 },
      from: '2026-11-10',
      to: '2026-11-12',
      stoppedThings: 1,
    });
    // named for the person at the terminal, and nowhere in what may be passed on
    expect(err).toContain('pominięto jan-kowalski-stary.json');
    expect(err).toContain('pominięto zepsuty.json');
    expect(page + json).not.toMatch(/kowalski|zepsuty/);
    expect(page).toContain('To osobne liczenie: nie sumuje się z policzonym wstecz.');
    expect(page).toContain('Pominięto 2 pliki');
  });
});

describe('a source that is missing', () => {
  it('is said to be missing for an empty folder, never a zero', async () => {
    const dir = join(work, 'pusty');
    mkdirSync(dir);
    const { data, page } = await stats([dir]);
    const [s] = data.projects;
    expect(s?.today).toMatchObject({ missing: true, command: 'stonekeep scan' });
    expect(s?.history).toMatchObject({ missing: true });
    expect(s?.waiting).toMatchObject({ missing: true });
    expect(s?.replayed).toEqual([]);
    expect(page.match(/Brak danych/g)?.length).toBeGreaterThanOrEqual(4);
    expect(page).not.toMatch(/Program (?:nie )?zatrzymał|W schemacie/);
    expect(page).not.toContain('class="ksiega"');
  });

  it('counts the files of today where there is no git', async () => {
    const p = project('bez-git');
    p.write('db/001.sql', SCHEMA);
    await p.scan();
    const { data, page } = await stats([p.dir]);
    const [s] = data.projects;
    expect(s?.today).toMatchObject({ fields: 2, decided: 0 });
    expect(s?.history).toMatchObject({
      missing: true,
      why: expect.stringContaining('nie jest repozytorium git') as string,
    });
    expect(page).toContain('W schemacie są <b>2 pola</b>');
    expect(page).toContain('nie jest repozytorium git');
    // one project and no history: nothing to choose between, so no filter
    expect(page).not.toContain('<div class="filtry">');
    expect(page).not.toContain('<label for=');
  });

  it('says that a shallow clone holds no older changes', async () => {
    const p = await small();
    const clone = join(work, 'plytka');
    execFileSync('git', ['clone', '-q', '--depth', '1', pathToFileURL(p.dir).href, clone], {
      stdio: 'pipe',
    });
    const { data, page } = await stats([clone]);
    const [s] = data.projects;
    expect(s?.history).toMatchObject({
      commits: 1,
      replayed: 0,
      changesInWindow: 0,
      shallow: true,
      shallowCut: true,
    });
    expect(s?.replayed).toEqual([]);
    expect(s?.today).toMatchObject({ fields: 3 });
    expect(page).toContain('płytką kopią');
    // not in a footnote only: the first screen and the things to do say it, with the command
    expect(page).toContain('<b>Niepełne.</b> Historia jest ucięta');
    expect(page).toContain('<b>Historia zmian jest niepełna.</b>');
    expect(page.replace(/<[^>]+>/g, '')).toContain('git fetch --unshallow');
    expect(page).toContain('W tym okresie w historii nie ma żadnej zmiany.');
  });

  it('names a broken file and leaves it out', async () => {
    const p = await small();
    p.write('stonekeep-datamap.json', '{ "version": 1, "fields": [');
    const { data, err, page } = await stats([p.dir]);
    const [s] = data.projects;
    expect(s?.today).toMatchObject({ missing: true, command: 'stonekeep check' });
    expect(err).toContain('uwaga: pominięto stonekeep-datamap.json:');
    // the history is that of the commits, which still read
    expect(s?.replayed).toHaveLength(2);
    expect(page).toContain(
      'plik stonekeep-datamap.json jest w projekcie, ale nie daje się odczytać',
    );
    // and the file is a thing to do, with its name
    expect(s?.unreadable).toMatchObject([{ file: 'stonekeep-datamap.json' }]);
  });

  it('stops at the time limit and says how far it came', async () => {
    const p = await small();
    const html = join(work, 'czas.html');
    const json = join(work, 'czas.json');
    const r = await run([
      'statystyki',
      p.dir,
      '-o',
      html,
      '--zapisz',
      `json=${json}`,
      '--limit-czasu',
      '1',
      '--zmiany',
      '1',
    ]);
    expect(r.code).toBe(0);
    const s = (JSON.parse(readFileSync(json, 'utf8')) as Statistics).projects[0];
    if (s === undefined || isMissing(s.history)) throw new Error('no history');
    // one change of two was asked for, or the second ran out: either way the page says it is not all
    expect(s.history.cut).not.toBe('none');
    expect(s.replayed.length).toBeLessThanOrEqual(1);
    expect(readFileSync(html, 'utf8')).toMatch(
      /Policzono \d+ najnowszych zmian z 2|Zabrakło czasu/,
    );
  });
});

describe('the history read ahead', () => {
  it('answers as git does, question by question', async () => {
    const p = await small();
    p.write('dok/a/uwagi.txt', 'tekst\n');
    p.write('dok/obraz.png', 'nie obraz');
    p.commit('2026-12-05', 'folder');
    const text = (out: Buffer | { stderr: string }) =>
      failed(out) ? `failed` : out.toString('latin1');
    const log = text(git(p.dir, ['log', '--format=%H']))
      .trim()
      .split('\n');
    const [head = '', parent = ''] = log;
    const blob = text(git(p.dir, ['rev-parse', `${head}:db/001.sql`])).trim();
    const questions: [string[], string?][] = [
      [['ls-tree', '--full-tree', '-z', head, '--', 'db/001.sql']],
      [['ls-tree', '--full-tree', '-z', head, '--', 'dok']],
      [['ls-tree', '--full-tree', '-z', head, '--', 'dok/a/uwagi.txt']],
      [['ls-tree', '--full-tree', '-z', parent, '--', 'dok/a/uwagi.txt']],
      [['ls-tree', '--full-tree', '-z', head, '--', 'nie-ma/pliku.txt']],
      [['ls-tree', '--full-tree', '-z', head, '--', 'db/001.sql/dalej']],
      [['ls-tree', '-r', '-z', '-l', '--full-tree', head]],
      [['ls-tree', '-r', '-z', '-l', '--full-tree', parent]],
      [['show', '--no-textconv', `${head}:stonekeep.policy.yaml`]],
      [['show', '--no-textconv', `${parent}:db/002.sql`]],
      [['rev-parse', '--verify', '--quiet', `${parent}^{commit}`]],
      [['rev-parse', '--verify', '--quiet', 'HEAD^{commit}']],
      [['merge-base', head, parent]],
      [['merge-base', head, head]],
      [['cat-file', '--batch'], `${blob}\n`],
      [['ls-files', '--others', '--exclude-standard', '-z']],
      [['ls-files', '--others', '--ignored', '--exclude-standard', '--directory', '-z']],
    ];
    const answers = (plain: boolean): { said: string[]; starts: number } => {
      const tree = openPastTree(p.dir, { plain });
      if ('stderr' in tree) throw new Error(tree.stderr);
      try {
        if (!plain) expect(tree.readAhead(log)).toBe(true);
        expect(tree.show(head)).toBeUndefined();
        const before = starts();
        const said = questions.map(([args, input]) => text(git(tree.top, args, input)));
        return { said, starts: starts() - before };
      } finally {
        tree.close();
      }
    };
    const real = answers(true);
    const quick = answers(false);
    expect(quick.said).toEqual(real.said);
    expect(real.said.filter((a) => a === 'failed')).toEqual([]);
    expect(real.said[0]).toContain('db/001.sql');
    expect(real.starts).toBe(questions.length);
    // every one of them from memory
    expect(quick.starts).toBe(0);
  });

  it('gives the same result of pr for every change, with a few starts of git', async () => {
    const p = await small();
    const close = openGitRun();
    try {
      const log = git(p.dir, ['log', '--first-parent', '--format=%H %P']);
      if (failed(log)) throw new Error(log.stderr);
      const changes = log
        .toString()
        .trim()
        .split('\n')
        .map((l) => l.split(' '))
        .filter((x) => x[1] !== undefined && x[1] !== '');
      expect(changes).toHaveLength(2);
      const results = async (plain: boolean) => {
        const tree = openPastTree(p.dir, { plain });
        if ('stderr' in tree) throw new Error(tree.stderr);
        try {
          if (!plain) tree.readAhead(changes.flat());
          const out: string[] = [];
          const before = starts();
          for (const [commit = '', base = ''] of changes) {
            expect(tree.show(commit)).toBeUndefined();
            const whole = await compareRevisions(tree.top, { base, today: TODAY });
            out.push(
              JSON.stringify(whole).replaceAll(JSON.stringify(tree.top).slice(1, -1), 'TOP'),
            );
          }
          return { out, starts: starts() - before };
        } finally {
          tree.close();
        }
      };
      const real = await results(true);
      const quick = await results(false);
      expect(quick.out).toEqual(real.out);
      expect(real.out.join('')).toContain('users.telefon');
      // the files of the commit and what changed since its parent: no start for each question
      expect(quick.starts).toBeLessThanOrEqual(3 * changes.length);
      expect(real.starts).toBeGreaterThan(20 * changes.length);
    } finally {
      close();
    }
  });

  it('counts the same with it and without it', async () => {
    const p = await small();
    const options = {
      today: TODAY,
      windowMonths: 12,
      maxChanges: 60,
      seconds: 600,
      timed: false,
      reviewsFolder: 'stonekeep-przeglady',
      requestsFolder: 'stonekeep-wnioski',
      warn: () => undefined,
    };
    const quick = await collect([p.dir], options);
    const real = await collect([p.dir], { ...options, plainGit: true });
    expect(quick).toEqual(real);
    expect(quick.projects[0]?.replayed).toHaveLength(2);
  }, 240_000);
});

describe('requests of persons, the assessment, the audit and the survey', () => {
  it('counts the reports and the case of a folder, and leaves a broken file out', async () => {
    const p = project('wnioski');
    p.write('db/001.sql', SCHEMA);
    await p.scan();
    cpSync(join(FROM_WALK, 'wniosek'), join(p.dir, 'stonekeep-wnioski', 'wniosek'), {
      recursive: true,
    });
    cpSync(join(FROM_WALK, 'stonekeep.ankieta.json'), join(p.dir, 'stonekeep.ankieta.json'));
    p.write('stonekeep-wnioski/zepsuty.json', '{"operation": "delete", "connectors": [');
    // a report of an older program: the same file without the part that judges the request
    const old = JSON.parse(
      readFileSync(join(FROM_WALK, 'wniosek', 'raport-3.json'), 'utf8'),
    ) as Record<string, unknown>;
    delete old['request'];
    p.write('stonekeep-wnioski/Jan Kowalski stary.json', JSON.stringify(old));
    const { data, page, json, err } = await stats([p.dir]);
    const [s] = data.projects;
    if (s === undefined || isMissing(s.requests)) throw new Error('no requests');
    expect(s.requests.files).toBe(4);
    expect(s.requests.leftOut).toBe(2);
    // one request that is open; its last day is a month after the receipt in the case file
    expect(s.requests.cases).toMatchObject({
      total: 1,
      open: 1,
      closed: 0,
      overdue: 0,
      closedLate: 0,
      due: [{ on: '2027-01-26' }],
    });
    // three real runs of that one request: in raport-*.json, 2 rows deleted and 2 kept in all
    expect(s.requests.runs).toMatchObject({
      real: 3,
      dry: 0,
      stoppedDry: 0,
      stoppedReal: 0,
      rows: { deleted: 2, anonymised: 0, detached: 0, kept: 2 },
      keptTables: 1,
      manualRuns: 3,
      manualSteps: 6,
    });
    expect(s.survey).toMatchObject({ questions: 20 });
    expect(isMissing(s.dpia) && isMissing(s.audit)).toBe(true);
    expect(page).toContain('<td class="n">2</td><th scope="row">wiersze usunięte</th>');
    expect(page).toContain('<td class="n">2</td><th scope="row">wiersze zachowane w ');
    // a zero is named in one line under the rows, and is no row of its own
    expect(page).toMatch(/<p class="zera"><b>Zero:<\/b> [^<]*wierszy zanonimizowanych[^<]*<\/p>/);
    expect(page).not.toContain('<td class="n">0</td><th scope="row">wierszy zanonimizowanych');
    expect(page).toContain('Pominięto 2 pliki');
    expect(err).toContain('zepsuty.json');
    // no address of the person, no number of the case, no name of a file with a name in it
    const person = /"(?:email|value)": "([^"]+@[^"]+)"/.exec(
      readFileSync(join(FROM_WALK, 'wniosek', 'raport-1.json'), 'utf8'),
    )?.[1];
    const caseId = (
      JSON.parse(readFileSync(join(FROM_WALK, 'wniosek', 'sprawa.json'), 'utf8')) as { id: string }
    ).id;
    for (const text of [page, json]) {
      if (person !== undefined) expect(text).not.toContain(person);
      expect(text).not.toContain(caseId);
      expect(text).not.toContain('Kowalski');
    }
  });

  it('says that a folder is missing, and reads the assessment and the audit of a project', async () => {
    const dir = join(work, 'rumianek');
    cpSync(join(EXAMPLES, 'sklep-rumianek', 'projekt'), dir, { recursive: true });
    const { data, page } = await stats([dir]);
    const [s] = data.projects;
    if (s === undefined || isMissing(s.dpia) || isMissing(s.audit)) throw new Error('not read');
    expect(s.requests).toMatchObject({
      missing: true,
      command: expect.stringContaining('stonekeep delete --dry-run') as string,
    });
    // as `stonekeep dpia sprawdz` and `stonekeep audyt sprawdz` say of this example on that day
    expect(s.dpia).toMatchObject({
      activities: 3,
      assessed: 3,
      risks: { described: 7, notAssessed: 0, highBefore: 2, highToday: 0, highAfter: 0 },
      stale: 0,
      measuresOpen: 1,
      measuresOverdue: 0,
      measures: [{ due: '2027-03-31', owner: 'programista', overdue: false }],
    });
    expect(s.audit).toMatchObject({
      findings: { open: 2, overdue: 0, done: 1 },
      bySeverity: { srednia: 1, duza: 1 },
      late: [],
    });
    // the same points and the same states as the command of the audit gives for that day
    const said = JSON.parse(
      (await run(['audyt', 'sprawdz', '--json', '--date', TODAY], dir)).out,
    ) as {
      controls: { id: string; state: string }[];
      findings: { state: string }[];
    };
    const inState = (state: string): string[] =>
      said.controls
        .filter((c) => c.state === state)
        .map((c) => (c.id.startsWith('wlasny-') ? OWN_POINT : c.id));
    expect(said.controls.length).toBeGreaterThan(50);
    expect(s.audit.answers).toEqual({
      points: said.controls.length,
      current: inState('ok').length,
      stale: inState('nieaktualne').length,
      staleIds: inState('nieaktualne'),
      toConfirm: inState('do-potwierdzenia').length,
      unanswered: inState('brak').length,
    });
    expect(said.findings.filter((f) => f.state === 'otwarte')).toHaveLength(2);
    expect(said.findings.filter((f) => f.state === 'wykonane')).toHaveLength(1);
    expect(page).toContain('punktów audytu z aktualną odpowiedzią');
    expect(s.survey).toMatchObject({ missing: true });
    expect(s.declared).toMatchObject({ activities: 3 });
    expect(page).toContain('czynności z rozpoczętą oceną skutków');
    expect(page).toContain(
      '<td class="n">2</td><th scope="row">działania po audycie otwarte, w terminie',
    );
    expect(page).toContain('<span class="cmdl"><code class="cmd">');
  });
});

describe('a point that the firm added to its audit', () => {
  it('is counted, and its name stays in the file', () => {
    const dir = join(work, 'rumianek');
    cpSync(join(EXAMPLES, 'sklep-rumianek', 'projekt'), dir, { recursive: true });
    const file = join(dir, 'stonekeep.audyt.yaml');
    const text = readFileSync(file, 'utf8');
    expect(text).toContain('wlasny-zlecenia-papierowe');
    writeFileSync(file, text.replaceAll('wlasny-zlecenia-papierowe', 'wlasny-zofia-testowa'));
    // the day before the answers: each of them is dated after it, so each is to be looked at again
    const read = auditOf(
      dir,
      '2026-12-21',
      (t) => t,
      () => undefined,
    );
    if (isMissing(read) || read.answers === undefined) throw new Error('not read');
    expect(read.answers.stale).toBeGreaterThan(50);
    expect(read.answers.staleIds).toContain(OWN_POINT);
    expect(read.answers.staleIds).toContain('podstawa-prawna');
    expect(JSON.stringify(read)).not.toContain('zofia');
  });
});

describe('several projects', () => {
  it('stand on one page with a filter, and the sums are those of the projects', async () => {
    const a = await small('pierwszy');
    const b = await small('drugi');
    const { data, page } = await stats([a.dir, b.dir]);
    expect(data.projects.map((p) => [p.id, p.name])).toEqual([
      ['p1', 'pierwszy'],
      ['p2', 'drugi'],
    ]);
    for (const id of ['all', 'p1', 'p2', 'o30', 'o90', 'oall'])
      expect(page).toContain(`id="f-${id}"`);
    expect(page).toContain('Program zatrzymał <b>2</b> z 4 sprawdzonych zmian.');
    expect(page).toContain('W 2 projektach jest razem <b>6 pól</b> z danymi osobowymi.');
  });

  it('do not let a project without data into a sum', async () => {
    const a = await small('pierwszy');
    const dir = join(work, 'pusty');
    mkdirSync(dir);
    const { page } = await stats([a.dir, dir]);
    expect(page).toContain('W 1 projekcie są razem <b>3 pola</b> z danymi osobowymi.');
    expect(page).toMatch(/<b>Brak danych<\/b> o historii zmian w: pusty/);
  });
});

describe('words that people typed', () => {
  it('keeps a role and hides what looks like a person', () => {
    expect(roleShown('zespół sklepu')).toBe('zespół sklepu');
    expect(roleShown('IOD')).toBe('IOD');
    expect(roleShown(undefined)).toBeUndefined();
    for (const typed of [
      'Jan Kowalski',
      'jan.kowalski@example.test',
      'tel. 600100200',
      'Anna Nowak-Zielińska (IOD)',
    ])
      expect(roleShown(typed)).toBe('osoba wpisana w zasadach (nie pokazano)');
  });

  it('lets no name, address or number of a person out', async () => {
    const p = project('osoby');
    p.git(['init', '-q', '-b', 'main']);
    p.write('db/001.sql', SCHEMA);
    p.write(
      'stonekeep.policy.yaml',
      'version: 1\nblocking: []\nfields:\n  users.email:\n    purpose: prosiła o to Zofia Wiśniewska, PESEL 44051401359\n    owner: Jan Kowalski\n    reviewBy: 2026-11-30\n  users.imie:\n    purpose: kontakt\n    owner: Anna Nowak\n    retention: do odwołania przez p. Malinowskiego, tel. 600100200\nexceptions: []\n',
    );
    p.write(
      'stonekeep.change-policy.yaml',
      'version: 1\nrevision: "1"\naiRecipients: []\ndecisions: {}\nprohibitions: []\nexceptions:\n  - rule: new-field\n    field: users.email\n    owner: Piotr Zieliński\n    reason: zgodził się mecenas Lewandowski\n    expiresOn: 2026-12-01\n',
    );
    await p.scan();
    p.commit('2026-10-05', 'start dla Zofii Wiśniewskiej');
    p.git(['tag', 'dla-jana-kowalskiego']);
    p.write('db/eksport-Jan-Kowalski.sql', 'ALTER TABLE users ADD COLUMN telefon varchar(32);\n');
    p.commit('2026-11-10', 'telefon Kowalskiego 600100200, jan.kowalski@example.test');
    p.write('stonekeep-przeglady/2026-11-10-jan-kowalski.json', '{}');
    const { page, json, data } = await stats([p.dir]);
    const both = page + json;
    for (const secret of [
      'Kowalski',
      'kowalski',
      'Wiśniewsk',
      'Nowak',
      'nowak',
      'Zieliński',
      'Lewandowski',
      'Malinowski',
      '44051401359',
      '600100200',
      'example.test',
      'mecenas',
      'prosiła',
    ])
      expect(both).not.toContain(secret);
    // the things themselves are counted all the same
    const waiting = data.projects[0]?.waiting;
    if (waiting === undefined || isMissing(waiting)) throw new Error('nothing waits');
    expect(waiting.find((g) => g.kind === 'review-overdue')?.items[0]).toMatchObject({
      text: 'users.email',
      owner: 'osoba wpisana w zasadach (nie pokazano)',
    });
    expect(waiting.find((g) => g.kind === 'exception-ended')?.items).toHaveLength(1);
    expect(data.projects[0]?.replayed).toHaveLength(1);
  });
});

describe('the command', () => {
  it('replaces only a page of its own', async () => {
    const p = await small();
    const other = join(work, 'cudzy.html');
    writeFileSync(other, '<!doctype html><title>notatki</title>');
    const refused = await run(['statystyki', p.dir, '-o', other]);
    expect(refused.code).toBe(2);
    expect(refused.err).toContain('nie jest stroną tego polecenia');
    expect(readFileSync(other, 'utf8')).toContain('notatki');
  });

  it('prints the numbers with --json and writes no page', async () => {
    const p = await small();
    const r = await run(['statystyki', p.dir, '--json', '--limit-czasu', '600'], p.dir);
    expect(r.code).toBe(0);
    const s = JSON.parse(r.out) as Statistics;
    expect(s).toMatchObject({ version: 1, kind: 'stonekeep-statistics', asOf: TODAY });
    expect(execFileSync('git', ['status', '--porcelain'], { cwd: p.dir }).toString()).toBe('');
  });

  it('refuses a folder that is not there and a wrong number', async () => {
    expect((await run(['statystyki', join(work, 'nie-ma')])).code).toBe(2);
    const p = project('x');
    expect((await run(['statystyki', p.dir, '--miesiace', '0'])).code).toBe(2);
    expect((await run(['statystyki', p.dir, '--przeglady', '../inny'])).code).toBe(2);
    const help = await run(['statystyki', '--help']);
    expect(help.out).toContain('statystyki: strona z liczbami');
  });
});
