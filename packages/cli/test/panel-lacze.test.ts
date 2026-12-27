/**
 * The one module that talks to the panel (`panel-lacze.ts`): the signed bytes against the vectors that both
 * sides of the contract share, the address it agrees to connect to, and what it does when nobody answers.
 */
import { createHash, createPublicKey, verify } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import {
  PanelProblem,
  fingerprintOf,
  keyFromSeed,
  panelAddress,
  panelState,
  publicBytes,
  seedOf,
  sendFile,
  signatureOf,
  signedText,
  wireTime,
  type RequestParts,
} from '../src/panel-lacze.js';

interface Vectors {
  key: { seedHex: string; publicKey: string; fingerprint: string; check: string };
  cases: {
    name: string;
    panel: string;
    method: 'GET' | 'POST';
    path: string;
    time: string;
    nonce: string;
    kind: string;
    body: string;
    bodySha256: string;
    signedText: string;
    signedHex: string;
    headers: Record<string, string>;
  }[];
}
const vectors = JSON.parse(
  readFileSync(fileURLToPath(new URL('./most/lacze-wektory.json', import.meta.url)), 'utf8'),
) as Vectors;
const key = keyFromSeed(Buffer.from(vectors.key.seedHex, 'hex'));

describe('the signed request', () => {
  it('the vectors are the very file that the tests of the panel read', () => {
    const file = fileURLToPath(new URL('./most/lacze-wektory.json', import.meta.url));
    const text = readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
    expect(createHash('sha256').update(text).digest('hex')).toBe(
      '5f270a8654b5f970e344f892b2accf96ee7c91f41023082a3efb26799e8d916e',
    );
  });
  it('the test key is the one of the vectors', () => {
    expect(publicBytes(key).toString('base64url')).toBe(vectors.key.publicKey);
    expect(fingerprintOf(key)).toBe(vectors.key.fingerprint);
    expect(fingerprintOf(key).slice(0, 8)).toBe(vectors.key.check);
    expect(seedOf(key).toString('hex')).toBe(vectors.key.seedHex);
  });

  it.each(vectors.cases.map((c) => [c.name, c] as const))('%s', (_, c) => {
    const parts: RequestParts = {
      method: c.method,
      host: new URL(panelAddress(c.panel)).host,
      path: c.path,
      time: c.time,
      nonce: c.nonce,
      kind: c.kind,
      bodySha256: c.bodySha256,
    };
    expect(signedText(parts)).toBe(c.signedText);
    expect(Buffer.from(signedText(parts), 'utf8').toString('hex')).toBe(c.signedHex);
    expect(signatureOf(parts, key)).toBe(c.headers['x-stonekeep-signature']);
    expect(c.signedText.endsWith('\n')).toBe(false);
  });

  it('what really goes over the wire is signed the same way, with the bytes of the body', async () => {
    const [c] = vectors.cases.filter((x) => x.kind === 'statystyki');
    if (c === undefined) throw new Error('the vectors have changed');
    let seen: { headers: Record<string, unknown>; body: Buffer; url: string } | undefined;
    const server = createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => {
        seen = { headers: request.headers, body: Buffer.concat(chunks), url: request.url ?? '' };
        response.writeHead(201, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ result: 'przyjete', sha256: c.bodySha256, page: 'x' }));
      });
    }).listen(0, '127.0.0.1');
    await new Promise((done) => server.once('listening', done));
    const panel = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      const sent = await sendFile(
        { panel, connection: 'pol_test_0001', key },
        'statystyki',
        Buffer.from(c.body, 'utf8'),
        { now: () => new Date(c.time), nonce: () => c.nonce },
      );
      expect(sent).toEqual({ result: 'przyjete', sha256: c.bodySha256, page: undefined });
    } finally {
      await new Promise((done) => server.close(done));
    }
    expect(seen?.body.toString('utf8')).toBe(c.body);
    expect(seen?.headers).toMatchObject({
      ...c.headers,
      'x-stonekeep-signature': seen?.headers['x-stonekeep-signature'],
    });
    expect(seen?.headers['origin']).toBeUndefined();
    // the host line is the address the program was given, port included
    const signed = c.signedText.replace('panel.example.test', new URL(panel).host);
    expect(
      verify(
        null,
        Buffer.from(signed, 'utf8'),
        createPublicKey(key),
        Buffer.from(String(seen?.headers['x-stonekeep-signature']), 'base64url'),
      ),
    ).toBe(true);
  });

  it('the time has seconds and no fraction', () => {
    expect(wireTime(new Date('2026-12-27T20:15:00.987Z'))).toBe('2026-12-27T20:15:00Z');
  });
});

describe('the address of a panel', () => {
  it.each([
    ['panel.example.test', 'https://panel.example.test'],
    ['HTTPS://Panel.Example.Test/', 'https://panel.example.test'],
    ['https://panel.example.test:443', 'https://panel.example.test'],
    ['https://panel.example.test:8443', 'https://panel.example.test:8443'],
    ['http://127.0.0.1:8787', 'http://127.0.0.1:8787'],
    ['http://localhost:8787/', 'http://localhost:8787'],
    ['http://[::1]:8787', 'http://[::1]:8787'],
  ])('%s is %s', (typed, origin) => {
    expect(panelAddress(typed)).toBe(origin);
  });

  it.each([
    'http://panel.example.test',
    'http://127.0.0.1.example.test',
    'http://localhost.example.test',
    'http://192.168.1.10:8787',
    'https://u:p@panel.example.test',
    'https://panel.example.test/lacze',
    'https://panel.example.test/?a=1',
    'https://panel.example.test/#x',
    'file:///etc/passwd',
    'javascript://panel.example.test',
    '',
  ])('refuses %s', (typed) => {
    expect(() => panelAddress(typed)).toThrow(PanelProblem);
  });
});

describe('a panel that is not there', () => {
  let server: Server | undefined;
  afterEach(async () => {
    const open = server;
    server = undefined;
    if (open) await new Promise((done) => open.close(done));
  });
  const listen = async (handler: Parameters<typeof createServer>[1]): Promise<string> => {
    server = createServer(handler).listen(0, '127.0.0.1');
    await new Promise((done) => server?.once('listening', done));
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  };
  const waits: number[] = [];
  const quick = {
    timeoutMs: 300,
    pause: (ms: number): Promise<void> => {
      waits.push(ms);
      return Promise.resolve();
    },
  };

  it('silence ends after the time limit, on every try, and is said as silence', async () => {
    let asked = 0;
    const panel = await listen(() => {
      asked++;
    });
    waits.length = 0;
    const started = Date.now();
    const error = await panelState({ panel, connection: 'pol_1', key }, quick).catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(PanelProblem);
    expect((error as PanelProblem).trouble).toBe('network');
    expect((error as PanelProblem).message).toContain('nie odpowiedział w');
    expect(asked).toBe(3);
    expect(waits).toEqual([1000, 2000]);
    expect(Date.now() - started).toBeLessThan(5000);
    server?.closeAllConnections();
  });

  it('an answer that stops in the middle is a broken connection, not an answer', async () => {
    const panel = await listen((_, response) => {
      response.writeHead(200, { 'content-type': 'application/json', 'content-length': '500' });
      response.write('{"state":"czynne",');
      setTimeout(() => response.socket?.destroy(), 20);
    });
    const error = await panelState({ panel, connection: 'pol_1', key }, quick).catch(
      (e: unknown) => e,
    );
    expect((error as PanelProblem).trouble).toBe('network');
  });

  it('an error of the server is tried again; a refusal is not', async () => {
    let asked = 0;
    const panel = await listen((_, response) => {
      asked++;
      response.writeHead(asked < 3 ? 503 : 401, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ error: asked < 3 ? 'blad' : 'podpis', text: 'x' }));
    });
    const error = await panelState({ panel, connection: 'pol_1', key }, quick).catch(
      (e: unknown) => e,
    );
    expect(asked).toBe(3);
    expect((error as PanelProblem).code).toBe('podpis');
    asked = 3;
    await panelState({ panel, connection: 'pol_1', key }, quick).catch(() => undefined);
    expect(asked).toBe(4);
  });

  it('no message carries the key, and a failure names its code only', async () => {
    const panel = await listen((_, response) => response.socket?.destroy());
    const error = (await panelState({ panel, connection: 'pol_1', key }, quick).catch(
      (e: unknown) => e,
    )) as PanelProblem;
    const all = `${error.message}\n${error.stack ?? ''}\n${JSON.stringify(error)}`;
    expect(error.message).toMatch(/nie odpowiedział \((?:ECONNRESET|EPIPE|ECONNABORTED)\)/);
    for (const secret of [
      vectors.key.seedHex,
      seedOf(key).toString('base64'),
      seedOf(key).toString('base64url'),
    ])
      expect(all).not.toContain(secret);
  });
});
