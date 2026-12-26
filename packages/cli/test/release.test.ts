/**
 * `stonekeep wydanie`: what the client reads. Real repositories, invented shops. The questions here
 * are about a page that looks fine and is not: another client, a version compared with itself, a file
 * nobody read.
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
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { verifyReportFolder, type ReleaseReport } from '@stonekeep/connectors';
import { main, type Io } from '../src/index.js';

let dir: string;
let template: string;
const git = (...args: string[]) =>
  execFileSync(
    'git',
    ['-c', 'user.name=Jan Przykladowy', '-c', 'user.email=jan@example.test', ...args],
    {
      cwd: dir,
      stdio: 'pipe',
    },
  ).toString();
const write = (file: string, text: string | Buffer) => {
  mkdirSync(dirname(join(dir, file)), { recursive: true });
  writeFileSync(join(dir, file), text);
};
const commit = (message: string) => {
  git('add', '-A');
  git('commit', '-q', '--allow-empty', '-m', message);
};
async function run(...argv: string[]) {
  let out = '';
  let err = '';
  const io: Io = {
    stdout: (t) => (out += t),
    stderr: (t) => (err += t),
    cwd: dir,
    env: { SOURCE_DATE_EPOCH: '1765800000' },
  };
  return { code: await main(argv, io), out, err };
}
async function release(folder: string, ...more: string[]) {
  const args = [
    '--base',
    'A',
    '--client',
    'Sklep Wisła',
    '--project',
    'sklep',
    '-o',
    folder,
    ...more,
  ];
  const r = await run('wydanie', ...args);
  const at = join(dir, folder, 'raport-wydania');
  const made = existsSync(`${at}.json`);
  return {
    ...r,
    made,
    html: made ? readFileSync(`${at}.html`, 'utf8') : '',
    json: (made ? JSON.parse(readFileSync(`${at}.json`, 'utf8')) : undefined) as ReleaseReport,
  };
}
const states = (r: ReleaseReport) => r.entries.map((e) => `${e.state} ${e.about}`);
const ANSWERS = (purpose: string) => `version: 1
fields:
  users.pesel:
    purpose: ${purpose}
    owner: właścicielka sklepu
    recipients: []
    retention: ${purpose === 'nie ustalono' ? purpose : 'rok od zakupu'}
    noticeReview: ${purpose === 'nie ustalono' ? purpose : 'tak'}
`;

beforeAll(async () => {
  template = mkdtempSync(join(tmpdir(), 'stonekeep-wydanie-'));
  dir = template;
  git('init', '-q', '-b', 'main');
  git('config', 'core.autocrlf', 'false');
  write('baza/1.sql', 'CREATE TABLE users (id int, email text);\n');
  await run('scan');
  commit('A');
  git('tag', 'A');
  write(
    'baza/2.sql',
    'ALTER TABLE users ADD COLUMN pesel char(11);\nALTER TABLE users ADD COLUMN uwagi text;\n',
  );
  write('models/opinia.js', 'new mongoose.Schema({ autor: String });\n');
  await run('scan');
  commit('B');
});
afterAll(() => rmSync(template, { recursive: true, force: true, maxRetries: 3 }));
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'stonekeep-wydanie-'));
  cpSync(template, dir, { recursive: true });
});
afterEach(async () => {
  rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  // git runs synchronously here: without a pause the test runner waits for a sign of life in vain
  await new Promise((done) => setTimeout(done, 20));
});

it('says what nobody has answered, and what a new field does not prove', async () => {
  const r = await release('r', '--technical', 't');
  expect(r.json.state).toBe('to_decide');
  expect(states(r.json)).toEqual(['open pesel (users)']);
  expect(r.json.entries[0]?.answers).toEqual({
    purpose: null,
    owner: null,
    recipients: null,
    retention: null,
    noticeReview: null,
  });
  expect(r.html.match(/class="brak">nie ustalono/g)).toHaveLength(5);
  expect(r.html).toContain('nie dowodzi, że dane są już zbierane, ani że ktoś naruszył przepisy');
  expect(r.html).toContain('Nie wskazuje podstawy prawnej');
  // the word of the law is never offered as an answer for a field called "pesel"
  expect(r.html).not.toMatch(/art\.|obowiązek prawny|zgoda/i);
  expect(r.json.notChecked.new).toBe(2);
  expect(r.html).toContain(
    'Nowe dane, których nazwa nie mówi, co w nich jest: 1. To: uwagi (users).',
  );
  expect(verifyReportFolder(join(dir, 'r')).ok).toBe(true);
});

it('names what nobody has assessed, old and new, and says who has the exact places', async () => {
  write(
    'baza/0.sql',
    'CREATE TABLE klienci (id int, email text, pokoj text);\nCREATE TABLE wpisy_qx (id int, miara_qz int);\n',
  );
  await run('scan');
  commit('wcześniej');
  git('tag', '-f', 'A');
  write('baza/9.sql', 'CREATE TABLE wpisy_qz (id int, zmienna_qw int);\n');
  await run('scan');
  commit('teraz');
  const r = await release('r', '--technical', 't');
  const said = r.json.notChecked.sentences.join('\n');
  expect(said).toContain(
    'Pola z poprzedniej wersji, o których nikt jeszcze nie powiedział, co w nich jest: 2. To: pokoj (klienci), uwagi (users).',
  );
  expect(said).toContain('Nowe tabele, których nikt jeszcze nie ocenił: 1. To: wpisy qz.');
  expect(said).toContain('Tabele z poprzedniej wersji bez oceny: 1. To: wpisy qx.');
  expect(said).toContain('Miejsca z poprzedniej wersji, których program nie umie odczytać: 1.');
  expect(said).toContain('w pliku szczegoly-techniczne.txt');
  expect(r.json.notChecked.new).toBe(1);
  const details = readFileSync(join(dir, 't', 'szczegoly-techniczne.txt'), 'utf8');
  for (const name of ['klienci.pokoj', 'users.uwagi', 'wpisy_qx', 'wpisy_qz', 'models/opinia.js'])
    expect(details).toContain(name);
  // without that folder the report does not point to a file that nobody has
  const alone = (await release('r2')).json.notChecked.sentences.join('\n');
  expect(alone).not.toContain('szczegoly-techniczne');
  expect(alone).toContain('Dokładne miejsca poda zespół programistów.');
  // `pr` says the same about the same version
  const { out } = await run('pr', '--base', 'A');
  expect(out).toContain('[nowe] Tabela „wpisy_qz”');
  expect(out).toMatch(/^ {2}Tabela „wpisy_qx”/m);
});

it('keeps paths, commits and people out of the report and puts them in the technical folder', async () => {
  const r = await release('r', '--technical', 't');
  const all = r.html + JSON.stringify(r.json);
  const ids = [git('rev-parse', 'A').trim(), git('rev-parse', 'HEAD').trim()];
  for (const secret of [
    'baza',
    '.sql',
    'models',
    'opinia',
    'Przykladowy',
    'example.test',
    'users.pesel',
    dir,
    ...ids,
  ])
    expect(all, secret).not.toContain(secret);
  const technical = readFileSync(join(dir, 't/szczegoly-techniczne.txt'), 'utf8');
  expect(technical).toContain('Z1  users.pesel  baza/2.sql:1');
  expect(technical).toContain('models/opinia.js');
  expect((await release('r2', '--technical', 'r2/t')).code).toBe(2);
});

it('refuses a purpose that carries a value, and does not repeat it', async () => {
  write('stonekeep.policy.yaml', ANSWERS('kontakt jan.kowalski@example.test'));
  const r = await release('r');
  expect([r.code, r.made]).toEqual([2, false]);
  expect(r.err).not.toContain('kowalski');
});

describe('after the decision', () => {
  it('the settled field is said to be settled; „nie ustalono” stays open', async () => {
    await release('r1');
    write('stonekeep.policy.yaml', ANSWERS('weryfikacja przy odbiorze'));
    const done = await release('r2', '--previous', 'r1/raport-wydania.json');
    expect(states(done.json)).toEqual(['settled pesel (users)']);
    expect(done.json.state).toBe('settled');
    expect(done.json.since).toMatchObject({ settled: ['Nowe dane: pesel (users)'], stillOpen: 0 });
    expect(done.json.next.map((n) => n.what).join()).toContain('informacji dla osób');

    write('stonekeep.policy.yaml', ANSWERS('nie ustalono'));
    const open = await release('r3', '--previous', 'r1/raport-wydania.json');
    expect(states(open.json)).toEqual(['open pesel (users)']);
    expect(open.json.since).toMatchObject({ settled: [], stillOpen: 1 });
    expect(open.html).toContain('Nic nie zostało jeszcze załatwione');
  });

  it('a field taken out of the release is gone from the list, and said so', async () => {
    await release('r1');
    write('baza/2.sql', 'ALTER TABLE users ADD COLUMN uwagi text;\n');
    await run('scan');
    const r = await release('r2', '--previous', 'r1/raport-wydania.json');
    expect(r.json.since?.gone).toEqual(['Nowe dane: pesel (users)']);
  });
});

it('a recipient named in the answer is settled, the next one is a question again', async () => {
  const named = (list: string) => ANSWERS('weryfikacja przy odbiorze').replace('[]', list);
  write('stonekeep.policy.yaml', named('[Kurier]'));
  expect(states((await release('r1')).json)).toEqual(['settled pesel (users)']);
  commit('decyzja');
  git('tag', '-f', 'A');
  write(
    'stonekeep.policy.yaml',
    named('[Kurier, Inna Firma]').replace('właścicielka sklepu', 'nie ustalono'),
  );
  const open = await release('r2');
  expect(open.json.entries.find((e) => e.to === 'Inna Firma')?.state).toBe('open');
});

describe('no false green', () => {
  it('a version compared with itself is no result', async () => {
    git('tag', '-f', 'A', 'HEAD');
    const r = await release('r');
    expect([r.code, r.json.state]).toEqual([1, 'incomplete']);
    expect(r.html).toContain('Porównano wersję z nią samą');
    expect(r.html).not.toContain('nic nie czeka na decyzję');
  });

  it('another earlier version than in the previous report is refused', async () => {
    await release('r1');
    git('tag', '-f', 'A', 'HEAD');
    const r = await release('r2', '--previous', 'r1/raport-wydania.json');
    expect([r.code, r.made]).toEqual([2, false]);
  });

  it('a schema that is gone, cut or empty is no "nothing has changed"', async () => {
    write('baza/3.sql', 'CREATE TABLE faktury (\n  nip text,\n');
    const cut = await release('r1');
    expect([cut.code, cut.json.state]).toEqual([1, 'incomplete']);
    expect(cut.html).not.toContain('3.sql'); // the place is in the technical file
    rmSync(join(dir, 'baza'), { recursive: true });
    const none = await release('r2');
    expect([none.code, none.json.state]).toEqual([1, 'incomplete']);
    write('baza/1.sql', '');
    const empty = await release('r3');
    expect([empty.code, empty.json.state]).toEqual([1, 'incomplete']);
  });

  it('a missing earlier version or a missing map makes no report', async () => {
    const r = await run('wydanie', '--base', 'brak', '--client', 'X', '-o', 'r1');
    expect([r.code, existsSync(join(dir, 'r1'))]).toEqual([2, false]);
    rmSync(join(dir, 'stonekeep-datamap.json'));
    expect((await release('r2')).made).toBe(false);
  });
});

describe('two clients', () => {
  it('a report of another client or project is refused as the previous one', async () => {
    await release('r1');
    const other = async (...more: string[]) =>
      run('wydanie', '--base', 'A', '-o', 'r2', '--previous', 'r1/raport-wydania.json', ...more);
    for (const more of [
      ['--client', 'Sklep Odra', '--project', 'sklep'],
      ['--client', 'Sklep Wisła', '--project', 'inny'],
    ]) {
      const r = await other(...more);
      expect(r.code).toBe(2);
      expect(existsSync(join(dir, 'r2'))).toBe(false);
    }
    // the same names, rules of another organisation
    write(
      'stonekeep.change-policy.yaml',
      "version: 1\nrevision: '1'\norganization: odra\nproject: sklep\n",
    );
    expect((await other('--client', 'Sklep Wisła', '--project', 'sklep')).code).toBe(2);
  });

  it('with the same table in one repository keep their own decisions', async () => {
    for (const shop of ['odra', 'wisla']) {
      write(`${shop}/db/1.sql`, 'CREATE TABLE users (id int, email text);\n');
      dir = join(dir, shop);
      await run('scan');
      dir = dirname(dir);
    }
    commit('dwa sklepy');
    git('tag', '-f', 'A');
    for (const shop of ['odra', 'wisla']) {
      write(`${shop}/db/2.sql`, 'ALTER TABLE users ADD COLUMN pesel char(11);\n');
      dir = join(dir, shop);
      await run('scan');
      dir = dirname(dir);
    }
    write('odra/stonekeep.policy.yaml', ANSWERS('weryfikacja przy odbiorze'));
    commit('B');
    const root = dir;
    dir = join(root, 'odra');
    const odra = await release('../r-odra');
    dir = join(root, 'wisla');
    const wisla = await release('../r-wisla');
    dir = root;
    expect(states(odra.json)).toEqual(['settled pesel (users)']);
    expect(states(wisla.json)).toEqual(['open pesel (users)']);
    expect(wisla.html).not.toContain('weryfikacja');
    expect(odra.json.entries[0]?.key).not.toBe(wisla.json.entries[0]?.key);
  });
});

describe('the earlier version had no data map', () => {
  // the first report that an agency shows to its client: an old shop, Stonekeep added today
  const firstReport = async (
    old: Record<string, string | Buffer>,
    now: Record<string, string> = {},
  ) => {
    git('rm', '-q', '-r', '.');
    for (const [file, text] of Object.entries(old)) write(file, text);
    commit('v1.4.0');
    git('tag', '-f', 'A');
    for (const [file, text] of Object.entries(now)) write(file, text);
    write('baza/2.sql', 'ALTER TABLE klienci ADD COLUMN pesel char(11);\n');
    rmSync(join(dir, 'baza/stary.sql'), { force: true });
    expect((await run('scan')).code).toBe(0);
    commit('Stonekeep i pesel');
    return release('r1');
  };
  const SHOP = 'CREATE TABLE klienci (id int, email text, imie text);\n';

  it('compares with the schema of that version: only what came since is new', async () => {
    const r = await firstReport({ 'baza/1.sql': SHOP });
    expect(r.json.entries.map((e) => `${e.what}: ${e.about}`)).toEqual([
      'Nowe dane: pesel (klienci)',
    ]);
    expect(r.html).toContain('Poprzednia wersja nie miała spisu danych');
    expect(r.html).not.toContain('email');
    const pr = await run('pr', '--base', 'A');
    expect(pr.out).toContain('porównano schematy obu wersji');
    expect(pr.out).not.toContain('wszystkie pola są nowe');
  });

  it('a part of it cannot be read: a first list, and nothing in it is called new', async () => {
    const r = await firstReport({
      'baza/1.sql': SHOP,
      'baza/stary.sql': Buffer.from([0, 1, 2, 0, 255, 0]),
    });
    expect(r.json.entries.map((e) => e.what)).toEqual(
      Array.from({ length: 3 }, () => 'Dane w pierwszym spisie'),
    );
    expect(r.html).toContain('To pierwszy spis danych, a nie porównanie.');
    expect(r.html).not.toContain('Nowe dane');
    expect((await run('pr', '--base', 'A')).out).toContain(
      'To pierwszy spis, a nie porównanie: wersja bazowa nie miała mapy danych',
    );
  });

  it('that version had no schema here at all: a first list too', async () => {
    const r = await firstReport(
      { README: 'Baza jest w innym systemie.\n' },
      { 'baza/1.sql': SHOP },
    );
    expect(new Set(r.json.entries.map((e) => e.what))).toEqual(
      new Set(['Dane w pierwszym spisie']),
    );
  });
});

it('the second report of a committed project is about the same version, and says how answers come back', async () => {
  const first = await release('r1');
  expect(first.json.to.label).toBe('bieżąca wersja');
  const second = await release('r2', '--previous', 'r1/raport-wydania.json');
  expect(second.json.to).toEqual(first.json.to);
  expect(second.json.next.map((n) => n.what).join()).toContain('przysyła następny raport');
  write('baza/9.sql', 'CREATE TABLE nowa (id int);\n');
  expect((await release('r3')).json.to.label).toContain('nie ma jeszcze w repozytorium');
});

it('the warning about names says that it means texts typed into the report, not fields of the schema', async () => {
  const r = await release('r1');
  expect(r.err).toContain(
    'w tekstach, które trafiają do raportu (odpowiedzi z zasad, nazwa klienta i projektu, nazwy plików)',
  );
  expect(r.err).toContain('To nie dotyczy pól schematu');
  // the short sentence that contradicted a recognised "imie" is gone
  expect(r.err).not.toContain('program nie rozpoznaje imion ani nazwisk.');
  expect(r.out).not.toContain('nie rozpoznaje');
});

it('the list of files of init, which scan writes beside the map, is no change of the project', async () => {
  // as `scan` leaves it when only the map was committed: the note of the program differs, nothing else
  write('stonekeep-files.json', '{"version":1,"files":[]}\n');
  commit('lista');
  write('stonekeep-files.json', '{"version":1,"files":[],"x":1}\n');
  expect(git('status', '--porcelain').trim()).toBe('M stonekeep-files.json');
  const only = await release('r1');
  expect(only.json.to.label).toBe('bieżąca wersja');
  expect(only.html).not.toContain('nie ma jeszcze w repozytorium');
  // a file that only ends like it is a file of the project, and a change
  write('moje-stonekeep-files.json', '{}\n');
  expect((await release('r3')).json.to.label).toContain('nie ma jeszcze w repozytorium');
});

describe('words of the owner (review of the owner reading)', () => {
  it('says that nothing blocks and that questions wait, in the report and in what the command prints', async () => {
    const r = await release('r');
    expect(r.code).toBe(0);
    expect(r.out).toContain('Nic nie blokuje, ale 1 pytanie czeka');
    expect(r.html.replace(/\s+/g, ' ')).toContain('Nic nie blokuje, ale 1 pytanie czeka');
    expect(r.out).not.toContain('Suma manifestu');
    expect(r.out).toContain('Suma kontrolna raportu (SHA-256)');
  });

  it('names the data that this version no longer keeps', async () => {
    // `pesel` is in the data map; a column that nobody assessed (`uwagi`) never was, so it cannot be "gone"
    write('baza/2.sql', 'ALTER TABLE users ADD COLUMN uwagi text;\n');
    await run('scan');
    const r = await release('r', '--base', 'HEAD');
    const fact = r.json.facts.find((f) =>
      f.startsWith('Dane, których ta wersja już nie przechowuje'),
    );
    expect(fact).toBe('Dane, których ta wersja już nie przechowuje: 1. To: pesel (users)');
    expect(r.html).toContain('Dane, których ta wersja już nie przechowuje: 1. To: pesel (users).');
  });

  it('does not name data where nothing is gone', async () => {
    const r = await release('r');
    expect(r.json.facts.join()).not.toContain('już nie przechowuje');
  });

  it('puts client, version and date in the footer of the printed page', async () => {
    const r = await release('r', '--release', '1.5.0');
    expect(r.html).toMatch(
      /@bottom-left\{content:"Sklep Wisła · wersja [^"]+ · \d{1,2} \p{L}+ \d{4}"/u,
    );
  });
});
