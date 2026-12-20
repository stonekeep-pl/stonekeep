import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const read = (path: string): string => readFileSync(`${root}${path}`, 'utf8');

/**
 * A subpath without an entry here is read from `dist`: on a fresh checkout there is none, so lint and typecheck
 * fail in CI, and on a computer with an old build they check against old types.
 */
it.each(['core', 'connectors', 'cli', 'ai', 'mcp'])(
  'packages/%s reads the types of every subpath of @stonekeep/core from the sources',
  (name) => {
    const { exports } = JSON.parse(read('packages/core/package.json')) as {
      exports: Record<string, unknown>;
    };
    const config = read(`packages/${name}/tsconfig.json`);
    const missing = Object.keys(exports)
      .filter((k) => !k.endsWith('.json'))
      .map((k) => `@stonekeep/core${k.slice(1)}`)
      .filter((k) => !config.includes(`"${k}": [`));
    expect(missing).toEqual([]);
  },
);
