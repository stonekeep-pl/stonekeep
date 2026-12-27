import { HttpResponse, type RequestHandler } from 'msw';
import { hubspot } from '../../src/defined/services/hubspot.js';
import type { Case } from '../defined-cases.js';
import { Standin, person, type Person } from '../defined-fakes.js';

const KEY = 'pat-eu1-stand-in-0000';
const fault = (status: number, category: string): Response =>
  HttpResponse.json(
    { status: 'error', message: category, correlationId: 'c-1', category },
    { status },
  );

/** HubSpot CRM contacts as the documentation describes them. */
export class FakeHubspot extends Standin {
  readonly host = 'https://hubspot.test';
  protected readonly auth = ['authorization', `Bearer ${KEY}`] as const;
  /** Deleted the ordinary way: restorable for 90 days, and no search shows them. */
  bin: string[] = [];
  protected refused(): Response {
    return fault(401, 'INVALID_AUTHENTICATION');
  }
  contact(p: Person): Record<string, unknown> {
    return {
      id: p.id,
      properties: {
        createdate: '2026-01-05T10:00:00.000Z',
        email: p.email,
        firstname: p.first,
        lastname: p.last,
        phone: p.phone ?? null,
        mobilephone: null,
        hs_object_id: p.id,
        lastmodifieddate: '2026-01-05T10:00:00.000Z',
      },
      createdAt: '2026-01-05T10:00:00.000Z',
      updatedAt: '2026-01-05T10:00:00.000Z',
      archived: false,
    };
  }
  handlers(): RequestHandler[] {
    return [
      this.on('get', '/account-info/v3/details', () =>
        HttpResponse.json({
          portalId: 1234567,
          accountType: 'STANDARD',
          timeZone: 'Europe/Warsaw',
          companyCurrency: 'PLN',
          uiDomain: 'app-eu1.hubspot.com',
          dataHostingLocation: 'eu1',
        }),
      ),
      this.on('post', '/crm/v3/objects/contacts/search', async ({ request }) => {
        const body = (await request.json()) as {
          filterGroups?: {
            filters?: { propertyName?: string; operator?: string; value?: string }[];
          }[];
          limit?: number;
          after?: string;
        };
        const f = body.filterGroups?.[0]?.filters?.[0];
        if (f?.propertyName !== 'email' || f.operator !== 'EQ' || typeof f.value !== 'string')
          return fault(400, 'VALIDATION_ERROR');
        const limit = body.limit ?? 10;
        if (limit > 200) return fault(400, 'VALIDATION_ERROR');
        const from = Number(body.after ?? 0);
        // Values of a filter are compared whatever their case.
        const wanted = f.value.toLowerCase();
        const all = this.people.filter((p) => p.email.toLowerCase() === wanted);
        const rows = all.slice(from, from + limit);
        return HttpResponse.json({
          total: all.length,
          results: rows.map((p) => this.contact(p)),
          ...(from + limit < all.length
            ? { paging: { next: { after: String(from + limit) } } }
            : {}),
        });
      }),
      this.on('get', '/crm/v3/objects/contacts/:id', ({ id }) => {
        const p = this.by(id);
        // The status for a missing contact is not documented; the general error form is.
        return p ? HttpResponse.json(this.contact(p)) : fault(404, 'OBJECT_NOT_FOUND');
      }),
      this.on('delete', '/crm/v3/objects/contacts/:id', ({ id }) => {
        if (this.by(id)) {
          this.remove(id);
          this.bin.push(id);
        }
        return new HttpResponse(null, { status: 204 });
      }),
    ];
  }
}

export const hubspotCase: Case = {
  id: 'hubspot',
  definition: hubspot.definition,
  make: () => new FakeHubspot(),
  env: { KEY },
  entry: {},
  search: /^\/crm\/v3\/objects\/contacts\/search$/,
  searchMethod: 'POST',
  write: { method: 'DELETE', path: /^\/crm\/v3\/objects\/contacts\/[^/]+$/ },
  samePage: () => ({
    total: 2,
    results: [new FakeHubspot().contact(person('101'))],
    paging: { next: { after: 'again' } },
  }),
};
