/**
 * A stand-in for a trial account of Fakturownia. It answers for clients as the real trial account
 * did on 2026-12-27 (200 to a deletion, then 404; a search by the whole address), and for invoices
 * as the README describes them. Its switches are answers that nobody has seen yet.
 */
import { http, HttpResponse, type HttpHandler } from 'msw';

export const FA = 'https://fakturownia.test';
export const TOKEN = 'fa-trial-token-0123456789abcdef';
export type Row = Record<string, unknown> & { id: number };

export class Trial {
  clients: Row[] = [];
  invoices: Row[] = [];
  /** Every request, as `METHOD path?query`. */
  calls: string[] = [];
  private next = 500;
  /** What the deletion of a client with an invoice does. */
  clientWithInvoice: 'refuse' | 'keep' | 'cascade' | 'blank' = 'keep';
  /** A filter by the address of the buyer that the documentation does not name. */
  buyerFilter = false;
  /** Emptying a card also empties the buyer on its invoices. */
  cardChangesInvoice = false;
  /** A client without a name is taken. */
  takesNameless = false;
  /** Lists leave out proformas. */
  hidesProforma = false;
  invoiceDeletion: 'works' | 'refused' | 'stays' = 'works';
  /** What the creation of the second invoice answers instead. */
  secondInvoice: Response | 'throw' | undefined = undefined;
  govStatus: string | null = null;
  /**
   * The list of invoices asked for a client that is gone. The real account answered something that
   * was no list on 2026-12-27; its status was not written down, so 404 here is a guess.
   */
  listOfGoneClient: 'missing' | 'list' = 'missing';
  /** A client whose deletion answers as done and who stays all the same. */
  keepsClient: (c: Row) => boolean = () => false;
  /**
   * The search of clients. On the real trial account (2026-12-27) the program's connector did not
   * find cards that were there, with two reading calls and no error. The run did not write down
   * which search came back empty nor why, so each can be made to fail here, for the requests the
   * function names: an empty list with HTTP 200. The check's own first search (no paging, a short
   * number) did find its client there, so a faithful stand-in fails only for another form.
   */
  numberSearchFails: (q: URLSearchParams) => boolean = () => false;
  addressSearchFails: (q: URLSearchParams) => boolean = () => false;
  /** Rows of the list carry the number of the shop. */
  rowsCarryNumber = true;
  /** A second client with an address that a client already has. */
  sameAddress: 'taken' | 'refused' = 'taken';

  handlers(): HttpHandler[] {
    const json = (body: unknown, status = 200): Response =>
      HttpResponse.json(body as Record<string, unknown>, { status });
    const missing = (): Response => json({ code: 'error', message: 'Not found' }, 404);
    const guarded =
      (answer: (r: Request, id: number, q: URLSearchParams) => Response | Promise<Response>) =>
      ({ request, params }: { request: Request; params: Record<string, unknown> }) => {
        const url = new URL(request.url);
        this.calls.push(`${request.method} ${url.pathname}${url.search}`);
        if (request.headers.get('authorization') !== `Bearer ${TOKEN}`)
          return json({ code: 'error', message: 'Unauthorized' }, 401);
        return answer(request, Number.parseInt(String(params.id), 10), url.searchParams);
      };
    const page = (q: URLSearchParams, rows: unknown[]): Response => {
      const size = Number(q.get('per_page') ?? 25);
      const from = (Number(q.get('page') ?? 1) - 1) * size;
      return json(rows.slice(from, from + size));
    };
    return [
      http.get(
        `${FA}/categories.json`,
        guarded((_r, _id, q) => page(q, [])),
      ),
      http.get(
        `${FA}/clients.json`,
        guarded((_r, _id, q) =>
          page(
            q,
            (q.get('external_id') !== null && this.numberSearchFails(q)) ||
              (q.get('email') !== null && this.addressSearchFails(q))
              ? []
              : this.clients
                  .filter(
                    (c) =>
                      (q.get('email') === null || c.email === q.get('email')) &&
                      (q.get('external_id') === null || c.external_id === q.get('external_id')),
                  )
                  .map((c) =>
                    this.rowsCarryNumber
                      ? c
                      : Object.fromEntries(Object.entries(c).filter(([k]) => k !== 'external_id')),
                  ),
          ),
        ),
      ),
      http.post(
        `${FA}/clients.json`,
        guarded(async (r) => {
          const { client } = (await r.json()) as { client: Record<string, unknown> };
          if (this.sameAddress === 'refused' && this.clients.some((c) => c.email === client.email))
            return json({ code: 'error', message: { email: ['jest już zajęty'] } }, 422);
          const made = { ...client, id: this.next++ };
          this.clients.push(made);
          return json(made, 201);
        }),
      ),
      http.get(
        `${FA}/clients/:id`,
        guarded((_r, id) => {
          const c = this.clients.find((x) => x.id === id);
          return c ? json(c) : missing();
        }),
      ),
      http.put(
        `${FA}/clients/:id`,
        guarded(async (r, id) => {
          const c = this.clients.find((x) => x.id === id);
          if (!c) return missing();
          const { client } = (await r.json()) as { client: Record<string, unknown> };
          if (client.name === '' && !this.takesNameless)
            return json({ code: 'error', message: { name: ['nie może być puste'] } }, 422);
          Object.assign(c, client);
          if (this.cardChangesInvoice && client.email === '')
            for (const i of this.invoices) if (i.client_id === id) i.buyer_email = '';
          return json(c);
        }),
      ),
      http.delete(
        `${FA}/clients/:id`,
        guarded((_r, id) => {
          if (!this.clients.some((c) => c.id === id)) return missing();
          const has = this.invoices.some((i) => i.client_id === id);
          if (has && this.clientWithInvoice === 'refuse')
            return json({ code: 'error', message: 'Klient ma dokumenty' }, 422);
          this.clients = this.clients.filter((c) => c.id !== id || this.keepsClient(c));
          if (has && this.clientWithInvoice === 'cascade')
            this.invoices = this.invoices.filter((i) => i.client_id !== id);
          if (has && this.clientWithInvoice === 'blank')
            for (const i of this.invoices) if (i.client_id === id) i.buyer_name = '';
          return json({ code: 'ok' });
        }),
      ),
      http.get(
        `${FA}/invoices.json`,
        guarded((_r, _id, q) => {
          const client = q.get('client_id');
          const buyer = this.buyerFilter ? (q.get('buyer_email') ?? q.get('email')) : null;
          if (
            client !== null &&
            this.listOfGoneClient === 'missing' &&
            !this.clients.some((c) => String(c.id) === client)
          )
            return missing();
          return page(
            q,
            this.invoices
              .filter(
                (i) =>
                  !(this.hidesProforma && i.kind === 'proforma' && i.oid !== undefined) &&
                  (client === null || String(i.client_id) === client) &&
                  (buyer === null || i.buyer_email === buyer),
              )
              .map((i) =>
                q.get('include_positions') === 'true' ? i : { ...i, positions: undefined },
              ),
          );
        }),
      ),
      http.post(
        `${FA}/invoices.json`,
        guarded(async (r) => {
          const { invoice } = (await r.json()) as { invoice: Record<string, unknown> };
          const made: Row = {
            ...invoice,
            id: this.next++,
            number: `PRO/${this.next}`,
            price_gross: '1.23',
            ...(this.govStatus === null ? {} : { gov_status: this.govStatus }),
          };
          if (this.invoices.some((i) => i.oid === invoice.oid) && this.secondInvoice) {
            if (this.secondInvoice === 'throw') {
              // made at the provider, and the answer never arrives
              this.invoices.push(made);
              return HttpResponse.error();
            }
            return this.secondInvoice;
          }
          this.invoices.push(made);
          return json(made, 201);
        }),
      ),
      http.get(
        `${FA}/invoices/:id`,
        guarded((_r, id) => {
          const i = this.invoices.find((x) => x.id === id);
          return i ? json(i) : missing();
        }),
      ),
      http.delete(
        `${FA}/invoices/:id`,
        guarded((_r, id) => {
          if (!this.invoices.some((i) => i.id === id)) return missing();
          if (this.invoiceDeletion === 'refused') return json({ code: 'error' }, 422);
          if (this.invoiceDeletion === 'works')
            this.invoices = this.invoices.filter((i) => i.id !== id);
          return json({ code: 'ok' });
        }),
      ),
      // Anything else would be a call that the check must not make: sending, cancelling, KSeF.
      http.all(`${FA}/*`, ({ request }) => {
        this.calls.push(`FORBIDDEN ${request.method} ${new URL(request.url).pathname}`);
        return json({ code: 'error' }, 500);
      }),
    ];
  }
}
