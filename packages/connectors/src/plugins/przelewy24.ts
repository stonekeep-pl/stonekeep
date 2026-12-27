import { z } from 'zod';
import { przelewy24Capabilities } from '../capabilities/przelewy24.js';
import { HttpClient, safeCode } from '../http.js';
import { secretRefSchema } from '../secrets.js';
import {
  baseEntrySchema,
  identityColumnSchema,
  type PluginContext,
  type SaasConnector,
  type SaasOutcome,
  type SaasPlugin,
} from '../types.js';
import { sandboxStaysSandbox } from './shared.js';

const HOSTS = {
  production: 'https://secure.przelewy24.pl',
  sandbox: 'https://sandbox.przelewy24.pl',
};

/**
 * Przelewy24 (Poland) connector, https://developers.przelewy24.pl/.
 *
 * Its REST documentation (1.0.18, read 2026-12-26) has no customer object, no way to find
 * transactions by person and no method that erases anything. So this connector does not pretend to erase.
 * It verifies the API credentials (`GET /api/v1/testAccess`) and reports the subject as
 * "handled manually": the console lists Przelewy24 as a processor that still holds
 * transaction records, and the DPO must send the request to Przelewy24 (their data
 * protection contact) if the subject also asked for erasure there.
 */
export const przelewy24ConfigSchema = z
  .object({
    type: z.literal('przelewy24'),
    ...baseEntrySchema,
    /** Shop (POS) id, usually equal to the merchant id. */
    posId: z.string().regex(/^\d{3,12}$/, 'posId is a number'),
    /** Reports/API key from the Przelewy24 panel ("Klucz do raportów"). */
    apiKey: secretRefSchema,
    /** The column that holds the subject's e-mail, to count transactions later. */
    identity: z.object({ email: identityColumnSchema.optional() }).strict().default({}),
    environment: z.enum(['sandbox', 'production']).default('sandbox'),
    apiBase: z.string().url().optional(),
  })
  .strict()
  .superRefine(sandboxStaysSandbox(HOSTS));

export type Przelewy24Config = z.output<typeof przelewy24ConfigSchema>;

function p24ErrorCode(body: unknown): string | undefined {
  if (typeof body !== 'object' || body === null) return undefined;
  const b = body as { code?: unknown; error?: unknown };
  return safeCode(b.code) ?? safeCode(b.error);
}

class Przelewy24Connector implements SaasConnector {
  readonly type = 'przelewy24';
  readonly name: string;
  readonly identityColumns: Readonly<Record<string, string>>;
  private readonly http: HttpClient;
  readonly environment: 'live' | 'test';

  constructor(config: Przelewy24Config, apiKey: string, ctx: PluginContext) {
    this.name = config.name ?? 'przelewy24';
    this.environment = config.environment === 'production' ? 'live' : 'test';
    this.identityColumns = config.identity.email ? { email: config.identity.email.column } : {};
    const basic = Buffer.from(`${config.posId}:${apiKey}`).toString('base64');
    this.http = new HttpClient({
      connector: this.name,
      baseUrl: config.apiBase ?? HOSTS[config.environment],
      auth: () => Promise.resolve({ authorization: `Basic ${basic}` }),
      errorCode: p24ErrorCode,
      ...(ctx.logger ? { logger: ctx.logger } : {}),
      ...(ctx.http?.retry ? { retry: ctx.http.retry } : {}),
      ...(ctx.http?.sleep ? { sleep: ctx.http.sleep } : {}),
      ...(ctx.http?.random ? { random: ctx.http.random } : {}),
      ...(ctx.http?.timeoutMs !== undefined ? { timeoutMs: ctx.http.timeoutMs } : {}),
    });
  }

  async verifyCredentials(): Promise<void> {
    await this.http.request({ method: 'GET', path: '/api/v1/testAccess' });
  }

  erase(): Promise<SaasOutcome> {
    return Promise.resolve({
      status: 'skipped',
      steps: [],
      retained: [
        {
          resource: 'transaction',
          count: 0,
          countKnown: false,
          reason:
            'transakcje pozostają w Przelewy24, które nie ma w API usuwania; wniosek o usunięcie danych trzeba wysłać ręcznie',
        },
      ],
      // Nothing was asked or counted, in a real run and in a dry run alike.
      coverage: [
        {
          resource: 'transaction',
          state: 'manual_required',
          reason: 'no_erase_api',
          count: null,
        },
        {
          resource: 'blik_alias',
          state: 'manual_required',
          reason: 'no_erase_api',
          count: null,
        },
      ],
      note: 'krok ręczny: jeśli osoba chce usunięcia danych także w Przelewy24, przekaż tam jej wniosek',
    });
  }
}

export const przelewy24Plugin: SaasPlugin<Przelewy24Config> = {
  type: 'przelewy24',
  description:
    'Przelewy24 (PL): verifies access and flags the manual step (no erase API exists); transactions are retained',
  configSchema: przelewy24ConfigSchema,
  capabilities: przelewy24Capabilities,
  async create(config, ctx) {
    const key = await ctx.secrets.resolve(config.apiKey);
    return new Przelewy24Connector(config, key.reveal(), ctx);
  },
};
