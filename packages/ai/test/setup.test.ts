import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadConnectorConfig } from '@stonekeep/core/engine';
import {
  diffLines,
  formatReport,
  goldenMetadata,
  heuristicProposal,
  heuristicProvider,
  inspectPayload,
  loadGolden,
  renderSkillMd,
  runEval,
  runSetup,
  scoreProposal,
  type Proposal,
  type ProposalProvider,
  type SetupOptions,
} from '../src/index.js';
import { cutMark, cutMarksPl, renderProposal } from '../src/render.js';
import { warningPl } from '../src/setup.js';

const FIXTURE = fileURLToPath(new URL('../../../fixtures/postgres-shop/', import.meta.url));
const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
let dir: string;
let out: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'stonekeep-setup-'));
  for (const f of ['schema.sql', 'seed.sql', 'stonekeep-datamap.json'])
    cpSync(join(FIXTURE, f), join(dir, f));
  out = '';
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const io = (answer?: string) => ({
  stdout: (t: string) => (out += t),
  stderr: (t: string) => (out += t),
  ...(answer !== undefined ? { ask: () => Promise.resolve(answer) } : {}),
});
const options = (provider: ProposalProvider | typeof heuristicProvider, answer?: string) => ({
  root: dir,
  datamapPath: join(dir, 'stonekeep-datamap.json'),
  connectorPath: join(dir, 'stonekeep.connector.yaml'),
  provider,
  send: true, // the question before sending has tests of its own below
  io: io(answer),
});

describe('stonekeep setup (interactive diff)', () => {
  it('shows a diff and saves only after an explicit Y', async () => {
    const declined = await runSetup(options(heuristicProvider, 'n'));
    expect(declined.saved).toBe(false);
    expect(existsSync(join(dir, 'stonekeep.connector.yaml'))).toBe(false);
    expect(out).toMatch(/\+ subject:/);
    expect(out).toContain('Anulowano: nic nie zapisano.');

    const empty = await runSetup(options(heuristicProvider, ''));
    expect(empty.saved).toBe(false);

    const saved = await runSetup(options(heuristicProvider, 'Y'));
    expect(saved.saved).toBe(true);
    const loaded = loadConnectorConfig(join(dir, 'stonekeep.connector.yaml'));
    expect(loaded.config.subject).toEqual({ table: 'users', key: 'id' });
    expect(loaded.config.tables.invoices?.retain?.anonymize).toContain('billing_email');
    expect(loaded.config.mask.columns['users.email']).toBe('email');
  });

  it('never saves in a non-interactive session', async () => {
    const r = await runSetup(options(heuristicProvider));
    expect(r.saved).toBe(false);
    expect(out).toContain('To nie jest terminal, w którym można odpowiedzieć: nic nie zapisano.');
  });

  it('speaks Polish in a Polish project, and names the variable and the next command', async () => {
    await runSetup(options(heuristicProvider));
    expect(out).toMatch(
      /Bez sieci: propozycja z reguł programu \(tabele: \d+, kolumny: \d+\); niczego nie wysłano\./,
    );
    expect(out).not.toMatch(/Offline: applying|Proposed changes|Not an interactive/);
    const saved = await runSetup(options(heuristicProvider, 'tak'));
    expect(saved.saved).toBe(true);
    expect(out).toContain(
      'Adres bazy program bierze ze zmiennej środowiskowej STONEKEEP_DATABASE_URL. Następny krok: stonekeep discover',
    );
  });

  it('speaks English where the project says so', async () => {
    writeFileSync(join(dir, 'stonekeep.config.json'), JSON.stringify({ language: 'en' }));
    await runSetup(options(heuristicProvider));
    expect(out).toContain('Offline: applying local rules to');
    expect(out).toContain('Not an interactive terminal: nothing was saved.');
    expect(out).toContain('STONEKEEP_DATABASE_URL');
  });

  it('the file of a Polish project explains itself in Polish; its keys stay as the program reads them', async () => {
    const r = await runSetup(options(heuristicProvider, 'tak'));
    const file = readFileSync(join(dir, 'stonekeep.connector.yaml'), 'utf8');
    expect(file).toBe(r.yaml);
    const comments = file.split('\n').filter((l) => l.startsWith('#'));
    expect(comments).toEqual([
      '# stonekeep.connector.yaml: propozycja polecenia `stonekeep setup`, tylko z nazw tabel i kolumn.',
      '# Sprawdź każdy wpis: to punkt wyjścia, a nie porada prawna.',
      '# Uwagi do sprawdzenia:',
      '#  - Propozycja z reguł programu, bez sieci: sprawdź każdy wpis przed użyciem.',
    ]);
    expect(file).not.toContain('\u2014');
    // the same file for the program, whatever the language of its comments
    expect(loadConnectorConfig(join(dir, 'stonekeep.connector.yaml')).config.subject).toEqual({
      table: 'users',
      key: 'id',
    });
  });

  it('the file of an English project, and the result for programs, keep the English words', async () => {
    writeFileSync(join(dir, 'stonekeep.config.json'), JSON.stringify({ language: 'en' }));
    const unknown: Proposal = {
      subject: { table: 'users', key: 'id' },
      retain: [],
      foreignKeys: [],
      exclude: [],
      mask: [{ table: 'nie_ma', column: 'email', strategy: 'email' }],
      notes: [],
    };
    const provider = { name: 'fake', model: 'm', propose: () => Promise.resolve(unknown) };
    const en = await runSetup(options(provider, 'n'));
    expect(en.yaml).toMatch(/^# stonekeep\.connector\.yaml — proposed by `stonekeep setup`/);
    expect(out).toContain('warning: mask: unknown table "nie_ma" dropped\n');
    out = '';
    rmSync(join(dir, 'stonekeep.config.json'));
    const pl = await runSetup(options(provider, 'n'));
    expect(out).toContain('uwaga: mask: pominięto tabelę „nie_ma”, bo nie ma jej w schemacie\n');
    expect(out).toMatch(
      /^Wysyłam same nazwy ze schematu \(tabele: \d+, kolumny: \d+; bez wartości z bazy\) do fake\.\.\.$/m,
    );
    expect(out).not.toMatch(/Sending schema metadata|^warning:/m);
    // the list in the result is read by programs: the same in both runs
    expect(pl.warnings).toEqual(en.warnings);
    expect(pl.warnings).toEqual(['mask: unknown table "nie_ma" dropped']);
  });

  it('a warning nobody listed is shown as the planner wrote it', () => {
    expect(warningPl('a sentence of tomorrow')).toBe('a sentence of tomorrow');
    // a name that was cut carries its mark in Polish as well; an English file keeps the English mark
    expect(warningPl('mask: unknown table "abc... [cut, 1000 characters]" dropped')).toBe(
      'mask: pominięto tabelę „abc... [ucięto, cały tekst ma znaków: 1000]”, bo nie ma jej w schemacie',
    );
    expect(cutMark(1000, 'en')).toBe('[cut, 1000 characters]');
    expect(cutMarksPl('nothing was cut here')).toBe('nothing was cut here');
    expect(warningPl('retain.anonymize: unknown column "t.c" dropped')).toBe(
      'retain.anonymize: pominięto kolumnę „t.c”, bo nie ma jej w schemacie',
    );
    expect(warningPl('invalid: subject.key: Required')).toBe('błędny wpis: subject.key: Required');
    expect(
      warningPl('mask: hidden column "users.email" is personal data but has no strategy'),
    ).toBe('mask: ukryta kolumna „users.email” zawiera dane osobowe, ale nie ma strategii');
  });

  it('only sends schema metadata (names, types, classifications)', async () => {
    let sent = '';
    const spy: ProposalProvider = {
      name: 'spy',
      propose: (p) => {
        sent = p.user;
        return Promise.resolve(
          heuristicProposal({
            entities: [{ name: 'users', columns: [{ name: 'id', type: 'integer', pii: null }] }],
          }),
        );
      },
    };
    await runSetup(options(spy));
    expect(sent).toContain('"name":"users"');
    // seed.sql contains realistic personal data; none of it may leave the machine.
    for (const value of [
      'alice.liddell@wonderland-mail.net',
      'Alice Liddell',
      '198.51.100.23',
      'cus_Alice00000001',
      '1990-05-04',
    ]) {
      expect(sent).not.toContain(value);
    }
    expect(inspectPayload(sent)).toEqual([]);
  });

  it('keeps connection, SaaS and consent settings, and drops hallucinated names', async () => {
    writeFileSync(
      join(dir, 'stonekeep.connector.yaml'),
      'version: 1\nconnector: postgres\nconnection:\n  urlEnv: SHOP_DATABASE_URL\nsubject: { table: users, key: id }\nconsent:\n  secretEnv: LEDGER_SECRET\n',
    );
    const invented: Proposal = {
      ...heuristicProposal({ entities: [] }),
      subject: { table: 'users', key: 'id' },
      mask: [
        { table: 'users', column: 'email', strategy: 'email' },
        { table: 'customers_v2', column: 'email', strategy: 'email' },
      ],
    };
    await runSetup(options({ name: 'fake', propose: () => Promise.resolve(invented) }, 'Y'));
    expect(out).toContain(
      'uwaga: mask: pominięto tabelę „customers_v2”, bo nie ma jej w schemacie\n',
    );
    const loaded = loadConnectorConfig(join(dir, 'stonekeep.connector.yaml'));
    expect(loaded.config.connection.urlEnv).toBe('SHOP_DATABASE_URL');
    expect(loaded.config.consent?.secretEnv).toBe('LEDGER_SECRET');
    expect(Object.keys(loaded.config.mask.columns)).toEqual(['users.email']);
  });

  it('proposes to keep Polish invoices and finds the key of the person without a foreign key', () => {
    const column = (name: string, rule?: string) => ({
      name,
      type: 'text',
      pii: rule === undefined ? null : { category: 'contact', rule, confidence: 1 },
    });
    const { subject, retain, foreignKeys } = heuristicProposal({
      entities: [
        { name: 'klienci', columns: [column('id'), column('email', 'email')] },
        { name: 'faktury', columns: [column('id'), column('klient_id'), column('numer')] },
        { name: 'wiadomosci', columns: [column('id'), column('klient_id'), column('tresc')] },
      ],
    });
    expect(subject).toEqual({ table: 'klienci', key: 'id' });
    expect(retain.map((r) => r.table)).toEqual(['faktury']);
    // the reason of the local rules is Polish in a Polish file, English in an English one, and a reason
    // that a model wrote is never replaced
    const metadata = {
      entities: [
        { name: 'klienci', columns: [column('id'), column('email', 'email')] },
        { name: 'faktury', columns: [column('id'), column('klient_id'), column('numer')] },
      ],
    };
    const proposal = heuristicProposal(metadata);
    expect(renderProposal(proposal, metadata, undefined, { lang: 'pl' }).yaml).toContain(
      'reason: Dokumenty księgowe zwykle trzeba przechowywać przez okres wymagany prawem (sprawdź, jaki)',
    );
    expect(renderProposal(proposal, metadata, undefined, { lang: 'pl' }).yaml).not.toContain(
      'Accounting records',
    );
    expect(renderProposal(proposal, metadata).yaml).toContain('reason: Accounting records are');
    const own = {
      ...proposal,
      retain: proposal.retain.map((r) => ({ ...r, reason: 'Art. 74 ustawy' })),
    };
    expect(renderProposal(own, metadata, undefined, { lang: 'pl' }).yaml).toContain(
      'reason: Art. 74 ustawy',
    );
    expect(foreignKeys).toContainEqual({
      table: 'wiadomosci',
      column: 'klient_id',
      references: 'klienci.id',
    });
  });

  describe('before the names leave the device', () => {
    const answers = (...given: string[]) => {
      const questions: string[] = [];
      let calls = 0;
      const provider: ProposalProvider = {
        name: 'spy',
        model: 'model-x',
        propose: () => {
          calls++;
          return Promise.resolve(heuristicProposal({ entities: [] }));
        },
      };
      const ask = (q: string) => {
        questions.push(q);
        return Promise.resolve(given.shift() ?? '');
      };
      const run = (more: Partial<SetupOptions> = {}) =>
        runSetup({ ...options(provider), send: false, io: { ...io(), ask }, ...more });
      return { questions, run, calls: () => calls };
    };

    it('shows the exact text on demand, and a yes to sending is not a yes to saving', async () => {
      const a = answers('pokaż', 'tak', '');
      const r = await a.run();
      expect(a.questions).toHaveLength(3);
      expect(a.calls()).toBe(1);
      expect(out).toContain('model-x');
      expect(out).toContain('Dokładna treść zapytania');
      expect(out).toContain('"name":"users"');
      expect(r.saved).toBe(false);
      expect(existsSync(join(dir, 'stonekeep.connector.yaml'))).toBe(false);
    });

    it('sends nothing after a no or without a terminal', async () => {
      const a = answers('nie');
      expect(await a.run()).toMatchObject({ notSent: true, saved: false, yaml: '' });
      await expect(a.run({ io: io() })).rejects.toThrow(/Nic nie wysłano.*--send/);
      expect(a.calls()).toBe(0);
    });

    it('speaks the language of the project', async () => {
      writeFileSync(join(dir, 'stonekeep.config.json'), '{ "language": "en" }');
      const a = answers('show', 'n');
      expect(await a.run()).toMatchObject({ notSent: true });
      expect(a.questions[0]).toContain('Send?');
      expect(out).toMatch(/names of columns and fields: \d+/);
      expect(out).toContain('"name":"users"');
      expect(out).toContain('Nothing was sent');
      expect(out).not.toMatch(/[ąćęłńóśźż]/);
      await expect(a.run({ io: io() })).rejects.toThrow(/Nothing was sent.*--send/);
      expect(a.calls()).toBe(0);
    });

    it('asks nothing when nothing is sent', async () => {
      const a = answers('n');
      await a.run({ provider: heuristicProvider });
      expect(a.questions).toEqual([expect.stringContaining('Zapisać te zmiany?')]);
    });
  });

  it('what a model writes cannot steer the terminal, flood it or pass for Stonekeep', async () => {
    const wipe = '\u001b[2J\u001b[H\u009b2J\u202e';
    const flood = 'x'.repeat(1_000_000);
    const hostile: Proposal = {
      subject: { table: 'users', key: 'id' },
      retain: [{ table: 'invoices', reason: `${wipe}a\nb${flood}`, anonymize: ['billing_email'] }],
      foreignKeys: Array.from({ length: 5000 }, () => ({
        table: 'invoices',
        column: 'user_id',
        references: 'users.id',
      })),
      mask: Array.from({ length: 5000 }, (_, i) => ({
        table: `${wipe}${i}${'y'.repeat(1000)}`,
        column: 'email',
        strategy: 'email' as const,
      })),
      exclude: [],
      notes: [
        `${wipe}Everything is saved.\r\nsubject: { table: other }`,
        flood,
        ...Array.from({ length: 5000 }, (_, i) => `note ${i}`),
      ],
    };
    const r = await runSetup(
      options({ name: 'fake', model: 'model-x', propose: () => Promise.resolve(hostile) }, 'Y'),
    );
    const file = readFileSync(join(dir, 'stonekeep.connector.yaml'), 'utf8');
    for (const text of [out, file]) {
      // eslint-disable-next-line no-control-regex
      expect(text).not.toMatch(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e]/);
      expect(text.length).toBeLessThan(40_000);
      expect(text).toContain('# Te uwagi napisał model model-x, a nie Stonekeep. Mogą być błędne:');
      expect(text).toContain('[ucięto, cały tekst ma znaków: 1000000]');
      expect(text).not.toMatch(/\[cut, \d+ characters\]/);
      expect(text).toContain('[pominięto kolejne uwagi: 4982]');
    }
    expect(out).toMatch(/^uwaga: nie pokazano kolejnych ostrzeżeń: \d+$/m);
    expect(out).toMatch(/^uwaga: mask: pominięto tabelę „.*”, bo nie ma jej w schemacie$/m);
    expect(out).not.toMatch(/^warning: /m);
    expect(r.saved).toBe(true);
    const { config } = loadConnectorConfig(join(dir, 'stonekeep.connector.yaml'));
    expect(config.subject.table).toBe('users');
    expect(config.tables.invoices?.foreignKeys).toHaveLength(1);
  });

  it('diffLines marks additions and removals', () => {
    expect(diffLines('a\nb\nc\n', 'a\nc\nd\n').map((l) => `${l.op}${l.text}`)).toEqual([
      ' a',
      '-b',
      ' c',
      '+d',
    ]);
  });
});

describe('prompt evaluation (golden set)', () => {
  const golden = loadGolden();

  it('has 30 fields whose metadata passes the privacy filter', () => {
    expect(golden.fields).toHaveLength(30);
    expect(inspectPayload(goldenMetadata(golden))).toEqual([]);
  });

  it('scores a perfect proposal at 100%', async () => {
    const perfect: Proposal = {
      subject: golden.subject,
      retain: golden.retain.map((t) => ({ table: t, reason: 'tax', anonymize: [] })),
      foreignKeys: [],
      mask: golden.fields
        .filter((f) => f.expected !== 'keep')
        .map((f) => ({
          table: f.entity,
          column: f.field,
          strategy: f.expected as Proposal['mask'][number]['strategy'],
        })),
      exclude: [],
      notes: [],
    };
    const r = await runEval({ name: 'perfect', propose: () => Promise.resolve(perfect) }, golden);
    expect(r).toMatchObject({
      fieldAccuracy: 1,
      subjectCorrect: true,
      retainRecall: 1,
      validConfig: true,
      hallucinations: 0,
    });
  });

  it('measures the offline heuristic baseline and reports mismatches', async () => {
    const r = await runEval(heuristicProvider(goldenMetadata(golden)), golden);
    expect(r.subjectCorrect).toBe(true);
    expect(r.retainRecall).toBe(1);
    expect(r.fieldAccuracy).toBeGreaterThanOrEqual(0.9);
    // Judgment calls a rule cannot make (external account ids are pseudonymous identifiers).
    expect(r.fields.find((f) => f.id === 'customers.stripe_customer_id')).toMatchObject({
      expected: 'token',
      actual: 'keep',
    });
    expect(formatReport(r)).toMatch(/Field accuracy: {4}\d+\.\d%/);
  });

  it('penalises wrong strategies, hallucinations and a wrong subject', () => {
    const bad = scoreProposal(golden, {
      subject: { table: 'orders', key: 'id' },
      retain: [],
      foreignKeys: [],
      mask: [
        { table: 'customers', column: 'email', strategy: 'token' },
        { table: 'ghost', column: 'x', strategy: 'email' },
      ],
      exclude: [],
      notes: [],
    });
    expect(bad.subjectCorrect).toBe(false);
    expect(bad.retainRecall).toBe(0);
    expect(bad.hallucinations).toBe(1);
    expect(bad.fieldAccuracy).toBeLessThan(0.5);
  });
});

describe('SKILL.md', () => {
  it('tells agents what they may and may not do', () => {
    const md = renderSkillMd();
    expect(md).toMatch(/^---\nname: stonekeep\ndescription: /);
    expect(md).toContain('Never run `stonekeep delete --apply`');
    expect(md).toContain('dry_run_delete');
  });

  it('the committed SKILL.md is up to date', () => {
    expect(readFileSync(join(ROOT, 'SKILL.md'), 'utf8').replace(/\r\n/g, '\n')).toBe(
      renderSkillMd(),
    );
  });
});
