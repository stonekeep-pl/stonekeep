import { describe, expect, it } from 'vitest';
import { reviewChanges } from '../src/map-diff.js';
import { parsePolicy } from '../src/policy.js';
import { CASES, TODAY, policy, snap, field, type Expected } from './review-cases.js';

const key = (e: Expected): string => `${e.rule}|${e.fieldId}|${e.blocking}`;
const run = (c: (typeof CASES)[number]) => reviewChanges(c.base, c.head, { today: TODAY });

describe('reviewChanges: expectations derived from the requirement', () => {
  it('has at least 20 cases', () => {
    expect(CASES.length).toBeGreaterThanOrEqual(20);
  });

  for (const c of CASES) {
    it(c.name, () => {
      const result = run(c);
      const got = result.findings.map((f) => key(f)).sort();
      expect(got).toEqual(c.expected.map(key).sort());
      expect(result.ok).toBe(c.ok);
      expect(result.version).toBe(1);
      c.extra?.(result.findings);
    });
  }

  it('gives the same result when run again and does not change its input', () => {
    for (const c of CASES) {
      const before = JSON.stringify([c.base, c.head]);
      const a = run(c);
      const b = run(c);
      expect(b).toEqual(a);
      expect(JSON.stringify([c.base, c.head])).toBe(before);
    }
  });

  it('gives the same result for any order of the map fields', () => {
    const main = CASES[0] as (typeof CASES)[number];
    const rev = {
      ...main.head,
      map: { ...main.head.map, fields: [...main.head.map.fields].reverse() },
    };
    const a = reviewChanges(main.base, main.head, { today: TODAY });
    const b = reviewChanges(main.base, rev, { today: TODAY });
    expect(b.findings.map(key).sort()).toEqual(a.findings.map(key).sort());
  });

  it('carries identifiers only: no finding holds a purpose, owner or reason text', () => {
    for (const c of CASES) {
      const text = JSON.stringify(run(c).findings);
      for (const secret of [
        'realizacja zamówień',
        'zespół zamówień',
        'wyjątek na czas migracji',
        'obsługa konta',
      ]) {
        expect(text).not.toContain(secret);
      }
    }
  });

  it('an empty base and head with no policy are quiet', () => {
    const r = reviewChanges(snap([]), snap([]), { today: TODAY });
    expect(r).toEqual({ version: 1, findings: [], ok: true });
  });

  it('a removed field with a leftover policy entry is also dangling', () => {
    const pol = policy({ fields: { 'users.phone': { purpose: 'dostawa', owner: 'sklep' } } });
    const r = reviewChanges(
      snap([field('users.phone', 'phone')], { policy: pol }),
      snap([], { policy: pol }),
      { today: TODAY },
    );
    expect(r.findings.map(key).sort()).toEqual(
      ['field-removed|users.phone|false', 'policy-dangling|users.phone|false'].sort(),
    );
  });
});

describe('parsePolicy', () => {
  const text = (o: unknown): string => JSON.stringify(o);

  it('fills the defaults: nothing blocks, no decisions, no exceptions', () => {
    expect(parsePolicy(text({ version: 1 }))).toEqual({
      version: 1,
      blocking: [],
      fields: {},
      exceptions: [],
    });
  });

  it('keeps what the owner wrote', () => {
    const p = parsePolicy(
      text({
        version: 1,
        blocking: ['decision-missing'],
        fields: {
          'users.email': {
            purpose: 'obsługa konta',
            owner: 'zespół konta',
            recipients: ['kurier'],
          },
        },
        exceptions: [
          {
            field: 'users.email',
            rule: 'decision-missing',
            reason: 'r',
            approvedBy: 'IOD',
            expiresOn: '2026-12-31',
          },
        ],
      }),
    );
    expect(p.blocking).toEqual(['decision-missing']);
    expect(p.fields['users.email']?.recipients).toEqual(['kurier']);
    expect(p.exceptions).toHaveLength(1);
  });

  it('rejects an unknown rule in blocking', () => {
    expect(() => parsePolicy(text({ version: 1, blocking: ['no-such-rule'] }))).toThrow();
  });

  it('rejects an exception without an end date', () => {
    expect(() =>
      parsePolicy(
        text({
          version: 1,
          exceptions: [{ field: 'a.b', rule: 'field-added', reason: 'r', approvedBy: 'IOD' }],
        }),
      ),
    ).toThrow();
  });

  it('rejects an unknown version', () => {
    expect(() => parsePolicy(text({ version: 2 }))).toThrow();
  });

  it('rejects an impossible calendar date', () => {
    expect(() =>
      parsePolicy(text({ version: 1, fields: { 'a.b': { reviewBy: '2026-02-31' } } })),
    ).toThrow();
  });

  it('does not invent a legal basis: an unknown key is rejected or ignored, never filled in', () => {
    let p: ReturnType<typeof parsePolicy> | undefined;
    try {
      p = parsePolicy(text({ version: 1, fields: { 'a.b': { purpose: 'x' } } }));
    } catch {
      return;
    }
    expect(JSON.stringify(p)).not.toMatch(/art\.|6 ust|zgoda|legalBasis|legitimate/i);
  });
});
