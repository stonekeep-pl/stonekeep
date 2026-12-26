/** The list of assumptions is a record of a reading, so it has to be whole and honest in form. */
import { describe, expect, it } from 'vitest';
import { ASSUMPTIONS, countAssumptions } from '../src/assumptions.js';
import { createDefaultRegistry } from '../src/index.js';

describe('assumptions against the documentation', () => {
  const types = createDefaultRegistry()
    .listCapabilities()
    .map((c) => c.type)
    .sort();

  it('every built-in integration has a list, and no list is of an unknown one', () => {
    expect(Object.keys(ASSUMPTIONS).sort()).toEqual(types);
  });

  it.each(Object.entries(ASSUMPTIONS))('%s: every row has a page, a day and one id', (_, list) => {
    expect(list.length).toBeGreaterThan(5);
    expect(new Set(list.map((a) => a.id)).size).toBe(list.length);
    for (const a of list) {
      expect(a.source).toMatch(/^https:\/\//);
      expect(a.readOn).toMatch(/^2026-\d\d-\d\d$/);
      expect(a.text.length).toBeGreaterThan(10);
      // what was changed, or what keeps a wrong guess from ending as "done"
      if (a.verdict === 'contradicted' || a.verdict === 'not_documented')
        expect(a.note, `${a.id} needs a note`).toBeTruthy();
      expect(`${a.text} ${a.note ?? ''}`).not.toContain('—');
    }
  });

  it('counts add up, and an unknown integration has no count', () => {
    for (const [type, list] of Object.entries(ASSUMPTIONS)) {
      const n = countAssumptions(type);
      expect(n).toBeDefined();
      if (!n) continue;
      expect(n.confirmed + n.contradicted + n.not_documented + n.not_readable).toBe(list.length);
    }
    expect(countAssumptions('nobody')).toBeUndefined();
    // Przelewy24 was read in a browser; GetResponse only in part, and nothing pretends otherwise.
    expect(countAssumptions('przelewy24')).toMatchObject({ confirmed: 8, not_documented: 1 });
    expect(countAssumptions('getresponse')?.not_readable).toBe(2);
  });
});
