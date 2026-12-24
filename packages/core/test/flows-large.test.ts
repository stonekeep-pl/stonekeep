/** A large file is a small one with more of the same: the same paths, and no minutes of waiting. */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { analysePaths, resolveConfig } from '../src/index.js';

const temps: string[] = [];
afterAll(() => temps.forEach((t) => rmSync(t, { recursive: true, force: true })));

const USER = 'interface User { email: string; telefon: string }\n';

async function analyse(text: string) {
  const root = mkdtempSync(join(tmpdir(), 'stonekeep-large-'));
  temps.push(root);
  writeFileSync(join(root, 'a.ts'), text);
  const start = performance.now();
  const report = await analysePaths({
    root,
    config: {},
    map: { version: 1, fields: [] },
    ruleSet: resolveConfig(root, {}).ruleSet,
    timeBudgetMs: 600_000,
  });
  const at = (line: number): string => text.split('\n')[line - 1] ?? '';
  return {
    seconds: (performance.now() - start) / 1000,
    unread: report.coverage.unread,
    /** Field and line of code of every place, by the name of the function and not by its number. */
    places: report.findings.flatMap((f) =>
      [f.sink.location, ...f.alsoAt].map((l) => `${f.source.field}: ${at(l.line)}`),
    ),
  };
}

/** One object that gets a function, a text and a later value for each number. */
const shop = (n: number): string => {
  const out = [`${USER}const SKLEP: any = {};\nconst INNY = SKLEP;`];
  for (let i = 0; i < n; i++)
    out.push(
      `SKLEP.a${i} = (u: User) => { console.log(u.email, ${i}); };`,
      `SKLEP.t${i} = 'x';`,
      `INNY.b${i} = (k: any) => { console.log(k.telefon, ${i}); };`,
    );
  out.push(
    'SKLEP.a1 = (u: User) => { console.log(u.telefon, "zamiast"); };',
    'export const z = (u: User) => { SKLEP.b0(u); };',
    'export default SKLEP;',
  );
  return `${out.join('\n')}\n`;
};
/** Few enough places for all of them to stand in the report. */
const inFirst = (n: number) => (place: string) => Number(/, (\d+)\)/.exec(place)?.[1] ?? 0) < n;

describe('one object with very many functions', () => {
  it('has the same paths as with a few', async () => {
    const small = await analyse(shop(20));
    const large = await analyse(shop(400));
    expect(small.places.length).toBeGreaterThan(40);
    expect(large.unread).toEqual([]);
    expect(large.places.filter(inFirst(20)).sort()).toEqual(small.places.sort());
    expect(large.places).toHaveLength(small.places.length + 2 * 380);
  }, 60_000);

  it('8000 of them take seconds', async () => {
    const lines = Array.from(
      { length: 8000 },
      (_, i) => `S.a${i} = (u: User) => { console.log(u.email); };`,
    );
    const { places, unread, seconds } = await analyse(
      `${USER}const S: any = {};\n${lines.join('\n')}\nexport default S;\n`,
    );
    expect(unread).toEqual([]);
    expect(places).toHaveLength(8000);
    // measured on one laptop: 48 seconds when each name copied the object, less than 4 now
    expect(seconds).toBeLessThan(25);
  }, 180_000);
});

describe('many names set at once', () => {
  it('the last one counts, and what came before under another name stays', async () => {
    const { places } = await analyse(`${USER}export function f(u: User, inne: any) {
  const a = { ...u, email: 'x' };
  console.log(a);
  const b = { ...{ email: 1, telefon: 2 }, ...u };
  console.log(b);
  const c = Object.assign({}, u, { telefon: 0 });
  console.log(c);
  console.log({ ...a, ...{ telefon: 'y' } });
}
`);
    expect(places.map((p) => p.trim().replace(/\s+/g, ' ')).sort()).toEqual([
      'email: console.log(b);',
      'email: console.log(c);',
      'telefon: console.log(a);',
      'telefon: console.log(b);',
    ]);
  });
});
