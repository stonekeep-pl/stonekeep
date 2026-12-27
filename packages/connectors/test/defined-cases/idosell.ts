import { HttpResponse, type RequestHandler } from 'msw';
import { idosell } from '../../src/defined/services/idosell.js';
import type { Case } from '../defined-cases.js';
import { Standin, person, type Person } from '../defined-fakes.js';

const KEY = 'idosell-stand-in-key-0000';

/** The IdoSell Admin API as its documentation describes it. */
export class FakeIdosell extends Standin {
  readonly host = 'https://idosell.test';
  protected readonly auth = ['x-api-key', KEY] as const;
  /** Clients whose personal data were removed: the account stays, blocked. */
  anonymised: string[] = [];
  protected refused(): Response {
    return HttpResponse.json({ errors: { faultString: 'Authorization error' } }, { status: 401 });
  }
  client(p: Person): Record<string, unknown> {
    return {
      clientId: Number(p.id),
      clientLogin: `klient${p.id}`,
      clientEmail: p.email,
      clientFirstName: p.first,
      clientLastName: p.last,
      clientPhone1: p.phone ?? '',
      clientPhone2: '',
      clientCodeExternal: '',
    };
  }
  page(rows: Person[], page = 0, limit = 100, all = rows.length): Record<string, unknown> {
    return {
      // the number of all results found, not of this page
      resultsNumberAll: all,
      resultsNumberPage: 1,
      resultsPage: page,
      resultsLimit: limit,
      clientsResults: rows.map((p) => this.client(p)),
    };
  }
  handlers(): RequestHandler[] {
    return [
      this.on('get', '/api/admin/v8/system/shopsData', () =>
        HttpResponse.json({
          client_id: 'client12345',
          shops: [{ shop_id: 1, shop_name: 'Sklep Testowy' }],
        }),
      ),
      this.on('post', '/api/admin/v8/clients/crm/search', async ({ request }) => {
        const body = (await request.json()) as {
          params?: {
            clientEmail?: string;
            settingsExactSearch?: boolean;
            resultsPage?: number;
            resultsLimit?: number;
          };
        };
        const q = body.params;
        if (q?.clientEmail === undefined)
          return HttpResponse.json(
            { errors: { faultCode: 3, faultString: 'no parameters' } },
            { status: 207 },
          );
        const page = q.resultsPage ?? 0;
        const limit = q.resultsLimit ?? 100;
        const wanted = q.clientEmail;
        const all = this.people.filter((p) =>
          q.settingsExactSearch === true ? p.email === wanted : p.email.includes(wanted),
        );
        const rows = all.slice(page * limit, (page + 1) * limit);
        // No empty list: the documented code 2.
        if (rows.length === 0)
          return HttpResponse.json(
            { errors: { faultCode: 2, faultString: 'empty result' } },
            { status: 207 },
          );
        return HttpResponse.json(this.page(rows, page, limit, all.length));
      }),
      this.on('delete', '/api/admin/v8/clients/remove', ({ url }) => {
        const id = url.searchParams.get('clientId') ?? '';
        if (!this.by(id))
          return HttpResponse.json(
            { errors: { faultCode: 2, faultString: 'empty result' } },
            { status: 207 },
          );
        this.remove(id);
        this.anonymised.push(id);
        return HttpResponse.json({
          result: 'success',
          anonymizedLogin: '0b5f2a1c-0000-4000-8000-000000000101',
        });
      }),
    ];
  }
}

export const idosellCase: Case = {
  id: 'idosell',
  definition: idosell.definition,
  make: () => new FakeIdosell(),
  env: { KEY },
  entry: { shopHost: 'client12345.idosell.com' },
  search: /^\/api\/admin\/v8\/clients\/crm\/search$/,
  searchMethod: 'POST',
  write: { method: 'DELETE', path: /^\/api\/admin\/v8\/clients\/remove$/ },
  samePage: () => new FakeIdosell().page([person('101')]),
};
