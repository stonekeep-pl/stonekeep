/** `stonekeep init` in a project that uses MongoDB: one paragraph more, and nothing else is different. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { EXIT_OK, main, type Io } from '../src/index.js';
import { mongoSigns } from '../src/mongo-signs.js';

const temps: string[] = [];
afterAll(() => {
  for (const t of temps) rmSync(t, { recursive: true, force: true, maxRetries: 5 });
});
const folder = (files: Record<string, string>): string => {
  const dir = mkdtempSync(join(tmpdir(), 'stonekeep-init-mongo-'));
  temps.push(dir);
  mkdirSync(join(dir, '.git'));
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(join(dir, name, '..'), { recursive: true });
    writeFileSync(join(dir, name), content);
  }
  return dir;
};
async function run(cwd: string, argv: string[]) {
  let stdout = '';
  let stderr = '';
  const io: Io = { stdout: (t) => (stdout += t), stderr: (t) => (stderr += t), cwd, env: {} };
  const code = await main(argv, io);
  expect(`${stdout}${stderr}`).not.toContain('—');
  // On Windows the program is typed `stonekeep.cmd`; the sentences are the same.
  return { code, stdout: stdout.replaceAll('stonekeep.cmd', 'stonekeep'), stderr };
}
const SQL = 'CREATE TABLE users (\n  id int,\n  email text\n);\n';

describe('init and MongoDB', () => {
  it('sees the packages and the provider of Prisma, and no sign where there is none', () => {
    expect(
      mongoSigns(
        folder({
          'package.json': JSON.stringify({
            dependencies: { mongoose: '^8.0.0', pg: '^8.0.0' },
            devDependencies: { mongodb: '^6.0.0' },
          }),
          'prisma/schema.prisma': 'datasource db {\n  provider = "mongodb"\n  url = env("X")\n}\n',
        }),
      ),
    ).toEqual(['pakiet mongodb', 'pakiet mongoose', 'provider Prismy w prisma/schema.prisma']);
    expect(
      mongoSigns(
        folder({
          'package.json': '{"dependencies":{"pg":"8","mongodb-memory-server-x":"1"}}',
          'prisma/schema.prisma': 'datasource db {\n  provider = "postgresql"\n}\n',
        }),
      ),
    ).toEqual([]);
    // A package.json that is no JSON is no sign and no error.
    expect(mongoSigns(folder({ 'package.json': '{ mongoose' }))).toEqual([]);
  });

  it('says what the program does with MongoDB, on which real server it was checked, and nothing new elsewhere', async () => {
    const withMongo = folder({
      'schema.sql': SQL,
      'package.json': JSON.stringify({ name: 'sklep', dependencies: { mongoose: '^8.0.0' } }),
    });
    const r = await run(withMongo, ['init', '.']);
    expect(r.code).toBe(EXIT_OK);
    expect(r.stdout).toContain('W projekcie widać bazę MongoDB (pakiet mongoose).');
    expect(r.stdout).toContain('stonekeep mongo');
    expect(r.stdout).toContain('Niczego w bazie nie usuwa.');
    expect(r.stdout).toContain(
      'Tę część sprawdzono na jednym prawdziwym serwerze, MongoDB 8.3.18; czego nie sprawdzono, mówi opis: https://github.com/stonekeep-pl/stonekeep/blob/main/packages/docs/mongodb.md',
    );

    const without = folder({
      'schema.sql': SQL,
      'package.json': JSON.stringify({ name: 'sklep', dependencies: { pg: '^8.0.0' } }),
    });
    const plain = await run(without, ['init', '.']);
    expect(plain.code).toBe(EXIT_OK);
    expect(plain.stdout).not.toContain('MongoDB');
    // The two outputs differ by that one paragraph and by nothing else.
    const paragraph = /\nW projekcie widać bazę MongoDB[^\n]*\n/;
    expect(r.stdout.replace(paragraph, '')).toBe(plain.stdout);
  });
});
