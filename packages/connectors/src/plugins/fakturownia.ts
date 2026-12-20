import { StonekeepError } from '@stonekeep/core';
import { z } from 'zod';
import { fakturowniaCapabilities } from '../capabilities/fakturownia.js';
import { coverageOfFound, type ResourceCoverage } from '../coverage.js';
import { HttpClient, safeCode } from '../http.js';
import { secretRefSchema } from '../secrets.js';
import {
  baseEntrySchema,
  identityColumnSchema,
  type PluginContext,
  type ProviderAccount,
  type ProviderBlock,
  type ProviderCopy,
  type SaasConnector,
  type SaasOutcome,
  type SaasPlugin,
  type SubjectIdentity,
} from '../types.js';
import { allPages, emailForms, httpOptions, idList, open } from './shared.js';

/**
 * Fakturownia connector (https://github.com/fakturownia/API, README read 2026-12-19).
 *
 * Invoices are accounting records. This class has no call that could change, cancel or delete one.
 *
 *  - The card of a client WITHOUT invoices is deleted (`DELETE /clients/{id}.json`).
 *  - The card of a client WITH invoices stays, because the documentation does not say what its
 *    deletion does to them. Only the contact data no invoice needs is emptied (`PUT`).
 *  - After each change the card and the invoices are read again and compared.
 *
 * The documentation does not say whether the search by e-mail is exact, so the rows are compared here.
 * It has no search for invoices by the buyer's address: invoices of a card that was deleted or lost
 * its e-mail cannot be found, and every report says so.
 */
export const fakturowniaConfigSchema = z
  .object({
    type: z.literal('fakturownia'),
    ...baseEntrySchema,
    /** `acme` for https://acme.fakturownia.pl */
    domain: z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/, 'the part before .fakturownia.pl'),
    apiToken: secretRefSchema,
    identity: z
      .object({
        /** The `external_id` your shop gave to the client. */
        externalId: identityColumnSchema.optional(),
        email: identityColumnSchema.optional(),
      })
      .strict()
      .refine((i) => i.externalId ?? i.email, 'map externalId or email'),
    apiBase: z.string().url().optional(),
  })
  .strict();

export type FakturowniaConfig = z.output<typeof fakturowniaConfigSchema>;

type Row = Record<string, unknown> & { id: number | string };
type Rows = Map<string, Partial<Row>>;

interface Found {
  targets: string[];
  others: number;
  undecided: number;
  /** Named by a person and not there. */
  missing: number;
}

const PER_PAGE = 100;
const CLIENT = '/clients/{id}.json';
/** Documented fields of a card that are for contact only. An invoice has its own copy of the buyer. */
const CONTACT_FIELDS = [
  'email',
  'phone',
  'mobile_phone',
  'fax',
  'www',
  'note',
  'person',
  'delivery_address',
  'bank',
  'bank_account',
] as const;

const filled = (v: unknown): boolean => v !== undefined && v !== null && v !== '';
/** One field can hold several addresses, separated by commas. */
const addressesOf = (card: Partial<Row>): string[] =>
  (typeof card.email === 'string' ? card.email : '')
    .toLowerCase()
    .split(/[\s,;]+/)
    .filter((a) => a !== '');
/** What an invoice says about the sale and the buyer. `updated_at` and the like may move. */
const markOf = (invoices: Rows): string =>
  JSON.stringify(
    [...invoices].sort().map(([id, row]) => [
      id,
      Object.entries(row)
        .filter(([k]) => /^(number|kind|issue_date|sell_date|price_gross|buyer_\w+)$/.test(k))
        .sort(),
    ]),
  );

/** A public link to an invoice opens it for everybody, so it does not belong into a copy. */
function withoutLinks(row: Partial<Row>): Partial<Row> {
  const { token } = row;
  const isLink = (v: unknown): boolean =>
    typeof token === 'string' && token !== '' && typeof v === 'string' && v.includes(token);
  return Object.fromEntries(
    Object.entries(row).filter(([k, v]) => !/token/i.test(k) && !isLink(v)),
  );
}

class FakturowniaConnector implements SaasConnector {
  readonly type = 'fakturownia';
  readonly name: string;
  readonly identityColumns: Readonly<Record<string, string>>;
  private readonly http: HttpClient;

  constructor(
    private readonly config: FakturowniaConfig,
    apiToken: string,
    ctx: PluginContext,
  ) {
    this.name = config.name ?? 'fakturownia';
    this.identityColumns = Object.fromEntries(
      Object.entries(config.identity).flatMap(([field, ref]) => (ref ? [[field, ref.column]] : [])),
    );
    this.http = new HttpClient({
      connector: this.name,
      baseUrl: config.apiBase ?? `https://${config.domain}.fakturownia.pl`,
      auth: () => Promise.resolve({ authorization: `Bearer ${apiToken}` }),
      errorCode: (body) => safeCode((body as { code?: unknown } | null | undefined)?.code),
      ...httpOptions(ctx),
    });
  }

  private unexpected(path: string): StonekeepError {
    return new StonekeepError('IO', `${this.name}: GET ${path} returned an unexpected response`);
  }

  private list(
    path: '/clients.json' | '/invoices.json',
    filter: Record<string, string>,
  ): Promise<Rows> {
    const read = async (page: number): Promise<unknown> => {
      const query = { ...filter, per_page: PER_PAGE, page };
      return (await this.http.request({ method: 'GET', path, query })).body;
    };
    return allPages<Row>(
      PER_PAGE,
      read,
      (r) => r.id,
      () => this.unexpected(path),
    );
  }

  /** Categories hold no personal data, so the check of the token reads nobody's record. */
  async verifyCredentials(): Promise<void> {
    const path = '/categories.json';
    const query = { per_page: 1, page: 1 };
    const { body } = await this.http.request({ method: 'GET', path, query });
    if (!Array.isArray(body)) throw this.unexpected(path);
  }

  /** Every account has its own address, so an answer from it names the account. */
  async account(): Promise<ProviderAccount> {
    await this.verifyCredentials();
    return { id: `${this.config.domain}.fakturownia.pl` };
  }

  private async card(id: string): Promise<Partial<Row> | undefined> {
    const r = await this.http.request<Partial<Row> | undefined>({
      method: 'GET',
      path: CLIENT,
      params: { id },
      allowStatus: [404],
    });
    if (r.status === 404) return undefined;
    if (String(r.body?.id) !== id) throw this.unexpected(CLIENT);
    return r.body;
  }

  /** Cards with the number of the shop, and all cards with this number or this address. */
  private async search(identity: SubjectIdentity): Promise<{ byNumber: Rows; all: Rows }> {
    const { externalId } = identity;
    const email = identity.email?.trim().toLowerCase() ?? '';
    const byNumber: Rows = new Map();
    if (externalId)
      for (const [id, c] of await this.list('/clients.json', { external_id: externalId }))
        if (String(c.external_id) === externalId) byNumber.set(id, c);
    const all: Rows = new Map(byNumber);
    for (const form of emailForms(identity.email))
      for (const [id, c] of await this.list('/clients.json', { email: form }))
        if (addressesOf(c).includes(email)) all.set(id, c);
    return { byNumber, all };
  }

  private async find(identity: SubjectIdentity): Promise<Found> {
    const { byNumber, all } = await this.search(identity);
    const named = idList(identity.clientIds);
    if (named.length > 0) {
      const targets: string[] = [];
      for (const id of named) {
        if (!all.has(id)) {
          const card = await this.card(id);
          if (!card) continue;
          // Emptied by an earlier run, so nothing finds it any more. A card with another address is
          // somebody else's, whatever was typed.
          if (addressesOf(card).length > 0)
            throw new StonekeepError(
              'SAFETY',
              `${this.name}: an id in clientIds is not a client with the e-mail or the number of this person`,
            );
        }
        targets.push(id);
      }
      const others = [...all.keys()].filter((id) => !targets.includes(id)).length;
      return { targets, others, undecided: 0, missing: named.length - targets.length };
    }
    const candidates = [...(identity.externalId ? byNumber : all)];
    const email = identity.email?.trim().toLowerCase() ?? '';
    const [first] = candidates;
    if (!first) return { targets: [], others: all.size, undecided: 0, missing: 0 };
    const addresses = addressesOf(first[1]);
    const hers = addresses.length === 0 || email === '' || addresses.join() === email;
    return candidates.length > 1 || !hers
      ? { targets: [], others: 0, undecided: candidates.length, missing: 0 }
      : { targets: [first[0]], others: all.size - 1, undecided: 0, missing: 0 };
  }

  /** The filter is checked: without it the list would hold the invoices of everybody. */
  private async invoices(clientId: string, positions = false): Promise<Rows> {
    const path = '/invoices.json';
    const rows = await this.list(path, {
      client_id: clientId,
      period: 'all',
      ...(positions ? { include_positions: 'true' } : {}),
    });
    for (const r of rows.values())
      if (String(r.client_id) !== clientId) throw this.unexpected(path);
    return rows;
  }

  async precheck(identity: SubjectIdentity): Promise<readonly ProviderBlock[]> {
    const { undecided } = await this.find(identity);
    if (undecided === 0) return [];
    return [
      {
        code: 'several_records',
        messagePl:
          `Nie wiadomo, która karta klienta w Fakturowni należy do tej osoby (pasuje: ${undecided}): ` +
          'jest ich kilka albo karta ma też adres e-mail kogoś innego. Niczego nie zmieniono. ' +
          'Sprawdź je w panelu Fakturowni (Klienci) i podaj numer karty tej osoby: --saas-identity-env ' +
          `${this.name}.clientIds=NAZWA_ZMIENNEJ (kilka oddziel przecinkiem).`,
      },
    ];
  }

  async export(identity: SubjectIdentity): Promise<ProviderCopy> {
    const { targets, others, undecided } = await this.find(identity);
    const records: ProviderCopy['records'] = [];
    for (const id of targets) {
      const card = await this.card(id);
      if (!card) throw this.unexpected(CLIENT);
      records.push({ resource: 'client_card', data: withoutLinks(card) });
      for (const invoice of (await this.invoices(id, true)).values())
        records.push({ resource: 'invoice', data: withoutLinks(invoice) });
    }
    return {
      records,
      undecided,
      missingPl: [
        ...(records.some((r) => r.resource === 'invoice')
          ? ['pliki PDF faktur (pobierz je w panelu Fakturowni)']
          : []),
        'faktury, których nie łączy z tą osobą karta klienta',
        ...(others > 0 ? [`inne karty z tym samym adresem e-mail: ${others}`] : []),
      ],
    };
  }

  async erase(
    identity: SubjectIdentity,
    _mode: string,
    { dryRun }: { dryRun: boolean },
  ): Promise<SaasOutcome> {
    if (!identity.email && !identity.externalId && !identity.clientIds) {
      return {
        status: 'skipped',
        steps: [],
        retained: [],
        coverage: [
          {
            resource: 'client_card',
            state: 'missing_identifier',
            reason: 'identifier_not_available',
            count: null,
          },
        ],
        note: 'brak identyfikatora tej osoby w Fakturowni',
      };
    }
    const found = await this.find(identity);
    const cards: { id: string; invoices: Rows; contact: string[] }[] = [];
    // Everything is read before anything is changed.
    for (const id of found.targets) {
      const card = await this.card(id);
      if (!card) throw this.unexpected(CLIENT);
      const contact = CONTACT_FIELDS.filter((f) => filled(card[f]));
      cards.push({ id, invoices: await this.invoices(id), contact });
    }
    const unused = cards.filter((c) => c.invoices.size === 0);
    const kept = cards.filter((c) => c.invoices.size > 0);
    const toEmpty = kept.filter((c) => c.contact.length > 0);
    let deleted = unused.length;
    let emptied = toEmpty.length;
    let cardsLeft = 0;
    let contactLeft = 0;
    let invoicesDiffer = false;
    // The documentation shows no answer to a change. An error inside a 200 is refused, and what
    // really happened is read back.
    const proves = ({ body }: { body: unknown }): boolean =>
      (body as { code?: unknown } | null | undefined)?.code !== 'error';
    for (const { id } of dryRun ? [] : unused) {
      const r = await this.http.request({
        method: 'DELETE',
        path: CLIENT,
        params: { id },
        allowStatus: [404],
        proves,
      });
      // Both documented ways to see a card have to miss it.
      const gone = !(await this.card(id)) && !(await this.search(identity)).all.has(id);
      if (!gone) cardsLeft++;
      if (!gone || r.status === 404) deleted--;
    }
    for (const { id, invoices, contact } of dryRun ? [] : toEmpty) {
      await this.http.request({
        method: 'PUT',
        path: CLIENT,
        params: { id },
        json: { client: Object.fromEntries(contact.map((f) => [f, ''])) },
        // The same empty values a second time change nothing more.
        idempotent: true,
        proves,
      });
      const after = await this.card(id);
      if (!after || contact.some((f) => filled(after[f]))) {
        contactLeft++;
        emptied--;
      }
      if (markOf(await this.invoices(id)) !== markOf(invoices)) invoicesDiffer = true;
    }

    const unsure = (resource: string, count: number | null): ResourceCoverage => ({
      resource,
      state: 'unknown',
      reason: 'not_measured',
      count,
    });
    const stays = (resource: string, count: number): ResourceCoverage => ({
      resource,
      state: 'retained',
      reason: 'kept_by_rule',
      count,
    });
    const invoiceCount = kept.reduce((n, c) => n + c.invoices.size, 0);
    const coverage: ResourceCoverage[] = [];
    if (found.undecided > 0) coverage.push(open('client_card', 'several_records', found.undecided));
    else {
      if (deleted > 0 || (cardsLeft === 0 && kept.length === 0))
        coverage.push(coverageOfFound('client_card', deleted, dryRun));
      if (cardsLeft > 0) coverage.push(open('client_card', 'still_there', cardsLeft));
      if (kept.length > 0) coverage.push(stays('client_card', kept.length));
      // An address is not proof of who it is. A number the shop gave, or a person named, is.
      if (found.missing > 0 || (!identity.externalId && !identity.clientIds))
        coverage.push({
          resource: 'client_card',
          state: 'unknown',
          reason: 'search_not_conclusive',
          count: null,
        });
      if (emptied > 0 || contactLeft === 0)
        coverage.push(coverageOfFound('client_contact', emptied, dryRun));
      if (contactLeft > 0) coverage.push(open('client_contact', 'still_there', contactLeft));
      coverage.push(
        found.others > 0
          ? open('other_client', 'other_records', found.others)
          : coverageOfFound('other_client', 0, dryRun),
      );
      if (cards.length > 0)
        coverage.push(
          invoicesDiffer
            ? unsure('invoice', null)
            : invoiceCount > 0
              ? stays('invoice', invoiceCount)
              : coverageOfFound('invoice', 0, dryRun),
        );
    }
    coverage.push({
      resource: 'invoice_not_linked',
      state: 'unknown',
      reason: 'not_covered',
      count: null,
      cause: 'out_of_reach',
    });
    const note = invoicesDiffer
      ? 'UWAGA: faktury tej osoby wyglądają inaczej niż przed zmianą; sprawdź je od razu w panelu Fakturowni'
      : found.undecided > 0
        ? 'nie wiadomo, która karta klienta należy do tej osoby; niczego nie zmieniono'
        : cards.length === 0
          ? 'nie ma karty tej osoby w Fakturowni'
          : kept.length > 0
            ? `faktur nie zmieniamy ani nie usuwamy; karta klienta z fakturami też zostaje, ${dryRun ? 'znikną' : 'znikają'} z niej tylko dane kontaktowe`
            : undefined;
    return {
      status: 'succeeded',
      steps: [
        { action: 'delete', resource: 'client_card', count: unused.length },
        { action: 'anonymize', resource: 'client_contact', count: toEmpty.length },
        ...(dryRun
          ? []
          : [
              { action: 'confirm', resource: 'client_card', count: deleted },
              { action: 'confirm', resource: 'client_contact', count: emptied },
            ]),
      ],
      retained:
        kept.length > 0
          ? [
              {
                resource: 'invoice',
                count: invoiceCount,
                reason:
                  'zostaje: art. 112 ustawy o VAT każe przechowywać faktury do przedawnienia podatku; okres zatwierdza osoba odpowiedzialna, np. księgowość z IOD',
              },
              {
                resource: 'client_card',
                count: kept.length,
                reason: 'nazwa i adres na karcie klienta, do której są faktury',
              },
            ]
          : [],
      coverage,
      ...(note !== undefined ? { note } : {}),
    };
  }
}

export const fakturowniaPlugin: SaasPlugin<FakturowniaConfig> = {
  type: 'fakturownia',
  description:
    'Fakturownia (PL): delete a client card without invoices, otherwise empty its contact data; invoices are never changed',
  configSchema: fakturowniaConfigSchema,
  capabilities: fakturowniaCapabilities,
  async create(config, ctx) {
    const token = await ctx.secrets.resolve(config.apiToken);
    return new FakturowniaConnector(config, token.reveal(), ctx);
  },
};
