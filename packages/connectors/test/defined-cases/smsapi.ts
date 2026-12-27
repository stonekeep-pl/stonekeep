import { HttpResponse, type RequestHandler } from 'msw';
import { smsapi } from '../../src/defined/services/smsapi.js';
import type { Case } from '../defined-cases.js';
import { Standin, person, type Person } from '../defined-fakes.js';

const KEY = 'smsapi-stand-in-token-0000';
const digits = (v: string | undefined): string => (v ?? '').replace(/\D/g, '');

/** SMSAPI.pl contacts as the published specification describes them. */
export class FakeSmsapi extends Standin {
  readonly host = 'https://smsapi.test';
  protected readonly auth = ['authorization', `Bearer ${KEY}`] as const;
  protected refused(): Response {
    return HttpResponse.json(
      { message: 'Authorization failed', error: 'authorization_failed', errors: null },
      { status: 401 },
    );
  }
  contact(p: Person): Record<string, unknown> {
    return {
      id: p.id,
      first_name: p.first,
      last_name: p.last,
      // With the country, without the plus: as the examples write it.
      phone_number: digits(p.phone),
      email: p.email,
      gender: 'undefined',
      city: 'Warszawa',
      country: 'Poland',
      source: 'api',
      date_created: '2026-01-05T10:00:00+01:00',
      date_updated: '2026-01-05T10:00:00+01:00',
      groups: [],
    };
  }
  page(rows: Person[], size = rows.length): Record<string, unknown> {
    return { size, collection: rows.map((p) => this.contact(p)) };
  }
  handlers(): RequestHandler[] {
    return [
      this.on('get', '/profile', () =>
        HttpResponse.json({
          name: 'Sklep Testowy',
          email: 'biuro@sklep.test',
          username: 'sklep-testowy',
          phone_number: '48000000000',
          payment_type: 'prepaid',
          user_type: 'native',
          points: 12.5,
        }),
      ),
      this.on('get', '/contacts', ({ url }) => {
        const number = url.searchParams.get('phone_number') ?? '';
        const offset = Number(url.searchParams.get('offset') ?? 0);
        const limit = Number(url.searchParams.get('limit') ?? 5);
        if (limit > 200)
          return HttpResponse.json(
            { message: 'limit', error: 'invalid', errors: null },
            { status: 400 },
          );
        const all = this.people.filter((p) => digits(p.phone) === number);
        return HttpResponse.json(this.page(all.slice(offset, offset + limit), all.length));
      }),
      this.on('get', '/contacts/:id', ({ id }) => {
        const p = this.by(id);
        return p
          ? HttpResponse.json(this.contact(p))
          : HttpResponse.json(
              { message: 'Contact not found', error: 'not_found', errors: null },
              { status: 404 },
            );
      }),
      this.on('delete', '/contacts/:id', ({ id }) => {
        if (!this.by(id))
          return HttpResponse.json(
            { message: 'Contact not found', error: 'not_found', errors: null },
            { status: 404 },
          );
        this.remove(id);
        return new HttpResponse(null, { status: 204 });
      }),
    ];
  }
}

export const smsapiCase: Case = {
  id: 'smsapi',
  definition: smsapi.definition,
  make: () => new FakeSmsapi(),
  env: { KEY },
  entry: {},
  search: /^\/contacts$/,
  write: { method: 'DELETE', path: /^\/contacts\/[^/]+$/ },
  samePage: () => new FakeSmsapi().page([person('101')]),
};
