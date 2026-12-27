import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';
import { check } from '../src/check.js';
import { resolveConfig } from '../src/config.js';
import { createDataMap, parseDataMap, serializeDataMap } from '../src/datamap.js';
import { StonekeepError } from '../src/errors.js';
import {
  POLICY_FILENAME,
  draftPolicy,
  expiredExceptions,
  isExcepted,
  parsePolicy,
  policyGaps,
  readPolicy,
  serializePolicy,
} from '../src/policy.js';
import type { DataPolicy, PolicyException } from '../src/review-types.js';
import { scan } from '../src/scanner.js';
import type { DataMap, DataMapField } from '../src/types.js';

const dir = mkdtempSync(join(tmpdir(), 'stonekeep-policy-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const field = (id: string, category = 'contact'): DataMapField => ({
  id,
  entity: id.split('.')[0] ?? id,
  field: id.split('.').slice(1).join('.'),
  category,
  rule: 'test',
  confidence: 0.9,
  source: 'sql',
  location: { file: 'schema.sql', line: 1 },
});
const map = (...ids: string[]): DataMap => createDataMap(ids.map((id) => field(id)));

/** The refusal as the user sees it. */
function refusal(yaml: string): string {
  try {
    parsePolicy(yaml, 'p.yaml');
  } catch (error) {
    expect(error).toBeInstanceOf(StonekeepError);
    expect((error as StonekeepError).code).toBe('CONFIG');
    return (error as StonekeepError).message;
  }
  throw new Error('the policy was accepted');
}

const FULL = `version: 1
blocking: [recipient-added, decision-missing]
fields:
  users.numer_pesel:
    purpose: wystawienie faktury
    owner: zespół rozliczeń
    category: government_id
    reviewBy: 2027-01-31
    recipients: [księgowość, kurier, kurier]
    activity: faktury
  users.email:
    purpose: potwierdzenie zamówienia
    owner: zespół zamówień
    recipients: []
exceptions:
  - field: users.phone
    rule: decision-missing
    reason: pole z migracji, do usunięcia
    approvedBy: inspektor ochrony danych
    expiresOn: 2026-12-31
`;

describe('parsePolicy', () => {
  it('reads every part and puts it in one order', () => {
    const policy = parsePolicy(FULL, 'p.yaml');
    expect(Object.keys(policy.fields)).toEqual(['users.email', 'users.numer_pesel']);
    expect(policy.blocking).toEqual(['decision-missing', 'recipient-added']);
    expect(policy.fields['users.numer_pesel']).toEqual({
      purpose: 'wystawienie faktury',
      owner: 'zespół rozliczeń',
      category: 'government_id',
      reviewBy: '2027-01-31',
      recipients: ['księgowość', 'kurier'].sort(),
      activity: 'faktury',
    });
    expect(policy.exceptions[0]?.expiresOn).toBe('2026-12-31');
  });

  it('asks and does not block by default', () => {
    const empty = { version: 1, blocking: [], fields: {}, exceptions: [] };
    expect(parsePolicy('version: 1', 'p')).toEqual(empty);
    expect(parsePolicy('version: 1\nblocking:\nfields:\nexceptions:\n', 'p')).toEqual(empty);
  });

  it('tells an empty value (no decision) from an empty list (nobody receives the field)', () => {
    const { fields } = parsePolicy(
      'version: 1\nfields:\n  a.b:\n  a.c: {purpose: , owner: " ", recipients: }\n  a.d: {recipients: []}',
      'p',
    );
    expect(fields['a.b']).toEqual({});
    expect(Object.keys(fields['a.c'] ?? { x: 1 })).toEqual([]);
    expect(fields['a.d']).toEqual({ recipients: [] });
  });

  it('gives the same policy for any order of the same content', () => {
    const shuffled = `exceptions:
  - {expiresOn: 2026-12-31, approvedBy: inspektor ochrony danych, rule: decision-missing, field: users.phone, reason: "pole z migracji, do usunięcia"}
fields:
  users.email: {recipients: [], owner: zespół zamówień, purpose: potwierdzenie zamówienia}
  users.numer_pesel: {activity: faktury, recipients: [kurier, księgowość], reviewBy: "2027-01-31", category: government_id, owner: zespół rozliczeń, purpose: wystawienie faktury}
blocking: [decision-missing, recipient-added, decision-missing]
version: 1
`;
    const a = serializePolicy(parsePolicy(FULL, 'p'));
    expect(serializePolicy(parsePolicy(shuffled, 'p'))).toBe(a);
  });

  it('refuses a legal basis and any other key it does not know', () => {
    const message = refusal('version: 1\nfields:\n  a.b:\n    legalBasis: consent\nextra: 1');
    expect(message).toContain('line 4: fields.*: unknown key');
    expect(message).toContain('line 5: unknown key');
    expect(message).not.toContain('legalBasis');
  });

  it.each([
    ['another version', 'version: 2', 'line 1: version: must be 1'],
    ['a version as text', 'version: "1"', 'must be 1'],
    ['no version', 'fields: {}', 'version'],
    ['an empty file', '', 'the file is empty'],
    ['only comments', '# nic\n', 'the file is empty'],
    ['a list', '- 1', 'expected object, got array'],
    ['an unknown rule', 'version: 1\nblocking: [all]', 'line 2: blocking.0: must be one of'],
    ['an impossible date', 'version: 1\nfields: {a.b: {reviewBy: 2026-02-30}}', 'YYYY-MM-DD'],
    ['a date with a time', 'version: 1\nfields: {a.b: {reviewBy: 2026-02-03T10:00}}', 'YYYY-MM-DD'],
    ['a year without an end', 'version: 1\nfields: {a.b: {reviewBy: 9999-12-31}}', '2000 and 2099'],
    ['a number as owner', 'version: 1\nfields: {a.b: {owner: 12}}', 'put the value in quotes'],
    [
      'an activity that is no id',
      'version: 1\nfields: {a.b: {activity: Obsługa kont}}',
      'activity',
    ],
    ['a category that is no id', 'version: 1\nfields: {a.b: {category: Dane}}', 'snake_case'],
    ['a terminal escape', 'version: 1\nfields: {a.b: {recipients: ["\\e[2K"]}}', 'control'],
  ])('refuses %s', (_name, yaml, expected) => {
    expect(refusal(yaml)).toContain(expected);
  });

  const exception = (changes: Record<string, unknown>): string =>
    JSON.stringify({
      version: 1,
      exceptions: [
        {
          field: 'a.b',
          rule: 'field-added',
          reason: 'migracja',
          approvedBy: 'zespół danych',
          expiresOn: '2026-12-31',
          ...changes,
        },
      ],
    });

  it('needs every part of an exception', () => {
    expect(parsePolicy(exception({}), 'p').exceptions).toHaveLength(1);
    for (const key of ['field', 'rule', 'reason', 'approvedBy', 'expiresOn']) {
      expect(refusal(exception({ [key]: undefined }))).toContain(
        `exceptions.0.${key}: is required`,
      );
      expect(refusal(exception({ [key]: null }))).toContain(`exceptions.0.${key}`);
      expect(refusal(exception({ [key]: ' ' }))).toContain(`exceptions.0.${key}`);
    }
  });

  it('does not let one exception hide the end of another', () => {
    expect(refusal(exception({ rule: 'exception-expired' }))).toContain('renew it');
  });

  it('refuses an e-mail address and does not repeat it', () => {
    const address = 'jan.testowy@example.com';
    for (const message of [
      refusal(`version: 1\nfields:\n  a.b:\n    owner: ${address}`),
      refusal(`version: 1\nfields: {a.b: {recipients: ["Jan <${address}>"]}}`),
      refusal(exception({ approvedBy: address })),
    ]) {
      expect(message).toContain('must not contain an e-mail address');
      expect(message).not.toContain('testowy');
    }
  });
});

describe('hostile or surprising YAML', () => {
  it('keeps dates, "no" and numeric-looking ids as text', () => {
    const { fields } = parsePolicy(
      'version: 1\nfields:\n  no: {owner: NO, purpose: yes, reviewBy: 2026-10-01}\n  1.10: {owner: off}',
      'p',
    );
    expect(fields['no']).toEqual({ owner: 'NO', purpose: 'yes', reviewBy: '2026-10-01' });
    expect(Object.keys(fields)).toEqual(['1.10', 'no']);
  });

  it.each([
    ['the YAML 1.1 directive', '%YAML 1.1\n---\nversion: 1', '%YAML directive'],
    ['a tag', 'version: 1\nfields: {a.b: {reviewBy: !!timestamp 2026-01-01}}', 'tags'],
    ['a tag on a map', 'version: 1\nfields: !!omap []', 'tags'],
    ['a duplicate field', 'version: 1\nfields:\n  a.b: {}\n  "a.b": {}', 'line 4: duplicate key'],
    ['a duplicate section', 'version: 1\nblocking: []\nblocking: []', 'line 3: duplicate key'],
    ['an anchor', 'version: 1\nfields: {a.b: &x {}}', 'anchors'],
    ['an alias', 'version: 1\nfields:\n  a.b: &x {}\n  a.c: *x', 'line 4: YAML aliases'],
    [
      'an alias as key',
      'version: 1\nfields:\n  a.b: {owner: &k x}\n  *k : {}',
      'line 4: invalid YAML',
    ],
    ['__proto__ as a field', 'version: 1\nfields:\n  __proto__: {}', 'line 3: key is not allowed'],
    [
      '__proto__ at the top',
      'version: 1\n"__proto__": {blocking: []}',
      'line 2: key is not allowed',
    ],
    ['a list as key', 'version: 1\nfields:\n  ? [a, b]\n  : {}', 'line 3: invalid YAML'],
    ['a second document', 'version: 1\n---\nversion: 1', 'multiple docs'],
  ])('refuses %s', (_name, yaml, expected) => {
    expect(refusal(yaml)).toContain(expected);
  });

  it('refuses an alias bomb before anything is expanded', () => {
    const levels = Array.from({ length: 30 }, (_, i) =>
      i === 0
        ? 'l0: &l0 [x]'
        : `l${i}: &l${i} [${Array(9)
            .fill(`*l${i - 1}`)
            .join(', ')}]`,
    );
    expect(refusal(`version: 1\n${levels.join('\n')}`)).toContain('aliases');
  });

  it('refuses deep nesting and an oversized file', () => {
    expect(refusal(`version: 1\nfields: ${'['.repeat(20_000)}`)).toMatch(/invalid YAML|nested/);
    expect(refusal(`version: 1\n#${'x'.repeat(5 * 1024 * 1024)}`)).toContain('too large');
  });

  it('says which limit a large policy met and what to do, below the size that costs half a minute', () => {
    const said = refusal(`version: 1\n#${'x'.repeat(3 * 1024 * 1024 + 1)}`);
    expect(said).toMatch(/more than 3 MB, the limit for the policy of a project/);
    expect(said).toContain('Check that it is the right file');
    expect(() => parsePolicy(`version: 1\n#${'x'.repeat(3 * 1024 * 1024 - 100)}`)).not.toThrow();
  });

  it('does not quote the file in a syntax error and limits the list', () => {
    const broken = refusal('version: 1\nfields: {a.b: "tajna wartosc"\nx');
    expect(broken).toContain('line 3: invalid YAML');
    expect(broken).not.toContain('tajna');
    const many = refusal(
      `version: 1\n${Array.from({ length: 500 }, (_, i) => `tajne${i}: 1`).join('\n')}`,
    );
    expect(many.split('\n')).toHaveLength(22);
    expect(many).toContain('and 480 more');
    expect(many).not.toContain('tajne');
  });

  it('has no inherited decisions', () => {
    const { fields } = parsePolicy('version: 1\nfields: {constructor: {owner: zespół}}', 'p');
    expect(fields['constructor']).toEqual({ owner: 'zespół' });
    expect('toString' in fields).toBe(false);
  });
});

describe('readPolicy', () => {
  it('reads UTF-8 and UTF-16 with a byte order mark', () => {
    const path = join(dir, 'encodings.yaml');
    const expected = parsePolicy(FULL, 'p');
    for (const bytes of [
      Buffer.from(`\uFEFF${FULL}`, 'utf8'),
      Buffer.from(`\uFEFF${FULL}`, 'utf16le'),
      Buffer.from(FULL.replaceAll('\n', '\r\n'), 'utf8'),
    ]) {
      writeFileSync(path, bytes);
      expect(readPolicy(path)).toEqual(expected);
    }
  });

  it('refuses a missing, binary or unreadable file', () => {
    expect(() => readPolicy(join(dir, 'missing.yaml'))).toThrow(/Policy not found/);
    const binary = join(dir, 'binary.yaml');
    writeFileSync(binary, Buffer.from([1, 0, 2, 0]));
    expect(() => readPolicy(binary)).toThrow(/not a text file/);
    expect(() => readPolicy(dir)).toThrow(StonekeepError);
  });
});

describe('serializePolicy', () => {
  it('gives a file that reads back as the same policy', () => {
    const policy: DataPolicy = {
      version: 1,
      blocking: ['review-overdue', 'field-added'],
      fields: {
        'b.ż: #': { purpose: 'linia: 1\nlinia 2', owner: 'no', reviewBy: '2026-10-01' },
        'a."x"\n.y': { recipients: ['ż', 'a', 'a'], owner: undefined },
        '1.10': {},
      },
      exceptions: [],
    };
    const text = serializePolicy(policy);
    const back = parsePolicy(text, 'p');
    expect(serializePolicy(back)).toBe(text);
    expect(back.fields['b.ż: #']).toEqual(policy.fields['b.ż: #']);
    expect(back.fields['a."x"\n.y']).toEqual({ recipients: ['a', 'ż'] });
    expect(back.blocking).toEqual(['field-added', 'review-overdue']);
    // a YAML 1.1 reader sees the same text
    const old = parseYaml(text, { version: '1.1' }) as DataPolicy;
    expect(old.fields['b.ż: #']).toEqual(policy.fields['b.ż: #']);
  });

  it('does not change its input and sorts exceptions', () => {
    const e = (expiresOn: string): PolicyException => ({
      field: 'a.b',
      rule: 'field-added',
      reason: 'r',
      approvedBy: 'zespół',
      expiresOn,
    });
    const list = [e('2027-01-01'), e('2026-01-01')];
    const policy: DataPolicy = { version: 1, blocking: [], fields: {}, exceptions: list };
    const text = serializePolicy(policy);
    expect(text.indexOf('2026-01-01')).toBeLessThan(text.indexOf('2027-01-01'));
    expect(list[0]?.expiresOn).toBe('2027-01-01');
    expect(serializePolicy({ ...policy, exceptions: [...list].reverse() })).toBe(text);
  });
});

describe('draftPolicy', () => {
  const fields = [field('users.numer_pesel', 'government_id'), field('users.email')];

  it('lists every field without deciding anything', () => {
    const text = draftPolicy({ version: 1, fields });
    const policy = parsePolicy(text, 'p');
    expect(policy).toEqual({
      version: 1,
      blocking: [],
      fields: { 'users.email': {}, 'users.numer_pesel': {} },
      exceptions: [],
    });
    expect(policyGaps({ map: { version: 1, fields }, policy }).undecided).toHaveLength(2);
    expect(text).toContain(
      '# Wykryta kategoria: government_id\n  users.numer_pesel:\n    purpose:\n',
    );
    expect(text).toContain('Podstawy prawnej tu nie wpisujecie');
  });

  it('does not depend on the order of the map and stays readable with odd names', () => {
    const odd = [...fields, field('1.10'), field('a: #.b'), field('x.y\nversion: 2', 'a\nb: c')];
    const text = draftPolicy({ version: 1, fields: odd });
    expect(draftPolicy({ version: 1, fields: [...odd].reverse() })).toBe(text);
    expect(Object.keys(parsePolicy(text, 'p').fields)).toHaveLength(5);
    expect(parsePolicy(draftPolicy({ version: 1, fields: [] }), 'p').fields).toEqual({});
  });
});

describe('exceptions', () => {
  const e = (expiresOn: string, changes: Partial<PolicyException> = {}): PolicyException => ({
    field: 'users.phone',
    rule: 'decision-missing',
    reason: 'migracja',
    approvedBy: 'zespół danych',
    expiresOn,
    ...changes,
  });
  const policy = (...exceptions: PolicyException[]): DataPolicy => ({
    version: 1,
    blocking: ['decision-missing'],
    fields: {},
    exceptions,
  });

  it('holds until the end of its last day, then the rule applies again', () => {
    const p = policy(e('2026-12-15'));
    const ask = (today: string) => isExcepted(p, 'users.phone', 'decision-missing', today);
    expect([ask('2026-01-01'), ask('2026-12-15'), ask('2026-12-16')]).toEqual([true, true, false]);
    expect(expiredExceptions(p, '2026-12-15')).toEqual([]);
    expect(expiredExceptions(p, '2026-12-16')).toEqual(p.exceptions);
  });

  it('covers exactly one field and one rule', () => {
    const p = policy(e('2026-12-31'), e('2026-12-31', { field: '*' }));
    expect(isExcepted(p, 'users.phone', 'field-added', '2026-12-15')).toBe(false);
    expect(isExcepted(p, 'users.phone2', 'decision-missing', '2026-12-15')).toBe(false);
    expect(isExcepted(undefined, 'users.phone', 'decision-missing', '2026-12-15')).toBe(false);
  });

  it('treats a renewed exception as valid in any order', () => {
    for (const list of [
      [e('2026-01-01'), e('2027-01-01')],
      [e('2027-01-01'), e('2026-01-01')],
    ]) {
      const p = policy(...list);
      expect(isExcepted(p, 'users.phone', 'decision-missing', '2026-12-15')).toBe(true);
      expect(expiredExceptions(p, '2026-12-15')).toEqual([]);
    }
  });

  it('refuses a date it cannot compare instead of keeping an ended exception alive', () => {
    for (const today of ['', '15.12.2026', '2026-1-5', '2026-02-30', '2026-12-15T00:00:00Z']) {
      expect(() => isExcepted(policy(), 'a.b', 'field-added', today)).toThrow(StonekeepError);
      expect(() => expiredExceptions(undefined, today)).toThrow(StonekeepError);
    }
  });
});

describe('answers about keeping and informing', () => {
  it('are read, written back and refused when they are something else', () => {
    const text = `version: 1
fields:
  users.pesel:
    purpose: nie ustalono
    retention: do końca gwarancji
    noticeReview: nie ustalono
`;
    const read = parsePolicy(text);
    expect({ ...read.fields['users.pesel'] }).toEqual({
      purpose: 'nie ustalono',
      retention: 'do końca gwarancji',
      noticeReview: 'nie ustalono',
    });
    expect(parsePolicy(serializePolicy(read))).toEqual(read);
    expect(refusal(text.replace('noticeReview: nie ustalono', 'noticeReview: może'))).toContain(
      'tak, nie, nie ustalono',
    );
  });

  it('„nie ustalono” leaves the purpose missing', () => {
    const policy = parsePolicy(
      'version: 1\nfields:\n  users.email:\n    purpose: nie ustalono\n    owner: zespół\n',
    );
    expect(policyGaps({ map: map('users.email'), policy }).undecided).toEqual([
      { fieldId: 'users.email', missing: ['purpose'] },
    ]);
  });
});

describe('policyGaps', () => {
  it('lists missing decisions, dangling fields and unknown activities, sorted', () => {
    const policy = parsePolicy(
      `version: 1
fields:
  users.old: {purpose: dostawa, owner: sklep, activity: brak}
  users.email: {purpose: dostawa, owner: sklep, activity: konta}
  users.phone: {purpose: dostawa, activity: zniknela}
exceptions:
  - {field: users.ghost, rule: field-added, reason: r, approvedBy: zespół, expiresOn: 2026-12-31}
  - {field: users.gone, rule: field-removed, reason: r, approvedBy: zespół, expiresOn: 2026-12-31}
`,
      'p',
    );
    const snapshot = { map: map('users.phone', 'users.email', 'users.pesel'), policy };
    const gaps = policyGaps({ ...snapshot, activities: ['konta'] });
    expect(gaps).toEqual({
      undecided: [
        { fieldId: 'users.pesel', missing: ['purpose', 'owner'] },
        { fieldId: 'users.phone', missing: ['owner'] },
      ],
      dangling: ['users.ghost', 'users.old'],
      unknownActivities: [
        { fieldId: 'users.old', activity: 'brak' },
        { fieldId: 'users.phone', activity: 'zniknela' },
      ],
    });
    // no ROPA file: the references cannot be checked. An empty list is a known answer.
    expect(policyGaps(snapshot).unknownActivities).toEqual([]);
    expect(policyGaps({ ...snapshot, activities: [] }).unknownActivities).toHaveLength(3);
  });

  it('does not take an inherited property for a decision', () => {
    const policy: DataPolicy = { version: 1, blocking: [], fields: {}, exceptions: [] };
    expect(policyGaps({ map: map('constructor'), policy }).undecided).toHaveLength(1);
  });
});

describe('a project without a policy', () => {
  const OLD_MAP = serializeDataMap(map('users.email'));

  it('reads and writes the v1 map as before', () => {
    const old = parseDataMap(JSON.parse(OLD_MAP), 'old.json');
    expect(serializeDataMap(old)).toBe(OLD_MAP);
    expect(policyGaps({ map: old })).toEqual({
      undecided: [{ fieldId: 'users.email', missing: ['purpose', 'owner'] }],
      dangling: [],
      unknownActivities: [],
    });
  });

  it('gets the same scan and check result, with or without the file next to the map', () => {
    writeFileSync(
      join(dir, 'schema.sql'),
      'CREATE TABLE users (id int, email text, numer_pesel text);',
    );
    const config = resolveConfig(dir, {});
    // the policy is one more YAML file in the folder, so only the file count may differ
    const run = () => ({ ...check(config, scanned), filesScanned: 0 });
    const scanned = createDataMap(scan(config).fields);
    const before = run();
    expect(before.ok).toBe(true);
    expect(before.detected).toBeGreaterThan(0);
    const path = join(dir, POLICY_FILENAME);
    for (const text of [draftPolicy(scanned), FULL, 'fields: {broken']) {
      writeFileSync(path, text);
      expect(run()).toEqual(before);
      expect(readFileSync(path, 'utf8')).toBe(text);
    }
  });
});
