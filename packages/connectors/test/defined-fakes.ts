/**
 * Stand-ins for the services that are described by data. Each answers in the form its documentation
 * gives (read 2026-12-27): the envelope, the names of fields, the answer for "not there", the refusal of
 * a wrong key. They are written by hand and not made from the descriptions, so that a mistake in a
 * description meets an answer it did not write itself. A stand-in is still not the provider.
 */
import { http, HttpResponse, type RequestHandler } from 'msw';

export const ALICE = 'alice.liddell@wonderland-mail.net';
export const BOB = 'bob@wonderland-mail.net';

export interface Person {
  id: string;
  email: string;
  first: string;
  last: string;
  phone?: string;
}
export const HER_NUMBER = '+48600100200';
export const person = (
  id: string,
  email = ALICE,
  first = 'Alice',
  last = 'Liddell',
  phone = HER_NUMBER,
): Person => ({ id, email, first, last, phone });

type Handler = (r: { url: URL; request: Request; id: string }) => Response | Promise<Response>;

export abstract class Standin {
  people: Person[] = [person('101'), person('102', BOB, 'Bob', 'Hatter', '+48600300400')];
  abstract readonly host: string;
  abstract handlers(): RequestHandler[];
  /** The header a right key gives, lower case name. */
  protected abstract readonly auth: readonly [string, string];
  protected abstract refused(): Response;

  protected on(method: 'get' | 'post' | 'delete', path: string, answer: Handler): RequestHandler {
    return http[method](`${this.host}${path}`, ({ request, params }) => {
      if (request.headers.get(this.auth[0]) !== this.auth[1]) return this.refused();
      const id = typeof params['id'] === 'string' ? decodeURIComponent(params['id']) : '';
      return answer({ url: new URL(request.url), request, id });
    });
  }
  protected by(id: string): Person | undefined {
    return this.people.find((p) => p.id === id);
  }
  protected remove(id: string): void {
    this.people = this.people.filter((p) => p.id !== id);
  }
  snapshot(): string {
    return JSON.stringify(this.people);
  }
  ids(): string[] {
    return this.people.map((p) => p.id);
  }
}
const basic = (user: string, password: string): string =>
  `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`;
const empty = (status: number): Response => new HttpResponse(null, { status });

// ----------------------------------------------------------------------------------------- Brevo

export const BREVO_KEY = 'xkeysib-stand-in-0000';
export class FakeBrevo extends Standin {
  readonly host = 'https://brevo.test';
  protected readonly auth = ['api-key', BREVO_KEY] as const;
  /** Accounts name their attributes themselves. */
  names: [string, string] = ['FIRSTNAME', 'LASTNAME'];
  protected refused(): Response {
    return HttpResponse.json({ code: 'unauthorized', message: 'Key not found' }, { status: 401 });
  }
  contact(p: Person): Record<string, unknown> {
    return {
      id: Number(p.id),
      email: p.email,
      emailBlacklisted: false,
      smsBlacklisted: false,
      createdAt: '2026-01-05T10:00:00.000+01:00',
      modifiedAt: '2026-01-05T10:00:00.000+01:00',
      listIds: [2],
      attributes: {
        [this.names[0]]: p.first,
        [this.names[1]]: p.last,
        ...(p.phone === undefined ? {} : { SMS: p.phone }),
      },
      statistics: { messagesSent: [] },
    };
  }
  private readonly gone = (): Response =>
    HttpResponse.json(
      { code: 'document_not_found', message: 'Contact not found' },
      { status: 404 },
    );
  private lookup(id: string, url: URL): Person | undefined {
    const type = url.searchParams.get('identifierType');
    // The address as it was stored: the documentation does not promise another comparison.
    return this.people.find((p) => (type === 'contact_id' ? p.id === id : p.email === id));
  }
  handlers(): RequestHandler[] {
    return [
      this.on('get', '/v3/account', () =>
        HttpResponse.json({
          organization_id: '5fa2b8c123456789abcdef01',
          user_id: 7,
          companyName: 'Sklep Testowy',
          email: 'wlasciciel@sklep.test',
          plan: [],
        }),
      ),
      this.on('get', '/v3/contacts/:id', ({ id, url }) => {
        const p = this.lookup(id, url);
        return p ? HttpResponse.json(this.contact(p)) : this.gone();
      }),
      this.on('delete', '/v3/contacts/:id', ({ id, url }) => {
        const p = this.lookup(id, url);
        if (!p) return this.gone();
        this.remove(p.id);
        return empty(204);
      }),
    ];
  }
}

// ------------------------------------------------------------------------------------ MailerLite

export const ML_TOKEN = 'ml-stand-in-token-0000';
export class FakeMailerlite extends Standin {
  readonly host = 'https://mailerlite.test';
  protected readonly auth = ['authorization', `Bearer ${ML_TOKEN}`] as const;
  /** Asked to be forgotten. The service keeps them up to 30 days and shows nothing of it. */
  forgotten: string[] = [];
  protected refused(): Response {
    return HttpResponse.json({ message: 'Unauthenticated.' }, { status: 401 });
  }
  subscriber(p: Person): Record<string, unknown> {
    return {
      id: p.id,
      email: p.email,
      status: 'active',
      source: 'api',
      sent: 0,
      opens_count: 0,
      subscribed_at: '2026-01-05 10:00:00',
      fields: { name: p.first, last_name: p.last, phone: p.phone ?? null, city: null },
      groups: [],
    };
  }
  handlers(): RequestHandler[] {
    const one = (id: string): Person | undefined =>
      this.people.find((p) => p.id === id || p.email === id);
    return [
      this.on('get', '/api/subscribers', () => HttpResponse.json({ total: this.people.length })),
      this.on('get', '/api/subscribers/:id', ({ id }) => {
        const p = one(id);
        // The documentation shows the status only, no body.
        return p ? HttpResponse.json({ data: this.subscriber(p) }) : empty(404);
      }),
      this.on('post', '/api/subscribers/:id/forget', ({ id }) => {
        const p = this.by(id);
        if (!p) return empty(404);
        this.remove(id);
        this.forgotten.push(id);
        return HttpResponse.json({
          message: 'Subscriber data will be completely deleted and forgotten within 30 days.',
          data: {
            ...this.subscriber(p),
            deleted_at: '2026-12-27 10:00:00',
            forget_at: '2027-01-26 10:00:00',
          },
        });
      }),
    ];
  }
}

// ------------------------------------------------------------------------------------- Freshdesk

export const FD_KEY = 'fd-stand-in-key-0000';
export class FakeFreshdesk extends Standin {
  readonly host = 'https://freshdesk.test';
  protected readonly auth = ['authorization', basic(FD_KEY, 'X')] as const;
  /** Soft-deleted: the list does not show them. */
  deleted: Person[] = [];
  protected refused(): Response {
    return HttpResponse.json(
      { code: 'invalid_credentials', message: 'You have to be logged in to perform this action.' },
      { status: 401 },
    );
  }
  contact(p: Person): Record<string, unknown> {
    return {
      id: Number(p.id),
      name: `${p.first} ${p.last}`,
      email: p.email,
      other_emails: [],
      phone: p.phone ?? null,
      mobile: null,
      active: true,
      company_id: null,
      created_at: '2026-01-05T10:00:00Z',
      updated_at: '2026-01-05T10:00:00Z',
    };
  }
  handlers(): RequestHandler[] {
    return [
      this.on('get', '/api/v2/account', () =>
        HttpResponse.json({
          organisation_id: 900100,
          account_id: 4411223,
          account_name: 'Sklep Testowy',
          account_domain: 'sklep.freshdesk.com',
          contact_person: { firstname: 'Wanda', lastname: 'Testowa', email: 'wanda@sklep.test' },
        }),
      ),
      this.on('get', '/api/v2/contacts', ({ url }) => {
        const per = Number(url.searchParams.get('per_page') ?? 30);
        const page = Number(url.searchParams.get('page') ?? 1);
        if (per > 100)
          return HttpResponse.json(
            {
              description: 'Validation failed',
              errors: [{ field: 'per_page', message: 'too large', code: 'invalid_value' }],
            },
            { status: 400 },
          );
        const email = url.searchParams.get('email');
        const rows = this.people.filter((p) => email === null || p.email === email);
        return HttpResponse.json(
          rows.slice((page - 1) * per, page * per).map((p) => this.contact(p)),
        );
      }),
      this.on('get', '/api/v2/contacts/:id', ({ id }) => {
        const p = this.by(id);
        return p ? HttpResponse.json(this.contact(p)) : empty(404);
      }),
      this.on('delete', '/api/v2/contacts/:id/hard_delete', ({ id, url }) => {
        const p = this.by(id);
        if (!p && !this.deleted.some((d) => d.id === id)) return empty(404);
        // Without `force` only a contact that is already soft-deleted may go.
        if (p && url.searchParams.get('force') !== 'true') return empty(400);
        this.remove(id);
        this.deleted = this.deleted.filter((d) => d.id !== id);
        return empty(204);
      }),
    ];
  }
}

// ------------------------------------------------------------------------------------- Pipedrive

export const PD_TOKEN = 'pd-stand-in-token-0000';
export class FakePipedrive extends Standin {
  readonly host = 'https://pipedrive.test';
  protected readonly auth = ['x-api-token', PD_TOKEN] as const;
  /** Marked as deleted; removed for good after 30 days. */
  marked: string[] = [];
  /** Rows per page of the search, to see the cursor at work. */
  pageSize = 100;
  item(p: Person): Record<string, unknown> {
    return {
      result_score: 0.5,
      item: {
        id: Number(p.id),
        type: 'person',
        name: `${p.first} ${p.last}`,
        phones: p.phone === undefined ? [] : [p.phone],
        emails: [p.email],
        owner: { id: 11 },
        organization: null,
        custom_fields: [],
        notes: [],
      },
    };
  }
  protected refused(): Response {
    return HttpResponse.json(
      { success: false, error: 'unauthorized access', errorCode: 401 },
      { status: 401 },
    );
  }
  handlers(): RequestHandler[] {
    const gone = (): Response =>
      HttpResponse.json(
        { success: false, error: 'Entity was not found', error_info: 'Object was not found.' },
        { status: 404 },
      );
    return [
      this.on('get', '/api/v1/users/me', () =>
        HttpResponse.json({
          success: true,
          data: {
            id: 11,
            name: 'Wanda Testowa',
            email: 'wanda@sklep.test',
            company_id: 54235233,
            company_name: 'Sklep Testowy',
            company_domain: 'sklep',
          },
        }),
      ),
      this.on('get', '/api/v2/persons/search', ({ url }) => {
        const term = (url.searchParams.get('term') ?? '').toLowerCase();
        const from = Number(url.searchParams.get('cursor') ?? 0);
        // "Only full exact matches", and not case sensitive.
        const all = this.people.filter((p) => p.email.toLowerCase() === term);
        const rows = all.slice(from, from + this.pageSize);
        const next = from + this.pageSize < all.length ? String(from + this.pageSize) : null;
        return HttpResponse.json({
          success: true,
          data: {
            items: rows.map((p) => this.item(p)),
          },
          additional_data: { next_cursor: next },
        });
      }),
      this.on('get', '/api/v2/persons/:id', ({ id }) => {
        const p = this.by(id);
        if (!p) return gone();
        return HttpResponse.json({
          success: true,
          data: {
            id: Number(p.id),
            name: `${p.first} ${p.last}`,
            first_name: p.first,
            last_name: p.last,
            emails: [{ value: p.email, primary: true, label: 'work' }],
            phones: p.phone === undefined ? [] : [{ value: p.phone, primary: true, label: 'work' }],
            is_deleted: false,
          },
        });
      }),
      this.on('delete', '/api/v2/persons/:id', ({ id }) => {
        if (!this.by(id)) return gone();
        this.remove(id);
        this.marked.push(id);
        return HttpResponse.json({ success: true, data: { id: Number(id) } });
      }),
    ];
  }
}

// ----------------------------------------------------------------------------------- WooCommerce

export const WC_KEY = 'ck_standin0000';
export const WC_SECRET = 'cs_standin0000';
export class FakeWoocommerce extends Standin {
  readonly host = 'https://woocommerce.test';
  protected readonly auth = ['authorization', basic(WC_KEY, WC_SECRET)] as const;
  /** Orders keep their own copy of the billing data. Deleting the customer does not touch them. */
  orders = [{ id: 501, customer_id: 101, billing: { email: ALICE, phone: '+48 000 000 191' } }];
  protected refused(): Response {
    return HttpResponse.json(
      {
        code: 'woocommerce_rest_cannot_view',
        message: 'Sorry, you cannot list resources.',
        data: { status: 401 },
      },
      { status: 401 },
    );
  }
  customer(p: Person): Record<string, unknown> {
    return {
      id: Number(p.id),
      date_created: '2026-01-05T10:00:00',
      email: p.email,
      first_name: p.first,
      last_name: p.last,
      role: 'customer',
      username: `user${p.id}`,
      billing: {
        first_name: p.first,
        last_name: p.last,
        email: p.email,
        phone: p.phone ?? '',
        city: 'Testowo',
      },
      shipping: { first_name: p.first, last_name: p.last, city: 'Testowo' },
      is_paying_customer: true,
      meta_data: [],
    };
  }
  handlers(): RequestHandler[] {
    const gone = (): Response =>
      HttpResponse.json(
        {
          code: 'woocommerce_rest_invalid_id',
          message: 'Invalid resource ID.',
          data: { status: 404 },
        },
        { status: 404 },
      );
    return [
      this.on('get', '/wp-json/wc/v3/system_status', () =>
        HttpResponse.json({
          environment: {
            home_url: 'https://sklep.test',
            site_url: 'https://sklep.test',
            version: '9.0.0',
          },
          database: {},
          active_plugins: [],
        }),
      ),
      this.on('get', '/wp-json/wc/v3/customers', ({ url }) => {
        const per = Number(url.searchParams.get('per_page') ?? 10);
        const page = Number(url.searchParams.get('page') ?? 1);
        const email = url.searchParams.get('email');
        const rows = this.people.filter((p) => email === null || p.email === email);
        return HttpResponse.json(
          rows.slice((page - 1) * per, page * per).map((p) => this.customer(p)),
        );
      }),
      this.on('get', '/wp-json/wc/v3/customers/:id', ({ id }) => {
        const p = this.by(id);
        return p ? HttpResponse.json(this.customer(p)) : gone();
      }),
      this.on('delete', '/wp-json/wc/v3/customers/:id', ({ id, url }) => {
        const p = this.by(id);
        if (!p) return gone();
        if (url.searchParams.get('force') !== 'true')
          return HttpResponse.json(
            {
              code: 'woocommerce_rest_trash_not_supported',
              message: 'Customers do not support trashing.',
              data: { status: 501 },
            },
            { status: 501 },
          );
        this.remove(id);
        return HttpResponse.json(this.customer(p));
      }),
    ];
  }
}
