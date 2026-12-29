/** One small shop in a database of its own, and the command line or the dialog run against it. */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll } from 'vitest';
import { sql, startHarness, type PgHarness } from '../../core/test/integration/harness.js';
import type { Io } from '../src/index.js';
import { main } from './agreed.js';

export const TWO = `CREATE TABLE klienci (id int PRIMARY KEY, email text); INSERT INTO klienci VALUES (1,'ola@sklep.test'),(2,'jan@sklep.test');`;
export const ORDERS = `${TWO} CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int, kwota int); INSERT INTO zamowienia VALUES (1,1,10),(2,1,20),(3,2,30);`;
const HEAD = 'version: 1\nconnector: postgres\nsubject: { table: klienci, key: id }\n';

export interface Shop {
  dir: string;
  /** A new database with these tables, and a config that knows only the table of people. */
  start(ddl: string, config?: string): Promise<string>;
  /** Adds lines to the config, as a person would paste them. */
  addConfig(yaml: string): void;
  config(): string;
  /** Runs the command for customer 1. With `answers` a person sits at a terminal and says yes to every "do it?". */
  run(
    url: string,
    args: readonly string[],
    answers?: readonly string[],
  ): Promise<{ code: number; out: string; lastAsked: number }>;
}

/** What the program says to repeat the command with, word for word. */
export const printed = (out: string): string[] =>
  (/powtórz polecenie z: (.+)$/m.exec(out)?.[1] ?? '')
    .split(' ')
    .filter((x) => x !== '')
    .map((x) => x.replace(/^"|"$/g, ''));

export function shop(name: string): Shop {
  const dir = mkdtempSync(join(tmpdir(), `stonekeep-${name}-`));
  const file = join(dir, 'stonekeep.connector.yaml');
  let harness: PgHarness;
  beforeAll(async () => {
    harness = await startHarness();
  }, 60_000);
  afterAll(async () => {
    await harness.stop();
    rmSync(dir, { recursive: true, force: true });
  });
  return {
    dir,
    async start(ddl, config = '') {
      const url = await harness.newDatabase();
      await sql(url, ddl);
      writeFileSync(file, `${HEAD}${config}`);
      return url;
    },
    addConfig: (yaml) => writeFileSync(file, `${readFileSync(file, 'utf8')}${yaml}`),
    config: () => readFileSync(file, 'utf8'),
    async run(url, args, answers) {
      let out = '';
      let lastAsked = -1;
      const left = answers === undefined ? undefined : [...answers];
      const io: Io = {
        stdout: (t) => (out += t),
        stderr: (t) => (out += t),
        cwd: dir,
        env: { STONEKEEP_DATABASE_URL: url, KTO: '1' },
        ...(left
          ? {
              ask: (q: string) => {
                if (/^Zapisać je\?|^Wykona/.test(q)) return Promise.resolve('tak');
                lastAsked = out.length;
                return Promise.resolve(left.shift() ?? '1');
              },
            }
          : {}),
      };
      const code = await main([...args, '--subject-env', 'KTO', '--connector', file], io);
      return { code, out, lastAsked };
    },
  };
}
