import { StonekeepError } from '@stonekeep/core';
import { z } from 'zod';
import { auth0Capabilities } from '../capabilities/auth0.js';
import { coverageOfFound, type ResourceCoverage } from '../coverage.js';
import { HttpClient, safeCode } from '../http.js';
import { secretRefSchema, type Secret } from '../secrets.js';
import {
  baseEntrySchema,
  columnsOf,
  identityColumnSchema,
  personColumns,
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
  ALL_HERS,
  askWhose,
  basisOf,
  beyond,
  decidedPl,
  emailForms,
  everyPlace,
  formsPl,
  fullName,
  idList,
  open,
  restOf,
  whoseOf,
  without,
  whyPl,
  type Candidate,
  type Whose,
} from './shared.js';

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
      .object({
        userId: identityColumnSchema.optional(),
        email: identityColumnSchema.optional(),
        ...personColumns,
      })
      .strict()
      .refine(
        (i) => i.userId !== undefined || i.email !== undefined,
        'map at least one of userId or email',
      ),
    /**
     * Defaults to https://<domain>/api/v2/. With a custom domain it has to be given: the audience of
     * the Management API is always the address of the tenant itself
     * (https://auth0.com/docs/customize/custom-domains/configure-features-to-use-custom-domains, read 2026-12-26).
     */
    audience: z.string().url().optional(),
  })
  .strict()
  .superRefine((c, ctx) => {
    if ('clientId' in c.credentials && c.audience === undefined && !/\.auth0\.com$/i.test(c.domain))
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['audience'],
        message:
          'a custom domain needs the audience of the tenant, e.g. https://acme.eu.auth0.com/api/v2/ ' +
          '(przy własnej domenie wpisz audience z adresem dzierżawy Auth0)',
      });
  });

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
  /** With her address, and a person said earlier that they are somebody else's. */
  decided: number;
  /** Accounts with the e-mail that may be somebody else's. Then `targets` is empty. */
  undecided: number;
  why?: Whose['why'];
  kinds?: Whose['kinds'];
  missing?: Whose['missing'];
}

type Credentials =
  { kind: 'client'; clientId: Secret; clientSecret: Secret } | { kind: 'token'; token: Secret };

/**
 * What a deleted profile may leave at Auth0 and what the program does not look into: the logs of
 * the tenant (kept 1 to 30 days), sessions and refresh tokens, memberships in organizations.
 */
const STAYING = ['log', 'session', 'organization_member'] as const;

class Auth0Connector implements SaasConnector {
  readonly type = 'auth0';
  readonly name: string;
  readonly identityColumns: Readonly<Record<string, string>>;
  readonly compareColumns: Readonly<Record<string, string>>;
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
    ({ identityColumns: this.identityColumns, compareColumns: this.compareColumns } = columnsOf(
      config.identity,
    ));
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
  private async usersByEmail(email: string): Promise<Candidate[]> {
    const path = '/api/v2/users-by-email';
    const { body } = await this.http.request({ method: 'GET', path, query: { email } });
    if (!Array.isArray(body)) throw this.unexpected(path);
    return body.map((u: unknown) => {
      const user = u as Partial<Record<string, unknown>> | null;
      const id = user?.['user_id'];
      if (typeof id !== 'string' || id === '') throw this.unexpected(path);
      // The search is by the exact address. An account with another address, or with none, was not
      // asked for: her name on it proves nothing, and it must never be deleted.
      const address = user?.['email'];
      if (
        typeof address !== 'string' ||
        address.trim().toLowerCase() !== email.trim().toLowerCase()
      )
        throw this.unexpected(path);
      // Auth0 puts the address into `name` when it knows no name. `whose` takes that for no name.
      const names = [user?.['name'], fullName(user?.['given_name'], user?.['family_name'])];
      return {
        id,
        name: names,
        phones: [user?.['phone_number']],
      };
    });
  }

  private async findUsers(identity: SubjectIdentity, known?: RecordHistory): Promise<Found> {
    const own = identity.userId ? await this.getUser(identity.userId) : undefined;
    const forms = emailForms(
      identity.email,
      typeof own?.email === 'string' ? own.email : undefined,
    );
    const byEmail = new Map<string, Candidate>();
    for (const email of forms)
      for (const user of await this.usersByEmail(email)) byEmail.set(user.id, user);

    const targets = new Set<string>();
    if (own && identity.userId) targets.add(identity.userId);
    // A person said that these are the same person too. They must be among what was found, so that
    // a mistyped id cannot reach somebody else.
    const named = idList(identity.otherUserIds);
    for (const id of named.filter((n) => n !== ALL_HERS)) {
      if (!byEmail.has(id) && !targets.has(id))
        throw new StonekeepError(
          'SAFETY',
          `${this.name}: an id in otherUserIds is not an account with the e-mail of this person`,
        );
      targets.add(id);
    }
    const found = whoseOf(
      [...byEmail.values()],
      identity,
      {
        linked: identity.userId !== undefined,
        hers: [...targets, ...named.filter((n) => n === ALL_HERS)],
        others: idList(identity.notUserIds),
        said: named.length > 0,
      },
      known,
    );
    for (const id of found.hers) targets.add(id);
    for (const id of targets)
      known?.picks(id, id === identity.userId ? 'linked' : basisOf(found, id), 'delete');
    return {
      targets: [...targets],
      others: forms.length === 0 ? null : found.others,
      decided: found.decided,
      undecided: found.undecided,
      why: found.why,
      kinds: found.kinds,
      missing: found.missing,
    };
  }

  async precheck(
    identity: SubjectIdentity,
    known?: RecordHistory,
  ): Promise<readonly ProviderBlock[]> {
    if (!identity.userId && !identity.email) return [];
    const found = await this.findUsers(identity, known);
    return askWhose(
      { ...found, hers: [], others: 0 },
      {
        service: 'Auth0',
        record: 'konto',
        look: 'szukaj po adresie e-mail',
        connector: this.name,
        field: 'otherUserIds',
        not: 'notUserIds',
      },
    );
  }

  async erase(
    identity: SubjectIdentity,
    _mode: string,
    { dryRun, known }: { dryRun: boolean; known?: RecordHistory },
  ): Promise<SaasOutcome> {
    if (!identity.userId && !identity.email) {
      return {
        status: 'skipped',
        steps: [],
        retained: [],
        coverage: everyPlace(
          ['user', 'other_user'].map(without('no_identifier', dryRun)),
          STAYING.map(beyond),
        ),
        note: 'brak identyfikatora tej osoby w Auth0',
      };
    }
    const found = await this.findUsers(identity, known);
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
    if (found.undecided > 0)
      coverage.push(
        open(
          'user',
          found.undecided > 1 ? 'several_records' : 'owner_not_confirmed',
          found.undecided,
        ),
      );
    else
      coverage.push(
        ...(found.others === null
          ? [open('other_user', 'others_not_searched')]
          : restOf('other_user', { others: found.others, decided: found.decided }, dryRun)),
      );
    if (!identity.userId)
      coverage.push({
        resource: 'user',
        state: 'unknown',
        reason: 'search_not_conclusive',
        count: null,
      });
    // Several accounts and nobody knows whose: the other accounts are the same open question.
    if (found.undecided > 0)
      coverage.push(
        open('other_user', found.undecided > 1 ? 'several_records' : 'owner_not_confirmed'),
      );
    // Sessions and memberships hang on an account. An id that Auth0 does not know has none; after
    // a deletion, and after a search by the address alone, nobody has looked.
    const none = identity.userId !== undefined && ids.length === 0 && found.undecided === 0;
    if (none)
      for (const r of ['session', 'organization_member'])
        coverage.push(coverageOfFound(r, 0, dryRun));
    return {
      status: 'succeeded',
      steps: [{ action: 'delete', resource: 'user', count: ids.length }],
      retained: [],
      coverage: everyPlace(coverage, STAYING.map(beyond)),
      ...(ids.length === 0
        ? {
            note:
              found.undecided > 0
                ? `nie wiadomo, czy konto Auth0 z tym adresem należy do tej osoby${whyPl(found)}; nikogo nie usunięto${decidedPl(found.decided)}`
                : `nie ma takiego użytkownika w Auth0 (usunięty wcześniej albo nigdy go nie było)${formsPl(identity.email)}${decidedPl(found.decided)}`,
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
