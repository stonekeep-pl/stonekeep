/**
 * A stand-in for the agency panel on 127.0.0.1, made from the contract (KONTRAKT.md, v1) and from nothing of
 * the program: it checks every signature itself with `node:crypto`, remembers nonces, compares the clock and
 * answers with the statuses of the contract. It shows how the program behaves against these answers, not how
 * the real panel behaves.
 */
import { createHash, createPublicKey, verify, type KeyObject } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

const sha = (b: Uint8Array): string => createHash('sha256').update(b).digest('hex');
const SPKI = Buffer.from('302a300506032b6570032100', 'hex');

export interface Seen {
  method: string;
  path: string;
  headers: IncomingMessage['headers'];
  body: Buffer;
}
interface Held {
  id: string;
  key: KeyObject;
  label: string;
  project: string;
  use: string;
  state: 'czynne' | 'czeka-na-nazwe';
  revoked: boolean;
  nonces: Set<string>;
}

export interface FakePanel {
  url: string;
  /** Every request that arrived, also the refused ones. */
  seen: Seen[];
  codes: Set<string>;
  connections: Map<string, Held>;
  files: { kind: string; sha256: string; bytes: Buffer }[];
  answers: { id: string; bytes: Buffer; decidedAt: string; fetched: boolean }[];
  /** The name the panel knows the project by; another one waits for a confirmation. */
  project: string;
  agency: string;
  client: string;
  slug: string;
  signingKey: boolean;
  /** How far the clock of the panel is from the real one, in milliseconds. */
  clockOffset: number;
  /** Answer instead of the contract, once per `true`. Return false to let the contract answer. */
  instead?: ((seen: Seen, response: ServerResponse) => boolean) | undefined;
  close: () => Promise<void>;
}

export async function startFakePanel(): Promise<FakePanel> {
  let serial = 0;
  const panel: FakePanel = {
    url: '',
    seen: [],
    codes: new Set(),
    connections: new Map(),
    files: [],
    answers: [],
    project: 'sklep-wisla',
    agency: 'Agencja Bursztyn',
    client: 'Sklep Wisła sp. z o.o.',
    slug: 'sklep-wisla',
    signingKey: false,
    clockOffset: 0,
    close: () => new Promise((done) => server.close(() => done())),
  };
  const json = (response: ServerResponse, status: number, body: unknown, more = {}): void => {
    response.writeHead(status, { 'content-type': 'application/json', ...more });
    response.end(JSON.stringify(body));
  };
  const refuse = (r: ServerResponse, status: number, error: string, more = {}, extra = {}): void =>
    json(r, status, { error, text: `Atrapa panelu: ${error}.`, ...extra }, more);

  const server = createServer((request, response) => {
    // No kept connection: whoever counts opened sockets sees one for every request.
    response.setHeader('connection', 'close');
    const chunks: Buffer[] = [];
    request.on('data', (c: Buffer) => chunks.push(c));
    request.on('end', () => {
      const body = Buffer.concat(chunks);
      const path = request.url ?? '';
      const method = request.method ?? '';
      const seen: Seen = { method, path, headers: request.headers, body };
      panel.seen.push(seen);
      if (panel.instead?.(seen, response) === true) return;
      if (request.headers.origin !== undefined) {
        refuse(response, 403, 'blad');
        return;
      }
      const head = (name: string): string => {
        const value = request.headers[name];
        return typeof value === 'string' ? value : '';
      };
      const now = Date.now() + panel.clockOffset;
      const time = head('x-stonekeep-time');
      const nonce = head('x-stonekeep-nonce');
      const kind = head('x-stonekeep-kind');
      const signed = [
        'stonekeep-panel-v1',
        method,
        new URL(panel.url).host,
        path,
        time,
        nonce,
        kind,
        sha(body),
      ].join('\n');
      const signedBy = (key: KeyObject): boolean => {
        try {
          return (
            /^[A-Za-z0-9_-]{22}$/.test(nonce) &&
            verify(
              null,
              Buffer.from(signed),
              key,
              Buffer.from(head('x-stonekeep-signature'), 'base64url'),
            )
          );
        } catch {
          return false;
        }
      };
      const clockOk =
        /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(time) &&
        Math.abs(Date.parse(time) - now) <= 5 * 60_000;
      const wrongClock = (): void =>
        refuse(
          response,
          401,
          'zegar',
          {},
          {
            time: new Date(now).toISOString().replace(/\.\d+Z$/, 'Z'),
          },
        );

      if (method === 'POST' && path === '/lacze/v1/polacz') {
        if (body.length > 4096) {
          refuse(response, 413, 'za-duzy');
          return;
        }
        let said: Record<string, unknown>;
        let key: KeyObject;
        try {
          said = JSON.parse(body.toString('utf8')) as Record<string, unknown>;
          key = createPublicKey({
            key: Buffer.concat([SPKI, Buffer.from(String(said['publicKey']), 'base64url')]),
            format: 'der',
            type: 'spki',
          });
        } catch {
          refuse(response, 400, 'blad');
          return;
        }
        if (head('x-stonekeep-connection') !== '' || !signedBy(key)) {
          refuse(response, 401, 'podpis');
          return;
        }
        if (!clockOk) {
          wrongClock();
          return;
        }
        const code = String(said['code']);
        if (!panel.codes.delete(code)) {
          refuse(response, 403, 'kod-niewazny');
          return;
        }
        const id = `pol_${++serial}`;
        const raw = Buffer.from(String(said['publicKey']), 'base64url');
        const state = said['project'] === panel.project ? 'czynne' : 'czeka-na-nazwe';
        panel.connections.set(id, {
          id,
          key,
          label: String(said['label']),
          project: String(said['project']),
          use: String(said['use']),
          state,
          revoked: false,
          nonces: new Set(),
        });
        json(response, 201, {
          connection: id,
          agency: panel.agency,
          client: panel.client,
          slug: panel.slug,
          check: sha(raw).slice(0, 8),
          state,
          accepts: ['statystyki', 'wydanie', 'ankieta'],
        });
        return;
      }

      const held = panel.connections.get(head('x-stonekeep-connection'));
      if (held === undefined || held.revoked || !signedBy(held.key)) {
        refuse(response, 401, 'podpis');
        return;
      }
      if (!clockOk) {
        wrongClock();
        return;
      }
      if (held.nonces.has(nonce)) {
        refuse(response, 409, 'powtorzone');
        return;
      }
      held.nonces.add(nonce);

      if (method === 'POST' && path === '/lacze/v1/rozlacz') {
        held.revoked = true;
        json(response, 200, { result: 'rozlaczone' });
        return;
      }
      if (method === 'GET' && path === '/lacze/v1/stan') {
        if (held.state === 'czeka-na-nazwe') {
          json(response, 200, { state: held.state });
          return;
        }
        const last = (k: string) => {
          const file = panel.files.filter((f) => f.kind === k).at(-1);
          return file === undefined
            ? null
            : { sha256: file.sha256, addedAt: new Date(now).toISOString() };
        };
        const stats = panel.files.filter((f) => f.kind === 'statystyki').at(-1);
        json(response, 200, {
          state: 'czynne',
          client: panel.client,
          slug: panel.slug,
          signingKey: panel.signingKey,
          statistics:
            stats === undefined
              ? null
              : {
                  day: (JSON.parse(stats.bytes.toString()) as { asOf: string }).asOf,
                  addedAt: new Date(now).toISOString(),
                },
          files: { wydanie: last('wydanie'), ankieta: last('ankieta'), sprawa: null },
          answers: panel.answers.filter((a) => !a.fetched).length,
        });
        return;
      }
      if (method === 'POST' && path === '/lacze/v1/pliki') {
        if (held.state === 'czeka-na-nazwe') {
          refuse(response, 409, 'czeka-na-nazwe');
          return;
        }
        if (kind === 'sprawa') {
          refuse(response, 422, 'sprawa-w-panelu');
          return;
        }
        if (!['statystyki', 'wydanie', 'ankieta'].includes(kind)) {
          refuse(response, 400, 'blad');
          return;
        }
        if (body.length > 2 * 1024 * 1024) {
          refuse(response, 413, 'za-duzy');
          return;
        }
        try {
          JSON.parse(body.toString('utf8'));
        } catch {
          refuse(response, 422, 'nieczytelny-plik');
          return;
        }
        const sum = sha(body);
        const page = `${panel.url}/o/bursztyn/p/${panel.slug}/pliki/${sum.slice(0, 12)}`;
        if (panel.files.some((f) => f.sha256 === sum)) {
          json(response, 200, { result: 'juz-jest', sha256: sum, page });
          return;
        }
        panel.files.push({ kind, sha256: sum, bytes: body });
        json(response, 201, { result: 'przyjete', sha256: sum, page });
        return;
      }
      if (method === 'GET' && path === '/lacze/v1/odpowiedzi') {
        json(response, 200, {
          answers: panel.answers.map((a) => ({
            id: a.id,
            file: `../../${a.id}.json`,
            sha256: sha(a.bytes),
            bytes: a.bytes.length,
            decidedAt: a.decidedAt,
            fetched: a.fetched,
          })),
        });
        return;
      }
      const one = /^\/lacze\/v1\/odpowiedzi\/([A-Za-z0-9_-]+)$/.exec(path);
      const answer = one && panel.answers.find((a) => a.id === one[1]);
      if (method === 'GET' && answer) {
        answer.fetched = true;
        response.writeHead(200, {
          'content-type': 'application/json',
          'x-content-sha256': sha(answer.bytes),
        });
        return response.end(answer.bytes);
      }
      refuse(response, 404, 'blad');
    });
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  panel.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return panel;
}
