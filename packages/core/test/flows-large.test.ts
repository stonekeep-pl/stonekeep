/** A large file is a small one with more of the same: the same paths, and no minutes of waiting. */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { EditRules } from '../src/flows/paths/rules.js';
import {
  analysePaths,
  changedNetworkCalls,
  renderPaths,
  resolveConfig,
  type AnalysePathsOptions,
} from '../src/index.js';

const temps: string[] = [];
afterAll(() => temps.forEach((t) => rmSync(t, { recursive: true, force: true })));

const USER = 'interface User { email: string; telefon: string }\n';

async function analyse(text: string, more: Partial<AnalysePathsOptions> = {}) {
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
    ...more,
  });
  const lines = text.split('\n');
  const at = (line: number): string => lines[line - 1] ?? '';
  return {
    seconds: (performance.now() - start) / 1000,
    report,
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

describe('one customer at the top of a file, and thousands of functions that log a copy', () => {
  const FIELDS =
    'email telefon imie nazwisko pesel adres miasto kodPocztowy ulica nip dataUrodzenia iban'.split(
      ' ',
    );
  const copies = (n: number): string =>
    [
      `interface Klient { ${FIELDS.map((x) => `${x}: string`).join('; ')} }`,
      'declare const klient: Klient;',
      ...Array.from(
        { length: n },
        (_, i) => `export function f${i}() { console.log({ ...klient }); }`,
      ),
      '',
    ].join('\n');

  it('every path is there and can be cut, in seconds', async () => {
    const { report, places, seconds } = await analyse(copies(1500));
    expect(report.findings).toHaveLength(FIELDS.length);
    expect(places).toHaveLength(1500 * FIELDS.length);
    expect(report.findings.every((f) => f.fixable)).toBe(true);
    // measured on one laptop: 95 seconds when each edit was compared with every path, 2 now
    expect(seconds).toBeLessThan(25);
  }, 180_000);

  it('the same in a change, where an object without a value is asked about', async () => {
    const { report, places, seconds } = await analyse(copies(8000), {
      askIn: ['a.ts'],
      fixesFor: [],
    });
    expect(places).toHaveLength(8000 * FIELDS.length);
    expect(report.coverage.gaps).toEqual([]);
    // it grew with the square of the file: 17 seconds for half as many, less than 5 now for all
    expect(seconds).toBeLessThan(30);
  }, 180_000);

  it('when the time is up, the paths stay and one sentence says what was not looked at', async () => {
    let t = 0;
    const spy = vi.spyOn(EditRules.prototype, 'candidates');
    spy.mockImplementationOnce(() => {
      t = 700_000;
      return [];
    });
    const { report } = await analyse(copies(3), { now: () => t });
    spy.mockRestore();
    expect(report.coverage.unread).toEqual([]);
    expect(report.findings).toHaveLength(FIELDS.length);
    // the first one was looked at, and it has no edit here
    const late = report.findings.filter((f) => f.fixUnchecked);
    expect(late).toHaveLength(FIELDS.length - 1);
    expect(late.some((f) => f.fixable)).toBe(false);
    const text = renderPaths(report);
    expect(
      text.split('Zabrakło czasu, żeby sprawdzić, czy da się przygotować poprawkę'),
    ).toHaveLength(FIELDS.length);
  });
});

describe('calls to the network in a change', () => {
  const file = { path: 'a.ts', text: "export const a = () => fetch('https://x.example.com/a');\n" };
  const none = { version: 1 as const, fields: [] };

  it('are looked for only while there is time, and the files left over are named', async () => {
    const all = await changedNetworkCalls([], [file], [{}], none);
    expect(all.calls).toHaveLength(1);
    const late = await changedNetworkCalls([file], [file], [{}], none, () => true);
    expect(late).toEqual({
      calls: [],
      unreadable: [],
      unfinished: { before: ['a.ts'], now: ['a.ts'] },
    });
  });
});
