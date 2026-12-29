import { HttpResponse, type RequestHandler } from 'msw';
import { intercom } from '../../src/defined/services/intercom.js';
import type { Case } from '../defined-cases.js';
import { Standin, person, type Person } from '../defined-fakes.js';

const KEY = 'dG9rOnN0YW5kLWluLTAwMDA=';
const fault = (status: number, code: string): Response =>
  HttpResponse.json(
    { type: 'error.list', request_id: 'r-1', errors: [{ code, message: code }] },
    { status },
  );
/** Name and e-mail come HTML-escaped by default. */
const escaped = (v: string): string =>
  v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/'/g, '&#39;');

/** Intercom contacts as the documentation of version 2.14 describes them. */
export class FakeIntercom extends Standin {
  readonly host = 'https://intercom.test';
  protected readonly auth = ['authorization', `Bearer ${KEY}`] as const;
  protected refused(): Response {
    return fault(401, 'unauthorized');
  }
  contact(p: Person): Record<string, unknown> {
    return {
      type: 'contact',
      id: p.id,
      workspace_id: 'ecahpwf5',
      external_id: null,
      role: 'user',
      email: escaped(p.email),
      phone: p.phone ?? null,
      name: escaped(`${p.first} ${p.last}`),
      created_at: 1767607200,
      updated_at: 1767607200,
    };
  }
  page(rows: Person[], next?: string, total = rows.length): Record<string, unknown> {
    return {
      type: 'list',
      data: rows.map((p) => this.contact(p)),
      total_count: total,
      pages: {
        type: 'pages',
        page: 1,
        per_page: 100,
        total_pages: next === undefined ? 1 : 2,
        ...(next === undefined ? {} : { next: { per_page: 100, starting_after: next } }),
      },
    };
  }
  handlers(): RequestHandler[] {
    return [
      this.on('get', '/me', () =>
        HttpResponse.json({
          type: 'admin',
          id: '991267',
          email: 'wanda@sklep.test',
          name: 'Wanda Testowa',
          app: { type: 'app', id_code: 'ecahpwf5', name: 'Sklep Testowy', region: 'EU' },
        }),
      ),
      this.on('post', '/contacts/search', async ({ request }) => {
        const body = (await request.json()) as {
          query?: { field?: string; operator?: string; value?: string };
          pagination?: { per_page?: number; starting_after?: string };
        };
        const q = body.query;
        if (q?.field !== 'email' || q.operator !== '=' || typeof q.value !== 'string')
          return fault(400, 'invalid_query');
        const size = body.pagination?.per_page ?? 50;
        if (size < 1 || size > 150) return fault(400, 'invalid_per_page');
        const from = Number(body.pagination?.starting_after ?? 0);
        const all = this.people.filter((p) => p.email === q.value);
        const more = from + size < all.length;
        return HttpResponse.json(
          this.page(
            all.slice(from, from + size),
            more ? String(from + size) : undefined,
            all.length,
          ),
        );
      }),
      this.on('get', '/contacts/:id', ({ id }) => {
        const p = this.by(id);
        return p ? HttpResponse.json(this.contact(p)) : fault(404, 'not_found');
      }),
      this.on('delete', '/contacts/:id', ({ id }) => {
        const p = this.by(id);
        if (!p) return fault(404, 'not_found');
        this.remove(p.id);
        return HttpResponse.json({ type: 'contact', id, external_id: null, deleted: true });
      }),
    ];
  }
}

export const intercomCase: Case = {
  id: 'intercom',
  definition: intercom.definition,
  make: () => new FakeIntercom(),
  env: { KEY },
  entry: { apiHost: 'api.eu.intercom.io' },
  search: /^\/contacts\/search$/,
  searchMethod: 'POST',
  write: { method: 'DELETE', path: /^\/contacts\/[^/]+$/ },
  samePage: () => new FakeIntercom().page([person('101')], 'again'),
};
