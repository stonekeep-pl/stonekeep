import { StonekeepError } from '@stonekeep/core';
import { z } from 'zod';
import { getresponseCapabilities } from '../capabilities/getresponse.js';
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
 * GetResponse connector (API v3, https://apireference.getresponse.com/, read 2026-12-19).
 *
 * A contact is one address on one list ("campaign"), so one person can have several contacts. Erasure
 * = `DELETE /contacts/{contactId}` (204) for each of them, then `GET /contacts/{contactId}`, which
 * knows only "active (non-deleted)" contacts and must answer 404 with the code 1013.
 *
 * Contacts with one address and different names are a shared address or a mistake. Nobody guesses:
 * the run stops and a person names the contacts (`contactIds`). Contacts on lists outside the config
 * are named and left alone.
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
    identity: z.object({ email: identityColumnSchema }).strict(),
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

interface Found {
  targets: string[];
  others: number;
  undecided: number;
}

const PER_PAGE = 100;
const CONTACT = '/v3/contacts/{id}';
const codeOf = (body: unknown): unknown => (body as { code?: unknown } | null | undefined)?.code;

class GetresponseConnector implements SaasConnector {
  readonly type = 'getresponse';
  readonly name: string;
  readonly identityColumns: Readonly<Record<string, string>>;
  private readonly http: HttpClient;

  constructor(
    private readonly config: GetresponseConfig,
    apiKey: string,
    ctx: PluginContext,
  ) {
    this.name = config.name ?? 'getresponse';
    this.identityColumns = { email: config.identity.email.column };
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

  async verifyCredentials(): Promise<void> {
    await this.account();
  }

  /** The answer could also hold the name and the address of the owner, so two fields are asked. */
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

  private async find(identity: SubjectIdentity): Promise<Found> {
    const path = '/v3/contacts';
    const wanted = identity.email?.trim().toLowerCase();
    const contacts = new Map<string, Partial<Contact>>();
    for (const email of emailForms(identity.email)) {
      const read = async (page: number): Promise<unknown> => {
        const query = {
          'query[email]': email,
          // Without it the search is a "like" and also brings other people.
          additionalFlags: 'exactMatch',
          fields: 'email,name,campaign',
          perPage: PER_PAGE,
          page,
        };
        return (await this.http.request({ method: 'GET', path, query })).body;
      };
      const rows = await allPages<Contact>(
        PER_PAGE,
        read,
        (c) => c.contactId,
        () => this.unexpected(path),
      );
      for (const [id, c] of rows) {
        if (typeof c.email !== 'string') throw this.unexpected(path);
        if (c.email.trim().toLowerCase() === wanted) contacts.set(id, c);
      }
    }
    const all = [...contacts];
    const chosen = (pick: (id: string, c: Partial<Contact>) => boolean): Found => {
      const targets = all.filter(([id, c]) => pick(id, c)).map(([id]) => id);
      return { targets, others: all.length - targets.length, undecided: 0 };
    };
    const named = idList(identity.contactIds);
    // An id that is not found changes nobody, and what was found instead stays open.
    if (named.length > 0) return chosen((id) => named.includes(id));

    const listOf = (c: Partial<Contact>): string => c.campaign?.campaignId ?? '';
    const names = all.map(([, c]) => c.name?.trim().toLowerCase() ?? '').filter((n) => n !== '');
    const lists = new Set(all.map(([, c]) => listOf(c)));
    if (new Set(names).size > 1 || lists.size < all.length)
      return { targets: [], others: 0, undecided: all.length };
    return chosen((_, c) => this.config.campaignIds.includes(listOf(c)));
  }

  async precheck(identity: SubjectIdentity): Promise<readonly ProviderBlock[]> {
    const { undecided } = await this.find(identity);
    if (undecided === 0) return [];
    return [
      {
        code: 'several_records',
        messagePl:
          `Ten adres e-mail ma w GetResponse kilka kontaktów (${undecided}) z różnymi imionami albo na tej samej liście. ` +
          'Może go używać kilka osób, więc żadnego nie usunięto. Sprawdź je w panelu GetResponse ' +
          '(Kontakty, Szukaj) i podaj numery kontaktów tej osoby: --saas-identity-env ' +
          `${this.name}.contactIds=NAZWA_ZMIENNEJ (kilka oddziel przecinkiem).`,
      },
    ];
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

  async export(identity: SubjectIdentity): Promise<ProviderCopy> {
    const { targets, others, undecided } = await this.find(identity);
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
      ],
    };
  }

  async erase(
    identity: SubjectIdentity,
    _mode: string,
    { dryRun }: { dryRun: boolean },
  ): Promise<SaasOutcome> {
    if (!identity.email) {
      return {
        status: 'skipped',
        steps: [],
        retained: [],
        coverage: [
          {
            resource: 'contact',
            state: 'missing_identifier',
            reason: 'identifier_not_available',
            count: null,
          },
        ],
        note: 'brak adresu e-mail tej osoby',
      };
    }
    const { targets, others, undecided } = await this.find(identity);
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
    if (undecided > 0) coverage.push(open('contact', 'several_records', undecided));
    else {
      if (confirmed > 0 || stillThere === 0)
        coverage.push(coverageOfFound('contact', confirmed, dryRun));
      if (stillThere > 0)
        coverage.push({
          resource: 'contact',
          state: 'unknown',
          reason: 'not_measured',
          count: stillThere,
        });
      coverage.push(
        others > 0
          ? open('other_contact', 'other_records', others)
          : coverageOfFound('other_contact', 0, dryRun),
      );
    }
    coverage.push({
      resource: 'inactive_contact',
      state: 'unknown',
      reason: 'not_covered',
      count: null,
      cause: 'out_of_reach',
    });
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
      coverage,
      ...(undecided > 0
        ? { note: 'ten adres ma kilka kontaktów i nie wiadomo, czyje są; żadnego nie usunięto' }
        : targets.length === 0
          ? { note: 'nie ma tej osoby na wpisanych listach GetResponse' }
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
