/**
 * Network proof for the setup assistant. Everything runs against a synthetic
 * transport: a tripwire records every attempt to reach the network from this
 * process, and the one allowed request goes to an injected fetch that returns a
 * canned answer. Nothing here talks to a real model, so none of it shows how a
 * real provider behaves; it shows what Stonekeep itself hands to a transport.
 */
import dns from 'node:dns';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { syncBuiltinESMExports } from 'node:module';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import tls from 'node:tls';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  check,
  collectSchemaFields,
  createDataMap,
  loadConfig,
  readDataMap,
  scan,
  writeDataMap,
  type DataMap,
} from '@stonekeep/core';
import { main, type Io } from '../../cli/src/index.js';
import {
  PrivacyGuardError,
  SYSTEM_PROMPT,
  buildPrompt,
  buildSchemaMetadata,
  createAnthropicProvider,
  heuristicProposal,
  previewSend,
  runSetup,
  type ProposalProvider,
  type SchemaMetadata,
} from '../src/index.js';

const FIXTURE = fileURLToPath(new URL('../../../fixtures/postgres-shop/', import.meta.url));

// --- tripwire ---------------------------------------------------------------

type Responder = (input: unknown, init?: unknown) => Promise<Response>;

interface Tripwire {
  attempts: string[];
  install(fetchResponder?: Responder): void;
  restore(): void;
}

function createTripwire(): Tripwire {
  const attempts: string[] = [];
  const saved: { target: Record<string, unknown>; key: string; value: unknown }[] = [];
  const patch = (target: object, key: string, label: string, impl?: Responder): void => {
    const t = target as Record<string, unknown>;
    saved.push({ target: t, key, value: t[key] });
    t[key] =
      impl !== undefined
        ? (...args: unknown[]) => {
            attempts.push(label);
            return impl(args[0], args[1]);
          }
        : () => {
            attempts.push(label);
            throw new Error(`tripwire: ${label}`);
          };
  };
  return {
    attempts,
    install(fetchResponder) {
      const asyncFail: Responder = () => Promise.reject(new Error('tripwire: fetch'));
      patch(globalThis, 'fetch', 'fetch', fetchResponder ?? asyncFail);
      for (const [name, mod] of [
        ['http', http],
        ['https', https],
      ] as const) {
        patch(mod, 'request', `${name}.request`);
        patch(mod, 'get', `${name}.get`);
      }
      patch(net, 'connect', 'net.connect');
      patch(net, 'createConnection', 'net.createConnection');
      patch(net.Socket.prototype, 'connect', 'net.Socket.prototype.connect');
      patch(tls, 'connect', 'tls.connect');
      patch(dns, 'lookup', 'dns.lookup');
      patch(dns.promises, 'lookup', 'dns.promises.lookup');
      syncBuiltinESMExports();
    },
    restore() {
      for (const s of saved.reverse()) s.target[s.key] = s.value;
      saved.length = 0;
      syncBuiltinESMExports();
    },
  };
}

// --- helpers ----------------------------------------------------------------

const temps: string[] = [];
const tripwire = createTripwire();
beforeEach(() => {
  tripwire.attempts.length = 0;
  tripwire.install();
});
afterEach(() => {
  tripwire.restore();
  vi.unstubAllEnvs();
  for (const d of temps.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

function tempDir(prefix: string): string {
  const d = fs.mkdtempSync(join(tmpdir(), prefix));
  temps.push(d);
  return d;
}

function copyShop(): string {
  const dir = tempDir('stonekeep-net-shop-');
  for (const f of ['schema.sql', 'seed.sql', 'stonekeep-datamap.json'])
    fs.copyFileSync(join(FIXTURE, f), join(dir, f));
  return dir;
}

interface Run {
  code: number;
  stdout: string;
  stderr: string;
}
async function run(
  argv: string[],
  cwd: string,
  extra: Partial<Pick<Io, 'ask' | 'env'>> = {},
): Promise<Run> {
  let stdout = '';
  let stderr = '';
  const io: Io = {
    stdout: (t) => (stdout += t),
    stderr: (t) => (stderr += t),
    cwd,
    env: extra.env ?? {},
    ...(extra.ask ? { ask: extra.ask } : {}),
  };
  const code = await main(argv, io);
  return { code, stdout, stderr };
}

/** Every file under `dir` (relative path -> bytes as hex), to prove nothing changed. */
function snapshot(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (d: string): void => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else out[p.slice(dir.length)] = fs.readFileSync(p).toString('hex');
    }
  };
  walk(dir);
  return out;
}

interface Captured {
  url: string;
  headers: Record<string, string>;
  body: string;
}

/** Injected transport: records each request and answers with a canned Messages response. */
function mockTransport(proposalText: string) {
  const calls: Captured[] = [];
  const fetchImpl = ((input: unknown, init?: RequestInit) => {
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((v, k) => (headers[k] = v));
    calls.push({
      url: input instanceof Request ? input.url : String(input),
      headers,
      body: typeof init?.body === 'string' ? init.body : '',
    });
    return Promise.resolve(
      new Response(
        JSON.stringify({
          id: 'msg_test',
          type: 'message',
          role: 'assistant',
          model: 'claude-test',
          content: [{ type: 'text', text: proposalText }],
          stop_reason: 'end_turn',
          stop_sequence: null,
          usage: { input_tokens: 1, output_tokens: 1 },
        }),
        { status: 200, headers: { 'content-type': 'application/json', 'request-id': 'req_test' } },
      ),
    );
  }) as typeof fetch;
  return { calls, fetch: fetchImpl };
}

function anthropicWith(metadata: SchemaMetadata) {
  const transport = mockTransport(JSON.stringify(heuristicProposal(metadata)));
  const provider = createAnthropicProvider({ apiKey: 'test-key-0000', fetch: transport.fetch });
  return { provider, calls: transport.calls };
}

const CANARIES = [
  'CANARY_COMMENT_9d41',
  'CANARY_INLINE_c07e',
  'CANARY_BLOCK_51aa',
  'CANARY_LITERAL_b2e8',
  'CANARY_NAME_3c19',
  'CANARY_DEFAULT_e5f2',
  'canaryfile_a8d3',
  'canarydir_44bc',
];

/** A temp project whose canaries sit in comments, literals, defaults, file and directory names. */
function canaryProject(): string {
  const dir = tempDir('stonekeep-net-canary-');
  fs.mkdirSync(join(dir, 'canarydir_44bc'));
  fs.writeFileSync(
    join(dir, 'canarydir_44bc', 'canaryfile_a8d3.sql'),
    [
      '-- CANARY_COMMENT_9d41',
      'CREATE TABLE customers (',
      '  id integer PRIMARY KEY,',
      '  email varchar(255) NOT NULL, -- CANARY_INLINE_c07e',
      '  full_name text,',
      "  status text DEFAULT 'CANARY_DEFAULT_e5f2'",
      ');',
      '/* CANARY_BLOCK_51aa */',
      "INSERT INTO customers (id, email, full_name) VALUES (1, 'CANARY_LITERAL_b2e8', 'CANARY_NAME_3c19');",
      '',
    ].join('\n'),
  );
  return dir;
}

function datamapOf(dir: string): { datamap: DataMap; fields: ReturnType<typeof fieldsOf> } {
  const config = loadConfig(dir);
  const datamap = createDataMap(scan(config).fields);
  writeDataMap(config.datamapPath, datamap);
  return { datamap, fields: fieldsOf(dir) };
}
const fieldsOf = (dir: string) => collectSchemaFields(loadConfig(dir)).fields;

// --- 1. the tripwire works --------------------------------------------------

describe('tripwire control', () => {
  it('records and blocks each kind of network attempt', async () => {
    const tryIt = async (label: string, fn: () => unknown): Promise<void> => {
      const before = tripwire.attempts.length;
      await Promise.resolve()
        .then(fn)
        .catch(() => undefined);
      expect(tripwire.attempts.slice(before), label).toEqual([label]);
    };
    await tryIt('fetch', () => fetch('http://127.0.0.1:9/'));
    await tryIt('http.request', () => http.request('http://127.0.0.1:9/'));
    await tryIt('http.get', () => http.get('http://127.0.0.1:9/'));
    await tryIt('https.request', () => https.request('https://127.0.0.1:9/'));
    await tryIt('https.get', () => https.get('https://127.0.0.1:9/'));
    await tryIt('net.connect', () => net.connect(9, '127.0.0.1'));
    await tryIt('net.createConnection', () => net.createConnection(9, '127.0.0.1'));
    await tryIt('net.Socket.prototype.connect', () => new net.Socket().connect(9, '127.0.0.1'));
    await tryIt('tls.connect', () => tls.connect(9, '127.0.0.1'));
    await tryIt('dns.lookup', () => dns.lookup('example.invalid', () => undefined));
    await tryIt('dns.promises.lookup', () => dns.promises.lookup('example.invalid'));
  });

  it('also catches named ESM imports of the patched modules', async () => {
    const { request } = await import('node:http');
    expect(() => request('http://127.0.0.1:9/')).toThrow(/tripwire/);
    expect(tripwire.attempts).toEqual(['http.request']);
  });

  it('restores the originals', () => {
    tripwire.restore();
    expect(String(globalThis.fetch)).not.toContain('tripwire');
    expect(String(net.connect)).not.toContain('tripwire');
    expect(tripwire.attempts).toEqual([]);
    tripwire.install(); // afterEach restores once more; patching twice must stay harmless
  });
});

// --- 2. zero attempts -------------------------------------------------------

describe('offline paths make zero network attempts', () => {
  it('core scan and check on a temp project', () => {
    const dir = canaryProject();
    const config = loadConfig(dir);
    const result = scan(config);
    expect(result.fields.length).toBeGreaterThan(0);
    const map = createDataMap(result.fields);
    writeDataMap(config.datamapPath, map);
    expect(check(config, readDataMap(config.datamapPath)).ok).toBe(true);
    expect(tripwire.attempts).toEqual([]);
  });

  it('CLI scan, check and setup --offline', async () => {
    const dir = copyShop();
    const scanned = await run(['scan', dir], dir);
    expect(scanned.code).toBe(0);
    const checked = await run(['check', dir], dir);
    expect(checked.code).toBe(0);
    const setup = await run(['setup', '--offline'], dir);
    expect([0, 1]).toContain(setup.code); // 1 = proposal differs, nothing saved (no terminal)
    expect(setup.stdout).toContain('Nic nie zapisano: to okno nie przyjmuje odpowiedzi.');
    expect(tripwire.attempts).toEqual([]);
  });

  it('a request blocked by the privacy guard never reaches the transport', async () => {
    const transport = mockTransport('{}');
    const provider = createAnthropicProvider({ apiKey: 'test-key-0000', fetch: transport.fetch });
    await expect(
      provider.propose({ system: SYSTEM_PROMPT, user: 'contact jan.kowalski@example.test' }),
    ).rejects.toBeInstanceOf(PrivacyGuardError);
    expect(transport.calls).toHaveLength(0);
    expect(tripwire.attempts).toEqual([]);
  });

  it('CLI setup (Anthropic path) with an unsafe identifier stops before any request', async () => {
    vi.stubEnv('ANTHROPIC_API_KEY', 'test-key-0000');
    const dir = copyShop();
    const map = JSON.parse(fs.readFileSync(join(dir, 'stonekeep-datamap.json'), 'utf8')) as {
      fields: { entity: string; field: string }[];
    };
    (map.fields[0] as { field: string }).field = 'ref_41111111111111111';
    fs.writeFileSync(join(dir, 'stonekeep-datamap.json'), JSON.stringify(map));
    const r = await run(['setup'], dir);
    expect(r.code).toBe(2);
    expect(r.stderr).toContain('Nothing was sent');
    expect(r.stderr).not.toContain('ref_41111111111111111');
    expect(tripwire.attempts).toEqual([]);
  });
});

// --- 3. the one allowed request ---------------------------------------------

describe('an allowed request', () => {
  const ALLOWED_KEYS = [
    'entities',
    'name',
    'columns',
    'type',
    'pii',
    'category',
    'rule',
    'confidence',
  ].sort();

  const collectKeys = (v: unknown, into = new Set<string>()): Set<string> => {
    if (Array.isArray(v)) v.forEach((x) => collectKeys(x, into));
    else if (typeof v === 'object' && v !== null) {
      for (const [k, x] of Object.entries(v)) {
        into.add(k);
        collectKeys(x, into);
      }
    }
    return into;
  };

  it('sends exactly one request carrying only SchemaMetadata, and none of the canaries', async () => {
    const dir = canaryProject();
    const { datamap, fields } = datamapOf(dir);
    const metadata = buildSchemaMetadata({ datamap, fields });
    const { provider, calls } = anthropicWith(metadata);
    let out = '';
    const io = { stdout: (t: string) => (out += t), stderr: (t: string) => (out += t) };
    await runSetup({
      root: dir,
      datamapPath: loadConfig(dir).datamapPath,
      connectorPath: join(dir, 'stonekeep.connector.yaml'),
      provider,
      send: true,
      io,
    });

    expect(calls).toHaveLength(1);
    expect(tripwire.attempts).toEqual([]); // the injected fetch is not the global one
    const [call] = calls;
    if (!call) throw new Error('no request captured');
    expect(new URL(call.url).hostname).toBe('api.anthropic.com');

    const body = JSON.parse(call.body) as {
      messages: { role: string; content: unknown }[];
      system: unknown;
    };
    expect(body.system).toBe(SYSTEM_PROMPT);
    expect(body.messages).toHaveLength(1);
    const [message] = body.messages;
    expect(message?.role).toBe('user');
    const content = message?.content;
    expect(typeof content).toBe('string');
    const prefix = 'Schema metadata (JSON):\n';
    expect((content as string).startsWith(prefix)).toBe(true);
    const sent: unknown = JSON.parse((content as string).slice(prefix.length));
    expect(content).toBe(buildPrompt(metadata).user);
    expect(sent).toStrictEqual(metadata);
    expect([...collectKeys(sent)].sort()).toEqual(ALLOWED_KEYS);
    // The planted column really made it in as a name, so the check above is not vacuous.
    expect(JSON.stringify(sent)).toContain('"email"');

    const wire = `${call.url}\n${JSON.stringify(call.headers)}\n${call.body}`;
    // The local diff header on stdout names the project path; only the wire must not.
    for (const canary of [...CANARIES, basename(dir), dir])
      expect(wire, canary).not.toContain(canary);
    for (const canary of CANARIES) expect(out, canary).not.toContain(canary);
    expect(Object.keys(JSON.parse(call.body) as object).sort()).toEqual(
      ['fallbacks', 'max_tokens', 'messages', 'model', 'output_config', 'system'].sort(),
    );
    const known =
      /^(accept|anthropic-beta|anthropic-version|authorization|content-type|user-agent|x-stainless-[a-z-]+)$/;
    for (const h of Object.keys(call.headers)) expect(h).toMatch(known);
    expect(JSON.stringify(call.headers)).toContain('test-key-0000'); // the key is the only credential on the wire
  });
});

// --- 4. refusals and provider errors ----------------------------------------

describe('errors name the kind and the path, never the value', () => {
  it('guard block on the prompt', async () => {
    const { provider } = anthropicWith({ entities: [] });
    const secret = 'jan.kowalski@example.test';
    const err = await provider
      .propose({ system: SYSTEM_PROMPT, user: `x ${secret}` })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PrivacyGuardError);
    const e = err as PrivacyGuardError;
    expect(e.message).toContain('email at $.user');
    expect(e.message).not.toContain(secret);
    expect(JSON.stringify(e.findings)).not.toContain(secret);
  });

  it('guard block while building metadata (identifier and number sequence)', () => {
    const value = 'ref_41111111111111111';
    const datamap = {
      version: 1,
      fields: [
        {
          id: `t.${value}`,
          entity: 't',
          field: value,
          category: 'contact',
          rule: 'x',
          confidence: 0.9,
          source: 'sql',
          location: { file: 'a.sql', line: 1 },
        },
      ],
    } as unknown as DataMap;
    expect(() => buildSchemaMetadata({ datamap })).toThrow(PrivacyGuardError);
    try {
      buildSchemaMetadata({ datamap });
    } catch (e) {
      const m = (e as Error).message;
      expect(m).toContain('number_sequence at $.entities[0].columns[0].name');
      expect(m).not.toContain(value);
    }
  });

  it('a 500 whose body holds an e-mail is not printed through the CLI', async () => {
    const leak = 'leaked.person@example.test';
    tripwire.restore();
    tripwire.install(() =>
      Promise.resolve(
        new Response(JSON.stringify({ error: { message: `user ${leak} not found` } }), {
          status: 500,
          headers: { 'content-type': 'application/json', 'x-should-retry': 'false' },
        }),
      ),
    );
    vi.stubEnv('ANTHROPIC_API_KEY', 'test-key-0000');
    const dir = copyShop();
    const r = await run(['setup', '--send'], dir);
    expect(r.code).toBe(2);
    expect(r.stderr).toContain('the AI provider request failed');
    expect(`${r.stdout}${r.stderr}`).not.toContain(leak);
    expect(`${r.stdout}${r.stderr}`).not.toContain('not found');
    // The CLI's own provider uses the global fetch: exactly the one attempt, answered synthetically.
    expect(tripwire.attempts).toEqual(['fetch']);
  });

  it('a model refusal reports no response content', async () => {
    const transport = mockTransport('SHOULD_NOT_LEAK_refusal');
    const refusing = (async (...a: Parameters<typeof fetch>) => {
      const res = await transport.fetch(...a);
      const j = (await res.json()) as Record<string, unknown>;
      return new Response(JSON.stringify({ ...j, stop_reason: 'refusal' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;
    const provider = createAnthropicProvider({ apiKey: 'test-key-0000', fetch: refusing });
    const err = (await provider
      .propose(buildPrompt({ entities: [] }))
      .catch((e: unknown) => e)) as Error;
    expect(err).toBeInstanceOf(Error);
    expect(err.message).not.toContain('SHOULD_NOT_LEAK_refusal');
  });
});

// --- 5. declining writes nothing --------------------------------------------

describe('declining the diff writes nothing', () => {
  const existingYaml =
    'version: 1\nconnector: postgres\nconnection:\n  urlEnv: SHOP_DATABASE_URL\n';

  const setupWith = async (dir: string, ask?: () => Promise<string>) => {
    const { datamap, fields } = {
      datamap: readDataMap(join(dir, 'stonekeep-datamap.json')),
      fields: fieldsOf(dir),
    };
    const metadata = buildSchemaMetadata({ datamap, fields });
    const { provider } = anthropicWith(metadata);
    let out = '';
    const result = await runSetup({
      root: dir,
      datamapPath: join(dir, 'stonekeep-datamap.json'),
      connectorPath: join(dir, 'stonekeep.connector.yaml'),
      provider,
      send: true,
      io: {
        stdout: (t) => (out += t),
        stderr: (t) => (out += t),
        ...(ask ? { ask } : {}),
      },
    });
    return { result, out };
  };

  for (const withExisting of [false, true]) {
    for (const answer of ['n', '', 'yes', 'N', 'Y?', undefined] as const) {
      it(`answer ${JSON.stringify(answer)}${withExisting ? ' with an existing connector file' : ''}`, async () => {
        const dir = copyShop();
        if (withExisting) fs.writeFileSync(join(dir, 'stonekeep.connector.yaml'), existingYaml);
        const before = snapshot(dir);
        const { result, out } = await setupWith(
          dir,
          answer === undefined ? undefined : () => Promise.resolve(answer),
        );
        expect(result.changed).toBe(true); // there was something to decline
        expect(result.saved).toBe(false);
        expect(snapshot(dir)).toEqual(before);
        expect(out).toMatch(answer === undefined ? /nic nie zapisano/i : /Anulowano/);
        expect(tripwire.attempts).toEqual([]);
      });
    }
  }

  it.each(['Y', 'tak'])(
    'control: an explicit "%s" does write, so the checks above can fail',
    async (answer) => {
      const dir = copyShop();
      const before = snapshot(dir);
      const { result } = await setupWith(dir, () => Promise.resolve(answer));
      expect(result.saved).toBe(true);
      expect(snapshot(dir)).not.toEqual(before);
    },
  );

  it('CLI: declining through io.ask leaves the project untouched', async () => {
    const dir = copyShop();
    const before = snapshot(dir);
    const r = await run(['setup', '--offline'], dir, { ask: () => Promise.resolve('yes') });
    expect(r.code).toBe(1);
    expect(snapshot(dir)).toEqual(before);
  });
});

// --- preview ----------------------------------------------------------------

describe('previewSend', () => {
  it('makes no network attempt and shows the payload the transport then receives', async () => {
    const dir = copyShop();
    const datamap = readDataMap(join(dir, 'stonekeep-datamap.json'));
    const metadata = buildSchemaMetadata({
      datamap,
      fields: collectSchemaFields(loadConfig(dir)).fields,
    });
    const preview = previewSend(metadata);
    expect(tripwire.attempts).toEqual([]);
    expect(preview.blocked).toBe(false);

    const bodies: { system: unknown; messages: { content: unknown }[] }[] = [];
    const provider = createAnthropicProvider({
      apiKey: 'test-key-not-real',
      fetch: (_url, init) => {
        if (typeof init?.body !== 'string') throw new Error('the request body is not text');
        bodies.push(JSON.parse(init.body) as (typeof bodies)[number]);
        return Promise.reject(new Error('synthetic transport'));
      },
    });
    await expect(provider.propose(buildPrompt(metadata))).rejects.toThrow();
    expect(bodies.length).toBeGreaterThan(0); // the SDK may retry with the same body
    for (const body of bodies) {
      expect(body.system).toBe(preview.payload.system);
      expect(body.messages).toEqual([{ role: 'user', content: preview.payload.user }]);
    }
  });

  it('CLI setup --preview sends nothing and writes nothing', async () => {
    const dir = copyShop();
    const before = snapshot(dir);
    const r = await run(['setup', '--preview', '--alias', 'suggested'], dir, {
      ask: () => Promise.resolve('Y'),
    });
    expect(r.code).toBe(0);
    expect(r.stdout).toContain('support_tickets');
    expect(tripwire.attempts).toEqual([]);
    expect(snapshot(dir)).toEqual(before);
  });

  it('CLI setup asks first: no answer or a no sends nothing, only --send goes without asking', async () => {
    vi.stubEnv('ANTHROPIC_API_KEY', 'test-key-0000');
    const dir = copyShop();
    const before = snapshot(dir);
    const alone = await run(['setup'], dir);
    expect(alone.code).toBe(2);
    expect(alone.stderr).toContain('Nic nie wysłano');
    expect(alone.stderr).toContain('--send');
    for (const answer of ['', 'nie', 'yes please']) {
      const questions: string[] = [];
      const r = await run(['setup'], dir, {
        ask: (q) => {
          questions.push(q);
          return Promise.resolve(answer);
        },
      });
      expect(r.code).toBe(1);
      expect(questions).toEqual([expect.stringContaining('Wysłać?')]);
      expect(r.stdout).toContain('do firmy Anthropic, pod adres https://api.anthropic.com/');
      expect(r.stdout).toMatch(/nazwy tabel i modeli: \d+\n.*nazwy kolumn i pól: \d+/);
      expect(r.stdout).toContain('Nic nie wysłano');
    }
    expect(tripwire.attempts).toEqual([]);
    expect(snapshot(dir)).toEqual(before);
  });

  it('CLI setup --alias hides the name from the request', async () => {
    const r = await run(['setup', '--preview', '--alias', 'support_tickets'], copyShop());
    const [hidden, request] = r.stdout.split('\n\n', 2);
    expect(hidden).toContain('support_tickets');
    expect(request).toBeDefined();
    expect(r.stdout.slice(hidden?.length)).not.toContain('support_tickets');
    const both = await run(['setup', '--alias', 'suggested,users'], copyShop());
    expect(both.code).toBe(2);
    expect(tripwire.attempts).toEqual([]);
  });
});

export type { ProposalProvider };
