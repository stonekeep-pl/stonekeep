import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { createDataMap, serializeDataMap } from '../src/datamap.js';
import { reviewChanges } from '../src/map-diff.js';
import { loadBaseSnapshot, loadSnapshot, resolveMergeBase } from '../src/review-base.js';
import type {
  DataPolicy,
  PolicyException,
  ReviewFinding,
  ReviewRule,
  ReviewSnapshot,
} from '../src/review-types.js';
import type { DataMapField } from '../src/types.js';

const today = '2026-12-15';

function field(id: string, category = 'contact', more: Partial<DataMapField> = {}): DataMapField {
  const [entity = '', ...rest] = id.split('.');
  return {
    id,
    entity,
    field: rest.join('.'),
    category,
    rule: `${category}.name`,
    confidence: 0.9,
    source: 'sql',
    location: { file: 'db/schema.sql', line: 3 },
    ...more,
  };
}
const snap = (
  fields: DataMapField[],
  policy?: Partial<DataPolicy>,
  more: Partial<ReviewSnapshot> = {},
): ReviewSnapshot => ({
  map: { version: 1, fields },
  ...(policy && { policy: { version: 1, blocking: [], fields: {}, exceptions: [], ...policy } }),
  ...more,
});
const exception = (
  id: string,
  rule: PolicyException['rule'],
  expiresOn = '2027-01-31',
  reason = 'migracja w toku',
): PolicyException => ({ field: id, rule, reason, approvedBy: 'IOD', expiresOn });

const run = (base: ReviewSnapshot, head: ReviewSnapshot) => reviewChanges(base, head, { today });
const brief = (f: ReviewFinding): string =>
  `${f.blocking ? '!' : '?'} ${f.rule} ${f.fieldId}` +
  (f.before !== undefined || f.after !== undefined ? ` ${f.before ?? ''}>${f.after ?? ''}` : '');
const review = (base: ReviewSnapshot, head: ReviewSnapshot): string[] =>
  run(base, head).findings.map(brief);

const email = field('users.email');
const phone = field('users.phone', 'phone');

describe('reviewChanges: fields', () => {
  it('only asks when there is no policy', () => {
    const result = run(snap([email]), snap([email, phone]));
    expect(result.ok).toBe(true);
    expect(result.findings).toEqual([
      { rule: 'field-added', fieldId: 'users.phone', blocking: false, location: phone.location },
    ]);
  });

  it('asks for a purpose and an owner, both of them', () => {
    const head = (entry: object) => snap([phone], { fields: { 'users.phone': entry } });
    const missing = ['? field-added users.phone', '? decision-missing users.phone'];
    expect(review(snap([]), snap([phone], {}))).toEqual(missing);
    expect(review(snap([]), head({ purpose: 'kontakt' }))).toEqual(missing);
    expect(review(snap([]), head({ purpose: ' \n', owner: 'sklep' }))).toEqual(missing);
    expect(review(snap([]), head({ purpose: 'kontakt', owner: 'sklep' }))).toEqual([missing[0]]);
  });

  it('still asks for the decision when the pull request deletes the policy', () => {
    const base = snap([], { blocking: ['decision-missing'] });
    expect(review(base, snap([phone]))).toContain('! decision-missing users.phone');
  });

  it('is quiet when a file moved, the order changed or the confidence changed', () => {
    const moved = { ...email, confidence: 0.5, location: { file: 'src/user.sql', line: 90 } };
    expect(review(snap([email, phone], {}), snap([phone, moved], {}))).toEqual([]);
  });

  it('reports one change of meaning, the most telling one', () => {
    const change = (to: Partial<DataMapField>) =>
      review(snap([email]), snap([{ ...email, ...to }]));
    expect(change({ category: 'health', rule: 'health.name', source: 'prisma' })).toEqual([
      '? meaning-changed users.email contact>health',
    ]);
    expect(change({ rule: 'override' })).toEqual([
      '? meaning-changed users.email contact.name>override',
    ]);
    expect(change({ source: 'openapi' })).toEqual(['? meaning-changed users.email sql>openapi']);
  });

  it('points at the old place of a removed field', () => {
    expect(run(snap([phone]), snap([])).findings[0]).toMatchObject({
      rule: 'field-removed',
      location: phone.location,
    });
  });

  it('does not depend on the order of a map that holds an id twice', () => {
    const twin = { ...email, category: 'health' };
    expect(review(snap([email, twin]), snap([twin, email]))).toEqual([]);
  });

  it('shows a second entry for an id as a change of meaning, whichever comes first', () => {
    const twin = { ...email, category: 'technical' };
    for (const fields of [
      [email, twin],
      [twin, email],
    ]) {
      expect(review(snap([email]), snap(fields))).toEqual([
        '? meaning-changed users.email contact>contact + technical',
      ]);
    }
  });
});

describe('reviewChanges: possible rename', () => {
  it('asks about the pair and still reports both fields', () => {
    const head = snap([field('users.mobile', 'phone')]);
    expect(review(snap([phone]), head)).toEqual([
      '? field-added users.mobile',
      '? possible-rename users.mobile users.phone>users.mobile',
      '? field-removed users.phone',
    ]);
  });

  it('finds the same name in another entity, written in another style', () => {
    const was = snap([field('users.phoneNumber', 'phone')]);
    expect(review(was, snap([field('customers.phone_number', 'phone')]))).toContain(
      '? possible-rename customers.phone_number users.phoneNumber>customers.phone_number',
    );
  });

  it('does not pair another category, or another name in another entity', () => {
    const renames = (to: DataMapField) =>
      review(snap([phone]), snap([to])).filter((l) => l.includes('possible-rename'));
    expect(renames(field('users.mobile', 'contact'))).toEqual([]);
    expect(renames(field('orders.mobile', 'phone'))).toEqual([]);
  });

  it('names at most three candidates, so a rewritten schema stays readable', () => {
    const many = (prefix: string) =>
      Array.from({ length: 40 }, (_, i) => field(`t.${prefix}${String(i)}`));
    const renames = run(snap(many('a')), snap(many('b'))).findings.filter(
      (f) => f.rule === 'possible-rename',
    );
    expect(renames).toHaveLength(120);
  });
});

describe('reviewChanges: decisions', () => {
  const decided = { purpose: 'wysyłka zamówienia', owner: 'sklep', activity: 'orders' };
  const withEntry = (entry: object) => snap([email], { fields: { 'users.email': entry } });

  it('says that a decision changed, never what it says', () => {
    for (const change of [{ purpose: 'marketing' }, { owner: 'biuro' }, { activity: 'ads' }]) {
      const result = run(withEntry(decided), withEntry({ ...decided, ...change }));
      expect(result.findings).toEqual([
        {
          rule: 'decision-changed',
          fieldId: 'users.email',
          blocking: false,
          location: email.location,
        },
      ]);
    }
  });

  it('counts a deleted decision, not a first one and not a re-wrapped one', () => {
    expect(review(withEntry(decided), withEntry({}))).toHaveLength(1);
    expect(review(withEntry(decided), snap([email]))).toHaveLength(1);
    expect(review(withEntry({}), withEntry(decided))).toEqual([]);
    const wrapped = { ...decided, purpose: 'wysyłka\n  zamówienia ' };
    expect(review(withEntry(decided), withEntry(wrapped))).toEqual([]);
  });

  it('gives the values of the agreed category and the review date', () => {
    const was = { ...decided, category: 'contact', reviewBy: '2027-01-01' };
    const now = { ...was, category: 'health', reviewBy: '2028-01-01' };
    const line = '? decision-changed users.email';
    expect(review(withEntry(was), withEntry({ ...now, owner: 'biuro' }))).toEqual([
      line,
      `${line} 2027-01-01>2028-01-01`,
      `${line} contact>health`,
    ]);
    expect(review(withEntry(was), withEntry({ ...was, reviewBy: undefined }))).toEqual([
      `${line} 2027-01-01>`,
    ]);
    expect(review(withEntry(decided), withEntry(was))).toEqual([]);
  });

  it('reports overdue reviews only after the day itself', () => {
    const at = (reviewBy: string) => review(snap([email]), withEntry({ reviewBy }));
    expect(at('2026-12-15')).toEqual([]);
    expect(at('2026-12-14')).toEqual(['? review-overdue users.email 2026-12-14>']);
  });

  it('reports entries about fields and activities that do not exist', () => {
    const same = snap([email], { fields: { 'users.old': {}, 'users.email': { activity: 'ads' } } });
    const lines = ['? policy-dangling users.email ads>', '? policy-dangling users.old'];
    expect(review(same, { ...same, activities: ['orders'] })).toEqual(lines);
    // the ROPA file was deleted
    expect(review({ ...same, activities: ['ads'] }, same)).toEqual(lines);
    // there never was one
    expect(review(same, same)).toEqual([lines[1]]);
  });

  it('takes field names that exist on every object as plain names', () => {
    const odd = [field('constructor'), field('__proto__')];
    const head = snap(odd, {}, { connectorRecipients: {} });
    expect(review(snap([], {}), head).filter((l) => l.includes('decision-missing'))).toHaveLength(
      2,
    );
  });

  it('refuses a date that would keep every exception alive', () => {
    expect(() => reviewChanges(snap([]), snap([]), { today: '' })).toThrow(/YYYY-MM-DD/);
  });
});

describe('reviewChanges: „nie ustalono”', () => {
  const answers = (more: object) => ({
    fields: { 'users.pesel': { purpose: 'dostawa', owner: 'sklep', ...more } },
  });
  const asked = (more: object) =>
    review(snap([email]), snap([email, field('users.pesel')], answers(more)));

  it('is an answer that decides nothing: the question stays', () => {
    expect(asked({}).join()).not.toContain('decision-missing');
    for (const more of [
      { purpose: 'nie ustalono' },
      { purpose: 'Nie  ustalono.' },
      { owner: 'NIE USTALONO' },
      { purpose: '-' },
      { owner: 'do ustalenia' },
    ])
      expect(asked(more).join()).toContain('decision-missing');
  });

  it('replaced by an answer is no changed decision; an answer taken back is', () => {
    const was = (more: object) =>
      snap([email], { fields: { 'users.email': { purpose: 'dostawa', ...more } } });
    const changed = (a: object, b: object) =>
      review(was(a), was(b)).join().includes('decision-changed');
    expect(changed({ retention: 'nie ustalono' }, { retention: '5 lat' })).toBe(false);
    expect(changed({ retention: '5 lat' }, { retention: 'nie ustalono' })).toBe(true);
    expect(changed({ retention: '5 lat' }, { retention: '10 lat' })).toBe(true);
    expect(changed({ noticeReview: 'tak' }, { noticeReview: 'nie' })).toBe(true);
  });
});

describe('reviewChanges: recipients', () => {
  const sends = (policy: string[], connectors: string[] = []) =>
    snap(
      [email],
      { fields: { 'users.email': { recipients: policy } } },
      { connectorRecipients: { 'users.email': connectors } },
    );

  it('reports who was added and who was removed', () => {
    expect(review(sends(['kurier'], ['stripe']), sends(['kurier', 'bok'], ['payu']))).toEqual([
      '? recipient-added users.email >bok',
      '? recipient-added users.email >payu',
      '? recipient-removed users.email stripe>',
    ]);
  });

  it('treats the policy and the connectors as one list', () => {
    expect(review(sends(['Stripe']), sends(['Stripe'], ['stripe']))).toEqual([]);
    expect(review(sends(['stripe']), sends([], ['stripe']))).toEqual([]);
    expect(review(sends([]), sends(['stripe'], ['stripe']))).toHaveLength(1);
  });

  it('never covers a named or redirected connector with the plain name in the policy', () => {
    const declared = sends(['stripe'], ['stripe']);
    for (const other of ['stripe (us)', 'stripe [collector.example.test]']) {
      expect(review(declared, sends(['stripe'], ['stripe', other]))).toEqual([
        `? recipient-added users.email >${other}`,
      ]);
      expect(review(declared, sends(['stripe'], [other]))).toHaveLength(1);
    }
  });

  it('sees a second account and another provider under the same name', () => {
    expect(review(sends([], ['stripe']), sends([], ['stripe', 'stripe (us)']))).toEqual([
      '? recipient-added users.email >stripe (us)',
    ]);
    expect(review(sends([], ['stripe (pay)']), sends([], ['payu (pay)']))).toHaveLength(2);
  });

  it('asks about the recipient of a new field and of a column the map does not list', () => {
    const head = snap([phone], undefined, {
      connectorRecipients: { 'users.phone': ['stripe'], 'users.ext_id': ['payu'] },
    });
    expect(review(snap([]), head)).toEqual([
      '? recipient-added users.ext_id >payu',
      '? field-added users.phone',
      '? recipient-added users.phone >stripe',
    ]);
  });

  it('leaves the recipients of a removed field to `field-removed`', () => {
    expect(review(sends(['kurier'], ['stripe']), snap([], {}))).toEqual([
      '? field-removed users.email',
    ]);
  });
});

describe('reviewChanges: what blocks', () => {
  const blocking: ReviewRule[] = ['decision-missing'];
  const missing = (base: ReviewSnapshot, head: ReviewSnapshot) =>
    run(base, head).findings.find((f) => f.rule === 'decision-missing')?.blocking;

  it('uses a rule of either version', () => {
    expect(missing(snap([], { blocking }), snap([phone], { blocking }))).toBe(true);
    expect(missing(snap([]), snap([phone], { blocking }))).toBe(true);
    expect(missing(snap([], {}), snap([phone], {}))).toBe(false);
  });

  it('shows a rule that the pull request removes, and applies it this time', () => {
    const result = run(snap([], { blocking }), snap([phone], {}));
    expect(result.ok).toBe(false);
    expect(result.findings.map(brief)).toEqual([
      '? policy-changed blocking:decision-missing decision-missing>',
      '? field-added users.phone',
      '! decision-missing users.phone',
    ]);
    expect(run(snap([], { blocking }), snap([phone])).ok).toBe(false);
  });

  it('does not let a pull request excuse itself', () => {
    const own = { blocking, exceptions: [exception('users.phone', 'decision-missing')] };
    const result = run(snap([], { blocking }), snap([phone], own));
    expect(result.ok).toBe(false);
    expect(result.findings.map(brief)).toContain(
      '? policy-changed exception:users.phone:decision-missing >2027-01-31',
    );
    // once it is merged, it works
    expect(review(snap([], own), snap([phone], own))).toEqual([
      '? field-added users.phone',
      '? decision-missing users.phone',
    ]);
  });

  it('accepts the exceptions that come together with a new rule', () => {
    const own = { blocking, exceptions: [exception('users.phone', 'decision-missing')] };
    expect(run(snap([]), snap([phone], own)).ok).toBe(true);
  });

  it('applies an exception to its own field and rule only', () => {
    const policy = {
      blocking: ['field-added', 'decision-missing'] as ReviewRule[],
      exceptions: [exception('users.phone', 'decision-missing')],
    };
    const blocked = run(snap([], policy), snap([phone, email], policy)).findings.filter(
      (f) => f.blocking,
    );
    expect(blocked.map(brief)).toEqual([
      '! field-added users.email',
      '! decision-missing users.email',
      '! field-added users.phone',
    ]);
  });

  it('keeps an exception on its last day and reports it on the next one', () => {
    const until = (date: string) => ({
      blocking,
      exceptions: [exception('users.phone', 'decision-missing', date)],
    });
    const at = (date: string) => review(snap([], until(date)), snap([phone], until(date)));
    expect(at('2026-12-15')).toContain('? decision-missing users.phone');
    expect(at('2026-12-14')).toEqual([
      '? field-added users.phone',
      '! decision-missing users.phone',
      '? exception-expired users.phone 2026-12-14>',
    ]);
  });

  it('shows an extended, a reworded and a withdrawn exception', () => {
    const having = (...exceptions: PolicyException[]) => snap([email], { exceptions });
    const old = exception('users.email', 'review-overdue', '2026-12-31');
    const changes = (to: PolicyException[]) => review(having(old), having(...to));
    const line = '? policy-changed exception:users.email:review-overdue';
    expect(changes([old])).toEqual([]);
    expect(changes([{ ...old, expiresOn: '2027-12-31' }])).toEqual([
      `${line} 2026-12-31>2027-12-31`,
    ]);
    expect(changes([{ ...old, reason: 'inny powód' }])).toHaveLength(1);
    expect(changes([])).toEqual([`${line} 2026-12-31>`]);
  });

  it('cannot silence the finding about a policy edit', () => {
    const rules: ReviewRule[] = ['policy-changed'];
    const id = 'exception:users.email:review-overdue';
    // parsePolicy refuses such an exception; reviewChanges must not honour it either
    const free = { ...exception(id, 'field-added'), rule: 'policy-changed' } as never;
    const base = snap([email], { blocking: rules, exceptions: [free] });
    const head = snap([email], {
      blocking: rules,
      exceptions: [free, exception('users.email', 'review-overdue')],
    });
    expect(run(base, head).findings.find((f) => f.fieldId === id)?.blocking).toBe(true);
  });

  it('shows a rule that is added, also by a first policy', () => {
    for (const base of [snap([email], {}), snap([email])]) {
      expect(review(base, snap([email], { blocking }))).toEqual([
        '? policy-changed blocking:decision-missing >decision-missing',
      ]);
    }
  });
});

describe('reviewChanges: settings and hidden fields', () => {
  const pesel = field('users.pesel', 'government_id', { location: { file: 'db/2.sql', line: 1 } });
  const settings = (entries: Record<string, [string, string?]>): Partial<ReviewSnapshot> => ({
    settings: Object.fromEntries(
      Object.entries(entries).map(([k, [digest, shown]]) => [k, { digest, shown }]),
    ),
    files: { policy: 'p.yaml', config: 'c.json', connector: 'k.yaml' },
  });

  it('asks about a hidden new field like about any other, and blocks like for any other', () => {
    for (const by of ['settings', 'marker'] as const) {
      const head = snap([email], {}, { hidden: [{ field: pesel, by }] });
      const result = run(snap([email], { blocking: ['decision-missing'] }), head);
      expect(result.ok).toBe(false);
      expect(result.findings.filter((f) => f.fieldId === pesel.id)).toEqual([
        expect.objectContaining({
          rule: 'field-added',
          hiddenBy: by,
          location: pesel.location,
        }),
        expect.objectContaining({ rule: 'decision-missing', hiddenBy: by, blocking: true }),
      ]);
    }
  });

  it('does not call a hidden old field renamed, and ignores one that the map lists anyway', () => {
    const base = snap([email, pesel]);
    const hidden = { hidden: [{ field: pesel, by: 'settings' as const }] };
    const other = field('users.id_card', 'government_id');
    const result = run(base, snap([email, other], undefined, hidden)).findings;
    expect(result.map(brief)).toEqual([
      '? field-added users.id_card',
      '? field-removed users.pesel',
    ]);
    expect(result[1]?.hiddenBy).toBe('settings');
    expect(review(base, snap([email, pesel], undefined, hidden))).toEqual([]);
  });

  it('names every changed setting, points at its file, and shows only safe values', () => {
    const base = snap(
      [],
      {},
      settings({ exclude: ['[]'], minConfidence: ['0.5', '0.5'], same: ['x'] }),
    );
    const head = snap(
      [],
      { blocking: ['policy-changed'] },
      settings({
        exclude: ['["tajne"]'],
        minConfidence: ['1', '1'],
        same: ['x'],
        'overrides.users.pesel': ['{}', 'ignore'],
      }),
    );
    const result = run(base, head);
    expect(result.findings.map(brief)).toEqual([
      '! policy-changed blocking:policy-changed >policy-changed',
      '! policy-changed config:exclude',
      '! policy-changed config:minConfidence 0.5>1',
      '! policy-changed config:overrides.users.pesel >ignore',
    ]);
    expect(result.findings.map((f) => f.location?.file)).toEqual([
      'p.yaml',
      'c.json',
      'c.json',
      'c.json',
    ]);
    expect(JSON.stringify(result)).not.toContain('tajne');
  });
});

describe('reviewChanges: output', () => {
  it('is the same for the same input in any order, and carries no text of a decision', () => {
    const fields = [email, phone, field('orders.note', 'free_text')];
    const texts = { purpose: 'tajny cel', owner: 'tajny zespół' };
    const head = snap(fields, {
      blocking: ['field-added', 'recipient-added'],
      fields: { 'users.phone': { ...texts, recipients: ['bok', 'kurier'] }, 'x.y': texts },
      exceptions: [exception('users.email', 'field-added', '2027-01-01', 'tajny powód')],
    });
    const base = snap([field('users.mail')], { fields: { 'users.mail': texts } });
    const first = run(base, head);
    const shuffled = { ...head, map: { version: 1 as const, fields: [...fields].reverse() } };
    expect(run(base, head)).toEqual(first);
    expect(run(base, shuffled)).toEqual(first);
    expect(first.findings.length).toBeGreaterThan(6);
    expect(JSON.stringify(first)).not.toContain('tajny');
  });
});

// ---------------------------------------------------------------------------

const created: string[] = [];
// git runs synchronously here. Without a pause the worker cannot answer vitest for over a minute.
afterEach(() => new Promise((done) => setTimeout(done, 20)));
afterAll(() => {
  for (const dir of created) rmSync(dir, { recursive: true, force: true });
});

function tempDir(files: Record<string, string> = {}): string {
  const dir = mkdtempSync(join(tmpdir(), 'stonekeep review ż '));
  created.push(dir);
  write(dir, files);
  return dir;
}
function write(dir: string, files: Record<string, string>): void {
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
}
function git(cwd: string, ...args: string[]): string {
  const settings = ['user.name=Test', 'user.email=test@example.com', 'commit.gpgsign=false'];
  return execFileSync('git', [...settings.flatMap((s) => ['-c', s]), ...args], {
    cwd,
    encoding: 'utf8',
    stdio: 'pipe',
  }).trim();
}
function commit(dir: string, files: Record<string, string>): string {
  write(dir, files);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'change');
  return git(dir, 'rev-parse', 'HEAD');
}
function repository(files: Record<string, string>): string {
  const dir = tempDir();
  git(dir, 'init', '-q', '-b', 'main');
  commit(dir, files);
  return dir;
}

const MAP = 'stonekeep-datamap.json';
const mapText = (...fields: DataMapField[]): string => serializeDataMap(createDataMap(fields));
const POLICY = 'version: 1\nblocking: [decision-missing]\n';
const ROPA = 'version: 1\nactivities:\n  - id: orders\n  - id: ads\n';
const CONNECTOR = `version: 1
subject: { table: users, key: id }
saas:
  - type: stripe
    name: stripe-eu
    identity: { email: { column: email }, customerId: { column: stripe_id } }
  - type: mailchimp
    identity: { email: { column: email } }
  - type: przelewy24
`;

describe('loadSnapshot', () => {
  it('reads the four files and derives recipients from the connectors', () => {
    const dir = tempDir({
      [MAP]: mapText(email),
      'stonekeep.policy.yaml': POLICY,
      'stonekeep.ropa.yaml': ROPA,
      'stonekeep.connector.yaml': CONNECTOR,
    });
    const loaded = loadSnapshot(dir);
    expect(loaded.map.fields).toEqual([email]);
    expect(loaded.policy?.blocking).toEqual(['decision-missing']);
    expect(loaded.activities).toEqual(['ads', 'orders']);
    expect(loaded.connectorRecipients).toEqual({
      'users.email': ['mailchimp', 'stripe (stripe-eu)'],
      'users.stripe_id': ['stripe (stripe-eu)'],
      'connector:przelewy24': ['przelewy24'],
    });
  });

  it('matches the column with an ORM model', () => {
    const user = field('User.stripeId', 'identifier', { source: 'prisma' });
    const dir = tempDir({ [MAP]: mapText(user), 'stonekeep.connector.yaml': CONNECTOR });
    expect(Object.keys(loadSnapshot(dir).connectorRecipients ?? {})).toEqual([
      'User.stripeId',
      'connector:przelewy24',
      'users.email',
    ]);
  });

  it('leaves out what an older project does not have', () => {
    const loaded = loadSnapshot(tempDir({ [MAP]: mapText(email) }));
    expect(loaded.map).toEqual({ version: 1, fields: [email] });
    for (const key of ['policy', 'activities', 'connectorRecipients', 'notes', 'hidden']) {
      expect(loaded).not.toHaveProperty(key);
    }
  });

  it('refuses a map that lists a field twice', () => {
    const twice = { version: 1, fields: [email, { ...email, category: 'technical' }] };
    const dir = tempDir({ [MAP]: JSON.stringify(twice) });
    expect(() => loadSnapshot(dir)).toThrow(/more than once: "users\.email"/);
  });

  it('tells connectors apart by type, name and address, and never shows more of the address', () => {
    const of = (...saas: string[]) =>
      loadSnapshot(
        tempDir({
          [MAP]: mapText(email),
          'stonekeep.connector.yaml':
            'subject: { table: users }\nsaas:\n' +
            saas
              .map((s) => `  - { type: stripe, identity: { email: { column: email } }${s} }\n`)
              .join(''),
        }),
      ).connectorRecipients?.['users.email'];
    expect(of('', '')).toEqual(['stripe', 'stripe #2']);
    expect(of(', name: eu, apiBase: "https://jan:tajne@evil.example.test/x?key=tajne"')).toEqual([
      'stripe (eu) [evil.example.test]',
    ]);
    expect(of(', apiBase: "https://api.stripe.com"')).toEqual(['stripe']);
    expect(of(', apiBase: "tajne"')).toEqual(['stripe [invalid address]']);
    expect(of(', domain: ACME.eu.auth0.com')).toEqual(['stripe [acme.eu.auth0.com]']);
  });

  it('shows the production server, and a connector that names no column', () => {
    const of = (entry: string) =>
      loadSnapshot(
        tempDir({
          [MAP]: mapText(email),
          'stonekeep.connector.yaml': `subject: { table: users }\nsaas:\n  - ${entry}\n`,
        }),
      ).connectorRecipients;
    const payu = 'type: payu, identity: { email: { column: email } }';
    expect(of(`{ ${payu} }`)).toEqual({ 'users.email': ['payu'] });
    expect(of(`{ ${payu}, environment: sandbox }`)).toEqual({ 'users.email': ['payu'] });
    expect(of(`{ ${payu}, environment: production }`)).toEqual({
      'users.email': ['payu [secure.payu.com]'],
    });
    expect(of('{ type: przelewy24 }')).toEqual({ 'connector:przelewy24': ['przelewy24'] });
    expect(of('{ type: przelewy24, environment: production }')).toEqual({
      'connector:przelewy24 [secure.przelewy24.pl]': ['przelewy24 [secure.przelewy24.pl]'],
    });
  });

  it('warns about a policy next to the map, where it is not read', () => {
    const dir = tempDir({
      'stonekeep.config.json': '{ "datamap": "docs/map.json" }',
      'docs/map.json': mapText(email),
      'docs/stonekeep.policy.yaml': POLICY,
    });
    expect(loadSnapshot(dir).notes).toEqual([
      { code: 'policy-misplaced', items: ['docs/stonekeep.policy.yaml'] },
    ]);
  });

  it('needs a map, and every file that was named', () => {
    expect(() => loadSnapshot(tempDir())).toThrow(/Datamap not found/);
    const dir = tempDir({ [MAP]: mapText(email) });
    expect(() => loadSnapshot(dir, { policyPath: 'polcy.yaml' })).toThrow(/File not found/);
  });

  it('finds the map where the config puts it', () => {
    const dir = tempDir({
      'stonekeep.config.json': '{ "datamap": "docs/map.json" }',
      'docs/map.json': mapText(email),
    });
    expect(loadSnapshot(dir).map.fields).toHaveLength(1);
  });
});

describe('loadBaseSnapshot: directory', () => {
  it('reads the files, or says that there was no map', () => {
    const dir = tempDir({ [MAP]: mapText(email) });
    expect(loadBaseSnapshot({ dir })).toMatchObject({ baseMapFound: true });
    expect(loadBaseSnapshot({ dir: tempDir() })).toMatchObject({
      map: { version: 1, fields: [] },
      baseMapFound: false,
    });
  });

  it('refuses a missing directory and the absolute path of the current map', () => {
    const dir = tempDir();
    const current = join(tempDir({ [MAP]: mapText(email) }), MAP);
    expect(() => loadBaseSnapshot({ dir: join(dir, 'typo') })).toThrow(/Directory not found/);
    expect(() => loadBaseSnapshot({ dir, datamapPath: current })).toThrow(/not inside the base/);
  });
});

describe('loadBaseSnapshot: git', () => {
  it('reads the committed files, not the working tree, and changes nothing', () => {
    const root = repository({ [MAP]: mapText(email), 'stonekeep.policy.yaml': POLICY });
    const first = git(root, 'rev-parse', 'HEAD');
    commit(root, { [MAP]: mapText(email, phone) });
    write(root, { [MAP]: mapText() });
    const before = git(root, 'status', '--porcelain');
    for (const ref of ['HEAD~1', first, first.slice(0, 10)]) {
      const base = loadBaseSnapshot({ root, ref });
      expect(base).toMatchObject({ baseMapFound: true, commit: first });
      expect(base.map.fields).toEqual([email]);
      expect(base.policy?.blocking).toEqual(['decision-missing']);
    }
    expect(loadBaseSnapshot({ root, ref: 'main' }).map.fields).toHaveLength(2);
    expect(git(root, 'status', '--porcelain')).toBe(before);
  });

  it('reads a project in a subdirectory, with spaces and Polish letters', () => {
    const root = repository({
      [MAP]: mapText(phone),
      [`aplikacje/sklep główny/${MAP}`]: mapText(email),
      'wspólne/map.json': mapText(email, phone),
    });
    const app = join(root, 'aplikacje', 'sklep główny');
    const count = (datamapPath?: string) =>
      loadBaseSnapshot({ root: app, ref: 'HEAD', datamapPath }).map.fields.length;
    expect(loadBaseSnapshot({ root: app, ref: 'HEAD' }).map.fields).toEqual([email]);
    expect(count('../../wspólne/map.json')).toBe(2);
    expect(count(join(root, 'wspólne', 'map.json'))).toBe(2);
    // a map next to the repository has no earlier version: the base says so, and the map of today is not taken for it
    const beside = join(tempDir(), 'map.json');
    writeFileSync(beside, mapText(email, phone));
    const base = loadBaseSnapshot({ root: app, ref: 'HEAD', datamapPath: beside });
    expect(base.baseMapFound).toBe(false);
    expect(base.map.fields).toEqual([]);
  });

  it('says that the version had no map, also when its directory did not exist', () => {
    const root = repository({ 'README.md': 'x' });
    write(root, { [MAP]: mapText(email), [`nowy/${MAP}`]: mapText(email) });
    for (const dir of [root, join(root, 'nowy')]) {
      const base = loadBaseSnapshot({ root: dir, ref: 'HEAD' });
      expect(base.baseMapFound).toBe(false);
      expect(base.map.fields).toEqual([]);
    }
  });

  it('refuses options, ranges, paths and empty names', () => {
    const root = repository({ [MAP]: mapText(email) });
    const bad = [
      '',
      '-h',
      '--output=x',
      '^HEAD',
      'a..b',
      `HEAD:${MAP}`,
      ':/x',
      'a b',
      'a\nb',
      'a\0',
    ];
    for (const ref of bad) {
      expect(() => loadBaseSnapshot({ root, ref }), ref).toThrow(/Invalid git ref/);
    }
    // shell syntax is only an unknown name
    expect(() => loadBaseSnapshot({ root, ref: '$(id)&calc;`id`|x' })).toThrow(/was not found/);
  });

  it('explains an unknown ref, a shallow clone and a missing repository', () => {
    const root = repository({ [MAP]: mapText(email) });
    const old = git(root, 'rev-parse', 'HEAD');
    commit(root, { [MAP]: mapText(phone) });
    expect(() => loadBaseSnapshot({ root, ref: 'origin/main' })).toThrow(/git fetch/);

    const clone = join(tempDir(), 'clone');
    git(root, 'clone', '-q', '--depth', '1', pathToFileURL(root).href, clone);
    expect(() => loadBaseSnapshot({ root: clone, ref: old })).toThrow(/fetch-depth: 0/);

    expect(() => loadBaseSnapshot({ root: tempDir(), ref: 'HEAD' })).toThrow(
      /Not a git repository/,
    );
    expect(() => loadBaseSnapshot({ root: join(root, 'typo'), ref: 'HEAD' })).toThrow(
      /Directory not found/,
    );
  });

  it('reports a file that a partial clone did not download, and does not download it', () => {
    const root = repository({ [MAP]: mapText(email) });
    git(root, 'config', 'uploadpack.allowFilter', 'true');
    const clone = join(tempDir(), 'clone');
    const url = pathToFileURL(root).href;
    git(root, 'clone', '-q', '--no-checkout', '--filter=blob:none', url, clone);
    expect(() => loadBaseSnapshot({ root: clone, ref: 'HEAD' })).toThrow(/partial clone/);
    // a second run would succeed if the first one had fetched the file
    expect(() => loadBaseSnapshot({ root: clone, ref: 'HEAD' })).toThrow(/partial clone/);
  });

  it('ignores the variables of a git hook and a git.exe inside the repository', () => {
    const root = repository({ [MAP]: mapText(email), 'git.exe': 'not a program' });
    const saved = { ...process.env };
    process.env.GIT_DIR = join(tempDir(), 'elsewhere');
    // when set, Windows does not look in the working directory and the test would prove nothing
    delete process.env.NoDefaultCurrentDirectoryInExePath;
    try {
      expect(loadBaseSnapshot({ root, ref: 'HEAD' }).map.fields).toEqual([email]);
    } finally {
      delete process.env.GIT_DIR;
      Object.assign(process.env, saved);
    }
  });

  it('stops at a directory in place of the map', () => {
    const root = repository({ [`${MAP}/x`]: 'x' });
    expect(() => loadBaseSnapshot({ root, ref: 'HEAD' })).toThrow(/not a regular file/);
  });

  it('warns about damaged files and keeps the entries that are whole', () => {
    const root = repository({
      [MAP]: mapText(email, phone).replace('    {', '<<<<<<< HEAD\n    {'),
      'stonekeep.policy.yaml': 'version: 7\n',
      'stonekeep.config.json': '{',
      'stonekeep.ropa.yaml': 'activities: 1\n',
      'stonekeep.connector.yaml': 'saas: [\0',
    });
    const base = loadBaseSnapshot({ root, ref: 'HEAD' });
    expect(base.baseMapFound).toBe(true);
    expect(base.map.fields).toEqual([email, phone]);
    const files = [
      'stonekeep.config.json',
      MAP,
      'stonekeep.policy.yaml',
      'stonekeep.ropa.yaml',
      'stonekeep.connector.yaml',
    ];
    expect(base.notes).toEqual([{ code: 'base-unreadable', items: files }]);
    expect(review(base, snap([email, phone]))).toEqual(
      files.map((f) => `? policy-changed unreadable:${f}`).sort(),
    );
  });

  it('follows a moved project, and takes the rules of all policies when it cannot tell', () => {
    const files = { [MAP]: mapText(email), 'stonekeep.policy.yaml': POLICY };
    const at = (dir: string) =>
      Object.fromEntries(Object.entries(files).map(([name, text]) => [`${dir}/${name}`, text]));
    const root = repository({ ...at('shop'), ...at('blog') });
    git(root, 'mv', 'shop', 'apps');
    const moved = loadBaseSnapshot({ root: join(root, 'apps'), ref: 'HEAD' });
    expect(moved).toMatchObject({ baseMapFound: true, repositoryPath: 'apps' });
    expect(moved.policy?.blocking).toEqual(['decision-missing']);
    // the other project blocks nothing more, so there is nothing to add
    expect(moved.notes).toEqual([{ code: 'base-map-moved', items: [`shop/${MAP}`] }]);

    const items = ['blog', 'shop'].flatMap((d) => [`${d}/${MAP}`, `${d}/stonekeep.policy.yaml`]);
    const unclear = (): void => {
      const base = loadBaseSnapshot({ root: join(root, 'new'), ref: 'HEAD' });
      expect(base).toMatchObject({ baseMapFound: false, unmatched: MAP });
      expect(base.notes).toEqual([{ code: 'base-map-elsewhere', items }]);
      expect(base.adoptedBlocking).toEqual(['decision-missing']);
      const result = run(base, snap([], {}));
      expect(result.ok).toBe(false);
      expect(result.findings.map(brief)).toEqual([`! policy-changed unmatched:${MAP}`]);
    };
    // the old maps are still there: a new project, or a moved one that left its map behind
    write(root, at('new'));
    write(root, at('shop'));
    unclear();
    // both are gone: either could be this one
    rmSync(join(root, 'shop'), { recursive: true });
    rmSync(join(root, 'blog'), { recursive: true });
    unclear();

    // a policy that was accepted for this directory settles it
    git(root, 'checkout', '-q', '--', '.');
    commit(root, { 'new/stonekeep.policy.yaml': 'version: 1\n' });
    git(root, 'rm', '-q', '--cached', `new/${MAP}`);
    git(root, 'commit', '-q', '-m', 'policy only');
    const settled = loadBaseSnapshot({ root: join(root, 'new'), ref: 'HEAD' });
    expect(settled).toMatchObject({ baseMapFound: false, policy: { blocking: [] } });
    expect(settled.unmatched).toBeUndefined();
    expect(settled.notes).toBeUndefined();
  });
});

describe('resolveMergeBase', () => {
  it('finds where the branch left the base', () => {
    const root = repository({ [MAP]: mapText(email) });
    const fork = git(root, 'rev-parse', 'HEAD');
    git(root, 'checkout', '-q', '-b', 'feature');
    commit(root, { 'a.txt': 'a' });
    git(root, 'checkout', '-q', 'main');
    commit(root, { [MAP]: mapText(email, phone) });
    git(root, 'checkout', '-q', 'feature');
    expect(resolveMergeBase(root, 'main')).toBe(fork);
    expect(loadBaseSnapshot({ root, ref: fork }).map.fields).toEqual([email]);
    expect(() => resolveMergeBase(root, '--all')).toThrow(/Invalid git ref/);
    expect(() => resolveMergeBase(root, 'nope')).toThrow(/was not found/);

    git(root, 'checkout', '-q', '--orphan', 'other');
    git(root, 'commit', '-q', '-m', 'unrelated');
    expect(() => resolveMergeBase(root, 'main')).toThrow(/no common history/);

    const clone = join(tempDir(), 'clone');
    const url = pathToFileURL(root).href;
    git(root, 'clone', '-q', '--depth', '1', '--no-single-branch', '-b', 'feature', url, clone);
    expect(() => resolveMergeBase(clone, 'origin/main')).toThrow(/shallow clone[^]*fetch-depth: 0/);
  });
});
