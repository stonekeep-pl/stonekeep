/** `stonekeep panel`: the files for and from the agency panel. The good files are those of the contract. */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parsePublicKey, verifySignedFolder } from '@stonekeep/core/signing';
import {
  COVERAGE_CAUSES,
  NEXT_ACTIONS,
  createDefaultRegistry,
  decidedPl,
  describeNextActionPl,
} from '@stonekeep/connectors';
import { main, type Io } from '../src/index.js';

interface Assessment {
  decision: string;
  resources: { state: string; count: number | null }[];
  manualSteps: { state: string; confirmation?: { evidence: string } }[];
}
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
/**
 * Writes into the case report the sum of this run report, as `report create` would have for it;
 * without a text the sum is taken out, as in a case report of an older version.
 */
function sum(text: string | undefined): void {
  change('sprawa/raport-sprawy/zalacznik-techniczny.json', (a: { deletionSha256?: string }) => {
    if (text === undefined) delete a.deletionSha256;
    else a.deletionSha256 = sha(text);
  });
  const appendix = read('sprawa/raport-sprawy/zalacznik-techniczny.json');
  change('sprawa/raport-sprawy/manifest.json', (m: { files: { path: string; sha256: string }[] }) =>
    m.files
      .filter((f) => f.path === 'zalacznik-techniczny.json')
      .forEach((f) => (f.sha256 = sha(appendix))),
  );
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
    // The sample knows the sum of its run report, so the case report is made for the changed one.
    sum(read('sprawa/raport.json'));
    expect((await run(...CASE)).code).toBe(0);
    rmSync(at('do-panelu.json'));
    const phone = `${hint}, tel. 000 000 191`;
    change('sprawa/raport.json', (r: { hints: string[] }) => (r.hints = [phone]));
    sum(read('sprawa/raport.json'));
    expect((await run(...CASE)).err).toContain('raport.json: są tu dane osoby');
  });

  it('every text that the program puts into its instructions passes, the addresses of providers too', async () => {
    const texts = (v: unknown): string[] =>
      typeof v === 'string'
        ? [v]
        : typeof v === 'object' && v !== null
          ? Object.values(v).flatMap(texts)
          : [];
    const all = [
      // Addresses of documents are no part of an instruction.
      ...texts(createDefaultRegistry().listCapabilities()).filter((t) => !/^https?:/.test(t)),
      decidedPl(1), // the customer of the sample has the number 1
      ...NEXT_ACTIONS.flatMap((code) =>
        COVERAGE_CAUSES.map((cause) => describeNextActionPl({ code, cause })),
      ),
    ];
    expect(all.length).toBeGreaterThan(300);
    expect(all.join(' ')).toContain('privacy@getresponse.com');
    change(
      'sprawa/ocena.json',
      (o: { manualSteps: { instructionPl: string[] }[] }) =>
        (first(o.manualSteps).instructionPl = [...new Set(all)]),
    );
    const r = await run(...CASE);
    expect([r.code, r.err.includes('error')]).toEqual([0, false]);
    // The panel learns of it from the file and needs no list of its own.
    expect((JSON.parse(read('do-panelu.json')) as { dopuszczone: unknown }).dopuszczone).toEqual([
      {
        wartosc: 'privacy@getresponse.com',
        powod: 'adres obsługi GetResponse z instrukcji programu',
      },
    ]);
  });

  describe("the company's own data, let through once in the config", () => {
    const own = { 'kontakt@sklep-wisla.example': 'adres sklepu', '526-000-12-46': 'NIP sklepu' };
    const say = (text: string) =>
      change(
        'sprawa/ocena.json',
        (o: { manualSteps: { instructionPl: string[] }[] }) =>
          (first(o.manualSteps).instructionPl = [text]),
      );
    const allow = (list: Record<string, string>) =>
      put('stonekeep.config.json', JSON.stringify({ panel: { allow: list } }));

    it('without the line it is refused: the field, and how to allow it, but not the value', async () => {
      say('Napisz na kontakt@sklep-wisla.example, NIP 526-000-12-46');
      const r = await run(...CASE);
      expect(r.code).toBe(2);
      expect(r.err).toContain('ocena.json: są tu dane osoby albo inny adres');
      expect(r.err).toContain('manualSteps.instructionPl');
      expect(r.err).toContain('"panel": { "allow": {');
      expect(r.err).not.toMatch(/kontakt@|526/);
    });

    it('with the line it passes, and the panel and the person are told', async () => {
      say('Napisz na kontakt@sklep-wisla.example, NIP 526-000-12-46.');
      allow({ ...own, '000-000-00-00': 'nigdzie nie stoi' });
      const r = await run(...CASE);
      expect(r.err).not.toContain('error');
      expect(r.out).toContain('Dopuszczone w stonekeep.config.json: NIP sklepu');
      expect((JSON.parse(read('do-panelu.json')) as { dopuszczone: unknown }).dopuszczone).toEqual(
        Object.entries(own).map(([wartosc, powod]) => ({ wartosc, powod })),
      );
    });

    it.each([
      ['a longer address around it', 'jan.kontakt@sklep-wisla.example'],
      ['another domain behind it', 'kontakt@sklep-wisla.example.org'],
      ['one more digit', '526-000-12-461'],
      ['somebody else beside it', 'kontakt@sklep-wisla.example, jan.obcy@example.test'],
    ])('exactly this value: %s is refused', async (_, text) => {
      allow(own);
      say(text);
      expect((await run(...CASE)).code).toBe(2);
    });

    it('the data of the person are refused always, also when the config names them', async () => {
      allow({ 'teodozja.krzemieniecka@example.test': 'pomyłka' });
      say('teodozja.krzemieniecka@example.test');
      const r = await run(...CASE);
      expect([r.code, r.err.includes('są tu dane osoby (')]).toEqual([2, true]);
      allow({ 'kontakt@sklep-wisla.example': 'zgłosiła pani Krzemieniecka' });
      say('kontakt@sklep-wisla.example');
      expect((await run(...CASE)).err).toContain('stonekeep.config.json: są tu dane osoby');
    });
  });

  it('a report that changed after the case report was made is not signed', async () => {
    // A case report of an older version carries no sum of the run report.
    sum(undefined);
    expect((await run(...CASE)).out).toContain('nie zna sumy raportu z wykonania');
    rmSync(at('do-panelu.json'));
    sum(read('sprawa/raport.json'));
    expect((await run(...CASE)).out).toContain('to ten sam plik');
    rmSync(at('do-panelu.json'));
    put('sprawa/raport.json', `${read('sprawa/raport.json')} `);
    const r = await run(...CASE);
    expect([r.code, r.err.includes('zmienił się po przygotowaniu')]).toEqual([2, true]);
  });

  it.each<[string, (o: Assessment) => unknown]>([
    ['the verdict', (o) => (o.decision = o.decision === 'open' ? 'closable' : 'open')],
    ['a state', (o) => (first(o.resources).state = 'executed')],
    ['a count', (o) => (first(o.resources).count = 77)],
    [
      'a confirmation that only the step has',
      (o) => {
        const step = o.manualSteps.find((s) => s.confirmation !== undefined);
        if (step?.confirmation)
          step.confirmation = { ...step.confirmation, evidence: 'inna sprawa' };
      },
    ],
    ['a step that calls itself open', (o) => (first(o.manualSteps).state = 'assigned')],
  ])('an assessment that does not follow from the report is refused: %s', async (_, edit) => {
    change('sprawa/ocena.json', edit);
    const r = await run(...CASE);
    expect([r.code, r.err.includes('Ocena nie wynika z tego raportu')]).toEqual([2, true]);
  });

  it('an assessment made before the program knew a place to check is refused, with the way on', async () => {
    // Made on 19.12.2026, before GetResponse had the manual step for the lists outside the config.
    for (const f of (JSON.parse(sample('sprawa-starsza-wersja')) as Bridge).files)
      if (!f.path.startsWith('podpis-')) put(`sprawa/${f.path}`, f.text);
    const old = JSON.parse(read('sprawa/ocena.json')) as Assessment & { decision: string };
    expect(old.decision).toBe('closable');
    expect(JSON.stringify(old)).not.toContain('other_list');
    const r = await run(...CASE);
    expect(r.code).toBe(2);
    expect(r.err).toContain('Ocena nie wynika z tego raportu');
    expect(r.err).toContain('ocenę zrobiła starsza wersja programu, a ta zna więcej miejsc');
    expect(r.err).toMatch(/stonekeep(\.cmd)? request-status <raport\.json> --json/);
    expect(existsSync(at('do-panelu.json'))).toBe(false);
    // The way on: the new assessment names the places the old report is silent about, and what to do.
    const again = await run('request-status', 'sprawa/raport.json');
    expect(again.code).toBe(4);
    expect(again.out).toMatch(
      /Raport z wykonania nic nie mówi o tych miejscach: .*getresponse: [^;]*other_list[^;]*contact_activity, shop_customer; .*fakturownia: [^;]*cost_invoice/,
    );
    expect(again.out).toContain('zapisała starsza wersja programu');
    expect(again.out).toContain('Uruchom usuwanie dla tej osoby jeszcze raz');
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
    expect((await run(...without)).err).toContain('Podaj --person');
    put('osoba.txt', '\n  \n');
    expect((await run(...CASE)).err).toContain('--person jest pusty');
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

  it('a file from before: the IOD answered, and that is said; nothing else changes', async () => {
    const r = await answer();
    expect(r.out).toContain('Odpowiada: IOD');
    expect(r.out).toContain('upewnij się, że to decyzja klienta');
    expect(r.out).toContain('Opinii IOD nie ma w pliku');
  });

  it('a new file: the controller answers, the opinion of the IOD stands beside it and changes nothing', async () => {
    const old = await answer();
    const file = JSON.parse(sample('odpowiedzi')) as Record<string, unknown> & {
      answers: { role: string }[];
    };
    for (const a of file.answers) a.role = 'administrator danych';
    file['opinia'] = { role: 'IOD', ocena: 'odradzam', text: 'Odradzam Z2.', on: '2026-12-20' };
    file['uzasadnienieMimoOpinii'] = 'Kurier musi zadzwonić.';
    const r = await ask(JSON.stringify(file), sha(JSON.stringify(file)));
    expect(r.code).toBe(old.code);
    expect(r.out).toContain('Odpowiada: administrator danych');
    expect(r.out).not.toContain('upewnij się');
    expect(r.out).toContain('Opinia IOD z 2026-12-20: odradzam. Odradzam Z2.');
    expect(r.out).toContain('Administrator danych zdecydował mimo opinii: Kurier musi zadzwonić.');
    const items = (t: string) => t.split('\n').filter((l) => /^ {2}\[/.test(l));
    expect(items(r.out)).toEqual(items(old.out));
  });

  it.each<[string, unknown, RegExp]>([
    ['a fourth word', { ocena: 'zakazuję' }, /Opinia IOD w pliku/],
    ['no text', { text: ' ' }, /Opinia IOD w pliku/],
    ['another role', { role: 'programista' }, /Opinia IOD w pliku/],
    ['somebody in the text', { text: 'prosi jan.obcy@example.test' }, /dane osoby/],
  ])('an opinion that cannot be read is refused: %s', async (_, more, why) => {
    const file = JSON.parse(sample('odpowiedzi')) as Record<string, unknown>;
    const good = { role: 'IOD', ocena: 'odradzam', text: 'Odradzam Z2.', on: '2026-12-20' };
    file['opinia'] = { ...good, ...(more as object) };
    const r = await ask(JSON.stringify(file), sha(JSON.stringify(file)), '--apply');
    expect(policy()).toBe(POLICY);
    expect([r.code, why.test(r.err)]).toEqual([2, true]);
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
    ['another change', (a) => (a.inReplyTo.sha256 = sha('x')), /innej wersji zmiany/],
    ['another field than the item', (_, f) => (f.fieldId = 'users.email'), /spoza tej zmiany/],
    ['an answer given twice', (a, f) => a.answers.push(f), /dwa razy/],
    ['a decision without a reason', (_, f) => (f.reason = ' '), /uzasadnienia/],
    ['another role', (_, f) => (f.role = 'developer'), /nowszy Stonekeep/],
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

/**
 * What the panel itself wrote (commit d7de9c1, invented data), byte for byte. When one side changes the format,
 * this has to notice it. They are made again by the scenario with the panel, never by hand.
 */
describe('files that the panel really wrote', () => {
  it.each<[string, string[]]>([
    ['nie-ustalono', ['Opinii IOD nie ma w pliku', '[nie ustalono]']],
    ['same-odmowy', ['Opinia IOD z', 'odradzam', '[niedopuszczone]']],
    ['mimo-opinii', ['odradzam', 'Administrator danych zdecydował mimo opinii:', '[dopuszczone]']],
  ])('%s is read', async (name, words) => {
    const text = sample(`z-panelu/${name}`);
    put('odp.json', text);
    put('technical/szczegoly-techniczne.json', sample('z-panelu/szczegoly-techniczne'));
    const r = await run(
      ...['panel', 'odpowiedzi', 'odp.json', '--project', 'sklep-wisla'],
      ...['--technical', 'technical', '--sha256', sha(text)],
    );
    expect([r.code, r.err]).toEqual([1, '']);
    expect(r.out).toContain('Odpowiada: administrator danych');
    for (const w of words) expect(r.out).toContain(w);
    // everything that is asked about is answered
    expect(r.out).not.toContain('[brak odpowiedzi]');
  });
});
