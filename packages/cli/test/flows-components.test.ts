/** The script of a component is followed like any other file, and nothing else in the file is touched. */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { main } from '../src/index.js';

let dir: string;
beforeEach(() => (dir = mkdtempSync(join(tmpdir(), 'stonekeep-components-'))));
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const write = (files: Record<string, string>): void => {
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), text);
  }
};
async function run(...argv: string[]) {
  let [out, err] = ['', ''];
  const code = await main(argv, {
    stdout: (t) => (out += t),
    stderr: (t) => (err += t),
    cwd: dir,
    env: {},
  });
  return { code, out, err };
}
interface Report {
  findings: {
    id: string;
    fixable: boolean;
    source: { field: string };
    sink: { location: { file: string; line: number; column: number } };
  }[];
  coverage: { files: { ts: number }; gaps: { code: string; at: { file: string }[] }[] };
}
const report = async (): Promise<Report> =>
  JSON.parse((await run('flows', '.', '--format', 'json')).out) as Report;

const SCRIPT = `import type { User } from '../user';
import { opis } from '../opis';
const zapisz = (user: User) => {
  console.log('zapis', opis(user));
};
`;
const COMMON = {
  'db/1.sql': 'CREATE TABLE users (id int, email text, telefon text);\n',
  'user.ts': 'export interface User { email: string; telefon: string }\n',
  'opis.ts': "import type { User } from './user';\nexport const opis = (u: User) => u.telefon;\n",
  'stonekeep.config.json': '{"flows": {"models": {"User": "users"}}}',
};
const PAGE = '<p title="Zażółć">{{ user.email }}</p>';
const COMPONENTS: [string, string][] = [
  [
    'k/A.vue',
    `<template>${PAGE}</template>\n\n<script setup lang="ts">\n${SCRIPT}</script>\n<style>p { color: red }</style>\n`,
  ],
  [
    'k/A.svelte',
    `${PAGE}\r\n<script lang="ts">\r\n${SCRIPT.replaceAll('\n', '\r\n')}</script>\r\n`,
  ],
  ['k/A.astro', `---\n${SCRIPT}---\n${PAGE}\n`],
];

it.each(COMPONENTS)(
  '%s: through another file, at the right place, and the fix keeps the rest',
  async (file, text) => {
    write({ ...COMMON, [file]: text });
    await run('scan');
    const before = await report();
    const found = before.findings.filter((f) => f.source.field === 'telefon');
    const line = text.split('\n').findIndex((l) => l.includes('console.log')) + 1;
    expect(found.map((f) => f.sink.location)).toEqual([{ file, line, column: 3 }]);
    expect(before.coverage.files.ts).toBe(3);
    const markup = before.coverage.gaps.find((g) => g.code === 'component_markup');
    expect(markup?.at.map((a) => a.file)).toEqual([file]);

    expect(found[0]?.fixable).toBe(true);
    expect((await run('flows', '.', '--popraw', found[0]?.id ?? '', '--zastosuj')).code).toBe(0);
    const now = readFileSync(join(dir, file), 'utf8');
    expect(now).toBe(text.replace('opis(user)', "'[pominięto]'"));
    expect((await report()).findings.filter((f) => f.source.field === 'telefon')).toEqual([]);
  },
);

it('a component without TypeScript is named and not read', async () => {
  write({
    ...COMMON,
    'k/B.vue': `<template>${PAGE}</template>\n<script>\nexport default {};\n</script>\n`,
  });
  await run('scan');
  const { out } = await run('flows', '.');
  expect(out).toMatch(/Języki, których ta analiza nie czyta: .*vue/);
});
