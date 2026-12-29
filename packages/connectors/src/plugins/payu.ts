import { createHash } from 'node:crypto';
import { StonekeepError } from '@stonekeep/core';
import { z } from 'zod';
import { payuCapabilities } from '../capabilities/payu.js';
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
import { TEST_DATA, sandboxStaysSandbox, saysError, without } from './shared.js';

const HOSTS = { production: 'https://secure.payu.com', sandbox: 'https://secure.snd.payu.com' };

/**
 * PayU (Poland) connector, https://developers.payu.com/europe/.
 *
 * Erasure = delete the customer's stored card tokens (`DELETE /api/v2_1/tokens/{token}`).
 * Both calls need a `trusted_merchant` OAuth token issued for the customer's e-mail and
 * `ext_customer_id`, so both identities must be mapped. Orders and payments are NOT touched:
 * PayU and the merchant must keep them as accounting records. BLIK tokens cannot be deleted
 * through this API (PayU limitation): they are reported as retained and as a manual step.
 *
 * Docs checked 2026-12-15:
 * https://developers.payu.com/europe/docs/payment-solutions/cards/tokenization/retrieve-and-delete-token/
 * (`cardTokens` is an empty array when there are no tokens; `blikTokens` cannot be deleted) and
 * https://developers.payu.com/europe/api/ (404 is not documented for either call). The deletion of a
 * token answers 204 with no body (same page, checked 2026-12-17); PayU puts errors into
 * `status.statusCode`, so a 200 is not a confirmation.
 *
 * Seen on the public sandbox of PayU on 2026-12-27 (the point of sale that its documentation gives
 * to anybody; a customer invented for the check, no order, no card): a `trusted_merchant` token is
 * given for a customer PayU never saw; her list is `cardTokens: []`, `payByLinks` and
 * `status.statusCode: SUCCESS`, with no `blikTokens` at all; the deletion of a token that is not
 * hers answers 403 `ERROR_VALUE_INVALID`. The deletion of a real token was not seen.
 */
export const payuConfigSchema = z
  .object({
    type: z.literal('payu'),
    ...baseEntrySchema,
    /** OAuth client id of the POS (numeric). */
    clientId: secretRefSchema,
    /** OAuth client secret (the "second key (MD5)" is NOT the client secret). */
    clientSecret: secretRefSchema,
    identity: z
      .object({
        email: identityColumnSchema,
        /** The `extCustomerId` you sent to PayU when the customer paid. */
        extCustomerId: identityColumnSchema,
      })
      .strict(),
    /** Sandbox is the default: production must be chosen explicitly. */
    environment: z.enum(['sandbox', 'production']).default('sandbox'),
    apiBase: z.string().url().optional(),
  })
  .strict()
  .superRefine(sandboxStaysSandbox(HOSTS));

export type PayuConfig = z.output<typeof payuConfigSchema>;

const RETENTION_REASON =
  'zamówienia są zachowywane jako dokumenty księgowe i nie są ruszane; wymagają decyzji osoby odpowiedzialnej';

interface PayuToken {
  access_token?: string;
}

/**
 * Tokens of one kind from a `paymethods` response. `recognised` is false when the response does not
 * have the documented shape; the list may then be incomplete and must not be read as "no tokens".
 *
 * `cardTokens` has to be there, empty or not. `blikTokens` is left out by PayU when the customer has
 * none (the sandbox, 2026-12-27, and the example of the page about stored cards), so its absence in
 * an answer that has the list of cards is "none". Anything else in its place is not a list.
 */
function readTokens(
  status: number,
  body: unknown,
  key: 'cardTokens' | 'blikTokens' | 'pexTokens',
): { count: number; values: string[]; recognised: boolean } {
  const b = (typeof body === 'object' && body !== null ? body : {}) as Record<string, unknown>;
  const code = (b.status as { statusCode?: unknown } | null | undefined)?.statusCode;
  const raw = key !== 'cardTokens' && !(key in b) && Array.isArray(b.cardTokens) ? [] : b[key];
  if (!Array.isArray(raw)) return { count: 0, values: [], recognised: false };
  const values = raw.flatMap((t: unknown) => {
    const value = (t as { value?: unknown } | null | undefined)?.value;
    return typeof value === 'string' && value !== '' ? [value] : [];
  });
  return {
    count: raw.length,
    values,
    // The documented answer names `status.statusCode: SUCCESS`. An error beside the list, or any
    // other status, or none at all, says nothing about her tokens.
    recognised:
      status === 200 && !saysError(b) && code === 'SUCCESS' && values.length === raw.length,
  };
}

/**
 * What the answer may hold beside the lists read here, by the API reference (its description file,
 * read 2026-12-27): `payByLinks` are the ways to pay that the shop offers, not anything of hers, and
 * `status`. `pexTokens`, stored bank tokens, stood in older pages and is not in that file any more:
 * it is read all the same, and no call is documented that deletes one.
 */
const KNOWN_KEYS = new Set(['cardTokens', 'blikTokens', 'pexTokens', 'payByLinks', 'status']);

/**
 * Lists of tokens that no page names. Such a list is hers until somebody has looked: it is counted,
 * named by its field and never read as "nothing". A value never leaves; a name of a field that does
 * not look like one is not repeated either.
 */
function unknownTokenLists(body: unknown): { field: string; count: number | null }[] {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return [];
  return Object.entries(body).flatMap(([key, value]) => {
    if (KNOWN_KEYS.has(key) || !/token/i.test(key)) return [];
    if (Array.isArray(value) && value.length === 0) return [];
    const field = /^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(key) ? key : 'pole o nietypowej nazwie';
    return [{ field, count: Array.isArray(value) ? value.length : null }];
  });
}

/** Every kind of stored token that a result names. */
const TOKEN_LISTS = ['card_token', 'blik_token', 'pex_token', 'other_token'] as const;

const notMeasured = (resource: string, count: number | null): ResourceCoverage => ({
  resource,
  state: 'unknown',
  reason: 'not_measured',
  count,
});

/** The connector never touches orders and the API does not list them per customer. */
const ORDER_COVERAGE: ResourceCoverage = {
  resource: 'order',
  state: 'retained',
  reason: 'kept_by_rule',
  count: null,
};

function payuErrorCode(body: unknown): string | undefined {
  if (typeof body !== 'object' || body === null) return undefined;
  const b = body as { error?: unknown; status?: { statusCode?: unknown } };
  return safeCode(b.error) ?? safeCode(b.status?.statusCode);
}

class PayuConnector implements SaasConnector {
  readonly type = 'payu';
  readonly name: string;
  readonly identityColumns: Readonly<Record<string, string>>;
  private readonly http: HttpClient;
  private readonly shop: PayuConfig['environment'];
  readonly environment: 'live' | 'test';

  constructor(
    config: PayuConfig,
    private readonly clientId: string,
    private readonly clientSecret: string,
    ctx: PluginContext,
  ) {
    this.name = config.name ?? 'payu';
    this.shop = config.environment;
    this.environment = config.environment === 'production' ? 'live' : 'test';
    this.identityColumns = {
      email: config.identity.email.column,
      extCustomerId: config.identity.extCustomerId.column,
    };
    this.http = new HttpClient({
      connector: this.name,
      baseUrl: config.apiBase ?? HOSTS[config.environment],
      errorCode: payuErrorCode,
      ...(ctx.logger ? { logger: ctx.logger } : {}),
      ...(ctx.http?.retry ? { retry: ctx.http.retry } : {}),
      ...(ctx.http?.sleep ? { sleep: ctx.http.sleep } : {}),
      ...(ctx.http?.random ? { random: ctx.http.random } : {}),
      ...(ctx.http?.timeoutMs !== undefined ? { timeoutMs: ctx.http.timeoutMs } : {}),
    });
  }

  /** Client-credentials token: proves the POS credentials without touching any customer. */
  async verifyCredentials(): Promise<void> {
    const r = await this.http.request<PayuToken | undefined>({
      method: 'POST',
      path: '/pl/standard/user/oauth/authorize',
      form: {
        grant_type: 'client_credentials',
        client_id: this.clientId,
        client_secret: this.clientSecret,
      },
      idempotent: true,
      noAuth: true,
    });
    if (!r.body?.access_token) throw this.noToken();
  }

  private noToken(): StonekeepError {
    return new StonekeepError('IO', `${this.name}: no access token in the response`);
  }

  /**
   * PayU has no call that names the shop. The login works for one point of sale only, so its number
   * is the account. Shown in part: it comes from a secret reference.
   */
  async account(): Promise<ProviderAccount> {
    await this.verifyCredentials();
    const mark = createHash('sha256').update(this.clientId).digest('hex').slice(0, 8);
    return { id: `${this.shop}/pos-${this.clientId.slice(-3)}-${mark}` };
  }

  private async customerToken(identity: SubjectIdentity): Promise<string> {
    const r = await this.http.request<PayuToken | undefined>({
      method: 'POST',
      path: '/pl/standard/user/oauth/authorize',
      form: {
        grant_type: 'trusted_merchant',
        client_id: this.clientId,
        client_secret: this.clientSecret,
        email: identity.email ?? '',
        // The documentation spells this field in two ways (read 2026-12-26: `extCustomerId` in the
        // example of the token request, `ext_customer_id` on the page about stored cards). A token
        // without the customer would show no cards, and that would look like "nothing to delete".
        ext_customer_id: identity.extCustomerId ?? '',
        extCustomerId: identity.extCustomerId ?? '',
      },
      idempotent: true,
      noAuth: true,
    });
    if (!r.body?.access_token) throw this.noToken();
    return r.body.access_token;
  }

  async erase(
    identity: SubjectIdentity,
    _mode: string,
    { dryRun }: { dryRun: boolean },
  ): Promise<SaasOutcome> {
    if (!identity.email || !identity.extCustomerId) {
      return {
        status: 'skipped',
        steps: [],
        retained: [],
        coverage: [
          ...TOKEN_LISTS.map(without('no_identifier', dryRun)),
          ORDER_COVERAGE,
          ...(this.shop === 'sandbox' ? [TEST_DATA] : []),
        ],
        note: 'PayU wymaga adresu e-mail i extCustomerId tej osoby',
      };
    }
    const bearer = { authorization: `Bearer ${await this.customerToken(identity)}` };
    const methods = await this.http.request({
      method: 'GET',
      path: '/api/v2_1/paymethods',
      headers: { ...bearer, 'cache-control': 'no-cache' },
      allowStatus: [404],
    });
    // PayU does not document a 404 here, so it proves nothing about stored tokens (a wrong address
    // answers the same way). It does not fail the run, but the coverage is `unknown`.
    const cards = readTokens(methods.status, methods.body, 'cardTokens');
    const blik = readTokens(methods.status, methods.body, 'blikTokens');
    const pex = readTokens(methods.status, methods.body, 'pexTokens');
    const strange = methods.status === 200 ? unknownTokenLists(methods.body) : [];
    const tokens = cards.values;
    let unconfirmed = 0;
    if (!dryRun) {
      for (const token of tokens) {
        const r = await this.http.request({
          method: 'DELETE',
          path: '/api/v2_1/tokens/{token}',
          params: { token },
          headers: { ...bearer, 'cache-control': 'no-cache' },
          allowStatus: [404],
          proves: ({ status }) => status === 204,
        });
        // The token was listed a moment ago and 404 is not documented: not a confirmation. If it is
        // really gone, the next run finds an empty list.
        if (r.status === 404) unconfirmed++;
      }
    }
    const confirmed = tokens.length - unconfirmed;
    const coverage: ResourceCoverage[] = [];
    if (confirmed > 0 || (cards.recognised && unconfirmed === 0))
      coverage.push(coverageOfFound('card_token', confirmed, dryRun));
    if (!cards.recognised) coverage.push(notMeasured('card_token', null));
    else if (unconfirmed > 0) coverage.push(notMeasured('card_token', unconfirmed));
    if (blik.count > 0)
      // Not `retained`: nobody decided to keep them, the API just cannot remove them.
      coverage.push({
        resource: 'blik_token',
        state: 'manual_required',
        reason: 'not_supported_by_api',
        count: blik.count,
      });
    else
      coverage.push(
        blik.recognised
          ? coverageOfFound('blik_token', 0, dryRun)
          : notMeasured('blik_token', null),
      );
    // Stored bank tokens: no documented call deletes one, so a person has to. A list that is there
    // and cannot be read is not "none".
    if (pex.count > 0)
      coverage.push({
        resource: 'pex_token',
        state: 'manual_required',
        reason: 'not_supported_by_api',
        count: pex.count,
      });
    else
      coverage.push(
        pex.recognised ? coverageOfFound('pex_token', 0, dryRun) : notMeasured('pex_token', null),
      );
    const strangeCount = strange.every((s) => s.count !== null)
      ? strange.reduce((n, s) => n + (s.count ?? 0), 0)
      : null;
    // The answer was read anyway: without a further list in it there is nothing of that kind.
    coverage.push(
      strange.length > 0
        ? notMeasured('other_token', strangeCount)
        : cards.recognised
          ? coverageOfFound('other_token', 0, dryRun)
          : notMeasured('other_token', null),
    );
    coverage.push(ORDER_COVERAGE);
    if (this.shop === 'sandbox') coverage.push(TEST_DATA);
    return {
      status: 'succeeded',
      steps: [
        {
          action: 'delete',
          resource: 'card_token',
          count: tokens.length,
          ...(cards.recognised ? {} : { countKnown: false }),
        },
      ],
      retained: [
        { resource: 'order', count: 0, countKnown: false, reason: RETENTION_REASON },
        ...(blik.count > 0
          ? [
              {
                resource: 'blik_token',
                count: blik.count,
                reason: 'PayU nie pozwala usuwać tokenów BLIK przez API',
              },
            ]
          : []),
        ...(pex.count > 0
          ? [
              {
                resource: 'pex_token',
                count: pex.count,
                reason:
                  'dokumentacja PayU nie opisuje usuwania zapisanych tokenów bankowych przez API',
              },
            ]
          : []),
      ],
      coverage,
      note: [
        'API PayU nie podaje liczby zamówień',
        ...(pex.count > 0
          ? [
              `krok ręczny: zapisane tokeny bankowe tej osoby (${pex.count}) usuwa człowiek, w panelu PayU albo przez kontakt z PayU`,
            ]
          : []),
        ...strange.map(
          (s) =>
            `odpowiedź PayU ma listę tokenów, której program nie zna (pole ${s.field}${s.count === null ? '' : `, pozycji: ${s.count}`}); sprawdź ją w panelu PayU, niczego z niej nie usunięto`,
        ),
      ].join('; '),
    };
  }
}

export const payuPlugin: SaasPlugin<PayuConfig> = {
  type: 'payu',
  description: 'PayU (PL): delete stored card tokens, retain orders and payments',
  configSchema: payuConfigSchema,
  capabilities: payuCapabilities,
  async create(config, ctx) {
    const id = await ctx.secrets.resolve(config.clientId);
    const secret = await ctx.secrets.resolve(config.clientSecret);
    return new PayuConnector(config, id.reveal(), secret.reveal(), ctx);
  },
};
