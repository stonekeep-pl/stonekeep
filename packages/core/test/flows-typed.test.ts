/** A type that somebody wrote out says more than no type, so the result may never be quieter with it. */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { analysePaths, resolveConfig, scan } from '../src/index.js';

let root: string;
beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'stonekeep-typed-'));
  writeFileSync(
    join(root, '1.sql'),
    'CREATE TABLE klienci (id int, imie text, email text, miasto text, uwagi text);\n',
  );
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

async function sent(param: string, content: string, declared = '') {
  writeFileSync(
    join(root, 'a.ts'),
    `import OpenAI from 'openai';
const o = new OpenAI();
${declared}
export async function wektor(${param}) {
  await o.chat.completions.create({ model: 'm', messages: [{ role: 'user', content: ${content} }] });
}
`,
  );
  const config = resolveConfig(root, {});
  const { fields } = scan(config);
  const look = async (askIn?: string[]) => {
    const r = await analysePaths({
      root,
      config: {},
      map: { version: 1, fields },
      ruleSet: config.ruleSet,
      ...(askIn && { askIn }),
    });
    return {
      fields: r.findings
        .filter((f) => f.source.unassessed !== true)
        .map((f) => f.source.field)
        .sort(),
      /** By the name of the field, or as a place where nobody knows what goes out. */
      isAsked:
        r.findings.some((f) => f.source.unassessed === true) ||
        r.coverage.gaps.some((g) => g.code === 'unknown_value'),
    };
  };
  return { flows: (await look()).fields, pr: await look(['a.ts']) };
}

describe('a field of an object whose type is written in place', () => {
  it.each([
    ['k: { miasto: string }', "'Miasto: ' + k.miasto", ['miasto']],
    ['k?: { miasto?: string | null }', "'Miasto: ' + k?.miasto", ['miasto']],
    ['{ miasto }: { miasto: string }', "'Miasto: ' + miasto", ['miasto']],
    ['k: { miasto: string }[]', 'k.map((x) => x.miasto).join()', ['miasto']],
    ['k: Partial<{ miasto: string }>', '`Miasto: ${k.miasto}`', ['miasto']],
    ['k: { gdzie: { miasto: string } }', 'k.gdzie.miasto', ['miasto']],
    ['k: { miasto: string }', 'JSON.stringify(k)', ['miasto']],
    ['k: { miasto: string; imie: string }', 'k.imie + k.miasto', ['imie', 'miasto']],
    ['k: { miasto: string; imie: string }', 'JSON.stringify(k)', ['imie', 'miasto']],
    ['k: { ulica: string }', 'k.ulica', ['ulica']],
    ['k: { ip: string }', 'k.ip', ['ip']],
    ['k: { telefon: number }', 'k.telefon', ['telefon']],
  ])('%s, %s', async (param, content, fields) => {
    const { flows, pr } = await sent(param, content);
    expect(flows).toEqual(fields);
    expect(pr.fields).toEqual(fields);
  });

  it('a table that is called obiekt keeps its own meaning', async () => {
    const { flows } = await sent('k: Obiekt', 'k.miasto', 'interface Obiekt { miasto: string }');
    expect(flows).toEqual([]);
  });
});

describe('a text that somebody writes, or data without a name, in a change', () => {
  const FIELDS = ['uwagi', 'tresc', 'wiadomosc', 'notatka', 'dane'];
  it.each(FIELDS)('%s is asked about with a type as without one', async (field) => {
    const content = `k.${field}`;
    expect((await sent('k: any', content)).pr.isAsked).toBe(true);
    expect((await sent(`k: { ${field}: string }`, content)).pr.isAsked).toBe(true);
    expect((await sent(`k: { ${field}: any }`, content)).pr.isAsked).toBe(true);
    const wpis = `interface Zgloszenie { ${field}: string }`;
    expect((await sent('k: Zgloszenie', content, wpis)).pr.isAsked).toBe(true);
    expect((await sent('k: Zgloszenie', 'JSON.stringify(k)', wpis)).pr.isAsked).toBe(true);
  });

  it.each([
    ['k: { ile: number; ok: boolean }', '`${k.ile} ${k.ok}`'],
    ["k: { stan: 'nowy' | 'stary' }", 'k.stan'],
    ['k: { dane: number; uwagi: boolean | null; wiadomosc: Date }', 'JSON.stringify(k)'],
    ["k: { dane: 'a' | 'b'; body: number[] }", 'JSON.stringify(k)'],
    ['k: { tytul: string }', 'k.tytul'],
  ])('%s has nothing to ask about', async (param, content) => {
    const { flows, pr } = await sent(param, content);
    expect(flows).toEqual([]);
    expect(pr).toEqual({ fields: [], isAsked: false });
  });
});
