/** Every suite with a database is in a group for MySQL and MariaDB, or is left out there with a reason. */
import { existsSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const file: string = join(root, 'tools/mysql-proof/groups.mjs');
const { GROUPS, LEFT_OUT } = (await import(/* @vite-ignore */ `file://${file}`)) as {
  GROUPS: Record<string, { files: string[] }>;
  LEFT_OUT: Record<string, string>;
};
const there = readdirSync(join(root, 'packages'), { withFileTypes: true })
  .filter((d) => d.isDirectory() && existsSync(join(root, 'packages', d.name, 'test')))
  .flatMap((d) =>
    readdirSync(join(root, 'packages', d.name, 'test'), { recursive: true, withFileTypes: true }),
  )
  .filter((f) => f.isFile() && f.name.endsWith('.int.test.ts'))
  .map((f) => relative(root, join(f.parentPath, f.name)).replaceAll('\\', '/'));
const grouped = Object.values(GROUPS).flatMap((g) => g.files);

describe('the tests that prove MySQL and MariaDB', () => {
  it('no suite is left out without a word', () => {
    const known = new Set([...grouped, ...Object.keys(LEFT_OUT)]);
    expect(there.length).toBeGreaterThan(40);
    expect(there.filter((f) => !known.has(f))).toEqual([]);
  });

  it('no suite stands in two places, and none is named that is not there', () => {
    const all = [...grouped, ...Object.keys(LEFT_OUT)];
    expect(all.filter((f, i) => all.indexOf(f) !== i)).toEqual([]);
    expect(all.filter((f) => !there.includes(f))).toEqual([]);
  });

  it('what is left out has a reason that can be read', () => {
    for (const reason of Object.values(LEFT_OUT)) expect(reason.length).toBeGreaterThan(40);
  });
});
