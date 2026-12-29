/** Every category of the built-in rules has words for people, in both languages, wherever it is shown. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { renderBreachMarkdown, type BreachImpact } from '../src/breach.js';
import { dataCategoryLabel } from '../src/ropa-render.js';
import { DEFAULT_RULES_URL } from '../src/rules.js';

const { rules } = JSON.parse(readFileSync(DEFAULT_RULES_URL, 'utf8')) as {
  rules: { category: string }[];
};
const CATEGORIES = [...new Set(rules.map((r) => r.category))].sort();

describe.each(['pl', 'en'] as const)('names of categories, %s', (language) => {
  it('the record of processing names each of them', () => {
    expect(CATEGORIES).toContain('other');
    for (const c of CATEGORIES) {
      expect(dataCategoryLabel(language, c), c).not.toBe(c);
      expect(dataCategoryLabel(language, c), c).not.toContain('_');
    }
  });

  it('the draft of a breach notification shows no bare code', () => {
    const impact: BreachImpact = {
      subjectTable: 'klienci',
      awareAt: null,
      discoveredAt: null,
      notifyBy: null,
      tables: [],
      records: 1,
      subjects: { linked: 1, unlinkedRows: 0, min: 1, max: 1 },
      categories: CATEGORIES.map((category) => ({ category, columns: [] })),
      risk: 'high',
      highRiskCategories: [],
    };
    const text = renderBreachMarkdown(impact, { language });
    for (const c of CATEGORIES.filter((x) => x.includes('_'))) expect(text).not.toContain(c);
    expect(text).toContain(language === 'pl' ? 'inne dane o osobie' : 'other personal data');
  });
});

it('"other" is called the same everywhere', () => {
  expect(dataCategoryLabel('pl', 'other')).toBe('Inne dane o osobie');
  expect(dataCategoryLabel('en', 'other')).toBe('Other personal data');
});
