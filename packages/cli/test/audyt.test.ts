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

it('the list of areas takes no "tak" for the first one', async () => {
  const r = await run(['audyt', '--date', DAY], ['IOD', 'tak', 't', 'nie', 'k']);
  expect(r.code).toBe(0);
  expect(r.out.match(/Wpisz numer z listy\./g)).toHaveLength(3);
  expect(existsSync(join(dir, FILE))).toBe(false);
});

describe('the catalogue', () => {
  it('has 58 points, each with a provision, a reason and what counts as evidence', () => {
    // 48 of the second round; two about the officer's contact became one with the third; ten came:
    // the firm as a processor, purpose limitation, bundled consent, objection, prior consultation,
    // production data in tests
    // and two of the processor's side: people bound to confidentiality, letting the client audit
    expect(ids.length).toBe(58);
    expect(ids).not.toContain('iod-zawiadomienie-uodo');
    expect(ids).not.toContain('iod-dane-na-stronie');
    // one point of scope at most in an area, and it comes first
    for (const area of audit.AREAS) {
      const points = audit.CONTROLS.filter((c) => c.area === area.id);
      const gates = points.filter((c) => c.gate === true);
      expect(gates.length, area.id).toBeLessThanOrEqual(1);
      if (gates[0] !== undefined) expect(points[0], area.id).toBe(gates[0]);
    }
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
    expect((await audyt('ocen', 'okresy', 'spelnione', '--dowod', 'Rejestr czynności.')).code).toBe(
      2,
    );
    expect(
      (await audyt('ocen', 'okresy', 'dobrze', '--dowod', 'Rejestr czynności.', '--role', 'IOD'))
        .code,
    ).toBe(2);
    const bare = await audyt('ocen', 'okresy', 'spelnione', '--role', 'IOD');
    expect(bare.code).toBe(2);
    expect(bare.err).toContain('dowód');
    expect((await audyt('ocen', 'okresy', 'czesciowo', '--role', 'IOD')).code).toBe(2);
    const na = await audyt('ocen', 'decyzje-automatyczne', 'nie-dotyczy', '--role', 'IOD');
    expect(na.code).toBe(2);
    expect(na.err).toContain('uzasadnienie');
    expect(
      (
        await audyt(
          'ocen',
          'nie-ma-takiego',
          'spelnione',
          '--dowod',
          'Rejestr czynności.',
          '--role',
          'IOD',
        )
      ).code,
    ).toBe(2);
    // a name with an address is no role, and an address is no evidence text for the repository
    expect(
      (
        await audyt(
          'ocen',
          'okresy',
          'spelnione',
          '--dowod',
          'Rejestr czynności.',
          '--role',
          'jan@sklep.example',
        )
      ).code,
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
    // a point without facts that come only with an option
    const found = await audyt('punkt', 'klauzula');
    expect(found.out).toContain('program nic nie znalazł w stonekeep.ropa.yaml');
    expect(found.out).not.toContain('NIE SPRAWDZONO');
    rmSync(join(dir, 'stonekeep.ropa.yaml'));
    const blind = await audyt('punkt', 'klauzula');
    expect(blind.out).toContain('NIE SPRAWDZONO, nie ma rejestru czynności');
    expect(blind.out).not.toContain('nic nie znalazł');
    const answered = await audyt(
      'ocen',
      'klauzula',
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
        'Dowód w folderze umów.',
        '--reason',
        'Powód tej odpowiedzi.',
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
          'Coś do zrobienia.',
          '--waga',
          'mala',
          '--dzialanie',
          'Coś do zrobienia.',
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
          'Coś do zrobienia.',
          '--waga',
          'srednia',
          '--dzialanie',
          'Coś do zrobienia.',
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
    expect((await audyt('raport')).out).not.toContain('Przegląd zakończony');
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
    const report = (await audyt('raport')).out;
    // the headline is a day and what is still being done, with the sentence that it is no certificate
    expect(report).toContain(
      '**Przegląd zakończony 2026-12-22, niespełnione: 0, działania w toku: 1.** To własny przegląd firmy, nie certyfikat i nie poświadczenie zgodności z przepisami.',
    );
    expect(report).not.toContain('Audyt zakończony');
    const html = (await audyt('raport', '--format', 'html')).out;
    // no frame and no mark around a finished review
    expect(html).toContain('<div class="fin"');
    expect(html).not.toContain('class="state');
    expect(html).toContain('To własny przegląd firmy, nie certyfikat');
    // a review can be finished with points that are not met: the headline counts them
    expect(audit.finishedWord('2026-12-22', 15, 30, 0)).toBe(
      'Przegląd zakończony 2026-12-22, niespełnione: 15, działania w toku: 30',
    );
    expect(audit.finishedWord('2026-12-22', 2, 3, 1)).toBe(
      'Przegląd zakończony 2026-12-22, ale 1 działanie naprawcze jest po terminie; niespełnione: 2, działania w toku: 3',
    );
  });

  it('is closed by the role that decides for the controller, as the record names it', async () => {
    await answerAll();
    // the officer advises; the record of the example names the owner of the shop
    const officer = await close('IOD');
    expect(officer.code).toBe(2);
    expect(officer.err).toContain(
      '„właściciel sklepu” (stonekeep.ropa.yaml, controller.decisionRole)',
    );
    expect(officer.err).toContain('art. 39 ust. 1 lit. b');
    expect((await close('audytor')).code).toBe(2);
    expect(read()).not.toContain('closed:');
    // the same role however it is spelled
    expect((await close('Właściciel  Sklepu')).code).toBe(0);
    // a record that names nobody: nobody closes, and the message says how to name the role
    put(
      'stonekeep.ropa.yaml',
      read('stonekeep.ropa.yaml').replace(/\n\s+decisionRole: .*\n/, '\n'),
    );
    const nobody = await close();
    expect(nobody.code).toBe(2);
    expect(nobody.err).toContain('stonekeep dpia decyduje');
    // a closing in the file by another role than the record names does not stand
    put(
      'stonekeep.ropa.yaml',
      read('stonekeep.ropa.yaml').replace(/(\ncontroller:\n)/, '$1  decisionRole: zarząd\n'),
    );
    const other = await audyt('sprawdz');
    expect(other.code).toBe(1);
    expect(other.out).toContain('w imieniu administratora decyduje „zarząd”');
  });

  it('says openly when one role assessed, wrote the findings and closed', async () => {
    await answerAll([], 'właściciel sklepu');
    const closed = await close();
    expect(closed.code).toBe(0);
    expect(closed.err).toContain('zapisała jedna rola (właściciel sklepu)');
    const report = await audyt('raport');
    expect(report.out).toContain('Wszystko zapisała jedna rola (właściciel sklepu)');
    expect(report.out).toContain('Nikt inny tego nie sprawdził.');
    // with a second role the sentence names who did what
    await audyt('potwierdz', 'okresy', '--role', 'IOD');
    await close();
    const two = await audyt('raport');
    expect(two.out).toContain(
      'Oceny punktów: właściciel sklepu, IOD. Zakończenie audytu: właściciel sklepu.',
    );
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
    expect(report.out).not.toContain('Przegląd zakończony');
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
    expect((await on('2027-03-01', 'raport')).out).not.toContain('Przegląd zakończony');
    // a new day cannot be set to get rid of the old one
    expect((await on('2027-03-01', 'przeglad', '--do', '2028-02-28', '--role', 'IOD')).code).toBe(
      2,
    );
    expect((await on('2027-03-01', 'zakoncz', '--role', 'właściciel sklepu')).code).toBe(4);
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
    expect(report.out).not.toContain('Przegląd zakończony');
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
      'Ustalić okres przechowywania.',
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
      expect(check.out, what).toContain('Po zakończeniu zmieniono odpowiedzi, ustalenia');
      expect((await audyt('raport')).out, what).not.toContain('Przegląd zakończony');
    }
    // the same acceptance through the command keeps the closing
    put(FILE, good);
    expect(
      (await audyt('wykonano', 'okresy-1', '--dowod', 'Okres w rejestrze.', '--role', 'IOD')).code,
    ).toBe(0);
    expect((await audyt('sprawdz')).code).toBe(0);
  });

  it('is refused when a state of facts, a reference to it or a point does not fit', async () => {
    await audyt('ocen', 'okresy', 'spelnione', '--dowod', 'Rejestr czynności.', '--role', 'IOD');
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
      [
        'no evidence',
        good.replace(/\n {4}evidence: Rejestr czynności\./, ''),
        /bez wskazanego dowodu/,
      ],
      ['not yaml', `${good}\n  : [`, /Nie można odczytać/],
      ['key', good.replace('version: 2', 'version: 2\nscore: 97'), /oczekiwanego formatu/],
    ];
    for (const [what, text, message] of cases) {
      expect(text, what).not.toBe(good);
      put(FILE, text);
      for (const command of [['sprawdz'], ['raport'], ['zakoncz', '--role', 'właściciel sklepu']]) {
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
    expect(report.out).not.toContain('Przegląd zakończony');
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
    for (const command of [
      ['sprawdz'],
      ['raport'],
      ['zakoncz', '--role', 'właściciel sklepu'],
      ['punkty'],
    ]) {
      const r = await audyt(...command);
      expect(r.code, command[0]).toBe(2);
      expect(r.err).toContain('znaczniki konfliktu');
    }
    // resolved carelessly, with both answers left in: the same point twice is no audit either
    const both = merged.out
      .replace(/^(<{7}|={7}|>{7}).*\n/gm, '')
      .replace(/\nversion: 2\ncontrols:\n(?=[\s\S]*version: 2)/, '\n');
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
      ['3', 'p', '', '', 'k'],
    );
    expect(late.asked.join('\n')).toContain('Czy działanie zostało wykonane? [tak/nie]');
    expect(read()).toBe(file);
  });

  it('says how many questions wait, lets a person take one area and go on later', async () => {
    const first = await guide(['IOD', 'retencja', 's', 'Okresy w rejestrze, każdy z powodem.']);
    // Ctrl+C at the second point: the first answer is on the disk
    expect(first.code).toBe(5);
    expect(first.err).toContain('Odpowiedzi podane do tej chwili są zapisane');
    expect(first.out).toContain('Punktów do zrobienia: 2.');
    // the length is said as it is: the least, and what every finding adds
    expect(first.out).toContain('Najmniej to 6 pytań');
    expect(first.out).toContain(
      'Każdy punkt z wynikiem „częściowo” albo „niespełnione” to pięć pytań więcej',
    );
    expect(first.out).toContain('byłoby ich około 11');
    expect(read()).toContain('okresy:\n    result: spelnione');
    const second = await guide(['IOD', 'retencja', 'x', 'Nie mamy danych po okresie.', 'k']);
    expect(second.out).toContain('Punktów do zrobienia: 1.');
    expect(second.out).not.toContain('okresy: Czy dla każdej czynności');
    expect(read()).toContain('usuwanie-po-okresie:\n    result: nie-dotyczy');
  });

  it('a clean pass of one area asks two questions a point, then stops without closing', async () => {
    const typed = [
      'IOD',
      'iod',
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
    expect((await on('2027-01-10', 'raport')).out).toContain(
      '**Przegląd zakończony 2026-12-22, niespełnione: 1, działania w toku: 1.**',
    );
    const md = (await on('2027-01-11', 'raport')).out;
    expect(md).toContain(
      '**Przegląd zakończony 2026-12-22, ale 1 działanie naprawcze jest po terminie; niespełnione: 1, działania w toku: 0.**',
    );
    expect(md).toContain(
      '- **Po terminie:** 1 działanie naprawcze jest po terminie\n  - Naprawić okresy.',
    );
    const html = (await on('2027-01-11', 'raport', '--format', 'html')).out;
    expect(html).toMatch(
      /class="state to_complete"[^>]*>.*?<span class="w">Przegląd zakończony [^<]*, ale 1 działanie/s,
    );
    expect(html).not.toContain('class="fin"');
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
      'Brak zapisu okresu.',
      '--dzialanie',
      'Naprawić ten brak.',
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
      'Rejestr czynności.',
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
      // the reading is the one of `stonekeep dpia` (stamps.ts): any spelling of a clear form
      'I.O.D.',
      'I O D',
      'IODO',
      'inspektor danych osobowych',
      'Data Protection Officer',
    ])
      expect(audit.isOfficerRole(role), role).toBe(true);
    // an inspector of another kind is not the officer, and the bare word is not known to be
    for (const role of [
      'właściciel sklepu',
      'audytor',
      'periodyk',
      'kierownik działu IODyny',
      'inspektor BHP',
      'kierownik i inspektor BHP',
      'inspektor',
    ])
      expect(audit.isOfficerRole(role), role).toBe(false);
    const about = audit.CONTROLS.filter((c) => c.aboutOfficer === true).map((c) => c.id);
    expect(about).toEqual(['iod-wyznaczenie', 'iod-kontakt', 'iod-pozycja']);
  });

  it('the guide warns before the officer answers such a point and lets the person skip it', async () => {
    const r = await run(['audyt', '--date', DAY], ['IOD', 'iod', 'p', 'k']);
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
          'Bo tak chce klient.',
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
      (
        await audyt(
          'wlasny',
          'kopie',
          'Czy tak?',
          '--dlaczego',
          'Bo tak chce klient.',
          '--role',
          'IOD',
        )
      ).code,
    ).toBe(2);
    expect(
      (
        await audyt(
          'wlasny',
          'Kopie Papierowe',
          'Czy tak?',
          '--dlaczego',
          'Bo tak chce klient.',
          '--zrodlo',
          'decyzja',
          '--role',
          'IOD',
        )
      ).code,
    ).toBe(2);
    expect(
      (
        await audyt(
          'wlasny',
          'kopie',
          'Czy tak?',
          '--dlaczego',
          'Bo tak chce klient.',
          '--zrodlo',
          'decyzja',
        )
      ).code,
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
    expect(md).toContain('59, w tym własnych 1');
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
    expect(check.out).toContain('Po zakończeniu zmieniono odpowiedzi, ustalenia');
  });

  it('a point nobody answered can be taken away again; a new point un-finishes a finished audit', async () => {
    await answerAll();
    await close();
    const added = await own('kopie-papierowe');
    expect(added.err).toContain('audyt nie jest już zakończony');
    expect((await audyt('sprawdz')).code).not.toBe(0);
    expect((await audyt('raport')).out).not.toContain('Przegląd zakończony');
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
      'Ustalić okres przechowywania.',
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
      'Dodać zapis okresu.',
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
      'Umowa z klientem.',
      '--zrodlo',
      'umowa z klientem',
      '--role',
      'IOD',
    );
    await on(
      D2,
      'ocen',
      'wlasny-kopie',
      'spelnione',
      '--dowod',
      'Szafa w biurze.',
      '--role',
      'IOD',
    );
    // before the new closing the comparison is with the last closing
    const open = (await on(D2, 'raport')).out;
    expect(open).toContain(
      'z dnia 2026-12-22: lepiej 1, gorzej 1, nowe 1, zmiana zakresu 1, bez zmian 55',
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
    expect(md).toContain('Bez zmiany wyniku: 55.');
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
    expect((await on(D2, 'raport')).out).not.toContain('**Przegląd zakończony');
  });

  it('the results kept by a closing cannot be edited to look better while the closing still counts', async () => {
    await answerAll(['okresy']);
    await audyt('ocen', 'okresy', 'niespelnione', '--role', 'IOD');
    await audyt(
      'ustalenie',
      'okresy',
      'Brak zapisu okresu.',
      '--waga',
      'duza',
      '--dzialanie',
      'Ustalić okres przechowywania.',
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
    expect((await audyt('raport')).out).not.toContain('**Przegląd zakończony');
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

// ---------------------------------------------------------------------------
// The third round: what an inspector got past the program, each case first as he did it

const finding = (control: string, ...more: string[]) =>
  audyt(
    'ustalenie',
    control,
    'Brak zapisu okresu.',
    '--waga',
    'srednia',
    '--dzialanie',
    'Ustalić okres przechowywania.',
    '--odpowiada',
    'programista',
    '--termin',
    '2027-02-01',
    '--role',
    'IOD',
    ...more,
  );

describe('the closing and the day of the next audit are part of the fingerprint', () => {
  it('a hand that changes who closed, when, or the day of the next audit un-finishes the audit', async () => {
    await answerAll();
    await close();
    // the day of the next audit set by the command keeps the closing
    expect((await audyt('przeglad', '--do', '2027-06-30', '--role', 'IOD')).code).toBe(0);
    expect((await audyt('sprawdz')).code).toBe(0);
    const good = read();
    const edits: [string, (text: string) => string][] = [
      ['closed.by', (t) => t.replace(/(closed:\n\s+by: )właściciel sklepu/, '$1Właściciel-sklepu')],
      ['closed.on', (t) => t.replace(/(closed:\n\s+by: .*\n\s+on: )2026-12-22/, '$12026-12-21')],
      ['review.until', (t) => t.replace('until: 2027-06-30', 'until: 2029-06-30')],
      ['review.by', (t) => t.replace(/(until: 2027-06-30\n\s+by: )IOD/, '$1zarząd')],
    ];
    for (const [what, edit] of edits) {
      const changed = edit(good);
      expect(changed, what).not.toBe(good);
      put(FILE, changed);
      const check = await audyt('sprawdz');
      expect(check.code, what).toBe(1);
      expect(check.out, what).toContain('Zakończenie wymaga potwierdzenia');
      expect((await audyt('raport')).out, what).not.toContain('Przegląd zakończony');
    }
  });
});

describe('days of entries', () => {
  it('an entry dated after the day of the command is said on writing and flagged in every later check', async () => {
    const future = await on(
      '2031-05-01',
      'ocen',
      'okresy',
      'spelnione',
      '--dowod',
      'Okresy w rejestrze.',
      '--role',
      'IOD',
    );
    expect(future.code).toBe(0);
    expect(future.err).toContain('--date 2031-05-01 to dzień, który jeszcze nie nadszedł');
    const check = await audyt('sprawdz', '--tylko-zmiany');
    expect(check.code).toBe(1);
    expect(check.out).toContain(
      'wpis ma datę 2031-05-01, późniejszą niż dzień polecenia (2026-12-22)',
    );
    // such an audit is never finished
    await answerAll(['okresy']);
    expect((await close()).code).toBe(4);
    // confirmed today, it carries today's day
    expect((await audyt('potwierdz', 'okresy', '--role', 'IOD')).code).toBe(0);
    expect((await close()).code).toBe(0);
  });

  it('a closing is not older than the newest answer, an acceptance or a new deadline not older than its finding', async () => {
    await answerAll(['okresy']);
    await audyt('ocen', 'okresy', 'niespelnione', '--role', 'IOD');
    expect((await finding('okresy')).code).toBe(0);
    const early = await on('2020-01-01', 'zakoncz', '--role', 'właściciel sklepu');
    // seen from that day every answer lies in the future: nothing to close, and the message says why
    expect(early.code).toBe(4);
    expect(early.err).toContain('odpowiedzi z datą późniejszą niż dzień polecenia (58)');
    expect(early.err).not.toContain('starsze niż projekt');
    expect(read()).not.toContain('closed:');
    const done = await on(
      '2026-12-01',
      'wykonano',
      'okresy-1',
      '--dowod',
      'Okres jest w rejestrze.',
      '--role',
      'IOD',
    );
    expect(done.code).toBe(2);
    expect(done.err).toContain('nie może mieć daty 2026-12-01: ustalenie zapisano 2026-12-22');
    expect(
      (
        await on(
          '2026-12-01',
          'termin',
          'okresy-1',
          '2027-03-01',
          '--reason',
          'Urlop programisty.',
          '--role',
          'IOD',
        )
      ).code,
    ).toBe(2);
    expect(read()).not.toContain('done:');
    await close();
    expect((await audyt('sprawdz')).code).toBe(0);

    // the same by hand: an acceptance before its finding, and a finding from the future
    const good = read();
    put(
      FILE,
      good.replace(
        /(due: 2027-02-01\n\s+by: IOD\n\s+on: 2026-12-22\n)/,
        '$1    done:\n      evidence: zrobione wcześniej\n      by: IOD\n      on: 2026-11-30\n',
      ),
    );
    const before = await audyt('sprawdz');
    expect(before.code).toBe(1);
    expect(before.out).toContain(
      'przyjęcie wykonania ustalenia okresy-1 ma datę 2026-11-30, wcześniejszą niż samo ustalenie (2026-12-22)',
    );
    put(FILE, good.replace(/(due: 2027-02-01\n\s+by: IOD\n\s+on: )2026-12-22/, '$12031-01-01'));
    const later = await audyt('sprawdz');
    expect(later.code).toBe(1);
    expect(later.out).toContain('ustalenie okresy-1: wpis ma datę 2031-01-01');
    expect((await audyt('raport')).out).toContain('Daty wpisów, które nie mogą być prawdziwe');
    expect((await close()).code).toBe(4);
  });
});

describe('tables and fields the scanner is not sure of', () => {
  const addField = (field: Record<string, unknown>): void => {
    const map = JSON.parse(read('stonekeep-datamap.json')) as { fields: unknown[] };
    map.fields.push({ source: 'sql', ...field });
    put('stonekeep-datamap.json', JSON.stringify(map, null, 2));
  };
  const schema = (sql: string): void => {
    mkdirSync(join(dir, 'migracje'), { recursive: true });
    cpSync(join(example, 'migracje/001_start.sql'), join(dir, 'migracje/001_start.sql'));
    writeFileSync(join(dir, 'migracje/002.sql'), sql);
  };

  it('a table joined to personal data that the data map leaves out is listed as "not recognised, check"', async () => {
    // without the schemas the program cannot know, and says so
    const blind = await audyt('punkt', 'rejestr-pokrycie');
    expect(blind.out).toContain('NIE SPRAWDZONO, nie odczytano schematów projektu');
    expect((await audyt('raport')).out).toContain(
      'Tabel, w których program nie rozpoznał danych osobowych, nie sprawdzono',
    );
    schema(
      [
        'CREATE TABLE reklamacje (id BIGSERIAL PRIMARY KEY, zamowienie_id BIGINT REFERENCES zamowienia (id), status VARCHAR(20));',
        'CREATE TABLE notatki (id BIGSERIAL PRIMARY KEY, reklamacja_id BIGINT REFERENCES reklamacje (id), tresc TEXT);',
        'CREATE TABLE stawki_vat (id BIGSERIAL PRIMARY KEY, stawka INTEGER);',
        '',
      ].join('\n'),
    );
    const point = await audyt('punkt', 'rejestr-pokrycie');
    expect(point.out).toContain(
      'reklamacje: nie rozpoznano w niej danych osobowych, a łączy się kluczem obcym z tabelą zamowienia; sprawdź',
    );
    // through a table that is itself not recognised
    expect(point.out).toContain('notatki: nie rozpoznano w niej danych osobowych');
    expect(point.out).not.toContain('stawki_vat');
    const report = (await audyt('raport')).out;
    expect(report).toContain('Sprawdzono tylko tabele rozpoznane przez program');
    expect(report).toContain('Nie rozpoznano, sprawdź: notatki, reklamacje.');
    expect(report).not.toContain('program nie znalazł żadnej');
    // an answer given before the table came is older than the project
    const empty = join(dir, 'migracje/002.sql');
    writeFileSync(empty, '');
    await audyt(
      'ocen',
      'dostep-kopia',
      'spelnione',
      '--dowod',
      'Próba na koncie testowym.',
      '--role',
      'IOD',
    );
    writeFileSync(
      empty,
      'CREATE TABLE zwroty (id BIGSERIAL PRIMARY KEY, klient_id BIGINT REFERENCES klienci (id));\n',
    );
    const check = await audyt('sprawdz', '--tylko-zmiany');
    expect(check.code).toBe(1);
    expect(check.out).toContain('doszło „zwroty: nie rozpoznano w niej danych osobowych');
  });

  it('a field the scanner only suspects is a question, and its table no table outside the record', async () => {
    addField({
      id: 'oferty_pracy.stanowisko',
      entity: 'oferty_pracy',
      field: 'stanowisko',
      category: 'demographic',
      rule: 'demographic',
      confidence: 0.55,
      location: { file: 'migracje/002.sql', line: 3 },
    });
    const point = await audyt('punkt', 'minimalizacja');
    expect(point.out).toContain(
      'oferty_pracy.stanowisko: czy to dane osoby? Program rozpoznał pole niepewnie jako „Dane demograficzne (data urodzenia, płeć, obywatelstwo)” (pewność 0.55)',
    );
    const table = await audyt('punkt', 'rejestr-pokrycie');
    expect(table.out).toContain(
      'oferty_pracy: czy to dane osoby? Program nie rozpoznał pewnie żadnego pola tej tabeli; bez czynności w rejestrze',
    );
    // the record's own check would call it personal data: here it stays a question
    expect(table.out).not.toContain('encja oferty_pracy zawiera dane osobowe');
    expect(table.out).toContain(
      'czy to dane osoby? Program nie rozpoznał pewnie żadnego pola tabeli oferty_pracy; jeśli to dane osoby, żadna czynność w rejestrze jej nie obejmuje',
    );
    const answered = await audyt(
      'ocen',
      'rejestr-pokrycie',
      'spelnione',
      '--dowod',
      'Lista tabel z czynnościami.',
      '--role',
      'IOD',
    );
    // a question is no fact against the answer
    expect(answered.err).not.toContain('fakty z projektu');
    const report = (await audyt('raport')).out;
    expect(report).toContain('nie ma żadnej poza rejestrem');
    expect(report).toContain('Pytanie, nie stwierdzenie: czy to dane osoby?');
    expect(report).toContain('oferty_pracy');
  });

  it('a free text such as a CV is called a free text, and a short list names the special fields it leaves out', async () => {
    schema('CREATE TABLE kandydaci (id BIGSERIAL PRIMARY KEY, imie VARCHAR(80), cv TEXT);\n');
    addField({
      id: 'kandydaci.cv',
      entity: 'kandydaci',
      field: 'cv',
      category: 'identity',
      rule: 'cv',
      confidence: 0.8,
      location: { file: 'migracje/002.sql', line: 1 },
    });
    const point = await audyt('punkt', 'minimalizacja');
    expect(point.out).toContain(
      'kandydaci.cv: tekst swobodny (TEXT); po nazwie przypisano mu „Dane identyfikacyjne (imię, nazwisko, login)”, ale w takim polu może być wszystko, także dane szczególnych kategorii',
    );
    expect(point.out).not.toMatch(/kandydaci\.cv: Dane identyfikacyjne/);
    // a name of limited length stays what it was called
    expect(point.out).toContain('klienci.imie: Dane identyfikacyjne (imię, nazwisko, login)');
    const entries = [
      ...Array.from({ length: 7 }, (_, i) => ({ text: `t.pole_${i}: dane kontaktowe` })),
      { text: 't.choroba: dane o zdrowiu', special: true as const },
      { text: 't.wyznanie: szczególne kategorie', special: true as const },
    ];
    expect(audit.leftOut(entries, 6)).toBe(
      'i jeszcze 3, w tym dane szczególnych kategorii: t.choroba, t.wyznanie',
    );
    expect(audit.leftOut(entries, 9)).toBe('');
    // in the list of a point the special fields come first, so a short list shows them
    const guide = await run(['audyt', '--date', DAY], ['IOD', 'podstawy', 'k']);
    expect(guide.out).toBeDefined();
    const lines = (await audyt('punkt', 'minimalizacja')).out.split('\n');
    const first = lines.findIndex((l) => l.includes('Fakt: Pola z danymi osobowymi'));
    expect(lines[first + 1]).toContain('zlecenia_nfz.rozpoznanie_choroby');
  });
});

describe('an answer against a fact', () => {
  it('is written down, said to the person who gives it, and repeated on the first screen', async () => {
    rmSync(join(dir, 'stonekeep.dpia.yaml'));
    const dpia = await audyt(
      'ocen',
      'dpia-potrzeba',
      'spelnione',
      '--dowod',
      'Notatka z przeglądu czynności.',
      '--role',
      'IOD',
    );
    expect(dpia.code).toBe(0);
    expect(dpia.err).toContain(
      'wynik „spełnione”, a fakty z projektu (oceny skutków dla ochrony danych) pokazują: „zamowienia: nie zdecydowano, czy ocena jest potrzebna”',
    );
    // a table with personal data that no activity names
    const map = JSON.parse(read('stonekeep-datamap.json')) as { fields: unknown[] };
    map.fields.push({
      id: 'opinie.email',
      entity: 'opinie',
      field: 'email',
      category: 'contact',
      rule: 'email',
      confidence: 0.95,
      source: 'sql',
      location: { file: 'migracje/002.sql', line: 2 },
    });
    put('stonekeep-datamap.json', JSON.stringify(map));
    const tables = await audyt(
      'ocen',
      'rejestr-pokrycie',
      'spelnione',
      '--dowod',
      'Lista tabel z czynnościami.',
      '--role',
      'IOD',
    );
    expect(tables.err).toContain('pokazują: „opinie: bez czynności w rejestrze”');
    // no officer in the record, and points about the officer answered as if there were one
    put('stonekeep.ropa.yaml', read('stonekeep.ropa.yaml').replace(/\ndpo:\n(?: {2}.*\n)+/, '\n'));
    const officer = await audyt(
      'ocen',
      'iod-pozycja',
      'czesciowo',
      '--dowod',
      'Opis pozycji inspektora.',
      '--role',
      'właściciel sklepu',
    );
    expect(officer.err).toContain('„rejestr nie wymienia inspektora ochrony danych”');
    // and the other way round: "not applicable" while the thing is there
    cpSync(join(example, 'stonekeep.ropa.yaml'), join(dir, 'stonekeep.ropa.yaml'));
    const none = await audyt(
      'ocen',
      'dane-szczegolne',
      'nie-dotyczy',
      '--reason',
      'Nie przetwarzamy takich danych.',
      '--role',
      'IOD',
    );
    expect(none.err).toContain('wynik „nie dotyczy”, a fakty z projektu');
    // "partly" admits that something is open: no word about it
    const partly = await audyt(
      'ocen',
      'rejestr-pokrycie',
      'czesciowo',
      '--dowod',
      'Lista tabel z czynnościami.',
      '--role',
      'IOD',
    );
    expect(partly.err).not.toContain('fakty z projektu');
    const report = (await audyt('raport')).out;
    expect(report).toMatch(
      /- \*\*Odpowiedzi wbrew faktom z projektu:\*\* 2\. Program niczego nie zmienił[^\n]*\n {2}- Czy dla danych szczególnych kategorii[^\n]*\(dane-szczegolne\): wynik „nie dotyczy”/,
    );
    expect(report).toContain('- **Fakt wbrew odpowiedzi:** wynik „spełnione”');
    const json = JSON.parse((await audyt('sprawdz', '--json')).out) as {
      controls: { id: string; against: string[] }[];
    };
    expect(json.controls.find((c) => c.id === 'dpia-potrzeba')?.against).toHaveLength(1);
    expect(json.controls.find((c) => c.id === 'okresy')?.against).toEqual([]);
  });

  it('a file of assessments this version cannot read does not stop the audit and is never "none"', async () => {
    put('stonekeep.dpia.yaml', 'version: 9\nassessments: {}\n');
    const point = await audyt('punkt', 'dpia-potrzeba');
    expect(point.code).toBe(0);
    expect(point.out).toContain(
      'Fakt: Oceny skutków dla ochrony danych: NIE ODCZYTANO, pliku ocen skutków (stonekeep.dpia.yaml):',
    );
    expect(point.out).not.toContain('nic nie znalazł w stonekeep.dpia.yaml');
    // the reason names the file, not its place on this disk
    expect(point.out).not.toContain(dir);
    const report = await audyt('raport');
    expect(report.code).toBe(0);
    expect(report.out).toContain(
      '### Oceny skutków dla ochrony danych\n\nNie odczytano: nie odczytano pliku ocen skutków',
    );
    expect(report.out).toContain(
      'oceny skutków dla ochrony danych (plik jest, nie dał się odczytać)',
    );
    expect((await audyt('sprawdz')).code).toBe(4);
  });
});

describe('the code as a fact', () => {
  const path = (field: string, name: string) => ({
    sink: {
      recipient: { kind: 'external_service', name },
      location: { file: 'src/wysylka.js', line: 7 },
    },
    source: { fieldIds: [field], entity: field.split('.')[0], field: field.split('.')[1] },
  });
  const report = (
    findings: unknown[],
    coverage: unknown = { unread: [], unsupported: [], gaps: [] },
  ) => JSON.stringify({ kind: 'possible_paths', findings, coverage });

  it('a new way out of the system sends back every answer that rests on who gets the data', async () => {
    const points = [
      'srodki-bezpieczenstwa',
      'wybor-przetwarzajacych',
      'umowy-powierzenia',
      'rejestr-czynnosci',
      'przekazania',
      'dane-szczegolne',
      'ograniczenie-celu',
    ];
    put('a.json', report([path('klienci.email', 'Poczta transakcyjna')]));
    for (const id of points)
      expect(
        await audyt(
          'ocen',
          id,
          'czesciowo',
          '--dowod',
          `Dowód dla ${id}.`,
          '--role',
          'IOD',
          '--drogi',
          'a.json',
        ),
        id,
      ).toMatchObject({ code: 0 });
    expect((await audyt('sprawdz', '--tylko-zmiany', '--drogi', 'a.json')).code).toBe(0);
    put(
      'b.json',
      report([
        path('klienci.email', 'Poczta transakcyjna'),
        path('zlecenia_nfz.pesel_pacjenta', 'Analityka w chmurze'),
      ]),
    );
    const check = await audyt('sprawdz', '--tylko-zmiany', '--drogi', 'b.json');
    expect(check.code).toBe(1);
    for (const id of points) expect(check.out, id).toContain(`! ${id}:`);
    expect(check.out).toContain(
      'doszło „zlecenia_nfz.pesel_pacjenta -> external_service: Analityka w chmurze”',
    );
  });

  it('says what the report did not read, how old it is, and plainly when no report was given', async () => {
    const none = (await audyt('raport')).out;
    expect(none).toContain(
      '- **Drogi danych w kodzie:** nie sprawdzono: nie podano raportu dróg danych (opcja --drogi). Program nie wie, dokąd kod wysyła dane',
    );
    put(
      'a.json',
      report([], {
        unread: [],
        unsupported: [],
        gaps: [{ code: 'raw_query', count: 2, at: [{ file: 'src/raport.js', line: 14 }] }],
      }),
    );
    const point = await audyt('punkt', 'srodki-bezpieczenstwa', '--drogi', 'a.json');
    expect(point.out).toContain('raport nie objął: raw_query: 2 miejsc, np. src/raport.js:14');
    // written by hand, it carries no fingerprint of the code: its age is unknown, never "fresh"
    expect(point.out).toContain('raport nie objął: raport dróg danych nie ma odcisku plików');
    const md = (await audyt('raport', '--drogi', 'a.json')).out;
    expect(md).toMatch(
      /- \*\*Drogi danych w kodzie:\*\* z raportu a\.json: dróg do odbiorców poza własnym systemem 0; czego raport nie objął \(2\)[^\n]*\n {2}- raport dróg danych nie ma odcisku plików[^\n]*\n {2}- raw_query: 2 miejsc, np\. src\/raport\.js:14/,
    );

    // the real report knows which code it read; a changed file makes it old
    mkdirSync(join(dir, 'src'));
    writeFileSync(
      join(dir, 'src/a.js'),
      'export function h(req) { console.log(req.body.email); }\n',
    );
    writeFileSync(
      join(dir, 'stonekeep.config.json'),
      JSON.stringify({ datamap: 'stonekeep-datamap.json', flows: {} }),
    );
    writeFileSync(join(dir, 'drogi.json'), (await run(['flows', '.', '--format', 'json'])).out);
    const fresh = await audyt('punkt', 'srodki-bezpieczenstwa', '--drogi', 'drogi.json');
    expect(fresh.out).not.toContain('odcisk');
    writeFileSync(join(dir, 'src/a.js'), 'export function h(req) { send(req.body.email); }\n');
    const old = await audyt('punkt', 'srodki-bezpieczenstwa', '--drogi', 'drogi.json');
    expect(old.out).toContain('raport dróg danych powstał dla innego stanu kodu niż dzisiejszy');
  });
});

describe('what a person may type', () => {
  it('one letter is no evidence and no reason; the name of an inbox is no address', async () => {
    const letter = await audyt('ocen', 'okresy', 'spelnione', '--dowod', 'x', '--role', 'IOD');
    expect(letter.code).toBe(2);
    expect(letter.err).toContain('„x” to za mało');
    expect(
      (await audyt('ocen', 'cookies', 'nie-dotyczy', '--reason', 'nie', '--role', 'IOD')).code,
    ).toBe(2);
    expect(existsSync(join(dir, FILE))).toBe(false);
    const inbox = await audyt(
      'ocen',
      'zadania-termin',
      'spelnione',
      '--dowod',
      'Żądania trafiają na skrzynkę „rodo@”, odpowiada biuro obsługi.',
      '--role',
      'IOD',
    );
    expect(inbox).toMatchObject({ code: 0 });
    expect(read()).toContain('rodo@');
    // a whole address is still refused
    expect(
      (
        await audyt(
          'ocen',
          'dostep-kopia',
          'spelnione',
          '--dowod',
          'Żądania trafiają na rodo@sklep.example, odpowiada biuro.',
          '--role',
          'IOD',
        )
      ).code,
    ).toBe(2);
  });

  it('Ctrl+C and "k" in the middle of a finding print back what was typed and not written', async () => {
    const stopped = await run(
      ['audyt', '--date', DAY],
      ['IOD', 'rejestr', 'n', 'Rejestr ma pozycje TODO.', 'd', 'Uzupełnić rejestr czynności.'],
    );
    expect(stopped.code).toBe(5);
    expect(stopped.out).toContain('Ustalenie zapisuje się po piątym');
    expect(stopped.err).toContain('Odpowiedzi z zakończonych kroków są zapisane.');
    expect(stopped.err).toContain(
      'Nie zapisano tego, co wpisano w niedokończonym kroku (krok zapisuje się po ostatnim pytaniu): Co stwierdzono: „Rejestr ma pozycje TODO.”; Waga ustalenia: „duza”; Działanie naprawcze: co trzeba zrobić: „Uzupełnić rejestr czynności.”.',
    );
    // the result of the point was a finished step: it is on the disk, the finding is not
    expect(read()).toContain('rejestr-czynnosci:\n    result: niespelnione');
    expect(read()).not.toContain('findings:');
    const left = await run(
      ['audyt', '--date', DAY],
      ['IOD', 'rejestr', 'Rejestr ma pozycje TODO.', 's', 'k'],
    );
    expect(left.code).toBe(0);
    expect(left.out).toContain(
      'Co stwierdzono: „Rejestr ma pozycje TODO.”; Waga ustalenia: „srednia”.',
    );
    expect(read()).not.toContain('findings:');
  });
});

describe('the firm as a processor', () => {
  const others = audit.CONTROLS.filter((c) => c.area === 'przetwarzajacy' && c.gate !== true).map(
    (c) => c.id,
  );

  it('a shop answers once: "not applicable" at the first point of the area answers the others', async () => {
    expect(others).toHaveLength(8);
    const scope = await audyt(
      'ocen',
      'rola-przetwarzajacego',
      'nie-dotyczy',
      '--reason',
      'Sklep przetwarza tylko dane własnych klientów.',
      '--role',
      'właściciel sklepu',
    );
    expect(scope.code).toBe(0);
    expect(scope.out).toContain(`wynik „nie dotyczy” mają też punkty ${others.join(', ')}`);
    const list = (await audyt('punkty', 'przetwarzajacy')).out;
    for (const id of others)
      expect(list, id).toMatch(
        new RegExp(
          `${id}: [^\\n]*\\n[^\\n]*wynik: nie dotyczy \\(właściciel sklepu, 2026-12-22; z odpowiedzi na punkt rola-przetwarzajacego\\)`,
        ),
      );
    // the file holds one answer, and the audit can be closed without the six others
    for (const id of others) expect(read()).not.toContain(`  ${id}:`);
    await answerAll(['rola-przetwarzajacego', ...others]);
    expect((await close()).code).toBe(0);
    const report = (await audyt('raport')).out;
    expect(report).toContain(
      'Wynik „nie dotyczy” z jednej odpowiedzi o zakresie (rola-przetwarzajacego) ma 8 z nich',
    );
    expect(report).toContain(
      'z odpowiedzi na punkt `rola-przetwarzajacego`, która dotyczy całego obszaru',
    );
    // an answer of its own at one of them stands, and the others keep following the first point
    expect(
      (
        await audyt(
          'ocen',
          'dalsze-powierzenie',
          'spelnione',
          '--dowod',
          'Jeden podwykonawca, za zgodą klienta.',
          '--role',
          'IOD',
        )
      ).code,
    ).toBe(0);
    expect(read()).toContain('  dalsze-powierzenie:\n    result: spelnione');
    // the firm starts to work for others: the first point is answered anew and the six wait
    await audyt(
      'ocen',
      'rola-przetwarzajacego',
      'spelnione',
      '--dowod',
      'Lista klientów z umowami powierzenia.',
      '--role',
      'IOD',
    );
    const check = await audyt('sprawdz');
    expect(check.code).not.toBe(0);
    expect(check.out).toContain('Brak odpowiedzi (7)');
  });

  it('the guide asks the question of scope first and does not ask the rest', async () => {
    const typed = [
      'właściciel sklepu',
      'przetwarzajacy',
      'x',
      'Sklep nie świadczy usług innym firmom.',
    ];
    const r = await run(['audyt', '--date', DAY], [...typed]);
    expect(r.code).toBe(0);
    expect(r.asked).toHaveLength(typed.length);
    expect(r.out).toContain(
      'odpowiedź „nie dotyczy” zamyka pozostałe 8 punktów obszaru, czyli 16 pytań mniej',
    );
    expect(r.out).toContain('O nie program już nie zapyta');
  });

  it('a record of a processor in the project speaks against "not applicable"', async () => {
    expect((await run(['ropa', 'przetwarzajacy', '--init'])).code).toBe(0);
    expect(existsSync(join(dir, 'stonekeep.ropa-processor.yaml'))).toBe(true);
    const scope = await audyt(
      'ocen',
      'rola-przetwarzajacego',
      'nie-dotyczy',
      '--reason',
      'Sklep przetwarza tylko dane własnych klientów.',
      '--role',
      'właściciel sklepu',
    );
    expect(scope.code).toBe(0);
    expect(scope.err).toContain(
      'wynik „nie dotyczy”, a fakty z projektu (rejestr podmiotu przetwarzającego) pokazują',
    );
  });
});

describe('the format of the file', () => {
  it('writes format 2, still reads format 1 and names what it could not carry; a newer one is named', async () => {
    await answerAll();
    await close();
    expect(read()).toContain('\nversion: 2\n');
    const now = audit.parseAudit(read(), FILE);
    // the same audit as format 1 wrote it: fewer kinds of facts under an answer, three points about
    // the officer's contact, and a fingerprint without the closing itself
    const NEW_IN_2 = [
      'ograniczenie-celu',
      'zgoda-oddzielona',
      'sprzeciw',
      'konsultacje-uprzednie',
      'dane-produkcyjne-w-testach',
    ];
    expect(now.controls['decyzje-automatyczne']?.seen).toHaveProperty('ai');
    const seenV1 = (seen: Record<string, string>) =>
      Object.fromEntries(
        Object.entries(seen).filter(
          ([key]) => key !== 'nierozpoznane' && key !== 'drogi' && key !== 'ai',
        ),
      );
    const controls = Object.fromEntries(
      Object.entries(now.controls)
        .filter(
          ([id]) =>
            audit.CONTROLS.some(
              (c) => c.id === id && c.area !== 'przetwarzajacy' && !NEW_IN_2.includes(id),
            ) ||
            id === 'rejestr-przetwarzajacego' ||
            id === 'dalsze-powierzenie',
        )
        .map(([id, a]) => [id, { ...a, seen: seenV1(a.seen) }]),
    );
    const contact = controls['iod-kontakt'];
    if (contact === undefined) throw new Error('no answer');
    const old = {
      ...now,
      version: 1,
      controls: {
        ...controls,
        'iod-zawiadomienie-uodo': contact,
        'iod-dane-na-stronie': contact,
      },
      findings: {
        'iod-dane-na-stronie-1': {
          control: 'iod-dane-na-stronie',
          severity: 'mala' as const,
          text: 'Brak numeru telefonu na stronie.',
          action: 'Dopisać numer telefonu inspektora.',
          owner: 'IOD',
          due: '2027-02-01',
          by: 'audytor',
          on: DAY,
          postponed: [],
        },
      },
    };
    const results = Object.fromEntries(
      Object.entries(old.controls).map(([id, a]) => [id, a.result]),
    );
    const v1 = {
      ...old,
      closed: { by: 'właściciel sklepu', on: DAY, covers: audit.coversOfV1(old), results },
    };
    put(FILE, JSON.stringify(v1, null, 2));
    const check = await audyt('sprawdz');
    expect(check.err).toContain('uwaga: plik ma format 1');
    expect(check.err).toContain(
      'odpowiedzi na punkt „iod-dane-na-stronie” nie przeniesiono: punkt połączono z „iod-kontakt”',
    );
    expect(check.err).toContain(
      'odpowiedzi na punkt „iod-kontakt” nie przeniesiono: pytanie obejmuje teraz więcej',
    );
    expect(check.err).toContain('ustalenie „iod-dane-na-stronie-1” ma teraz nazwę „iod-kontakt-1”');
    // nothing is finished by reading an old file: the new points and the merged one wait for a person
    expect(check.code).toBe(1);
    expect(check.out).toContain('? iod-kontakt:');
    expect(check.out).toContain('? ograniczenie-celu:');
    expect(check.out).toContain('iod-kontakt-1 do 2027-02-01');
    // reading changes no byte; the next writing gives format 2
    expect(read()).toBe(JSON.stringify(v1, null, 2));
    expect(
      (
        await audyt(
          'ocen',
          'iod-kontakt',
          'czesciowo',
          '--dowod',
          'Strona z danymi inspektora.',
          '--role',
          'audytor',
        )
      ).code,
    ).toBe(0);
    expect(read()).toContain('\nversion: 2\n');
    expect(read()).toContain('  iod-kontakt-1:\n    control: iod-kontakt');
    expect(read()).not.toContain('iod-dane-na-stronie:\n    result');

    // a closing of format 1 that a hand had changed does not come back as one that held
    put(FILE, JSON.stringify({ ...v1, closed: { ...v1.closed, covers: '0123456789ab' } }));
    expect((await audyt('sprawdz')).err).toContain(
      'nie zgadzało się z odpowiedziami już w formacie 1',
    );

    put(FILE, JSON.stringify({ ...now, version: 3 }));
    const newer = await audyt('sprawdz');
    expect(newer.code).toBe(2);
    expect(newer.err).toContain('ma format 3, a ta wersja programu czyta formaty 1 i 2');
  });
});

// ---------------------------------------------------------------------------
// The last round

describe('"not applicable" against what the project shows', () => {
  it('a transfer in the record, an activity on consent and data sent to an AI service are named', async () => {
    put(
      'stonekeep.ropa.yaml',
      read('stonekeep.ropa.yaml').replace(
        'recipients: []\n',
        'recipients: [Platforma mailingowa]\n    transfers:\n      - country: USA\n        safeguard: standardowe klauzule umowne\n',
      ),
    );
    const transfer = await audyt(
      'ocen',
      'przekazania',
      'nie-dotyczy',
      '--reason',
      'Dane nie opuszczają Europejskiego Obszaru Gospodarczego.',
      '--role',
      'IOD',
    );
    expect(transfer.code).toBe(0);
    expect(transfer.err).toContain(
      'wynik „nie dotyczy”, a fakty z projektu (przekazania do państw trzecich w rejestrze) pokazują: „newsletter: USA; zabezpieczenie: standardowe klauzule umowne”',
    );
    for (const id of ['zgoda', 'zgoda-oddzielona']) {
      const consent = await audyt(
        'ocen',
        id,
        'nie-dotyczy',
        '--reason',
        'Sklep nie zbiera zgód od klientów.',
        '--role',
        'IOD',
      );
      expect(consent.code, id).toBe(0);
      expect(consent.err, id).toContain(
        'wynik „nie dotyczy”, a fakty z projektu (cele i podstawy prawne w rejestrze) pokazują: „newsletter: wysyłka newslettera; podstawa:',
      );
      // only the activity that rests on consent is named, not every activity
      expect(consent.err, id).not.toContain('zamowienia:');
    }
    const path = (kind: string, name: string) => ({
      sink: { recipient: { kind, name }, location: { file: 'src/ocena.js', line: 12 } },
      source: { fieldIds: ['klienci.email'], entity: 'klienci', field: 'email' },
    });
    put(
      'drogi.json',
      JSON.stringify({
        kind: 'possible_paths',
        findings: [path('ai_service', 'Model językowy'), path('external_service', 'Kurier')],
        coverage: { unread: [], unsupported: [], gaps: [] },
      }),
    );
    const why = ['--reason', 'Każdą decyzję o kliencie podejmuje pracownik.', '--role', 'IOD'];
    // without the report the program knows nothing about the code, and says nothing against
    const blind = await audyt('ocen', 'decyzje-automatyczne', 'nie-dotyczy', ...why);
    expect(blind.err).not.toContain('fakty z projektu');
    const seen = await audyt(
      'ocen',
      'decyzje-automatyczne',
      'nie-dotyczy',
      ...why,
      '--drogi',
      'drogi.json',
    );
    expect(seen.code).toBe(0);
    expect(seen.err).toContain(
      'wynik „nie dotyczy”, a fakty z projektu (dane wysyłane z kodu do usług sztucznej inteligencji) pokazują: „klienci.email -> ai_service: Model językowy”',
    );
    expect(seen.err).not.toContain('Kurier');
    const point = (await audyt('punkt', 'decyzje-automatyczne', '--drogi', 'drogi.json')).out;
    expect(point).toContain('Fakt: Dane wysyłane z kodu do usług sztucznej inteligencji (1):');
    const report = (await audyt('raport', '--drogi', 'drogi.json')).out;
    expect(report).toMatch(/\*\*Odpowiedzi wbrew faktom z projektu:\*\* 4\./);
    // a way to a courier is no reason to ask about automated decisions again; a second AI service is
    put(
      'drogi2.json',
      JSON.stringify({
        kind: 'possible_paths',
        findings: [
          path('ai_service', 'Model językowy'),
          path('external_service', 'Kurier'),
          path('external_service', 'Drugi kurier'),
        ],
        coverage: { unread: [], unsupported: [], gaps: [] },
      }),
    );
    const courier = (await audyt('sprawdz', '--tylko-zmiany', '--drogi', 'drogi2.json')).out;
    expect(courier).not.toContain('! decyzje-automatyczne');
    put(
      'drogi3.json',
      JSON.stringify({
        kind: 'possible_paths',
        findings: [path('ai_service', 'Model językowy'), path('ai_service', 'Ocena ryzyka')],
        coverage: { unread: [], unsupported: [], gaps: [] },
      }),
    );
    const ai = await audyt('sprawdz', '--tylko-zmiany', '--drogi', 'drogi3.json');
    expect(ai.code).toBe(1);
    expect(ai.out).toContain('! decyzje-automatyczne');
    // the answers that fit the facts get no such word
    cpSync(join(example, 'stonekeep.ropa.yaml'), join(dir, 'stonekeep.ropa.yaml'));
    const none = await audyt(
      'ocen',
      'przekazania',
      'nie-dotyczy',
      '--reason',
      'Dane nie opuszczają Europejskiego Obszaru Gospodarczego.',
      '--role',
      'IOD',
    );
    expect(none.err).not.toContain('fakty z projektu');
  });
});

describe('an inspector of another kind', () => {
  it('is not the data protection officer: no warning and no sentence about judging oneself', async () => {
    const answer = (role: string) =>
      audyt(
        'ocen',
        'iod-pozycja',
        'spelnione',
        '--dowod',
        'Opis pozycji inspektora.',
        '--role',
        role,
      );
    const bhp = await answer('kierownik i inspektor BHP');
    expect(bhp).toMatchObject({ code: 0, err: '' });
    expect((await audyt('raport')).out).not.toContain('ocenił sam inspektor');
    // the bare word: written, with a warning that says what the program cannot tell; the report claims nothing
    const bare = await answer('inspektor');
    expect(bare.code).toBe(0);
    expect(bare.err).toContain('rola „inspektor” nie mówi, czego inspektor');
    expect((await audyt('raport')).out).not.toContain('ocenił sam inspektor');
    const officer = await answer('inspektor danych osobowych');
    expect(officer.err).toContain('To ocena własnej pozycji');
    expect((await audyt('raport')).out).toContain('art. 38 ust. 6');
  });

  it('may be the role that decides; the data protection officer may not, the bare word with a warning', async () => {
    const decides = (role: string) => run(['dpia', 'decyduje', role]);
    const bhp = await decides('kierownik i inspektor BHP');
    expect(bhp).toMatchObject({ code: 0, err: '' });
    expect(read('stonekeep.ropa.yaml')).toContain('decisionRole: kierownik i inspektor BHP');
    for (const role of ['IODO', 'inspektor ochrony danych', 'Inspektor Danych Osobowych']) {
      const refused = await decides(role);
      expect(refused.code, role).toBe(2);
      expect(refused.err, role).toContain('to inspektor ochrony danych');
    }
    expect(read('stonekeep.ropa.yaml')).toContain('decisionRole: kierownik i inspektor BHP');
    const bare = await decides('inspektor');
    expect(bare.code).toBe(0);
    expect(bare.err).toContain('rola „inspektor” nie mówi, czego inspektor');
  });
});

describe('the role of a closing', () => {
  it('is written as the record of processing spells it, however it was typed', async () => {
    await answerAll();
    const closed = await close('WŁAŚCICIEL   sklepu');
    expect(closed.code).toBe(0);
    expect(closed.out).toContain('Przegląd zakończony (właściciel sklepu, 2026-12-22)');
    expect(read()).toMatch(/closed:\n\s+by: właściciel sklepu\n/);
    expect((await audyt('sprawdz')).code).toBe(0);
    expect((await audyt('raport')).out).toContain('Zakończenie: właściciel sklepu, 2026-12-22');
  });
});

describe('the processor area after the last round', () => {
  it('has points for confidentiality and for the audit by the client, worded from the article', () => {
    const by = (id: string) => audit.CONTROLS.find((c) => c.id === id);
    expect(by('tajemnica-osob')).toMatchObject({
      area: 'przetwarzajacy',
      kind: 'obowiazek',
      legal: 'art. 28 ust. 3 lit. b RODO',
    });
    expect(by('audyt-klienta')?.legal).toBe('art. 28 ust. 3 lit. h i akapit drugi RODO');
    // the duty to say that an instruction is unlawful stands with (h), not with (a)
    expect(by('audyt-klienta')?.why).toContain(
      'niezwłocznie informuje administratora, jeżeli jego zdaniem',
    );
    expect(by('polecenia-klienta')?.why).not.toContain('jego zdaniem');
    expect(by('polecenia-klienta')?.why).toContain(
      'co dotyczy też przekazywania danych do państwa trzeciego lub organizacji międzynarodowej',
    );
    // what scales the measures of Art. 24(1) for a small firm
    expect(by('polityki')?.why).toContain(
      'uwzględniając charakter, zakres, kontekst i cele przetwarzania oraz ryzyko naruszenia praw lub wolności osób',
    );
  });
});
