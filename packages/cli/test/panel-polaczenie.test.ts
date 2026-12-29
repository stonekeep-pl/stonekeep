/**
 * `stonekeep panel polacz|wyslij|stan|odpowiedzi --pobierz|automat|rozlacz` against a stand-in for the panel
 * on 127.0.0.1 that checks every signature itself (support/panel-atrapa.ts). Each command with what it does
 * and with what it must refuse; an answer of the panel that was manipulated; a connection that breaks.
 */
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { hostname, tmpdir, userInfo } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { main, type Io } from '../src/index.js';
import { CI_VARIABLE } from '../src/panel-profil.js';
import { startFakePanel, type FakePanel } from './support/panel-atrapa.js';

const sample = (name: string): string =>
  readFileSync(fileURLToPath(new URL(`./most/${name}.json`, import.meta.url)), 'utf8');
const sha = (t: string | Uint8Array): string => createHash('sha256').update(t).digest('hex');
const EPOCH = String(Date.parse('2026-12-22T11:00:00Z') / 1000);
const CODE = '0123456789ABCDEFGHJK';

let work: string;
let dir: string;
let profile: string;
let panel: FakePanel;
/** Everything any command printed in this test, to look for secrets in. */
let printed: string;

const put = (path: string, text: string): void => {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), text);
};
const profileFiles = (): string[] =>
  existsSync(join(profile, 'stonekeep', 'panel'))
    ? readdirSync(join(profile, 'stonekeep', 'panel'))
    : [];

/** `answers`: what a person types at each question; without it there is no terminal. */
async function run(argv: string[], answers?: string[], env: Record<string, string> = {}) {
  let out = '';
  let err = '';
  const asked: string[] = [];
  const left = [...(answers ?? [])];
  const io: Io = {
    stdout: (t) => (out += t),
    stderr: (t) => (err += t),
    cwd: dir,
    env: {
      SOURCE_DATE_EPOCH: EPOCH,
      APPDATA: profile,
      XDG_CONFIG_HOME: profile,
      HOME: profile,
      ...env,
    },
    ...(answers === undefined
      ? {}
      : {
          ask: (question: string) => {
            asked.push(question);
            out += question;
            return Promise.resolve(left.shift() ?? '');
          },
        }),
  };
  const code = await main(argv, io);
  // on Windows a command is printed as it has to be typed there
  out = out.replaceAll('stonekeep.cmd ', 'stonekeep ');
  err = err.replaceAll('stonekeep.cmd ', 'stonekeep ');
  printed += out + err;
  return { code, out, err, asked };
}
/** Connected, and "no" to the first sending that `polacz` offers at its end. */
const connect = (...more: string[]) =>
  run(['panel', 'polacz', panel.url, ...more], [CODE, 't', 'n']);

beforeEach(async () => {
  work = mkdtempSync(join(tmpdir(), 'stonekeep-lacze-'));
  dir = join(work, 'projekt-tajny-folder');
  profile = join(work, 'profil');
  mkdirSync(dir);
  put('stonekeep.config.json', '{ "project": "sklep-wisla" }\n');
  panel = await startFakePanel();
  panel.codes.add(CODE);
  printed = '';
});
afterEach(async () => {
  await panel.close();
  rmSync(work, { recursive: true, force: true, maxRetries: 3 });
});

describe('panel polacz', () => {
  it('shows the agency and the client beside the local name and asks before anything is kept', async () => {
    const r = await run(['panel', 'polacz', panel.url], ['01234-56789-abcde-fghjk', 't', 'n']);
    expect(r.err).toBe('');
    expect(r.code).toBe(0);
    const question = r.out.indexOf('Czy to właściwa agencja');
    for (const shown of ['„Agencja Bursztyn”', '„Sklep Wisła sp. z o.o.”', '„sklep-wisla”'])
      expect(r.out.slice(0, question)).toContain(shown);
    expect(r.out.indexOf('Połączono')).toBeGreaterThan(question);
    expect(r.out).toContain(join(profile, 'stonekeep', 'panel'));
    expect(r.out).toContain(process.platform === 'win32' ? 'profilu Windows' : 'uprawnienia 600');
    // the agency compares these before it lets the answers of the client out
    expect(r.out).toMatch(/Podaj agencji znak kontrolny [0-9a-f]{8}\./);
    // the code is single use, but it is nobody's business in a log either
    expect(r.out + r.err).not.toContain(CODE);
    expect(
      profileFiles()
        .map((f) => f.replace(/^[0-9a-f]+/, ''))
        .sort(),
    ).toEqual(['.json', '.klucz', '.klucz.pub']);
    const keyFile = join(
      profile,
      'stonekeep',
      'panel',
      profileFiles().find((f) => f.endsWith('.klucz')) ?? '',
    );
    if (process.platform !== 'win32') expect(statSync(keyFile).mode & 0o777).toBe(0o600);
    // nothing of the connection is written into the repository
    expect(readdirSync(dir)).toEqual(['stonekeep.config.json']);
    const [held] = [...panel.connections.values()];
    expect(held).toMatchObject({ project: 'sklep-wisla', use: 'osoba', revoked: false });
    expect(held?.label).toMatch(/^połączenie z \d{4}-\d{2}-\d{2}$/);
  }, 240_000); // the first command of the file also loads the program

  it('never sends the name of the computer, of the user or of the folder', async () => {
    await connect();
    await run(['panel', 'wyslij', '--tak']);
    await run(['panel', 'stan']);
    expect(panel.seen.length).toBeGreaterThanOrEqual(3);
    const sent = panel.seen
      .map((s) => `${s.path}\n${JSON.stringify(s.headers)}\n${s.body.toString('utf8')}`)
      .join('\n')
      .toLowerCase();
    for (const own of [hostname(), userInfo().username, basename(dir), basename(work)]) {
      const name = own.toLowerCase();
      // A machine called `vm`: two letters stand in a random key by chance. As a word of its own it still counts.
      if (name.length < 4) expect(sent.split(/[^a-z0-9+/_=-]+/)).not.toContain(name);
      else expect(sent).not.toContain(name);
    }
    for (const s of panel.seen) {
      expect(s.headers.origin).toBeUndefined();
      expect(s.headers.cookie).toBeUndefined();
    }
  });

  it('a "no" ends the connection at the panel at once and keeps nothing', async () => {
    const r = await run(['panel', 'polacz', panel.url, '--etykieta', 'laptop'], [CODE, 'n']);
    expect(r.code).toBe(2);
    expect(r.err).toContain('Połączenie zakończono w panelu i niczego nie zachowano');
    expect(profileFiles()).toEqual([]);
    expect([...panel.connections.values()].map((c) => c.revoked)).toEqual([true]);
  });

  it('a "no" when the panel is gone says what to revoke by hand', async () => {
    let calls = 0;
    panel.instead = (seen, response) => {
      if (seen.path !== '/lacze/v1/rozlacz') return false;
      calls++;
      response.socket?.destroy();
      return true;
    };
    const r = await run(['panel', 'polacz', panel.url, '--etykieta', 'laptop'], [CODE, 'n']);
    expect(r.code).toBe(2);
    expect(r.err).toContain('panel nie potwierdził zakończenia połączenia');
    expect(r.err).toMatch(/połączenie „laptop”, znak kontrolny [0-9a-f]{8}/);
    expect(calls).toBe(3);
    expect(profileFiles()).toEqual([]);
  });

  it.each([
    ['too short', '0123456789ABCDEFGHJ'],
    ['too long', `${CODE}0`],
    ['a letter no code has', '0123456789ABCDEFGHJU'],
  ])('a code that is %s is refused before any connection', async (_, code) => {
    const r = await run(['panel', 'polacz', panel.url], [code, 't']);
    expect(r.code).toBe(2);
    expect(r.err).toContain('Kod z panelu ma 20 znaków');
    expect(r.err).not.toContain(code);
    expect(panel.seen).toEqual([]);
  });

  it('a code the panel does not accept: one sentence, the next step, nothing kept', async () => {
    panel.codes.clear();
    const r = await connect();
    expect(r.code).toBe(2);
    expect(r.err).toContain('Panel nie przyjął kodu');
    expect(r.err).toMatch(/powiedz agencji od razu.*poproś o nowy kod/);
    expect(r.out + r.err).not.toContain(CODE);
    expect(profileFiles()).toEqual([]);
    // the code works once, so the request is not repeated
    expect(panel.seen).toHaveLength(1);
  });

  it('without a terminal it connects nothing', async () => {
    const r = await run(['panel', 'polacz', panel.url]);
    expect(r.code).toBe(2);
    expect(r.err).toContain('potrzebuje terminala');
    expect(panel.seen).toEqual([]);
  });

  it('one line of the panel is pasted: the address and the code together', async () => {
    const line = `  ${panel.url}   01234-56789-ABCDE-FGHJK `;
    const r = await run(['panel', 'polacz'], [line, 't', 'n']);
    expect(r.err).not.toContain('błąd');
    expect(r.code).toBe(0);
    // nothing more is asked than what was pasted, the two names, and the first sending
    expect(r.asked).toEqual([
      'Wklej wiersz z panelu (adres i kod): ',
      'Czy to właściwa agencja i właściwy klient? [t/N] ',
      'Wysłać? [t/N], p pokaże całą treść: ',
    ]);
    expect(r.out).toContain('Projekt jest połączony. Statystyki wyślesz poleceniem');
    expect(panel.files).toEqual([]);
  });

  it('the whole line pasted at the question about the code is taken, of another panel it is not', async () => {
    const other = await run(
      ['panel', 'polacz', 'https://panel.example.test'],
      [`${panel.url} ${CODE}`, 't'],
    );
    expect(other.code).toBe(2);
    expect(other.err).toContain('prowadzi do innego panelu');
    expect(other.err).not.toContain(CODE);
    expect(panel.seen).toEqual([]);
    const r = await run(['panel', 'polacz', panel.url], [`${panel.url} ${CODE}`, 't', 'n']);
    expect(r.code).toBe(0);
  });

  it.each([
    ['nothing', ''],
    ['a code without the address', CODE],
    ['an address without the code', 'https://panel.example.test'],
  ])('%s instead of the line: says where the line is, sends nothing', async (_, line) => {
    const r = await run(['panel', 'polacz'], [line, 't']);
    expect(r.code).toBe(2);
    expect(r.err).toContain('To nie jest wiersz z panelu');
    expect(r.err).not.toContain(CODE);
    expect(panel.seen).toEqual([]);
  });

  it('a code in the command is refused: it would stay in the history and in the process list', async () => {
    const r = await run(['panel', 'polacz', panel.url, CODE], ['t', 't']);
    expect(r.code).toBe(2);
    expect(r.err).toContain('Kodu nie podaje się w poleceniu');
    expect(r.out + r.err).not.toContain(CODE);
    expect(r.asked).toEqual([]);
    expect(panel.seen).toEqual([]);
  });

  it('the first sending belongs to the same command: "p" shows every byte, "t" sends them', async () => {
    const r = await run(['panel', 'polacz'], [`${panel.url} ${CODE}`, 't', 'p', 't']);
    expect(r.err).not.toContain('błąd');
    expect(r.code).toBe(0);
    const [file] = panel.files;
    expect(panel.files).toHaveLength(1);
    const text = file?.bytes.toString('utf8') ?? 'x';
    const shown = r.out.indexOf(text.trimEnd());
    expect(shown).toBeGreaterThan(r.out.indexOf('Do wysłania'));
    expect(r.out.lastIndexOf('Wysłać?')).toBeGreaterThan(shown);
    expect(r.out).toContain('Panel przyjął');
  });

  it('a first sending that fails leaves the project connected and says how to repeat it', async () => {
    panel.instead = (seen, response) => {
      if (seen.path !== '/lacze/v1/pliki') return false;
      response.writeHead(422, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ error: 'plik-nieczytelny', text: 'Nie da się odczytać.' }));
      return true;
    };
    const r = await run(['panel', 'polacz'], [`${panel.url} ${CODE}`, 't', 't']);
    expect(r.code).toBe(1);
    expect(r.err).toContain('Projekt jest połączony');
    expect(r.err).toContain('stonekeep panel wyslij');
    expect((await run(['panel', 'stan'])).code).toBe(0);
  });

  it('settings without a name: the person types it, and it is written there after the yes', async () => {
    put('stonekeep.config.json', '{ "minConfidence": 0.6 }\n');
    put('package.json', '{ "name": "nazwa-z-pakietu" }\n');
    const refused = await run(['panel', 'polacz'], [`${panel.url} ${CODE}`, '']);
    expect(refused.code).toBe(2);
    expect(refused.err).toContain('"project": "<nazwa>"');
    expect(panel.seen).toEqual([]);

    const no = await run(['panel', 'polacz'], [`${panel.url} ${CODE}`, 'sklep-wisla', 'n']);
    expect(no.code).toBe(2);
    expect(readFileSync(join(dir, 'stonekeep.config.json'), 'utf8')).toBe(
      '{ "minConfidence": 0.6 }\n',
    );

    panel.codes.add(CODE);
    const r = await run(['panel', 'polacz'], [`${panel.url} ${CODE}`, 'sklep-wisla', 't', 't']);
    expect(r.err).not.toContain('błąd');
    expect(r.code).toBe(0);
    expect(JSON.parse(readFileSync(join(dir, 'stonekeep.config.json'), 'utf8'))).toEqual({
      project: 'sklep-wisla',
      minConfidence: 0.6,
    });
    expect(panel.files).toHaveLength(1);
    // the name of the package is nobody's choice for this and never goes
    expect(panel.seen.map((s) => s.body.toString('utf8')).join('\n')).not.toContain(
      'nazwa-z-pakietu',
    );
  });

  it('a profile that lies in a git repository: refused before the code is spent', async () => {
    mkdirSync(join(profile, '.git'), { recursive: true });
    const r = await connect();
    expect(r.code).toBe(2);
    expect(r.err).toContain('leży w repozytorium git');
    expect(r.err).toContain(process.platform === 'win32' ? 'APPDATA' : 'XDG_CONFIG_HOME');
    expect(r.asked).toEqual([]);
    expect(panel.seen).toEqual([]);
    expect(profileFiles()).toEqual([]);
    // put under git later: every look at the state says so
    rmSync(join(profile, '.git'), { recursive: true });
    expect((await connect()).code).toBe(0);
    mkdirSync(join(profile, '.git'));
    expect((await run(['panel', 'stan'])).err).toContain('leży w repozytorium git');
  });

  it.each([
    ['http://panel.example.test', 'tylko przez https'],
    ['https://panel.example.test/o/agencja', 'bez ścieżki'],
    ['https://ktos:haslo-tajne@panel.example.test', 'nazwy użytkownika ani hasła'],
    ['ftp://panel.example.test', 'tylko przez https'],
    ['https://', 'To nie jest adres panelu'],
  ])('refuses the address %s', async (address, why) => {
    const r = await run(['panel', 'polacz', address], [CODE, 't']);
    expect(r.code).toBe(2);
    expect(r.err).toContain(why);
    expect(r.out + r.err).not.toContain('haslo-tajne');
  });

  it('a panel that recorded another key is not kept', async () => {
    panel.instead = (seen, response) => {
      if (seen.path !== '/lacze/v1/polacz') return false;
      response.writeHead(201, { 'content-type': 'application/json' });
      response.end(
        JSON.stringify({
          connection: 'pol_x',
          agency: 'A',
          client: 'K',
          slug: 's',
          check: '00000000',
          state: 'czynne',
          accepts: ['statystyki'],
        }),
      );
      return true;
    };
    const r = await connect();
    expect(r.code).toBe(2);
    expect(r.err).toContain('Panel zapisał inny klucz');
    expect(r.out).not.toContain('Czy to właściwa agencja');
    expect(profileFiles()).toEqual([]);
  });

  it('names of the panel cannot move the cursor, and a second connection is refused', async () => {
    panel.agency = 'Agencja\u001b[2J\u202eZła';
    const r = await connect();
    expect(r.code).toBe(0);
    for (const unseen of ['\u001b', '\u202e']) expect(r.out).not.toContain(unseen);
    expect(r.out).toContain('Agencja\\u001b[2J');
    panel.codes.add(CODE);
    const again = await connect();
    expect(again.code).toBe(2);
    expect(again.err).toContain('jest już połączony');
    expect(again.err).toContain('stonekeep panel rozlacz');
    expect(panel.connections.size).toBe(1);
  });

  it('a label with the name of this computer is refused before any connection', async () => {
    const r = await run(
      ['panel', 'polacz', panel.url, '--etykieta', `laptop ${hostname()}`],
      [CODE, 't'],
    );
    expect(r.code).toBe(hostname().length >= 3 ? 2 : 0);
    if (hostname().length >= 3) {
      expect(r.err).toContain('nazwa tego komputera');
      expect(panel.seen).toEqual([]);
    }
  });

  it('another name of the project: says that the panel waits, and sending says the same', async () => {
    panel.project = 'inna-nazwa';
    const r = await connect();
    expect(r.code).toBe(0);
    expect(r.out).toContain('czeka, aż uprawniona osoba w agencji potwierdzi nową');
    const state = await run(['panel', 'stan']);
    expect(state.code).toBe(0);
    expect(state.out).toContain('Panel czeka na potwierdzenie nazwy projektu');
    const sent = await run(['panel', 'wyslij', '--tak']);
    expect(sent.code).toBe(2);
    expect(sent.err).toContain('Panel czeka, aż uprawniona osoba potwierdzi');
    expect(panel.files).toEqual([]);
  });

  it('--dla-ci keeps nothing and prints one secret, which no later command repeats', async () => {
    const r = await run(['panel', 'polacz', panel.url, '--dla-ci'], [CODE, 't']);
    expect(r.code).toBe(0);
    expect(profileFiles()).toEqual([]);
    const secrets = r.out.match(/^skp1_[A-Za-z0-9_-]+$/gm) ?? [];
    expect(secrets).toHaveLength(1);
    const [secret = ''] = secrets;
    expect(r.out).toContain(CI_VARIABLE);
    expect([...panel.connections.values()][0]).toMatchObject({ use: 'ci' });
    const { k: seed } = JSON.parse(Buffer.from(secret.slice(5), 'base64url').toString()) as {
      k: string;
    };

    printed = '';
    const env = { [CI_VARIABLE]: secret };
    const sent = await run(['panel', 'wyslij', '--tak'], undefined, env);
    expect(sent.err).not.toContain('błąd');
    expect(sent.code).toBe(0);
    expect(panel.files.map((f) => f.kind)).toEqual(['statystyki']);
    expect((await run(['panel', 'stan'], undefined, env)).code).toBe(0);
    const asJson = await run(['panel', 'stan', '--json'], undefined, env);
    expect(JSON.parse(asJson.out)).toMatchObject({ connected: true, from: 'ci' });
    expect((await run(['panel', 'wyslij', '--pokaz'], undefined, env)).code).toBe(0);
    // refusals and failures with the secret in the environment
    put('stonekeep.config.json', '{ "project": "inny" }\n');
    expect((await run(['panel', 'wyslij', '--tak'], undefined, env)).code).toBe(2);
    put('stonekeep.config.json', '{ "project": "sklep-wisla" }\n');
    panel.clockOffset = 3_600_000;
    expect((await run(['panel', 'wyslij', '--tak'], undefined, env)).code).toBe(2);
    panel.clockOffset = 0;
    expect((await run(['panel', 'rozlacz'], undefined, env)).code).toBe(0);
    expect((await run(['panel', 'wyslij', '--tak'], undefined, env)).code).toBe(2);
    expect(
      (await run(['panel', 'wyslij', '--tak'], undefined, { [CI_VARIABLE]: `${secret}x` })).code,
    ).toBe(2);
    expect((await run(['panel', 'stan'], undefined, { [CI_VARIABLE]: 'skp1_bzdura' })).code).toBe(
      2,
    );
    expect(printed).toContain('nie zawiera połączenia w znanej postaci');
    for (const hidden of [secret, secret.slice(5, 45), seed, 'bzdura'])
      expect(printed).not.toContain(hidden);
    const wire = panel.seen
      .map((s) => JSON.stringify(s.headers) + s.body.toString('utf8'))
      .join('');
    expect(wire).not.toContain(seed);
  });
});

describe('panel wyslij', () => {
  beforeEach(async () => {
    expect((await connect()).code).toBe(0);
    panel.seen.length = 0;
  });

  it('says what goes, asks, and sends the very bytes that --pokaz printed', async () => {
    const preview = await run(['panel', 'wyslij', '--pokaz']);
    expect(preview.code).toBe(0);
    expect(preview.err).toContain('Niczego nie wysłano: to tylko podgląd');
    expect(panel.seen).toEqual([]);
    expect(JSON.parse(preview.out)).toMatchObject({ kind: 'stonekeep-statistics' });

    const r = await run(['panel', 'wyslij'], ['t']);
    expect(r.err).not.toContain('błąd');
    expect(r.code).toBe(0);
    for (const line of [
      'projekt:   sklep-wisla (1)',
      'okres:     12 mies. do dnia 2026-12-22',
      'liczby:',
      'tabele:',
      'pola:',
      'odbiorcy:',
      'rozmiar:',
    ])
      expect(r.out).toContain(line);
    expect(r.out).toContain(
      `Dokąd: ${panel.url} (agencja „Agencja Bursztyn”, klient „Sklep Wisła sp. z o.o.”`,
    );
    expect(r.asked).toEqual(['Wysłać? [t/N], p pokaże całą treść: ']);
    expect(r.out.indexOf('Wysłać?')).toBeGreaterThan(r.out.indexOf('rozmiar:'));
    expect(r.out).toContain('Panel przyjął');
    expect(r.out).toContain(`w panelu: ${panel.url}/o/bursztyn/p/sklep-wisla/pliki/`);
    const [file] = panel.files;
    expect(file?.kind).toBe('statystyki');
    expect(file?.bytes.equals(Buffer.from(preview.out, 'utf8'))).toBe(true);
    expect(r.out).toContain(sha(preview.out));
    expect(r.out).toContain(
      `${Buffer.byteLength(preview.out)} bajtów`.replace(/\B(?=(\d{3})+ )/g, ' '),
    );
    // the same bytes as `statystyki --json`
    expect((await run(['statystyki', '--json'])).out).toBe(preview.out);

    const again = await run(['panel', 'wyslij', '--tak']);
    expect(again.code).toBe(0);
    expect(again.out).toContain('Panel ma już ten sam plik');
    expect(panel.files).toHaveLength(1);
  });

  it('anything but a yes sends nothing', async () => {
    for (const answer of ['', 'n', 'nie', 'x']) {
      const r = await run(['panel', 'wyslij'], [answer]);
      expect(r.code).toBe(2);
      expect(r.out).toContain('Niczego nie wysłano.');
    }
    expect(panel.seen).toEqual([]);
  });

  it('without a terminal and without --tak it sends nothing and ends with 2', async () => {
    const r = await run(['panel', 'wyslij']);
    expect(r.code).toBe(2);
    expect(r.err).toContain('Niczego nie wysłano');
    expect(r.err).toContain('--tak');
    expect(panel.seen).toEqual([]);
  });

  it('a file of `panel plik` goes as its own kind, byte for byte', async () => {
    put('do-panelu.json', sample('wydanie'));
    const preview = await run(['panel', 'wyslij', 'do-panelu.json', '--pokaz']);
    expect(preview.out).toBe(sample('wydanie'));
    const r = await run(['panel', 'wyslij', 'do-panelu.json'], ['tak']);
    expect(r.err).toBe('');
    expect(r.code).toBe(0);
    expect(r.out).toContain('Do wysłania: do-panelu.json (wydanie)');
    expect(r.out).toContain('raport-wydania.json');
    expect(panel.seen.map((s) => s.headers['x-stonekeep-kind'])).toEqual(['wydanie']);
    expect(panel.files[0]?.bytes.equals(Buffer.from(sample('wydanie')))).toBe(true);
  });

  it('a case file is refused before anything goes, with the place to add it by hand', async () => {
    put('wydanie.json', sample('wydanie'));
    put('sprawa.json', sample('sprawa'));
    const r = await run(['panel', 'wyslij', 'wydanie.json', 'sprawa.json', '--tak']);
    expect(r.code).toBe(2);
    expect(r.err).toContain('sprawa.json: pliku sprawy nie wysyła się przez połączenie');
    expect(r.err).toContain('na stronie tego wniosku');
    expect(r.err).toContain('Niczego nie wysłano');
    expect(panel.seen).toEqual([]);
  });

  it.each([
    ['answers of the panel', () => sample('odpowiedzi'), 'to są odpowiedzi z panelu'],
    ['some other JSON', () => '{"kind":"cos-innego"}', 'to nie jest plik, który przyjmuje panel'],
    ['no JSON', () => 'SELECT * FROM users;', 'to nie jest plik, który przyjmuje panel'],
    [
      'bytes that are no UTF-8',
      () => Buffer.from([0x7b, 0xff, 0x7d]),
      'to nie jest plik, który przyjmuje panel',
    ],
    [
      'more than 2 MB',
      () => `{"kind":"stonekeep-statistics","version":1,"x":"${'a'.repeat(2 * 1024 * 1024)}"}`,
      'ponad 2 MB',
    ],
  ])('refuses %s without a connection', async (_, content, why) => {
    writeFileSync(join(dir, 'plik.json'), content());
    const r = await run(['panel', 'wyslij', 'plik.json', '--tak']);
    expect(r.code).toBe(2);
    expect(r.err).toContain(why);
    expect(panel.seen).toEqual([]);
  });

  it('a missing file, and options that do not belong', async () => {
    expect((await run(['panel', 'wyslij', 'nie-ma.json', '--tak'])).err).toContain('Nie ma pliku');
    expect((await run(['panel', 'wyslij', '--lokalnie'])).err).toContain('nie należy do polecenia');
    expect((await run(['panel', 'wyslij', '--pokaz', '--tak'])).code).toBe(2);
    expect((await run(['panel', 'wyslij', '--takk'])).err).toContain('Czy chodziło o --tak?');
    expect((await run(['panel', 'wyslij', '--lang', 'en'])).err).toContain('only in Polish');
    expect(panel.seen).toEqual([]);
  });

  it('the panel reads the file and refuses it: code 1, its sentence, made harmless', async () => {
    panel.instead = (_, response) => {
      response.writeHead(422, { 'content-type': 'application/json' });
      response.end(
        JSON.stringify({
          error: 'inny-projekt',
          text: 'Plik jest z innego projektu.\u001b[2J\u0007',
        }),
      );
      return true;
    };
    const r = await run(['panel', 'wyslij', '--tak']);
    expect(r.code).toBe(1);
    expect(r.err).toContain(
      'Panel przeczytał plik i go nie przyjął (inny-projekt): Plik jest z innego projektu.',
    );
    for (const unseen of ['\u001b', '\u0007']) expect(r.err).not.toContain(unseen);
    expect(panel.seen).toHaveLength(1);
  });

  it('a pause the panel asks for is waited once when it is short', async () => {
    let refused = 0;
    panel.instead = (_, response) => {
      if (refused++ > 0) return false;
      response.writeHead(429, { 'content-type': 'application/json', 'retry-after': '1' });
      response.end(JSON.stringify({ error: 'za-duzo', text: 'Za dużo.' }));
      return true;
    };
    const started = Date.now();
    const r = await run(['panel', 'wyslij', '--tak']);
    expect(r.code).toBe(0);
    expect(Date.now() - started).toBeGreaterThanOrEqual(900);
    expect(panel.seen).toHaveLength(2);
    // each copy is a request of its own
    expect(new Set(panel.seen.map((s) => s.headers['x-stonekeep-nonce'])).size).toBe(2);
    expect(panel.files).toHaveLength(1);
  });

  it('answers that wait for the agency: what is missing, and that files go all the same', async () => {
    await connect();
    panel.instead = (seen, response) => {
      if (!seen.path.startsWith('/lacze/v1/odpowiedzi')) return false;
      response.writeHead(409, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ error: 'czeka-na-potwierdzenie', text: 'x' }));
      return true;
    };
    const r = await run(['panel', 'odpowiedzi', '--pobierz']);
    expect(r.code).toBe(2);
    expect(r.err).toContain('Podaj agencji znak kontrolny połączenia');
    expect(r.err).toContain('Pliki możesz wysyłać już teraz');
  });

  it('a long pause is not waited: it says when, and that is no success', async () => {
    panel.instead = (_, response) => {
      response.writeHead(429, { 'content-type': 'application/json', 'retry-after': '3600' });
      response.end(JSON.stringify({ error: 'za-duzo', text: 'Za dużo.' }));
      return true;
    };
    const r = await run(['panel', 'wyslij', '--tak']);
    expect(r.code).toBe(2);
    expect(r.err).toContain('Najwcześniej spróbuj ponownie za około 60 min');
    expect(panel.seen).toHaveLength(1);
  });

  it('a clock that is wrong: says by how much, from the time of the panel', async () => {
    panel.clockOffset = -47 * 60_000;
    const r = await run(['panel', 'wyslij', '--tak']);
    expect(r.code).toBe(2);
    expect(r.err).toMatch(/Zegar tego komputera spieszy się względem panelu o około 47 min/);
    expect(panel.files).toEqual([]);
  });

  it('a repeated request, a revoked connection, an unknown error: never a success', async () => {
    panel.instead = (_, response) => {
      response.writeHead(409, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ error: 'powtorzone', text: 'x' }));
      return true;
    };
    const repeated = await run(['panel', 'wyslij', '--tak']);
    expect([repeated.code, repeated.err.includes('odrzucił powtórkę')]).toEqual([2, true]);
    panel.instead = undefined;
    for (const c of panel.connections.values()) c.revoked = true;
    const revoked = await run(['panel', 'wyslij', '--tak']);
    expect(revoked.code).toBe(2);
    expect(revoked.err).toContain('Panel nie zna tego połączenia');
    expect(revoked.err).toContain('stonekeep panel rozlacz --lokalnie');
    panel.instead = (_, response) => {
      response.writeHead(500, { 'content-type': 'text/html' });
      response.end('<h1>Internal</h1>');
      return true;
    };
    const broken = await run(['panel', 'wyslij', '--tak']);
    expect(broken.code).toBe(2);
    expect(broken.err).toContain('błędem 500 bez zrozumiałej treści');
    expect(broken.err).not.toContain('Internal');
    expect(panel.files).toEqual([]);
  });

  it('a connection that breaks: three tries, then code 2 and what is not known', async () => {
    let tries = 0;
    panel.instead = (_, response) => {
      tries++;
      response.socket?.destroy();
      return true;
    };
    const r = await run(['panel', 'wyslij', '--tak']);
    expect(r.code).toBe(2);
    expect(tries).toBe(3);
    expect(r.err).toContain('nie odpowiedział');
    expect(r.err).toContain('Nie wiadomo, czy panel zdążył przyjąć plik');
    expect(r.out).not.toContain('Panel przyjął');
  });

  it.each([
    [
      'another sum than the one of the file',
      (sum: string, url: string) => ({
        status: 201,
        body: {
          result: 'przyjete',
          sha256: sum.replace(/^./, sum.startsWith('0') ? '1' : '0'),
          page: `${url}/p`,
        },
      }),
      'inną sumę SHA-256',
    ],
    [
      'a result that does not fit the status',
      (sum: string, url: string) => ({
        status: 200,
        body: { result: 'przyjete', sha256: sum, page: `${url}/p` },
      }),
      'inaczej, niż przewiduje umowa',
    ],
    [
      'a list instead of an object',
      () => ({ status: 201, body: [] }),
      'inaczej, niż przewiduje umowa',
    ],
    [
      'a status the contract does not know',
      (sum: string) => ({ status: 204, body: { result: 'przyjete', sha256: sum } }),
      'inaczej, niż przewiduje umowa',
    ],
  ])('an answer with %s is no success', async (_, make, why) => {
    panel.instead = (seen, response) => {
      const { status, body } = make(sha(seen.body), panel.url);
      response.writeHead(status, { 'content-type': 'application/json' });
      response.end(status === 204 ? undefined : JSON.stringify(body));
      return true;
    };
    const r = await run(['panel', 'wyslij', '--tak']);
    expect(r.code).toBe(2);
    expect(r.err).toContain(why);
    expect(r.out).not.toContain('Panel przyjął');
  });

  it('a page that is not at the connected panel is not shown', async () => {
    panel.instead = (seen, response) => {
      response.writeHead(201, { 'content-type': 'application/json' });
      response.end(
        JSON.stringify({
          result: 'przyjete',
          sha256: sha(seen.body),
          page: 'https://zly.example.test/kliknij',
        }),
      );
      return true;
    };
    const r = await run(['panel', 'wyslij', '--tak']);
    expect(r.code).toBe(0);
    expect(r.out).toContain('Panel przyjął');
    expect(r.out + r.err).not.toContain('zly.example.test');
  });

  it('an answer above the limit is cut off and refused', async () => {
    panel.instead = (_, response) => {
      response.writeHead(201, { 'content-type': 'application/json' });
      response.write(`{"result":"przyjete","pad":"${'x'.repeat(70 * 1024)}`);
      // never ends by itself: the program has to stop reading
      return true;
    };
    const r = await run(['panel', 'wyslij', '--tak']);
    expect(r.code).toBe(2);
    expect(r.err).toContain('większa niż 64 KB');
  });

  it('a redirect is refused and nobody is asked at the other address', async () => {
    const other = await startFakePanel();
    try {
      panel.instead = (_, response) => {
        response.writeHead(307, { location: `${other.url}/lacze/v1/pliki` });
        response.end();
        return true;
      };
      const r = await run(['panel', 'wyslij', '--tak']);
      expect(r.code).toBe(2);
      expect(r.err).toContain('nie idzie za przekierowaniem');
      expect(other.seen).toEqual([]);
      expect(r.err).not.toContain(new URL(other.url).port);
    } finally {
      await other.close();
    }
  });

  it('a repository that changed its name does not send under the old connection', async () => {
    put('stonekeep.config.json', '{ "project": "sklep-odra" }\n');
    const r = await run(['panel', 'wyslij', '--tak']);
    expect(r.code).toBe(2);
    expect(r.err).toContain('Połączenie założono dla projektu „sklep-wisla”');
    expect(panel.seen).toEqual([]);
  });

  it('the address comes from the profile: nothing in the repository can change it', async () => {
    const other = await startFakePanel();
    try {
      put(
        'stonekeep.config.json',
        JSON.stringify({
          project: 'sklep-wisla',
          panel: { allow: {}, address: other.url, url: other.url },
        }),
      );
      put('.stonekeep-panel.json', JSON.stringify({ panel: other.url }));
      put('.env', `STONEKEEP_PANEL=${other.url}\n${CI_VARIABLE}=skp1_x\n`);
      const r = await run(['panel', 'wyslij', '--tak']);
      expect(other.seen).toEqual([]);
      // the settings may refuse a key they do not know; they never redirect
      if (r.code === 0) expect(panel.files).toHaveLength(1);
    } finally {
      await other.close();
    }
  });
});

describe('without a connection', () => {
  it('wyslij and odpowiedzi --pobierz say the next step; stan says that nothing is sent', async () => {
    for (const argv of [
      ['panel', 'wyslij', '--tak'],
      ['panel', 'odpowiedzi', '--pobierz'],
    ]) {
      const r = await run(argv);
      expect(r.code).toBe(2);
      expect(r.err).toContain('stonekeep panel polacz');
    }
    const state = await run(['panel', 'stan']);
    expect(state.code).toBe(0);
    expect(state.out).toContain('nie jest połączony z żadnym panelem');
    expect(JSON.parse((await run(['panel', 'stan', '--json'])).out)).toEqual({
      connected: false,
      project: 'sklep-wisla',
    });
    const gone = await run(['panel', 'rozlacz']);
    expect([gone.code, gone.out]).toEqual([
      0,
      'Ten projekt nie jest połączony z panelem. Niczego nie zmieniono.\n',
    ]);
    expect(panel.seen).toEqual([]);
  });

  it('--help of each command names all of them and opens no connection', async () => {
    for (const command of ['polacz', 'wyslij', 'stan', 'automat', 'rozlacz']) {
      const r = await run(['panel', command, '--help']);
      expect(r.code).toBe(0);
      for (const word of [
        'stonekeep panel polacz  ',
        'wyslij',
        '--pokaz',
        '--dla-ci',
        'NODE_EXTRA_CA_CERTS',
        'Kody wyjścia',
      ])
        expect(r.out).toContain(word);
    }
    const general = await run(['panel', '--help']);
    expect(general.out).toContain('stonekeep panel polacz --help');
    expect(general.out).toContain('niczego nie wysyłają');
  });
});

describe('panel stan', () => {
  beforeEach(async () => {
    expect((await connect()).code).toBe(0);
  });

  it('with whom, what the panel has, what waits, and the next step', async () => {
    const empty = await run(['panel', 'stan']);
    expect(empty.code).toBe(0);
    expect(empty.out).toContain(`jest połączony z panelem ${panel.url}`);
    expect(empty.out).toContain('agencja „Agencja Bursztyn”, klient „Sklep Wisła sp. z o.o.”');
    expect(empty.out).toContain('statystyki:  brak');
    expect(empty.out).toContain('panel nie ma odcisku');
    expect(empty.out).toContain(
      'Następny krok: stonekeep panel wyslij (panel nie ma jeszcze statystyk)',
    );

    await run(['panel', 'wyslij', '--tak']);
    panel.signingKey = true;
    panel.answers.push({
      id: 'odp_1',
      bytes: Buffer.from('{}'),
      decidedAt: '2026-12-20T10:00:00Z',
      fetched: false,
    });
    const r = await run(['panel', 'stan']);
    expect(r.out).toContain('statystyki:  z dnia 2026-12-22');
    expect(r.out).toContain('odcisk jest zapisany w panelu');
    expect(r.out).toContain('Co czeka: odpowiedzi klienta do pobrania: 1');
    expect(r.out).toContain('Następny krok: stonekeep panel odpowiedzi --pobierz');
    const asJson = JSON.parse((await run(['panel', 'stan', '--json'])).out) as Record<
      string,
      unknown
    >;
    expect(asJson).toMatchObject({
      connected: true,
      panel: panel.url,
      from: 'profil',
      atPanel: { state: 'czynne', answers: 1, signingKey: true },
    });
  });

  it('a panel that does not answer: what is known here is shown, and the code is 2', async () => {
    await panel.close();
    const r = await run(['panel', 'stan']);
    expect(r.code).toBe(2);
    expect(r.out).toContain('jest połączony z panelem');
    expect(r.err).toContain('nie odpowiedział (ECONNREFUSED)');
    expect(r.out).not.toContain('Co ma panel');
    panel = await startFakePanel();
  });

  it.each([
    ['a number as text', { answers: '3' }],
    ['a day that is none', { statistics: { day: 'wczoraj', addedAt: '2026-12-22T10:00:00Z' } }],
    [
      'a sum that is none',
      { files: { wydanie: { sha256: '../../etc', addedAt: '2026-12-22T10:00:00Z' } } },
    ],
    ['no key state', { signingKey: undefined }],
    ['an unknown state', { state: 'otwarte' }],
  ])('refuses a state with %s', async (_, change) => {
    panel.instead = (seen, response) => {
      if (seen.path !== '/lacze/v1/stan') return false;
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(
        JSON.stringify({
          state: 'czynne',
          client: 'K',
          slug: 's',
          signingKey: true,
          statistics: null,
          files: {},
          answers: 0,
          ...change,
        }),
      );
      return true;
    };
    const r = await run(['panel', 'stan']);
    expect(r.code).toBe(2);
    expect(r.err).toContain('inaczej, niż przewiduje umowa połączenia');
  });
});

describe('panel odpowiedzi --pobierz', () => {
  const answers = sample('odpowiedzi');
  beforeEach(async () => {
    expect((await connect()).code).toBe(0);
    for (const f of (JSON.parse(sample('wydanie')) as { files: { path: string; text: string }[] })
      .files)
      if (!f.path.startsWith('podpis-')) put(`wydanie/${f.path}`, f.text);
    panel.answers.push({
      id: 'odp_7',
      bytes: Buffer.from(answers),
      decidedAt: '2026-12-20T10:00:00Z',
      fetched: false,
    });
  });
  const saved = `stonekeep-odpowiedzi-${sha(answers).slice(0, 12)}.json`;

  it('fetches, explains the sum, and hands the file to the same check as a file carried by hand', async () => {
    const byHand = (() => {
      put('odp.json', answers);
      return run([
        'panel',
        'odpowiedzi',
        'odp.json',
        '--project',
        'sklep-wisla',
        '--technical',
        'wydanie',
        '--sha256',
        sha(answers),
      ]);
    })();
    const r = await run(
      ['panel', 'odpowiedzi', '--pobierz', '--technical', 'wydanie'],
      [sha(answers)],
    );
    expect(r.asked).toEqual(['Suma SHA-256 ze strony odpowiedzi w panelu (wpisz albo wklej): ']);
    expect(readFileSync(join(dir, saved), 'utf8')).toBe(answers);
    expect(r.out).toContain(`SHA-256 pobranego pliku: ${sha(answers)}`);
    expect(r.out).toContain('nie wykrywa pliku podmienionego');
    expect(r.out).toContain('porównaj sumę, którą tam widzisz');
    const checked = await byHand;
    expect(r.code).toBe(checked.code);
    expect(r.out.endsWith(checked.out)).toBe(true);
    expect(panel.answers[0]?.fetched).toBe(true);
    // the name the panel gave to the file was not used for anything
    expect(readdirSync(work).sort()).toEqual(['profil', 'projekt-tajny-folder']);
  });

  it('a sum from the page that is another one stops the check, as it does by hand', async () => {
    const r = await run([
      'panel',
      'odpowiedzi',
      '--pobierz',
      '--technical',
      'wydanie',
      '--sha256',
      sha('co innego'),
      '--apply',
    ]);
    expect(r.code).toBe(2);
    expect(r.err).toContain('Suma pliku jest inna niż podana');
    expect(existsSync(join(dir, 'stonekeep.policy.yaml'))).toBe(false);
  });

  it('nobody to give the sum: the file is kept, nothing is checked, and that is code 2', async () => {
    const r = await run(['panel', 'odpowiedzi', '--pobierz', '--technical', 'wydanie']);
    expect(r.code).toBe(2);
    expect(r.err).toContain('ich nie sprawdzono: nikt nie podał sumy');
    expect(r.err).toContain(
      `stonekeep panel odpowiedzi ${saved} --project sklep-wisla --technical wydanie --sha256 <suma ze strony panelu>`,
    );
    expect(existsSync(join(dir, saved))).toBe(true);
    const without = await run(['panel', 'odpowiedzi', '--pobierz', 'odp_7'], ['']);
    expect(without.code).toBe(2);
    expect(without.err).toContain('brakuje --technical');
  });

  it('bytes that are not what the list promised are not written', async () => {
    panel.instead = (seen, response) => {
      if (seen.path !== '/lacze/v1/odpowiedzi/odp_7') return false;
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(answers.replace('dopuszczone', 'niedopuszczone'));
      return true;
    };
    const r = await run([
      'panel',
      'odpowiedzi',
      '--pobierz',
      '--technical',
      'wydanie',
      '--sha256',
      sha(answers),
    ]);
    expect(r.code).toBe(2);
    expect(r.err).toContain('inną sumę SHA-256, niż panel podał na liście');
    expect(readdirSync(dir).filter((f) => f.startsWith('stonekeep-odpowiedzi'))).toEqual([]);
  });

  it.each([
    ['an id that is a path', { id: '../../../etc/passwd' }],
    ['a sum that is none', { sha256: 'abc' }],
    ['a size that is none', { bytes: -1 }],
    ['no date', { decidedAt: 'dzisiaj' }],
  ])('refuses a list with %s', async (_, change) => {
    panel.instead = (seen, response) => {
      if (seen.path !== '/lacze/v1/odpowiedzi') return false;
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(
        JSON.stringify({
          answers: [
            {
              id: 'odp_7',
              file: 'x.json',
              sha256: sha(answers),
              bytes: 10,
              decidedAt: '2026-12-20T10:00:00Z',
              fetched: false,
              ...change,
            },
          ],
        }),
      );
      return true;
    };
    const r = await run([
      'panel',
      'odpowiedzi',
      '--pobierz',
      '--technical',
      'wydanie',
      '--sha256',
      sha(answers),
    ]);
    expect(r.code).toBe(2);
    expect(r.err).toContain('inaczej, niż przewiduje umowa połączenia');
    expect(panel.seen.filter((s) => s.path.startsWith('/lacze/v1/odpowiedzi/'))).toEqual([]);
  });

  it('a file of answers above 2 MB is cut off', async () => {
    panel.instead = (seen, response) => {
      if (seen.path !== '/lacze/v1/odpowiedzi/odp_7') return false;
      response.writeHead(200, { 'content-type': 'application/json' });
      response.write(Buffer.alloc(2 * 1024 * 1024 + 4096, 0x20));
      return true;
    };
    const r = await run([
      'panel',
      'odpowiedzi',
      '--pobierz',
      '--technical',
      'wydanie',
      '--sha256',
      sha(answers),
    ]);
    expect(r.code).toBe(2);
    expect(r.err).toContain('większa niż 2048 KB');
  });

  it('several waiting files are listed, none is guessed; none waiting is said', async () => {
    panel.answers.push({
      id: 'odp_8',
      bytes: Buffer.from('{}'),
      decidedAt: '2026-12-21T10:00:00Z',
      fetched: false,
    });
    const r = await run(['panel', 'odpowiedzi', '--pobierz', '--technical', 'wydanie']);
    expect(r.code).toBe(2);
    expect(r.err).toContain('odp_7  z 2026-12-20');
    expect(r.err).toContain('odp_8  z 2026-12-21');
    expect((await run(['panel', 'odpowiedzi', '--pobierz', 'odp_9'])).err).toContain(
      'nie ma odpowiedzi o numerze',
    );
    for (const a of panel.answers) a.fetched = true;
    const none = await run(['panel', 'odpowiedzi', '--pobierz']);
    expect([none.code, none.out.includes('nie ma nowych odpowiedzi')]).toEqual([0, true]);
  });
});

describe('panel automat', () => {
  it('--github writes a job for the week and for a hand, with the secret in one step only', async () => {
    mkdirSync(join(dir, '.git'));
    const r = await run(['panel', 'automat', '--github']);
    expect(r.err).toBe('');
    expect(r.code).toBe(0);
    const file = join(dir, '.github', 'workflows', 'stonekeep-panel.yml');
    const text = readFileSync(file, 'utf8');
    expect(text).toMatch(
      /^on:\n {2}schedule:\n {4}- cron: '\d+ \d+ \* \* 1'.*\n {2}workflow_dispatch:\npermissions:\n {2}contents: read\n/m,
    );
    expect(text).not.toMatch(/pull_request(?:_target)?:/);
    expect(text).toContain(
      "if: github.event_name == 'schedule' || github.event_name == 'workflow_dispatch'",
    );
    expect(text).toContain('fetch-depth: 0');
    expect(text).toContain('persist-credentials: false');
    expect(text).toMatch(/uses: actions\/setup-node@[0-9a-f]{40} # v4/);
    // the secret is named once, in the environment of the one step that sends
    expect(text.match(/secrets\./g)).toHaveLength(1);
    const steps = text.split(/\n {6}- /);
    const withSecret = steps.filter((s) => s.includes('secrets.'));
    expect(withSecret).toHaveLength(1);
    expect(withSecret[0]).toContain('run: stonekeep panel wyslij --tak');
    expect(withSecret[0]).not.toContain('npm install');
    expect(text).toContain('npm install --global --ignore-scripts @stonekeep/cli@');
    expect(r.out).toContain('--dla-ci');

    const same = await run(['panel', 'automat', '--github']);
    expect([same.code, same.out.includes('Niczego nie zmieniono')]).toEqual([0, true]);
    writeFileSync(file, `${text}# nasza zmiana\n`);
    const changed = await run(['panel', 'automat', '--github']);
    expect(changed.code).toBe(2);
    expect(changed.err).toContain('Program go nie nadpisuje');
    expect(readFileSync(file, 'utf8')).toContain('# nasza zmiana');
  });

  it('--gitlab writes its own file; a project in a subfolder runs there', async () => {
    mkdirSync(join(work, '.git'));
    const r = await run(['panel', 'automat', '--gitlab']);
    expect(r.code).toBe(0);
    const text = readFileSync(join(work, 'stonekeep-panel.gitlab-ci.yml'), 'utf8');
    expect(text).toContain('$CI_PIPELINE_SOURCE == "schedule"');
    expect(text).not.toContain('merge_request');
    expect(text).toContain("    - cd 'projekt-tajny-folder'\n    - stonekeep panel wyslij --tak\n");
    expect(text).toContain('GIT_DEPTH: 0');
    expect(r.out).toContain('include:');
    expect((await run(['panel', 'automat', '--github'])).code).toBe(0);
    expect(
      readFileSync(join(work, '.github', 'workflows', 'stonekeep-panel.yml'), 'utf8'),
    ).toContain("working-directory: 'projekt-tajny-folder'");
  });

  it('--cron and --windows only print a line; one has to be chosen', async () => {
    const cron = await run(['panel', 'automat', '--cron']);
    expect(cron.out).toMatch(/^5 7 \* \* 1 cd '.+' && stonekeep panel wyslij --tak >> /m);
    const windows = await run(['panel', 'automat', '--windows']);
    expect(windows.out).toContain('schtasks /Create /SC WEEKLY');
    expect(windows.out + cron.out).toContain('niczego nie zainstalował');
    expect((await run(['panel', 'automat'])).code).toBe(2);
    expect((await run(['panel', 'automat', '--github', '--gitlab'])).code).toBe(2);
    expect(readdirSync(dir)).toEqual(['stonekeep.config.json']);
    expect(panel.seen).toEqual([]);
  });
});

describe('panel rozlacz', () => {
  beforeEach(async () => {
    expect((await connect()).code).toBe(0);
  });

  it('ends the connection at the panel and removes the key', async () => {
    const r = await run(['panel', 'rozlacz']);
    expect(r.err).toBe('');
    expect(r.code).toBe(0);
    expect(r.out).toContain('Połączenie zakończono w panelu');
    expect(r.out).toContain('Klucz usunięto z tego komputera');
    expect(profileFiles()).toEqual([]);
    expect([...panel.connections.values()].map((c) => c.revoked)).toEqual([true]);
    expect((await run(['panel', 'wyslij', '--tak'])).code).toBe(2);
  });

  it('a panel that does not answer: said plainly, the key stays, and --lokalnie removes it', async () => {
    panel.instead = (_, response) => {
      response.socket?.destroy();
      return true;
    };
    const r = await run(['panel', 'rozlacz']);
    expect(r.code).toBe(2);
    expect(r.err).toContain('Połączenie NIE zostało zakończone w panelu');
    expect(r.err).toMatch(
      /odwołaj je ręcznie: strona projektu w panelu http:\/\/127\.0\.0\.1:\d+, połączenie „.+”, znak kontrolny [0-9a-f]{8}/,
    );
    expect(profileFiles()).toHaveLength(3);
    const local = await run(['panel', 'rozlacz', '--lokalnie']);
    expect(local.code).toBe(0);
    expect(local.out).toContain('Panelu nie pytano');
    expect(profileFiles()).toEqual([]);
    expect((await run(['panel', 'rozlacz', '--lokalnie'])).out).toContain(
      'nie ma połączenia tego projektu',
    );
  });

  it('a connection that was revoked in the panel already: the key goes, and that is done', async () => {
    for (const c of panel.connections.values()) c.revoked = true;
    const r = await run(['panel', 'rozlacz']);
    expect(r.code).toBe(0);
    expect(r.out).toContain('było odwołane wcześniej');
    expect(profileFiles()).toEqual([]);
  });

  it('a damaged record in the profile is said, with the way out', async () => {
    const about = profileFiles().find((f) => f.endsWith('.json')) ?? '';
    writeFileSync(
      join(profile, 'stonekeep', 'panel', about),
      '{"version":1,"panel":"https://inny.example.test/x"}',
    );
    const r = await run(['panel', 'wyslij', '--tak']);
    expect(r.code).toBe(2);
    expect(r.err).toContain('Zapis połączenia w Twoim profilu jest uszkodzony');
    expect((await run(['panel', 'rozlacz'])).code).toBe(2);
    expect((await run(['panel', 'rozlacz', '--lokalnie'])).code).toBe(0);
    expect(profileFiles()).toEqual([]);
  });
});

it('the key of the profile is in nothing that was printed', async () => {
  await connect();
  await run(['panel', 'wyslij', '--tak']);
  await run(['panel', 'stan', '--json']);
  panel.clockOffset = 3_600_000;
  await run(['panel', 'wyslij', '--tak']);
  await run(['panel', 'rozlacz']);
  const keyFile = profileFiles().find((f) => f.endsWith('.klucz')) ?? '';
  const pem = readFileSync(join(profile, 'stonekeep', 'panel', keyFile), 'utf8');
  const secret = pem.split('\n')[1] ?? 'x';
  expect(secret.length).toBeGreaterThan(40);
  expect(printed).not.toContain(secret);
  expect(printed).not.toContain(Buffer.from(secret, 'base64').subarray(-32).toString('base64url'));
});
