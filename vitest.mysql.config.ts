/**
 * The engine suites written for PostgreSQL, on MySQL or MariaDB:
 *
 *   STONEKEEP_TEST_ENGINE=mariadb STONEKEEP_TEST_MARIADB_URL=… pnpm exec vitest run --config vitest.mysql.config.ts
 *
 * Cases that are about PostgreSQL itself are left out by name in `mysql-setup.ts`.
 */
import { defineConfig, mergeConfig } from 'vitest/config';
import base from './vitest.config.js';

export default mergeConfig(
  base,
  defineConfig({
    test: {
      include: ['packages/{core,cli,connectors}/test/**/*.int.test.ts'],
      setupFiles: ['packages/core/test/integration/mysql-setup.ts'],
    },
  }),
);
