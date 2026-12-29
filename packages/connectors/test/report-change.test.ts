/** The model and the page of a change report, without git: what they say, and what they never say. */
import { describe, expect, it } from 'vitest';
import type {
  DataMapField,
  DataPolicy,
  FieldPolicy,
  ReviewFinding,
  ReviewNote,
  ReviewResult,
} from '@stonekeep/core';
import {
  buildChangeReport,
  buildReports,
  changeStateWord,
  renderChangeReportHtml,
  type ChangeReportInput,
} from '../src/index.js';
import { WISLA } from './report-fixtures.js';

const field = (id: string, category = 'contact', file = 'db/1.sql', line = 1): DataMapField => ({
  id,
  entity: id.slice(0, id.lastIndexOf('.')),
  field: id.slice(id.lastIndexOf('.') + 1),
  category,
  rule: 'test',
  confidence: 0.9,
  source: 'sql',
  location: { file, line },
});
const policy = (fields: Record<string, FieldPolicy>): DataPolicy => ({
  version: 1,
  blocking: [],
  fields,
  exceptions: [],
});
const found = (rule: ReviewFinding['rule'], fieldId: string, more = {}): ReviewFinding => ({
  rule,
  fieldId,
  blocking: false,
  ...more,
});
function build(
  about: {
    was?: DataMapField[];
    is?: DataMapField[];
    policy?: DataPolicy;
    findings?: ReviewFinding[];
    notes?: ReviewNote[];
  },
  more: Partial<ChangeReportInput> = {},
) {
  const review: ReviewResult = {
    version: 1,
    findings: about.findings ?? [],
    ok: true,
    ...(about.notes ? { notes: about.notes } : {}),
  };
  return buildChangeReport({
    client: 'Sklep',
    project: 'sklep',
    today: '2026-12-16',
    context: {
      tool: { name: '@stonekeep/core', version: '1.2.3' },
      commit: 'a'.repeat(40),
      dirty: false,
      dataMap: { version: 1, sha256: 'b'.repeat(64) },
      policy: null,
    },
    base: { map: { version: 1, fields: about.was ?? [] }, baseMapFound: true },
    head: {
      map: { version: 1, fields: about.is ?? [] },
      ...(about.policy ? { policy: about.policy } : {}),
    },
    comparedWith: { label: 'main', on: '2026-12-01' },
    review,
    decidedOn: new Map(),
    unsure: { toCheck: [], notRead: [] },
    ...more,
  });
}
const PESEL = field('users.pesel', 'government_id', 'db/2.sql', 7);
const ADDED = [found('field-added', 'users.pesel'), found('decision-missing', 'users.pesel')];

describe('the model of a change', () => {
  it('a purpose without an owner is not a decision, and the other way round', () => {
    for (const half of [{ purpose: 'Umowa' }, { owner: 'zespół' }, { purpose: ' ', owner: 'x' }]) {
      const r = build({ is: [PESEL], findings: ADDED, policy: policy({ 'users.pesel': half }) });
      expect(r.added[0]?.decision).toBeNull();
      expect(r.state).toBe('to_decide');
    }
  });

  it('a field that settings or a marker hide is a question, never "decided"', () => {
    const r = build({ findings: [found('field-added', 'users.pesel', { hiddenBy: 'marker' })] });
    expect(r.added).toEqual([]);
    expect(r.state).toBe('to_decide');
    expect(r.other[0]?.text).toContain('users.pesel');
    expect(r.other[0]?.question).not.toBeNull();
  });

  it('a new recipient is decided only when the policy names it', () => {
    const findings = [found('recipient-added', 'users.email', { after: 'kurier' })];
    const is = [field('users.email')];
    expect(build({ is, was: is, findings }).state).toBe('to_decide');
    const named = policy({ 'users.email': { recipients: ['kurier'] } });
    expect(build({ is, was: is, findings, policy: named }).state).toBe('decided');
  });

  it('another kind of data asks, another detection rule does not', () => {
    const is = [field('users.kod', 'government_id')];
    const changed = (before: string, after: string) =>
      build({ is, was: is, findings: [found('meaning-changed', 'users.kod', { before, after })] });
    expect(changed('contact', 'government_id').openCount).toBe(1);
    expect(changed('rule-a', 'rule-b')).toMatchObject({ openCount: 0, other: [] });
  });

  it('a removed field says where it was, and its left-over decision is no second line', () => {
    const r = build({
      was: [PESEL],
      findings: [found('field-removed', 'users.pesel'), found('policy-dangling', 'users.pesel')],
    });
    expect(r.removed).toMatchObject([{ name: 'users.pesel', file: 'db/2.sql', line: 7 }]);
    expect(r.other).toEqual([]);
    expect(r.openCount).toBe(0);
  });

  it.each<ReviewNote['code']>([
    'map-outdated',
    'map-stale',
    'scan-incomplete',
    'base-unreadable',
    'base-map-elsewhere',
    'policy-misplaced',
  ])('%s makes the report incomplete, whatever else it says', (code) => {
    const decided = policy({ 'users.pesel': { purpose: 'Umowa', owner: 'zespół' } });
    const r = build({
      is: [PESEL],
      findings: [found('field-added', 'users.pesel')],
      policy: decided,
      notes: [{ code, items: ['db/9.sql'] }],
    });
    expect(r.state).toBe('incomplete');
    expect(r.gaps.length).toBeGreaterThan(0);
    expect(changeStateWord(r)).toBe('Raport jest niepełny');
  });

  it('what nobody could judge is a list of its own: counted, never a decision that is missing', () => {
    const open = (id: string, file = 'db/1.sql') => ({
      id,
      entity: 'users',
      location: { file, line: 3 },
      why: 'wolny tekst',
    });
    const unsure = {
      toCheck: [open('users.uwagi'), open('users.600700800', 'db/jan.kowalski@example.test.sql')],
      notRead: [
        { file: 'db/v.sql', line: 4, what: 'widok „v”' },
        { file: 'a.py', what: 'Django' },
      ],
    };
    const r = build({}, { unsure });
    expect(r.openCount).toBe(0);
    expect(r.state).toBe('no_change');
    expect(changeStateWord(r)).toBe('Spis danych osobowych się nie zmienił. Nierozpoznane pola: 2');
    expect(r.toCheck).toEqual({
      total: 2,
      fields: [
        { name: 'users.uwagi', table: null, file: 'db/1.sql', line: 3, why: 'wolny tekst' },
        { name: '(pominięto)', table: null, file: '(pominięto)', line: 3, why: 'wolny tekst' },
      ],
    });
    expect(r.notRead).toEqual({
      total: 2,
      places: [
        { file: 'db/v.sql', line: 4, what: 'widok „v”' },
        { file: 'a.py', line: null, what: 'Django' },
      ],
    });
    const html = renderChangeReportHtml(r);
    expect(html).toContain('Sprawdź sam (2)');
    expect(html).toContain('niczego nie blokuj');
    expect(html).toContain('cały projekt');
    expect(html).toContain('widok „v”');
    expect(html.indexOf('Sprawdź sam (2)')).toBeGreaterThan(html.indexOf('Co wymaga decyzji'));
    expect(html).not.toMatch(/600700800|jan\.kowalski/);
  });

  it('a long list is cut with its real number, and an empty one says nothing about "all clear"', () => {
    const toCheck = Array.from({ length: 450 }, (_, i) => ({
      id: `users.pole_${i}_x`,
      entity: 'users',
      location: { file: 'db/1.sql', line: i + 1 },
      why: 'nierozpoznane',
    }));
    const r = build({}, { unsure: { toCheck, notRead: [] } });
    expect(r.toCheck.total).toBe(450);
    expect(r.toCheck.fields.length).toBeLessThan(450);
    expect(renderChangeReportHtml(r)).toMatch(/i jeszcze \d+/);
    const none = build({});
    expect(changeStateWord(none)).toBe('Spis danych osobowych się nie zmienił');
    expect(none.scope.notChecked.join()).toContain('oceniono je tylko po nazwie');
  });

  it('personal data and secrets in a policy stop the report without being repeated', () => {
    for (const secret of ['tel. 600 700 800', 'anna@example.test', 'hasło: Zima2026!']) {
      const bad = policy({ 'users.pesel': { purpose: secret, owner: 'zespół' } });
      let message = '';
      try {
        build({ is: [PESEL], findings: [found('field-added', 'users.pesel')], policy: bad });
      } catch (e) {
        message = String(e);
      }
      expect(message).toContain('users.pesel');
      expect(message).not.toContain(secret);
    }
  });

  it('a column called like a phone number or an e-mail is not printed', () => {
    const odd = field('users.600700800');
    const r = build({ is: [odd], findings: [found('field-added', odd.id)] });
    expect(JSON.stringify(r)).not.toContain('600700800');
  });

  it('names of tables from the labels file appear beside the technical name', () => {
    const r = build(
      { is: [PESEL], findings: ADDED },
      { labels: { tables: { users: 'Konta klientów' } } },
    );
    expect(r.added[0]?.table).toBe('Konta klientów');
    expect(renderChangeReportHtml(r)).toContain('Konta klientów: <span class="kod">users.pesel');
  });
});

describe('the page of a change', () => {
  it('says under every state that the code was not read, and never that nothing happened', () => {
    const is = [PESEL];
    const decided = policy({ 'users.pesel': { purpose: 'Umowa', owner: 'zespół' } });
    const states = {
      no_change: build({}),
      decided: build({ is, findings: ADDED, policy: decided }),
      to_decide: build({ is, findings: ADDED }),
      incomplete: build({ notes: [{ code: 'map-outdated', items: ['users.nip'] }] }),
    };
    for (const [state, r] of Object.entries(states)) {
      expect(r.state).toBe(state);
      expect(r.scope.notChecked[0]).toMatch(/^Kod programu: .*stonekeep pr .*stonekeep wydanie/);
      const html = renderChangeReportHtml(r);
      expect(html).not.toMatch(/Nic się nie zmieni|Każda zmiana ma|nie ma innych zmian poza/);
      const said = html.indexOf('Ten raport nie czyta kodu.');
      // before the first section: the reader of the first lines has to meet it
      expect(said).toBeGreaterThan(html.indexOf('class="state'));
      expect(said).toBeLessThan(html.indexOf('Co wymaga decyzji'));
    }
  });

  const ZLE = '<img src=x onerror=alert(1)>"\'`</style><script>alert(1)</script>';

  it('escapes every text, has no script and asks for nothing', () => {
    const id = `${ZLE}.pesel`;
    const r = build(
      {
        is: [{ ...field(id, 'government_id', `db/${ZLE}.sql`), entity: ZLE }],
        was: [field(`${ZLE}.x`)],
        findings: [
          found('field-added', id),
          found('field-removed', `${ZLE}.x`),
          found('recipient-added', 'a.b', { after: ZLE }),
        ],
        notes: [{ code: 'map-outdated', items: [ZLE] }],
      },
      {
        client: 'Sklep <b>',
        comparedWith: { label: ZLE, on: null },
        unsure: {
          toCheck: [{ id, entity: ZLE, location: { file: ZLE, line: 1 }, why: ZLE }],
          notRead: [{ file: ZLE, what: ZLE }],
        },
      },
    );
    const html = renderChangeReportHtml({
      ...r,
      title: ZLE,
      project: ZLE,
      reference: ZLE,
      proof: { ...r.proof, commit: ZLE },
      added: r.added.map((f) => ({
        ...f,
        decision: { purpose: ZLE, owner: ZLE, recipients: [ZLE], on: ZLE, reviewBy: ZLE },
      })),
    });
    expect(html).not.toMatch(/<img|<script|<b>"|onerror=alert\(1\)>/i);
    expect(html.match(/<\/style>/g)).toHaveLength(1);
    expect(html).not.toMatch(/https?:|<[^>]*\s(?:src|href)=|@import|url\(/);
    expect(html).toContain("default-src 'none'");
  });

  it('never speaks of a case or of a request', () => {
    const pages = [
      build({ is: [PESEL], findings: ADDED }),
      build({}),
      build({ notes: [{ code: 'map-outdated', items: ['a.b'] }] }),
      build(
        { is: [PESEL], findings: ADDED },
        { base: { map: { version: 1, fields: [] }, baseMapFound: false } },
      ),
    ].map(renderChangeReportHtml);
    for (const html of pages) {
      const text = html.replace(/<style>[\s\S]*<\/style>/, '').replace(/<[^>]*>/g, ' ');
      expect(text).not.toMatch(/\bspraw[aęy]\b|wnios|zamknięt|usunięcia danych/i);
      expect(text).toContain('Czego nie sprawdzono');
      expect(text).toContain('nie jest zgodą');
    }
  });

  it('a simulation says so', () => {
    const r = build({}, { demonstration: true });
    expect(renderChangeReportHtml(r)).toContain('Przykład albo próba');
  });
});

describe('an account that nobody confirmed', () => {
  it('has a name, a reason and a task in the report of a request', () => {
    const report = WISLA.report((r) => {
      const connectors = r.connectors as { type: string; coverage: unknown[] }[];
      connectors
        .find((c) => c.type !== 'postgres')
        ?.coverage.push({
          resource: 'account',
          state: 'unknown',
          reason: 'not_measured',
          cause: 'account_not_confirmed',
          count: null,
        });
    });
    const { client } = buildReports(
      WISLA.closedInput({ deletion: { project: WISLA.project, report } }),
    );
    const item = client.items.find((i) => i.label === 'Konto u dostawcy');
    expect(item?.status).toBe('to_complete');
    expect(item?.text).toContain('brak danych niczego nie dowodzi');
    expect(client.openTasks.some((t) => t.text.includes('zaakceptuj konto raz'))).toBe(true);
    expect(JSON.stringify(client)).not.toContain('account');
  });
});
