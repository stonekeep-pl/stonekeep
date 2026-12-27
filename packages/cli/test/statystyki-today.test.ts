/**
 * `stonekeep statystyki`: the first screen on the first day of a client.
 *
 * The question behind every case here: in which state of a real project would this number be a zero, or look
 * complete, while the program did not look? The list, cell by cell, with the answer the page gives now and
 * the test that holds it (tests of earlier rounds are in statystyki-reach.test.ts and statystyki.test.ts):
 *
 * DO ZROBIENIA TERAZ (things that wait)
 *   a ban broken in the first commit (code imported whole)     -> counted, "od początku historii"       [A1]
 *   a ban broken before the counted months                     -> counted, "starsze niż policzony okres"[A2]
 *   grave data to an outside recipient, no decision, no rules  -> counted, with its own reason           [A3]
 *   the same thing stopped as a change and still in the code   -> one thing, with the day of the change  [A4]
 *   a breach in the files that is in no version yet            -> counted, "jeszcze w żadnej wersji"     [A5]
 *   a ban written after the code that breaks it                -> counted, with the day the way came     [A, ban younger]
 *   a decision or an exception covers it                       -> not counted                            [A6]
 *   no git                                                     -> "brak danych, bo ...", never a zero    [A7]
 *   the code is in a language that is not read / no flows      -> the cell says the code was not read    [C1]
 *   a file that cannot be read (seven kinds)                   -> a thing to do each, with name and cause[B1-B3]
 *   a shallow copy, a time limit                               -> a thing to do (reach: 1, statystyki)
 *   no map of data                                             -> the whole cell is "brak danych" (statystyki)
 * CO PROGRAM ZATRZYMAŁ (changes stopped)
 *   a history of one commit                                    -> 0 changes, and beside it what stands in
 *                                                                 the code of today                      [A1]
 *   a limit of changes, a shallow copy, versions not read      -> "Niepełne" with the day (reach: 1, 2)
 *   the rules of the client cannot be read                     -> a thing to do; the numbers say that the
 *                                                                 exceptions are missing                 [B2]
 * CO WIEMY O DANYCH (fields)
 *   a special category covered by a general purpose            -> never "z celem w rejestrze"            [F1]
 *   answers that cannot be read                                -> "brak danych, bo plik ..."             [B1]
 *   no schema the program reads                                -> no map, so "brak danych" (statystyki)
 * WNIOSKI OSÓB (requests)
 *   a case file or a report that cannot be read                -> the same count on the first screen and
 *                                                                 in section 04                          [B3]
 *   a term that has passed                                     -> days after the term, and the next one  [E1]
 *   no folder, only dry runs                                   -> "brak danych" (statystyki)
 * ODBIORCY (recipients)
 *   recipients known only from decisions                       -> "wpisani w decyzjach", code not read   [C1]
 *   no code and no decisions                                   -> "brak danych" (reach: 5 and 6)
 *   code read                                                  -> the number of files read is said       [C2]
 * RYZYKO I AUDYT
 *   an answer of the survey that needs review                  -> its own count, words of ankieta status [D1]
 *   an assessment or an audit that cannot be read              -> "brak danych" and a thing to do        [B1]
 *   an assessment without a risk, stale answers                -> no zero (reach: 5 and 6)
 *   an audit with no open action but points without an answer  -> "9 z 22 punktów", not a zero           [I2]
 *   a survey nobody answered                                   -> "1 z 20 pytań ankiety z odpowiedzią"   [D1]
 * AND ACROSS THE CELLS
 *   an exception that has ended, its way still in the code     -> the way counts, once, with both facts  [H1]
 *   an exception that ends today / for a way that is gone      -> holds today / a leftover in the rules  [H2-H4]
 *   twelve answers that one change made stale                  -> one matter of size 12                  [I1]
 *   nothing waits, but the code could not be judged            -> "nie wiadomo", not a zero              [I2]
 *   a period without any change                                -> "nie było zmian", not 0 of 0           [A1]
 */
import { execFileSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { main, type Io } from '../src/index.js';
import { collect, isMissing, type ProjectStats, type WaitingGroup } from '../src/stats/model.js';
import { renderStatisticsHtml } from '../src/stats/page.js';

const TODAY = '2026-12-22';
const EXAMPLES = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'examples');
const FROM_WALK = join(EXAMPLES, 'statystyki', 'z-przebiegu');
const EPOCH = String(Date.parse(`${TODAY}T11:00:00Z`) / 1000);
let work: string;

beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), 'stonekeep-dzis-'));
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
  return {
    dir,
    git,
    write,
    commit,
    init: () => git(['init', '-q', '-b', 'main']),
    scan: () => run(['scan', dir]),
  };
}
type Project = ReturnType<typeof project>;

// --- a shop of invented data: a table of clients, two outside services, one ban ---------------------------

const CONFIG = `{
  "project": "Sklep Brzoza",
  "datamap": "stonekeep-datamap.json",
  "flows": {
    "models": { "Klient": "users" },
    "modelModules": { "Klient": ["src/modele.ts"] },
    "http": {
      "client": "axios",
      "targets": {
        "ASYSTENT_URL": { "name": "Asystent Fala", "kind": "external_service" },
        "RATY_URL": { "name": "Raty Odra", "kind": "external_service" }
      }
    }
  }
}
`;
const SCHEMA = `CREATE TABLE users (
  id integer PRIMARY KEY,
  email text NOT NULL,
  telefon varchar(32),
  pesel varchar(11)
);
`;
const MODELS = `export interface Klient {
  id: number;
  email: string;
  telefon: string;
  pesel?: string;
}
`;
const ADDRESSES = `export const ASYSTENT_URL = process.env.ASYSTENT_URL ?? '';
export const RATY_URL = process.env.RATY_URL ?? '';
`;
/** The phone of a client goes to an AI service: the ban of the shop forbids it. */
const TO_AI = `import axios from 'axios';
import { ASYSTENT_URL } from './adresy';
import type { Klient } from './modele';

export async function podpowiedz(klient: Klient): Promise<void> {
  await axios.post(ASYSTENT_URL, { telefon: klient.telefon });
}
`;
/** A national number goes to a bank: grave data, a new outside recipient. */
const TO_BANK = `import axios from 'axios';
import { RATY_URL } from './adresy';
import type { Klient } from './modele';

export async function raty(klient: Klient, kwota: number): Promise<void> {
  await axios.post(RATY_URL, { kwota, pesel: klient.pesel });
}
`;
const RULES = `version: 1
revision: 2026-10-01
organization: sklep-brzoza
project: sklep-brzoza
setBy: właścicielka sklepu
aiRecipients: [Asystent Fala]
prohibitions:
  - id: kontakt-nie-do-ai
    categories: [contact]
    sinks: [ai]
    reason: Sklep nie zgodził się na wysyłanie danych klientów do usług AI.
`;

interface Shop {
  rules?: string | false;
  ai?: boolean;
  bank?: boolean;
}
/** The files of the shop, written and scanned, not yet committed. */
async function shop(name: string, o: Shop = {}): Promise<Project> {
  const p = project(name);
  p.init();
  p.write('stonekeep.config.json', CONFIG);
  p.write('db/001.sql', SCHEMA);
  p.write('src/modele.ts', MODELS);
  p.write('src/adresy.ts', ADDRESSES);
  if (o.ai !== false) p.write('src/podpowiedz.ts', TO_AI);
  if (o.bank === true) p.write('src/raty.ts', TO_BANK);
  if (o.rules !== false) p.write('stonekeep.change-policy.yaml', o.rules ?? RULES);
  await p.scan();
  return p;
}

async function count(dir: string | string[], more: { today?: string; months?: number } = {}) {
  const warned: string[] = [];
  const data = await collect(typeof dir === 'string' ? [dir] : dir, {
    today: more.today ?? TODAY,
    windowMonths: more.months ?? 12,
    seconds: 600,
    timed: false,
    reviewsFolder: 'stonekeep-przeglady',
    requestsFolder: 'stonekeep-wnioski',
    warn: (line) => warned.push(line),
  });
  const [s] = data.projects;
  if (s === undefined) throw new Error('no project');
  return { data, s, warned, page: renderStatisticsHtml(data), json: JSON.stringify(data) };
}

/** A cell of the first screen, by its class, for a view. */
function cell(page: string, cls: string, view = 'p1'): string {
  const from = page.indexOf(`class="pv" data-p="${view}"`);
  const start = page.indexOf(`<div class="k ${cls}"`, from);
  if (from === -1 || start === -1) throw new Error(`no cell ${cls} in ${view}`);
  const next = page.indexOf('<div class="k k-', start + 10);
  return page.slice(start, next === -1 ? start + 6000 : next);
}
/** A section of a view, by its number. */
function section(page: string, n: number, view = 'p1'): string {
  const start = page.indexOf(`<section id="${view}-s${n}"`);
  if (start === -1) throw new Error(`no section ${n} in ${view}`);
  return page.slice(start, page.indexOf('</section>', start));
}
/** What a person reads: the text without its tags. */
const read = (html: string): string =>
  html
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ');
const standing = (s: ProjectStats) => {
  if (isMissing(s.standing)) throw new Error(`no standing: ${s.standing.why}`);
  return s.standing;
};
const group = (s: ProjectStats, kind: WaitingGroup['kind']): WaitingGroup | undefined =>
  isMissing(s.waiting) ? undefined : s.waiting.find((g) => g.kind === kind);
const stopped = (s: ProjectStats): number => {
  const c = s.periods.find((p) => p.key === 'all')?.changes;
  if (c === undefined || isMissing(c)) throw new Error('no changes');
  return c.stopped;
};

describe('A. what stands in the code of today against the rules of today', () => {
  it('A1 a ban broken in the first commit is counted, "od początku historii", and pr shows it', async () => {
    const p = await shop('import');
    p.commit('2026-12-01', 'import kodu');
    const { s, page } = await count(p.dir);
    // nothing was stopped as a change: there is one version and no change at all
    expect(stopped(s)).toBe(0);
    expect(read(cell(page, 'k-zmiany'))).toContain('nie było zmian');
    expect(cell(page, 'k-zmiany')).not.toContain('class="wielka"');
    expect(standing(s).items).toMatchObject([
      {
        fieldId: 'users.telefon',
        recipient: 'Asystent Fala',
        target: 'ai',
        why: 'ban',
        age: 'start',
        since: '2026-12-01',
        rule: expect.stringContaining('kontakt-nie-do-ai') as string,
      },
    ]);
    const g = group(s, 'against-rules');
    expect(g?.items).toHaveLength(1);
    expect(g?.items[0]?.text).toContain('(od początku historii)');
    expect(g?.level).toBe('now');
    expect(g?.command).toBe('stonekeep pr --base HEAD');
    // the first screen: the thing is counted, and the cell of changes says both numbers apart
    expect(read(cell(page, 'k-teraz'))).toContain('1miejsce w kodzie łamie zakaz z zasad projektu');
    const changes = read(cell(page, 'k-zmiany'));
    expect(changes).toContain(
      'Dziś w kodzie bez decyzji: 1 (zakaz projektu), w tym spoza policzonych zmian: 1.',
    );
    expect(read(section(page, 2))).toContain(
      'W dzisiejszym kodzie, bez zapisanej decyzji: 1 (od początku historii: 1). Wbrew zakazowi z zasad projektu: 1. Wbrew wbudowanej regule programu dla danych o dużej wadze: 0. To cały dzisiejszy kod, nie tylko policzone zmiany.',
    );
    expect(read(section(page, 2))).toContain('Dziś. W dzisiejszym kodzie, bez zapisanej decyzji');
    // the assistant is a recipient as before
    expect(s.recipients).toMatchObject([{ name: 'Asystent Fala' }]);
    // the printed command names the ban
    const pr = await run(['pr', '--base', 'HEAD'], p.dir);
    expect(pr.out).toContain('Było już wcześniej');
    expect(pr.out).toContain('kontakt-nie-do-ai');
  }, 120_000);

  it('A2 a ban broken before the counted months is "starsze niż policzony okres"', async () => {
    const p = await shop('stare');
    p.commit('2025-03-01', 'import kodu');
    p.write('NOTATKA.md', 'pierwsza\n');
    p.commit('2026-12-05', 'notatka');
    p.write('NOTATKA.md', 'druga\n');
    p.commit('2026-12-10', 'notatka');
    const { s, page } = await count(p.dir, { months: 1 });
    expect(stopped(s)).toBe(0);
    expect(standing(s).items).toMatchObject([{ fieldId: 'users.telefon', age: 'older' }]);
    expect(standing(s).items[0]?.since).toBeUndefined();
    expect(group(s, 'against-rules')?.items[0]?.text).toContain('(starsze niż policzony okres)');
    expect(read(cell(page, 'k-zmiany'))).toContain(
      'bez decyzji: 1 (zakaz projektu), w tym spoza policzonych zmian: 1.',
    );
    expect(read(section(page, 2))).toContain('(starsze niż policzony okres: 1)');
    expect(read(cell(page, 'k-teraz'))).toContain('1miejsce w kodzie');
  }, 120_000);

  it('A3 grave data to an outside recipient without a decision, in a project without rules', async () => {
    const p = await shop('raty', { rules: false, ai: false, bank: true });
    p.commit('2026-12-01', 'import kodu');
    const { s, page } = await count(p.dir);
    expect(stopped(s)).toBe(0);
    expect(standing(s).items).toMatchObject([
      { fieldId: 'users.pesel', recipient: 'Raty Odra', why: 'grave', age: 'start' },
    ]);
    const g = group(s, 'against-rules');
    expect(g?.items[0]?.text).toContain(
      'wbudowana reguła programu: dane tej wagi nie wychodzą do zewnętrznego odbiorcy bez zapisanej decyzji',
    );
    expect(read(cell(page, 'k-teraz'))).toContain('1miejsce w kodzie');
  }, 120_000);

  it('A4 stopped as a change and still in the code is one thing, with the day of the change', async () => {
    const p = await shop('zmiana', { ai: false });
    p.commit('2026-11-03', 'start');
    p.write('src/podpowiedz.ts', TO_AI);
    p.commit('2026-12-02', 'asystent');
    p.write('NOTATKA.md', 'notatka\n');
    p.commit('2026-12-09', 'notatka');
    const { s, page } = await count(p.dir);
    expect(stopped(s)).toBe(1);
    const all = s.periods.find((x) => x.key === 'all')?.changes;
    expect(all).toMatchObject({ stoppedThings: 1, fates: { open: 1 } });
    expect(standing(s).items).toMatchObject([
      { fieldId: 'users.telefon', why: 'ban', age: 'change', since: '2026-12-02' },
    ]);
    const g = group(s, 'against-rules');
    expect(g?.items).toHaveLength(1);
    expect(g?.items[0]).toMatchObject({ since: '2026-12-02' });
    // compared with the version before that change, the thing is new and pr stops
    expect(g?.command).toMatch(/^stonekeep pr --base [0-9a-f]{7,}$/);
    const pr = await run((g?.command ?? '').split(' ').slice(1), p.dir);
    expect(pr.code).toBe(1);
    expect(read(cell(page, 'k-zmiany'))).toContain(
      'Dziś w kodzie bez decyzji: 1 (zakaz projektu).',
    );
    const now = s.periods.find((x) => x.key === 'all');
    expect(now).toBeDefined();
  }, 120_000);

  it('a ban that is younger than the code: the thing has the day its way came, and it waits', async () => {
    const p = await shop('mlodszy-zakaz', { ai: false, rules: false });
    p.commit('2026-11-03', 'start');
    p.write('src/podpowiedz.ts', TO_AI);
    p.commit('2026-11-20', 'asystent');
    p.write('stonekeep.change-policy.yaml', RULES);
    p.commit('2026-12-09', 'zasady klienta');
    const { s } = await count(p.dir);
    expect(standing(s).items).toMatchObject([
      { fieldId: 'users.telefon', why: 'ban', age: 'change', since: '2026-11-20' },
    ]);
    expect(group(s, 'against-rules')?.items).toHaveLength(1);
  }, 120_000);

  it('A5 a breach in the files that is in no version yet is counted and named so', async () => {
    const p = await shop('robocze', { ai: false });
    p.commit('2026-12-01', 'start');
    p.write('src/podpowiedz.ts', TO_AI);
    const { s } = await count(p.dir);
    expect(stopped(s)).toBe(0);
    expect(standing(s).items).toMatchObject([{ fieldId: 'users.telefon', age: 'uncommitted' }]);
    expect(group(s, 'against-rules')?.items[0]?.text).toContain(
      '(w plikach, jeszcze w żadnej wersji)',
    );
  }, 120_000);

  it('A6 an exception of the client or a recipient written at the field: nothing stands', async () => {
    const p = await shop('wyjatek', {
      rules: `${RULES}exceptions:
  - rule: kontakt-nie-do-ai
    field: users.telefon
    recipient: Asystent Fala
    owner: właścicielka sklepu
    reason: pilotaż na podstawie umowy
    expiresOn: 2027-03-31
`,
    });
    p.commit('2026-12-01', 'import kodu');
    const withException = await count(p.dir);
    expect(standing(withException.s).items).toEqual([]);
    expect(group(withException.s, 'against-rules')).toBeUndefined();
    expect(read(cell(withException.page, 'k-zmiany'))).toContain('bez decyzji: 0.');
    // the same exception after its day: the thing waits again
    const later = await count(p.dir, { today: '2027-04-02' });
    expect(
      (group(later.s, 'against-rules')?.items.length ?? 0) +
        (group(later.s, 'exception-ended')?.items.length ?? 0),
    ).toBeGreaterThan(0);

    const q = await shop('decyzja', { rules: false, ai: false, bank: true });
    q.write(
      'stonekeep.policy.yaml',
      `version: 1
blocking: []
fields:
  users.pesel:
    purpose: wniosek o raty
    owner: zespół sklepu
    recipients: [Raty Odra]
`,
    );
    q.commit('2026-12-01', 'import kodu');
    const decided = await count(q.dir);
    expect(standing(decided.s).items).toEqual([]);
  }, 180_000);

  it('A7 without git the count says "brak danych" for it, not a zero', async () => {
    const p = project('bezgit');
    p.write('stonekeep.config.json', CONFIG);
    p.write('db/001.sql', SCHEMA);
    p.write('src/modele.ts', MODELS);
    p.write('src/adresy.ts', ADDRESSES);
    p.write('src/podpowiedz.ts', TO_AI);
    p.write('stonekeep.change-policy.yaml', RULES);
    await p.scan();
    const { s, page } = await count(p.dir);
    expect(s.standing).toMatchObject({ missing: true });
    const first = read(cell(page, 'k-teraz'));
    expect(first).toContain('Bez miejsc w kodzie, które łamią zakaz albo regułę: brak danych, bo');
    expect(first).not.toContain('policzono tylko wśród zmian');
  }, 120_000);

  it('two projects: the view of all says which project has what, and sums once', async () => {
    const a = await shop('pierwszy');
    a.commit('2026-12-01', 'import kodu');
    const b = await shop('drugi', { ai: false });
    b.commit('2026-12-01', 'start');
    const { page, data } = await count([a.dir, b.dir]);
    expect(
      data.projects.map((x) => (isMissing(x.standing) ? -1 : x.standing.items.length)),
    ).toEqual([1, 0]);
    expect(read(cell(page, 'k-zmiany', 'all'))).toContain(
      'bez decyzji: 1 (zakaz projektu), w tym spoza policzonych zmian: 1.',
    );
    expect(read(cell(page, 'k-teraz', 'all'))).toContain('1miejsce w kodzie');
  }, 180_000);
});

describe('B. a file that cannot be read makes the list longer', () => {
  const BROKEN = 'version: 1\nfields: [to nie jest\n  : poprawny plik\n';

  it('B1 answers, record, assessment, audit, survey: each is a thing to do, numbers are missing', async () => {
    const p = await shop('pliki', { ai: false });
    p.write('stonekeep.dpia.yaml', BROKEN);
    p.write('stonekeep.audyt.yaml', BROKEN);
    p.write('stonekeep.ankieta.json', '{ "kind": "stonekeep-questionnaire", "version": 99 }');
    p.write('stonekeep.ropa.yaml', BROKEN);
    p.commit('2026-12-01', 'start');
    const { s, page } = await count(p.dir);
    const g = group(s, 'file-unread');
    const files = (g?.items ?? []).map((i) => i.text.split(':')[0]);
    expect(files.sort()).toEqual([
      'stonekeep.ankieta.json',
      'stonekeep.audyt.yaml',
      'stonekeep.dpia.yaml',
      'stonekeep.ropa.yaml',
    ]);
    for (const i of g?.items ?? []) {
      // a cause in words, and the command that says where the fault is
      expect(i.text.split(': ').slice(1).join(': ').length).toBeGreaterThan(10);
      expect(i.command).toMatch(/^stonekeep /);
    }
    expect(s.dpia).toMatchObject({ missing: true });
    expect(s.audit).toMatchObject({ missing: true });
    expect(s.survey).toMatchObject({ missing: true });
    expect(s.declared).toMatchObject({ missing: true });
    expect(read(cell(page, 'k-teraz'))).toContain('4pliki nieodczytane');
    const risk = read(cell(page, 'k-ryzyko'));
    expect(risk).toContain('ocena skutków: brak danych');
    expect(risk).toContain('audyt: brak danych');
    expect(risk).toContain('ankieta: brak danych');
    expect(read(section(page, 6))).toContain(
      'Plik stonekeep.dpia.yaml jest w projekcie, ale nie daje się odczytać',
    );
    expect(read(cell(page, 'k-teraz'))).not.toContain('policzono tylko wśród zmian');

    // the answers of the person responsible: without them nothing of the data can be counted
    const q = await shop('odpowiedzi', { ai: false });
    q.write('stonekeep.policy.yaml', BROKEN);
    q.commit('2026-12-01', 'start');
    const broken = await count(q.dir);
    expect(broken.s.today).toMatchObject({
      missing: true,
      why: expect.stringContaining('plik stonekeep.policy.yaml jest w projekcie') as string,
      command: 'stonekeep check',
    });
    expect(group(broken.s, 'file-unread')?.items[0]?.text).toMatch(/^stonekeep\.policy\.yaml: /);
    const data = read(cell(broken.page, 'k-dane'));
    expect(data).toContain('brak danych');
    expect(data).toContain('stonekeep.policy.yaml');
    expect(read(cell(broken.page, 'k-teraz'))).toContain('1plik nieodczytany');
  }, 180_000);

  it('B2 the rules of the client: a thing to do, and the page says the exceptions are missing', async () => {
    const p = await shop('zasady', { rules: BROKEN });
    p.commit('2026-12-01', 'import kodu');
    const { s, page } = await count(p.dir);
    const g = group(s, 'file-unread');
    expect(g?.items.map((i) => i.text.split(':')[0])).toEqual(['stonekeep.change-policy.yaml']);
    expect(g?.items[0]?.text).toContain('wyjątków i ich terminów nie ma więc na tej stronie');
    expect(read(cell(page, 'k-teraz'))).toContain('1plik nieodczytany');
    // no count of things against the rules may look complete when the rules could not be read
    const changes = read(cell(page, 'k-zmiany'));
    if (isMissing(s.standing)) expect(changes).toContain('brak danych');
    else expect(s.standing.complete).toBe(false);
    expect(read(cell(page, 'k-teraz'))).not.toContain('policzono tylko wśród zmian');
  }, 120_000);

  it('B3 case files and reports: the first screen and section 04 count the same files', async () => {
    const p = await shop('sprawy', { ai: false });
    cpSync(join(FROM_WALK, 'wniosek', 'sprawa.json'), join(p.dir, 'stonekeep-wnioski', 'a.json'));
    const c = JSON.parse(readFileSync(join(FROM_WALK, 'wniosek', 'sprawa.json'), 'utf8')) as {
      id: string;
      events: Record<string, unknown>[];
    };
    c.id = 'DRUGA-SPRAWA-7';
    c.events = [{ ...c.events[0], type: 'przyjeto' }];
    p.write('stonekeep-wnioski/Anna Nowak.json', JSON.stringify(c));
    p.write('stonekeep-wnioski/zepsuty.json', '{ "version": 1, "events": [');
    p.commit('2026-12-01', 'start');
    const { s, page, json, warned } = await count(p.dir);
    if (isMissing(s.requests)) throw new Error('no requests');
    expect(s.requests).toMatchObject({ casesUnread: 1, leftOut: 1 });
    const g = group(s, 'file-unread');
    expect(g?.items).toHaveLength(2);
    expect(g?.items.map((i) => i.text).join('\n')).toContain('stonekeep-wnioski/zepsuty.json');
    expect(read(cell(page, 'k-teraz'))).toContain('2pliki nieodczytane');
    expect(read(cell(page, 'k-wnioski'))).toContain('bez 2 nieodczytanych plików');
    const four = read(section(page, 4));
    expect(four).toContain('2pliki nieodczytane: tego, co w nich jest, nie ma w liczbach poniżej');
    expect(four).not.toMatch(/Zero:[^.]*nieodczytan/);
    // the name of a person in a file name stays on the terminal
    expect(warned.join('\n')).toContain('Anna Nowak.json');
    expect(page).not.toContain('Nowak');
    expect(json).not.toContain('Nowak');
    expect(json).not.toContain('DRUGA-SPRAWA');
  }, 120_000);

  it('B4 a refused description of an own service is a thing to do, and a good one is none', async () => {
    const p = await shop('wlasna-usluga', { ai: false });
    // the example of the guide
    const guide = readFileSync(join(EXAMPLES, '../packages/docs/wlasna-usluga.md'), 'utf8');
    const good = JSON.parse(/```json\r?\n([\s\S]*?)```/.exec(guide)?.[1] ?? '') as { id: string };
    const file = `stonekeep.uslugi/${good.id}.json`;
    cpSync(join(FROM_WALK, 'wniosek', 'sprawa.json'), join(p.dir, 'stonekeep-wnioski', 'a.json'));
    p.write(file, JSON.stringify(good));
    p.commit('2026-12-01', 'start');
    expect(group((await count(p.dir)).s, 'file-unread')).toBeUndefined();
    p.write(file, JSON.stringify({ ...good, eraseProven: true }));
    const { s, page } = await count(p.dir);
    const items = group(s, 'file-unread')?.items ?? [];
    expect(items).toHaveLength(1);
    expect(items[0]?.text).toMatch(/^stonekeep\.uslugi: opis własnej usługi jest odrzucony/);
    // the case beside it is read as before
    expect(read(cell(page, 'k-wnioski'))).not.toContain('nieodczytan');
  }, 120_000);

  it('data of a person in a broken file or in its name does not come out with the cause', async () => {
    const p = await shop('osoba', { ai: false });
    p.write(
      'stonekeep.audyt.yaml',
      'version: 1\nowner: jan.kowalski@example.test\n  telefon: +48 601 202 303\n: [\n',
    );
    p.write('stonekeep-wnioski/jan.kowalski@example.test.json', '{ zepsuty');
    p.commit('2026-12-01', 'start');
    const { page, json, s } = await count(p.dir);
    expect(group(s, 'file-unread')?.items).toHaveLength(2);
    for (const text of [page, json]) {
      expect(text).not.toContain('kowalski');
      expect(text).not.toContain('601 202 303');
      expect(text).not.toContain(work);
      expect(text).not.toContain(work.replace(/\\/g, '/'));
    }
  }, 120_000);
});

describe('C. recipients when the code was not read', () => {
  const ANSWERS = `version: 1
blocking: []
fields:
  users.telefon:
    purpose: kontakt kuriera w sprawie dostawy
    owner: zespół zamówień
    recipients: [Kurier Bałtyk]
`;

  it('C1 Ruby, Go, or no section flows: recipients are "wpisani w decyzjach", and the code against the rules is "brak danych"', async () => {
    for (const [name, config, code] of [
      [
        'ruby',
        CONFIG,
        [
          'app/wyslij.rb',
          "require 'net/http'\nNet::HTTP.post(URI(ENV['ASYSTENT_URL']), klient.telefon)\n",
        ],
      ],
      [
        'go',
        CONFIG,
        [
          'cmd/wyslij.go',
          'package main\n\nimport "net/http"\n\nfunc main() { http.Get("https://asystent.example.test") }\n',
        ],
      ],
      [
        'bez-flows',
        '{ "project": "Sklep Brzoza", "datamap": "stonekeep-datamap.json" }\n',
        ['src/podpowiedz.ts', TO_AI],
      ],
    ] as const) {
      const p = project(name);
      p.init();
      p.write('stonekeep.config.json', config);
      p.write('db/001.sql', SCHEMA);
      p.write(code[0], code[1]);
      p.write('stonekeep.policy.yaml', ANSWERS);
      await p.scan();
      p.commit('2026-12-01', 'start');
      const { s, page } = await count(p.dir);
      expect(s.codeFiles, name).toBe(0);
      expect(s.recipients, name).toMatchObject([{ name: 'Kurier Bałtyk', fields: 1 }]);
      const first = read(cell(page, 'k-odb'));
      expect(first, name).toContain('1odbiorca wpisany w decyzjach; kodu program nie czytał');
      expect(first, name).not.toContain('może dostać dane');
      const five = read(section(page, 5));
      expect(five, name).toContain('Kodu program nie czytał.');
      expect(five, name).toContain('Odbiorcy wpisani w decyzjach');
      expect(five, name).not.toContain('Kto może dostać dane');
      // No code was read: there is no number of things that stand in the code, in the JSON either
      expect(s.standing, name).toEqual({
        missing: true,
        reason: 'not-evaluated',
        why: 'program nie przeczytał tu żadnego pliku kodu (nie ma kodu w języku, który czyta, ani sekcji flows)',
      });
      expect(JSON.stringify(s.standing), name).not.toContain('items');
      expect(read(cell(page, 'k-teraz')), name).toContain(
        'Bez miejsc w kodzie, które łamią zakaz albo regułę: brak danych, bo program nie przeczytał tu żadnego pliku kodu',
      );
      const changes = read(cell(page, 'k-zmiany'));
      expect(changes, name).toContain(
        'Dziś w kodzie bez decyzji: brak danych, bo program nie przeczytał tu żadnego pliku kodu',
      );
      expect(changes, name).not.toMatch(/bez decyzji: \d/);
      const two = read(section(page, 2));
      expect(two, name).toContain(
        'W dzisiejszym kodzie, bez zapisanej decyzji: brak danych, bo program nie przeczytał tu żadnego pliku kodu',
      );
      expect(two, name).not.toMatch(/bez zapisanej decyzji: \d/);
    }
  }, 300_000);

  it('C2 code that was read: the cell says how many files', async () => {
    const p = await shop('czytany', { ai: false, bank: true, rules: false });
    p.commit('2026-12-01', 'start');
    const { s, page } = await count(p.dir);
    expect(s.codeFiles).toBe(3);
    expect(read(cell(page, 'k-odb'))).toContain('w dzisiejszym kodzie');
    expect(read(section(page, 5))).toContain('plików kodu przeczytanych: 3');
  }, 120_000);
});

describe('D. survey: the words and counts of ankieta status', () => {
  it('D1 an answer that needs review has its own count on the first screen', async () => {
    const p = project('ankieta');
    p.write('stonekeep.config.json', '{ "project": "A", "datamap": "stonekeep-datamap.json" }\n');
    p.write('db/001.sql', SCHEMA);
    await p.scan();
    cpSync(join(FROM_WALK, 'stonekeep.ankieta.json'), join(p.dir, 'stonekeep.ankieta.json'));
    for (const [nr, status] of [
      ['2', 'wymaga przeglądu'],
      ['3', 'wymaga przeglądu'],
      ['4', 'brak dowodu'],
    ] as const) {
      const r = await run(
        ['ankieta', 'odpowiedz', nr, '--status', status, '--role', 'osoba od danych'],
        p.dir,
      );
      expect(r.code, r.err).toBe(0);
    }
    const status = (await run(['ankieta', 'status'], p.dir)).out;
    const said = (key: string): number =>
      Number(new RegExp(`^  ${key}: (\\d+)$`, 'm').exec(status)?.[1] ?? 0);
    const { s, page } = await count(p.dir);
    if (isMissing(s.survey)) throw new Error('no survey');
    expect(s.survey).toMatchObject({
      questions: 20,
      withEvidence: said('potwierdzone'),
      partial: said('częściowo'),
      withoutEvidence: said('brak dowodu'),
      needsReview: said('wymaga przeglądu'),
      unanswered: said('bez oceny'),
    });
    expect(s.survey.needsReview).toBeGreaterThanOrEqual(2);
    const q = s.survey;
    expect(q.withEvidence + q.partial + q.withoutEvidence + q.needsReview + q.unanswered).toBe(20);
    expect(read(cell(page, 'k-ryzyko'))).toContain(
      `${20 - q.unanswered} z 20pytań ankiety z odpowiedzią; potwierdzone: ${q.withEvidence}; częściowo: ${q.partial}; brak dowodu: ${q.withoutEvidence}; wymaga przeglądu: ${q.needsReview}`,
    );
    const six = read(section(page, 6));
    for (const word of ['potwierdzone', 'brak dowodu', 'wymaga przeglądu', 'bez oceny'])
      expect(six).toContain(word);
  }, 120_000);
});

describe('E. terms of requests', () => {
  it('E1 a term that has passed is days after it, and the next term ahead stands beside', async () => {
    const p = project('terminy');
    p.write('stonekeep.config.json', '{ "project": "T", "datamap": "stonekeep-datamap.json" }\n');
    p.write('db/001.sql', SCHEMA);
    await p.scan();
    const c = JSON.parse(readFileSync(join(FROM_WALK, 'wniosek', 'sprawa.json'), 'utf8')) as {
      id: string;
      events: Record<string, unknown>[];
    };
    const received = (id: string, at: string) => ({
      ...c,
      id,
      events: [{ ...c.events[0], at: `${at}T10:00:00.000Z`, receivedAt: `${at}T09:00:00.000Z` }],
    });
    p.write('stonekeep-wnioski/stara.json', JSON.stringify(received('SPRAWA-A', '2026-10-01')));
    p.write('stonekeep-wnioski/nowa.json', JSON.stringify(received('SPRAWA-B', '2026-12-15')));
    const { s, page } = await count(p.dir);
    if (isMissing(s.requests) || isMissing(s.requests.cases)) throw new Error('no cases');
    expect(s.requests.cases).toMatchObject({ open: 2, overdue: 1 });
    const late = s.requests.cases.due.find((d) => d.daysLeft < 0);
    const ahead = s.requests.cases.due.find((d) => d.daysLeft >= 0);
    if (late === undefined || ahead === undefined) throw new Error('no terms');
    const first = read(cell(page, 'k-wnioski'));
    expect(first).toContain(`${-late.daysLeft}dni po terminie odpowiedzi`);
    expect(first).toContain(`${ahead.daysLeft}dni do najbliższego terminu`);
    expect(first).not.toMatch(/-\d+ ?dni/);
    expect(first).not.toMatch(/−\d+ ?dni/);
  }, 120_000);
});

describe('F. special categories (Art. 9) and the record of processing', () => {
  const HEALTH = `${SCHEMA}CREATE TABLE orders (
  id integer PRIMARY KEY,
  user_id integer REFERENCES users(id),
  adres_dostawy text,
  alergie_klienta text
);
`;
  const record = (extra: string) => `version: 1
language: pl
controller:
  name: Sklep Brzoza (przykład)
  contact: kontakt@sklep-brzoza.example
activities:
  - id: zamowienia
    name: Realizacja zamówień
    purposes: [realizacja zamówienia i dostawa]
    legalBasis: [contract]
    dataSubjects: [klienci]
    entities: [orders]
${extra}    recipients: []
    retention: 3 lata od dostawy (przykład)
`;
  const build = async (name: string, extra: string) => {
    const p = project(name);
    p.write('stonekeep.config.json', '{ "project": "F", "datamap": "stonekeep-datamap.json" }\n');
    p.write('db/001.sql', HEALTH);
    await p.scan();
    p.write('stonekeep.policy.yaml', 'version: 1\nblocking: []\nfields: {}\n');
    p.write('stonekeep.ropa.yaml', record(extra));
    return count(p.dir);
  };

  it('F1 a field of Art. 9 under a general purpose is never "z celem w rejestrze"', async () => {
    const { s, page } = await build('ogolny', '');
    const g = group(s, 'undecided');
    const health = g?.items.find((i) => i.text.startsWith('orders.alergie_klienta'));
    expect(health?.text).not.toContain('(cel jest w rejestrze czynności)');
    expect(g?.special).toEqual([
      'orders.alergie_klienta: czynność „Realizacja zamówień” obejmuje tabelę, ale nie wymienia tego pola i nie podaje wyjątku z art. 9 ust. 2',
    ]);
    const others = (g?.items ?? []).filter((i) => i.text.startsWith('orders.') && i !== health);
    expect(others.length).toBeGreaterThan(0);
    for (const i of others) expect(i.text).toContain('(cel jest w rejestrze czynności)');
    expect(g?.purposeInRecord).toBe(others.length);
    expect(g?.next).toContain('Pola szczególnej kategorii (art. 9) cel czynności nie obejmuje');
    expect(g?.next).toContain('specialCategoryConditions');
    expect(read(section(page, 1))).toContain(
      '1 pole szczególnej kategorii (art. 9), poza polami z celem w rejestrze czynności: orders.alergie_klienta: czynność „Realizacja zamówień” obejmuje tabelę, ale nie wymienia tego pola i nie podaje wyjątku z art. 9 ust. 2',
    );
    // the first screen: two matters, each with its size, and Art. 9 never inside the other
    const first = read(cell(page, 'k-teraz'));
    expect(first).toContain(
      `cel do przepisania z rejestru czynności: ${others.length} ${others.length === 1 ? 'pole' : 'pola'}`,
    );
    expect(first).toContain('dane wrażliwe (art. 9) do opisania w rejestrze czynności: 1 pole');
    expect(g?.matters).toEqual(
      expect.arrayContaining([
        { text: expect.stringContaining('cel do przepisania') as string, size: others.length },
        { text: expect.stringContaining('art. 9') as string, size: 1 },
      ]),
    );
    // the cell of data counts only the other fields as having their purpose in the record
    const data = read(cell(page, 'k-dane'));
    expect(data).toContain(`w tym ${others.length} z celem w rejestrze czynności`);
    expect(data).toContain('1szczególnej kategorii (art. 9)');
  }, 120_000);

  it('the field named without the exception, and the exception without the field, do not count', async () => {
    const named = await build('nazwane', '    fields: [orders.alergie_klienta]\n');
    expect(group(named.s, 'undecided')?.special).toEqual([
      'orders.alergie_klienta: czynność „Realizacja zamówień” wymienia to pole, ale nie podaje wyjątku z art. 9 ust. 2',
    ]);
    const excepted = await build('wyjatek', '    specialCategoryConditions: [explicit_consent]\n');
    expect(group(excepted.s, 'undecided')?.special).toEqual([
      'orders.alergie_klienta: czynność „Realizacja zamówień” obejmuje tabelę, ale nie wymienia tego pola',
    ]);
  }, 180_000);

  it('the activity names the field and an exception of Art. 9(2): then it counts', async () => {
    const { s } = await build(
      'pelny',
      '    fields: [orders.alergie_klienta]\n    specialCategoryConditions: [explicit_consent]\n',
    );
    const g = group(s, 'undecided');
    expect(g?.special).toBeUndefined();
    expect(g?.items.find((i) => i.text.startsWith('orders.alergie_klienta'))?.text).toContain(
      '(cel jest w rejestrze czynności)',
    );
    expect(g?.next).not.toContain('art. 9');
  }, 120_000);
});

describe('G. the commands the page prints', () => {
  it('request-status takes the report as its argument: no --report anywhere', async () => {
    const p = project('polecenia');
    p.write('stonekeep.config.json', '{ "project": "G", "datamap": "stonekeep-datamap.json" }\n');
    p.write('db/001.sql', SCHEMA);
    await p.scan();
    const c = JSON.parse(readFileSync(join(FROM_WALK, 'wniosek', 'sprawa.json'), 'utf8')) as {
      events: Record<string, unknown>[];
    };
    c.events = [
      { ...c.events[0], at: '2026-10-01T10:00:00.000Z', receivedAt: '2026-10-01T09:00:00.000Z' },
    ];
    p.write('stonekeep-wnioski/sprawa.json', JSON.stringify(c));
    const { s, page } = await count(p.dir);
    expect(group(s, 'request-overdue')?.command).toBe('stonekeep request-status <raport.json>');
    expect(read(page)).not.toContain('request-status --report');
    const usage = await run(['request-status'], p.dir);
    expect(usage.err + usage.out).toContain('request-status <report.json>');
  }, 120_000);

  it('pr --zapisz makes the missing folder inside the project, and only there', async () => {
    const p = await shop('zapis', { ai: false });
    p.commit('2026-12-01', 'start');
    p.write('NOTATKA.md', 'notatka\n');
    p.commit('2026-12-05', 'notatka');
    const { s } = await count(p.dir);
    // the command of the page, with its placeholders filled in
    const printed = isMissing(s.collected) ? (s.collected.command ?? '') : '';
    expect(printed).toContain('--zapisz json=stonekeep-przeglady/<data>-<wersja>.json');
    const argv = printed.replace('<data>-<wersja>', '2026-12-05-abc1234').split(' ').slice(1);
    const r = await run(argv, p.dir);
    expect(r.err).not.toContain('Nieoczekiwany błąd');
    expect(r.err).not.toContain('ENOENT');
    expect(r.code).toBe(0);
    const saved = join(p.dir, 'stonekeep-przeglady', '2026-12-05-abc1234.json');
    expect(existsSync(saved)).toBe(true);
    expect(JSON.parse(readFileSync(saved, 'utf8'))).toMatchObject({ ok: true });
    // and the page then counts that file
    const again = await count(p.dir);
    expect(again.s.collected).toMatchObject({ files: 1 });

    // outside the project nothing is made: said before the comparison, in words
    const outside = join(work, 'nie-ma-mnie', 'wynik.json');
    const no = await run(['pr', '--base', 'HEAD~1', '--zapisz', `json=${outside}`], p.dir);
    expect(no.code).not.toBe(0);
    expect(no.err).toContain('--zapisz: nie ma folderu');
    expect(no.err).toContain('tylko wewnątrz projektu');
    expect(no.err).not.toContain('Nieoczekiwany błąd');
    expect(existsSync(dirname(outside))).toBe(false);
    // a folder that exists outside the project is written to as before
    mkdirSync(join(work, 'jest'));
    const yes = await run(
      ['pr', '--base', 'HEAD~1', '--zapisz', `json=${join(work, 'jest', 'wynik.json')}`],
      p.dir,
    );
    expect(yes.code).toBe(0);
    expect(existsSync(join(work, 'jest', 'wynik.json'))).toBe(true);
  }, 180_000);
});

const exception = (more: { field?: string; recipient?: string; on: string }): string =>
  `${RULES}exceptions:
  - rule: kontakt-nie-do-ai
    field: ${more.field ?? 'users.telefon'}
    recipient: ${more.recipient ?? 'Asystent Fala'}
    owner: właścicielka sklepu
    reason: pilotaż na podstawie umowy
    expiresOn: ${more.on}
`;

describe('H. an exception that has ended is no decision', () => {
  it('H1 ended three weeks ago, the way still in the code: one thing, with both facts', async () => {
    const p = await shop('koniec', { rules: exception({ on: '2026-12-01' }) });
    p.commit('2026-10-01', 'import kodu');
    const { s, page } = await count(p.dir);
    expect(standing(s).items).toMatchObject([
      {
        fieldId: 'users.telefon',
        recipient: 'Asystent Fala',
        why: 'ban',
        exception: {
          field: 'users.telefon',
          endedOn: '2026-12-01',
          owner: 'właścicielka sklepu',
        },
      },
    ]);
    // one thing to do, not two: the ended exception is said in the thing itself
    expect(group(s, 'exception-ended')).toBeUndefined();
    expect(group(s, 'exception-leftover')).toBeUndefined();
    const g = group(s, 'against-rules');
    expect(g?.items).toHaveLength(1);
    expect(g?.items[0]?.text).toContain('kontakt-nie-do-ai');
    expect(g?.items[0]?.text).toContain('wyjątek od tej zasady skończył się 1 grudnia 2026');
    expect(g?.items[0]).toMatchObject({ ended: '2026-12-01', owner: 'właścicielka sklepu' });
    const now = read(cell(page, 'k-teraz'));
    expect(now).toContain('2sprawy czekają na człowieka (pozycji na liście: 4)');
    expect(now).toContain('1miejsce w kodzie łamie zakaz z zasad projektu');
    expect(now).toContain('wyjątek skończył się 1 grudnia 2026');
    expect(now).not.toContain('wyjątek po terminie');
    expect(read(cell(page, 'k-zmiany'))).toContain('Dziś w kodzie bez decyzji: 1 (zakaz projektu)');
    expect(read(section(page, 2))).toContain(
      'W tym po wyjątku, który się skończył albo niczego już nie obejmuje: 1.',
    );
    // and pr stops it, as the page says
    const pr = await run(['pr', '--base', 'HEAD', '--today', TODAY], p.dir);
    expect(pr.code).not.toBe(0);
  }, 180_000);

  it('H2 an exception that ends today still holds: nothing stands, and it is said as ending', async () => {
    const p = await shop('dzis', { rules: exception({ on: TODAY }) });
    p.commit('2026-10-01', 'import kodu');
    const { s } = await count(p.dir);
    expect(standing(s).items).toEqual([]);
    expect(group(s, 'against-rules')).toBeUndefined();
    expect(group(s, 'exception-ended')).toBeUndefined();
    expect(group(s, 'exception-soon')?.items).toHaveLength(1);
    // the day after, it is over
    const after = await count(p.dir, { today: '2026-12-23' });
    expect(standing(after.s).items).toHaveLength(1);
    expect(standing(after.s).items[0]?.exception?.endedOn).toBe(TODAY);
    expect(group(after.s, 'exception-ended')).toBeUndefined();
  }, 180_000);

  it('H3 an exception for another recipient or a field that is gone covers nothing: one thing each', async () => {
    const other = await shop('odbiorca', {
      rules: exception({ recipient: 'Asystent Dawny', on: '2026-12-01' }),
    });
    other.commit('2026-10-01', 'import kodu');
    const a = await count(other.dir);
    expect(standing(a.s).items).toHaveLength(1);
    expect(standing(a.s).items[0]?.exception).toBeUndefined();
    expect(group(a.s, 'against-rules')?.items).toHaveLength(1);
    // the exception that is over names a way the code does not have: a leftover, once
    expect(group(a.s, 'exception-ended')).toBeUndefined();
    expect(group(a.s, 'exception-leftover')?.items.map((i) => i.text)).toEqual([
      'users.telefon → Asystent Dawny',
    ]);

    const renamed = await shop('pole', {
      rules: exception({ field: 'users.phone', on: '2027-03-31' }),
    });
    renamed.commit('2026-10-01', 'import kodu');
    const b = await count(renamed.dir);
    expect(standing(b.s).items).toHaveLength(1);
    expect(group(b.s, 'against-rules')?.items).toHaveLength(1);
    expect(group(b.s, 'against-rules')?.items[0]?.text).toContain('kontakt-nie-do-ai');
    expect(group(b.s, 'exception-ended')).toBeUndefined();
  }, 240_000);

  it('H4 an ended exception for a way that is no longer in the code is a leftover in the rules', async () => {
    const p = await shop('pozostalosc', { ai: false, rules: exception({ on: '2026-12-01' }) });
    p.commit('2026-10-01', 'import kodu');
    const { s, page } = await count(p.dir);
    expect(standing(s).items).toEqual([]);
    expect(group(s, 'against-rules')).toBeUndefined();
    expect(group(s, 'exception-ended')).toBeUndefined();
    const g = group(s, 'exception-leftover');
    expect(g?.items).toMatchObject([{ text: 'users.telefon → Asystent Fala', due: '2026-12-01' }]);
    expect(g?.next).toContain('usuń wyjątek z stonekeep.change-policy.yaml');
    expect(read(cell(page, 'k-zmiany'))).toContain('Dziś w kodzie bez decyzji: 0');
    expect(read(cell(page, 'k-teraz'))).toContain('1wyjątek po terminie do usunięcia z zasad');
  }, 180_000);
});

describe('I. matters, not items, and no big zero where nobody looked', () => {
  /** A project without git: counted in a blink, and its facts can be set by hand. */
  async function bare() {
    const p = project('goly');
    p.write('stonekeep.config.json', CONFIG);
    p.write('db/001.sql', SCHEMA);
    p.write('src/modele.ts', MODELS);
    await p.scan();
    return count(p.dir);
  }
  const things = (n: number, text: string, cause?: string) =>
    Array.from({ length: n }, (_, i) => ({ text: `${text} ${i + 1}`, ...(cause && { cause }) }));

  it('I1 what one person settles in one go is one matter, with its size beside it', async () => {
    const { data, s } = await bare();
    // the real project first: every group carries its matters, and their sizes are its items
    if (isMissing(s.waiting)) throw new Error('nothing waits');
    for (const g of s.waiting) {
      expect(g.matters?.reduce((n, m) => n + m.size, 0)).toBe(g.items.length);
    }
    expect(group(s, 'undecided')?.matters).toEqual([
      { text: 'tabela users: cel i osoba odpowiedzialna do wpisania, 3 pola', size: 3 },
    ]);

    const made = structuredClone(data);
    const m = made.projects[0];
    if (m === undefined) throw new Error('no project');
    const g = (kind: WaitingGroup['kind'], title: string, items: WaitingGroup['items']) =>
      ({ kind, level: 'now', title, items, next: 'Krok.' }) satisfies WaitingGroup;
    m.waiting = [
      g('dpia-stale', 'Odpowiedzi oceny skutków do ponownej oceny', things(12, 'sklep: opis')),
      g('audit-stale', 'Odpowiedzi audytu do przejrzenia', things(13, 'punkt')),
      g('undecided', 'Pola bez zapisanego celu albo osoby odpowiedzialnej', [
        ...things(14, 'orders.pole: brak celu', 'record'),
        ...things(2, 'users.pole: brak celu', 'table:users'),
      ]),
      g('request-overdue', 'Wnioski osób po terminie', things(2, 'W-2026')),
    ];
    const page = renderStatisticsHtml(made);
    const first = read(cell(page, 'k-teraz'));
    // 1 + 1 + 2 + 2 matters, of 12 + 13 + 16 + 2 things
    expect(first).toContain('6spraw czeka na człowieka (pozycji na liście: 43)');
    expect(first).toContain(
      '1ocena skutków po zmianie w projekcie: 12 odpowiedzi do ponownej oceny',
    );
    expect(first).toContain('1audyt po zmianie w projekcie: 13 odpowiedzi do przejrzenia');
    expect(first).toContain('2sprawy: 16 pól bez celu albo osoby');
    expect(first).toContain('cel do przepisania z rejestru czynności: 14 pól');
    expect(first).toContain('2wnioski osób po terminie');
    // the full list stays below, with the matter said before it
    const one = read(section(page, 1));
    expect(one).toContain(
      'Do załatwienia za jednym razem: ocena skutków po zmianie w projekcie: 12 odpowiedzi do ponownej oceny.',
    );
    expect(one).toContain(
      'Do załatwienia w 2 podejściach: cel do przepisania z rejestru czynności: 14 pól; tabela users: cel i osoba odpowiedzialna do wpisania, 2 pola.',
    );
    expect(one).toContain('sklep: opis 12');
    expect(one).toContain('punkt 13');
  }, 120_000);

  it('I2 no big zero when the source is stale, unanswered, or was not looked at', async () => {
    const { data } = await bare();
    const made = structuredClone(data);
    const m = made.projects[0];
    if (m === undefined) throw new Error('no project');
    // an audit with no open action, of which thirteen points have no answer of today
    m.audit = {
      answers: { points: 22, current: 9, stale: 3, staleIds: [], toConfirm: 0, unanswered: 10 },
      findings: { open: 0, overdue: 0, done: 0 },
      bySeverity: {},
      late: [],
    };
    // nothing waits in the files that were read, and nobody could look at the code
    m.waiting = [];
    expect(m.standing).toMatchObject({ missing: true });
    if (isMissing(m.today)) throw new Error('no data state');
    m.today = { ...m.today, inMap: 0, decided: 0, outsideMap: m.today.fields };
    const page = renderStatisticsHtml(made);
    const risk = read(cell(page, 'k-ryzyko'));
    expect(risk).toContain('9 z 22punktów audytu z aktualną odpowiedzią; działań otwartych: 0');
    expect(cell(page, 'k-ryzyko')).not.toContain('<b>0</b>');
    const first = cell(page, 'k-teraz');
    expect(read(first)).toContain('nie wiadomo');
    expect(read(first)).toContain('Nie odczytał jednak wszystkiego:');
    expect(first).not.toContain('class="wielka"');
    expect(read(cell(page, 'k-dane'))).toContain(
      'cel i osoba odpowiedzialna: brak danych, bo żadnego pola nie ma jeszcze w mapie danych',
    );
    expect(read(cell(page, 'k-dane'))).not.toContain('0bez celu');
    // the audit whose answers could not be compared with the project
    m.audit = { findings: { open: 0, overdue: 0, done: 0 }, bySeverity: {}, late: [] };
    expect(read(cell(renderStatisticsHtml(made), 'k-ryzyko'))).toContain(
      'audyt: odpowiedzi nie dało się porównać z projektem; działań otwartych: 0',
    );
  }, 120_000);
});

describe('J. a gap says why: the reason of every { missing: true } in the JSON', () => {
  /** Every gap of a result, with the path of keys that leads to it. */
  function gaps(value: unknown, at = ''): { at: string; gap: Record<string, unknown> }[] {
    if (Array.isArray(value)) return value.flatMap((v, i) => gaps(v, `${at}[${i}]`));
    if (typeof value !== 'object' || value === null) return [];
    const o = value as Record<string, unknown>;
    return [
      ...(o.missing === true ? [{ at, gap: o }] : []),
      ...Object.entries(o).flatMap(([k, v]) => gaps(v, at === '' ? k : `${at}.${k}`)),
    ];
  }
  const REASONS = ['not-kept', 'not-given', 'unreadable', 'not-evaluated', 'cut'];
  /** Through the program itself: `stonekeep statystyki --json`, read back. */
  async function json(dir: string, more: string[] = []) {
    const r = await run(['statystyki', dir, '--json', ...more]);
    expect(r.code, r.err).toBe(0);
    const data = JSON.parse(r.out) as { version: number; projects: Record<string, unknown>[] };
    const [s] = data.projects;
    if (s === undefined) throw new Error('no project');
    const all = gaps(data);
    // no gap without a reason, and no path in a name of a file
    for (const { at, gap } of all) {
      expect(REASONS, at).toContain(gap.reason);
      expect(typeof gap.why, at).toBe('string');
      if (gap.file !== undefined) expect(gap.file, at).toMatch(/^[^\\/]+$/);
    }
    return { data, s, all, out: r.out };
  }

  it('not-kept, not-given and not-evaluated: a shop with a schema, rules and code, and nothing else', async () => {
    const p = await shop('luki');
    p.commit('2026-12-01', 'import kodu');
    const { data, s, out } = await json(p.dir);
    expect(data.version).toBe(1);
    // no file and no duty to keep one: each with the name of its file, and the words as before
    expect(s.dpia).toEqual({
      missing: true,
      reason: 'not-kept',
      file: 'stonekeep.dpia.yaml',
      why: 'w projekcie nie ma pliku stonekeep.dpia.yaml',
      command: 'stonekeep dpia sprawdz',
    });
    expect(s.audit).toMatchObject({ reason: 'not-kept', file: 'stonekeep.audyt.yaml' });
    expect(s.declared).toMatchObject({ reason: 'not-kept', file: 'stonekeep.ropa.yaml' });
    expect(s.survey).toMatchObject({ reason: 'not-kept', file: 'stonekeep.ankieta.json' });
    // the source is absent and the program needs it
    expect(s.requests).toMatchObject({ reason: 'not-given' });
    expect((s.requests as { file?: string }).file).toBeUndefined();
    expect(s.collected).toMatchObject({ reason: 'not-given' });
    expect(out).not.toContain(work.replace(/\\/g, '/'));
    expect(out).not.toContain(JSON.stringify(work).slice(1, -1));
    // on the page such a file is a choice, not a gap; a folder that is not given stays "Brak danych"
    const page = (await count(p.dir)).page;
    const risk = read(cell(page, 'k-ryzyko'));
    expect(risk).toContain('ocena skutków: nie prowadzicie w programie');
    expect(risk).toContain('audyt: nie prowadzicie w programie');
    expect(risk).toContain('ankieta: nie prowadzicie w programie');
    expect(read(section(page, 6))).toContain(
      'Nie prowadzicie tego w programie. W projekcie nie ma pliku stonekeep.dpia.yaml.',
    );
    expect(read(section(page, 4))).toContain('Brak danych. W projekcie nie ma folderu');

    // the program could not judge: no git
    const bare = project('bez-git');
    bare.write('stonekeep.config.json', CONFIG);
    bare.write('db/001.sql', SCHEMA);
    bare.write('src/modele.ts', MODELS);
    await bare.scan();
    const noGit = await json(bare.dir);
    expect(noGit.s.history).toMatchObject({ reason: 'not-evaluated', command: 'git init' });
    expect(noGit.s.standing).toMatchObject({ reason: 'not-evaluated' });
    expect(noGit.s.recipients).toMatchObject({ reason: 'not-evaluated' });
  }, 300_000);

  it('not-evaluated: no code read, and rules with errors; not-given: no map, no decisions', async () => {
    const ruby = project('ruby');
    ruby.init();
    ruby.write('stonekeep.config.json', CONFIG);
    ruby.write('db/001.sql', SCHEMA);
    ruby.write('app/wyslij.rb', "require 'net/http'\n");
    await ruby.scan();
    ruby.commit('2026-12-01', 'start');
    const noCode = await json(ruby.dir);
    expect(noCode.s.standing).toEqual({
      missing: true,
      reason: 'not-evaluated',
      why: 'program nie przeczytał tu żadnego pliku kodu (nie ma kodu w języku, który czyta, ani sekcji flows)',
    });
    expect(noCode.s.recipients).toMatchObject({ reason: 'not-evaluated' });
    // no file of decisions: the days of decisions are not given
    expect(noCode.all.map((g) => [g.gap.reason, g.gap.file])).toContainEqual([
      'not-given',
      'stonekeep.policy.yaml',
    ]);

    // decisions with an error: the code of today cannot be judged by them
    const rules = await shop('zle-decyzje');
    rules.write('stonekeep.policy.yaml', 'version: 1\nfields: [\n');
    rules.commit('2026-12-01', 'import kodu');
    const bad = await json(rules.dir);
    expect(bad.s.standing).toMatchObject({ missing: true, reason: 'not-evaluated' });

    const empty = project('bez-mapy');
    empty.init();
    empty.write('stonekeep.config.json', CONFIG);
    empty.write('db/001.sql', SCHEMA);
    empty.commit('2026-12-01', 'start');
    const noMap = await json(empty.dir);
    expect(noMap.s.today).toEqual({
      missing: true,
      reason: 'not-given',
      file: 'stonekeep-datamap.json',
      why: 'projekt nie ma mapy danych',
      command: 'stonekeep scan',
    });
  }, 300_000);

  it('unreadable: a file that is there and refused, with its name and no path', async () => {
    const p = await shop('zepsute');
    p.write('stonekeep.dpia.yaml', 'version: 1\nactivities: [\n');
    p.write('stonekeep.audyt.yaml', 'version: 1\ncontrols: [\n');
    p.write('stonekeep.ankieta.json', '{ "version": ');
    mkdirSync(join(p.dir, 'stonekeep-wnioski'));
    p.write('stonekeep-wnioski/sprawa-1.json', '{ "kind": "stonekeep-case", ');
    p.commit('2026-12-01', 'import kodu');
    const { s, all } = await json(p.dir);
    expect(s.audit).toMatchObject({ reason: 'unreadable', file: 'stonekeep.audyt.yaml' });
    expect((s.audit as { why: string }).why).toContain(
      'plik stonekeep.audyt.yaml jest w projekcie, ale nie daje się odczytać',
    );
    // an assessment without the record it stands on cannot be judged, whatever is in it
    expect(s.dpia).toMatchObject({ reason: 'not-evaluated' });
    expect(s.survey).toMatchObject({ reason: 'unreadable', file: 'stonekeep.ankieta.json' });
    // the record is still a file nobody keeps
    expect(s.declared).toMatchObject({ reason: 'not-kept' });
    expect(all.some((g) => g.gap.reason === 'unreadable')).toBe(true);
  }, 300_000);

  it('cut: nothing in the months that are read', async () => {
    const p = await shop('dawny', { ai: false });
    p.commit('2026-03-01', 'import kodu');
    const { s } = await json(p.dir, ['--miesiace', '1']);
    expect(s.history).toMatchObject({ reason: 'cut' });
    expect((s.history as { why: string }).why).toContain(
      'w ostatnich miesiącach nie ma w historii żadnej wersji tego folderu',
    );
    expect(s.standing).toMatchObject({ reason: 'cut' });
    // with the months of the default the same project has its history
    const whole = await json(p.dir);
    expect(whole.s.history).not.toHaveProperty('missing');
  }, 300_000);

  it('a page from a file of an older version, with gaps that have no reason, reads as before', async () => {
    const p = project('stary-plik');
    p.write('stonekeep.config.json', CONFIG);
    p.write('db/001.sql', SCHEMA);
    await p.scan();
    const { data } = await count(p.dir);
    const old = JSON.parse(
      JSON.stringify(data, (k, v: unknown) => (k === 'reason' || k === 'file' ? undefined : v)),
    ) as typeof data;
    const page = renderStatisticsHtml(old);
    expect(read(cell(page, 'k-ryzyko'))).toContain('ocena skutków: brak danych');
    expect(read(section(page, 6))).toContain('Brak danych. W projekcie nie ma pliku');
  }, 120_000);
});
