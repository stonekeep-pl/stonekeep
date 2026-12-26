/**
 * `stonekeep audyt`: what must hold and what must be refused. An audit is never finished with a missing
 * or an old answer, a hand cannot make it finished, a fact never answers a point, Enter answers nothing,
 * and two branches that were merged either agree or are told apart.
 */
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { audit } from '@stonekeep/core';
import { Interrupted } from '../src/hint.js';
import { main, type Io } from '../src/index.js';

const example = fileURLToPath(
  new URL('../../../examples/sklep-rumianek/projekt/', import.meta.url),
);
const DAY = '2026-12-22';
const FILE = 'stonekeep.audyt.yaml';
let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'stonekeep-audyt-'));
  for (const file of [
    'stonekeep-datamap.json',
    'stonekeep.config.json',
    'stonekeep.ropa.yaml',
    'stonekeep.dpia.yaml',
  ])
    cpSync(join(example, file), join(dir, file));
});
afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));

async function run(argv: string[], typed?: string[]) {
  let out = '';
  let err = '';
  const asked: string[] = [];
  const io: Io = {
    stdout: (t) => (out += t),
    stderr: (t) => (err += t),
    cwd: dir,
    env: {},
    ...(typed !== undefined
      ? {
          ask: (question: string) => {
            asked.push(question);
            const next = typed.shift();
            // nothing left to type: the person pressed Ctrl+C
            return next === undefined ? Promise.reject(new Interrupted()) : Promise.resolve(next);
          },
        }
      : {}),
  };
  const code = await main(argv, io);
  return { code, out, err, asked };
}
const audyt = (...argv: string[]) => run(['audyt', ...argv, '--date', DAY]);
const on = (day: string, ...argv: string[]) => run(['audyt', ...argv, '--date', day]);
const read = (file = FILE): string => readFileSync(join(dir, file), 'utf8');
const put = (file: string, text: string): void => writeFileSync(join(dir, file), text);
const ids = audit.CONTROLS.map((c) => c.id);

/** Every point fulfilled, by one role, except the given ones. */
async function answerAll(except: readonly string[] = [], role = 'IOD'): Promise<void> {
  for (const id of ids) {
    if (except.includes(id)) continue;
    const r = await audyt('ocen', id, 'spelnione', '--dowod', `Dowód dla ${id}.`, '--role', role);
    expect(r, id).toMatchObject({ code: 0 });
  }
}
const close = (role = 'właściciel sklepu') => audyt('zakoncz', '--role', role);

describe('the catalogue', () => {
  it('has between 25 and 40 points, each with a provision, a reason and what counts as evidence', () => {
    expect(ids.length).toBeGreaterThanOrEqual(25);
    expect(ids.length).toBeLessThanOrEqual(40);
    expect(new Set(ids).size).toBe(ids.length);
    for (const c of audit.CONTROLS) {
      expect(c.question, c.id).toMatch(/\?$/);
      expect(c.legal, c.id).toMatch(/art\. \d+/);
      expect(c.why.length, c.id).toBeGreaterThan(40);
      expect(c.evidence.length, c.id).toBeGreaterThan(20);
      // a good practice says in its source that it is none of the duties
      if (c.kind === 'dobra-praktyka') expect(c.legal, c.id).toMatch(/^pomaga/);
      for (const text of [c.question, c.why, c.evidence, c.legal])
        expect(text, c.id).not.toMatch(/[—–]/);
    }
    for (const area of audit.AREAS)
      expect(
        audit.CONTROLS.some((c) => c.area === area.id),
        area.id,
      ).toBe(true);
  });
});

describe('answers', () => {
  it('needs a role, a result of the list, evidence for "fulfilled" and a reason for "not applicable"', async () => {
    expect((await audyt('ocen', 'okresy', 'spelnione', '--dowod', 'x')).code).toBe(2);
    expect((await audyt('ocen', 'okresy', 'dobrze', '--dowod', 'x', '--role', 'IOD')).code).toBe(2);
    const bare = await audyt('ocen', 'okresy', 'spelnione', '--role', 'IOD');
    expect(bare.code).toBe(2);
    expect(bare.err).toContain('dowód');
    expect((await audyt('ocen', 'okresy', 'czesciowo', '--role', 'IOD')).code).toBe(2);
    const na = await audyt('ocen', 'decyzje-automatyczne', 'nie-dotyczy', '--role', 'IOD');
    expect(na.code).toBe(2);
    expect(na.err).toContain('uzasadnienie');
    expect(
      (await audyt('ocen', 'nie-ma-takiego', 'spelnione', '--dowod', 'x', '--role', 'IOD')).code,
    ).toBe(2);
    // a name with an address is no role, and an address is no evidence text for the repository
    expect(
      (await audyt('ocen', 'okresy', 'spelnione', '--dowod', 'x', '--role', 'jan@sklep.example'))
        .code,
    ).toBe(2);
    expect(
      (
        await audyt(
          'ocen',
          'okresy',
          'spelnione',
          '--dowod',
          'pisz do jan@sklep.example',
          '--role',
          'IOD',
        )
      ).code,
    ).toBe(2);
    expect(existsSync(join(dir, FILE))).toBe(false);
    expect(
      await audyt(
        'ocen',
        'okresy',
        'spelnione',
        '--dowod',
        'Rejestr, kolumna okres.',
        '--role',
        'IOD',
      ),
    ).toMatchObject({ code: 0 });
    expect(read()).toMatch(
      /okresy:\n\s+result: spelnione\n\s+evidence: Rejestr, kolumna okres\.\n\s+by: IOD\n\s+on: 2026-12-22/,
    );
  });

  it('shows facts with file and line, and a fact answers nothing', async () => {
    const r = await audyt('punkt', 'okresy');
    expect(r.out).toContain('zamowienia: 5 lat od końca roku');
    expect(r.out).toMatch(/\[stonekeep\.ropa\.yaml:\d+\]/);
    expect(r.out).toContain('Wynik: brak odpowiedzi');
    // the register is complete and the map agrees with it: still nobody has answered
    const check = await audyt('sprawdz', '--json');
    const state = JSON.parse(check.out) as { controls: { result: string | null }[]; state: string };
    expect(state.controls.every((c) => c.result === null)).toBe(true);
    expect(state.state).toBe('nierozpoczety');
    expect(check.code).toBe(4);
  });

  it('says "not checked" where a file is missing and "nothing found" where the file is empty of it', async () => {
    const found = await audyt('punkt', 'przekazania');
    expect(found.out).toContain('program nic nie znalazł w stonekeep.ropa.yaml');
    expect(found.out).not.toContain('NIE SPRAWDZONO');
    rmSync(join(dir, 'stonekeep.ropa.yaml'));
    const blind = await audyt('punkt', 'przekazania');
    expect(blind.out).toContain('NIE SPRAWDZONO, nie ma rejestru czynności');
    expect(blind.out).not.toContain('nic nie znalazł');
    const answered = await audyt(
      'ocen',
      'przekazania',
      'spelnione',
      '--dowod',
      'Ankiety dostawców.',
      '--role',
      'IOD',
    );
    expect(answered.code).toBe(0);
    expect(answered.err).toContain('program nie sprawdził');
    const report = await audyt('raport');
    expect(report.out).toContain('## Czego program nie sprawdził');
    expect(report.out).toContain('Przekazania do państw trzecich w rejestrze: nie sprawdzono');
    // the register comes back: what was answered blind has to be looked at again
    cpSync(join(example, 'stonekeep.ropa.yaml'), join(dir, 'stonekeep.ropa.yaml'));
    const again = await audyt('sprawdz');
    expect(again.code).toBe(1);
    expect(again.out).toContain('w dniu odpowiedzi program ich nie widział');
  });

  it('shows a table with personal data that no activity of the register covers', async () => {
    put(
      'stonekeep.ropa.yaml',
      read('stonekeep.ropa.yaml').replace('entities: [newsletter]', 'entities: []'),
    );
    const point = await audyt('punkt', 'rejestr-pokrycie');
    expect(point.out).toContain('newsletter: bez czynności w rejestrze');
    const report = await audyt('raport');
    expect(report.out).toContain('**Tabele z danymi osobowymi poza rejestrem:** 1: newsletter');
  });
});

describe('findings and corrective actions', () => {
  const finding = (control: string, ...more: string[]) =>
    audyt(
      'ustalenie',
      control,
      'Brakuje umowy z dostawcą hostingu.',
      '--dzialanie',
      'Zawrzeć umowę.',
      '--odpowiada',
      'właściciel sklepu',
      '--termin',
      '2027-01-31',
      '--role',
      'IOD',
      ...more,
    );

  it('an action that is not done does not improve the result of its point', async () => {
    expect(
      (await audyt('ocen', 'umowy-powierzenia', 'niespelnione', '--role', 'IOD')).out,
    ).toContain('wymaga ustalenia');
    expect(await finding('umowy-powierzenia')).toMatchObject({ code: 0 });
    for (const result of ['spelnione', 'nie-dotyczy']) {
      const r = await audyt(
        'ocen',
        'umowy-powierzenia',
        result,
        '--dowod',
        'x',
        '--reason',
        'y',
        '--role',
        'IOD',
      );
      expect(r.code, result).toBe(2);
    }
    const better = await audyt(
      'ocen',
      'umowy-powierzenia',
      'spelnione',
      '--dowod',
      'Jest plan.',
      '--role',
      'IOD',
    );
    expect(better.code).toBe(2);
    expect(better.err).toContain('Działanie w toku nie poprawia wyniku');
    expect(read()).toContain('result: niespelnione');

    // accepted as done: the result still stays until a person assesses the point again
    expect((await audyt('wykonano', 'umowy-powierzenia-1', '--role', 'IOD')).code).toBe(2);
    const done = await audyt(
      'wykonano',
      'umowy-powierzenia-1',
      '--dowod',
      'Umowa z 10 stycznia.',
      '--role',
      'właściciel sklepu',
    );
    expect(done.code).toBe(0);
    expect(done.err).toContain('ta sama rola, która działanie wykonywała');
    expect(read()).toContain('result: niespelnione');
    expect((await audyt('punkt', 'umowy-powierzenia')).out).toContain(
      'wykonane działanie nie zmienia wyniku samo',
    );
    expect(
      (await audyt('wykonano', 'umowy-powierzenia-1', '--dowod', 'jeszcze raz', '--role', 'IOD'))
        .code,
    ).toBe(2);
    expect(
      (
        await audyt(
          'ocen',
          'umowy-powierzenia',
          'spelnione',
          '--dowod',
          'Umowa w folderze Umowy.',
          '--role',
          'IOD',
        )
      ).code,
    ).toBe(0);
  });

  it('needs a role that answers, a day to come and a known point', async () => {
    expect(
      (await audyt('ustalenie', 'okresy', 'Coś.', '--dzialanie', 'Coś.', '--role', 'IOD')).code,
    ).toBe(2);
    expect(
      (
        await audyt(
          'ustalenie',
          'okresy',
          'Coś.',
          '--dzialanie',
          'Coś.',
          '--odpowiada',
          'IOD',
          '--termin',
          '2026-01-01',
          '--role',
          'IOD',
        )
      ).code,
    ).toBe(2);
    expect((await finding('nie-ma-takiego')).code).toBe(2);
    expect(existsSync(join(dir, FILE))).toBe(false);
  });

  it('a late action is seen, and a moved deadline keeps the old day', async () => {
    await audyt('ocen', 'umowy-powierzenia', 'niespelnione', '--role', 'IOD');
    await finding('umowy-powierzenia');
    expect((await on('2027-01-31', 'sprawdz', '--tylko-zmiany')).code).toBe(0);
    const late = await on('2027-02-01', 'sprawdz', '--tylko-zmiany');
    expect(late.code).toBe(1);
    expect(late.out).toContain('Działania naprawcze po terminie (1)');
    expect((await on('2027-02-01', 'raport')).out).toContain('**PO TERMINIE**');
    expect(
      (await on('2027-02-01', 'termin', 'umowy-powierzenia-1', '2027-03-15', '--role', 'IOD')).code,
    ).toBe(2);
    expect(
      (
        await on(
          '2027-02-01',
          'termin',
          'umowy-powierzenia-1',
          '2027-01-15',
          '--reason',
          'x',
          '--role',
          'IOD',
        )
      ).code,
    ).toBe(2);
    expect(
      await on(
        '2027-02-01',
        'termin',
        'umowy-powierzenia-1',
        '2027-03-15',
        '--reason',
        'Dostawca odesłał umowę z poprawkami.',
        '--role',
        'IOD',
      ),
    ).toMatchObject({ code: 0 });
    expect(read()).toMatch(/due: 2027-03-15[\s\S]*postponed:\n\s+- from: 2027-01-31/);
    expect((await on('2027-02-01', 'sprawdz', '--tylko-zmiany')).code).toBe(0);
    expect((await on('2027-02-01', 'raport')).out).toContain('przesunięty 1 raz');
  });
});

describe('finishing', () => {
  it('is refused while an answer or a finding is missing', async () => {
    await answerAll(['okresy']);
    const first = await close();
    expect(first.code).toBe(4);
    expect(first.err).toContain('punkty bez odpowiedzi (1): okresy');
    await audyt(
      'ocen',
      'okresy',
      'czesciowo',
      '--dowod',
      'Dwie czynności z trzech.',
      '--role',
      'IOD',
    );
    const second = await close();
    expect(second.code).toBe(4);
    expect(second.err).toContain('bez ustalenia i działania naprawczego (1): okresy');
    expect(read()).not.toContain('closed:');
    expect((await audyt('raport')).out).not.toContain('Audyt zakończony');
    expect((await audyt('sprawdz')).code).toBe(4);
    await audyt(
      'ustalenie',
      'okresy',
      'Newsletter bez okresu.',
      '--dzialanie',
      'Ustalić okres.',
      '--odpowiada',
      'IOD',
      '--termin',
      '2027-02-01',
      '--role',
      'IOD',
    );
    expect((await close()).code).toBe(0);
    expect((await audyt('sprawdz')).code).toBe(0);
    expect((await audyt('raport')).out).toContain('**Audyt zakończony.**');
  });

  it('says openly when one role assessed, wrote the findings and closed', async () => {
    await answerAll();
    const closed = await close('IOD');
    expect(closed.code).toBe(0);
    expect(closed.err).toContain('zapisała jedna rola (IOD)');
    const report = await audyt('raport');
    expect(report.out).toContain('Wszystko zapisała jedna rola (IOD)');
    expect(report.out).toContain('Nikt inny tego nie sprawdził.');
    // with a second role the sentence names who did what
    await close('właściciel sklepu');
    const two = await audyt('raport');
    expect(two.out).toContain('Oceny punktów: IOD. Zakończenie audytu: właściciel sklepu.');
    expect(two.out).not.toContain('Wszystko zapisała jedna rola');
  });

  it('is undone by a change of the project, only for the answers that rest on what changed', async () => {
    await answerAll();
    await close();
    put(
      'stonekeep.ropa.yaml',
      read('stonekeep.ropa.yaml').replace(
        'recipients: [Firma kurierska, Operator płatności]',
        'recipients: [Firma kurierska, Operator płatności, Platforma mailingowa]',
      ),
    );
    const check = await audyt('sprawdz', '--json');
    expect(check.code).toBe(1);
    const state = JSON.parse(check.out) as {
      state: string;
      controls: { id: string; state: string }[];
    };
    expect(state.state).toBe('do-przejrzenia');
    const stale = state.controls.filter((c) => c.state === 'nieaktualne').map((c) => c.id);
    expect(stale).toEqual(
      audit.CONTROLS.filter((c) => c.facts.includes('odbiorcy')).map((c) => c.id),
    );
    expect(stale).toContain('umowy-powierzenia');
    expect(stale).not.toContain('okresy');
    const text = await audyt('sprawdz');
    expect(text.out).toContain('Odbiorcy danych: doszło „zamowienia: Platforma mailingowa”');
    const report = await audyt('raport');
    expect(report.out).toContain('**Do ponownego przejrzenia.**');
    expect(report.out).not.toContain('Audyt zakończony');
    expect(report.err).toContain('to nie jest raport zakończonego audytu');
    expect((await close()).code).toBe(4);
    expect((await audyt('potwierdz', ...stale, '--role', 'IOD')).code).toBe(0);
    // the answers are current again; the closing was given on other answers
    expect((await audyt('sprawdz')).code).toBe(1);
    expect((await close()).code).toBe(0);
    expect((await audyt('sprawdz')).code).toBe(0);
  });

  it('"not applicable" whose facts changed is answered anew, never confirmed', async () => {
    await audyt(
      'ocen',
      'powiadomienie-odbiorcow',
      'nie-dotyczy',
      '--reason',
      'Nikomu nie ujawniamy danych.',
      '--role',
      'IOD',
    );
    await audyt(
      'ocen',
      'umowy-powierzenia',
      'spelnione',
      '--dowod',
      'Umowy w folderze.',
      '--role',
      'IOD',
    );
    put(
      'stonekeep.ropa.yaml',
      read('stonekeep.ropa.yaml').replace('recipients: []', 'recipients: [Platforma mailingowa]'),
    );
    const both = await audyt(
      'potwierdz',
      'umowy-powierzenia',
      'powiadomienie-odbiorcow',
      '--role',
      'IOD',
    );
    expect(both.code).toBe(2);
    expect(both.err).toContain('podać od nowa');
    // nothing of the refused command was written, also not the point that could be confirmed
    expect((await audyt('sprawdz', '--tylko-zmiany')).out).toContain('! umowy-powierzenia');
    expect((await audyt('potwierdz', 'umowy-powierzenia', '--role', 'IOD')).code).toBe(0);
    expect((await audyt('sprawdz', '--tylko-zmiany')).code).toBe(1);
    expect(
      (
        await audyt(
          'ocen',
          'powiadomienie-odbiorcow',
          'spelnione',
          '--dowod',
          'Procedura.',
          '--role',
          'IOD',
        )
      ).code,
    ).toBe(0);
    expect((await audyt('sprawdz', '--tylko-zmiany')).code).toBe(0);
  });

  it('after the day of the next audit every earlier answer waits for a person again', async () => {
    await answerAll();
    await close();
    expect((await audyt('przeglad', '--do', '2026-12-01', '--role', 'IOD')).code).toBe(2);
    expect((await audyt('przeglad', '--do', '2027-02-28', '--role', 'IOD')).code).toBe(0);
    expect((await on('2027-02-28', 'sprawdz')).code).toBe(0);
    const passed = await on('2027-03-01', 'sprawdz');
    expect(passed.code).toBe(1);
    expect(passed.out).toContain('Minął dzień następnego audytu (2027-02-28)');
    expect((await on('2027-03-01', 'raport')).out).not.toContain('Audyt zakończony');
    // a new day cannot be set to get rid of the old one
    expect((await on('2027-03-01', 'przeglad', '--do', '2028-02-28', '--role', 'IOD')).code).toBe(
      2,
    );
    expect((await on('2027-03-01', 'zakoncz', '--role', 'IOD')).code).toBe(4);
    expect((await on('2027-03-01', 'potwierdz', ...ids, '--role', 'IOD')).code).toBe(0);
    expect((await on('2027-03-01', 'zakoncz', '--role', 'właściciel sklepu')).code).toBe(0);
    expect((await on('2027-03-01', 'sprawdz')).code).toBe(0);
    expect((await on('2027-03-01', 'przeglad', '--do', '2028-02-28', '--role', 'IOD')).code).toBe(
      0,
    );
  });
});

describe('a file changed by hand', () => {
  it('cannot make an unfinished audit finished', async () => {
    await answerAll(['okresy']);
    put(
      FILE,
      read().replace(
        /\nstates:/,
        '\nclosed:\n  by: prezes\n  on: 2026-12-22\n  covers: 0123456789ab\nstates:',
      ),
    );
    const check = await audyt('sprawdz');
    expect(check.code).not.toBe(0);
    const report = await audyt('raport');
    expect(report.out).not.toContain('Audyt zakończony');
    expect(report.out).toContain('zakończenie do potwierdzenia');
  });

  it('shows a result, an author or an acceptance that was changed after the closing', async () => {
    await answerAll(['okresy']);
    await audyt('ocen', 'okresy', 'niespelnione', '--role', 'IOD');
    await audyt(
      'ustalenie',
      'okresy',
      'Brak okresu.',
      '--dzialanie',
      'Ustalić.',
      '--odpowiada',
      'programista',
      '--termin',
      '2027-02-01',
      '--role',
      'IOD',
    );
    await close();
    const good = read();
    const edits: [string, (text: string) => string][] = [
      [
        'result',
        (text) =>
          text.replace('result: niespelnione', 'result: spelnione\n    evidence: wszystko jest'),
      ],
      ['author', (text) => text.replace(/(okresy:\n(?:.*\n)*?\s+by: )IOD/, '$1audytor zewnętrzny')],
      ['deadline', (text) => text.replace('due: 2027-02-01', 'due: 2029-02-01')],
      [
        'acceptance',
        (text) =>
          text.replace(
            /(due: 2027-02-01\n\s+by: IOD\n\s+on: 2026-12-22\n)/,
            '$1    done:\n      evidence: zrobione\n      by: IOD\n      on: 2026-12-22\n',
          ),
      ],
    ];
    for (const [what, edit] of edits) {
      const changed = edit(good);
      expect(changed, what).not.toBe(good);
      put(FILE, changed);
      const check = await audyt('sprawdz');
      expect(check.code, what).toBe(1);
      expect(check.out, what).toContain(
        'Po zakończeniu audytu zmieniono odpowiedzi albo ustalenia',
      );
      expect((await audyt('raport')).out, what).not.toContain('Audyt zakończony');
    }
    // the same acceptance through the command keeps the closing
    put(FILE, good);
    expect(
      (await audyt('wykonano', 'okresy-1', '--dowod', 'Okres w rejestrze.', '--role', 'IOD')).code,
    ).toBe(0);
    expect((await audyt('sprawdz')).code).toBe(0);
  });

  it('is refused when a state of facts, a reference to it or a point does not fit', async () => {
    await audyt('ocen', 'okresy', 'spelnione', '--dowod', 'Rejestr.', '--role', 'IOD');
    const good = read();
    const cases: [string, string, RegExp][] = [
      [
        'state',
        good.replace(
          '5 lat od końca roku, w którym złożono',
          '50 lat od końca roku, w którym złożono',
        ),
        /zmieniony ręcznie/,
      ],
      [
        'reference',
        good.replace(/okresy: [0-9a-f]{12}/, 'okresy: abcdefabcdef'),
        /którego w pliku nie ma/,
      ],
      [
        'no reference',
        good.replace(/\n {6}okresy: [0-9a-f]{12}/, ''),
        /nie mówi, na jakim stanie faktów/,
      ],
      [
        'point',
        good.replace('  okresy:\n    result', '  wymyslony:\n    result'),
        /nie ma punktu kontrolnego/,
      ],
      ['no evidence', good.replace(/\n {4}evidence: Rejestr\./, ''), /bez wskazanego dowodu/],
      ['not yaml', `${good}\n  : [`, /Nie można odczytać/],
      ['key', good.replace('version: 1', 'version: 1\nscore: 97'), /oczekiwanego formatu/],
    ];
    for (const [what, text, message] of cases) {
      expect(text, what).not.toBe(good);
      put(FILE, text);
      for (const command of [['sprawdz'], ['raport'], ['zakoncz', '--role', 'IOD']]) {
        const r = await audyt(...command);
        expect(r.code, `${what}: ${command[0] ?? ''}`).toBe(2);
        expect(r.err, what).toMatch(message);
      }
      expect(read(), what).toBe(text);
    }
  });
});

describe('two branches', () => {
  const git = (...args: string[]): { out: string; conflicts: number } => {
    try {
      return { out: execFileSync('git', args, { cwd: dir, encoding: 'utf8' }), conflicts: 0 };
    } catch (error) {
      const e = error as { stdout?: string; status?: number };
      return { out: e.stdout ?? '', conflicts: e.status ?? 1 };
    }
  };
  /** The file after a merge of two versions that grew from `base`. */
  const merge = (base: string, ours: string, theirs: string) => {
    put('base.yaml', base);
    put('ours.yaml', ours);
    put('theirs.yaml', theirs);
    return git('merge-file', '-p', 'ours.yaml', 'base.yaml', 'theirs.yaml');
  };

  it('that answered different points merge into an audit with both answers and no closing', async () => {
    await answerAll(['zgoda', 'domyslna-ochrona']);
    const base = read();
    await audyt('ocen', 'zgoda', 'spelnione', '--dowod', 'Zapis zgody.', '--role', 'IOD');
    await close('właściciel sklepu');
    const ours = read();
    put(FILE, base);
    await audyt('ocen', 'domyslna-ochrona', 'niespelnione', '--role', 'programista');
    const theirs = read();
    const merged = merge(base, ours, theirs);
    expect(merged.conflicts).toBe(0);
    put(FILE, merged.out);
    const check = await audyt('sprawdz', '--json');
    const state = JSON.parse(check.out) as {
      state: string;
      controls: { id: string; result: string | null }[];
    };
    expect(state.controls.find((c) => c.id === 'zgoda')?.result).toBe('spelnione');
    expect(state.controls.find((c) => c.id === 'domyslna-ochrona')?.result).toBe('niespelnione');
    // one branch closed an audit that the other branch was still changing
    expect(state.state).not.toBe('zakonczony');
    expect(check.code).not.toBe(0);
    const report = await audyt('raport');
    expect(report.out).not.toContain('Audyt zakończony');
    expect(report.out).toContain('Brakuje ustalenia i działania naprawczego');
  });

  it('that answered the same point differently are a conflict the program names', async () => {
    const base = '';
    await audyt('ocen', 'zgoda', 'spelnione', '--dowod', 'Zapis zgody.', '--role', 'IOD');
    const ours = read();
    rmSync(join(dir, FILE));
    await audyt('ocen', 'zgoda', 'niespelnione', '--role', 'programista');
    const theirs = read();
    const merged = merge(base, ours, theirs);
    expect(merged.conflicts).toBeGreaterThan(0);
    put(FILE, merged.out);
    for (const command of [['sprawdz'], ['raport'], ['zakoncz', '--role', 'IOD'], ['punkty']]) {
      const r = await audyt(...command);
      expect(r.code, command[0]).toBe(2);
      expect(r.err).toContain('znaczniki konfliktu');
    }
    // resolved carelessly, with both answers left in: the same point twice is no audit either
    const both = merged.out
      .replace(/^(<{7}|={7}|>{7}).*\n/gm, '')
      .replace(/\nversion: 1\ncontrols:\n(?=[\s\S]*version: 1)/, '\n');
    put(FILE, both);
    expect((await audyt('sprawdz')).code).toBe(2);
  });
});

describe('the guide', () => {
  const guide = (typed: string[], ...argv: string[]) =>
    run(['audyt', ...argv, '--date', DAY], typed);

  it('in a pipe prints the state and the next command and asks nothing', async () => {
    const r = await audyt();
    expect(r.code).toBe(0);
    expect(r.out).toContain('nie rozpoczęto');
    expect(r.out).toContain('następny krok: stonekeep audyt punkt podstawa-prawna');
    expect(existsSync(join(dir, FILE))).toBe(false);
  });

  it('Enter answers no point, states no deadline and accepts nothing', async () => {
    // role, area 3 (the register), then Enter and nonsense at the result of the first point
    const r = await guide(['IOD', '3', '', '', 'może', 'k']);
    expect(r.code).toBe(0);
    expect(r.out).toContain('Enter to nie odpowiedź');
    expect(r.out).toContain('Nie rozumiem „może”');
    expect(existsSync(join(dir, FILE))).toBe(false);

    // "not fulfilled", then Enter at every question of the finding
    const second = await guide([
      'IOD',
      '3',
      'n',
      '',
      'Rejestr ma pozycje TODO.',
      '',
      'Uzupełnić rejestr.',
      '',
      'kierownik sklepu',
      '',
      '2020-01-01',
      '2027-02-01',
      'k',
    ]);
    expect(second.code).toBe(0);
    const file = read();
    expect(file).toContain('rejestr-czynnosci:\n    result: niespelnione');
    expect(file).toMatch(/rejestr-czynnosci-1:[\s\S]*owner: kierownik sklepu\n\s+due: 2027-02-01/);
    expect(second.out).toContain('Ten dzień już był');

    // the action is late: Enter does not say "done"
    const late = await run(
      ['audyt', '--date', '2027-03-01', '--role', 'IOD'],
      ['3', 'p', 'p', '', '', 'k'],
    );
    expect(late.asked.join('\n')).toContain('Czy działanie zostało wykonane? [tak/nie]');
    expect(read()).toBe(file);
  });

  it('says how many questions wait, lets a person take one area and go on later', async () => {
    const first = await guide(['IOD', '6', 's', 'Okresy w rejestrze, każdy z powodem.']);
    // Ctrl+C at the second point: the first answer is on the disk
    expect(first.code).toBe(5);
    expect(first.err).toContain('Odpowiedzi podane do tej chwili są zapisane');
    expect(first.out).toContain('Punktów do zrobienia: 2.');
    expect(first.out).toContain('najwyżej 6 pytań');
    expect(read()).toContain('okresy:\n    result: spelnione');
    const second = await guide(['IOD', '6', 'x', 'Nie mamy danych po okresie.', 'k']);
    expect(second.out).toContain('Punktów do zrobienia: 1.');
    expect(second.out).not.toContain('okresy: Czy dla każdej czynności');
    expect(read()).toContain('usuwanie-po-okresie:\n    result: nie-dotyczy');
  });

  it('a clean pass of one area asks two questions a point, then stops without closing', async () => {
    const typed = [
      'IOD',
      '10',
      's',
      'Notatka z analizy.',
      's',
      'Stopka sklepu.',
      's',
      'Opis pozycji inspektora.',
    ];
    const r = await guide([...typed]);
    expect(r.code).toBe(0);
    // role, area and two for each of the three points; the audit is not complete, so nothing more
    expect(r.asked).toHaveLength(typed.length);
    expect(r.out).toContain('Zostało:');
    expect(read()).not.toContain('closed:');
  });

  it('after a change asks whether the answer still holds, and "not applicable" again in full', async () => {
    await audyt(
      'ocen',
      'umowy-powierzenia',
      'spelnione',
      '--dowod',
      'Umowy w folderze.',
      '--role',
      'IOD',
    );
    await audyt(
      'ocen',
      'wybor-przetwarzajacych',
      'nie-dotyczy',
      '--reason',
      'Brak dostawców.',
      '--role',
      'IOD',
    );
    put(
      'stonekeep.ropa.yaml',
      read('stonekeep.ropa.yaml').replace('recipients: []', 'recipients: [Platforma mailingowa]'),
    );
    const r = await guide(['IOD', '4', 's', 'Ankieta platformy mailingowej.', '', 'tak', 'k']);
    expect(r.out).toContain('Wynik „nie dotyczy” po zmianie podaje się od nowa');
    expect(r.asked.join('\n')).toContain('Czy dotychczasowa odpowiedź nadal jest prawdziwa?');
    expect(r.out).toContain('! Odbiorcy danych: doszło „newsletter: Platforma mailingowa”');
    expect((await audyt('sprawdz', '--tylko-zmiany')).code).toBe(0);
    expect(read()).toContain('wybor-przetwarzajacych:\n    result: spelnione');
  });
});
