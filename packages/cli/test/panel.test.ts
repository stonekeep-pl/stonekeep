/** `stonekeep panel`: the files for and from the agency panel. The good files are those of the contract. */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parsePublicKey, verifySignedFolder } from '@stonekeep/core/signing';
import { main, type Io } from '../src/index.js';

interface Bridge {
  project: string;
  files: { path: string; sha256: string; text: string }[];
}
const sample = (name: string): string =>
  readFileSync(fileURLToPath(new URL(`./most/${name}.json`, import.meta.url)), 'utf8');
const sha = (t: string): string => createHash('sha256').update(t).digest('hex');
const PERSON = ['teodozja.krzemieniecka@example.test', 'Teodozja Krzemieniecka', '1'];

let dir: string;
const at = (...p: string[]): string => join(dir, ...p);
const read = (path: string): string => readFileSync(at(path), 'utf8');
const put = (path: string, text: string): void => {
  mkdirSync(dirname(at(path)), { recursive: true });
  writeFileSync(at(path), text);
};
async function run(...argv: string[]) {
  let out = '';
  let err = '';
  const io: Io = { stdout: (t) => (out += t), stderr: (t) => (err += t), cwd: dir, env: {} };
  return { code: await main(argv, io), out, err };
}
/** Put the files of an example back where the commands would have written them. */
const unpack = (name: string): void => {
  for (const f of (JSON.parse(sample(name)) as Bridge).files)
    if (!f.path.startsWith('podpis-')) put(`${name}/${f.path}`, f.text);
};
/** One element that the sample surely has. */
function first<T>(list: readonly T[]): T {
  const [x] = list;
  if (x === undefined) throw new Error('the sample has changed');
  return x;
}
function change(path: string, edit: (v: never) => unknown): void {
  const v = JSON.parse(read(path)) as never;
  edit(v);
  put(path, JSON.stringify(v, null, 2));
}
const CASE = [
  ...['panel', 'plik', '--typ', 'sprawa', '--project', 'sklep-wisla'],
  ...['--raport', 'sprawa/raport.json', '--ocena', 'sprawa/ocena.json'],
  ...['--folder', 'sprawa/raport-sprawy', '--osoba', 'osoba.txt', '-o', 'do-panelu.json'],
];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'stonekeep-panel-test-'));
  unpack('sprawa');
  unpack('wydanie');
  put('osoba.txt', `${PERSON.join('\r\n')}\r\n`);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('panel plik', () => {
  it('a case: the reports byte for byte, the plan code, and the sum of the case report', async () => {
    const r = await run(...CASE);
    expect(r.err).not.toContain('error');
    expect(r.code).toBe(0);
    const text = read('do-panelu.json');
    const byPath = (files: Bridge['files']) => Object.fromEntries(files.map((f) => [f.path, f]));
    const want = byPath(
      (JSON.parse(sample('sprawa')) as Bridge).files.filter((f) => !f.path.startsWith('podpis-')),
    );
    expect(byPath((JSON.parse(text) as Bridge).files)).toEqual(want);
    expect(r.out).toContain(sha(text));
    expect(r.out).toContain('Kod planu: plan1-');
    expect(r.out).toContain('usunięcie można zamknąć');
    expect(r.out).toContain(want['raport-sprawy/manifest.json']?.sha256);
    expect(r.out).toContain('nie ma podpisu');
    for (const value of PERSON.slice(0, 2)) expect(text + r.out + r.err).not.toContain(value);
  });

  it('signs with the key of `report keygen`, over exactly these files and this project', async () => {
    expect((await run('report', 'keygen', '-o', 'klucz')).code).toBe(0);
    expect((await run(...CASE, '--key', 'klucz')).code).toBe(0);
    for (const f of (JSON.parse(read('do-panelu.json')) as Bridge).files)
      put(`z/${f.path}`, f.text);
    const v = verifySignedFolder(at('z'), { publicKey: parsePublicKey(read('klucz.pub')) });
    expect(v.problems).toEqual([]);
    expect(v.manifest?.project).toBe('sklep-wisla');
  });

  it.each([
    ['an e-mail nobody named', 'kierownik, jan.obcy@example.test'],
    ['the name of the person', 'sprawa: TEODOZJA KRZEMIENIECKA'],
    ['the customer number', 'kierownik sklepu, klient 1'],
    ['a phone number', 'kierownik sklepu, +48 000 000 191'],
  ])('refuses %s: names the place, never the value', async (_, value) => {
    change(
      'sprawa/ocena.json',
      (o: { manualSteps: { confirmation: { confirmedBy: string } }[] }) =>
        (first(o.manualSteps).confirmation.confirmedBy = value),
    );
    const r = await run(...CASE);
    expect(r.code).toBe(2);
    expect(r.err).toContain('ocena.json: są tu dane osoby');
    expect(r.err).toContain('manualSteps.confirmation.confirmedBy');
    expect(r.err).not.toMatch(/jan\.obcy|krzemieniecka|klient 1|000 191/i);
    expect(existsSync(at('do-panelu.json'))).toBe(false);
  });

  it('a long text does not stop the search for the person', async () => {
    const long = `nr${' '.repeat(300_000)}`;
    change('sprawa/ocena.json', (o: Record<string, unknown>) => (o['uwaga'] = long));
    expect((await run(...CASE)).code).toBe(0);
  }, 10_000);

  it('the code of a partly failed run passes, a phone number beside it does not', async () => {
    const code =
      '663f584d-3e7c-4131-b26e-abd862a53149.739.1797716875235.fakturownia,payu.f600401732a8b16702f268bcfa7eed28';
    const hint = `Uruchom razem z --finish-earlier-erasure ${code}`;
    change('sprawa/raport.json', (r: { hints: string[] }) => (r.hints = [hint]));
    expect((await run(...CASE)).code).toBe(0);
    rmSync(at('do-panelu.json'));
    const phone = `${hint}, tel. 000 000 191`;
    change('sprawa/raport.json', (r: { hints: string[] }) => (r.hints = [phone]));
    expect((await run(...CASE)).err).toContain('raport.json: są tu dane osoby');
  });

  it('refuses a key that stands twice: the first value would hide from everybody', async () => {
    const twice = read('sprawa/ocena.json').replace(
      '{',
      '{"uwaga": "jan.obcy@example.test", "uwaga": "",',
    );
    put('sprawa/ocena.json', twice);
    const r = await run(...CASE);
    expect([r.code, r.err.includes('ten sam klucz stoi dwa razy')]).toEqual([2, true]);
  });

  it('refuses the case files of another client, whatever part says so', async () => {
    const r = await run(...CASE.map((a) => (a === 'sklep-wisla' ? 'ksiegarnia-fala' : a)));
    expect([r.code, existsSync(at('do-panelu.json'))]).toEqual([2, false]);
    expect(r.err).toContain('manifest.json jest „sklep-wisla”, a --project to „ksiegarnia-fala”');
    // Only the manifest names another project; it carries the sums and has none of its own.
    change('sprawa/raport-sprawy/manifest.json', (m: { project: string }) => (m.project = 'obcy'));
    expect((await run(...CASE)).err).toContain('innego projektu');
  });

  it('a signed file binds raport.json and ocena.json: one changed byte is noticed', async () => {
    await run('report', 'keygen', '-o', 'klucz');
    expect((await run(...CASE, '--key', 'klucz')).code).toBe(0);
    for (const f of (JSON.parse(read('do-panelu.json')) as Bridge).files)
      put(`z/${f.path}`, f.text);
    const publicKey = parsePublicKey(read('klucz.pub'));
    for (const path of ['raport.json', 'ocena.json']) {
      const before = read(`z/${path}`);
      put(`z/${path}`, before.replace('{', '{ '));
      expect(verifySignedFolder(at('z'), { publicKey }).problems).toEqual([
        { code: 'changed_file', path },
      ]);
      put(`z/${path}`, before);
    }
    expect(verifySignedFolder(at('z'), { publicKey }).ok).toBe(true);
  });

  it('says that an identifier of one or two digits cannot be recognised safely', async () => {
    expect((await run(...CASE)).err).toContain('z jednej lub dwóch cyfr');
    put('osoba.txt', '4471\n');
    rmSync(at('do-panelu.json'));
    expect((await run(...CASE)).err).not.toContain('z jednej lub dwóch cyfr');
  });

  it('a customer whose surname is the name of the shop does not stop every file', async () => {
    put('osoba.txt', 'Katarzyna Wisła\n');
    const r = await run(...CASE);
    expect([r.code, r.err.includes('stoi też w nazwie klienta')]).toEqual([0, true]);
    rmSync(at('do-panelu.json'));
    change(
      'sprawa/ocena.json',
      (o: Record<string, unknown>) => (o['uwaga'] = 'p. Wisła Katarzyna'),
    );
    expect((await run(...CASE)).code).toBe(2);
  });

  it('looks at the names of entries too', async () => {
    change('sprawa/ocena.json', (o: Record<string, unknown>) => (o['klient 1'] = {}));
    expect((await run(...CASE)).err).toContain('ocena.json: są tu dane osoby');
  });

  it('a case needs the values to look for; an empty list is not one', async () => {
    const without = CASE.filter((a) => a !== '--osoba' && a !== 'osoba.txt');
    expect((await run(...without)).err).toContain('Podaj --osoba');
    put('osoba.txt', '\n  \n');
    expect((await run(...CASE)).err).toContain('--osoba jest pusty');
  });

  it.each<[string, () => void, RegExp]>([
    [
      'a case report about another run',
      () => change('sprawa/raport.json', (r: { id: string }) => (r.id = 'inny')),
      /inne wykonanie/,
    ],
    [
      'a report of an export',
      () => change('sprawa/raport.json', (r: { operation: string }) => (r.operation = 'export')),
      /nie jest raportem z usunięcia/,
    ],
    [
      'an assessment of something else',
      () => change('sprawa/ocena.json', (o: { resources: unknown[] }) => o.resources.pop()),
      /innego wykonania/,
    ],
    [
      'a report changed afterwards',
      () =>
        change(
          'sprawa/raport-sprawy/raport-dla-klienta.json',
          (r: { openCount: number }) => (r.openCount = 0),
        ),
      /zmienił się po przygotowaniu/,
    ],
  ])('refuses %s', async (_, prepare, why) => {
    prepare();
    const r = await run(...CASE);
    expect([r.code, existsSync(at('do-panelu.json'))]).toEqual([2, false]);
    expect(r.err).toMatch(why);
  });

  const other = (typ: string, ...more: string[]) =>
    run('panel', 'plik', '--typ', typ, '--project', 'sklep-wisla', '--folder', typ, ...more);

  it('a release: the sum the IOD answers to; details of another report are refused', async () => {
    const r = await other('wydanie', '--technical', 'wydanie', '-o', 'w.json');
    expect(r.code).toBe(0);
    expect(r.out).toContain(sha(read('wydanie/szczegoly-techniczne.json')));
    change(
      'wydanie/szczegoly-techniczne.json',
      (d: { clientReport: string }) => (d.clientReport = sha('x')),
    );
    const bad = await other('wydanie', '--technical', 'wydanie', '-o', 'w2.json');
    expect(bad.err).toContain('z dwóch różnych poleceń');
    change('wydanie/raport-wydania.json', (d: { state: string }) => (d.state = 'settled'));
    const edited = await other('wydanie', '--technical', 'wydanie', '-o', 'w3.json');
    expect(edited.err).toContain('zmienił się po przygotowaniu');
  });

  it('a questionnaire, and never over a file that is there', async () => {
    unpack('ankieta');
    expect((await other('ankieta', '-o', 'a.json')).code).toBe(0);
    const before = read('a.json');
    expect((await other('ankieta', '-o', 'a.json')).code).toBe(2);
    expect(read('a.json')).toBe(before);
  });
});

interface Answer {
  fieldId: string;
  decision: string;
  reason: string;
  role: string;
  policy?: Record<string, unknown>;
}
interface Answers {
  project: string;
  inReplyTo: { sha256: string };
  answers: Answer[];
}

describe('panel odpowiedzi', () => {
  const POLICY =
    '# Nasze decyzje.\nversion: 1\nfields:\n  users.email:\n    purpose: konto # zostaje\n';
  const policy = (): string => read('stonekeep.policy.yaml');
  const FILE = ['panel', 'odpowiedzi', 'odp.json', '--project', 'sklep-wisla'];
  const ask = (text: string, sum: string, ...more: string[]) => {
    put('odp.json', text);
    return run(...FILE, '--technical', 'wydanie', '--sha256', sum, ...more);
  };
  const answer = (edit: (a: Answers) => unknown = () => undefined, ...more: string[]) => {
    const a = JSON.parse(sample('odpowiedzi')) as Answers;
    edit(a);
    const text = JSON.stringify(a);
    return ask(text, sha(text), ...more);
  };
  const allowAll = (a: Answers): void => {
    for (const x of a.answers) x.decision = 'dopuszczone';
  };
  beforeEach(() => put('stonekeep.policy.yaml', POLICY));

  it('only shows; --apply writes the allowed field and keeps the comments', async () => {
    const shown = await answer();
    expect(shown.code).toBe(1); // the IOD did not allow two of the items
    expect(shown.out).toContain('Niczego nie zapisano');
    expect(policy()).toBe(POLICY);
    const done = await answer(undefined, '--apply');
    expect(done.code).toBe(1);
    expect(done.out).toContain('Nie dowodzi, kto go przygotował');
    expect(done.out).toMatch(/plik z 20\d\d-\d\d-\d\dT/);
    const noted = await answer((a) => Object.assign(a, { podpisPlikuWydania: 'bez podpisu' }));
    expect(noted.out).toContain('Podpis pliku o wydaniu, według panelu: bez podpisu');
    for (const part of ['# Nasze decyzje.', 'purpose: konto # zostaje', 'Kurier Bałtyk'])
      expect(policy()).toContain(part);
    expect(policy()).toContain('orders.telefon_odbiorcy:');
    expect(policy()).not.toContain('users.pesel');
    expect((await answer(undefined, '--apply')).code).toBe(1); // the same answer again is no conflict
  });

  it('a text from the file cannot move the cursor of the terminal', async () => {
    const r = await answer((a) => (first(a.answers).reason = 'tak\u001b[2Jdalej'));
    expect(r.out).not.toContain('\u001b');
  });

  it('a missing answer stays open', async () => {
    const r = await answer((a) => (a.answers = a.answers.slice(0, 1)));
    expect([r.code, r.out.match(/brak odpowiedzi/g)?.length]).toEqual([1, 3]);
  });

  it('an item that is only shown needs no answer', async () => {
    const file = 'wydanie/szczegoly-techniczne.json';
    change(file, (d: { entries: { decision: string }[] }) => {
      for (const e of d.entries) e.decision = 'show';
    });
    const r = await answer((a) => {
      a.answers = [];
      a.inReplyTo.sha256 = sha(read(file));
    });
    expect([r.code, r.out.includes('brak odpowiedzi')]).toEqual([0, false]);
  });

  it('"nie ustalono" stays open', async () => {
    const r = await answer((a) => {
      allowAll(a);
      first(a.answers).decision = 'nie ustalono';
      first(a.answers).reason = '';
    }, '--apply');
    expect(r.code).toBe(1);
    expect(policy()).toBe(POLICY);
  });

  it('the IOD does not lift a ban of the client; without one everything allowed gives 0', async () => {
    const banned = await answer(allowAll);
    expect(banned.code).toBe(1);
    expect(banned.out).toContain('wyjątek wpisuje klient');
    const file = 'wydanie/szczegoly-techniczne.json';
    change(file, (d: { entries: { decision: string }[] }) => {
      for (const e of d.entries) e.decision = 'review';
    });
    const free = await answer((a) => {
      allowAll(a);
      a.inReplyTo.sha256 = sha(read(file));
    });
    expect(free.code).toBe(0);
  });

  it.each<[string, (a: Answers, first: Answer) => unknown, RegExp]>([
    ['another project', (a) => (a.project = 'ksiegarnia-fala'), /innego projektu/],
    ['another change', (a) => (a.inReplyTo.sha256 = sha('x')), /inną wersję zmiany/],
    ['another field than the item', (_, f) => (f.fieldId = 'users.email'), /spoza tej zmiany/],
    ['an answer given twice', (a, f) => a.answers.push(f), /dwa razy/],
    ['a decision without a reason', (_, f) => (f.reason = ' '), /uzasadnienia/],
    ['another role', (_, f) => (f.role = 'developer'), /roli IOD/],
    ['an unknown decision', (_, f) => (f.decision = 'chyba tak'), /Nieznana decyzja/],
    ['an unknown setting', (_, f) => (f.policy = { category: 'x' }), /nieznane ustawienie/],
    [
      'a purpose for something that is not a new field',
      (a) => {
        const ai = a.answers.find((x) => x.decision === 'niedopuszczone' && x.policy === undefined);
        Object.assign(ai ?? {}, { decision: 'dopuszczone', policy: { purpose: 'pomoc' } });
      },
      /tylko nowego pola/,
    ],
    ['an e-mail in a reason', (_, f) => (f.reason = 'prosi jan.obcy@example.test'), /dane osoby/],
  ])('refuses %s and writes nothing', async (_, edit, why) => {
    const r = await answer((a) => edit(a, first(a.answers)), '--apply');
    expect(r.code).toBe(2);
    expect(r.err).toMatch(why);
    expect(r.err).not.toContain('jan.obcy');
    expect(policy()).toBe(POLICY);
  });

  it('refuses a file that is not the one the panel gave the sum for', async () => {
    const r = await ask(sample('odpowiedzi'), sha('co innego'), '--apply');
    expect([r.code, policy()]).toEqual([2, POLICY]);
    expect(r.err).toContain('Suma pliku jest inna');
  });

  it('never replaces another decision that people already wrote down', async () => {
    const mine = `${POLICY}  orders.telefon_odbiorcy:\n    retention: 30 dni\n`;
    put('stonekeep.policy.yaml', mine);
    const r = await answer(undefined, '--apply');
    expect([r.code, policy()]).toEqual([2, mine]);
    expect(r.err).toContain('inną decyzję (retention)');
  });

  it('refuses a recipient that the client forbids for this field, and names the ban', async () => {
    const rules = (exception = ''): string =>
      `version: 1\nrevision: 2026-12-01\naiRecipients: [Asystent Fala]\nprohibitions:\n  - id: kontakt-nie-do-ai\n    categories: [contact]\n    sinks: [ai]\n    reason: umowa\n${exception}`;
    const toAi = (a: Answers): void => {
      const { policy: p = {} } = a.answers.find((x) => x.policy !== undefined) ?? {};
      p['recipients'] = ['Kurier Bałtyk', 'asystent fala'];
    };
    put('stonekeep.change-policy.yaml', rules());
    expect((await answer(undefined)).code).toBe(1); // the courier is not forbidden
    const r = await answer(toAi, '--apply');
    expect([r.code, policy()]).toEqual([2, POLICY]);
    expect(r.err).toContain('„asystent fala” zabrania zasada klienta „kontakt-nie-do-ai”');
    // Only the client lifts his own ban.
    const lifted =
      'exceptions:\n  - rule: kontakt-nie-do-ai\n    field: orders.telefon_odbiorcy\n    recipient: Asystent Fala\n    owner: klient\n    reason: pilotaż\n    expiresOn: 2099-01-31\n';
    put('stonekeep.change-policy.yaml', rules(lifted));
    expect((await answer(toAi)).code).toBe(1);
  });

  it('starts the policy file when the project has none', async () => {
    rmSync(at('stonekeep.policy.yaml'));
    await answer(undefined, '--apply');
    expect(policy()).toMatch(/^version: 1\n/);
  });
});
