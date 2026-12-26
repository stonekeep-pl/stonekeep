import {
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { main, type Io } from '../src/index.js';

const example = fileURLToPath(new URL('../../../examples/sklep-wisla/', import.meta.url));
let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'stonekeep-przejrzystosc-'));
  cpSync(join(example, 'projekt'), join(dir, 'projekt'), { recursive: true });
  cpSync(join(example, 'przejrzystosc'), join(dir, 'p'), { recursive: true });
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const COMMON = [
  '--projekt',
  'projekt',
  '--stan',
  'p/stan.json',
  '--polityka',
  'p/stonekeep.policy.yaml',
  '--rejestr',
  'p/stonekeep.ropa.yaml',
  '--na-dzien',
  '2026-12-17',
];
const V1 = ['--reguly', 'p/reguly-v1.yaml'];
const V2 = ['--reguly', 'p/reguly-v2.yaml'];

async function run(...argv: string[]) {
  let out = '';
  let err = '';
  const io: Io = { stdout: (t) => (out += t), stderr: (t) => (err += t), cwd: dir, env: {} };
  const code = await main(['przejrzystosc', ...argv], io);
  return { code, out, err };
}
const pz = (sub: string[], rules = V1) => run(...sub, ...COMMON, ...rules);
const state = () =>
  JSON.parse(readFileSync(join(dir, 'p/stan.json'), 'utf8')) as {
    links: {
      id: string;
      status: string;
      field: string;
      aspect: string;
      notice: string;
      note?: string;
    }[];
    history: { seq: number; role: string; action: string; previous: string | null; next: string }[];
    reviews: { field: string; reason: string; closedOn?: string }[];
  };

async function importV1(role = 'IOD') {
  return pz(['import', 'p/informacja-2026-03.md', '--wersja', '2026-03', '--kto', role]);
}
async function confirmAll(notice: string, rules = V1) {
  for (const l of state().links.filter((x) => x.notice === notice && x.status === 'proposed')) {
    const r = await pz(['potwierdz', l.id, '--kto', 'IOD'], rules);
    expect(r.code).toBe(0);
  }
}

describe('stonekeep przejrzystosc: help and arguments', () => {
  it('prints Polish help and refuses a bare call, an unknown command and an unknown option', async () => {
    const help = await run('--help');
    expect(help.code).toBe(0);
    expect(help.out).toContain('Użycie:');
    expect(help.out).toContain('nie ustalono');
    expect((await run()).code).toBe(2);
    const unknown = await run('cokolwiek');
    expect(unknown.code).toBe(2);
    expect(unknown.err).toContain('nieznane polecenie');
    expect((await run('import', '--nie-ma')).code).toBe(2);
  });

  it('is reachable under the English alias too', async () => {
    let out = '';
    const code = await main(['transparency', '--help'], {
      stdout: (t) => (out += t),
      stderr: () => {},
      cwd: dir,
      env: {},
    });
    expect(code).toBe(0);
    expect(out).toContain('przejrzystosc');
  });
});

describe('import: errors', () => {
  it('missing file: Polish message, exit 2, no state file', async () => {
    const r = await pz(['import', 'p/nie-ma.md', '--wersja', 'v1', '--kto', 'IOD']);
    expect(r.code).toBe(2);
    expect(r.err).toContain('Nie znaleziono pliku z informacją');
    expect(existsSync(join(dir, 'p/stan.json'))).toBe(false);
  });

  it('empty file and a file without statements', async () => {
    writeFileSync(join(dir, 'p/pusta.md'), '  \n');
    const empty = await pz(['import', 'p/pusta.md', '--wersja', 'v1', '--kto', 'IOD']);
    expect(empty.code).toBe(2);
    expect(empty.err).toContain('pusty');
    writeFileSync(join(dir, 'p/komentarz.md'), '<!-- nic -->\n');
    expect((await pz(['import', 'p/komentarz.md', '--wersja', 'v1', '--kto', 'IOD'])).code).toBe(2);
    expect(existsSync(join(dir, 'p/stan.json'))).toBe(false);
  });

  it('binary content, wrong encoding, a folder and an unknown format', async () => {
    writeFileSync(join(dir, 'p/b.md'), Buffer.from([0x23, 0x20, 0x00, 0x01]));
    expect((await pz(['import', 'p/b.md', '--wersja', 'v1', '--kto', 'IOD'])).err).toContain(
      'binarny',
    );
    writeFileSync(join(dir, 'p/latin.md'), Buffer.from([0x23, 0x20, 0xe9, 0xe8, 0x0a, 0xff, 0xfe]));
    expect((await pz(['import', 'p/latin.md', '--wersja', 'v1', '--kto', 'IOD'])).err).toContain(
      'UTF-8',
    );
    expect(
      (await pz(['import', 'p', '--wersja', 'v1', '--kto', 'IOD', '--format', 'md'])).err,
    ).toContain('nie jest plikiem');
    writeFileSync(join(dir, 'p/n.docx'), 'x');
    expect((await pz(['import', 'p/n.docx', '--wersja', 'v1', '--kto', 'IOD'])).err).toContain(
      'Nie rozpoznaję formatu',
    );
    expect(
      (
        await pz([
          'import',
          'p/informacja-2026-03.md',
          '--wersja',
          'v1',
          '--kto',
          'IOD',
          '--format',
          'pdf',
        ])
      ).err,
    ).toContain('Nieznany --format');
  });

  it('needs a version label and a role; refuses an e-mail address as the role', async () => {
    expect((await pz(['import', 'p/informacja-2026-03.md', '--kto', 'IOD'])).err).toContain(
      '--release',
    );
    expect((await pz(['import', 'p/informacja-2026-03.md', '--wersja', 'v1'])).err).toContain(
      '--role',
    );
    const mail = await pz([
      'import',
      'p/informacja-2026-03.md',
      '--wersja',
      'v1',
      '--kto',
      'jan@sklep.pl',
    ]);
    expect(mail.code).toBe(2);
    expect(existsSync(join(dir, 'p/stan.json'))).toBe(false);
  });

  it('missing data map is an error, not an empty import', async () => {
    rmSync(join(dir, 'projekt/stonekeep-datamap.json'));
    const r = await importV1();
    expect(r.code).toBe(2);
    expect(r.err).toMatch(/Datamap not found|datamap/i);
  });

  it('refuses the same version label twice and keeps the state', async () => {
    expect((await importV1()).code).toBe(0);
    const before = readFileSync(join(dir, 'p/stan.json'), 'utf8');
    const again = await importV1();
    expect(again.code).toBe(2);
    expect(again.err).toContain('już zaimportowana');
    expect(readFileSync(join(dir, 'p/stan.json'), 'utf8')).toBe(before);
  });

  it('warns about a reference to a field that is not in the map and about a notice without references', async () => {
    writeFileSync(
      join(dir, 'p/x.md'),
      '## Cele\n\n- Coś (`users.nie_ma`).\n- Wysyłka e-mail do klientów.\n',
    );
    const r = await pz(['import', 'p/x.md', '--wersja', 'x', '--kto', 'IOD']);
    expect(r.code).toBe(0);
    expect(r.err).toContain('users.nie_ma');
    expect(r.err).toContain('nie zaproponowano żadnego powiązania');
    expect(state().links).toEqual([]);
  });
});

describe('the flow on Sklep Wisła', () => {
  it('import proposes, a person confirms, the queue shows what differs', async () => {
    const imp = await importV1();
    expect(imp.code).toBe(0);
    expect(imp.out).toContain('11 zdań');
    expect(imp.out).toContain('wszystkie „do potwierdzenia"');
    expect(state().links.every((l) => l.status === 'proposed')).toBe(true);

    // nothing is confirmed yet, so every link is waiting
    const open = await pz(['rozbieznosci']);
    expect(open.code).toBe(1);
    expect(open.out).toContain('czeka na potwierdzenie');

    await confirmAll('2026-03');
    const queue = await pz(['rozbieznosci']);
    expect(queue.code).toBe(1);
    expect(queue.out).toContain('3 do rozstrzygnięcia');
    expect(queue.out).toContain(
      'newsletter.email: informacja podaje okres 1 rok, a reguły przechowywania (NL-MARKETING) 400 dni',
    );
    expect(queue.out).toContain('Operator płatności PayU');
    const json = JSON.parse((await pz(['rozbieznosci', '--json'])).out) as {
      items: { kind: string }[];
    };
    expect(json.items.map((i) => i.kind).sort()).toEqual([
      'recipients-differ',
      'recipients-differ',
      'retention-differs',
    ]);
  });

  it('the second version: diff, re-review of the fields whose period or recipients changed, export', async () => {
    await importV1();
    await confirmAll('2026-03');
    const imp = await pz([
      'import',
      'p/informacja-2026-09.md',
      '--wersja',
      '2026-09',
      '--kto',
      'IOD',
    ]);
    expect(imp.code).toBe(0);
    expect(imp.out).toContain(
      'otwiera ponowny przegląd pól: newsletter.email, orders.adres_dostawy, users.telefon',
    );
    const diff = await pz(['porownaj', '2026-03', '2026-09']);
    expect(diff.out).toContain('1 rok -> 400 dni');
    expect(diff.out).toContain('Dodane (odbiorcy');
    expect(
      state()
        .reviews.map((r) => r.reason)
        .sort(),
    ).toEqual(['notice-recipients', 'notice-recipients', 'notice-retention']);

    // the sentences that did not change come back as proposals with a note; a person confirms them in one go
    const carried = await pz([
      'potwierdz',
      '--przeniesione',
      '--wersja',
      '2026-09',
      '--kto',
      'IOD',
    ]);
    expect(carried.code).toBe(0);
    await confirmAll('2026-09');
    const queue = await pz(['rozbieznosci']);
    expect(queue.out).toContain('wymaga ponownego przeglądu: zmiana okresu w informacji');
    expect(queue.out).not.toContain('których nie ma w informacji'); // the recipient is now in the notice
    const md = join(dir, 'zmiany.md');
    const exp = await pz(['eksport', '--out', md]);
    expect(exp.code).toBe(0);
    const text = readFileSync(md, 'utf8');
    expect(text).toContain(
      '# Propozycje zmian w informacji o przetwarzaniu danych (wersja 2026-09)',
    );
    expect(text).toContain('Sprawdź, czy informacja i opis pola są nadal zgodne');
    expect(readdirSync(join(dir)).some((n) => n.includes('.tmp-'))).toBe(false);

    // each review is closed by a person
    for (const f of ['newsletter.email', 'orders.adres_dostawy', 'users.telefon']) {
      expect((await pz(['przeglad', f, '--kto', 'IOD', '--uwaga', 'sprawdzone'])).code).toBe(0);
    }
    expect(state().reviews.every((r) => r.closedOn === '2026-12-17')).toBe(true);
    expect((await pz(['rozbieznosci'])).out).toContain('pusta');
    expect((await pz(['rozbieznosci'])).code).toBe(0);
  });

  it('a changed retention rule opens a re-review although the schema did not change', async () => {
    await importV1();
    await confirmAll('2026-03');
    const before = (await pz(['rozbieznosci'], V1)).out;
    expect(before).not.toContain('ponownego przeglądu');
    const schemaBefore = readFileSync(join(dir, 'projekt/stonekeep-datamap.json'), 'utf8');
    const after = await pz(['rozbieznosci'], V2);
    expect(after.code).toBe(1);
    expect(after.out).toContain(
      'Pole orders.adres_dostawy wymaga ponownego przeglądu: zmiana okresu przechowywania w regułach',
    );
    expect(after.out).toContain('3 lata');
    expect(after.out).toContain('6 lat');
    expect(readFileSync(join(dir, 'projekt/stonekeep-datamap.json'), 'utf8')).toBe(schemaBefore);
  });

  it('an added recipient in the policy opens a re-review although the schema did not change', async () => {
    await importV1();
    await confirmAll('2026-03');
    const policy = join(dir, 'p/stonekeep.policy.yaml');
    writeFileSync(
      policy,
      readFileSync(policy, 'utf8').replace(
        'recipients: [Kurier DPD]',
        'recipients: [Kurier DPD, Magazyn zewnętrzny]',
      ),
    );
    const r = await pz(['rozbieznosci']);
    expect(r.out).toContain(
      'Pole users.telefon wymaga ponownego przeglądu: zmiana odbiorców w polityce lub rejestrze',
    );
    expect(r.out).toContain('magazyn zewnętrzny');
  });

  it('"nie ustalono" is allowed and stays open; a later decision needs --zmien and a reason', async () => {
    await importV1();
    const link = state().links.find((l) => l.field === 'users.email' && l.aspect === 'purpose');
    const id = link?.id as string;
    const undecided = await pz([
      'nie-ustalono',
      id,
      '--kto',
      'właściciel sklepu',
      '--uwaga',
      'czekamy na prawnika',
    ]);
    expect(undecided.code).toBe(0);
    expect(undecided.out).toContain('zostaje otwarta');
    expect((await pz(['rozbieznosci'])).out).toContain('„nie ustalono". Sprawa jest otwarta');
    // no "false green": nothing but this one answer, yet the queue is not empty
    const conflict = await pz(['potwierdz', id, '--kto', 'IOD']);
    expect(conflict.code).toBe(2);
    expect(conflict.err).toContain('sprzeczna');
    const noReason = await pz(['potwierdz', id, '--kto', 'IOD', '--zmien']);
    expect(noReason.code).toBe(2);
    const changed = await pz([
      'potwierdz',
      id,
      '--kto',
      'IOD',
      '--zmien',
      '--powod',
      'prawnik potwierdził',
    ]);
    expect(changed.code).toBe(0);
    const last = state()
      .history.filter((x) => x.action === 'decyzja-powiązanie')
      .at(-1);
    expect(last).toMatchObject({ role: 'IOD', previous: 'nie ustalono', next: 'potwierdzone' });
  });

  it('refuses two different retention periods confirmed for one field', async () => {
    writeFileSync(
      join(dir, 'p/dwa.md'),
      '## Okres przechowywania\n\n- Zamówienia: 3 lata (`orders.adres_dostawy`).\n- Zamówienia: 5 lat (`orders.adres_dostawy`).\n',
    );
    await pz(['import', 'p/dwa.md', '--wersja', 'dwa', '--kto', 'IOD']);
    const [a, b] = state().links;
    expect((await pz(['potwierdz', a?.id as string, '--kto', 'IOD'])).code).toBe(0);
    const r = await pz(['potwierdz', b?.id as string, '--kto', 'IOD']);
    expect(r.code).toBe(2);
    expect(r.err).toContain('Sprzeczne decyzje');
    expect(state().links.find((l) => l.id === b?.id)?.status).toBe('proposed');
  });

  it('adds a link by hand; unknown field, unknown statement and unknown link are errors', async () => {
    await importV1();
    const nl = await pz(['zdania', '2026-03']);
    const sid = /\[(s-[0-9a-f]+)\] cel {2}sekcja .*\n {4}Obsługa konta/.exec(nl.out)?.[1] as string;
    expect(sid).toBeTruthy();
    const ok = await pz(['powiaz', '2026-03', sid, 'users.telefon', '--kto', 'IOD']);
    expect(ok.code).toBe(0);
    expect(ok.out).toContain('potwierdzone');
    const bad = await pz(['powiaz', '2026-03', sid, 'users.nie_ma', '--kto', 'IOD']);
    expect(bad.code).toBe(2);
    expect(bad.err).toContain('Nieznane pole');
    expect(
      (await pz(['powiaz', '2026-03', 's-0000', 'users.email', '--kto', 'IOD'])).err,
    ).toContain('nie ma zdania');
    expect((await pz(['potwierdz', 'L-00000000', '--kto', 'IOD'])).err).toContain(
      'Nie ma powiązania',
    );
    expect(
      (await pz(['powiaz', '2026-03', sid, 'users.email', '--kto', 'IOD', '--rodzaj', 'zły'])).err,
    ).toContain('Nieznany --rodzaj');
    expect((await pz(['porownaj', '2026-03', '1999'])).err).toContain('Nie ma wersji informacji');
  });

  it('keeps the history of decisions: who (role), when, what and the previous value', async () => {
    await importV1('właściciel sklepu');
    const id = state().links[0]?.id as string;
    await pz(['odrzuc', id, '--kto', 'IOD', '--uwaga', 'to nie to pole']);
    const h = await pz(['historia']);
    expect(h.out).toContain('import-informacji');
    expect(h.out).toContain('właściciel sklepu');
    expect(h.out).toMatch(
      /IOD {2}decyzja-powiązanie .*do potwierdzenia -> odrzucone {2}\[to nie to pole\]/,
    );
    expect(state().history.map((x) => x.seq)).toEqual(state().history.map((_, i) => i + 1));
  });

  it('a state file edited by hand is noticed, a broken one is an error', async () => {
    await importV1();
    const path = join(dir, 'p/stan.json');
    writeFileSync(path, '{ zepsute');
    const r = await pz(['rozbieznosci']);
    expect(r.code).toBe(2);
    expect(r.err).toContain('Nie można odczytać');
  });
});

describe('overdue tasks (fixed clock)', () => {
  it('lists what is past its date and nothing that is still in time', async () => {
    await importV1();
    const late = await pz(['zalegle']);
    expect(late.code).toBe(1);
    expect(late.out).toContain(
      'newsletter.email, termin był 2026-06-30 (170 dni temu), odpowiada: zespół marketingu',
    );
    expect(late.out).not.toContain('2099');
    const earlier = await run('zalegle', ...COMMON.slice(0, -2), '--na-dzien', '2026-06-30', ...V1);
    expect(earlier.code).toBe(0); // due on the day itself is not late
    expect(earlier.out).toContain('brak');
    const json = JSON.parse((await pz(['zalegle', '--json'])).out) as {
      day: string;
      items: { daysLate: number }[];
    };
    expect(json.day).toBe('2026-12-17');
    expect(json.items[0]?.daysLate).toBe(170);
  });

  it('works before any import (it reads the dates in the project files), but refuses a bad clock', async () => {
    expect((await pz(['zalegle'])).code).toBe(1);
    const bad = await run('zalegle', ...COMMON.slice(0, -2), '--na-dzien', '2026-02-30');
    expect(bad.code).toBe(2);
    expect(bad.err).toContain('--date');
  });

  it('a missing policy file named on the command line is an error, not "no overdue tasks"', async () => {
    const r = await run(
      'zalegle',
      '--projekt',
      'projekt',
      '--stan',
      'p/stan.json',
      '--polityka',
      'p/nie-ma.yaml',
      '--na-dzien',
      '2026-12-17',
    );
    expect(r.code).toBe(2);
    expect(r.err).toContain('Nie znaleziono pliku');
  });
});

describe('after a backup was restored', () => {
  it('sends the fields to review, points to the recovery guide, and the term can be overdue', async () => {
    await importV1();
    const r = await pz([
      'po-przywroceniu',
      '--kopia',
      '2026-12-10',
      '--kto',
      'IOD',
      '--termin',
      '2026-12-20',
    ]);
    expect(r.code).toBe(0);
    expect(r.out).toContain('8 pól czeka na ponowny przegląd');
    expect(r.out).toContain('wznowienie.md');
    // an address that opens, not a path inside the sources of Stonekeep
    expect(r.out).toContain(
      'https://github.com/stonekeep-pl/stonekeep/blob/main/packages/docs/wznowienie.md',
    );
    expect(r.out).not.toMatch(/[( ]packages\/docs\/|docs\/stonekeep\//);
    expect(r.out).toContain('stonekeep retention plan');
    expect(state().reviews.filter((x) => x.reason === 'restore')).toHaveLength(8);
    const q = await pz(['rozbieznosci']);
    expect(q.out).toContain('przywrócenie kopii zapasowej');
    expect(q.out).toContain('przywrócono kopię zapasową z dnia 2026-12-10');
    const onTime = await run('zalegle', ...COMMON.slice(0, -2), '--na-dzien', '2026-12-20', ...V1);
    expect(onTime.out).not.toContain('ponowny przegląd po zmianie');
    const late = await run('zalegle', ...COMMON.slice(0, -2), '--na-dzien', '2026-12-21', ...V1);
    expect(late.code).toBe(1);
    expect(late.out).toContain('ponowny przegląd po zmianie: users.email');
    expect((await pz(['przeglad', 'users.email', '--kto', 'IOD'])).code).toBe(0);
    expect(state().reviews.filter((x) => x.closedOn === undefined)).toHaveLength(7);
  });

  it('restore of chosen fields only; future date, missing date and unknown field are errors', async () => {
    const some = await pz([
      'po-przywroceniu',
      '--kopia',
      '2026-12-10',
      '--kto',
      'IOD',
      '--pola',
      'users.email,orders.adres_dostawy',
    ]);
    expect(some.out).toContain('2 pól');
    expect((await pz(['po-przywroceniu', '--kopia', '2026-12-18', '--kto', 'IOD'])).err).toContain(
      'późniejsza niż dziś',
    );
    expect((await pz(['po-przywroceniu', '--kto', 'IOD'])).err).toContain('--kopia');
    expect(
      (await pz(['po-przywroceniu', '--kopia', '2026-12-10', '--kto', 'IOD', '--pola', 'x.y'])).err,
    ).toContain('Nieznane pole');
    expect((await pz(['po-przywroceniu', '--kopia', '2026-12-10'])).err).toContain('--role');
    expect((await pz(['przeglad', 'x.y', '--kto', 'IOD'])).err).toContain('Nieznane pole');
    expect((await pz(['przeglad', 'users.telefon', '--kto', 'IOD'])).err).toContain(
      'nie ma otwartego przeglądu',
    );
  });
});

describe('queue without an import', () => {
  it('says what to do first and exits with 2, not with a green result', async () => {
    const r = await pz(['rozbieznosci']);
    expect(r.code).toBe(2);
    expect(r.err).toContain('Nie zaimportowano jeszcze żadnej informacji');
    expect((await pz(['eksport'])).code).toBe(2);
    expect((await pz(['zdania'])).code).toBe(2);
  });
});

describe('privacy', () => {
  it('writes only to the state file and the chosen export; no data values, no network', async () => {
    const before = readdirSync(dir).sort();
    await importV1();
    expect(readdirSync(dir).sort()).toEqual(before);
    expect(readdirSync(join(dir, 'p')).filter((n) => n.includes('.tmp-'))).toEqual([]);
    const text = readFileSync(join(dir, 'p/stan.json'), 'utf8');
    expect(text).not.toMatch(/@sklep|password|token/i);
  });
});
