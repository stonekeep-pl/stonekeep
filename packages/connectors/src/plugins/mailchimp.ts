import { createHash } from 'node:crypto';
import { StonekeepError } from '@stonekeep/core';
import { z } from 'zod';
import { mailchimpCapabilities } from '../capabilities/mailchimp.js';
import { coverageOfFound, type ResourceCoverage } from '../coverage.js';
import { HttpClient, safeCode } from '../http.js';
import { secretRefSchema } from '../secrets.js';
import {
  baseEntrySchema,
  columnsOf,
  identityColumnSchema,
  nameColumns,
  type PluginContext,
  type ProviderAccount,
  type ProviderBlock,
  type RecordHistory,
  type SaasConnector,
  type SaasOutcome,
  type SaasPlugin,
  type SubjectIdentity,
} from '../types.js';
import {
  askWhose,
  basisOf,
  decidedPl,
  fullName,
  idList,
  open,
  restOf,
  saysError,
  unlessForbidden,
  whose,
  whyPl,
  type Candidate,
  type Whose,
  beyond,
  everyPlace,
  without,
} from './shared.js';

/**
 * Mailchimp connector (Marketing API 3.0, https://mailchimp.com/developer/marketing/api/).
 *
 * Erasure = permanently delete the subscriber from every configured audience
 * (`POST /lists/{list}/members/{md5(email)}/actions/delete-permanent`). A permanently
 * deleted address cannot be imported again.
 *
 * The member id is the MD5 of the lower-case address, so the lookup is exact. A 404 means "no such
 * id or wrong path" (https://mailchimp.com/developer/marketing/docs/errors/, checked 2026-12-15),
 * so a wrong audience id looks the same as a missing subscriber and is checked separately.
 *
 * The other audiences of the account are read (`GET /lists`, at most 1000 per page,
 * https://mailchimp.com/developer/marketing/api/lists/list, checked 2026-12-17). A subscriber found
 * there is named and left alone, because the config does not say that this audience may be changed.
 */
export const mailchimpConfigSchema = z
  .object({
    type: z.literal('mailchimp'),
    ...baseEntrySchema,
    /** Secret reference for the API key (`<key>-<dc>`, e.g. `abc…-us21`). */
    apiKey: secretRefSchema,
    /** Audience (list) ids to clean. */
    listIds: z.array(z.string().regex(/^[A-Za-z0-9]{6,20}$/)).min(1),
    identity: z.object({ email: identityColumnSchema, ...nameColumns }).strict(),
  })
  .strict();

export type MailchimpConfig = z.output<typeof mailchimpConfigSchema>;

const LISTS_PER_PAGE = 1000;
/**
 * The documentation read on 2026-12-26 gives one address, https://api.mailchimp.com/3.0/, and says nothing
 * about a data centre in the key. Keys that end with one (`…-us21`) exist, and for them the address of
 * that data centre is kept. A wrong address answers with an error, never with "nobody found".
 */
const KEY_FORMAT = /^[0-9a-f]{20,40}(?:-([a-z]{2}\d{1,2}))?$/;
const DOCUMENTED_HOST = 'https://api.mailchimp.com';

/** The id of a subscriber at Mailchimp. Not a protection of anything. */
const md5 = (email: string): string => createHash('md5').update(email).digest('hex');

function mailchimpErrorCode(body: unknown): string | undefined {
  if (typeof body !== 'object' || body === null) return undefined;
  const b = body as { title?: unknown; status?: unknown };
  // Titles are short machine-ish strings ("Resource Not Found"); keep only code-like values.
  return safeCode(typeof b.title === 'string' ? b.title.replace(/\s+/g, '_') : b.status);
}

/**
 * Where Mailchimp may keep data of hers and the program does not look: archived contacts, the
 * reports of campaigns, and the customers and orders of a connected shop.
 */
const STAYING = ['archived_contact', 'campaign_report', 'ecommerce_customer'] as const;

class MailchimpConnector implements SaasConnector {
  readonly type = 'mailchimp';
  readonly name: string;
  readonly identityColumns: Readonly<Record<string, string>>;
  readonly compareColumns: Readonly<Record<string, string>>;
  private readonly http: HttpClient;

  constructor(
    private readonly config: MailchimpConfig,
    apiKey: string,
    dc: string | undefined,
    ctx: PluginContext,
  ) {
    this.name = config.name ?? 'mailchimp';
    ({ identityColumns: this.identityColumns, compareColumns: this.compareColumns } = columnsOf(
      config.identity,
    ));
    const basic = Buffer.from(`stonekeep:${apiKey}`).toString('base64');
    this.http = new HttpClient({
      connector: this.name,
      baseUrl: dc === undefined ? DOCUMENTED_HOST : `https://${dc}.api.mailchimp.com`,
      auth: () => Promise.resolve({ authorization: `Basic ${basic}` }),
      errorCode: mailchimpErrorCode,
      ...(ctx.logger ? { logger: ctx.logger } : {}),
      ...(ctx.http?.retry ? { retry: ctx.http.retry } : {}),
      ...(ctx.http?.sleep ? { sleep: ctx.http.sleep } : {}),
      ...(ctx.http?.random ? { random: ctx.http.random } : {}),
      ...(ctx.http?.timeoutMs !== undefined ? { timeoutMs: ctx.http.timeoutMs } : {}),
    });
  }

  async verifyCredentials(): Promise<void> {
    await this.http.request({ method: 'GET', path: '/3.0/ping' });
  }

  /** The answer could also hold the name and the e-mail of the owner, so only two fields are asked. */
  async account(): Promise<ProviderAccount> {
    const { body } = await this.http.request<
      { account_id?: unknown; account_name?: unknown } | undefined
    >({ method: 'GET', path: '/3.0/', query: { fields: 'account_id,account_name' } });
    const id = body?.account_id;
    if (typeof id !== 'string' || !/^[A-Za-z0-9]{1,64}$/.test(id))
      throw new StonekeepError('IO', `${this.name}: GET /3.0/ returned no account`);
    const name = body?.account_name;
    return { id, ...(typeof name === 'string' && name !== '' ? { name } : {}) };
  }

  /** Whether the audience has this subscriber. */
  private async hasMember(list: string, hash: string): Promise<boolean> {
    return (await this.member(list, hash)) !== undefined;
  }

  /** The subscriber with this address. The fields of the name are the ones every new audience has. */
  private async member(list: string, hash: string): Promise<Candidate | undefined> {
    const path = '/3.0/lists/{list}/members/{hash}';
    const r = await this.http.request<
      { id?: unknown; merge_fields?: Partial<Record<string, unknown>> | null } | undefined
    >({
      method: 'GET',
      path,
      params: { list, hash },
      allowStatus: [404],
    });
    if (r.status === 404) {
      // Only Mailchimp's own "Resource Not Found" says that she is not on this audience. A proxy, a
      // wrong address or a retired version answers 404 as well, and then nobody knows.
      if (isNotFound(r.body)) return undefined;
      throw new StonekeepError(
        'IO',
        `${this.name}: GET ${path} answered 404 in a form that Mailchimp does not document (odpowiedź 404 w postaci, której Mailchimp nie opisuje: nie wiadomo, czy ta osoba jest na liście, sprawdź ręcznie)`,
      );
    }
    const names = r.body?.merge_fields;
    if (r.body?.id === hash)
      return { id: list, name: [fullName(names?.['FNAME'], names?.['LNAME'])] };
    throw new StonekeepError('IO', `${this.name}: GET ${path} returned an unexpected response`);
  }

  /** Audiences of the account that are not in the config, or undefined when not all were read. */
  private async otherAudiences(): Promise<string[] | undefined> {
    const ids = new Set<string>();
    let read = 0;
    for (;;) {
      const page = await unlessForbidden(
        this.http.request<{ lists?: unknown; total_items?: unknown } | undefined>({
          method: 'GET',
          path: '/3.0/lists',
          query: { fields: 'lists.id,total_items', count: LISTS_PER_PAGE, offset: read },
        }),
      );
      // an error beside the lists: the account was not read
      if (saysError(page?.body) || isProblem(page?.body)) return undefined;
      const lists = page?.body?.lists;
      const total = page?.body?.total_items;
      if (!Array.isArray(lists) || typeof total !== 'number') return undefined;
      for (const l of lists as ({ id?: unknown } | null)[]) {
        if (typeof l?.id !== 'string') return undefined;
        ids.add(l.id);
      }
      read += lists.length;
      if (read >= total) return [...ids].filter((id) => !this.config.listIds.includes(id));
      if (lists.length === 0) return undefined;
    }
  }

  /**
   * Whose is the address on each configured audience? Mailchimp has one subscriber for an address, so the
   * "id" that a person names is the id of the audience.
   */
  private async find(
    identity: SubjectIdentity,
    hash: string,
    known?: RecordHistory,
  ): Promise<Whose> {
    const members: Candidate[] = [];
    for (const id of this.config.listIds) {
      const member = await this.member(id, hash);
      if (member) members.push(member);
    }
    const said = { hers: idList(identity.listIds), others: idList(identity.notListIds) };
    const found = whose(members, identity, said, known);
    for (const id of found.hers) known?.picks(id, basisOf(found, id), 'delete');
    return found;
  }

  async precheck(
    identity: SubjectIdentity,
    known?: RecordHistory,
  ): Promise<readonly ProviderBlock[]> {
    const email = identity.email?.trim().toLowerCase();
    if (!email) return [];
    return askWhose(await this.find(identity, md5(email), known), {
      service: 'Mailchimp',
      record: 'subskrybent',
      look: 'Audience, szukaj po adresie; podaj numer listy (Audience ID), na której jest ta osoba',
      connector: this.name,
      field: 'listIds',
    });
  }

  async erase(
    identity: SubjectIdentity,
    _mode: string,
    { dryRun, known }: { dryRun: boolean; known?: RecordHistory },
  ): Promise<SaasOutcome> {
    const email = identity.email?.trim().toLowerCase();
    if (!email) {
      return {
        status: 'skipped',
        steps: [],
        retained: [],
        coverage: [
          ...['subscriber', 'other_audience'].map(without('no_identifier', dryRun)),
          ...STAYING.map(beyond),
        ],
        note: 'brak adresu e-mail tej osoby',
      };
    }
    const hash = md5(email);
    let deleted = 0;
    let unconfirmed = 0;
    let unknownAudience = false;
    // Read first: an audience nobody looked at must be known before anything is deleted.
    const others = await this.otherAudiences();
    let elsewhere = 0;
    for (const id of others ?? []) if (await this.hasMember(id, hash)) elsewhere++;
    const found = await this.find(identity, hash, known);
    for (const listId of this.config.listIds) {
      if (!(await this.hasMember(listId, hash))) {
        const audience = await this.http.request<{ id?: unknown } | undefined>({
          method: 'GET',
          path: '/3.0/lists/{list}',
          params: { list: listId },
          query: { fields: 'id' },
          allowStatus: [404],
        });
        // an audience that is not there in Mailchimp's own words, or an answer about another one
        if (audience.status === 404 && !isNotFound(audience.body))
          throw new StonekeepError(
            'IO',
            `${this.name}: GET /3.0/lists/{list} answered 404 in a form that Mailchimp does not document (nie wiadomo, sprawdź ręcznie)`,
          );
        if (audience.status === 404 || audience.body?.id !== listId) unknownAudience = true;
        continue;
      }
      if (!found.hers.includes(listId)) continue;
      deleted++;
      if (!dryRun) {
        const r = await this.http.request({
          method: 'POST',
          path: '/3.0/lists/{list}/members/{hash}/actions/delete-permanent',
          params: { list: listId, hash },
          // Irreversible, and Mailchimp documents no answer to a repeated call: send it once.
          idempotent: false,
          allowStatus: [404],
          proves: ({ status }) => status === 204,
        });
        // The subscriber was found a moment ago, so a 404 does not confirm the deletion. If it is
        // really gone, the next run does not find it.
        if (r.status === 404) unconfirmed++;
      }
    }
    const confirmed = deleted - unconfirmed;
    const coverage: ResourceCoverage[] = [];
    if (found.undecided > 0)
      coverage.push(
        open(
          'subscriber',
          found.undecided > 1 ? 'several_records' : 'owner_not_confirmed',
          found.undecided,
        ),
      );
    else if (found.others > 0 || found.decided > 0)
      for (const one of restOf('subscriber', found, dryRun)) coverage.push(one);
    if (
      confirmed > 0 ||
      (unconfirmed === 0 &&
        !unknownAudience &&
        found.undecided + found.others + found.decided === 0)
    )
      coverage.push(coverageOfFound('subscriber', confirmed, dryRun));
    if (unconfirmed > 0 || unknownAudience)
      coverage.push({
        resource: 'subscriber',
        state: 'unknown',
        reason: 'not_measured',
        count: unknownAudience ? null : unconfirmed,
      });
    coverage.push(
      others === undefined
        ? open('other_audience', 'provider_no_access')
        : elsewhere > 0
          ? open('other_audience', 'other_records', elsewhere)
          : unknownAudience
            ? // The account and the config do not fit together, so nothing follows from this 0.
              { resource: 'other_audience', state: 'unknown', reason: 'not_measured', count: null }
            : coverageOfFound('other_audience', 0, dryRun),
    );
    return {
      status: 'succeeded',
      steps: [{ action: 'delete', resource: 'subscriber', count: deleted }],
      retained: [],
      coverage: everyPlace(coverage, STAYING.map(beyond)),
      ...(found.undecided > 0
        ? {
            note: `nie wiadomo, czy subskrybent z tym adresem to ta osoba${whyPl(found)}; nikogo nie usunięto${decidedPl(found.decided)}`,
          }
        : deleted === 0
          ? {
              note: `nie ma tej osoby na wpisanych listach Mailchimp${decidedPl(found.decided)}`,
            }
          : {}),
    };
  }
}

export const mailchimpPlugin: SaasPlugin<MailchimpConfig> = {
  type: 'mailchimp',
  description: 'Mailchimp: permanently delete the subscriber from the configured audiences',
  configSchema: mailchimpConfigSchema,
  capabilities: mailchimpCapabilities,
  async create(config, ctx) {
    const key = await ctx.secrets.resolve(config.apiKey);
    const value = key.reveal();
    const match = KEY_FORMAT.exec(value);
    if (!match) {
      throw new StonekeepError(
        'CONFIG',
        `${key.ref} is not a Mailchimp API key (expected <key> or <key>-<datacenter>, e.g. …-us21)`,
      );
    }
    return new MailchimpConnector(config, value, match[1], ctx);
  },
};

/**
 * Mailchimp's error document (https://mailchimp.com/developer/marketing/docs/errors/, read
 * 2026-12-27): `title`, `status`, `detail`, `instance`. For 404 the page names "Resource Not Found".
 */
function isProblem(body: unknown): boolean {
  if (typeof body !== 'object' || body === null) return false;
  const b = body as Record<string, unknown>;
  return typeof b['title'] === 'string' && typeof b['status'] === 'number';
}
function isNotFound(body: unknown): boolean {
  const b = body as { title?: unknown; status?: unknown } | null | undefined;
  return isProblem(body) && b?.status === 404 && b.title === 'Resource Not Found';
}
