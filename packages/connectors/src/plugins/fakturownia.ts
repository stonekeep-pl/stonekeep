import { StonekeepError } from '@stonekeep/core';
import { z } from 'zod';
import { fakturowniaCapabilities } from '../capabilities/fakturownia.js';
import { coverageOfFound, type ResourceCoverage } from '../coverage.js';
import { HttpClient, safeCode } from '../http.js';
import { secretRefSchema } from '../secrets.js';
import {
  baseEntrySchema,
  columnsOf,
  identityColumnSchema,
  personColumns,
  type PluginContext,
  type ProviderAccount,
  type ProviderBlock,
  type ProviderCopy,
  type RecordHistory,
  type SaasConnector,
  type SaasOutcome,
  type SaasPlugin,
  type SubjectIdentity,
} from '../types.js';
import {
  ALL_HERS,
  allPages,
  askWhose,
  basisOf,
  decidedPl,
  emailForms,
  fullName,
  httpOptions,
  idList,
  LETTERS_PL,
  open,
  restOf,
  whose,
  whyPl,
  type Candidate,
  type Whose,
  beyond,
  everyPlace,
  without,
  withoutRecord,
} from './shared.js';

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
 *
 * Seen on a trial account on 2026-12-27, by the contract check and not by this class: the search by
 * e-mail took the whole address, a deletion answered 200 and the card answered 404 afterwards. With
 * proformas only (no VAT invoice, no KSeF, no e-mail): the list of a client held her invoices alone,
 * no filter found one by the buyer's address, emptying a card left its proforma as it was, and a
 * proforma stayed, with the buyer on it, after its client was deleted.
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
        ...personColumns,
      })
      .strict()
      .refine((i) => i.externalId ?? i.email, 'map externalId or email'),
    apiBase: z.string().url().optional(),
  })
  .strict();

export type FakturowniaConfig = z.output<typeof fakturowniaConfigSchema>;

type Row = Record<string, unknown> & { id: number | string };
type Rows = Map<string, Partial<Row>>;

interface Found extends Omit<Whose, 'hers' | 'missing'> {
  targets: string[];
  /** Named by a person and not there. */
  missing: number;
}

interface HerCard {
  id: string;
  invoices: Rows;
  /** Contact fields that are not empty. */
  contact: string[];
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

/** What a result says about a client card and what hangs on it. */
const ON_A_CARD = ['client_card', 'client_contact', 'other_client', 'invoice'] as const;
/**
 * Where her data may stand and the program cannot look: invoices that name her without a client
 * card, and expenses and warehouse documents.
 */
const STAYING = ['invoice_not_linked', 'cost_invoice'] as const;

class FakturowniaConnector implements SaasConnector {
  readonly type = 'fakturownia';
  readonly name: string;
  readonly identityColumns: Readonly<Record<string, string>>;
  readonly compareColumns: Readonly<Record<string, string>>;
  private readonly http: HttpClient;

  constructor(
    private readonly config: FakturowniaConfig,
    apiToken: string,
    ctx: PluginContext,
  ) {
    this.name = config.name ?? 'fakturownia';
    ({ identityColumns: this.identityColumns, compareColumns: this.compareColumns } = columnsOf(
      config.identity,
    ));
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
    // The number is read on the card itself too. On a real account (2026-12-27) the search by the
    // number did not bring cards that were there, and a card that the search by the address brings
    // and that carries her number is her card by the same evidence.
    if (externalId)
      for (const [id, c] of all) if (String(c.external_id) === externalId) byNumber.set(id, c);
    return { byNumber, all };
  }

  private async find(identity: SubjectIdentity, known?: RecordHistory): Promise<Found> {
    const { byNumber, all } = await this.search(identity);
    const named = idList(identity.clientIds);
    const notHers = idList(identity.notClientIds);
    const candidates = (rows: Rows): Candidate[] =>
      [...rows].map(([id, c]) => ({
        id,
        name: [c.name, fullName(c.first_name, c.last_name)],
        phones: [c.phone, c.mobile_phone],
      }));
    const everyCard = named.includes(ALL_HERS);
    if (named.length > 0 && !everyCard) {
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
      const { others, decided, differing } = whose(
        candidates(all),
        identity,
        { hers: targets.length > 0 ? targets : named, others: notHers },
        known,
      );
      return {
        ...{ targets, others, decided, undecided: 0, by: 'named', differing },
        missing: named.length - targets.length,
      };
    }
    const email = identity.email?.trim().toLowerCase() ?? '';
    const onlyHers = (c: Partial<Row>): boolean => {
      const addresses = addressesOf(c);
      return addresses.length === 0 || email === '' || addresses.join() === email;
    };
    if (!identity.externalId) {
      const said = { hers: named, others: notHers };
      const found = whose(candidates(all), identity, said, known);
      // A card that also has the address of somebody else is a card of two people.
      const mixed = [...all.values()].some((c) => !onlyHers(c));
      return mixed && found.hers.length > 0
        ? { ...found, targets: [], undecided: found.hers.length, why: 'several', missing: 0 }
        : { ...found, targets: found.hers, missing: 0 };
    }
    // The shop itself wrote its number of her into this card.
    const [first] = byNumber;
    const rest = [...all.keys()].filter((id) => id !== first?.[0]);
    if (first && notHers.includes(first[0])) known?.saw(first[0], 'other');
    for (const id of rest) known?.saw(id, notHers.includes(id) ? 'other' : 'open');
    const decided = rest.filter((id) => notHers.includes(id) || known?.isOther(id) === true).length;
    const none = { targets: [], decided, undecided: 0, missing: 0 };
    if (!first) return { ...none, others: rest.length - decided };
    const doubtful =
      byNumber.size > 1 ||
      !onlyHers(first[1]) ||
      notHers.includes(first[0]) ||
      known?.isOther(first[0]) === true;
    return doubtful
      ? { ...none, others: 0, undecided: byNumber.size, why: 'several' }
      : { ...none, targets: [first[0]], by: 'linked', others: rest.length - decided };
  }

  /** Her cards with everything that decides what happens to them. Reads only. */
  private async look(
    identity: SubjectIdentity,
    known?: RecordHistory,
  ): Promise<{ found: Found; cards: HerCard[] }> {
    const found = await this.find(identity, known);
    const cards: HerCard[] = [];
    for (const id of found.targets) {
      const card = await this.card(id);
      if (!card) throw this.unexpected(CLIENT);
      const contact = CONTACT_FIELDS.filter((f) => filled(card[f]));
      cards.push({ id, invoices: await this.invoices(id), contact });
    }
    for (const c of cards)
      if (c.invoices.size === 0) known?.picks(c.id, basisOf(found, c.id), 'delete');
      else if (c.contact.length > 0) known?.picks(c.id, basisOf(found, c.id), 'anonymize');
    return { found, cards };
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

  async precheck(
    identity: SubjectIdentity,
    known?: RecordHistory,
  ): Promise<readonly ProviderBlock[]> {
    const { targets, ...found } = (await this.look(identity, known)).found;
    return askWhose(
      { ...found, hers: targets },
      {
        service: 'Fakturownia',
        record: 'karta klienta',
        look: 'Klienci',
        connector: this.name,
        field: 'clientIds',
      },
    );
  }

  async export(identity: SubjectIdentity, known?: RecordHistory): Promise<ProviderCopy> {
    const { targets, others, undecided } = await this.find(identity, known);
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
    { dryRun, known }: { dryRun: boolean; known?: RecordHistory },
  ): Promise<SaasOutcome> {
    if (!identity.email && !identity.externalId && !identity.clientIds) {
      return {
        status: 'skipped',
        steps: [],
        retained: [],
        coverage: [...ON_A_CARD.map(without('no_identifier', dryRun)), ...STAYING.map(beyond)],
        note: 'brak identyfikatora tej osoby w Fakturowni',
      };
    }
    // Everything is read before anything is changed.
    const { found, cards } = await this.look(identity, known);
    const unused = cards.filter((c) => c.invoices.size === 0);
    const kept = cards.filter((c) => c.invoices.size > 0);
    const toEmpty = kept.filter((c) => c.contact.length > 0);
    let deleted = unused.length;
    let emptied = toEmpty.length;
    let cardsLeft = 0;
    /** Deleted as far as anybody can tell, with an answer that proves nothing. */
    let cardsUnsure = 0;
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
      // Both documented ways to see a card have to miss it. The documentation shows no body for
      // the 404 of a card, so a 404 counts only as an answer of the API (JSON): a page of a proxy,
      // or nothing at all, is no proof that the card is gone. Neither is a 404 to the deletion
      // itself, of a card that was listed a moment ago.
      const back = await this.http.request({
        method: 'GET',
        path: CLIENT,
        params: { id },
        allowStatus: [404],
      });
      const listed = (await this.search(identity)).all.has(id);
      const told = typeof back.body === 'object' && back.body !== null;
      if (back.status === 404 && !listed && (!told || r.status === 404)) {
        cardsUnsure++;
        deleted--;
        continue;
      }
      const gone = back.status === 404 && !listed;
      if (!gone) cardsLeft++;
      if (!gone) deleted--;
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
    if (found.undecided > 0)
      coverage.push(
        open(
          'client_card',
          found.undecided > 1 || found.why === 'several'
            ? 'several_records'
            : 'owner_not_confirmed',
          found.undecided,
        ),
      );
    else {
      const byNumber = identity.externalId !== undefined || identity.clientIds !== undefined;
      // "No such card" is said only of a card asked for by its own id in Fakturownia: that call is
      // documented to answer 404. The search by the number of the shop is a filter of a list, and
      // on a real account (2026-12-27) it missed cards that were there, so an empty answer of it
      // is not proof.
      const askedById = identity.clientIds !== undefined;
      if (
        deleted > 0 ||
        (cardsLeft === 0 &&
          cardsUnsure === 0 &&
          kept.length === 0 &&
          (cards.length > 0 || askedById))
      )
        coverage.push(coverageOfFound('client_card', deleted, dryRun));
      if (cardsLeft > 0) coverage.push(open('client_card', 'still_there', cardsLeft));
      if (cardsUnsure > 0) coverage.push(unsure('client_card', cardsUnsure));
      if (kept.length > 0) coverage.push(stays('client_card', kept.length));
      // An address is not proof of who it is. A number the shop gave, or a person named, is.
      if (
        found.missing > 0 ||
        (!identity.clientIds && (!identity.externalId || cards.length === 0))
      )
        coverage.push({
          resource: 'client_card',
          state: 'unknown',
          reason: 'search_not_conclusive',
          count: null,
        });
      // Without a card the rows below say what the search for the card allows to say.
      if (cards.length > 0 && (emptied > 0 || contactLeft === 0))
        coverage.push(coverageOfFound('client_contact', emptied, dryRun));
      if (contactLeft > 0) coverage.push(open('client_contact', 'still_there', contactLeft));
      if (cards.length > 0 || byNumber || found.others + found.decided > 0)
        for (const one of restOf('other_client', found, dryRun, false)) coverage.push(one);
      if (cards.length > 0)
        coverage.push(
          invoicesDiffer
            ? unsure('invoice', null)
            : invoiceCount > 0
              ? stays('invoice', invoiceCount)
              : coverageOfFound('invoice', 0, dryRun),
        );
    }
    // What hangs on a card: nothing of it without a card, and an open question while nobody knows
    // which card is hers.
    const noCard =
      found.undecided > 0
        ? without(
            'undecided',
            dryRun,
            found.undecided > 1 || found.why === 'several'
              ? 'several_records'
              : 'owner_not_confirmed',
          )
        : withoutRecord(coverage, 'client_card', dryRun);
    const whole = everyPlace(coverage, [...ON_A_CARD.map(noCard), ...STAYING.map(beyond)]);
    const note = invoicesDiffer
      ? 'UWAGA: faktury tej osoby wyglądają inaczej niż przed zmianą; sprawdź je od razu w panelu Fakturowni'
      : found.undecided > 0
        ? `nie wiadomo, która karta klienta należy do tej osoby${whyPl(found)}; niczego nie zmieniono${decidedPl(found.decided)}`
        : cards.length === 0
          ? `nie znaleziono karty tej osoby w Fakturowni${
              identity.externalId !== undefined && found.others > 0
                ? ` pod numerem ze sklepu, ale są karty z jej adresem e-mail (${found.others}), których nie ruszono: sprawdź je w panelu`
                : identity.externalId !== undefined
                  ? ' pod numerem ze sklepu; to wyszukiwanie nie dowodzi, że karty nie ma'
                  : ''
            }; ${LETTERS_PL}${decidedPl(found.decided)}`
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
                  'zostaje: przepisy podatkowe każą przechowywać faktury (art. 112, 112a i 112aa ustawy o VAT); okres zatwierdza administrator danych, np. po konsultacji z księgowością',
              },
              {
                resource: 'client_card',
                count: kept.length,
                reason: 'nazwa i adres na karcie klienta, do której są faktury',
              },
            ]
          : [],
      coverage: whole,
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
