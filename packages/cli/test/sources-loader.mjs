/**
 * Runs the TypeScript sources in a separate process, for tests that kill it. Vitest cannot kill its
 * own worker, and `dist` may be older than the sources. Needs `module.registerHooks` (Node 22.15).
 */
import { existsSync, readFileSync } from 'node:fs';
import { createRequire, registerHooks } from 'node:module';
import { fileURLToPath } from 'node:url';

const vitest = createRequire(createRequire(import.meta.url).resolve('vitest/package.json'));
const esbuild = createRequire(vitest.resolve('vite/package.json'))('esbuild');
const source = (path) => new URL(`../../${path}`, import.meta.url).href;
const PACKAGES = {
  '@stonekeep/core': source('core/src/index.ts'),
  '@stonekeep/core/engine': source('core/src/engine/index.ts'),
  '@stonekeep/core/scan': source('core/src/scan-entry.ts'),
  '@stonekeep/core/connector-config': source('core/src/engine/config.ts'),
  '@stonekeep/core/retention': source('core/src/retention/index.ts'),
  '@stonekeep/core/consent': source('core/src/consent/index.ts'),
  '@stonekeep/core/recovery': source('core/src/recovery/index.ts'),
  '@stonekeep/core/signing': source('core/src/signing/index.ts'),
  '@stonekeep/connectors': source('connectors/src/index.ts'),
  '@stonekeep/ai': source('ai/src/index.ts'),
};

registerHooks({
  resolve(specifier, context, next) {
    const known = PACKAGES[specifier];
    if (known) return { url: known, shortCircuit: true };
    if (/^\.{1,2}\/.*\.js$/.test(specifier) && context.parentURL?.startsWith('file:')) {
      const ts = new URL(specifier.replace(/\.js$/, '.ts'), context.parentURL);
      if (existsSync(fileURLToPath(ts))) return { url: ts.href, shortCircuit: true };
    }
    return next(specifier, context);
  },
  load(url, context, next) {
    if (!url.startsWith('file:') || !url.endsWith('.ts')) return next(url, context);
    const { code } = esbuild.transformSync(readFileSync(fileURLToPath(url), 'utf8'), {
      loader: 'ts',
      format: 'esm',
      target: 'node20',
    });
    return { format: 'module', shortCircuit: true, source: code };
  },
});
