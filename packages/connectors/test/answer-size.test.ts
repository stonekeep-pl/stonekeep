/** A service that answers without end must not fill the memory of the computer that asked. */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { gzipSync } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import { HttpClient, HttpError, MAX_ANSWER_BYTES } from '../src/http.js';

const servers: http.Server[] = [];
afterEach(() => {
  for (const s of servers.splice(0)) {
    s.closeAllConnections();
    s.close();
  }
});

async function serve(answer: (res: http.ServerResponse) => void): Promise<{
  client: HttpClient;
  asked: () => number;
}> {
  let asked = 0;
  const server = http.createServer((_, res) => {
    asked += 1;
    answer(res);
  });
  servers.push(server);
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  const client = new HttpClient({
    connector: 'usluga',
    baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    sleep: () => Promise.resolve(),
  });
  return { client, asked: () => asked };
}

/** Sends as long as somebody reads. Returns how much went out. */
function endless(res: http.ServerResponse): { sent: number } {
  const count = { sent: 0 };
  const chunk = Buffer.alloc(256 * 1024, 0x20);
  res.writeHead(200, { 'content-type': 'application/json' });
  const more = (): void => {
    while (!res.destroyed && count.sent < 20 * MAX_ANSWER_BYTES) {
      count.sent += chunk.length;
      if (!res.write(chunk)) {
        res.once('drain', more);
        return;
      }
    }
    if (!res.destroyed) res.end();
  };
  more();
  return count;
}
const failure = async (p: Promise<unknown>): Promise<HttpError> => {
  const error: unknown = await p.then(
    () => undefined,
    (e: unknown) => e,
  );
  if (!(error instanceof HttpError)) throw new Error(`expected an HttpError, got ${String(error)}`);
  return error;
};

describe('the size of an answer', () => {
  it('reading stops soon after the limit, with a sentence of its own and without another attempt', async () => {
    let count = { sent: 0 };
    const { client, asked } = await serve((res) => (count = endless(res)));
    const error = await failure(client.request({ method: 'GET', path: '/lista' }));
    expect(error).toMatchObject({ code: 'answer_too_large', attempts: 1, outcome: undefined });
    expect(error.message).toContain('an answer of more than 10 MB, which was not read to its end');
    expect(asked()).toBe(1);
    expect(count.sent).toBeLessThan(3 * MAX_ANSWER_BYTES);
  });

  it('nobody knows whether a write was made when its answer had no end', async () => {
    const { client } = await serve((res) => endless(res));
    const error = await failure(client.request({ method: 'DELETE', path: '/osoba' }));
    expect(error).toMatchObject({ code: 'answer_too_large', outcome: 'unknown', attempts: 1 });
  });

  it('a packed answer is counted as unpacked', async () => {
    const packed = gzipSync(Buffer.alloc(5 * MAX_ANSWER_BYTES, 0x20));
    const { client } = await serve((res) => {
      res.writeHead(200, { 'content-encoding': 'gzip', 'content-type': 'application/json' });
      res.end(packed);
    });
    const error = await failure(client.request({ method: 'GET', path: '/lista' }));
    expect(error.code).toBe('answer_too_large');
  });

  it('a large ordinary answer is read whole, also with letters cut between two parts', async () => {
    const text = JSON.stringify({ nazwa: 'zażółć gęślą jaźń '.repeat(100_000) });
    const { client } = await serve((res) => {
      const bytes = Buffer.from(text);
      res.writeHead(200, { 'content-type': 'application/json' });
      for (let i = 0; i < bytes.length; i += 4099) res.write(bytes.subarray(i, i + 4099));
      res.end();
    });
    const r = await client.request({ method: 'GET', path: '/lista' });
    expect(JSON.stringify(r.body)).toBe(text);
  });
});
