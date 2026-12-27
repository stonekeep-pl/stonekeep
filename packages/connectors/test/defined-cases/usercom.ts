import { HttpResponse, type RequestHandler } from 'msw';
import { usercom } from '../../src/defined/services/usercom.js';
import type { Case } from '../defined-cases.js';
import { Standin, type Person } from '../defined-fakes.js';

const KEY = 'k'.repeat(64);

/** User.com as its documentation describes it. */
export class FakeUsercom extends Standin {
  readonly host = 'https://usercom.test';
  protected readonly auth = ['authorization', `Token ${KEY}`] as const;
  protected refused(): Response {
    return HttpResponse.json({ detail: 'Invalid token.' }, { status: 401 });
  }
  user(p: Person): Record<string, unknown> {
    return {
      id: Number(p.id),
      user_key: `key${p.id}`,
      email: p.email,
      name: `${p.first} ${p.last}`,
      phone_number: p.phone ?? null,
      custom_id: null,
      city: 'Warszawa',
      country: 'PL',
      companies: [],
      lists: [],
      tags: [],
    };
  }
  handlers(): RequestHandler[] {
    const gone = (): Response =>
      HttpResponse.json({ detail: 'No ClientUser matches the given query.' }, { status: 404 });
    return [
      this.on('get', '/api/public/application/', () =>
        HttpResponse.json({ id: 4521, key: 'ab12cd', title: 'Sklep Testowy', agents: [] }),
      ),
      this.on('get', '/api/public/users/search/', ({ url }) => {
        const email = url.searchParams.get('email');
        const all = this.people.filter((p) => p.email === email);
        // With "many" a plain array, never paged; without it one object or 404.
        if (url.searchParams.has('many')) return HttpResponse.json(all.map((p) => this.user(p)));
        return all[0]
          ? HttpResponse.json(this.user(all[0]))
          : new HttpResponse(null, { status: 404 });
      }),
      this.on('get', '/api/public/users/:id/', ({ id }) => {
        const p = this.by(id);
        return p ? HttpResponse.json(this.user(p)) : gone();
      }),
      this.on('delete', '/api/public/users/:id/', ({ id }) => {
        if (!this.by(id)) return gone();
        this.remove(id);
        return new HttpResponse(null, { status: 204 });
      }),
    ];
  }
}

export const usercomCase: Case = {
  id: 'usercom',
  definition: usercom.definition,
  make: () => new FakeUsercom(),
  env: { KEY },
  entry: { app: 'sklep' },
  search: /^\/api\/public\/users\/search\/$/,
  write: { method: 'DELETE', path: /^\/api\/public\/users\/[^/]+\/$/ },
};
