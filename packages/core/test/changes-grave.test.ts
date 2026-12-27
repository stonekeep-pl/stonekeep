/**
 * Without a decision of the client about new recipients a change only asks, with one exception: a number of
 * the state, health and the other special categories, money and passwords do not go to a new recipient
 * until somebody answers for this field and this recipient in the rules of the project.
 */
import { describe, expect, it } from 'vitest';
import { parseChangePolicy, verdictOf } from '../src/index.js';

type Subject = Parameters<typeof verdictOf>[0];
const TODAY = '2026-12-26';
const to = (more: Partial<Subject> = {}): Subject => ({
  kind: 'new-recipient',
  origin: 'code',
  fieldId: 'klienci.pesel',
  category: 'government_id',
  sink: 'external',
  recipient: 'api.analityka.example',
  certain: true,
  ...more,
});
const rules = (body: string) =>
  parseChangePolicy(`version: 1\nrevision: '1'\norganization: wisla\nproject: sklep\n${body}`);

describe('a new recipient of grave data, when the client has decided nothing about new recipients', () => {
  it.each(['government_id', 'health', 'special_category', 'financial', 'credential'])(
    'stops the change: %s',
    (category) => {
      expect(verdictOf(to({ category }), undefined, TODAY)).toEqual({
        decision: 'block',
        because: 'new-recipient',
        grave: true,
      });
    },
  );

  it('also for a recipient that runs a model, and with rules that say nothing of new recipients', () => {
    expect(verdictOf(to({ kind: 'new-ai-transfer', ai: true }), undefined, TODAY).decision).toBe(
      'block',
    );
    expect(verdictOf(to(), rules('decisions:\n  new-field: zablokuj\n'), TODAY).decision).toBe(
      'block',
    );
  });

  it.each(['contact', 'identity', 'location', 'online_identifier', 'demographic', undefined])(
    'only asks for %s',
    (category) => {
      expect(verdictOf(to({ category }), undefined, TODAY)).toEqual({
        decision: 'review',
        because: 'new-recipient',
      });
    },
  );

  it('only asks where the code does not show the whole way or the table, and for a service of the company', () => {
    for (const more of [
      { certain: false },
      { likely: true as const },
      { untyped: true as const },
      { unassessed: true as const },
      { sink: 'own' as const },
      { sink: 'unknown' as const },
      // written into the answers of the field by a person, and found in no code
      { origin: 'policy' as const },
    ])
      expect(verdictOf(to(more), undefined, TODAY).decision, JSON.stringify(more)).toBe('review');
  });

  it('stops where only the table is guessed and the name says the same grave category by itself', () => {
    const more = { likely: true as const, graveByName: true as const };
    expect(verdictOf(to(more), undefined, TODAY).decision).toBe('block');
    expect(verdictOf(to({ ...more, answered: true }), undefined, TODAY).decision).toBe('review');
    expect(verdictOf(to({ ...more, untyped: true }), undefined, TODAY).decision).toBe('review');
    expect(verdictOf(to({ ...more, certain: false }), undefined, TODAY).decision).toBe('review');
  });

  it('only asks when the answers for the field name this recipient', () => {
    expect(verdictOf(to({ answered: true }), undefined, TODAY)).toEqual({
      decision: 'review',
      because: 'new-recipient',
    });
  });

  it('other kinds of change keep their answer', () => {
    expect(verdictOf(to({ kind: 'new-place' }), undefined, TODAY).decision).toBe('show');
    expect(verdictOf(to({ kind: 'new-path', sink: 'log' }), undefined, TODAY).decision).toBe(
      'review',
    );
    expect(verdictOf(to({ kind: 'new-field', sink: undefined }), undefined, TODAY).decision).toBe(
      'review',
    );
  });
});

describe('what the client wrote down decides', () => {
  it('a decision about new recipients is taken as it is written, milder or not', () => {
    expect(
      verdictOf(to(), rules('decisions:\n  new-recipient: wymagaj przeglądu\n'), TODAY),
    ).toEqual({ decision: 'review', because: 'new-recipient' });
    expect(verdictOf(to(), rules('decisions:\n  new-recipient: pokaż\n'), TODAY).decision).toBe(
      'show',
    );
    expect(verdictOf(to(), rules('decisions:\n  new-recipient: zablokuj\n'), TODAY)).toEqual({
      decision: 'block',
      because: 'new-recipient',
    });
  });

  const exception = (recipient: string, expiresOn: string) =>
    rules(
      `exceptions:\n  - rule: new-recipient\n    field: klienci.pesel\n    recipient: ${recipient}\n    owner: IOD\n    reason: umowa powierzenia z 1.12.2026\n    expiresOn: ${expiresOn}\n`,
    );

  it('an exception for this field and this recipient lets the change through, until its last day', () => {
    const v = verdictOf(to(), exception('api.analityka.example', '2027-06-30'), TODAY);
    expect(v.decision).toBe('show');
    expect(v.exception?.state).toBe('valid');
    expect(v.grave).toBeUndefined();
  });

  it('an exception for another recipient, or one that is over, does not', () => {
    expect(verdictOf(to(), exception('inna-firma', '2027-06-30'), TODAY).decision).toBe('block');
    const over = verdictOf(to(), exception('api.analityka.example', '2026-12-01'), TODAY);
    expect(over.decision).toBe('block');
    expect(over.exception?.state).toBe('ended');
  });
});
