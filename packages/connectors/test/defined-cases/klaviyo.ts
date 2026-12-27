import { HttpResponse, type RequestHandler } from 'msw';
import { klaviyo } from '../../src/defined/services/klaviyo.js';
import type { Case } from '../defined-cases.js';
import { Standin, person, type Person } from '../defined-fakes.js';

const KEY = 'pk_standin0000000000000000000000000';
export const KLAVIYO_REVISION = '2026-10-15';
const fault = (status: number, code: string): Response =>
  HttpResponse.json(
    {
      errors: [
        { id: 'e-1', status, code, title: code, detail: code, source: { pointer: '/data' } },
      ],
    },
    { status },
  );

/** Klaviyo profiles as the documentation describes them. A profile cannot be deleted by a plain call. */
export class FakeKlaviyo extends Standin {
  readonly host = 'https://klaviyo.test';
  protected readonly auth = ['authorization', `Klaviyo-API-Key ${KEY}`] as const;
  protected refused(): Response {
    return fault(401, 'not_authenticated');
  }
  profile(p: Person): Record<string, unknown> {
    return {
      type: 'profile',
      id: p.id,
      attributes: {
        email: p.email,
        phone_number: p.phone ?? null,
        external_id: null,
        first_name: p.first,
        last_name: p.last,
        organization: null,
        locale: 'pl-PL',
        title: null,
        image: null,
        created: '2026-01-05T10:00:00+00:00',
        updated: '2026-01-05T10:00:00+00:00',
        last_event_date: null,
        location: { city: 'Warszawa', country: 'Poland' },
        properties: {},
      },
      links: { self: `${this.host}/api/profiles/${p.id}/` },
    };
  }
  page(rows: Person[], next: string | null = null): Record<string, unknown> {
    return {
      data: rows.map((p) => this.profile(p)),
      links: { self: `${this.host}/api/profiles`, next, prev: null },
    };
  }
  /** Every call wants the revision header; without it the service refuses. */
  private versioned(request: Request): Response | undefined {
    return request.headers.get('revision') === KLAVIYO_REVISION
      ? undefined
      : fault(400, 'invalid_revision');
  }
  handlers(): RequestHandler[] {
    return [
      this.on('get', '/api/accounts', ({ request }) => {
        return (
          this.versioned(request) ??
          HttpResponse.json({
            data: [
              {
                type: 'account',
                id: 'AbC123',
                attributes: {
                  test_account: false,
                  contact_information: {
                    default_sender_name: 'Sklep Testowy',
                    default_sender_email: 'biuro@sklep.test',
                    organization_name: 'Sklep Testowy',
                    website_url: 'https://sklep.test',
                  },
                  timezone: 'Europe/Warsaw',
                  locale: 'pl-PL',
                  public_api_key: 'AbC123',
                },
              },
            ],
            links: { self: `${this.host}/api/accounts`, next: null, prev: null },
          })
        );
      }),
      this.on('get', '/api/profiles', ({ url, request }) => {
        const refused = this.versioned(request);
        if (refused) return refused;
        const m = /^equals\(email,"([^"]*)"\)$/.exec(url.searchParams.get('filter') ?? '');
        if (!m) return fault(400, 'invalid');
        const size = Number(url.searchParams.get('page[size]') ?? 20);
        if (size < 1 || size > 100) return fault(400, 'invalid');
        const from = Number(url.searchParams.get('page[cursor]') ?? 0);
        // Comparisons of strings mind the case unless the documentation notes otherwise.
        const all = this.people.filter((p) => p.email === m[1]);
        const more = from + size < all.length;
        const next = new URL(url);
        next.searchParams.set('page[cursor]', String(from + size));
        return HttpResponse.json(this.page(all.slice(from, from + size), more ? next.href : null));
      }),
      this.on('get', '/api/profiles/:id', ({ id, request }) => {
        const refused = this.versioned(request);
        if (refused) return refused;
        const p = this.by(id);
        return p ? HttpResponse.json({ data: this.profile(p) }) : fault(404, 'not_found');
      }),
    ];
  }
}

export const klaviyoCase: Case = {
  id: 'klaviyo',
  definition: klaviyo.definition,
  make: () => new FakeKlaviyo(),
  env: { KEY },
  entry: {},
  search: /^\/api\/profiles$/,
  // The documentation has no plain deletion, so no write is ever expected.
  write: { method: 'POST', path: /^\/never$/ },
  samePage: () =>
    new FakeKlaviyo().page(
      [person('101')],
      'https://a.klaviyo.com/api/profiles?page%5Bcursor%5D=again&page%5Bsize%5D=100',
    ),
};
