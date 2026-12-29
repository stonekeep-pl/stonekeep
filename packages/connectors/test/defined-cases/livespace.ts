import { HttpResponse, type RequestHandler } from 'msw';
import { livespace } from '../../src/defined/services/livespace.js';
import type { Case } from '../defined-cases.js';
import { Standin, person, type Person } from '../defined-fakes.js';

const KEY = `ls_${'a'.repeat(43)}`;
const META = { version: '2.0.0' };

/** Livespace API v2 as its documentation describes it. */
export class FakeLivespace extends Standin {
  readonly host = 'https://livespace.test';
  protected readonly auth = ['authorization', `Bearer ${KEY}`] as const;
  /** Deleted persons: a user can bring them back. */
  trash: string[] = [];
  protected refused(): Response {
    return HttpResponse.json(
      { type: 'authentication-required', title: 'Unauthorized', status: 401, detail: 'no key' },
      { status: 401, headers: { 'content-type': 'application/problem+json' } },
    );
  }
  one(p: Person): Record<string, unknown> {
    return {
      id: p.id,
      firstName: p.first,
      lastName: p.last,
      company: null,
      communication: {
        email: [p.email],
        phoneMobile: p.phone === undefined ? [] : [p.phone],
        phoneLandline: [],
        fax: [],
        website: [],
      },
      addresses: [],
      tags: [],
      createdAt: '2026-01-05T10:00:00Z',
      updatedAt: '2026-01-05T10:00:00Z',
    };
  }
  page(rows: Person[], page = 1, perPage = 100, total = rows.length): Record<string, unknown> {
    return {
      meta: META,
      data: rows.map((p) => this.one(p)),
      extra: { page, perPage, totalCount: total, totalCountExact: true, permissions: {} },
    };
  }
  handlers(): RequestHandler[] {
    const gone = (): Response =>
      HttpResponse.json(
        { type: 'not-found', title: 'Not Found', status: 404, detail: 'no such person' },
        { status: 404 },
      );
    return [
      this.on('get', '/api/v2/users/me', () =>
        HttpResponse.json({
          meta: META,
          data: { id: 'u-1', login: 'integracja', firstName: 'Wanda', lastName: 'Testowa' },
          extra: {},
        }),
      ),
      this.on('post', '/api/v2/people/searches', async ({ request }) => {
        const body = (await request.json()) as {
          filter?: { field?: string; operator?: string; value?: string };
          page?: number;
          perPage?: number;
        };
        const f = body.filter;
        if (f?.field !== 'communication.email' || f.operator !== 'eq' || !f.value?.trim())
          return HttpResponse.json({ type: 'bad-request', status: 400 }, { status: 400 });
        const page = body.page ?? 1;
        const perPage = body.perPage ?? 100;
        if (perPage > 500) return HttpResponse.json({ status: 400 }, { status: 400 });
        // Exact, whatever the case and the spaces around.
        const wanted = f.value.trim().toLowerCase();
        const all = this.people.filter((p) => p.email.toLowerCase() === wanted);
        return HttpResponse.json(
          this.page(all.slice((page - 1) * perPage, page * perPage), page, perPage, all.length),
        );
      }),
      this.on('get', '/api/v2/people/:id', ({ id }) => {
        const p = this.by(id);
        return p ? HttpResponse.json({ meta: META, data: this.one(p), extra: {} }) : gone();
      }),
      this.on('delete', '/api/v2/people/:id', ({ id }) => {
        if (!this.by(id)) return gone();
        this.remove(id);
        this.trash.push(id);
        return new HttpResponse(null, { status: 204 });
      }),
    ];
  }
}

export const livespaceCase: Case = {
  id: 'livespace',
  definition: livespace.definition,
  make: () => new FakeLivespace(),
  env: { KEY },
  entry: { tenantHost: 'firma.livespace.io' },
  search: /^\/api\/v2\/people\/searches$/,
  searchMethod: 'POST',
  write: { method: 'DELETE', path: /^\/api\/v2\/people\/[^/]+$/ },
  samePage: () => new FakeLivespace().page([person('101')]),
};
