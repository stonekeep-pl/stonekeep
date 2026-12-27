import { HttpResponse, type RequestHandler } from 'msw';
import { shopify } from '../../src/defined/services/shopify.js';
import type { Case } from '../defined-cases.js';
import { Standin, person, type Person } from '../defined-fakes.js';

const KEY = 'shpat_standin00000000000000000000';
export const SHOPIFY_SEARCH = '/admin/api/2026-10/customers/search.json';
const fault = (status: number, errors: string): Response =>
  HttpResponse.json({ errors }, { status });

/** The REST Admin API of a shop as its documentation describes it: the next page is in the Link header. */
export class FakeShopify extends Standin {
  readonly host = 'https://shopify.test';
  protected readonly auth = ['x-shopify-access-token', KEY] as const;
  /** What a request with page_info carried besides it. */
  withCursor: string[][] = [];
  protected refused(): Response {
    return fault(
      401,
      '[API] Invalid API key or access token (unrecognized login or wrong password)',
    );
  }
  customer(p: Person): Record<string, unknown> {
    return {
      id: Number(p.id),
      email: p.email,
      first_name: p.first,
      last_name: p.last,
      phone: p.phone ?? null,
      orders_count: 1,
      state: 'enabled',
      total_spent: '199.00',
      verified_email: true,
      tags: '',
      currency: 'PLN',
      created_at: '2026-01-05T10:00:00+01:00',
      updated_at: '2026-01-05T10:00:00+01:00',
      addresses: [],
      default_address: { id: 1, customer_id: Number(p.id), city: 'Warszawa', phone: null },
      admin_graphql_api_id: `gid://shopify/Customer/${p.id}`,
    };
  }
  handlers(): RequestHandler[] {
    return [
      this.on('get', '/admin/api/2026-10/shop.json', () =>
        HttpResponse.json({
          shop: { id: 548380009, name: 'Sklep Testowy', myshopify_domain: 'sklep.myshopify.com' },
        }),
      ),
      this.on('get', SHOPIFY_SEARCH, ({ url }) => {
        const limit = Number(url.searchParams.get('limit') ?? 50);
        if (limit < 1 || limit > 250) return fault(400, 'limit');
        const info = url.searchParams.get('page_info');
        let wanted: string;
        let from = 0;
        if (info !== null) {
          const others = [...url.searchParams.keys()].filter((k) => k !== 'page_info');
          this.withCursor.push(others);
          // With page_info only limit (and fields) may come along.
          if (others.some((k) => k !== 'limit' && k !== 'fields')) return fault(400, 'page_info');
          const [address = '', start = '0'] = Buffer.from(info, 'base64url').toString().split('|');
          wanted = address;
          from = Number(start);
        } else {
          const m = /^email:(\S+)$/.exec(url.searchParams.get('query') ?? '');
          // "All other queries returns all customers."
          wanted = m?.[1] ?? '*';
        }
        const all = this.people.filter((p) => wanted === '*' || p.email === wanted);
        const next = Buffer.from(`${wanted}|${from + limit}`).toString('base64url');
        return HttpResponse.json(
          { customers: all.slice(from, from + limit).map((p) => this.customer(p)) },
          from + limit < all.length
            ? {
                headers: {
                  link: `<${this.host}${SHOPIFY_SEARCH}?page_info=${next}&limit=${limit}>; rel="next"`,
                },
              }
            : {},
        );
      }),
      this.on('get', '/admin/api/2026-10/customers/:id', ({ id }) => {
        const p = this.by(id.replace(/\.json$/, ''));
        return p ? HttpResponse.json({ customer: this.customer(p) }) : fault(404, 'Not Found');
      }),
    ];
  }
}

export const shopifyCase: Case = {
  id: 'shopify',
  definition: shopify.definition,
  make: () => new FakeShopify(),
  env: { KEY },
  entry: { shop: 'sklep' },
  search: /^\/admin\/api\/2026-10\/customers\/search\.json$/,
  // The description has no erase, so no write is ever expected.
  write: { method: 'DELETE', path: /^\/never$/ },
};
export const shopifyCustomer = (id: string): Record<string, unknown> =>
  new FakeShopify().customer(person(id));
