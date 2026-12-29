/**
 * Template of a connector plugin. Copy it to `src/plugins/<type>.ts`, rename `example`, replace the
 * provider calls and register the plugin in `src/index.ts`. This file is NOT registered and NOT
 * exported: it exists so that the plugin contract suite (`test/contract.ts`) has a plugin that
 * follows every rule, and so that a new plugin has something to start from.
 *
 * The fictional provider "Example Mail" has contacts with an id and an e-mail:
 *   GET    /v1/me                          credential check
 *   GET    /v1/contacts/{id}               one contact; 404 + code `contact_not_found` = absent
 *   GET    /v1/contacts?email=&cursor=     paged search: { data: [{ id }], has_more, next_cursor }
 *   DELETE /v1/contacts/{id}               204 when deleted
 *
 * Rules the template follows (each one is checked by `describePluginContract`):
 *  - Coverage is always returned and uses only resources declared in `capabilities`.
 *  - `executed` is reported only after the provider confirmed the write with 2xx. A write that
 *    failed or was lost is an exception (never "nothing happened", never `executed`).
 *  - A 404 is read with its code: only the documented "absent" code means "no such record". A 404
 *    with another code (wrong path, wrong API version) leaves the result `unknown`.
 *  - A search by e-mail is never conclusive (case, aliases): `unknown` is added to the coverage.
 *  - An incomplete list (`has_more` never turns false) stops the run before any write.
 *  - A response of another shape than documented stops the run: it is never read as "not found".
 *  - Errors and logs carry identifiers and counts only, never response text or identity values.
 */
import { StonekeepError } from '@stonekeep/core';
import { z } from 'zod';
import type { PluginCapabilities } from '../src/capabilities.js';
import { coverageOfFound, type ResourceCoverage } from '../src/coverage.js';
import { HttpClient, safeCode } from '../src/http.js';
import { secretRefSchema } from '../src/secrets.js';
import {
  baseEntrySchema,
  identityColumnSchema,
  type PluginContext,
  type SaasConnector,
  type SaasOutcome,
  type SaasPlugin,
  type SubjectIdentity,
} from '../src/types.js';

export const exampleConfigSchema = z
  .object({
    type: z.literal('example'),
    ...baseEntrySchema,
    /** Secret reference for the API key. Literal keys are refused by `secretRefSchema`. */
    apiKey: secretRefSchema,
    apiBase: z.string().url().default('https://api.example-mail.test'),
    identity: z
      .object({
        contactId: identityColumnSchema.optional(),
        email: identityColumnSchema.optional(),
      })
      .strict()
      .refine(
        (i) => i.contactId !== undefined || i.email !== undefined,
        'map at least one of contactId or email',
      ),
  })
  .strict();

export type ExampleConfig = z.output<typeof exampleConfigSchema>;

/**
 * Declare only what the code does. `verified: 'mock'` means a local fake, which says nothing about
 * the real provider; raise it only after a run against a sandbox or the real service.
 */
export const exampleCapabilities: PluginCapabilities = {
  version: 1,
  labelPl: 'Example Mail (wzór wtyczki)',
  resources: [
    {
      resource: 'contact',
      labelPl: 'Kontakt',
      operations: {
        search: { api: 'documented', implemented: true, verified: 'mock' },
        erase: { api: 'documented', implemented: true, verified: 'mock' },
        unsubscribe: {
          api: 'documented',
          implemented: false,
          verified: 'none',
          notePl: 'Wypisanie to nie usunięcie: Stonekeep go nie wykonuje.',
        },
      },
    },
  ],
  matching: [
    { field: 'contactId', trust: 'exact', notePl: 'Identyfikator nadany przez dostawcę.' },
    {
      field: 'email',
      trust: 'probable',
      notePl: 'Wyszukiwanie po adresie nie wyklucza innych zapisów (wielkość liter, aliasy).',
    },
  ],
  permissions: ['contacts:read', 'contacts:delete'],
  dryRun: 'reads_only',
  docs: [{ url: 'https://docs.example-mail.test/api', checkedOn: '2026-12-15' }],
  limitsPl: ['Wzór: dostawca jest fikcyjny, nic tu nie zostało sprawdzone u prawdziwego dostawcy.'],
  gdprRole: 'to_be_assessed',
};

const MAX_PAGES = 100;
const ABSENT_CODE = 'contact_not_found';

interface Contact {
  id: string;
}
interface ContactList {
  data: Contact[];
  has_more: boolean;
  next_cursor?: string;
}

function exampleErrorCode(body: unknown): string | undefined {
  if (typeof body !== 'object' || body === null || !('error' in body)) return undefined;
  const err = body.error;
  if (typeof err !== 'object' || err === null) return undefined;
  return safeCode((err as { code?: unknown }).code);
}

const isContact = (v: unknown): v is Contact =>
  typeof v === 'object' && v !== null && typeof (v as { id?: unknown }).id === 'string';

class ExampleConnector implements SaasConnector {
  readonly type = 'example';
  readonly name: string;
  readonly identityColumns: Readonly<Record<string, string>>;
  private readonly http: HttpClient;

  constructor(config: ExampleConfig, apiKey: string, ctx: PluginContext) {
    this.name = config.name ?? 'example';
    this.identityColumns = Object.fromEntries(
      Object.entries(config.identity).flatMap(([field, ref]) => (ref ? [[field, ref.column]] : [])),
    );
    this.http = new HttpClient({
      connector: this.name,
      baseUrl: config.apiBase,
      auth: () => Promise.resolve({ authorization: `Bearer ${apiKey}` }),
      errorCode: exampleErrorCode,
      // Pass the test hooks through: the contract suite sets fast retries and a short timeout.
      ...(ctx.logger ? { logger: ctx.logger } : {}),
      ...(ctx.http?.retry ? { retry: ctx.http.retry } : {}),
      ...(ctx.http?.sleep ? { sleep: ctx.http.sleep } : {}),
      ...(ctx.http?.random ? { random: ctx.http.random } : {}),
      ...(ctx.http?.timeoutMs !== undefined ? { timeoutMs: ctx.http.timeoutMs } : {}),
    });
  }

  /** Read-only. A successful check says nothing about erasure and is never reported as such. */
  async verifyCredentials(): Promise<void> {
    await this.http.request({ method: 'GET', path: '/v1/me' });
  }

  private unexpected(path: string): StonekeepError {
    return new StonekeepError('IO', `${this.name}: GET ${path} returned an unexpected response`);
  }

  /** Every page, or an error: acting on a part of the list would look like a finished job. */
  private async searchByEmail(email: string): Promise<Contact[]> {
    const out: Contact[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < MAX_PAGES; page++) {
      const r = await this.http.request<Partial<ContactList> | undefined>({
        method: 'GET',
        path: '/v1/contacts',
        query: { email, limit: 100, cursor },
      });
      const body = r.body;
      if (
        !Array.isArray(body?.data) ||
        !body.data.every(isContact) ||
        typeof body.has_more !== 'boolean'
      )
        throw this.unexpected('/v1/contacts');
      out.push(...body.data);
      if (!body.has_more) return out;
      if (typeof body.next_cursor !== 'string') throw this.unexpected('/v1/contacts');
      cursor = body.next_cursor;
    }
    throw new StonekeepError(
      'IO',
      `${this.name}: GET /v1/contacts returned an incomplete list (${out.length} records read)`,
    );
  }

  /** `conclusive` is false when the answer cannot prove that nothing else exists. */
  private async find(identity: SubjectIdentity): Promise<{ ids: string[]; conclusive: boolean }> {
    if (identity.contactId) {
      const r = await this.http.request({
        method: 'GET',
        path: '/v1/contacts/{id}',
        params: { id: identity.contactId },
        allowStatus: [404],
      });
      if (r.status === 404) {
        // Only the documented code means "no such contact"; a wrong path answers 404 as well.
        const absent = exampleErrorCode(r.body) === ABSENT_CODE;
        return { ids: [], conclusive: absent };
      }
      if (!isContact(r.body) || r.body.id !== identity.contactId)
        throw this.unexpected('/v1/contacts/{id}');
      return { ids: [r.body.id], conclusive: true };
    }
    const found = await this.searchByEmail(identity.email ?? '');
    return { ids: found.map((c) => c.id), conclusive: false };
  }

  async erase(
    identity: SubjectIdentity,
    _mode: string,
    { dryRun }: { dryRun: boolean },
  ): Promise<SaasOutcome> {
    if (!identity.contactId && !identity.email) {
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
        note: 'no identifier available for the subject',
      };
    }
    // Read everything first, so that a failed read stops the run before any write.
    const { ids, conclusive } = await this.find(identity);
    let unconfirmed = 0;
    if (!dryRun) {
      for (const id of ids) {
        const r = await this.http.request({
          method: 'DELETE',
          path: '/v1/contacts/{id}',
          params: { id },
          allowStatus: [404],
          // The documented answer to a deletion. Anything else, e.g. a 200 with an error, is unknown.
          proves: ({ status }) => status === 204,
        });
        // Found a moment ago, so a 404 now confirms nothing: the next run will tell.
        if (r.status === 404) unconfirmed++;
      }
    }
    const confirmed = ids.length - unconfirmed;
    const coverage: ResourceCoverage[] = [];
    if (confirmed > 0 || (conclusive && unconfirmed === 0))
      coverage.push(coverageOfFound('contact', confirmed, dryRun));
    if (unconfirmed > 0)
      coverage.push({
        resource: 'contact',
        state: 'unknown',
        reason: 'not_measured',
        count: unconfirmed,
      });
    if (!conclusive)
      coverage.push({
        resource: 'contact',
        state: 'unknown',
        reason: 'search_not_conclusive',
        count: null,
      });
    return {
      status: 'succeeded',
      steps: [{ action: 'delete', resource: 'contact', count: ids.length }],
      retained: [],
      coverage,
      ...(ids.length === 0
        ? { note: 'no matching contact (already deleted or never existed)' }
        : {}),
    };
  }
}

export const examplePlugin: SaasPlugin<ExampleConfig> = {
  type: 'example',
  description: 'Template: delete a contact at the fictional provider Example Mail',
  configSchema: exampleConfigSchema,
  capabilities: exampleCapabilities,
  async create(config, ctx) {
    const key = await ctx.secrets.resolve(config.apiKey);
    return new ExampleConnector(config, key.reveal(), ctx);
  },
};
