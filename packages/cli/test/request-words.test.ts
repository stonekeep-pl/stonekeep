/**
 * What the summary of a request says when nobody has the key, where a dry run sends the reader for its
 * questions, and what is said of a rule of keeping on a table that nothing links to the person.
 */
import { afterEach, describe, expect, it } from 'vitest';
import type { RequestAssessment } from '@stonekeep/connectors';
import { GUESSED_REASON, ruleWithoutLinkPl, setFileRules } from '../src/engine-commands.js';
import { printRequestAssessment } from '../src/request-status-command.js';
import { openLines } from '../src/scan-text.js';

const printed = (
  r: RequestAssessment,
  asked: boolean,
  run?: { dryRun?: boolean; nobody?: boolean; pilot?: boolean },
): string => {
  let out = '';
  const io = { stdout: (t: string) => (out += t), stderr: () => {}, cwd: '.', env: {} };
  printRequestAssessment(r, io, 'raport-1', '', undefined, asked, run);
  return out;
};

const NOBODY: RequestAssessment = {
  version: 1,
  decision: 'simulation',
  canConfirm: false,
  resources: [
    {
      connector: 'postgres',
      resource: '*',
      state: 'unknown',
      reason: 'subject_not_found',
      count: null,
    },
    { connector: 'postgres', resource: 'karty_lojalnosciowe', state: 'retained', count: null },
    { connector: 'postgres', resource: 'Invoice', state: 'unknown', count: null },
  ],
  nextActions: [
    { code: 'check_subject_key', connector: 'postgres' },
    { code: 'approve_retention', connector: 'postgres', resource: 'karty_lojalnosciowe' },
  ],
} as RequestAssessment;

describe('the summary when nobody has the key', () => {
  it('names no table and no duty: only that the key has to be checked', () => {
    const out = printed(NOBODY, false, { dryRun: true, nobody: true });
    expect(out).toContain('Następny krok: Nie znaleziono osoby o tym kluczu');
    expect(out).not.toMatch(/karty_lojalnosciowe|Invoice|zachowano|zatwierdzenie podstawy/);
    expect(out.match(/Następny krok:/g)).toHaveLength(1);
  });

  it('with a person there, every table and every step is shown as before', () => {
    const out = printed(NOBODY, false, { dryRun: true });
    expect(out).toMatch(/karty_lojalnosciowe\s+zachowano/);
    expect(out).toContain('Uzyskaj zatwierdzenie podstawy dalszego przechowywania');
    expect(out.match(/Następny krok:/g)).toHaveLength(2);
    // `request-status` gives no run at all
    expect(printed(NOBODY, false)).toBe(out);
  });
});

describe('the trial version', () => {
  it('says that this is the plan and that nothing has to be done today', () => {
    const out = printed(NOBODY, false, { dryRun: true, pilot: true });
    expect(out).toContain('To jest sam plan. Dziś nic więcej nie trzeba robić.');
    expect(out).not.toMatch(/Wniosek|Następny krok/);
    // a run that waits for answers still says what to do
    expect(printed(NOBODY, true, { dryRun: true, pilot: true })).toContain('Następny krok');
  });
});

describe('a guessed reason', () => {
  it('is called a guess, with the place for the real one', () => {
    expect(
      GUESSED_REASON.test(
        'Dokumenty księgowe zwykle trzeba przechowywać przez okres wymagany prawem (sprawdź, jaki)',
      ),
    ).toBe(true);
    expect(
      GUESSED_REASON.test(
        'Accounting records are usually subject to statutory retention (verify the period)',
      ),
    ).toBe(true);
    expect(GUESSED_REASON.test('Ustawa o rachunkowości, art. 74')).toBe(false);
  });
});

describe('a run that waits for answers', () => {
  const WAITS = {
    version: 1,
    decision: 'simulation',
    canConfirm: false,
    resources: [],
    nextActions: [{ code: 'start_connector', connector: 'postgres' }],
  } as RequestAssessment;

  it('a dry run says the questions are above, and never sends the reader to a dry run', () => {
    const out = printed(WAITS, true, { dryRun: true });
    expect(out).toContain('Odpowiedz na pytania o tę bazę (są wypisane wyżej), potem uruchom');
    expect(out).not.toContain('próba bez --apply');
  });

  it('a real run still says where the questions are shown', () => {
    expect(printed(WAITS, true, { dryRun: false })).toContain('pokazuje je próba bez --apply');
    expect(printed(WAITS, true)).toContain('pokazuje je próba bez --apply');
  });
});

describe('a rule of keeping on a table that nothing links to the person', () => {
  afterEach(() => setFileRules(undefined));

  it('is said to do nothing, with the entry that makes the link', () => {
    setFileRules({ retained: new Set(['Invoice']), subject: 'User' });
    const line = ruleWithoutLinkPl('Invoice', ['buyerEmail']);
    expect(line).toContain(
      'reguła „retain” tabeli Invoice z stonekeep.connector.yaml nic tu nie robi',
    );
    expect(line).toContain(
      'tables: { Invoice: { foreignKeys: [{ column: buyerEmail, references: User.<kolumna z tą samą wartością> }] } }',
    );
    // without a known column the entry leaves both places open
    expect(ruleWithoutLinkPl('Invoice')).toContain('column: <kolumna>, references: User.<kolumna>');
  });

  it('a table without such a rule, and a run that read no file, get no line', () => {
    setFileRules({ retained: new Set(['Invoice']), subject: 'User' });
    expect(ruleWithoutLinkPl('Session', ['ip'])).toBe('');
    setFileRules(undefined);
    expect(ruleWithoutLinkPl('Invoice', ['buyerEmail'])).toBe('');
  });
});

describe('where a pasted line goes', () => {
  const at = { file: 'db/1.sql', line: 1 };
  const waiting = {
    toCheck: [],
    notChecked: [],
    notAssessed: [{ table: 'produkty', columns: ['nazwa', 'cena'], location: at }],
    passedOver: [],
  };

  it('a whole example of overrides with two lines and the comma is printed once, and it is valid JSON', () => {
    const out = openLines(waiting, 'pl');
    expect(out.split('Gdzie wkleić wiersz')).toHaveLength(2);
    const example = out.slice(out.indexOf('  "overrides": {'), out.indexOf('\n  }') + 4);
    const parsed = JSON.parse(`{${example}}`) as { overrides: Record<string, unknown> };
    expect(Object.keys(parsed.overrides)).toHaveLength(2);
    expect(example).toMatch(/\},\n {4}"/);
    // the example is no offered line: nobody may settle a column by copying it
    expect(example).not.toContain('"ignore"');
    expect(example).not.toMatch(/produkty|klienci|zamowienia/);
    expect(openLines(waiting, 'en')).toContain('Where a line goes');
  });

  it('with nothing to settle there is no example', () => {
    const none = { toCheck: [], notChecked: [], notAssessed: [], passedOver: [] };
    expect(openLines(none, 'pl')).not.toContain('Gdzie wkleić');
  });
});
