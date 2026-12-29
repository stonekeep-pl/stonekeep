/* eslint-disable @typescript-eslint/no-non-null-assertion -- indexing fixed-size test fixtures */
import { describe, expect, it } from 'vitest';
import type { CheckResult } from '../src/check.js';
import { escapeCode, renderReviewMarkdown, reviewMessage } from '../src/review-render.js';
import {
  REVIEW_RULES,
  oneQuestionPerField,
  type ReviewFinding,
  type ReviewResult,
} from '../src/review-types.js';
import { toSarif } from '../src/sarif.js';

const empty = { ok: true, unmapped: [], stale: [], changed: [] } as unknown as CheckResult;

const review = (findings: ReviewFinding[]): ReviewResult => ({
  version: 1,
  findings,
  ok: !findings.some((f) => f.blocking),
});

const added: ReviewFinding = {
  rule: 'field-added',
  fieldId: 'users.numer_pesel',
  blocking: false,
  location: { file: 'db/001.sql', line: 4 },
};

describe('renderReviewMarkdown', () => {
  it('asks a concrete question per finding and orders blocking first', () => {
    const md = renderReviewMarkdown(
      review([
        added,
        {
          rule: 'recipient-added',
          fieldId: 'orders.address',
          blocking: true,
          after: 'kurier',
        },
      ]),
      { baseLabel: 'main' },
    );
    expect(md).toContain('Do czego potrzebne jest pole `users.numer_pesel`?');
    expect(md).toContain('Czy `kurier` ma dostawać `orders.address` i na jakiej umowie?');
    expect(md).toContain('`db/001.sql:4`');
    expect(md.indexOf('blokuje')).toBeLessThan(md.indexOf('pytanie'));
    expect(md).toContain('Jak odpowiedzieć');
    expect(md).toContain('stonekeep.policy.yaml');
    expect(md).not.toMatch(/podstaw[aęy] prawn/i);
  });

  it('neutralises untrusted ids: pipes, backticks, html, mentions, links', () => {
    const evil = 'a|b`c <img src=x onerror=1> @octocat [x](http://e.test)\nnext';
    const md = renderReviewMarkdown(review([{ ...added, fieldId: evil, after: evil }]), {
      baseLabel: 'ma`in|x',
    });
    const rows = md.split('\n').filter((l) => l.startsWith('| ') && !l.startsWith('| ---'));
    // header + one row, every row has exactly 5 unescaped cells
    expect(rows).toHaveLength(2);
    for (const r of rows) expect(r.replace(/\\\|/g, '').split('|')).toHaveLength(7);
    expect(md).not.toContain('a|b');
    // every untrusted fragment sits inside a code span
    expect(md).toMatch(/`a\\\|b'c <img[^`]*`/);
    expect(md.split('\n').filter((l) => l.includes('\n'))).toHaveLength(0);
  });

  it('names the edited rule and shows values only when there are any', () => {
    const md = renderReviewMarkdown(
      review([
        { rule: 'decision-changed', fieldId: 'a.text', blocking: false },
        {
          rule: 'decision-changed',
          fieldId: 'a.date',
          blocking: false,
          before: '2026-01-01',
          after: '2027-01-01',
        },
        {
          rule: 'policy-changed',
          fieldId: 'blocking:field-added',
          blocking: true,
          before: 'field-added',
        },
      ]),
      { baseLabel: 'main' },
    );
    const row = (id: string) => md.split('\n').find((l) => l.startsWith(`| \`${id}\``));
    expect(row('a.text')).toContain(
      '| zmieniono cel, właściciela, czynność, okres lub informację dla osób |',
    );
    expect(row('a.date')).toContain('lub termin przeglądu: `2026-01-01` → `2027-01-01` |');
    expect(row('blocking:field-added')).toContain(
      '| zmieniono zasady kontroli: `field-added` → — | Kto zatwierdził zmianę `blocking:field-added`',
    );
  });

  it('treats patterns inside an identifier as text', () => {
    const finding = {
      ...added,
      rule: 'recipient-added' as const,
      fieldId: '{a}$&',
      after: '$1{f}',
    };
    const md = renderReviewMarkdown(review([finding]), { baseLabel: 'main' });
    expect(md).toContain('Czy `$1{f}` ma dostawać `{a}$&` i');
  });

  it('says when nothing changed', () => {
    expect(renderReviewMarkdown(review([]), { baseLabel: 'main' })).toContain(
      'nic się nie zmieniło',
    );
  });

  it('summarises a first introduction instead of listing every field', () => {
    const many = Array.from({ length: 300 }, (_, i) => ({ ...added, fieldId: `t.f${i}` }));
    const md = renderReviewMarkdown(review(many), { baseLabel: 'main', baseHadMap: false });
    expect(md).toContain('pierwsze wprowadzenie');
    expect(md).toContain('| Nowe pole z danymi osobowymi | 300 |');
    expect(md).not.toContain('t.f299');
  });

  it('caps the table', () => {
    const many = Array.from({ length: 80 }, (_, i) => ({ ...added, fieldId: `t.f${i}` }));
    const md = renderReviewMarkdown(review(many), { baseLabel: 'main' });
    expect(md).toContain('Pokazano 50 z 80');
    expect(md).toContain('Pominięte: Nowe pole z danymi osobowymi: 30.');
  });

  it('never cuts what matters: blocking, policy, hidden, recipients and meaning', () => {
    const noise = Array.from({ length: 200 }, (_, i) => ({ ...added, fieldId: `a.f${i}` }));
    const kinds: Partial<ReviewFinding>[] = [
      { blocking: true },
      { rule: 'policy-changed' },
      { hiddenBy: 'marker' },
      { rule: 'recipient-added', after: 'kurier' },
      { rule: 'meaning-changed', before: 'contact', after: 'health' },
    ];
    const important = kinds.flatMap((k, kind) =>
      Array.from({ length: 30 }, (_, i) => ({ ...added, ...k, fieldId: `z.k${kind}_${i}` })),
    );
    for (const baseHadMap of [true, false]) {
      const md = renderReviewMarkdown(review([...noise, ...important]), {
        baseLabel: 'main',
        baseHadMap,
      });
      for (const f of important) expect(md).toContain(`| \`${f.fieldId}\` |`);
      const at = kinds.map((_, kind) => md.indexOf(`z.k${kind}_0\``));
      expect([...at].sort((a, b) => a - b)).toEqual(at);
    }
  });

  it('stays below the size that GitHub accepts and says first what does not fit', () => {
    const long = 'ż'.repeat(110);
    const many = Array.from({ length: 6000 }, (_, i) => ({
      ...added,
      fieldId: `${i}${long}`,
      blocking: i >= 3000,
    }));
    for (const baseHadMap of [true, false]) {
      const md = renderReviewMarkdown(review(many), { baseLabel: 'main', baseHadMap });
      expect(Buffer.byteLength(md)).toBeLessThan(1024 * 1024);
      const at = md.indexOf('Tabela nie mieści wszystkich ważnych pozycji');
      expect(at).toBeGreaterThan(0);
      expect(at).toBeLessThan(md.indexOf('| Pole |'));
      const rows = md.split('\n').filter((l) => l.includes('| blokuje |')).length;
      expect(md).toContain(`Brakuje: Nowe pole z danymi osobowymi: ${3000 - rows}.`);
      expect(md).not.toContain('| pytanie |');
      expect(md).toContain('Jak odpowiedzieć');
    }
  });

  it('uses Polish plural forms', () => {
    const line = (n: number, blocking: number) =>
      renderReviewMarkdown(
        review(
          Array.from({ length: n }, (_, i) => ({
            ...added,
            fieldId: `t.f${i}`,
            blocking: i < blocking,
          })),
        ),
        { baseLabel: 'main' },
      );
    expect(line(1, 1)).toContain('1 pozycja do przejrzenia, w tym 1 blokująca.');
    expect(line(3, 2)).toContain('3 pozycje do przejrzenia, w tym 2 blokujące.');
    expect(line(12, 5)).toContain('12 pozycji do przejrzenia, w tym 5 blokujących.');
    expect(line(22, 0)).toContain('22 pozycje do przejrzenia, żadna nie blokuje.');
  });

  it('puts the warning about an outdated map first and does not say that nothing changed', () => {
    const md = renderReviewMarkdown(
      {
        ...review([]),
        notes: [
          { code: 'rules-newer', items: ['field-added'] },
          { code: 'map-outdated', items: ['users.numer_pesel'] },
        ],
      },
      { baseLabel: 'main' },
    );
    expect(md.split('\n')[2]).toMatch(
      /^- \*\*Uwaga\.\*\* Mapa danych jest nieaktualna: .*numer_pesel/,
    );
    expect(md).not.toContain('nic się nie zmieniło');
    expect(md).toContain('blokuje już także: `field-added`');
  });

  it('explains when an exception from the same pull request starts to work', () => {
    expect(renderReviewMarkdown(review([added]), { baseLabel: 'main' })).toContain(
      'zadziała dopiero po scaleniu',
    );
  });

  it('shows control characters and direction overrides instead of sending them', () => {
    const id = 'a\n::stop-commands::x\r\u001b[2J\u202eb\\|c';
    const f = { ...added, fieldId: id, location: { file: 'm\n::x', line: 1 } };
    for (const text of [
      renderReviewMarkdown(
        { ...review([f]), notes: [{ code: 'map-stale', items: [id] }] },
        { baseLabel: 'main' },
      ),
      reviewMessage(f),
      reviewMessage({ code: 'map-stale', items: [id] }),
    ]) {
      expect(text).toContain('a\\n::stop-commands::x\\r\\u001b[2J\\u202eb');
      expect(text).not.toMatch(/^\s*::/m);
      for (const c of ['\u001b', '\u202e', '\r']) expect(text).not.toContain(c);
    }
    const row = renderReviewMarkdown(review([f]), { baseLabel: 'main' })
      .split('\n')
      .find((l) => l.startsWith('| `a'));
    expect(row?.replace(/\\\|/g, '').split('|')).toHaveLength(7);
  });
});

describe('toSarif with review', () => {
  it('is byte-identical without review', () => {
    expect(JSON.stringify(toSarif(empty))).toBe(JSON.stringify(toSarif(empty, false, undefined)));
    const log = toSarif(empty) as { runs: { tool: { driver: { rules: unknown[] } } }[] };
    expect(log.runs[0]!.tool.driver.rules).toHaveLength(2);
  });

  it('counts paths from the top of the repository only when asked to', () => {
    const uris = (pathPrefix?: string) => {
      const check = {
        ...empty,
        unmapped: [{ id: 'a.b', category: 'c', confidence: 1, location: added.location }],
      } as unknown as CheckResult;
      const policy: ReviewFinding = { rule: 'policy-dangling', fieldId: 'x.y', blocking: false };
      const log = toSarif(check, false, review([added, policy]), { pathPrefix }) as unknown as {
        runs: {
          results: {
            locations: { physicalLocation: { artifactLocation: { uri: string } } }[];
          }[];
        }[];
      };
      return log.runs[0]!.results.map((r) => r.locations[0]!.physicalLocation.artifactLocation.uri);
    };
    expect(uris()).toEqual(['db/001.sql', 'db/001.sql', 'stonekeep.policy.yaml']);
    expect(uris('apps/shop')).toEqual([
      'apps/shop/db/001.sql',
      'apps/shop/db/001.sql',
      'apps/shop/stonekeep.policy.yaml',
    ]);
  });

  it('adds valid, stable review results, also without a location', () => {
    const findings: ReviewFinding[] = [
      added,
      { rule: 'policy-dangling', fieldId: 'ghost.field', blocking: true },
      { rule: 'field-removed', fieldId: 'x.y', blocking: false },
    ];
    const a = toSarif(empty, false, review(findings));
    const b = toSarif(empty, false, review(findings));
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));

    const log = a as unknown as {
      $schema: string;
      version: string;
      runs: {
        tool: {
          driver: {
            name: string;
            rules: { id: string; defaultConfiguration: { level: string } }[];
          };
        };
        results: {
          ruleId: string;
          level: string;
          message: { text: string };
          locations: {
            physicalLocation: { artifactLocation: { uri: string }; region: { startLine: number } };
          }[];
          partialFingerprints: Record<string, string>;
        }[];
      }[];
    };
    expect(log.version).toBe('2.1.0');
    expect(typeof log.$schema).toBe('string');
    const run = log.runs[0]!;
    expect(run.tool.driver.name).toBe('Stonekeep');
    const ruleIds = run.tool.driver.rules.map((r) => r.id);
    expect(new Set(ruleIds).size).toBe(ruleIds.length);
    for (const rule of REVIEW_RULES) expect(ruleIds).toContain(`stonekeep/${rule}`);
    expect(run.results).toHaveLength(3);
    const fps = new Set<string>();
    for (const r of run.results) {
      expect(ruleIds).toContain(r.ruleId);
      expect(['note', 'error']).toContain(r.level);
      expect(r.message.text.length).toBeGreaterThan(0);
      const loc = r.locations[0]!.physicalLocation;
      expect(loc.artifactLocation.uri.length).toBeGreaterThan(0);
      expect(loc.region.startLine).toBeGreaterThanOrEqual(1);
      fps.add(r.partialFingerprints['stonekeepReview/v1']!);
    }
    expect(fps.size).toBe(3);
    expect(run.results[0]!.level).toBe('note');
    expect(run.results[1]!.level).toBe('error');
    expect(run.results[1]!.locations[0]!.physicalLocation.artifactLocation.uri).toBe(
      'stonekeep.policy.yaml',
    );
    expect(run.results[0]!.locations[0]!.physicalLocation.artifactLocation.uri).toBe('db/001.sql');
  });
});

describe('one question per field', () => {
  const missing: ReviewFinding = { ...added, rule: 'decision-missing' };
  const gone: ReviewFinding = { ...added, rule: 'field-removed', fieldId: 'users.tel' };
  const left: ReviewFinding = { ...gone, rule: 'policy-dangling' };

  it('joins a new field with its missing decision, and a gone field with its left-over one', () => {
    const joined = oneQuestionPerField([added, missing, gone, left]);
    expect(joined.map((f) => [f.rule, f.fieldId])).toEqual([
      ['decision-missing', 'users.numer_pesel'],
      ['field-removed', 'users.tel'],
    ]);
  });

  it.each([
    ['the field', { ...added, blocking: true }, missing],
    ['the decision', added, { ...missing, blocking: true }],
  ])('keeps blocking when only %s blocks', (_name, first, second) => {
    const joined = oneQuestionPerField([first, second]);
    expect(joined).toHaveLength(1);
    expect(joined[0]?.blocking).toBe(true);
  });

  it('joins nothing else: other fields, other rules, a decision without a new field', () => {
    const list: ReviewFinding[] = [
      added,
      { ...missing, fieldId: 'users.inne' },
      { ...left, fieldId: 'users.literowka' },
      { ...added, rule: 'recipient-added', after: 'kurier' },
    ];
    expect(oneQuestionPerField(list)).toEqual(list);
  });

  it.each([[undefined], ['settings'], ['marker']] as const)(
    'says that the field is new, also when it is hidden by: %s',
    (hiddenBy) => {
      const both = [added, missing].map((f) => ({ ...f, ...(hiddenBy && { hiddenBy }) }));
      const md = renderReviewMarkdown(review(both), { baseLabel: 'main' });
      expect(md.match(/^\| `users\.numer_pesel`/gm)).toHaveLength(1);
      expect(md).toContain('nowe pole z danymi osobowymi');
      expect(md).toContain('bez celu lub właściciela');
      if (hiddenBy) expect(md).toContain('ma być pominięte w mapie');
      const [one] = oneQuestionPerField(both);
      expect(reviewMessage(one!)).toContain('nowe pole z danymi osobowymi');
    },
  );

  it('the Markdown names the command of the reader', () => {
    const md = renderReviewMarkdown(
      { ...review([]), notes: [{ code: 'map-outdated', items: ['a.b'] }] },
      { baseLabel: 'main', command: 'npx @stonekeep/cli@1.2.3' },
    );
    expect(md).toContain('„npx @stonekeep/cli@1.2.3 scan”');
  });
});

describe('escapeCode: what cannot end a code span or a table cell', () => {
  it('turns every pipe into an escaped one', () => {
    expect(escapeCode('a|b|c')).toBe('`a\\|b\\|c`');
  });

  it('a backslash before a pipe cannot cancel our own', () => {
    expect(escapeCode('a\\|b')).toBe('`a⧵\\|b`');
    expect(escapeCode('a\\\\|b')).toBe('`a⧵⧵\\|b`');
    expect(escapeCode('a\\|b\\\\\\|c')).toBe('`a⧵\\|b⧵⧵⧵\\|c`');
  });

  it('other backslashes stay as they are: a code span does not read them', () => {
    expect(escapeCode('C:\\dir\\file')).toBe('`C:\\dir\\file`');
    expect(escapeCode('a\\b|')).toBe('`a\\b\\|`');
  });

  it('a backtick cannot end the span, a line break is written out', () => {
    expect(escapeCode('a`b\nc')).toBe("`a'b\\nc`");
  });
});
