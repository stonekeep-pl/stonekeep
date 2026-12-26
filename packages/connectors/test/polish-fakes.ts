/**
 * Stand-ins for GetResponse and Fakturownia, written from the public documentation (read 2026-12-26).
 * They show how our code reacts, not how the real services answer.
 *
 * GetResponse: the description of API v3 that could be read has a search of contacts only inside one
 * list, and no word on how the address is compared. So the stand-in has no search over the account,
 * and its search is the widest one: every contact whose address contains the text.
 */
import { http, HttpResponse, type HttpHandler } from 'msw';
import { LEAK_MARKER } from './contract.js';

export const json = (body: unknown, status = 200, headers: Record<string, string> = {}): Response =>
  HttpResponse.json(body as Record<string, unknown>, { status, headers });
export const ALICE = 'alice.liddell@wonderland-mail.net';

// -------------------------------------------------------------- GetResponse

/** Reserved names that lead nowhere: no mistake in a test may reach a real service. */
export const GR_HOST = 'https://getresponse.test';
export const FA = 'https://fakturownia.test';
export const GR = `${GR_HOST}/v3`;
export const GR_KEY = 'gr-api-key-0123456789abcdef';
export interface Contact {
  contactId: string;
  email: string;
  name: string | null;
  campaign: { campaignId: string };
}
export const contact = (
  contactId: string,
  email = ALICE,
  campaignId = 'NEWS',
  name: string | null = 'Alice Liddell',
): Contact => ({ contactId, email, name, campaign: { campaignId } });

export class FakeGetresponse {
  contacts: Contact[] = [contact('cAlice'), contact('cBob', 'bob@wonderland-mail.net')];
  /** The lists of the account. A list is not gone when its last contact is. */
  lists = new Set(['NEWS', 'PROMO', 'OLD']);

  handlers(): HttpHandler[] {
    const error = (httpStatus: number, code: number): Response =>
      json({ httpStatus, code, message: LEAK_MARKER }, httpStatus);
    const guarded =
      (answer: (request: Request, id: string) => Response) =>
      ({ request, params }: { request: Request; params: Record<string, unknown> }): Response =>
        request.headers.get('x-auth-token') === `api-key ${GR_KEY}`
          ? answer(request, String(params.id))
          : error(401, 1014);
    return [
      http.get(
        `${GR}/accounts`,
        guarded(() => json({ accountId: 'VfEy1' })),
      ),
      http.get(
        `${GR}/campaigns/:id`,
        guarded((_, id) => (this.lists.has(id) ? json({ campaignId: id }) : error(404, 1013))),
      ),
      http.get(
        `${GR}/campaigns/:id/contacts`,
        guarded((request, id) => {
          if (!this.lists.has(id)) return error(404, 1013);
          const q = new URL(request.url).searchParams;
          const email = q.get('query[email]') ?? '';
          const size = Number(q.get('perPage') ?? 100);
          const from = (Number(q.get('page') ?? 1) - 1) * size;
          const fits = (c: Contact): boolean =>
            c.campaign.campaignId === id && c.email.includes(email);
          return json(this.contacts.filter(fits).slice(from, from + size));
        }),
      ),
      http.get(
        `${GR}/contacts/:id`,
        guarded((_, id) => {
          const c = this.contacts.find((x) => x.contactId === id);
          return c ? json({ ...c, tags: [], customFieldValues: [] }) : error(404, 1013);
        }),
      ),
      http.delete(
        `${GR}/contacts/:id`,
        guarded((_, id) => {
          if (!this.contacts.some((c) => c.contactId === id)) return error(404, 1013);
          this.contacts = this.contacts.filter((c) => c.contactId !== id);
          return new HttpResponse(null, { status: 204 });
        }),
      ),
    ];
  }
}
export const grEntry = {
  type: 'getresponse',
  apiBase: GR_HOST,
  apiKey: 'env:GR_KEY',
  campaignIds: ['NEWS', 'PROMO'],
  identity: { email: { column: 'email' } },
};

// -------------------------------------------------------------- Fakturownia

export const FA_TOKEN = 'fa-api-token-0123456789abcdef';
export type Card = Record<string, unknown> & { id: number };
export type Invoice = Record<string, unknown> & { id: number; client_id: number };
export const card = (id: number, more: Partial<Card> = {}): Card => ({
  id,
  name: 'Alice Liddell',
  street: 'Rabbit Hole 1',
  tax_no: '',
  email: ALICE,
  phone: '+48 000 000 191',
  external_id: '1',
  ...more,
});
export const invoice = (id: number, client_id: number): Invoice => ({
  id,
  client_id,
  number: `FV/${id}`,
  kind: 'vat',
  buyer_name: 'Alice Liddell',
  token: `public-link-${id}`,
  view_url: `https://acme.fakturownia.pl/invoice/public-link-${id}`,
});

export class FakeFakturownia {
  cards: Card[] = [
    card(101),
    card(102, { external_id: '2', name: 'Bob', email: 'bob@wonderland-mail.net' }),
  ];
  invoices: Invoice[] = [invoice(1, 101), invoice(2, 102), invoice(3, 101)];
  /** Every request that changes something, as `METHOD path`. */
  writes: string[] = [];
  /** What a change of a card does to invoices, to see whether anybody notices. */
  onWrite: () => void = () => undefined;
  ignoresClientFilter = false;
  ignoresSearch = false;

  handlers(): HttpHandler[] {
    const guarded =
      (answer: (request: Request, id: number) => Response | Promise<Response>) =>
      ({ request, params }: { request: Request; params: Record<string, unknown> }) => {
        if (request.headers.get('authorization') !== `Bearer ${FA_TOKEN}`)
          return json({ code: 'error', message: LEAK_MARKER }, 401);
        if (request.method !== 'GET')
          this.writes.push(`${request.method} ${new URL(request.url).pathname}`);
        return answer(request, Number.parseInt(String(params.id), 10));
      };
    const missing = (): Response => json({ code: 'error', message: LEAK_MARKER }, 404);
    const page = (request: Request, rows: unknown[]): Response => {
      const q = new URL(request.url).searchParams;
      const size = Number(q.get('per_page') ?? 25);
      const from = (Number(q.get('page') ?? 1) - 1) * size;
      return json(rows.slice(from, from + size));
    };
    return [
      http.get(
        `${FA}/categories.json`,
        guarded((r) => page(r, [{ id: 1, name: 'ogólna' }])),
      ),
      http.get(
        `${FA}/clients.json`,
        guarded((r) => {
          const q = new URL(r.url).searchParams;
          const email = q.get('email')?.toLowerCase();
          const number = q.get('external_id');
          return page(
            r,
            this.cards.filter((c) =>
              this.ignoresSearch
                ? true
                : number !== null
                  ? c.external_id === number
                  : String(c.email)
                      .toLowerCase()
                      .includes(email ?? ''),
            ),
          );
        }),
      ),
      http.get(
        `${FA}/clients/:id`,
        guarded((_, id) => {
          const c = this.cards.find((x) => x.id === id);
          return c ? json(c) : missing();
        }),
      ),
      http.put(
        `${FA}/clients/:id`,
        guarded(async (r, id) => {
          const c = this.cards.find((x) => x.id === id);
          if (!c) return missing();
          Object.assign(c, ((await r.json()) as { client: object }).client);
          this.onWrite();
          return json(c);
        }),
      ),
      http.delete(
        `${FA}/clients/:id`,
        guarded((_, id) => {
          if (!this.cards.some((c) => c.id === id)) return missing();
          this.cards = this.cards.filter((c) => c.id !== id);
          return json({ code: 'ok' });
        }),
      ),
      http.get(
        `${FA}/invoices.json`,
        guarded((r) => {
          const id = Number(new URL(r.url).searchParams.get('client_id'));
          return page(
            r,
            this.invoices.filter((i) => this.ignoresClientFilter || i.client_id === id),
          );
        }),
      ),
    ];
  }
}
export const faEntry = {
  type: 'fakturownia',
  apiBase: FA,
  domain: 'acme',
  apiToken: 'env:FA_TOKEN',
  identity: { externalId: { column: 'id' }, email: { column: 'email' } },
};
