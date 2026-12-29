/** Answers that are cut or lost after a write. The server is local: it shows our code, not a provider. */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  HttpClient,
  assessRequest,
  createSaasConnectors,
  describeError,
  describeNextActionPl,
} from '../src/index.js';

type Answer = 'reset' | 'cut' | 503 | 400;
let server: http.Server | undefined;
afterEach(() => {
  vi.unstubAllGlobals();
  server?.close();
});

async function listen(handler: http.RequestListener): Promise<string> {
  const s = http.createServer(handler);
  server = s;
  await new Promise<void>((ok) => s.listen(0, '127.0.0.1', ok));
  return `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
}

/** Reads work; every write arrives and is then answered like this. */
async function serve(answer: Answer): Promise<{ base: string; writes: string[] }> {
  const writes: string[] = [];
  const base = await listen((req, res) => {
    if (req.method === 'GET') {
      res.writeHead(200, { 'content-type': 'application/json' });
      const member = /\/members\/(\w+)$/.exec(req.url ?? '')?.[1];
      res.end(
        JSON.stringify(
          member !== undefined
            ? { id: member, merge_fields: { FNAME: 'Anna', LNAME: 'Nowak' } }
            : { lists: [{ id: 'abc1234567' }], total_items: 1 },
        ),
      );
      return;
    }
    writes.push(req.method ?? '');
    if (answer === 'reset') res.destroy();
    else if (answer === 'cut') {
      res.writeHead(200, { 'content-type': 'application/json', 'content-length': '500' });
      res.write('{"id":');
      setTimeout(() => res.destroy(), 20);
    } else {
      res.writeHead(answer, { 'content-type': 'application/json' });
      res.end('{}');
    }
  });
  return { base, writes };
}

const client = (baseUrl: string): HttpClient =>
  new HttpClient({
    connector: 'x',
    baseUrl,
    sleep: () => Promise.resolve(),
    retry: { maxAttempts: 4 },
  });
const failure = async (p: Promise<unknown> | undefined): Promise<unknown> => {
  try {
    await p;
  } catch (error) {
    return error;
  }
  throw new Error('expected a failure');
};

describe('HttpClient', () => {
  it.each<[Answer, 'unknown' | 'not_done']>([
    ['reset', 'unknown'],
    ['cut', 'unknown'],
    [503, 'unknown'],
    [400, 'not_done'],
  ])('a write answered with %s is sent once; the outcome is %s', async (answer, outcome) => {
    const { base, writes } = await serve(answer);
    const e = await failure(client(base).request({ method: 'POST', path: '/x' }));
    expect(writes).toHaveLength(1);
    expect(describeError(e)).toMatchObject({ outcome, attempts: 1 });
  });

  it('a refusal after a repeated write does not prove that the first one did nothing', async () => {
    let n = 0;
    const base = await listen((_req, res) => {
      n += 1;
      if (n === 1) res.destroy();
      else {
        res.writeHead(400);
        res.end('{}');
      }
    });
    const e = await failure(client(base).request({ method: 'DELETE', path: '/x' }));
    expect(describeError(e)).toMatchObject({ outcome: 'unknown', attempts: 2 });
  });

  it('a read has no outcome to worry about', async () => {
    const base = await listen((_req, res) => {
      res.writeHead(500);
      res.end('{}');
    });
    const e = await failure(client(base).request({ method: 'GET', path: '/x' }));
    expect(describeError(e)).not.toHaveProperty('outcome');
  });
});

describe('Mailchimp delete-permanent', () => {
  it.each<Answer>(['reset', 'cut', 503])(
    '%s: sent once, unknown, and a person is told what to do',
    async (answer) => {
      const { base, writes } = await serve(answer);
      const real = globalThis.fetch;
      vi.stubGlobal('fetch', (u: string, o?: RequestInit) =>
        real(u.replace(/^https:\/\/[^/]+/, base), o),
      );
      const [mail] = await createSaasConnectors(
        [
          {
            type: 'mailchimp',
            apiKey: 'env:KEY',
            listIds: ['abc1234567'],
            identity: { email: { column: 'email' } },
          },
        ],
        { KEY: `${'a'.repeat(32)}-us21` },
        { http: { sleep: () => Promise.resolve() } },
      );
      const e = await failure(
        mail?.erase({ email: 'synthetic@example.test', name: 'Anna Nowak' }, 'delete', {
          dryRun: false,
        }),
      );
      expect(writes).toHaveLength(1);

      const report = {
        id: 'r1',
        startedAt: '2026-12-01T10:00:00.000Z',
        dryRun: false,
        connectors: [
          {
            connector: 'mailchimp',
            type: 'mailchimp',
            status: 'failed' as const,
            error: describeError(e),
          },
        ],
      };
      const a = assessRequest(report, { today: '2026-12-02' });
      expect(a).toMatchObject({
        decision: 'open',
        resources: [{ state: 'unknown', reason: 'not_measured', cause: 'answer_lost' }],
        nextActions: [{ code: 'check_with_provider', connector: 'mailchimp' }],
      });
      expect(a.nextActions.map((a) => describeNextActionPl(a)).join()).toContain('Nie ponawiaj');
      // After looking at the provider a person can settle it, which an error never allows.
      const confirmation = {
        connector: 'mailchimp',
        resource: '*',
        report: 'r1',
        confirmedBy: 'IOD',
        confirmedOn: '2026-12-02',
        evidence: 'TICKET-1',
      };
      expect(
        assessRequest(report, { today: '2026-12-02', confirmations: [confirmation] }).decision,
      ).toBe('closable');
    },
  );
});
