// Regression floor for the synthetic Polish corpus (packages/core/eval). Run
// `node packages/core/eval/run.mjs` for the full tables; this test only stops a silent drop.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadConfig, loadDefaultRules, compileRuleSet, classify, scan } from '../src/index.js';

interface Case {
  id: string;
  family: string;
  lang: string;
  entity: string;
  field: string;
  type: string;
  expected: string | null;
}
const corpus = JSON.parse(
  readFileSync(new URL('../eval/corpus.pl.json', import.meta.url), 'utf8'),
) as { cases: Case[] };
const metricsPath = '../eval/metrics.mjs';
const { splitOf } = (await import(metricsPath)) as { splitOf: (family: string) => string };
const rules = compileRuleSet(loadDefaultRules());
const decided = corpus.cases.filter((c) => c.expected !== 'ambiguous');
const predict = (c: Case): string | null =>
  classify({ names: [c.field], rawType: c.type, entity: c.entity }, rules)?.category ?? null;
const scanText = (file: string, text: string) => {
  const dir = mkdtempSync(join(tmpdir(), 'stonekeep-eval-pl-'));
  try {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), text);
    return scan(loadConfig(dir));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

describe('synthetic Polish corpus', () => {
  it('keeps the size and the split that the published numbers refer to', () => {
    expect(corpus.cases).toHaveLength(587);
    expect(corpus.cases.filter((c) => splitOf(c.family) === 'heldout')).toHaveLength(291);
  });

  // [part, lowest precision, lowest recall]. Held-out families were not used for tuning, and their
  // recall is much lower: the rules know the words they were given.
  it.each([
    ['tune', 0.98, 0.99],
    ['heldout', 0.95, 0.77],
  ])('%s does not get worse', (part, minPrecision, minRecall) => {
    const cases = decided.filter((c) => splitOf(c.family) === part);
    const flagged = cases.filter((c) => predict(c) !== null);
    const right = flagged.filter((c) => predict(c) === c.expected).length;
    const personal = cases.filter((c) => c.expected !== null).length;
    expect(right / flagged.length).toBeGreaterThanOrEqual(minPrecision);
    expect(right / personal).toBeGreaterThanOrEqual(minRecall);
  });

  it('treats PESEL as a national id, not as an Art. 9 category', () => {
    for (const field of ['pesel', 'numer_pesel', 'nrPesel', 'PESEL'])
      expect(classify({ names: [field] }, rules)?.category).toBe('government_id');
  });

  it('drops a personal word only when it describes a thing, never by its ending alone', () => {
    const of = (name: string) => classify({ names: [name], rawType: 'text' }, rules)?.category;
    for (const name of ['model_telefonu', 'telefonModel', 'adres_magazynu', 'szablon_email'])
      expect(of(name), name).toBeUndefined();
    // `marka` is also the genitive of the name Marek.
    expect(of('imie_marka')).toBe('identity');
    expect(of('nazwisko_marka')).toBe('identity');
    expect(of('pesel_pliku')).toBe('government_id');
    expect(of('szablon_umowy_pesel')).toBe('government_id');
    expect(of('haslo_pliku')).toBe('credential');
    expect(of('diagnoza_model')).toBe('health');
  });

  it('does not let a boolean type hide special-category and health data', () => {
    const reported = (name: string) => {
      const c = classify({ names: [name], rawType: 'boolean' }, rules);
      return c && c.confidence >= 0.5 ? c.category : null; // 0.5 is the default minConfidence
    };
    expect(reported('czlonek_zwiazku_zawodowego')).toBe('special_category');
    expect(reported('niepelnosprawny')).toBe('health');
    expect(reported('email')).toBeNull();
  });
});

describe('an unreadable schema is not an empty schema', () => {
  it.each([
    ['schema.prisma', 'model User {\n  id Int @id\n  email String\n'],
    ['user.entity.ts', '@Entity()\nexport class User {\n  @Column()\n  email: string;\n'],
  ])('%s without a closing brace is reported as incomplete', (file, text) => {
    const result = scanText(file, text);
    expect(result.fields).toEqual([]);
    expect(result.incomplete).toHaveLength(1);
    expect(result.incomplete[0]).toContain(file);
  });

  it('ordinary TypeScript with an unbalanced brace in a string stays silent', () => {
    const text = "@Entity()\nexport class A {\n  @Column()\n  email: string;\n  t = '{';\n}\n";
    expect(scanText('a.entity.ts', text).incomplete).toEqual([]);
  });
});
