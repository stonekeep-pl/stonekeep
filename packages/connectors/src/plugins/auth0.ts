import { StonekeepError } from '@stonekeep/core';
import { z } from 'zod';
import { auth0Capabilities } from '../capabilities/auth0.js';
import { coverageOfFound, type ResourceCoverage } from '../coverage.js';
import { HttpClient, safeCode } from '../http.js';
import { secretRefSchema, type Secret } from '../secrets.js';
import {
  baseEntrySchema,
  identityColumnSchema,
  type PluginContext,
  type ProviderAccount,
  type SaasConnector,
  type SaasOutcome,
  type SaasPlugin,
  type ProviderBlock,
  type SubjectIdentity,
} from '../types.js';
import { emailForms, idList, open } from './shared.js';

/**
 * Auth0 connector (Management API v2, https://auth0.com/docs/api/management/v2).
 * Erasure = delete the user identity profile(s). Identity profiles cannot be
 * meaningfully anonymized, so both `delete` and `anonymize` modes delete.
 *
 * The e-mail search is case-sensitive and only database connections store addresses in lower case
 * (https://auth0.com/docs/api/management/v2/users-by-email/get-users-by-email, checked 2026-12-15),
 * so it never proves that every account was found. A search by user id finds that account only: the
 * same person may also have signed up with Google, so accounts with the same e-mail are looked for,
 * named and left alone.
 */
export const auth0ConfigSchema = z
  .object({
    type: z.literal('auth0'),
    ...baseEntrySchema,
    /** Tenant or custom domain, e.g. `acme.eu.auth0.com`. */
    domain: z
      .string()
      .regex(
        /^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i,
        'must be a hostname such as acme.eu.auth0.com',
      ),
    credentials: z.union([
      /** Machine-to-machine application (client credentials grant). Needs read:users and delete:users. */
      z.object({ clientId: secretRefSchema, clientSecret: secretRefSchema }).strict(),
      /** A pre-issued Management API token. */
      z.object({ token: secretRefSchema }).strict(),
    ]),
    identity: z
      .object({ userId: identityColumnSchema.optional(), email: identityColumnSchema.optional() })
      .strict()
      .refine(
        (i) => i.userId !== undefined || i.email !== undefined,
        'map at least one of userId or email',
      ),
    /** Defaults to https://<domain>/api/v2/ */
    audience: z.string().url().optional(),
  })
  .strict();

export type Auth0Config = z.output<typeof auth0ConfigSchema>;

interface TokenResponse {
  access_token: string;
  expires_in: number;
}

function auth0ErrorCode(body: unknown): string | undefined {
  if (typeof body !== 'object' || body === null) return undefined;
  const b = body as { errorCode?: unknown; error?: unknown };
  return safeCode(b.errorCode) ?? safeCode(b.error);
}

/** What one look at Auth0 says about the person. */
interface Found {
  targets: string[];
  /** More accounts with the same e-mail. `null`: there was no address to look for. */
  others: number | null;
  /** Several accounts fit the e-mail and nobody said which. Then `targets` is empty. */
  undecided: number;
}

type Credentials =
  { kind: 'client'; clientId: Secret; clientSecret: Secret } | { kind: 'token'; token: Secret };

class Auth0Connector implements SaasConnector {
  readonly type = 'auth0';
  readonly name: string;
  readonly identityColumns: Readonly<Record<string, string>>;
  private readonly http: HttpClient;
  private readonly credentials: Credentials;
  private readonly audience: string;
  private readonly domain: string;
  private cached: { token: string; expiresAt: number } | undefined;

  constructor(config: Auth0Config, credentials: Credentials, ctx: PluginContext) {
    this.name = config.name ?? 'auth0';
    this.credentials = credentials;
    this.domain = config.domain.toLowerCase();
    this.audience = config.audience ?? `https://${config.domain}/api/v2/`;
    this.identityColumns = Object.fromEntries(
      Object.entries(config.identity).flatMap(([field, ref]) => (ref ? [[field, ref.column]] : [])),
    );
    this.http = new HttpClient({
      connector: this.name,
      baseUrl: `https://${config.domain}`,
      auth: async () => ({ authorization: `Bearer ${await this.accessToken()}` }),
      onUnauthorized: () => {
        // A cached M2M token may have been revoked: fetch a new one once.
        if (this.credentials.kind !== 'client') return Promise.resolve(false);
        this.cached = undefined;
        return Promise.resolve(true);
      },
      errorCode: auth0ErrorCode,
      ...(ctx.logger ? { logger: ctx.logger } : {}),
      ...(ctx.http?.retry ? { retry: ctx.http.retry } : {}),
      ...(ctx.http?.sleep ? { sleep: ctx.http.sleep } : {}),
      ...(ctx.http?.random ? { random: ctx.http.random } : {}),
      ...(ctx.http?.timeoutMs !== undefined ? { timeoutMs: ctx.http.timeoutMs } : {}),
    });
  }

  private async accessToken(): Promise<string> {
    if (this.credentials.kind === 'token') return this.credentials.token.reveal();
    if (this.cached && this.cached.expiresAt > Date.now()) return this.cached.token;
    const r = await this.http.request<Partial<TokenResponse> | undefined>({
      method: 'POST',
      path: '/oauth/token',
      noAuth: true,
      idempotent: true,
      json: {
        grant_type: 'client_credentials',
        client_id: this.credentials.clientId.reveal(),
        client_secret: this.credentials.clientSecret.reveal(),
        audience: this.audience,
      },
    });
    const token = r.body?.access_token;
    const seconds = r.body?.expires_in;
    if (typeof token !== 'string' || token.length === 0) {
      throw new StonekeepError('CONFIG', `${this.name}: token endpoint returned no access_token`);
    }
    // Refresh a minute early.
    this.cached = {
      token,
      expiresAt:
        Date.now() + Math.max(0, ((typeof seconds === 'number' ? seconds : 0) - 60) * 1000),
    };
    return this.cached.token;
  }

  async verifyCredentials(): Promise<void> {
    await this.http.request({
      method: 'GET',
      path: '/api/v2/users',
      query: { per_page: 1, include_totals: 'false' },
    });
  }

  /** Every tenant has its own domain, so an answer from it names the account. */
  async account(): Promise<ProviderAccount> {
    await this.verifyCredentials();
    return { id: this.domain };
  }

  private unexpected(path: string): StonekeepError {
    return new StonekeepError('IO', `${this.name}: GET ${path} returned an unexpected response`);
  }

  private async getUser(id: string): Promise<{ email?: unknown } | undefined> {
    const r = await this.http.request<{ user_id?: unknown; email?: unknown } | undefined>({
      method: 'GET',
      path: '/api/v2/users/{id}',
      params: { id },
      allowStatus: [404],
    });
    if (r.status !== 404 && r.body?.user_id === id) return r.body;
    // Only this code means "no such user"; a wrong domain or path also answers 404.
    if (r.status === 404 && auth0ErrorCode(r.body) === 'inexistent_user') return undefined;
    throw this.unexpected('/api/v2/users/{id}');
  }

  /** Every account (connection) that uses the address. */
  private async idsByEmail(email: string): Promise<string[]> {
    const path = '/api/v2/users-by-email';
    const { body } = await this.http.request({ method: 'GET', path, query: { email } });
    if (!Array.isArray(body)) throw this.unexpected(path);
    return body.map((u: unknown) => {
      const id = (u as { user_id?: unknown } | null)?.user_id;
      if (typeof id !== 'string' || id === '') throw this.unexpected(path);
      return id;
    });
  }

  private async findUsers(identity: SubjectIdentity): Promise<Found> {
    const own = identity.userId ? await this.getUser(identity.userId) : undefined;
    const forms = emailForms(
      identity.email,
      typeof own?.email === 'string' ? own.email : undefined,
    );
    const byEmail = new Set<string>();
    for (const email of forms) for (const id of await this.idsByEmail(email)) byEmail.add(id);

    const targets = new Set<string>();
    if (own && identity.userId) targets.add(identity.userId);
    // A person said that these are the same person too. They must be among what was found, so that
    // a mistyped id cannot reach somebody else.
    for (const id of idList(identity.otherUserIds)) {
      if (!byEmail.has(id) && !targets.has(id))
        throw new StonekeepError(
          'SAFETY',
          `${this.name}: an id in otherUserIds is not an account with the e-mail of this person`,
        );
      targets.add(id);
    }
    const unsaid = !identity.userId && targets.size === 0;
    if (unsaid && byEmail.size === 1) for (const id of byEmail) targets.add(id);
    return {
      targets: [...targets],
      others: forms.length === 0 ? null : [...byEmail].filter((id) => !targets.has(id)).length,
      undecided: unsaid && byEmail.size > 1 ? byEmail.size : 0,
    };
  }

  async precheck(identity: SubjectIdentity): Promise<readonly ProviderBlock[]> {
    if (!identity.userId && !identity.email) return [];
    const { undecided } = await this.findUsers(identity);
    if (undecided === 0) return [];
    return [
      {
        code: 'several_records',
        messagePl:
          `Adres e-mail tej osoby ma w Auth0 więcej niż jedno konto (${undecided}). ` +
          'Nie wiadomo, które należą do niej, więc żadnego nie usunięto. ' +
          'Sprawdź je w panelu Auth0 (szukaj po adresie e-mail) i podaj numery należące do tej osoby: --saas-identity-env ' +
          `${this.name}.otherUserIds=NAZWA_ZMIENNEJ (kilka oddziel przecinkiem).`,
      },
    ];
  }

  async erase(
    identity: SubjectIdentity,
    _mode: string,
    { dryRun }: { dryRun: boolean },
  ): Promise<SaasOutcome> {
    if (!identity.userId && !identity.email) {
      return {
        status: 'skipped',
        steps: [],
        retained: [],
        coverage: [
          {
            resource: 'user',
            state: 'missing_identifier',
            reason: 'identifier_not_available',
            count: null,
          },
        ],
        note: 'brak identyfikatora tej osoby w Auth0',
      };
    }
    const found = await this.findUsers(identity);
    const ids = found.targets;
    let unconfirmed = 0;
    if (!dryRun) {
      for (const id of ids) {
        // 204 on success. The user was found a moment ago and 404 is not documented here, so it is
        // not a confirmation. If the user is really gone, the next run finds nobody.
        const r = await this.http.request({
          method: 'DELETE',
          path: '/api/v2/users/{id}',
          params: { id },
          allowStatus: [404],
          proves: ({ status }) => status === 204,
        });
        if (r.status === 404) unconfirmed++;
      }
    }
    const coverage: ResourceCoverage[] = [];
    const confirmed = ids.length - unconfirmed;
    if (confirmed > 0 || (identity.userId && unconfirmed === 0))
      coverage.push(coverageOfFound('user', confirmed, dryRun));
    if (unconfirmed > 0)
      coverage.push({
        resource: 'user',
        state: 'unknown',
        reason: 'not_measured',
        count: unconfirmed,
      });
    if (found.undecided > 0) coverage.push(open('user', 'several_records', found.undecided));
    else
      coverage.push(
        found.others === null
          ? open('other_user', 'others_not_searched')
          : found.others > 0
            ? open('other_user', 'other_records', found.others)
            : coverageOfFound('other_user', 0, dryRun),
      );
    if (!identity.userId)
      coverage.push({
        resource: 'user',
        state: 'unknown',
        reason: 'search_not_conclusive',
        count: null,
      });
    return {
      status: 'succeeded',
      steps: [{ action: 'delete', resource: 'user', count: ids.length }],
      retained: [],
      coverage,
      ...(ids.length === 0
        ? {
            note:
              found.undecided > 0
                ? 'ten adres e-mail ma w Auth0 kilku użytkowników; nikogo nie usunięto'
                : 'nie ma takiego użytkownika w Auth0 (usunięty wcześniej albo nigdy go nie było)',
          }
        : {}),
    };
  }
}

export const auth0Plugin: SaasPlugin<Auth0Config> = {
  type: 'auth0',
  description: 'Auth0: delete the user identity profile via the Management API',
  configSchema: auth0ConfigSchema,
  capabilities: auth0Capabilities,
  async create(config, ctx) {
    const c = config.credentials;
    const credentials: Credentials =
      'token' in c
        ? { kind: 'token', token: await ctx.secrets.resolve(c.token) }
        : {
            kind: 'client',
            clientId: await ctx.secrets.resolve(c.clientId),
            clientSecret: await ctx.secrets.resolve(c.clientSecret),
          };
    if (credentials.kind === 'token' && credentials.token.reveal().split('.').length !== 3) {
      throw new StonekeepError(
        'CONFIG',
        `${credentials.token.ref} is not a JWT (Management API tokens are JWTs)`,
      );
    }
    if (
      credentials.kind === 'client' &&
      !/^[A-Za-z0-9]{16,64}$/.test(credentials.clientId.reveal())
    ) {
      throw new StonekeepError(
        'CONFIG',
        `${credentials.clientId.ref} does not look like an Auth0 client id`,
      );
    }
    return new Auth0Connector(config, credentials, ctx);
  },
};
