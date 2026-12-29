/**
 * `main` for the tests that are about something else: a real deletion there comes with the two words it needs,
 * the name of the database and the services of the config. Whoever says "tak" to the plan types the name.
 * What happens without them is in `where-it-changes.int.test.ts`, which does not use this.
 */
import { existsSync, readFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { loadConnectorConfig } from '@stonekeep/core/connector-config';
import { databaseIn } from '../../core/test/integration/harness.js';
import { main as program, type Io } from '../src/index.js';

const nameOf = (url: string): string =>
  /^(?:postgres|postgresql|mysql|mariadb):/.test(url)
    ? databaseIn(url)
    : basename(decodeURIComponent(url.replace(/^(?:sqlite|file):/, '').replace(/[?#].*$/, '')));

/** The names under `saas`; a broken config is the business of the test. */
function servicesOf(argv: readonly string[], io: Io): string[] {
  const at = argv.indexOf('--connector');
  const file = resolve(io.cwd, (at >= 0 ? argv[at + 1] : undefined) ?? 'stonekeep.connector.yaml');
  try {
    if (!existsSync(file) || readFileSync(file, 'utf8') === '') return [];
    return loadConnectorConfig(file).config.saas.map((s) => s.name ?? s.type);
  } catch {
    return [];
  }
}

export async function main(argv: string[], io: Io): Promise<number> {
  const url = io.env.STONEKEEP_DATABASE_URL;
  if (argv[0] !== 'delete' || !argv.includes('--apply') || url === undefined)
    return program(argv, io);
  const services = servicesOf(argv, io);
  const { ask } = io;
  if (ask && !argv.includes('--plan') && !argv.includes('--json'))
    return program(argv, {
      ...io,
      ask: async (q) => {
        if (q.includes('w tych usługach')) return 'tak';
        const answer = await ask(q);
        return q.includes('Wpisz nazwę bazy') && /^(?:t|tak|y|yes)$/i.test(answer.trim())
          ? nameOf(url)
          : answer;
      },
    });
  return program(
    [
      ...argv,
      ...(argv.includes('--database') ? [] : ['--database', nameOf(url)]),
      ...(services.length > 0 && !argv.includes('--services')
        ? ['--services', services.join(',')]
        : []),
    ],
    io,
  );
}
