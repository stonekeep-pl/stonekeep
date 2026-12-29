/** Switches one guard of `../mysql-mutations.mjs` off while its file is loaded: GUARD=<number>. */
import { fileURLToPath } from 'node:url';
import { defineConfig, mergeConfig } from 'vitest/config';
import base from '../../vitest.config.ts';
import { MUTATIONS } from '../mysql-mutations.mjs';

const [file, from, to] = MUTATIONS[Number(process.env.GUARD)];

export default mergeConfig(
  base,
  defineConfig({
    root: fileURLToPath(new URL('../..', import.meta.url)),
    plugins: [
      {
        name: 'guard-off',
        enforce: 'pre',
        transform(code, id) {
          if (!id.replace(/\\/g, '/').endsWith(`/engine/${file}`)) return undefined;
          const text = code.replace(/\r\n/g, '\n');
          if (text.split(from).length !== 2) throw new Error(`GUARD NOT FOUND: ${from}`);
          return text.replace(from, () => to);
        },
      },
    ],
  }),
);
