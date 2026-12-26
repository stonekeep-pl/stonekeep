/**
 * `stonekeep audyt`: what must hold and what must be refused. An audit is never finished with a missing
 * or an old answer, a hand cannot make it finished, a fact never answers a point, Enter answers nothing,
 * and two branches that were merged either agree or are told apart.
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
  it('has 48 points, each with a provision, a reason and what counts as evidence', () => {
    // 39 of the first list and nine more: Polish acts, a child's consent, joint controllers, a representative
    expect(ids.length).toBe(48);
    expect(new Set(ids).size).toBe(ids.length);
    for (const c of audit.CONTROLS) {
      expect(c.question, c.id).toMatch(/\?$/);
      expect(c.legal, c.id).toMatch(/art\. \d+/);
      expect(c.why.length, c.id).toBeGreaterThan(40);
      expect(c.evidence.length, c.id).toBeGreaterThan(20);
      // a good practice says in its source that it is none of the duties
      if (c.kind === 'dobra-praktyka') expect(c.legal, c.id).toMatch(/^pomaga/);
      // a duty of a Polish act names the act, and no point of the program calls itself the firm's own
      if (c.kind === 'obowiazek-pl')
        expect(c.legal, c.id).toMatch(
          /ustawy z 10 maja 2018 r\.|Prawa komunikacji elektronicznej|Kodeksu pracy/,
        );
      else if (c.kind === 'obowiazek') expect(c.legal, c.id).toMatch(/RODO$/);
      expect(c.kind, c.id).not.toBe('wlasny');
      for (const text of [c.question, c.why, c.evidence, c.legal])
        expect(text, c.id).not.toMatch(/[—–]/);
    }
    for (const area of audit.AREAS.filter((x) => x.id !== 'wlasne'))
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
      '--waga',
      'srednia',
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
      (
        await audyt(
          'ustalenie',
          'okresy',
          'Coś.',
          '--waga',
          'mala',
          '--dzialanie',
          'Coś.',
          '--role',
          'IOD',
        )
      ).code,
    ).toBe(2);
    expect(
      (
        await audyt(
          'ustalenie',
          'okresy',
          'Coś.',
          '--waga',
          'srednia',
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
      '--waga',
      'srednia',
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
        '\nclosed:\n  by: prezes\n  on: 2026-12-22\n  covers: 0123456789ab\n  results: {}\nstates:',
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
      '--waga',
      'srednia',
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
      'ogromna',
      's',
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

describe('the first screen of the report', () => {
  const finding = (control: string, weight: string, due: string, ...more: string[]) =>
    audyt(
      'ustalenie',
      control,
      `Brak w punkcie ${control}.`,
      '--waga',
      weight,
      '--dzialanie',
      `Naprawić ${control}.`,
      '--odpowiada',
      'programista',
      '--termin',
      due,
      '--role',
      'IOD',
      ...more,
    );

  it('says what is open with every count, and names the points that are not fulfilled by their question', async () => {
    await answerAll(['okresy', 'zgoda'], 'audytor');
    await audyt('ocen', 'okresy', 'niespelnione', '--role', 'audytor');
    await audyt('ocen', 'zgoda', 'czesciowo', '--dowod', 'Zapis dnia zgody.', '--role', 'audytor');
    await finding('okresy', 'duza', '2027-02-01');
    await finding('zgoda', 'mala', '2027-02-01');
    expect((await close()).code).toBe(0);
    const md = (await audyt('raport')).out;
    expect(md).toContain(
      '**Co jest otwarte:** punkty bez odpowiedzi: 0; odpowiedzi do ponownego przejrzenia: 0; działania naprawcze w toku: 2, po terminie: 0',
    );
    expect(md).not.toMatch(/Co jest otwarte:\*\* nic/);
    const okresy = audit.controlById('okresy')?.question ?? '?';
    const zgoda = audit.controlById('zgoda')?.question ?? '?';
    expect(md).toContain(`- **Punkty z wynikiem „niespełnione”:**\n  - ${okresy} (okresy)`);
    expect(md).toContain(`- **Punkty z wynikiem „częściowo”:**\n  - ${zgoda} (zgoda)`);
    // the finding names its point by the question; the code name comes after it
    expect(md).toContain(`| ${okresy} (\`okresy-1\`) | duża |`);
    const html = (await audyt('raport', '--format', 'html')).out;
    expect(html).toContain(`${okresy} <span class="id">okresy-1</span>`);
    // a command in a program text is set as code, not printed with its backticks
    expect(html).not.toContain('&#96;');
    expect(html).toContain('<span class="kod">stonekeep ropa przetwarzajacy --init</span>');
    // one way of writing a day on the page
    expect(html.replace(/<style>[\s\S]*?<\/style>/, '')).not.toMatch(/\d{4}-\d{2}-\d{2}/);
  });

  it('a late action is in the headline of a finished audit, in every output', async () => {
    await answerAll(['okresy'], 'audytor');
    await audyt('ocen', 'okresy', 'niespelnione', '--role', 'audytor');
    await finding('okresy', 'srednia', '2027-01-10');
    await close();
    expect((await on('2027-01-10', 'raport')).out).toContain('**Audyt zakończony.**');
    const md = (await on('2027-01-11', 'raport')).out;
    expect(md).toContain('**Audyt zakończony, ale 1 działanie naprawcze jest po terminie.**');
    expect(md).not.toContain('**Audyt zakończony.**');
    expect(md).toContain(
      '- **Po terminie:** 1 działanie naprawcze jest po terminie\n  - Naprawić okresy.',
    );
    const html = (await on('2027-01-11', 'raport', '--format', 'html')).out;
    expect(html).toMatch(
      /class="state to_complete"[^>]*>.*?<span class="w">Audyt zakończony, ale 1 działanie/s,
    );
    const check = await on('2027-01-11', 'sprawdz');
    expect(check.code).toBe(1);
    expect(check.out).toContain('zakończony, ale 1 działanie naprawcze jest po terminie');
    expect((await on('2027-01-11')).out).toContain('zakończony, ale 1 działanie');
    expect(audit.lateWords(2)).toBe('2 działania naprawcze są po terminie');
    expect(audit.lateWords(5)).toBe('5 działań naprawczych jest po terminie');
    expect(audit.lateWords(12)).toBe('12 działań naprawczych jest po terminie');
    expect(audit.lateWords(22)).toBe('22 działania naprawcze są po terminie');
  });

  it('the weight of a finding is a word of a person: no default, and it orders the findings after lateness', async () => {
    await audyt('ocen', 'okresy', 'niespelnione', '--role', 'IOD');
    const bare = await audyt(
      'ustalenie',
      'okresy',
      'Brak.',
      '--dzialanie',
      'Naprawić.',
      '--odpowiada',
      'IOD',
      '--termin',
      '2027-02-01',
      '--role',
      'IOD',
    );
    expect(bare.code).toBe(2);
    expect(bare.err).toContain('Waga ustalenia (--waga)');
    for (const wrong of ['1', 'wysoka', 'krytyczne', ''])
      expect((await finding('okresy', wrong, '2027-02-01')).code, wrong).toBe(2);
    expect(existsSync(join(dir, FILE))).toBe(true);
    expect(read()).not.toContain('findings:');
    await audyt('ocen', 'zgoda', 'niespelnione', '--role', 'IOD');
    await audyt('ocen', 'cookies', 'niespelnione', '--role', 'IOD');
    await audyt('ocen', 'polityki', 'niespelnione', '--role', 'IOD');
    await finding('okresy', 'mala', '2027-01-05'); // will be late
    await finding('zgoda', 'srednia', '2027-03-01');
    await finding('cookies', 'duza', '2027-06-01');
    await finding('polityki', 'duza', '2027-04-01');
    const md = (await on('2027-01-20', 'raport')).out;
    const order = [...md.matchAll(/\(`([a-z-]+-1)`\) \| (duża|średnia|mała) \|/g)].map((m) => m[1]);
    expect(order).toEqual(['okresy-1', 'polityki-1', 'cookies-1', 'zgoda-1']);
    // a weight changed by hand after the closing would show; here it only has to be one of the three words
    put(FILE, read().replace('severity: mala', 'severity: 3'));
    expect((await audyt('sprawdz')).code).toBe(2);
  });
});

describe('who judges whom', () => {
  it('the officer who answers a point about the officer is named in the report, with the provision', async () => {
    const own = await audyt(
      'ocen',
      'iod-pozycja',
      'spelnione',
      '--dowod',
      'Opis pozycji.',
      '--role',
      'IOD',
    );
    expect(own.code).toBe(0);
    expect(own.err).toContain('art. 38 ust. 6 RODO');
    const other = await audyt(
      'ocen',
      'okresy',
      'spelnione',
      '--dowod',
      'Rejestr.',
      '--role',
      'IOD',
    );
    expect(other.err).not.toContain('art. 38 ust. 6');
    const md = (await audyt('raport')).out;
    expect(md).toContain(
      'Punkty o inspektorze ochrony danych ocenił sam inspektor (IOD): iod-pozycja.',
    );
    expect(md).toContain('Te punkty powinna ocenić inna rola.');
    expect((await audyt('sprawdz')).out).toContain('uwaga: iod-pozycja: punkt o inspektorze');
    // the owner answers it instead: the remark is gone
    await audyt(
      'ocen',
      'iod-pozycja',
      'spelnione',
      '--dowod',
      'Opis pozycji.',
      '--role',
      'właściciel sklepu',
    );
    expect((await audyt('raport')).out).not.toContain('ocenił sam inspektor');
  });

  it('reads the officer from the words of the role, and nobody else', () => {
    for (const role of [
      'IOD',
      'iod',
      'zastępca IOD',
      'Inspektor ochrony danych',
      'inspektorka ochrony danych',
      'DPO',
    ])
      expect(audit.isOfficerRole(role), role).toBe(true);
    for (const role of [
      'właściciel sklepu',
      'audytor',
      'periodyk',
      'inspektor BHP',
      'kierownik działu IODyny',
    ])
      expect(audit.isOfficerRole(role), role).toBe(false);
    const about = audit.CONTROLS.filter((c) => c.aboutOfficer === true).map((c) => c.id);
    expect(about).toEqual([
      'iod-wyznaczenie',
      'iod-kontakt',
      'iod-pozycja',
      'iod-zawiadomienie-uodo',
      'iod-dane-na-stronie',
    ]);
  });

  it('the guide warns before the officer answers such a point and lets the person skip it', async () => {
    const r = await run(['audyt', '--date', DAY], ['IOD', '10', 'p', 'k']);
    expect(r.out).toContain('to punkt o inspektorze ochrony danych, a twoja rola to inspektor');
    expect(existsSync(join(dir, FILE))).toBe(false);
  });
});

describe('points of the firm', () => {
  const own = (name: string, ...more: string[]) =>
    audyt(
      'wlasny',
      name,
      'Czy kopie papierowe są w zamkniętej szafie?',
      '--dlaczego',
      'Wymaga tego umowa z klientem.',
      '--zrodlo',
      'umowa z klientem, załącznik o bezpieczeństwie',
      '--role',
      'IOD',
      ...more,
    );

  it("are added with a question, a reason and a source, and are marked as the firm's own", async () => {
    expect(
      (
        await audyt(
          'wlasny',
          'x',
          'Bez znaku zapytania',
          '--dlaczego',
          'Bo tak.',
          '--zrodlo',
          'decyzja',
          '--role',
          'IOD',
        )
      ).code,
    ).toBe(2);
    expect(
      (await audyt('wlasny', 'kopie', 'Czy tak?', '--zrodlo', 'decyzja', '--role', 'IOD')).code,
    ).toBe(2);
    expect(
      (await audyt('wlasny', 'kopie', 'Czy tak?', '--dlaczego', 'Bo tak.', '--role', 'IOD')).code,
    ).toBe(2);
    expect(
      (
        await audyt(
          'wlasny',
          'Kopie Papierowe',
          'Czy tak?',
          '--dlaczego',
          'Bo tak.',
          '--zrodlo',
          'decyzja',
          '--role',
          'IOD',
        )
      ).code,
    ).toBe(2);
    expect(
      (await audyt('wlasny', 'kopie', 'Czy tak?', '--dlaczego', 'Bo tak.', '--zrodlo', 'decyzja'))
        .code,
    ).toBe(2);
    expect(existsSync(join(dir, FILE))).toBe(false);
    expect(await own('kopie-papierowe')).toMatchObject({ code: 0 });
    expect((await own('kopie-papierowe')).code).toBe(2);
    const list = await audyt('punkty', 'wlasne');
    expect(list.out).toContain(
      '[?] wlasny-kopie-papierowe: Czy kopie papierowe są w zamkniętej szafie?',
    );
    expect(list.out).toContain(
      'umowa z klientem, załącznik o bezpieczeństwie (punkt własny firmy, nie z listy programu)',
    );
    const point = await audyt('punkt', 'wlasny-kopie-papierowe');
    expect(point.out).toContain('Program nie ma do tego punktu żadnych faktów z projektu');
    // a point that carries the name of a point of the program cannot be written in by hand either
    put(FILE, read().replace('wlasny-kopie-papierowe:', 'okresy:'));
    expect((await audyt('sprawdz')).code).toBe(2);
  });

  it('follow the same rules: no closing without an answer, a finding for a bad result, a change by hand shows', async () => {
    await answerAll();
    await own('kopie-papierowe');
    const early = await close();
    expect(early.code).toBe(4);
    expect(early.err).toContain('punkty bez odpowiedzi (1): wlasny-kopie-papierowe');
    expect((await audyt('ocen', 'wlasny-kopie-papierowe', 'spelnione', '--role', 'IOD')).code).toBe(
      2,
    );
    await audyt(
      'ocen',
      'wlasny-kopie-papierowe',
      'czesciowo',
      '--dowod',
      'Szafa jest, klucza nikt nie pilnuje.',
      '--role',
      'IOD',
    );
    expect((await close()).err).toContain(
      'bez ustalenia i działania naprawczego (1): wlasny-kopie-papierowe',
    );
    expect(
      (
        await audyt(
          'ustalenie',
          'wlasny-kopie-papierowe',
          'Klucz leży w szufladzie.',
          '--waga',
          'srednia',
          '--dzialanie',
          'Wyznaczyć osobę.',
          '--odpowiada',
          'kierownik',
          '--termin',
          '2027-02-01',
          '--role',
          'IOD',
        )
      ).code,
    ).toBe(0);
    expect((await close()).code).toBe(0);
    const md = (await audyt('raport')).out;
    expect(md).toContain('### Punkty własne firmy');
    expect(md).toContain('49, w tym własnych 1');
    // an answered point stays in the audit
    const gone = await audyt('wlasny', 'kopie-papierowe', '--usun', '--role', 'IOD');
    expect(gone.code).toBe(2);
    expect(gone.err).toContain('należy do audytu');
    // the question changed in an editor after the closing
    put(
      FILE,
      read().replace(
        'Czy kopie papierowe są w zamkniętej szafie?',
        'Czy kopie papierowe istnieją?',
      ),
    );
    const check = await audyt('sprawdz');
    expect(check.code).toBe(1);
    expect(check.out).toContain('Po zakończeniu audytu zmieniono odpowiedzi albo ustalenia');
  });

  it('a point nobody answered can be taken away again; a new point un-finishes a finished audit', async () => {
    await answerAll();
    await close();
    const added = await own('kopie-papierowe');
    expect(added.err).toContain('audyt nie jest już zakończony');
    expect((await audyt('sprawdz')).code).not.toBe(0);
    expect((await audyt('raport')).out).not.toContain('Audyt zakończony');
    expect((await audyt('wlasny', 'kopie-papierowe', '--usun', '--role', 'IOD')).code).toBe(0);
    expect((await audyt('wlasny', 'kopie-papierowe', '--usun', '--role', 'IOD')).code).toBe(2);
    expect((await audyt('sprawdz')).code).toBe(0);
  });
});

describe('the audit before this one', () => {
  it('a closing keeps the results; the next closing on a later day says what is better, worse and new', async () => {
    await answerAll(['okresy', 'zgoda', 'cookies']);
    await audyt('ocen', 'okresy', 'niespelnione', '--role', 'IOD');
    await audyt('ocen', 'zgoda', 'spelnione', '--dowod', 'Zapis zgody.', '--role', 'IOD');
    await audyt('ocen', 'cookies', 'nie-dotyczy', '--reason', 'Tylko konieczne.', '--role', 'IOD');
    await audyt(
      'ustalenie',
      'okresy',
      'Brak okresu.',
      '--waga',
      'duza',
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
    const first = (await audyt('raport')).out;
    expect(first).toContain('nie ma wcześniejszego zakończenia');
    expect(first).not.toContain('## Porównanie z poprzednim zakończeniem');
    expect(read()).toMatch(/closed:\n(?:.*\n)*?\s+results:\n\s+podstawa-prawna: spelnione/);
    // closing again on the same day is the same audit: nothing to compare with
    await close();
    expect(read()).not.toContain('previous:');

    const D2 = '2027-01-20';
    await on(
      D2,
      'wykonano',
      'okresy-1',
      '--dowod',
      'Okres jest w rejestrze.',
      '--role',
      'właściciel sklepu',
    );
    await on(
      D2,
      'ocen',
      'okresy',
      'spelnione',
      '--dowod',
      'Rejestr, każda czynność.',
      '--role',
      'IOD',
    );
    await on(
      D2,
      'ocen',
      'zgoda',
      'czesciowo',
      '--dowod',
      'Zapis bez wersji treści.',
      '--role',
      'IOD',
    );
    await on(
      D2,
      'ustalenie',
      'zgoda',
      'Brak wersji.',
      '--waga',
      'mala',
      '--dzialanie',
      'Dodać.',
      '--odpowiada',
      'programista',
      '--termin',
      '2027-09-01',
      '--role',
      'IOD',
    );
    await on(D2, 'ocen', 'cookies', 'spelnione', '--dowod', 'Baner zgody.', '--role', 'IOD');
    await on(
      D2,
      'wlasny',
      'kopie',
      'Czy kopie są w szafie?',
      '--dlaczego',
      'Umowa.',
      '--zrodlo',
      'umowa z klientem',
      '--role',
      'IOD',
    );
    await on(D2, 'ocen', 'wlasny-kopie', 'spelnione', '--dowod', 'Szafa.', '--role', 'IOD');
    // before the new closing the comparison is with the last closing
    const open = (await on(D2, 'raport')).out;
    expect(open).toContain(
      'z dnia 2026-12-22: lepiej 1, gorzej 1, nowe 1, zmiana zakresu 1, bez zmian 45',
    );
    expect(await on(D2, 'zakoncz', '--role', 'właściciel sklepu')).toMatchObject({ code: 0 });
    const md = (await on(D2, 'raport')).out;
    expect(md).toContain('## Porównanie z poprzednim zakończeniem');
    expect(md).toMatch(/\*\*Lepiej:\*\*\n\n- [^\n]*\(okresy\): z „niespełnione” na „spełnione”/);
    expect(md).toMatch(/\*\*Gorzej:\*\*\n\n- [^\n]*\(zgoda\): z „spełnione” na „częściowo”/);
    expect(md).toMatch(
      /\*\*Nowe punkty albo pierwsza odpowiedź:\*\*\n\n- Czy kopie są w szafie\? \(wlasny-kopie\): „spełnione”/,
    );
    expect(md).toMatch(
      /\*\*Zmiana zakresu[^\n]*\n\n- [^\n]*\(cookies\): z „nie dotyczy” na „spełnione”/,
    );
    expect(md).toContain('Bez zmiany wyniku: 45.');
    const json = JSON.parse((await on(D2, 'sprawdz', '--json')).out) as {
      comparison: { base: { on: string }; better: string[]; worse: string[]; new: string[] };
    };
    expect(json.comparison).toMatchObject({
      base: { on: DAY },
      better: ['okresy'],
      worse: ['zgoda'],
      new: ['wlasny-kopie'],
    });
    // only results are kept of the earlier audit: no evidence, no note
    const previous = read().slice(read().indexOf('\nprevious:'), read().indexOf('\nstates:'));
    expect(previous).toContain('okresy: niespelnione');
    expect(previous).not.toMatch(/evidence|note|Dowód dla/);
    // the earlier results changed by hand: the closing no longer fits the file
    put(FILE, read().replace(/(previous:\n(?:.*\n)*?\s+okresy: )niespelnione/, '$1spelnione'));
    const check = await on(D2, 'sprawdz');
    expect(check.code).toBe(1);
    expect((await on(D2, 'raport')).out).not.toContain('**Audyt zakończony.**');
  });

  it('the results kept by a closing cannot be edited to look better while the closing still counts', async () => {
    await answerAll(['okresy']);
    await audyt('ocen', 'okresy', 'niespelnione', '--role', 'IOD');
    await audyt(
      'ustalenie',
      'okresy',
      'Brak.',
      '--waga',
      'duza',
      '--dzialanie',
      'Ustalić.',
      '--odpowiada',
      'IOD',
      '--termin',
      '2027-02-01',
      '--role',
      'IOD',
    );
    await close();
    put(FILE, read().replace(/(closed:\n(?:.*\n)*?\s+okresy: )niespelnione/, '$1spelnione'));
    expect((await audyt('sprawdz')).code).toBe(1);
    expect((await audyt('raport')).out).not.toContain('**Audyt zakończony.**');
  });
});

describe('facts that come only with an option, from real files', () => {
  it('--drogi takes the report that `stonekeep flows --format json` wrote', async () => {
    mkdirSync(join(dir, 'src'));
    writeFileSync(
      join(dir, 'src/zamowienia.js'),
      'export function h(req, res) { console.log(req.body.email); }\n',
    );
    writeFileSync(
      join(dir, 'stonekeep.config.json'),
      JSON.stringify({ datamap: 'stonekeep-datamap.json', flows: {} }),
    );
    const flows = await run(['flows', '.', '--format', 'json']);
    expect(flows.err).toBe('');
    expect(JSON.parse(flows.out)).toMatchObject({ kind: 'possible_paths' });
    writeFileSync(join(dir, 'drogi.json'), flows.out);
    const without = await audyt('punkt', 'srodki-bezpieczenstwa');
    expect(without.out).toContain(
      'Możliwe drogi danych w kodzie: NIE SPRAWDZONO, nie podano raportu dróg danych',
    );
    const point = await audyt('punkt', 'srodki-bezpieczenstwa', '--drogi', 'drogi.json');
    expect(point.out).not.toContain('Możliwe drogi danych w kodzie: NIE SPRAWDZONO');
    expect(point.out).toMatch(
      /Fakt: Możliwe drogi danych w kodzie \(\d+\):\n {4}- request\.email -> application_log: console {2}\[src\/zamowienia\.js:1\]/,
    );
    // answered with the report; a later run without it makes nothing old and says that it did not compare
    expect(
      (
        await audyt(
          'ocen',
          'srodki-bezpieczenstwa',
          'spelnione',
          '--dowod',
          'Przegląd logów.',
          '--role',
          'IOD',
          '--drogi',
          'drogi.json',
        )
      ).code,
    ).toBe(0);
    const blind = await audyt('sprawdz', '--tylko-zmiany');
    expect(blind.code).toBe(0);
    expect(blind.out).toContain('srodki-bezpieczenstwa');
    expect(blind.out).toContain('nie porównano');
    // not a report of flows, and a file that is not there
    writeFileSync(join(dir, 'inne.json'), JSON.stringify({ version: 1, fields: [] }));
    expect((await audyt('sprawdz', '--drogi', 'inne.json')).code).toBe(2);
    expect((await audyt('sprawdz', '--drogi', 'brak.json')).code).toBe(2);
  });

  it('--reguly takes the rules file of the Polish guide to retention', async () => {
    const doc = readFileSync(
      fileURLToPath(new URL('../../docs/przechowywanie.md', import.meta.url)),
      'utf8',
    ).replace(/\r\n/g, '\n');
    const rules = /```yaml\n([\s\S]*?)```/.exec(doc)?.[1] ?? '';
    expect(rules).toContain('rules:');
    writeFileSync(join(dir, 'reguly.yaml'), rules);
    const point = await audyt('punkt', 'okresy', '--reguly', 'reguly.yaml');
    expect(point.code).toBe(0);
    expect(point.out).toMatch(/Fakt: Reguły przechowywania \(\d+\):/);
    expect(point.out).toMatch(/\[reguly\.yaml:\d+\]/);
    expect((await audyt('punkt', 'okresy')).out).toContain('Reguły przechowywania: NIE SPRAWDZONO');
    writeFileSync(join(dir, 'zle.yaml'), 'rules: [{ id: 1 }]\n');
    const bad = await audyt('punkt', 'okresy', '--reguly', 'zle.yaml');
    expect(bad.code).toBe(2);
    expect(bad.err).toContain('ma błędy');
  });
});
