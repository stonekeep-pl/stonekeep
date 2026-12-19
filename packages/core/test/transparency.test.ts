import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StonekeepError, transparency as t, type DataMap } from '../src/index.js';

const field = (entity: string, name: string) => ({
  id: `${entity}.${name}`,
  entity,
  field: name,
  category: 'contact' as const,
  rule: 'test',
  confidence: 0.9,
  source: 'sql' as const,
  location: { file: 'schema.sql', line: 1 },
});
const map: DataMap = {
  version: 1,
  fields: [field('users', 'email'), field('orders', 'adres'), field('newsletter', 'email')],
};

const facts = (over: Partial<Record<string, Partial<t.FieldFacts>>> = {}): t.FactsByField => ({
  'users.email': {
    retention: [],
    recipients: [],
    recipientsStated: false,
    activities: [],
    ...over['users.email'],
  },
  'orders.adres': {
    retention: [{ ruleId: 'ZAM', norm: '36m', endsAt: 'exact', confirmed: true }],
    recipients: ['Kurier DPD'],
    recipientsStated: true,
    activities: [],
    ...over['orders.adres'],
  },
  'newsletter.email': {
    retention: [],
    recipients: [],
    recipientsStated: false,
    activities: [],
    ...over['newsletter.email'],
  },
});

const V1 = `# Informacja

## Odbiorcy danych

- Kurier DPD – dostawa (\`orders.adres\`)

## Okres przechowywania

- Zamówienia: 3 lata od dostawy (\`orders.adres\`).
`;
const NOW = new Date('2026-12-17T10:00:00Z');

describe('notice reader', () => {
  it('cuts statements, reads periods and recipients and takes only the references the author wrote', () => {
    const s = t.parseNotice(V1, 'md');
    expect(s).toHaveLength(2);
    expect(s[0]).toMatchObject({
      kind: 'recipients',
      recipients: ['Kurier DPD'],
      refs: ['orders.adres'],
    });
    expect(s[1]).toMatchObject({ kind: 'retention', periods: ['36m'], refs: ['orders.adres'] });
  });

  it('reads HTML (headings, list items, code, reference comments) and ignores scripts', () => {
    const html = `<html><head><title>x</title></head><body><script>alert(1)</script>
      <h2>Okres przechowywania</h2><ul><li>Faktury: 5 lat <code>orders.adres</code></li>
      <li>Newsletter: 400&nbsp;dni <!-- stonekeep: newsletter.email --></li></ul></body></html>`;
    const s = t.parseNotice(html, 'html');
    expect(s.map((x) => x.periods)).toEqual([['60m'], ['400d']]);
    expect(s[0]?.refs).toEqual(['orders.adres']);
    expect(s[1]?.refs).toEqual(['newsletter.email']);
    expect(JSON.stringify(s)).not.toContain('alert');
  });

  it('reads plain text with numbered headings', () => {
    const txt =
      '1. Odbiorcy danych\n\nDane trafiają do: Kurier DPD, Operator płatności PayU.\n\n2. Okres przechowywania\n\nDane zamówień: 6 lat.';
    const s = t.parseNotice(txt, 'txt');
    expect(s[0]).toMatchObject({
      kind: 'recipients',
      recipients: ['Kurier DPD', 'Operator płatności PayU'],
    });
    expect(s[1]).toMatchObject({ kind: 'retention', periods: ['72m'] });
  });

  it('refuses empty, binary and statement-less input with a Polish message', () => {
    expect(() => t.parseNotice('  \n ', 'md')).toThrow(/pusty/);
    expect(() => t.parseNotice('a\u0000b', 'md')).toThrow(/binarny/);
    expect(() => t.parseNotice('<!-- tylko komentarz -->', 'md')).toThrow(/żadnego zdania/);
  });

  it('writes periods in Polish', () => {
    expect(['60m', '36m', '18m', '1m', '400d', '1d'].map(t.periodPl)).toEqual([
      '5 lat',
      '3 lata',
      '18 miesięcy',
      '1 miesiąc',
      '400 dni',
      '1 dzień',
    ]);
  });
});

describe('links are proposed from references, never from names', () => {
  it('proposes nothing for a notice that names no field, even when the words match a field', () => {
    const text = '## Cele\n\n- Wysyłamy e-mail, adres dostawy i newsletter do klientów.\n';
    const r = t.importNotice(t.emptyState(), {
      label: 'v1',
      file: 'n.md',
      format: 'md',
      text,
      map,
      now: NOW,
      role: 'IOD',
    });
    expect(r.proposals).toBe(0);
    expect(r.state.links).toEqual([]);
  });

  it('proposes as "proposed", reports unknown references and counts an entity name for all its fields', () => {
    const text = '## Cele\n\n- Konto (`users.email`, `users.nie_ma`, `orders`).\n';
    const r = t.importNotice(t.emptyState(), {
      label: 'v1',
      file: 'n.md',
      format: 'md',
      text,
      map,
      now: NOW,
      role: 'IOD',
    });
    expect(r.state.links.map((l) => [l.field, l.status, l.origin]).sort()).toEqual([
      ['orders.adres', 'proposed', 'tool'],
      ['users.email', 'proposed', 'tool'],
    ]);
    expect(r.unknownRefs).toEqual([expect.objectContaining({ ref: 'users.nie_ma' })]);
  });

  it('refuses a duplicate or malformed version label', () => {
    const base = {
      file: 'n.md',
      format: 'md' as const,
      text: V1,
      map,
      now: NOW,
      role: 'IOD',
    };
    const once = t.importNotice(t.emptyState(), { ...base, label: 'v1' }).state;
    expect(() => t.importNotice(once, { ...base, label: 'v1' })).toThrow(/już zaimportowana/);
    expect(() => t.importNotice(once, { ...base, label: '../x' })).toThrow(/Oznaczenie wersji/);
  });
});

function imported(text = V1, label = 'v1', from = t.emptyState()) {
  return t.importNotice(from, {
    label,
    file: 'n.md',
    format: 'md',
    text,
    map,
    now: NOW,
    role: 'IOD',
  });
}
const confirmAll = (state: t.TransparencyState, f: t.FactsByField, notice: string) => {
  let s = state;
  for (const l of s.links.filter((x) => x.notice === notice && x.status === 'proposed')) {
    s = t.decideLink(s, { id: l.id, to: 'confirmed', role: 'IOD', now: NOW, facts: f }).state;
  }
  return s;
};

describe('decisions and history', () => {
  it('keeps who, when, what and the previous value; a conflicting decision needs --zmien and a reason', () => {
    const state = imported().state;
    const id = state.links[0]?.id as string;
    const done = t.decideLink(state, {
      id,
      to: 'confirmed',
      role: 'IOD',
      now: NOW,
      facts: facts(),
    });
    const link = done.state.links.find((l) => l.id === id);
    expect(link).toMatchObject({ status: 'confirmed', by: 'IOD', on: '2026-12-17' });

    expect(() =>
      t.decideLink(done.state, {
        id,
        to: 'rejected',
        role: 'właściciel sklepu',
        now: NOW,
        facts: facts(),
      }),
    ).toThrow(/sprzeczna/);
    expect(() =>
      t.decideLink(done.state, {
        id,
        to: 'rejected',
        role: 'IOD',
        now: NOW,
        change: true,
        facts: facts(),
      }),
    ).toThrow(/sprzeczna/); // a change without a reason is still refused

    const changed = t.decideLink(done.state, {
      id,
      to: 'rejected',
      role: 'właściciel sklepu',
      now: NOW,
      change: true,
      note: 'zdanie dotyczy innego pola',
      facts: facts(),
    });
    const last = changed.state.history.filter((h) => h.action === 'decyzja-powiązanie').pop();
    expect(last).toMatchObject({
      role: 'właściciel sklepu',
      previous: 'potwierdzone',
      next: 'odrzucone',
      note: 'zdanie dotyczy innego pola',
      at: '2026-12-17T10:00:00Z',
    });
    expect(changed.state.history.map((h) => h.seq)).toEqual(
      changed.state.history.map((_, i) => i + 1),
    );
  });

  it('refuses a second, different retention period for the same field', () => {
    const text =
      '## Okres przechowywania\n\n- Zamówienia: 3 lata (`orders.adres`).\n- Zamówienia: 5 lat (`orders.adres`).\n';
    const state = imported(text).state;
    const [a, b] = state.links;
    const one = t.decideLink(state, {
      id: a?.id as string,
      to: 'confirmed',
      role: 'IOD',
      now: NOW,
      facts: facts(),
    });
    expect(() =>
      t.decideLink(one.state, {
        id: b?.id as string,
        to: 'confirmed',
        role: 'IOD',
        now: NOW,
        facts: facts(),
      }),
    ).toThrow(/Sprzeczne decyzje/);
  });

  it('accepts the same decision twice without a second history entry', () => {
    const state = imported().state;
    const id = state.links[0]?.id as string;
    const once = t.decideLink(state, {
      id,
      to: 'undetermined',
      role: 'IOD',
      now: NOW,
      facts: facts(),
    });
    const twice = t.decideLink(once.state, {
      id,
      to: 'undetermined',
      role: 'IOD',
      now: NOW,
      facts: facts(),
    });
    expect(twice.unchanged).toBe(true);
    expect(twice.state.history).toHaveLength(once.state.history.length);
  });

  it('asks for a role and refuses an e-mail address as the role', () => {
    expect(() => t.checkRole(undefined)).toThrow(/rolę/);
    expect(() => t.checkRole('jan@firma.pl')).toThrow(/e-mail/);
    expect(t.checkRole(' IOD ')).toBe('IOD');
  });

  it('adds a link by hand, refuses an unknown field and a statement that is not there', () => {
    const state = imported('## Cele\n\n- Dostawa.\n').state;
    const s = state.notices[0]?.statements[0]?.id as string;
    const ok = t.addLink(state, {
      notice: 'v1',
      statement: s,
      field: 'orders.adres',
      aspect: 'purpose',
      role: 'IOD',
      now: NOW,
      map,
      facts: facts(),
    });
    expect(ok.link).toMatchObject({ status: 'confirmed', origin: 'human' });
    expect(() =>
      t.addLink(state, {
        notice: 'v1',
        statement: s,
        field: 'orders.nie_ma',
        role: 'IOD',
        now: NOW,
        map,
        facts: facts(),
      }),
    ).toThrow(/Nieznane pole/);
    expect(() =>
      t.addLink(state, {
        notice: 'v1',
        statement: 's-zzz',
        field: 'orders.adres',
        role: 'IOD',
        now: NOW,
        map,
        facts: facts(),
      }),
    ).toThrow(/nie ma zdania/);
  });
});

describe('queue of discrepancies', () => {
  it('"nie ustalono" stays open and visible', () => {
    const state = imported().state;
    const id = state.links[0]?.id as string;
    const undecided = t.decideLink(state, {
      id,
      to: 'undetermined',
      role: 'IOD',
      now: NOW,
      facts: facts(),
    }).state;
    const q = t.computeQueue(undecided, { map, facts: facts() });
    expect(q.items.filter((i) => i.kind === 'undetermined')).toHaveLength(1);
    expect(t.renderQueuePl(q.notice, q.items)).toContain('nie ustalono');
  });

  it('compares the notice with the rules and with the recipients, and finds uncovered fields', () => {
    const text = V1.replace('3 lata', '5 lat').replace('Kurier DPD –', 'Kurier InPost –');
    const state = confirmAll(imported(text).state, facts(), 'v1');
    const q = t.computeQueue(state, { map, facts: facts() });
    const kinds = q.items.map((i) => i.kind);
    expect(kinds).toContain('retention-differs');
    expect(kinds).toContain('recipients-differ');
    expect(kinds.filter((k) => k === 'unlinked')).toHaveLength(2); // users.email, newsletter.email
    const retention = q.items.find((i) => i.kind === 'retention-differs');
    expect(retention?.message).toContain('5 lat');
    expect(retention?.message).toContain('3 lata');
    const rec = q.items.find((i) => i.kind === 'recipients-differ');
    expect(rec?.message).toContain('Kurier DPD');
    expect(rec?.message).toContain('Kurier InPost');
  });

  it('is empty when everything agrees and the fields are described', () => {
    const text = `${V1}\n## Cele\n\n- Konto (\`users.email\`).\n- Lista (\`newsletter.email\`).\n`;
    const state = confirmAll(imported(text).state, facts(), 'v1');
    expect(t.computeQueue(state, { map, facts: facts() }).items).toEqual([]);
  });

  it('opens a re-review when a retention period changes in the rules although the schema did not', () => {
    const state = confirmAll(imported().state, facts(), 'v1');
    expect(
      t.computeQueue(state, { map, facts: facts() }).items.filter((i) => i.kind === 'review'),
    ).toEqual([]);
    const changed = facts({
      'orders.adres': {
        retention: [{ ruleId: 'ZAM', norm: '72m', endsAt: 'exact', confirmed: true }],
      },
    });
    const items = t
      .computeQueue(state, { map, facts: changed })
      .items.filter((i) => i.kind === 'review');
    expect(items).toHaveLength(1);
    expect(items[0]?.message).toContain('3 lata');
    expect(items[0]?.message).toContain('6 lat');
    // a person closes it, and the new state becomes the reference
    const closed = t.closeReview(state, {
      field: 'orders.adres',
      role: 'IOD',
      now: NOW,
      facts: changed,
      map,
    });
    expect(
      t.computeQueue(closed, { map, facts: changed }).items.filter((i) => i.kind === 'review'),
    ).toEqual([]);
    expect(closed.history.at(-1)).toMatchObject({
      action: 'przegląd-zmian-w-plikach',
      role: 'IOD',
    });
  });

  it('opens a re-review when a recipient is added to the policy although the schema did not change', () => {
    const state = confirmAll(imported().state, facts(), 'v1');
    const changed = facts({ 'orders.adres': { recipients: ['Kurier DPD', 'PayU'] } });
    const items = t.computeQueue(state, { map, facts: changed }).items;
    const review = items.find((i) => i.kind === 'review');
    expect(review?.message).toContain('dodani: payu');
    expect(items.some((i) => i.kind === 'recipients-differ')).toBe(true);
  });

  it('refuses to close a review that is not open', () => {
    const state = confirmAll(imported().state, facts(), 'v1');
    expect(() =>
      t.closeReview(state, { field: 'orders.adres', role: 'IOD', now: NOW, facts: facts(), map }),
    ).toThrow(/nie ma otwartego przeglądu/);
    expect(() =>
      t.closeReview(state, { field: 'x.y', role: 'IOD', now: NOW, facts: facts(), map }),
    ).toThrow(/Nieznane pole/);
  });

  it('reports a link to a field that left the map', () => {
    const state = imported().state;
    const smaller: DataMap = { version: 1, fields: [field('users', 'email')] };
    const q = t.computeQueue(state, { map: smaller, facts: {} });
    expect(q.items.some((i) => i.kind === 'field-gone')).toBe(true);
  });

  it('says nothing is imported yet instead of an empty queue', () => {
    expect(() => t.computeQueue(t.emptyState(), { map, facts: facts() })).toThrow(
      /Nie zaimportowano/,
    );
  });
});

describe('versions of the notice', () => {
  const V2 = V1.replace('3 lata', '6 lat').replace(
    '- Kurier DPD – dostawa (`orders.adres`)',
    '- Kurier DPD – dostawa (`orders.adres`)\n- Operator płatności PayU – płatności (`orders.adres`)',
  );

  it('compares two versions: changed period, added recipient', () => {
    const one = imported();
    const two = imported(V2, 'v2', one.state);
    const diff = t.diffNotices(
      one.state.notices[0] as t.NoticeRecord,
      two.state.notices[1] as t.NoticeRecord,
    );
    expect(diff.changed).toHaveLength(1);
    expect(diff.changed[0]?.periodsRemoved).toEqual(['36m']);
    expect(diff.changed[0]?.periodsAdded).toEqual(['72m']);
    expect(diff.added).toHaveLength(1);
    const text = t.renderDiffPl(diff);
    expect(text).toContain('3 lata -> 6 lat');
    expect(text).toContain('Operator płatności PayU');
  });

  it('a changed period or an added recipient in the notice opens a re-review of the confirmed field', () => {
    const one = imported();
    const confirmed = confirmAll(one.state, facts(), 'v1');
    const two = imported(V2, 'v2', confirmed);
    expect(two.reviewed).toEqual(['orders.adres']);
    const reasons = two.state.reviews.map((r) => r.reason).sort();
    expect(reasons).toEqual(['notice-recipients', 'notice-retention']);
    // the new links are proposals again, with a note about the earlier confirmation
    expect(
      two.state.links.filter((l) => l.notice === 'v2' && l.note !== undefined).length,
    ).toBeGreaterThan(0);
    const items = t.computeQueue(two.state, { map, facts: facts() }).items;
    expect(items.filter((i) => i.kind === 'review')).toHaveLength(2);
  });

  it('an unchanged notice opens no review', () => {
    const confirmed = confirmAll(imported().state, facts(), 'v1');
    const two = imported(V1, 'v2', confirmed);
    expect(two.reviewed).toEqual([]);
    expect(two.state.reviews).toEqual([]);
  });

  it('the exported proposals are Polish Markdown and decide nothing', () => {
    const state = confirmAll(imported(V1.replace('3 lata', '5 lat')).state, facts(), 'v1');
    const q = t.computeQueue(state, { map, facts: facts() });
    const md = t.renderProposalsMarkdown(q.notice, q.items, '2026-12-17');
    expect(md).toContain('# Propozycje zmian w informacji');
    expect(md).toContain('Stan na dzień 2026-12-17');
    expect(md).toContain('☐ przyjęto');
    expect(md).toContain('To nie jest porada prawna');
    expect(md).toContain('3 lata');
  });
});

describe('overdue tasks and restoring a backup', () => {
  const dated: t.DatedItem[] = [
    {
      source: 'policy',
      ref: 'users.email',
      field: 'users.email',
      due: '2026-12-16',
      owner: 'zespół sklepu',
    },
    { source: 'policy', ref: 'orders.adres', field: 'orders.adres', due: '2026-12-17' },
    { source: 'rule', ref: 'FV', due: '2026-12-18' },
    { source: 'exception', ref: 'x/y', due: '2026-01-01', owner: 'IOD' },
  ];

  it('counts a task late only after its day, with a fixed clock', () => {
    const items = t.computeOverdue(t.emptyState(), dated, '2026-12-17');
    expect(items.map((i) => i.ref)).toEqual(['x/y', 'users.email']);
    expect(items[1]?.daysLate).toBe(1);
    expect(t.computeOverdue(t.emptyState(), dated, '2026-12-16').map((i) => i.ref)).toEqual([
      'x/y',
    ]);
    expect(t.renderOverduePl([], '2026-12-17')).toContain('brak');
  });

  it('an open review with a term that has passed is overdue; a closed one is not', () => {
    const restored = t.registerRestore(t.emptyState(), {
      backupDate: '2026-12-10',
      role: 'IOD',
      now: NOW,
      map,
      due: '2026-12-20',
    }).state;
    expect(t.computeOverdue(restored, [], '2026-12-20')).toEqual([]);
    expect(t.computeOverdue(restored, [], '2026-12-21')).toHaveLength(3);
    const closed = t.closeReview(restored, {
      field: 'users.email',
      role: 'IOD',
      now: NOW,
      facts: facts(),
      map,
    });
    expect(t.computeOverdue(closed, [], '2026-12-21')).toHaveLength(2);
  });

  it('a restored backup sends every field (or the chosen ones) to review and keeps it in the history', () => {
    const all = t.registerRestore(t.emptyState(), {
      backupDate: '2026-12-10',
      role: 'IOD',
      now: NOW,
      map,
    });
    expect(all.fields).toHaveLength(3);
    expect(t.openReviews(all.state).every((r) => r.reason === 'restore')).toBe(true);
    const some = t.registerRestore(all.state, {
      backupDate: '2026-12-11',
      role: 'IOD',
      now: NOW,
      map,
      fields: ['users.email'],
    });
    expect(t.openReviews(some.state)).toHaveLength(3); // no duplicate for a field that is already open
    expect(some.state.history.filter((h) => h.action === 'przywrócenie-kopii')).toHaveLength(2);
  });

  it('refuses a backup date from the future, an impossible date and an unknown field', () => {
    const base = { role: 'IOD', now: NOW, map };
    expect(() => t.registerRestore(t.emptyState(), { ...base, backupDate: '2026-12-18' })).toThrow(
      /późniejsza niż dziś/,
    );
    expect(() => t.registerRestore(t.emptyState(), { ...base, backupDate: '2026-02-30' })).toThrow(
      /RRRR-MM-DD/,
    );
    expect(() =>
      t.registerRestore(t.emptyState(), { ...base, backupDate: '2026-12-10', fields: ['a.b'] }),
    ).toThrow(/Nieznane pole/);
    expect(() =>
      t.registerRestore(t.emptyState(), { ...base, backupDate: '2026-12-10', due: 'jutro' }),
    ).toThrow(/--termin/);
  });
});

describe('the state file', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'sk-przejrzystosc-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('round-trips, treats a missing file as a new project and refuses a broken one', () => {
    const path = join(dir, 'stan.json');
    expect(t.readState(path)).toEqual(t.emptyState());
    const state = imported().state;
    t.writeState(path, state);
    expect(t.readState(path)).toEqual(state);
    writeFileSync(path, '{ nie json');
    expect(() => t.readState(path)).toThrow(StonekeepError);
    expect(() => t.readState(path)).toThrow(/Nie można odczytać/);
    writeFileSync(path, JSON.stringify({ version: 2 }));
    expect(() => t.readState(path)).toThrow(/oczekiwanego formatu/);
  });

  it('notices a history that was edited by hand', () => {
    const path = join(dir, 'stan.json');
    t.writeState(path, imported().state);
    const json = JSON.parse(readFileSync(path, 'utf8')) as { history: { seq: number }[] };
    (json.history[0] as { seq: number }).seq = 5;
    writeFileSync(path, JSON.stringify(json));
    expect(() => t.readState(path)).toThrow(/Historia decyzji/);
  });
});

describe('sources of the project', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'sk-zrodla-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('refuses retention rules that the planner refuses, instead of comparing against nothing', () => {
    const rules = join(dir, 'reguly.yaml');
    writeFileSync(rules, 'version: 1\nrules: []\n');
    expect(() => t.loadSources(map, { retention: rules })).toThrow(/zostały odrzucone/);
  });

  it('reads recipients and review dates from the policy', () => {
    const policy = join(dir, 'p.yaml');
    writeFileSync(
      policy,
      'version: 1\nfields:\n  orders.adres:\n    recipients: [Kurier DPD]\n    reviewBy: 2026-06-30\n    owner: zespół\n',
    );
    const s = t.loadSources(map, { policy });
    expect(s.fields['orders.adres']?.recipients).toEqual(['Kurier DPD']);
    expect(s.dated).toEqual([expect.objectContaining({ source: 'policy', due: '2026-06-30' })]);
  });
});
