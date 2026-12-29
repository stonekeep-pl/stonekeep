import { HttpResponse, type RequestHandler } from 'msw';
import { inpost } from '../../src/defined/services/inpost.js';
import type { Case } from '../defined-cases.js';
import { Standin, person, type Person } from '../defined-fakes.js';

const KEY = 'shipx-stand-in-token-0000';

/** InPost ShipX as its documentation describes it: shipments with a receiver, and no erasing. */
export class FakeInpost extends Standin {
  readonly host = 'https://inpost.test';
  protected readonly auth = ['authorization', `Bearer ${KEY}`] as const;
  protected refused(): Response {
    return HttpResponse.json(
      { status: 401, error: 'unauthorized', description: 'invalid authorization', details: null },
      { status: 401 },
    );
  }
  shipment(p: Person): Record<string, unknown> {
    return {
      id: Number(p.id),
      status: 'delivered',
      tracking_number: `6000000000000000000${p.id}`,
      reference: null,
      receiver: {
        id: Number(p.id) + 5000,
        name: null,
        company_name: null,
        first_name: p.first,
        last_name: p.last,
        email: p.email,
        // Nine digits, without the country.
        phone: (p.phone ?? '').replace(/^\+48/, ''),
        address: { line1: 'Zmyślona 1', city: 'Warszawa', post_code: '00-001', country_code: 'PL' },
      },
      parcels: [],
      created_at: '2026-01-05T10:00:00.000+01:00',
    };
  }
  page(rows: Person[], page = 1, perPage = 100, all = rows.length): Record<string, unknown> {
    return {
      href: `${this.host}/v1/organizations/7001/shipments`,
      // the total number of items in the collection, not of this page
      count: all,
      page,
      per_page: perPage,
      items: rows.map((p) => this.shipment(p)),
    };
  }
  handlers(): RequestHandler[] {
    return [
      this.on('get', '/v1/organizations/:org/statistics', () =>
        HttpResponse.json({ to_send: 0, in_logistics: 1, delivered: 2 }),
      ),
      this.on('get', '/v1/organizations/:org/shipments', ({ url }) => {
        const start = url.searchParams.get('receiver_email') ?? '';
        const page = Number(url.searchParams.get('page') ?? 1);
        const perPage = Number(url.searchParams.get('per_page') ?? 30);
        // "Starts with the given string": more than was asked for can come back.
        const all = this.people.filter((p) => p.email.startsWith(start));
        return HttpResponse.json(
          this.page(all.slice((page - 1) * perPage, page * perPage), page, perPage, all.length),
        );
      }),
      this.on('get', '/v1/organizations/:org', () =>
        HttpResponse.json({ id: 7001, owner_id: 31, name: 'Sklep Testowy', services: [] }),
      ),
    ];
  }
}

export const inpostCase: Case = {
  id: 'inpost',
  definition: inpost.definition,
  make: () => new FakeInpost(),
  env: { KEY },
  entry: { organizationId: '7001' },
  search: /^\/v1\/organizations\/7001\/shipments$/,
  // No erase is documented, so no write is ever expected.
  write: { method: 'DELETE', path: /^\/never$/ },
  samePage: () => new FakeInpost().page([person('101')]),
};
