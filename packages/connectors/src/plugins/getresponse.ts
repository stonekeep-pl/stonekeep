import { StonekeepError } from '@stonekeep/core';
import { z } from 'zod';
import { getresponseCapabilities } from '../capabilities/getresponse.js';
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
  allPages,
  askWhose,
  basisOf,
  decidedPl,
  emailForms,
  httpOptions,
  idList,
  LETTERS_PL,
  notConclusive,
  open,
  restOf,
  whose,
  whyPl,
  type Whose,
  beyond,
  everyPlace,
  without,
} from './shared.js';

/**
 * GetResponse connector (API v3, https://apireference.getresponse.com/, read 2026-12-26).
 *
 * A contact is one address on one list ("campaign"), so one person can have several contacts. Erasure
 * = `DELETE /contacts/{contactId}` (204) for each of them, then `GET /contacts/{contactId}`, which
 * knows only "active (non-deleted)" contacts and must answer 404 with the code 1013.
 *
 * One address can belong to several people, so it never decides alone (`whose`): the name has to fit,
 * or a person names the contacts (`contactIds`, and `notContactIds` for those of somebody else).
 *
 * The description of the API, as far as it could be read on 2026-12-26 (the group of contacts in
 * full), has a search only inside one list: `GET /campaigns/{campaignId}/contacts`. It has no search
 * over the whole account and no flag for an exact address, so each configured list is searched, the
 * addresses are compared here, and the other lists of the account stay a question for a person.
 *
 * A removed contact can be restored for 60 days: the provider keeps it on the list of inactive ones
 * (https://www.getresponse.com/help/how-do-i-remove-a-list-of-contacts.html, read 2026-12-19). The
 * API shows no such contact, so this stays a decision of a person.
 */
export const getresponseConfigSchema = z
  .object({
    type: z.literal('getresponse'),
    ...baseEntrySchema,
    apiKey: secretRefSchema,
    /** Lists ("campaigns") the run may change. */
    campaignIds: z.array(z.string().regex(/^[A-Za-z0-9]{1,20}$/)).min(1),
    identity: z.object({ email: identityColumnSchema, ...personColumns }).strict(),
    apiBase: z.string().url().optional(),
  })
  .strict();

export type GetresponseConfig = z.output<typeof getresponseConfigSchema>;

interface Contact {
  contactId: string;
  email: string;
  name: string | null;
  campaign: { campaignId?: string };
}

type Found = Whose & { targets: string[]; unknownList: boolean };

const PER_PAGE = 100;
const CONTACT = '/v3/contacts/{id}';
const LIST = '/v3/campaigns/{list}';
const LIST_CONTACTS = '/v3/campaigns/{list}/contacts';
const codeOf = (body: unknown): unknown => (body as { code?: unknown } | null | undefined)?.code;

/**
 * Where GetResponse may keep data of hers and the program cannot look: the lists that are not in
 * the config, the trace of a deleted contact (up to 60 days), her opens, clicks and consents, and
 * the carts and orders of a connected shop.
 */
const STAYING = ['other_list', 'inactive_contact', 'contact_activity', 'shop_customer'] as const;

class GetresponseConnector implements SaasConnector {
  readonly type = 'getresponse';
  readonly name: string;
  readonly identityColumns: Readonly<Record<string, string>>;
  readonly compareColumns: Readonly<Record<string, string>>;
  private readonly http: HttpClient;

  constructor(
    private readonly config: GetresponseConfig,
    apiKey: string,
    ctx: PluginContext,
  ) {
    this.name = config.name ?? 'getresponse';
    ({ identityColumns: this.identityColumns, compareColumns: this.compareColumns } = columnsOf(
      config.identity,
    ));
    this.http = new HttpClient({
      connector: this.name,
      baseUrl: config.apiBase ?? 'https://api.getresponse.com',
      auth: () => Promise.resolve({ 'x-auth-token': `api-key ${apiKey}` }),
      errorCode: (body) => {
        const code = codeOf(body);
        return safeCode(typeof code === 'number' ? String(code) : code);
      },
      ...httpOptions(ctx),
    });
  }

  private unexpected(path: string): StonekeepError {
    return new StonekeepError('IO', `${this.name}: GET ${path} returned an unexpected response`);
  }

  /** Whether the account of this key has the list. Only the documented answer for a missing one counts. */
  private async hasList(list: string): Promise<boolean> {
    const r = await this.http.request<{ campaignId?: unknown } | undefined>({
      method: 'GET',
      path: LIST,
      params: { list },
      query: { fields: 'campaignId' },
      allowStatus: [404],
    });
    if (r.status === 404 && codeOf(r.body) === 1013) return false;
    if (r.status === 200 && r.body?.campaignId === list) return true;
    throw this.unexpected(LIST);
  }

  /** A list holds no person, so the check of the key reads nobody's record. */
  async verifyCredentials(): Promise<void> {
    const [first = ''] = this.config.campaignIds;
    if (!(await this.hasList(first)))
      throw new StonekeepError(
        'CONFIG',
        `${this.name}: the first list in campaignIds is not a list of this account (nie ma takiej listy na tym koncie)`,
      );
  }

  /**
   * The answer could also hold the name and the address of the owner, so two fields are asked. This
   * call was not in the part of the description that could be read on 2026-12-26; when the service
   * does not know it, the account stays unconfirmed and nothing closes a request by itself.
   */
  async account(): Promise<ProviderAccount> {
    const path = '/v3/accounts';
    const { body } = await this.http.request<
      { accountId?: unknown; companyName?: unknown } | undefined
    >({ method: 'GET', path, query: { fields: 'accountId,companyName' } });
    const id = body?.accountId;
    if (typeof id !== 'string' || !/^[A-Za-z0-9]{1,64}$/.test(id)) throw this.unexpected(path);
    const name = body?.companyName;
    return { id, ...(typeof name === 'string' && name !== '' ? { name } : {}) };
  }

  private async find(identity: SubjectIdentity, known?: RecordHistory): Promise<Found> {
    const path = LIST_CONTACTS;
    const wanted = identity.email?.trim().toLowerCase();
    const contacts = new Map<string, Partial<Contact>>();
    let unknownList = false;
    for (const list of identity.email ? this.config.campaignIds : []) {
      // "No contact" on a list that the account does not have would look like "she is not there".
      if (!(await this.hasList(list))) {
        unknownList = true;
        continue;
      }
      for (const email of emailForms(identity.email)) {
        const read = async (page: number): Promise<unknown> => {
          // The documentation does not say how the address is compared, so the rows are compared below.
          const query = {
            'query[email]': email,
            fields: 'email,name,campaign',
            perPage: PER_PAGE,
            page,
          };
          return (await this.http.request({ method: 'GET', path, params: { list }, query })).body;
        };
        const rows = await allPages<Contact>(
          PER_PAGE,
          read,
          (c) => c.contactId,
          () => this.unexpected(path),
        );
        for (const [id, c] of rows) {
          if (typeof c.email !== 'string') throw this.unexpected(path);
          // A row that names another list than the one asked for is not what was asked.
          const of = c.campaign?.campaignId;
          if (of !== undefined && of !== list) throw this.unexpected(path);
          if (c.email.trim().toLowerCase() === wanted)
            contacts.set(id, { ...c, campaign: { campaignId: list } });
        }
      }
    }
    const all = [...contacts];
    const named = idList(identity.contactIds);
    const said = { hers: named, others: idList(identity.notContactIds) };
    const found = whose(
      all.map(([id, c]) => ({ id, name: [c.name] })),
      identity,
      said,
      known,
    );
    // Only contacts of the configured lists were read, so an id that is not found changes nobody.
    const targets = found.hers;
    for (const id of targets) known?.picks(id, basisOf(found, id), 'delete');
    return { ...found, targets, unknownList };
  }

  async precheck(
    identity: SubjectIdentity,
    known?: RecordHistory,
  ): Promise<readonly ProviderBlock[]> {
    return askWhose(await this.find(identity, known), {
      service: 'GetResponse',
      record: 'kontakt',
      look: 'Kontakty, Szukaj',
      connector: this.name,
      field: 'contactIds',
    });
  }

  /** The contact, or undefined. A wrong path is a 404 as well, so only the documented code counts. */
  private async contact(id: string): Promise<Partial<Contact> | undefined> {
    const r = await this.http.request<Partial<Contact> | undefined>({
      method: 'GET',
      path: CONTACT,
      params: { id },
      allowStatus: [404],
    });
    if (r.status === 404 && codeOf(r.body) === 1013) return undefined;
    if (r.status === 200 && r.body?.contactId === id) return r.body;
    throw this.unexpected(CONTACT);
  }

  async export(identity: SubjectIdentity, known?: RecordHistory): Promise<ProviderCopy> {
    const { targets, others, undecided, unknownList } = await this.find(identity, known);
    if (unknownList) throw this.unexpected(LIST);
    const records: ProviderCopy['records'] = [];
    for (const id of targets) {
      const data = await this.contact(id);
      if (!data) throw this.unexpected(CONTACT);
      records.push({ resource: 'contact', data });
    }
    return {
      records,
      undecided,
      missingPl: [
        ...(targets.length > 0
          ? ['historia otwarć i kliknięć oraz treść zgód (panel GetResponse, karta kontaktu)']
          : []),
        ...(others > 0 ? [`kontakty z tym adresem, których nie wskazano: ${others}`] : []),
        'kontakty z tym adresem na listach, których nie ma w konfiguracji (campaignIds): API nie pozwala ich wyszukać',
      ],
    };
  }

  async erase(
    identity: SubjectIdentity,
    _mode: string,
    { dryRun, known }: { dryRun: boolean; known?: RecordHistory },
  ): Promise<SaasOutcome> {
    if (!identity.email) {
      return {
        status: 'skipped',
        steps: [],
        retained: [],
        coverage: [
          ...['contact', 'other_contact'].map(without('no_identifier', dryRun)),
          ...STAYING.map(beyond),
        ],
        note: 'brak adresu e-mail tej osoby',
      };
    }
    const found = await this.find(identity, known);
    const { targets, undecided } = found;
    let confirmed = targets.length;
    let stillThere = 0;
    for (const id of dryRun ? [] : targets) {
      const r = await this.http.request({
        method: 'DELETE',
        path: CONTACT,
        params: { id },
        allowStatus: [404],
        proves: ({ status }) => status === 204,
      });
      // A 404 can be the answer to a repeated call whose first answer was lost. Reading back tells.
      const gone = (await this.contact(id)) === undefined;
      if (!gone) stillThere++;
      if (!gone || r.status === 404) confirmed--;
    }
    const coverage: ResourceCoverage[] = [];
    if (undecided > 0)
      coverage.push(
        open('contact', undecided > 1 ? 'several_records' : 'owner_not_confirmed', undecided),
      );
    else {
      if (targets.length === 0) coverage.push(notConclusive('contact'));
      else if (confirmed > 0 || stillThere === 0)
        coverage.push(coverageOfFound('contact', confirmed, dryRun));
      if (stillThere > 0) coverage.push(open('contact', 'still_there', stillThere));
      if (targets.length > 0 || found.others + found.decided > 0)
        for (const one of restOf('other_contact', found, dryRun, false)) coverage.push(one);
    }
    // A list from the config that this account does not have: nothing was read there.
    if (found.unknownList)
      coverage.push({ resource: 'contact', state: 'unknown', reason: 'not_measured', count: null });
    // Other contacts are an open question only where one was found; the row of the contact itself
    // says how sure the search was.
    const rest = everyPlace(coverage, [
      undecided > 0
        ? open('other_contact', undecided > 1 ? 'several_records' : 'owner_not_confirmed')
        : notConclusive('other_contact'),
      ...STAYING.map(beyond),
    ]);
    return {
      status: 'succeeded',
      steps: [
        { action: 'delete', resource: 'contact', count: targets.length },
        ...(dryRun ? [] : [{ action: 'confirm', resource: 'contact', count: confirmed }]),
      ],
      retained: [
        {
          resource: 'inactive_contact',
          count: 0,
          countKnown: false,
          reason:
            'GetResponse trzyma usunięty kontakt jeszcze do 60 dni; szybciej usunie go tylko obsługa GetResponse',
        },
      ],
      coverage: rest,
      ...(undecided > 0
        ? {
            note: `nie wiadomo, czy kontakt z tym adresem należy do tej osoby${whyPl(found)}; żadnego nie usunięto${decidedPl(found.decided)}`,
          }
        : targets.length === 0
          ? {
              note: `nie znaleziono tej osoby na wpisanych listach GetResponse; innych list konta nie przeszukano; ${LETTERS_PL}${decidedPl(found.decided)}`,
            }
          : found.decided > 0
            ? { note: `usunięto tylko kontakt tej osoby${decidedPl(found.decided)}` }
            : {}),
    };
  }
}

export const getresponsePlugin: SaasPlugin<GetresponseConfig> = {
  type: 'getresponse',
  description: 'GetResponse (PL): delete the contact from the configured lists and read back',
  configSchema: getresponseConfigSchema,
  capabilities: getresponseCapabilities,
  async create(config, ctx) {
    const key = await ctx.secrets.resolve(config.apiKey);
    return new GetresponseConnector(config, key.reveal(), ctx);
  },
};
