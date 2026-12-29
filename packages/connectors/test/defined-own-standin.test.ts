/**
 * The stand-in printed on the page "Dodaj własną usługę" is taken from the page and started as
 * written. The example description of the same page then runs against it: a newcomer who copies
 * both gets a working first try, and the two messages name what a smaller stand-in lacks.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  defaultSecretResolver,
  definedPlugin,
  parseServiceDefinition,
  type SaasConnector,
} from '../src/index.js';
import { testHttp } from './fakes.js';

const page = readFileSync(
  fileURLToPath(new URL('../../docs/wlasna-usluga.md', import.meta.url)),
  'utf8',
);
const example = /```json\n([\s\S]*?)\n```/.exec(page)?.[1] ?? '';
const standin = /```js\n([\s\S]*?)\n```/.exec(page)?.[1] ?? '';
const KEY = 'invented-key-0000';
const HER = { email: 'anna@example.test', name: 'Anna Zmyślona' };

let dir: string;
let child: ChildProcess | undefined;
let base = '';

const start = async (code: string): Promise<string> => {
  const file = join(dir, `atrapa-${Math.random().toString(36).slice(2)}.mjs`);
  writeFileSync(file, code);
  child?.kill();
  child = spawn(process.execPath, [file], {
    env: { ...process.env, USLUGA_MOJ_CRM_KEY: KEY, PORT: '0' },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  return new Promise<string>((ok, fail) => {
    const timer = setTimeout(() => fail(new Error('the stand-in did not start')), 15_000);
    child?.stdout?.on('data', (d: Buffer) => {
      const at = /http:\/\/127\.0\.0\.1:\d+/.exec(d.toString())?.[0];
      if (at === undefined) return;
      clearTimeout(timer);
      ok(at);
    });
    child?.on('exit', (code) => fail(new Error(`the stand-in ended with ${code}`)));
  });
};

const connect = async (apiBase: string, definition = example): Promise<SaasConnector> => {
  const parsed = parseServiceDefinition(JSON.parse(definition));
  if (!parsed.ok) throw new Error(parsed.problems.join('; '));
  const plugin = definedPlugin(parsed.definition, { origin: 'user', erase: 'refused' });
  return plugin.create(
    plugin.configSchema.parse({
      type: 'moj-crm',
      apiKey: 'env:USLUGA_MOJ_CRM_KEY',
      apiBase,
      identity: { email: { column: 'email' }, name: { column: 'full_name' } },
    }),
    {
      secrets: defaultSecretResolver({ USLUGA_MOJ_CRM_KEY: KEY }),
      logger: () => undefined,
      http: testHttp(),
    },
  );
};

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'stonekeep-atrapa-'));
  base = await start(standin);
});
afterAll(() => {
  child?.kill();
  rmSync(dir, { recursive: true, force: true });
});

describe('the stand-in of the guide, started as it is printed', () => {
  it('is short and answers everything the example asks: the key, the search, the record', async () => {
    expect(standin.split('\n').length).toBeLessThanOrEqual(30);
    const c = await connect(base);
    await expect(c.verifyCredentials()).resolves.toBeUndefined();
    const copy = await c.export?.(HER);
    expect(copy?.records).toMatchObject([
      { resource: 'contact', data: { id: 'k1', email: HER.email } },
    ]);
    const out = await c.erase(HER, 'delete', { dryRun: true });
    expect(out.coverage).toContainEqual({
      resource: 'contact',
      state: 'manual_required',
      reason: 'no_erase_api',
      count: 1,
    });
    // somebody else is a miss, not an error
    const miss = await c.erase({ email: 'ktos@example.test', name: 'Ktoś Inny' }, 'delete', {
      dryRun: true,
    });
    expect(miss.coverage).toContainEqual(
      expect.objectContaining({ reason: 'search_not_conclusive', count: null }),
    );
  });

  it('a wrong key is refused by the stand-in, and the message says which call failed', async () => {
    const parsed = parseServiceDefinition(JSON.parse(example));
    if (!parsed.ok) throw new Error('example');
    const plugin = definedPlugin(parsed.definition, { origin: 'user', erase: 'refused' });
    const c = await plugin.create(
      plugin.configSchema.parse({
        type: 'moj-crm',
        apiKey: 'env:USLUGA_MOJ_CRM_KEY',
        apiBase: base,
        identity: { email: { column: 'email' } },
      }),
      {
        secrets: defaultSecretResolver({ USLUGA_MOJ_CRM_KEY: 'another-key' }),
        logger: () => undefined,
        http: testHttp(),
      },
    );
    await expect(c.verifyCredentials()).rejects.toThrow(
      /sprawdzenie danych dostępowych się nie udało: GET \/v1\/ping odpowiedziało 401/,
    );
  });
});

describe('a smaller stand-in, as a newcomer writes it first', () => {
  it('without the address of check.path: the message names that call, not the key', async () => {
    const at = await start(standin.replace("'/v1/ping'", "'/v1/nothing-here'"));
    const c = await connect(at);
    const error = await c.verifyCredentials().catch((e: unknown) => e);
    expect(String(error)).toContain(
      'sprawdzenie danych dostępowych się nie udało: GET /v1/ping odpowiedziało 404',
    );
    expect(String(error)).toContain('klucz nie został oceniony');
    expect(String(error)).toContain('check.path');
  });

  it('a search that answers with a bare list: the message names the place in the description', async () => {
    const bare = standin.replace(/json\(200, \{\s*items: ([^\n]*?),?\s*\}\);/, 'json(200, $1);');
    expect(bare).not.toBe(standin);
    const at = await start(bare);
    const c = await connect(at);
    const error = await c.erase(HER, 'delete', { dryRun: true }).catch((e: unknown) => e);
    expect(String(error)).toContain('odpowiedź usługi ma inny kształt niż w dokumentacji');
    expect(String(error)).toContain('pod „items” (rowsAt) nie ma listy');
    expect(String(error)).toContain('nie wiadomo, sprawdź ręcznie');
  });
});
