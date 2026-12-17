import { createHash } from 'node:crypto';
import { StonekeepError } from '@stonekeep/core';
import { z } from 'zod';
import { mailchimpCapabilities } from '../capabilities/mailchimp.js';
import { coverageOfFound, type ResourceCoverage } from '../coverage.js';
import { HttpClient, safeCode } from '../http.js';
import { secretRefSchema } from '../secrets.js';
import {
  baseEntrySchema,
  identityColumnSchema,
  type PluginContext,
  type ProviderAccount,
  type SaasConnector,
  type SaasOutcome,
  type SaasPlugin,
  type SubjectIdentity,
} from '../types.js';
import { open, unlessForbidden } from './shared.js';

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
    identity: z.object({ email: identityColumnSchema }).strict(),
  })
  .strict();

export type MailchimpConfig = z.output<typeof mailchimpConfigSchema>;

const LISTS_PER_PAGE = 1000;
const KEY_FORMAT = /^[0-9a-f]{20,40}-([a-z]{2}\d{1,2})$/;

function mailchimpErrorCode(body: unknown): string | undefined {
  if (typeof body !== 'object' || body === null) return undefined;
  const b = body as { title?: unknown; status?: unknown };
  // Titles are short machine-ish strings ("Resource Not Found"); keep only code-like values.
  return safeCode(typeof b.title === 'string' ? b.title.replace(/\s+/g, '_') : b.status);
}

class MailchimpConnector implements SaasConnector {
  readonly type = 'mailchimp';
  readonly name: string;
  readonly identityColumns: Readonly<Record<string, string>>;
  private readonly http: HttpClient;

  constructor(
    private readonly config: MailchimpConfig,
    apiKey: string,
    dc: string,
    ctx: PluginContext,
  ) {
    this.name = config.name ?? 'mailchimp';
    this.identityColumns = { email: config.identity.email.column };
    const basic = Buffer.from(`stonekeep:${apiKey}`).toString('base64');
    this.http = new HttpClient({
      connector: this.name,
      baseUrl: `https://${dc}.api.mailchimp.com`,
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
    const path = '/3.0/lists/{list}/members/{hash}';
    const r = await this.http.request<{ id?: unknown } | undefined>({
      method: 'GET',
      path,
      params: { list, hash },
      allowStatus: [404],
    });
    if (r.status === 404) return false;
    if (r.body?.id === hash) return true;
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

  async erase(
    identity: SubjectIdentity,
    _mode: string,
    { dryRun }: { dryRun: boolean },
  ): Promise<SaasOutcome> {
    const email = identity.email?.trim().toLowerCase();
    if (!email) {
      return {
        status: 'skipped',
        steps: [],
        retained: [],
        coverage: [
          {
            resource: 'subscriber',
            state: 'missing_identifier',
            reason: 'identifier_not_available',
            count: null,
          },
        ],
        note: 'no e-mail available for the subject',
      };
    }
    const hash = createHash('md5').update(email).digest('hex');
    let deleted = 0;
    let unconfirmed = 0;
    let unknownAudience = false;
    // Read first: an audience nobody looked at must be known before anything is deleted.
    const others = await this.otherAudiences();
    let elsewhere = 0;
    for (const id of others ?? []) if (await this.hasMember(id, hash)) elsewhere++;
    for (const listId of this.config.listIds) {
      if (!(await this.hasMember(listId, hash))) {
        const audience = await this.http.request<{ id?: unknown } | undefined>({
          method: 'GET',
          path: '/3.0/lists/{list}',
          params: { list: listId },
          query: { fields: 'id' },
          allowStatus: [404],
        });
        if (audience.status === 404 || audience.body?.id !== listId) unknownAudience = true;
        continue;
      }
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
    if (confirmed > 0 || (unconfirmed === 0 && !unknownAudience))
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
      coverage,
      ...(deleted === 0 ? { note: 'subscriber not found in the configured audiences' } : {}),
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
    if (!match?.[1]) {
      throw new StonekeepError(
        'CONFIG',
        `${key.ref} is not a Mailchimp API key (expected <key>-<datacenter>, e.g. …-us21)`,
      );
    }
    return new MailchimpConnector(config, value, match[1], ctx);
  },
};
