/** Constants that a changed file imports: what is opened for them, and where that ends. */
import { describe, expect, it } from 'vitest';
import { changedNetworkCalls } from '../src/index.js';

const URL_ = "'https://api.partner.example/v1'";
const uses = (name: string, from: string): string =>
  `import { ${name} } from '${from}';\nexport const f = (n: number) => fetch(${name}, { body: \`\${n}\` });\n`;

async function calls(
  changed: Record<string, string>,
  others: Record<string, string>,
  isLate?: () => boolean,
) {
  const opened: string[] = [];
  const project = {
    has: (path: string) => Object.hasOwn(others, path),
    read(path: string) {
      opened.push(path);
      return others[path];
    },
  };
  const now = Object.entries(changed).map(([path, text]) => ({ path, text }));
  const map = { version: 1 as const, fields: [] };
  const r = await changedNetworkCalls([], now, [{}], map, isLate, {
    before: project,
    now: project,
  });
  return { to: r.calls.map((c) => c.recipient), unfinished: r.unfinished.now, opened };
}

describe('a constant from another file', () => {
  it('is followed, and a file is opened once for all calls', async () => {
    const twice = `${uses('ADRES', './adresy')}export const g = () => fetch(ADRES);\n`;
    const r = await calls(
      { 'src/a.ts': twice },
      { 'src/adresy.ts': `export const ADRES = ${URL_};` },
    );
    expect(r).toEqual({
      to: ['api.partner.example', 'api.partner.example'],
      unfinished: [],
      opened: ['src/adresy.ts'],
    });
  });

  it('ends in a circle of files, of one file and of constants without imports', async () => {
    const circle = {
      'src/x.ts': "import { Y } from './y';\nexport const X = Y;\n",
      'src/y.ts': "import { X } from './x';\nexport const Y = X;\n",
      'src/sam.ts': "import { S } from './sam';\nexport const S = S;\n",
    };
    const r = await calls(
      {
        'src/a.ts': uses('X', './x'),
        'src/b.ts': uses('S', './sam'),
        'src/c.ts': 'const A = B.x;\nconst B = A.y;\nexport const f = () => fetch(A);\n',
      },
      circle,
    );
    expect(r.unfinished).toEqual([]);
    expect(r.to.slice(0, 2)).toEqual(['X', 'S']);
    expect(r.to).toHaveLength(3);
    expect(r.opened.sort()).toEqual(['src/sam.ts', 'src/x.ts', 'src/y.ts']);
  });

  it('a file that cannot be parsed costs the host and not the changed file', async () => {
    const deep = `export const ADRES = ${URL_};\nexport const x = ${'['.repeat(20_000)}${']'.repeat(20_000)};\n`;
    for (const text of [deep, `export const ADRES = ${URL_};\nexport const x = {\n`]) {
      const r = await calls({ 'src/a.ts': uses('ADRES', './adresy') }, { 'src/adresy.ts': text });
      expect([r.to, r.unfinished]).toEqual([['ADRES'], []]);
    }
  });

  it('no further file is opened when the time is up', async () => {
    const many = Array.from({ length: 60 }, (_, i) => `x${i}`);
    const others = Object.fromEntries(
      many.map((x) => [`src/${x}.ts`, `export const ${x.toUpperCase()}_URL = ${URL_};\n`]),
    );
    const text = many
      .map(
        (x) => `import { ${x.toUpperCase()}_URL } from './${x}';\nfetch(${x.toUpperCase()}_URL);\n`,
      )
      .join('');
    let opened = 0;
    const counted = Object.defineProperties(
      {},
      Object.fromEntries(
        Object.entries(others).map(([k, v]) => [k, { enumerable: true, get: () => (opened++, v) }]),
      ),
    ) as Record<string, string>;
    const r = await calls({ 'src/a.ts': text }, counted, () => opened >= 5);
    expect(r.unfinished).toEqual(['src/a.ts']);
    expect(opened).toBe(5);
  });
});
