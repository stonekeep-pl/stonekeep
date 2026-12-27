import { http, HttpResponse, type RequestHandler } from 'msw';
import { zendesk } from '../../src/defined/services/zendesk.js';
import type { Case } from '../defined-cases.js';
import { Standin, person, type Person } from '../defined-fakes.js';

const KEY = 'stonekeep_standin_client';
const SECRET = 'zd-stand-in-secret-0000';
const fault = (status: number, error: string): Response =>
  HttpResponse.json({ error, description: error }, { status });

/**
 * Zendesk Support as its specification describes it: the client id and secret are exchanged for a
 * token (answer 201), and every other call wants that token.
 */
export class FakeZendesk extends Standin {
  readonly host = 'https://zendesk.test';
  /** Tokens given out, in order. Only the last one is good. */
  issued: string[] = [];
  /** What the token request held, without the secret. */
  asked: Record<string, unknown>[] = [];
  /** Soft-deleted users, waiting for the permanent deletion. */
  deleted: string[] = [];
  protected get auth(): readonly [string, string] {
    return ['authorization', `Bearer ${this.issued.at(-1) ?? 'none-issued'}`];
  }
  /** The service forgets the token, as when it runs out. */
  expire(): void {
    this.issued.push(`expired-${this.issued.length}`);
  }
  protected refused(): Response {
    return fault(401, 'invalid_token');
  }
  user(p: Person): Record<string, unknown> {
    return {
      id: Number(p.id),
      url: `${this.host}/api/v2/users/${p.id}.json`,
      name: `${p.first} ${p.last}`,
      email: p.email,
      phone: p.phone ?? null,
      role: 'end-user',
      external_id: null,
      active: true,
      verified: true,
      created_at: '2026-01-05T10:00:00Z',
      updated_at: '2026-01-05T10:00:00Z',
    };
  }
  page(rows: Person[], next: string | null = null, count = rows.length): Record<string, unknown> {
    return {
      users: rows.map((p) => this.user(p)),
      next_page: next,
      previous_page: null,
      count,
    };
  }
  handlers(): RequestHandler[] {
    return [
      http.post(`${this.host}/oauth/tokens`, async ({ request }) => {
        const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
        const { client_secret: secret, ...rest } = body;
        this.asked.push(rest);
        if (body['grant_type'] !== 'client_credentials')
          return fault(400, 'unsupported_grant_type');
        // The answer to a wrong secret is not documented; 401 is the common one.
        if (body['client_id'] !== KEY || secret !== SECRET) return fault(401, 'invalid_client');
        const token = `zd-token-${'t'.repeat(24)}-${this.issued.length}`;
        this.issued.push(token);
        return HttpResponse.json(
          { access_token: token, scope: body['scope'], token_type: 'bearer' },
          { status: 201 },
        );
      }),
      this.on('get', '/api/v2/account/settings', () =>
        HttpResponse.json({ settings: { branding: {}, localization: { locale_ids: [1] } } }),
      ),
      this.on('get', '/api/v2/users/search', ({ url }) => {
        const m = /^email:(\S+)$/.exec(url.searchParams.get('query') ?? '');
        const page = Number(url.searchParams.get('page') ?? 1);
        const size = Number(url.searchParams.get('per_page') ?? 100);
        if (!m || size > 100) return fault(400, 'InvalidValue');
        // How letters are compared is not documented; the stand-in does not mind them.
        const all = this.people.filter((p) => p.email.toLowerCase() === (m[1] ?? '').toLowerCase());
        const rows = all.slice((page - 1) * size, page * size);
        const more = page * size < all.length;
        return HttpResponse.json(
          this.page(
            rows,
            more ? `${this.host}/api/v2/users/search.json?page=${page + 1}` : null,
            all.length,
          ),
        );
      }),
      this.on('get', '/api/v2/users/:id', ({ id }) => {
        const p = this.by(id);
        return p ? HttpResponse.json({ user: this.user(p) }) : fault(404, 'RecordNotFound');
      }),
      this.on('delete', '/api/v2/users/:id', ({ id }) => {
        const p = this.by(id);
        if (!p) return fault(404, 'RecordNotFound');
        this.remove(id);
        this.deleted.push(id);
        return HttpResponse.json({ user: { ...this.user(p), active: false } });
      }),
    ];
  }
}

export const zendeskCase: Case = {
  id: 'zendesk',
  definition: zendesk.definition,
  make: () => new FakeZendesk(),
  env: { KEY, SECRET },
  entry: { subdomain: 'sklep', apiSecret: 'env:SECRET' },
  search: /^\/api\/v2\/users\/search$/,
  tokenPath: /^\/oauth\/tokens$/,
  write: { method: 'DELETE', path: /^\/api\/v2\/users\/[^/]+$/ },
  samePage: () => new FakeZendesk().page([person('101')], 'https://sklep.zendesk.com/next'),
};
