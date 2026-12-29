import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const pkg = (p: string): string => fileURLToPath(new URL(`./packages/${p}`, import.meta.url));

// Node >= 22 ships an experimental global `localStorage` that shadows jsdom's
// (and is unusable without --localstorage-file). Turn it off in test workers.
const nodeMajor = Number(process.versions.node.split('.')[0]);
const execArgv = nodeMajor >= 22 ? ['--no-experimental-webstorage'] : [];

// Node reads a proxy from the environment before any file, so the workers have to start without one.
for (const name of Object.keys(process.env))
  if (/(?<!^no)_proxy$/i.test(name) || name === 'NODE_USE_ENV_PROXY')
    Reflect.deleteProperty(process.env, name);

// Said once for the whole run, before any test: on such a server everybody on this network is the administrator.
const testServer = process.env['STONEKEEP_TEST_DATABASE_URL'];
if (testServer !== undefined && URL.canParse(testServer) && new URL(testServer).password === '')
  process.stderr.write(
    '[stonekeep tests] STONEKEEP_TEST_DATABASE_URL has no password. Use only a throwaway server that nobody else can reach: the tests create and drop databases and roles on it.\n',
  );

export default defineConfig({
  esbuild: { jsx: 'automatic' },
  resolve: {
    // Run tests against source so `pnpm test` works without a build step.
    alias: [
      { find: /^@stonekeep\/core\/engine$/, replacement: pkg('core/src/engine/index.ts') },
      { find: /^@stonekeep\/core\/consent$/, replacement: pkg('core/src/consent/index.ts') },
      { find: /^@stonekeep\/core\/signing$/, replacement: pkg('core/src/signing/index.ts') },
      { find: /^@stonekeep\/core\/recovery$/, replacement: pkg('core/src/recovery/index.ts') },
      { find: /^@stonekeep\/core\/scan$/, replacement: pkg('core/src/scan-entry.ts') },
      {
        find: /^@stonekeep\/core\/connector-config$/,
        replacement: pkg('core/src/engine/config.ts'),
      },
      { find: /^@stonekeep\/core\/retention$/, replacement: pkg('core/src/retention/index.ts') },
      { find: /^@stonekeep\/core$/, replacement: pkg('core/src/index.ts') },
      { find: /^@stonekeep\/connectors$/, replacement: pkg('connectors/src/index.ts') },
      { find: /^@stonekeep\/ai$/, replacement: pkg('ai/src/index.ts') },
      { find: /^@stonekeep\/mcp$/, replacement: pkg('mcp/src/index.ts') },
    ],
  },
  test: {
    include: ['packages/*/test/**/*.test.{ts,tsx}'],
    environment: 'node',
    // no test may reach another computer, also when it forgets to intercept a request
    setupFiles: [fileURLToPath(new URL('./tools/test-network/vitest.setup.mjs', import.meta.url))],
    poolOptions: { forks: { execArgv }, threads: { execArgv } },
    // Integration tests may pull a Postgres image on first run.
    testTimeout: 60_000,
    hookTimeout: 240_000,
  },
});
