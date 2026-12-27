/**
 * Plugin contract suite: the rules every connector plugin must follow, run against a local fake.
 *
 * Usage (see contract.test.ts): call `describePluginContract({...})` once per plugin. The suite
 * puts one msw handler in front of the plugin's fake. That handler records every request and can
 * inject the failures a provider produces (401, 403, 404 with another meaning, 429, 5xx, a lost
 * connection after the write was applied, a timeout, a body of another shape).
 *
 * A fake is not the provider. Passing this suite shows that the plugin handles these failures the
 * way the rules require; it says nothing about what the real provider answers. Every check on
 * "what a 404 means" is only as good as the fake and the documentation behind it.
 *
 * Rules checked (ids appear in test names; `knownDefects` marks one as a defect of the plugin that
 * is tracked elsewhere, the check then runs as an expected failure and turns red when fixed):
 *  - invariants, on every run: coverage present and well formed; resources declared in
 *    `capabilities`; `executed` only after a write was acknowledged with 2xx and only for a
 *    resource whose erase is implemented; no identity value, secret or response text in outcomes,
 *    errors or log events; unsubscribe never reported as erase.
 *  - caps.*: capabilities are declared and consistent.
 *  - dry run performs no writes (token requests excepted).
 *  - auth/rate/server/network: 401, 403, 429 (Retry-After), 5xx, lost connections.
 *  - notfound.*: a record that is absent vs a wrong path vs an undocumented 404.
 *  - write_lost.*: the write reached the provider but the answer never came back.
 *  - ambiguity, pagination, body: ambiguous matches, incomplete lists, unrecognised bodies.
 *  - idempotent.erase_twice, verify.no_proof.
 *  - export.*: a copy is read-only, holds nobody else's records and no secret.
 */
import { getResponse, http, HttpResponse, delay, type RequestHandler } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, beforeAll, describe, expect, it, type TestContext } from 'vitest';
import {
  COVERAGE_REASONS,
  COVERAGE_STATES,
  HttpError,
  assessRequest,
  defaultSecretResolver,
  describeError,
  pluginCapabilitiesSchema,
  supportOf,
  OPERATIONS,
  type CoverageState,
  type HttpEvent,
  type PluginCapabilities,
  type ProviderCopy,
  type RequestAssessment,
  type ResourceCoverage,
  type SaasConnector,
  type SaasOutcome,
  type SaasPlugin,
  type SubjectIdentity,
} from '../src/index.js';
import { testHttp } from './fakes.js';

/** Text a provider might echo in an error body. It must never reach outcomes, errors or logs. */
export const LEAK_MARKER = 'RESPONSE TEXT MARKER 4f2a91 jane.doe@example.com';

export interface RequestInfo {
  method: string;
  path: string;
  search: string;
}
export type Match = (request: RequestInfo) => boolean;

/** A failure injected in front of the fake. */
export interface FaultRule {
  match: Match;
  /** How many matching requests it applies to. Default: all of them. */
  times?: number;
  /** Answer without reaching the provider. Without `body`/`raw`, a body with LEAK_MARKER is used. */
  respond?: {
    status: number;
    headers?: Record<string, string>;
    body?: unknown;
    /** Sent as it is, with `contentType` (default text/html). */
    raw?: string;
    contentType?: string;
  };
  /** The connection fails before the provider sees the request. */
  networkError?: boolean;
  /** The provider applies the request, then the answer is lost (`drop`) or comes too late (`stall`). */
  afterReachingProvider?: 'drop' | { stallMs: number };
}

export interface ContractFake {
  handlers: RequestHandler[];
  /** Serialisable state of the fake, to see whether a run changed anything. */
  snapshot?: () => unknown;
  /**
   * Records that still hold the person's data, per resource (the same names as in coverage).
   * A record that was erased must be gone from here (or no longer hold the data): a record that
   * only changed state, e.g. unsubscribed, stays. Required for plugins that write.
   */
  held?: () => Record<string, string[]>;
}

/** What proves that the plugin really does an operation. Several entries mean "any of them". */
export type Evidence =
  | { request: { method: string; path: RegExp; afterWrite?: boolean } }
  | { step: { action: RegExp; resource?: string } }
  | { coverage: { state: CoverageState; resource?: string } }
  /** A record of this kind is in the copy for the person. */
  | { copy: string };

export interface ContractOptions {
  plugin: SaasPlugin;
  /** Raw config entry, as in the `saas:` list. */
  entry: Record<string, unknown>;
  /** Environment the `env:` references in the entry resolve against. Its values must not leak. */
  env: Record<string, string>;
  /** A subject that exists in the fake and is addressed by an exact provider id where one exists. */
  identity: SubjectIdentity;
  /** A fresh fake per call. */
  fake: () => ContractFake;
  /**
   * `erase`: erase sends writes to the provider. `none`: it must never send one (a plugin that
   * only names a manual step).
   */
  writes: 'erase' | 'none';
  /** Token requests: the only POSTs allowed in a dry run. */
  isToken?: Match;
  /** A search that the service takes by POST. It changes nothing there, so it is no write. */
  isRead?: Match;
  /** A subject the fake does not know. */
  absent?: { identity: SubjectIdentity; expect: 'no_match' | 'not_executed' };
  notFound?: {
    /** 404 that means "wrong path / audience / API version", not "no such record". */
    wrongPath?: { identity?: SubjectIdentity; rules: FaultRule[] };
    /** 404 the provider does not document for this call. */
    undocumented?: { identity?: SubjectIdentity; rules: FaultRule[] };
  };
  /** Several records for one non-exact identifier (e.g. one e-mail, several accounts). */
  ambiguous?: { identity: SubjectIdentity; fake: () => ContractFake };
  /** Lists whose `has_more` never turns false. */
  incomplete?: { name: string; identity?: SubjectIdentity; rules: FaultRule[] }[];
  /** A write that was applied, then the answer is lost for the second record on. Needs 2+ writes. */
  partial?: { identity: SubjectIdentity; fake: () => ContractFake };
  /** More runs that show what the plugin does (e.g. a subject with BLIK tokens), for `evidence`. */
  extraRuns?: { identity: SubjectIdentity; fake: () => ContractFake }[];
  /**
   * `"<resource>.<operation>"` -> the observed request, step or coverage that proves it. Every
   * operation with `implemented: true` in the capabilities needs an entry that is observed in the
   * suite's runs; an entry for an operation declared as not implemented must NOT be observed; and
   * every acknowledged write must be explained by an entry.
   */
  evidence?: Record<string, Evidence | Evidence[]>;
  /**
   * Two operations that are shown by the same observed request (e.g. search and export by one GET)
   * need a reason: key `"<resource>.<op>|<resource>.<op>"` (sorted) -> why they really are one call.
   */
  sharedEvidence?: Record<string, string>;
  /** One write may change several records (a batch call); switches off "executed <= writes". */
  bulkWrites?: boolean;
  /** `check id -> why this scenario does not apply to the plugin`. Shown as an explicit skip. */
  notApplicable?: Record<string, string>;
  /** `check id -> why`. The check runs as an expected failure. */
  knownDefects?: Record<string, string>;
}

// ----------------------------------------------------------------------------------------------

interface Seen extends RequestInfo {
  /** The fake processed it. */
  reached: boolean;
  /** The plugin received the fake's answer (not dropped, not too late). */
  acked: boolean;
  status?: number;
  /** An injected failure applied to it. */
  faulted: boolean;
  unhandled: boolean;
}

type Settled =
  { ok: true; outcome?: SaasOutcome; copy?: ProviderCopy } | { ok: false; error: unknown };

interface Run {
  results: Settled[];
  seen: Seen[];
  events: HttpEvent[];
  sleeps: number[];
  before: unknown;
  after: unknown;
}

interface RunOptions {
  rules?: FaultRule[];
  fake?: ContractFake;
  identity?: SubjectIdentity;
  dryRun?: boolean;
  op?: 'erase' | 'verify' | 'export';
  /** Verify first, then erase (to see that a good credential check proves nothing). */
  verifyFirst?: boolean;
  repeat?: number;
  timeoutMs?: number;
}

const PLAIN_GET: Match = (r) => r.method === 'GET';
const ANY: Match = () => true;
/** Rules for the suites in contract.test.ts. */
export const on = { get: PLAIN_GET, any: ANY } as const;

export const faultBody = (): Record<string, unknown> => ({
  error: { type: 'api_error', code: 'provider_error', message: LEAK_MARKER },
  message: LEAK_MARKER,
  detail: LEAK_MARKER,
  error_description: LEAK_MARKER,
  status: { statusCode: 'ERROR', codeLiteral: LEAK_MARKER },
});

const states = (o: SaasOutcome): CoverageState[] => (o.coverage ?? []).map((c) => c.state);
const shape = (o: SaasOutcome): string =>
  (o.coverage ?? [])
    .map((c) => `${c.resource}|${c.state}|${c.reason}|${String(c.count)}`)
    .sort()
    .join('\n');

export function describePluginContract(o: ContractOptions): void {
  const type = o.plugin.type;
  const isToken: Match = o.isToken ?? (() => false);
  const isWrite = (s: RequestInfo): boolean =>
    s.method !== 'GET' && s.method !== 'HEAD' && !isToken(s) && o.isRead?.(s) !== true;
  const WRITE: Match = isWrite;
  /** A read: a GET, or a search that the service takes by POST. */
  const GET: Match = (r) => r.method === 'GET' || o.isRead?.(r) === true;

  interface Active {
    fake: ContractFake;
    seen: Seen[];
    rules: (FaultRule & { used: number })[];
  }
  let active: Active | undefined;

  async function dispatch(request: Request): Promise<Response | undefined> {
    const a = active;
    if (!a) return undefined;
    const url = new URL(request.url);
    const info: RequestInfo = { method: request.method, path: url.pathname, search: url.search };
    const seen: Seen = {
      ...info,
      reached: false,
      acked: false,
      faulted: false,
      unhandled: false,
    };
    a.seen.push(seen);
    const rule = a.rules.find((r) => r.match(info) && r.used < (r.times ?? Infinity));
    if (rule) {
      rule.used++;
      if (rule.networkError) {
        seen.faulted = true;
        return HttpResponse.error();
      }
      if (rule.respond) {
        const { status, headers, body, raw, contentType } = rule.respond;
        seen.faulted = true;
        seen.status = status;
        if (raw !== undefined)
          return new Response(raw, {
            status,
            headers: { 'content-type': contentType ?? 'text/html', ...headers },
          });
        return HttpResponse.json((body ?? faultBody()) as Record<string, unknown>, {
          status,
          ...(headers ? { headers } : {}),
        });
      }
    }
    const response = await getResponse(a.fake.handlers, request.clone());
    if (!response) {
      seen.unhandled = true;
      return HttpResponse.json({ error: 'not served by the fake' }, { status: 599 });
    }
    seen.reached = true;
    seen.status = response.status;
    if (rule?.afterReachingProvider === 'drop') {
      seen.faulted = true;
      return HttpResponse.error();
    }
    if (rule?.afterReachingProvider) {
      seen.faulted = true;
      await delay(rule.afterReachingProvider.stallMs);
      return response;
    }
    seen.acked = true;
    return response;
  }

  const server = setupServer(http.all('*', ({ request }) => dispatch(request)));

  const identities = (): SubjectIdentity[] => [
    o.identity,
    ...(o.absent ? [o.absent.identity] : []),
    ...(o.ambiguous ? [o.ambiguous.identity] : []),
    ...(o.notFound?.wrongPath?.identity ? [o.notFound.wrongPath.identity] : []),
    ...(o.notFound?.undocumented?.identity ? [o.notFound.undocumented.identity] : []),
    ...(o.incomplete ?? []).flatMap((i) => (i.identity ? [i.identity] : [])),
  ];

  /** Secrets, identity values and provider text that must not appear in anything we report. */
  const forbidden = (): string[] => {
    const values = [
      ...Object.values(o.env),
      ...identities().flatMap((i) => Object.values(i)),
      LEAK_MARKER,
      'jane.doe@example.com',
    ].filter((v): v is string => typeof v === 'string' && v.length >= 6);
    return [...new Set(values.flatMap((v) => [v, encodeURIComponent(v)]))];
  };
  const leaksIn = (value: string): string[] =>
    forbidden()
      .filter((f) => value.includes(f))
      // Never print the value itself in a test failure.
      .map((f, i) => `forbidden value #${i} (${f.length} chars)`);

  const errorText = (e: unknown): string =>
    [
      String(e),
      e instanceof Error ? (e.stack ?? '') : '',
      JSON.stringify(e, e instanceof Error ? Object.getOwnPropertyNames(e) : undefined),
      JSON.stringify(describeError(e)),
    ].join('\n');

  async function execute(r: RunOptions = {}): Promise<Run> {
    const fake = r.fake ?? o.fake();
    const seen: Seen[] = [];
    const events: HttpEvent[] = [];
    const sleeps: number[] = [];
    active = { fake, seen, rules: (r.rules ?? []).map((x) => ({ ...x, used: 0 })) };
    const before = fake.snapshot?.();
    const heldBefore = fake.held?.();
    const config = o.plugin.configSchema.parse(o.entry);
    const connector: SaasConnector = await o.plugin.create(config, {
      secrets: defaultSecretResolver(o.env),
      logger: (e) => events.push(e),
      http: {
        ...testHttp(sleeps),
        ...(r.timeoutMs !== undefined ? { timeoutMs: r.timeoutMs } : {}),
      },
    });
    const results: Settled[] = [];
    const op = r.op ?? 'erase';
    if (r.verifyFirst) await connector.verifyCredentials();
    for (let i = 0; i < (r.repeat ?? 1); i++) {
      try {
        if (op === 'verify') {
          await connector.verifyCredentials();
          results.push({ ok: true });
        } else if (op === 'export') {
          if (!connector.export) return { results, seen, events, sleeps, before, after: before };
          results.push({ ok: true, copy: await connector.export(r.identity ?? o.identity) });
        } else {
          const outcome = await connector.erase(r.identity ?? o.identity, 'delete', {
            dryRun: r.dryRun ?? false,
          });
          results.push({ ok: true, outcome });
          assertOutcome(outcome, seen, r.dryRun ?? false);
          if (i === 0 && !(r.dryRun ?? false)) assertState(outcome, heldBefore, fake);
        }
      } catch (error) {
        // An assertion failure must stay one; only provider/plugin errors become results.
        if (error instanceof Error && error.name === 'AssertionError') throw error;
        results.push({ ok: false, error });
        expect(leaksIn(errorText(error)), 'identity, secret or response text in an error').toEqual(
          [],
        );
      }
    }
    expect(
      leaksIn(JSON.stringify(events)),
      'identity, secret or response text in log events',
    ).toEqual([]);
    expect(
      seen.filter((s) => s.unhandled).map((s) => `${s.method} ${s.path}`),
      'requests the fake does not serve (the plugin calls something it should not, or the fake is incomplete)',
    ).toEqual([]);
    const after = fake.snapshot?.();
    return { results, seen, events, sleeps, before, after };
  }

  const ackedWrites = (seen: readonly Seen[]): Seen[] =>
    seen.filter((s) => isWrite(s) && s.reached && s.acked && (s.status ?? 0) < 300);
  const reachedWrites = (seen: readonly Seen[]): Seen[] =>
    seen.filter((s) => isWrite(s) && s.reached);

  const WRITE_KEY = /\.(erase|restrict|unsubscribe)$/;
  /** A claim that records were changed: executed, or retained after a confirmed detach. */
  const isClaim = (c: ResourceCoverage): boolean =>
    c.state === 'executed' || (c.state === 'retained' && c.reason === 'detached_only');
  /** The write requests of each resource, from the evidence table. */
  const writeEvidence = (): { resource: string; key: string; method: string; path: RegExp }[] =>
    Object.entries(o.evidence ?? {})
      .filter(([k]) => WRITE_KEY.test(k))
      .flatMap(([k, e]) =>
        (Array.isArray(e) ? e : [e]).flatMap((x) =>
          'request' in x
            ? [
                {
                  resource: k.split('.')[0] ?? k,
                  key: k,
                  method: x.request.method,
                  path: x.request.path,
                },
              ]
            : [],
        ),
      );
  const ackedFor = (seen: readonly Seen[], resource: string): number =>
    ackedWrites(seen).filter((s) =>
      writeEvidence().some(
        (w) => w.resource === resource && w.method === s.method && w.path.test(s.path),
      ),
    ).length;

  /** What the outcome calls executed must be gone from the fake (or no longer hold the data). */
  function assertState(
    outcome: SaasOutcome,
    before: Record<string, string[]> | undefined,
    fake: ContractFake,
  ): void {
    const executed = (outcome.coverage ?? []).filter(isClaim);
    if (executed.length === 0) return;
    const after = fake.held?.();
    expect(
      before !== undefined && after !== undefined,
      'the outcome says executed, but the fake exposes no `held()` to check it against',
    ).toBe(true);
    for (const c of executed) {
      const was = before?.[c.resource];
      expect(
        was,
        `the fake's held() does not list resource "${c.resource}", so "executed" cannot be checked`,
      ).toBeDefined();
      const now = new Set(after?.[c.resource] ?? []);
      const gone = (was ?? []).filter((id) => !now.has(id)).length;
      expect(
        gone,
        `"${c.resource}" is reported as executed for ${String(c.count)} record(s), but ${gone} left the fake's held records (unsubscribed or untouched records stay)`,
      ).toBeGreaterThanOrEqual(c.count ?? 0);
    }
  }

  /** Rules that hold for every outcome the plugin returns, in every scenario. */
  function assertOutcome(outcome: SaasOutcome, seen: readonly Seen[], dryRun: boolean): void {
    const caps = o.plugin.capabilities;
    const coverage = outcome.coverage;
    expect(coverage, 'the outcome has no coverage').toBeDefined();
    expect((coverage ?? []).length, 'coverage is empty').toBeGreaterThan(0);
    for (const c of coverage ?? []) {
      const where = `coverage "${c.resource}"`;
      expect(COVERAGE_STATES, `${where}: unknown state`).toContain(c.state);
      expect(COVERAGE_REASONS, `${where}: unknown reason`).toContain(c.reason);
      expect(
        c.count === null || (Number.isInteger(c.count) && c.count >= 0),
        `${where}: count must be null or a non-negative integer`,
      ).toBe(true);
      if (!dryRun) expect(c.reason, `${where}: dry_run reason in a real run`).not.toBe('dry_run');
      if (dryRun) expect(c.state, `${where}: executed in a dry run`).not.toBe('executed');
      if (caps)
        expect(
          caps.resources.map((r) => r.resource),
          `${where} is not declared in capabilities.resources`,
        ).toContain(c.resource);
    }
    // coverage.ts treats a state/reason pair it does not allow as `invalid_report`: no claim at all.
    if (coverage)
      expect(
        assessRequest({
          dryRun,
          connectors: [{ connector: type, type, status: outcome.status, coverage }],
        })
          .resources.filter((x) => x.reason === 'invalid_report')
          .map((x) => x.resource),
        'coverage entries with a contradictory state/reason/count (see ALLOWED in coverage.ts)',
      ).toEqual([]);
    const executed = (coverage ?? []).filter((c) => c.state === 'executed');
    if (executed.length > 0)
      expect(
        ackedWrites(seen).length,
        'coverage says executed but no write was acknowledged with 2xx',
      ).toBeGreaterThan(0);
    if (!o.bulkWrites && o.evidence) {
      // Per resource: one confirmed write of another resource must not cover a lost one.
      const perResource = new Map<string, number>();
      for (const c of coverage ?? [])
        if (isClaim(c))
          perResource.set(c.resource, (perResource.get(c.resource) ?? 0) + (c.count ?? 0));
      for (const [resource, claimed] of perResource)
        expect(
          claimed,
          `"${resource}": more records are claimed (executed or detached) than writes of this resource were acknowledged`,
        ).toBeLessThanOrEqual(ackedFor(seen, resource));
    }
    if (!o.bulkWrites) {
      const claimed = executed.reduce((n, c) => n + (c.count ?? 0), 0);
      expect(
        claimed,
        'more records are reported as executed than writes were acknowledged (a lost or failed write counted as done)',
      ).toBeLessThanOrEqual(ackedWrites(seen).length);
    }
    if (caps) {
      for (const c of executed)
        expect(
          supportOf(caps, c.resource, 'erase').implemented,
          `"${c.resource}" is reported as executed but capabilities do not declare erase as implemented`,
        ).toBe(true);
      for (const s of outcome.steps) {
        const eraseLike = /delete|erase|anonymi|remove|destroy/i.test(s.action);
        if (eraseLike && s.count > 0)
          expect(
            supportOf(caps, s.resource, 'erase').implemented,
            `step "${s.action} ${s.resource}" is an erasure that capabilities do not declare`,
          ).toBe(true);
      }
    }
    for (const s of outcome.steps) {
      if (/unsubscribe|archive|opt.?out/i.test(s.action))
        expect(
          executed.map((c) => c.resource),
          `unsubscribing "${s.resource}" is reported as executed erasure`,
        ).not.toContain(s.resource);
    }
    expect(
      leaksIn(JSON.stringify(outcome)),
      'identity, secret or response text in the outcome',
    ).toEqual([]);
  }

  const first = (r: Run): Settled => {
    const s = r.results[0];
    if (!s) throw new Error('the run produced no result');
    return s;
  };
  /** The outcome, or a failure naming what was thrown (never the message). */
  const outcomeOf = (r: Run, i = 0): SaasOutcome => {
    const s = r.results[i];
    if (!s?.ok || !s.outcome)
      throw new Error(
        `expected an outcome, got ${s && !s.ok ? describeError(s.error).message : 'none'}`,
      );
    return s.outcome;
  };
  const assess = (r: Settled, dryRun = false): RequestAssessment =>
    assessRequest({
      dryRun,
      connectors: [
        {
          connector: type,
          type,
          status: r.ok ? (r.outcome?.status ?? 'succeeded') : 'failed',
          ...(r.ok && r.outcome?.coverage ? { coverage: r.outcome.coverage } : {}),
        },
      ],
    });
  /** Either a thrown error or an outcome that is not a claim of success. */
  const notAClaim = (r: Run, forbiddenStates: readonly CoverageState[], what: string): void => {
    const s = first(r);
    if (!s.ok) return;
    const bad = (s.outcome ? states(s.outcome) : []).filter((x) => forbiddenStates.includes(x));
    expect(bad, `${what}: reported as ${bad.join(', ')}`).toEqual([]);
  };
  const needsWrites = (): boolean => o.writes === 'erase';

  const knownDefects = o.knownDefects ?? {};
  let current: TestContext | undefined;
  /** Explicit skip with a reason; never a silent pass. */
  const skip = (reason: string): never => {
    if (!current) throw new Error('skip outside a test');
    return current.skip(reason);
  };
  const check = (id: string, title: string, fn: () => Promise<void> | void): void => {
    const known = knownDefects[id];
    const t = known !== undefined ? it.fails : it;
    t(`${id}: ${title}${known !== undefined ? ` [known defect: ${known}]` : ''}`, async (ctx) => {
      current = ctx;
      await fn();
    });
  };
  /** A fixture the scenario needs: missing means a skip with the declared reason, or a failure. */
  const fixture = <T>(id: string, cfg: T | undefined): T => {
    if (cfg !== undefined) return cfg;
    const why = o.notApplicable?.[id];
    if (why !== undefined) return skip(`not applicable: ${why}`);
    throw new Error(
      `scenario ${id} has no fixture: configure it in describePluginContract or declare notApplicable["${id}"] with the reason`,
    );
  };

  describe(`plugin contract: ${type}`, () => {
    beforeAll(() => {
      server.listen({ onUnhandledRequest: 'error' });
    });
    afterAll(() => {
      active = undefined;
      server.close();
    });

    describe('capabilities', () => {
      check('caps.declared', 'the plugin declares capabilities', () => {
        const caps = o.plugin.capabilities;
        if (!caps)
          throw new Error(
            `plugin "${type}" has no \`capabilities\`: declare them in src/capabilities/${type}.ts ` +
              'and set `capabilities` on the plugin object (see templates/example-plugin.ts). ' +
              'Without it every outcome counts as unknown.',
          );
        const parsed = pluginCapabilitiesSchema.safeParse(caps);
        expect(
          parsed.success ? [] : parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
          'capabilities do not match pluginCapabilitiesSchema',
        ).toEqual([]);
      });

      check('caps.consistent', 'capabilities agree with what the plugin does', async () => {
        const caps: PluginCapabilities | undefined = o.plugin.capabilities;
        if (!caps) throw new Error(`plugin "${type}" has no \`capabilities\` (see caps.declared)`);
        const dry = await execute({ dryRun: true });
        const real = await execute();
        if (caps.dryRun === 'no_calls')
          expect(dry.seen.length, 'dryRun is declared no_calls but requests were sent').toBe(0);
        else
          expect(
            reachedWrites(dry.seen).map((s) => `${s.method} ${s.path}`),
            'dryRun is declared reads_only but a write was sent',
          ).toEqual([]);
        // Every field the connector maps to a column has a stated match quality.
        const connector = await o.plugin.create(o.plugin.configSchema.parse(o.entry), {
          secrets: defaultSecretResolver(o.env),
        });
        expect(
          Object.keys(connector.identityColumns).filter(
            (f) => !caps.matching.some((m) => m.field === f),
          ),
          'identity fields without a `matching` declaration',
        ).toEqual([]);
        // Declared erase must show up in what the run reports.
        const reported = new Set(outcomeOf(real).coverage?.map((c) => c.resource));
        expect(
          caps.resources
            .filter((r) => r.operations.erase?.implemented === true && !reported.has(r.resource))
            .map((r) => r.resource),
          'resources declared as erased but never reported in coverage',
        ).toEqual([]);
        expect(outcomeOf(dry).coverage?.length).toBeGreaterThan(0);
      });
    });

    describe('baseline', () => {
      check(
        'baseline.erase',
        'a real run finds the subject and reports typed coverage',
        async () => {
          const r = await execute();
          const out = outcomeOf(r);
          expect(out.coverage?.length).toBeGreaterThan(0);
          if (needsWrites()) {
            expect(ackedWrites(r.seen).length, 'no write was sent').toBeGreaterThan(0);
            expect(states(out)).toContain('executed');
          } else {
            expect(reachedWrites(r.seen).map((s) => `${s.method} ${s.path}`)).toEqual([]);
            expect(states(out)).not.toContain('executed');
          }
        },
      );

      check(
        'baseline.missing_identifier',
        'no identifier: typed, no request, no claim',
        async () => {
          const r = await execute({ identity: {} });
          const out = outcomeOf(r);
          expect(r.seen.filter((s) => !isToken(s)).map((s) => `${s.method} ${s.path}`)).toEqual([]);
          expect(out.status).toBe('skipped');
          expect(states(out)).not.toContain('executed');
          expect(states(out)).not.toContain('no_match');
        },
      );
    });

    describe('dry run', () => {
      check('dryrun.no_writes', 'performs no writes and changes nothing', async () => {
        const r = await execute({ dryRun: true });
        const out = outcomeOf(r);
        expect(
          r.seen.filter(isWrite).map((s) => `${s.method} ${s.path}`),
          'writes in a dry run (only token requests may be POSTed)',
        ).toEqual([]);
        expect(r.after).toEqual(r.before);
        expect(states(out)).not.toContain('executed');
        expect(assess({ ok: true, outcome: out }, true).canConfirm).toBe(false);
      });

      check('dryrun.same_resources', 'reports the same resources as a real run', async () => {
        const dry = outcomeOf(await execute({ dryRun: true }));
        const real = outcomeOf(await execute());
        const names = (x: SaasOutcome): string[] =>
          [...new Set((x.coverage ?? []).map((c) => c.resource))].sort();
        expect(names(dry)).toEqual(names(real));
      });
    });

    describe('401 and 403', () => {
      for (const status of [401, 403]) {
        check(`auth.${status}.verify`, `verifyCredentials fails on ${status}`, async () => {
          const r = await execute({
            op: 'verify',
            rules: [{ match: ANY, respond: { status } }],
          });
          const s = first(r);
          expect(s.ok, 'verifyCredentials accepted a refused credential').toBe(false);
          if (!s.ok && s.error instanceof HttpError) expect(s.error.status).toBe(status);
        });

        check(`auth.${status}.erase`, `erase does not claim anything on ${status}`, async () => {
          const r = await execute({ rules: [{ match: ANY, respond: { status } }] });
          expect(reachedWrites(r.seen)).toEqual([]);
          notAClaim(r, ['executed', 'no_match'], `${status} on every request`);
        });

        check(
          `auth.${status}.writes_only`,
          `writes refused with ${status}: not executed`,
          async () => {
            if (!needsWrites()) skip('the plugin sends no writes (writes: none)');
            // The credential check passes, the write is refused: verify is not proof of erasure.
            const r = await execute({
              verifyFirst: true,
              rules: [{ match: WRITE, respond: { status } }],
            });
            expect(ackedWrites(r.seen)).toEqual([]);
            const s = first(r);
            if (!s.ok) {
              if (s.error instanceof HttpError) expect(s.error.status).toBe(status);
              return;
            }
            expect(
              states(s.outcome ?? { status: 'skipped', steps: [], retained: [] }),
            ).not.toContain('executed');
            expect(assess(s).canConfirm).toBe(false);
          },
        );
      }
    });

    describe('404', () => {
      check(
        'notfound.absent',
        'a record that is not there is not an error and not a deletion',
        async () => {
          const absent = fixture('notfound.absent', o.absent);
          const r = await execute({ identity: absent.identity });
          const out = outcomeOf(r);
          expect(reachedWrites(r.seen).map((s) => `${s.method} ${s.path}`)).toEqual([]);
          expect(states(out)).not.toContain('executed');
          if (absent.expect === 'no_match') expect(states(out)).toContain('no_match');
        },
      );

      check('notfound.absent_dry_run', 'the same in a dry run', async () => {
        const absent = fixture('notfound.absent_dry_run', o.absent);
        const r = await execute({ identity: absent.identity, dryRun: true });
        const out = outcomeOf(r);
        expect(states(out)).not.toContain('planned');
        expect(states(out)).not.toContain('executed');
      });

      check(
        'notfound.wrong_path',
        '404 for a wrong path or audience is not "no such record"',
        async () => {
          const c = fixture('notfound.wrong_path', o.notFound?.wrongPath);
          const r = await execute({ rules: c.rules, identity: c.identity ?? o.identity });
          expect(reachedWrites(r.seen)).toEqual([]);
          notAClaim(r, ['no_match', 'executed'], '404 of a wrong path');
        },
      );

      check(
        'notfound.undocumented',
        'a 404 the provider does not document proves nothing',
        async () => {
          const c = fixture('notfound.undocumented', o.notFound?.undocumented);
          const r = await execute({ rules: c.rules, identity: c.identity ?? o.identity });
          expect(reachedWrites(r.seen)).toEqual([]);
          notAClaim(r, ['no_match', 'executed'], 'undocumented 404');
        },
      );
    });

    describe('429, 5xx and network errors', () => {
      for (const op of ['verify', 'erase'] as const) {
        check(
          `rate.retry_after.${op}`,
          'waits as asked by Retry-After, then succeeds',
          async () => {
            const base = await execute({ op });
            const r = await execute({
              op,
              rules: [
                {
                  match: GET,
                  times: 1,
                  respond: { status: 429, headers: { 'retry-after': '2' } },
                },
              ],
            });
            if (!base.seen.some(GET)) skip('the operation sends no GET');
            expect(r.sleeps, 'the plugin did not wait for Retry-After').toContain(2000);
            expect(first(r).ok).toBe(true);
            if (op === 'erase') expect(shape(outcomeOf(r))).toBe(shape(outcomeOf(base)));
          },
        );

        check(`rate.persistent.${op}`, 'gives up after the attempt limit', async () => {
          const base = await execute({ op });
          if (!base.seen.some(GET)) skip('the operation sends no GET');
          const r = await execute({ op, rules: [{ match: GET, respond: { status: 429 } }] });
          const s = first(r);
          expect(s.ok, 'a rate-limited read was reported as success').toBe(false);
          if (!s.ok && s.error instanceof HttpError) {
            expect(s.error.status).toBe(429);
            expect(s.error.attempts).toBe(4);
          }
          expect(reachedWrites(r.seen)).toEqual([]);
        });

        check(
          `rate.too_long.${op}`,
          'does not wait for a Retry-After beyond the limit',
          async () => {
            const base = await execute({ op });
            if (!base.seen.some(GET)) skip('the operation sends no GET');
            const r = await execute({
              op,
              rules: [{ match: GET, respond: { status: 429, headers: { 'retry-after': '600' } } }],
            });
            expect(first(r).ok).toBe(false);
            expect(r.sleeps).toEqual([]);
          },
        );

        check(`server.5xx_once.${op}`, 'a single 503 on a read is retried', async () => {
          const base = await execute({ op });
          if (!base.seen.some(GET)) skip('the operation sends no GET');
          const r = await execute({
            op,
            rules: [{ match: GET, times: 1, respond: { status: 503 } }],
          });
          expect(first(r).ok, '503 on an idempotent read was not retried').toBe(true);
          if (op === 'erase') expect(shape(outcomeOf(r))).toBe(shape(outcomeOf(base)));
        });

        check(
          `server.5xx_persistent.${op}`,
          'retries reads up to the limit, then fails',
          async () => {
            const base = await execute({ op });
            if (!base.seen.some(GET)) skip('the operation sends no GET');
            const r = await execute({ op, rules: [{ match: GET, respond: { status: 503 } }] });
            const s = first(r);
            expect(s.ok, 'persistent 5xx was reported as success').toBe(false);
            expect(r.seen.filter((x) => x.faulted).length, 'attempts on the failing read').toBe(4);
            expect(reachedWrites(r.seen)).toEqual([]);
            if (!s.ok && s.error instanceof HttpError) expect(s.error.status).toBe(503);
          },
        );

        check(
          `network.read_retried.${op}`,
          'a dropped connection on a read is retried',
          async () => {
            const base = await execute({ op });
            if (!base.seen.some(GET)) skip('the operation sends no GET');
            const r = await execute({ op, rules: [{ match: GET, times: 1, networkError: true }] });
            expect(first(r).ok).toBe(true);
            if (op === 'erase') expect(shape(outcomeOf(r))).toBe(shape(outcomeOf(base)));
          },
        );
      }

      check('rate.write_retry_after', '429 with Retry-After on a write is waited out', async () => {
        if (!needsWrites()) skip('the plugin sends no writes (writes: none)');
        const r = await execute({
          rules: [
            { match: WRITE, times: 1, respond: { status: 429, headers: { 'retry-after': '2' } } },
          ],
        });
        expect(r.sleeps).toContain(2000);
        expect(states(outcomeOf(r))).toContain('executed');
        expect(r.seen.filter((s) => s.faulted)).toHaveLength(1);
      });

      check(
        'server.5xx_write_persistent',
        'a persistent 5xx on a write is never executed',
        async () => {
          if (!needsWrites()) skip('the plugin sends no writes (writes: none)');
          const r = await execute({ rules: [{ match: WRITE, respond: { status: 503 } }] });
          expect(ackedWrites(r.seen)).toEqual([]);
          notAClaim(r, ['executed', 'no_match'], 'write failed with 503');
          const s = first(r);
          if (s.ok) expect(assess(s).canConfirm).toBe(false);
        },
      );

      check(
        'server.5xx_write_once',
        'a single 503 on a write ends in executed or in an error',
        async () => {
          if (!needsWrites()) skip('the plugin sends no writes (writes: none)');
          const r = await execute({
            rules: [{ match: WRITE, times: 1, respond: { status: 503 } }],
          });
          // Either the plugin retried (the write is idempotent) and was confirmed, or it failed.
          // Anything between is a claim without proof; assertOutcome checks the acknowledgement.
          const s = first(r);
          if (s.ok) expect(ackedWrites(r.seen).length).toBeGreaterThan(0);
        },
      );
    });

    describe('write applied, answer lost', () => {
      check(
        'write_lost.connection_dropped',
        'a dropped connection after the write is not "executed" and not "nothing happened"',
        async () => {
          if (!needsWrites()) skip('the plugin sends no writes (writes: none)');
          const fake = o.fake();
          const r = await execute({
            fake,
            rules: [{ match: WRITE, afterReachingProvider: 'drop' }],
          });
          const reached = reachedWrites(r.seen);
          expect(reached.length, 'the write never reached the fake').toBeGreaterThan(0);
          expect(ackedWrites(r.seen), 'no answer was delivered').toEqual([]);
          assertWriteLost(r);
        },
      );

      check(
        'write_lost.timeout',
        'a timeout after the write is not "executed" and not "nothing happened"',
        async () => {
          if (!needsWrites()) skip('the plugin sends no writes (writes: none)');
          const r = await execute({
            timeoutMs: 100,
            rules: [{ match: WRITE, afterReachingProvider: { stallMs: 400 } }],
          });
          expect(reachedWrites(r.seen).length).toBeGreaterThan(0);
          assertWriteLost(r);
        },
      );
    });

    function assertWriteLost(r: Run): void {
      const s = first(r);
      if (!s.ok) {
        // A thrown error becomes `error` in the request report: neither a success nor "no match".
        expect(assess(s).canConfirm).toBe(false);
        expect(assess(s).resources.map((x) => x.state)).toEqual(['error']);
        return;
      }
      const st = s.outcome ? states(s.outcome) : [];
      expect(st, 'the outcome claims a write that was never confirmed').not.toContain('executed');
      expect(st, 'the outcome says nothing was found although a write was sent').not.toContain(
        'no_match',
      );
      expect(st, 'the outcome says the write is only planned').not.toContain('planned');
      expect(
        st.some((x) => x === 'unknown' || x === 'error'),
        'a write of unknown result must be reported as unknown or error',
      ).toBe(true);
      expect(assess(s).canConfirm).toBe(false);
    }

    describe('matching and lists', () => {
      check(
        'ambiguity.several_matches',
        'several records for one identifier are not an exact match',
        async () => {
          const c = fixture('ambiguity.several_matches', o.ambiguous);
          const r = await execute({ fake: c.fake(), identity: c.identity });
          const s = first(r);
          if (!s.ok) {
            expect(reachedWrites(r.seen)).toEqual([]);
            return;
          }
          const st = s.outcome ? states(s.outcome) : [];
          expect(
            st.some((x) => x === 'unknown' || x === 'error' || x === 'manual_required'),
            'a non-exact search with several hits must leave the result open (unknown)',
          ).toBe(true);
        },
      );

      if ((o.incomplete ?? []).length === 0)
        check('pagination.incomplete', 'a list that never ends is not read as complete', () => {
          fixture('pagination.incomplete', undefined);
        });
      for (const [i, inc] of (o.incomplete ?? []).entries()) {
        check(
          `pagination.incomplete.${inc.name}`,
          'a list that never ends is not read as complete',
          async () => {
            const r = await execute({ rules: inc.rules, identity: inc.identity ?? o.identity });
            const s = first(r);
            if (!s.ok) {
              // Stopped before acting on a part of the list.
              expect(
                reachedWrites(r.seen),
                `incomplete list "${inc.name}" (#${i}): the plugin wrote before it knew the whole list`,
              ).toEqual([]);
              return;
            }
            const st = s.outcome ? states(s.outcome) : [];
            expect(
              st.some((x) => x === 'unknown' || x === 'error'),
              'an incomplete list must leave the result unknown',
            ).toBe(true);
            for (const c of s.outcome?.coverage ?? [])
              if (c.state === 'unknown') expect(c.count, 'an unmeasured count is null').toBeNull();
          },
        );
      }
    });

    describe('404 on a write, partial loss', () => {
      /** A rule that lets the first write path through and applies `rest` to every other write. */
      const afterFirstWrite = (rest: Omit<FaultRule, 'match'>): FaultRule => {
        let firstPath: string | undefined;
        return {
          ...rest,
          match: (r) => {
            if (!isWrite(r)) return false;
            // The record of a write may stand in the query, not in the path.
            firstPath ??= r.path + r.search;
            return r.path + r.search !== firstPath;
          },
        };
      };

      check(
        'write_404.all',
        '404 on every write is not executed, a good key proves nothing',
        async () => {
          if (!needsWrites()) skip('the plugin sends no writes (writes: none)');
          const r = await execute({
            verifyFirst: true,
            rules: [{ match: WRITE, respond: { status: 404 } }],
          });
          expect(ackedWrites(r.seen)).toEqual([]);
          notAClaim(r, ['executed'], '404 on every write');
          const s = first(r);
          if (s.ok) expect(assess(s).canConfirm).toBe(false);
        },
      );

      check(
        'write_404.first',
        '404 on the first write is not executed for that record',
        async () => {
          if (!needsWrites()) skip('the plugin sends no writes (writes: none)');
          let hit = false;
          const rule: FaultRule = {
            match: (r) => (hit ? false : isWrite(r) && (hit = true)),
            respond: { status: 404 },
          };
          const r = await execute({ verifyFirst: true, rules: [rule] });
          const s = first(r);
          if (!s.ok) return;
          // assertOutcome already compared executed counts with acknowledged writes and with the
          // records that left the fake; here the request must also stay open.
          const st = s.outcome ? states(s.outcome) : [];
          expect(
            st.some((x) => x === 'unknown' || x === 'error' || x === 'manual_required'),
            'a write answered with 404 must leave the result open',
          ).toBe(true);
        },
      );

      check(
        'write_lost.partial',
        'one write confirmed, the next ones lost: executed does not cover both',
        async () => {
          if (!needsWrites()) skip('the plugin sends no writes (writes: none)');
          const c = fixture('write_lost.partial', o.partial);
          const r = await execute({
            fake: c.fake(),
            identity: c.identity,
            rules: [afterFirstWrite({ afterReachingProvider: 'drop' })],
          });
          expect(ackedWrites(r.seen).length, 'the first write was not confirmed').toBeGreaterThan(
            0,
          );
          expect(reachedWrites(r.seen).length, 'no second write was sent').toBeGreaterThan(
            ackedWrites(r.seen).length,
          );
          const s = first(r);
          if (!s.ok) return;
          const st = s.outcome ? states(s.outcome) : [];
          expect(
            st.some((x) => x === 'unknown' || x === 'error'),
            'a lost write must leave part of the result unknown',
          ).toBe(true);
          expect(assess(s).canConfirm).toBe(false);
        },
      );
    });

    describe('one writing resource fails at a time', () => {
      const keys = writeEvidence();
      if (keys.length === 0 && o.writes === 'erase')
        check('write_fail.table', 'writing resources are listed in the evidence table', () => {
          throw new Error('o.evidence has no request evidence for erase/restrict/unsubscribe');
        });
      else if (keys.length === 0)
        check('write_fail.none', 'no writing resource to fail', () => {
          skip('the plugin sends no writes (writes: none)');
        });
      for (const w of keys)
        for (const mode of ['404', 'lost'] as const)
          check(
            `write_fail.${w.key}.${mode}.${w.method}`,
            `${mode === '404' ? 'a 404' : 'a lost answer'} on this write is not a claim for ${w.resource}`,
            async () => {
              const hits: Match = (r) => isWrite(r) && r.method === w.method && w.path.test(r.path);
              const base = await execute();
              if (!base.seen.some(hits)) skip('the baseline run does not send this write');
              const r = await execute({
                verifyFirst: true,
                rules: [
                  mode === '404'
                    ? { match: hits, respond: { status: 404 } }
                    : { match: hits, afterReachingProvider: 'drop' },
                ],
              });
              expect(ackedFor(r.seen, w.resource), 'the failing write was acknowledged').toBe(0);
              const s = first(r);
              if (!s.ok) return;
              const mine = (s.outcome?.coverage ?? []).filter((c) => c.resource === w.resource);
              expect(
                mine.filter(isClaim).map((c) => `${c.state}/${c.reason}`),
                `${w.resource} is claimed although its write failed`,
              ).toEqual([]);
              expect(
                mine.some((c) => c.state === 'unknown' || c.state === 'error'),
                `${w.resource}: a failed write must leave the resource unknown or error`,
              ).toBe(true);
            },
          );
    });

    describe('declaration against code', () => {
      check(
        'caps.evidence',
        'every implemented operation is shown by an observed request or step',
        async () => {
          const caps = o.plugin.capabilities;
          if (!caps)
            throw new Error(`plugin "${type}" has no \`capabilities\` (see caps.declared)`);
          const table = o.evidence ?? {};
          const runs: Run[] = [
            await execute(),
            await execute({ dryRun: true }),
            await execute({ op: 'export' }),
          ];
          if (o.ambiguous)
            runs.push(await execute({ fake: o.ambiguous.fake(), identity: o.ambiguous.identity }));
          if (o.absent) runs.push(await execute({ identity: o.absent.identity }));
          for (const x of o.extraRuns ?? [])
            runs.push(await execute({ fake: x.fake(), identity: x.identity }));

          const asList = (e: Evidence | Evidence[] | undefined): Evidence[] =>
            e === undefined ? [] : Array.isArray(e) ? e : [e];
          const observed = (e: Evidence): boolean =>
            runs.some((run) => {
              const outcomes = run.results.flatMap((x) => (x.ok && x.outcome ? [x.outcome] : []));
              if ('request' in e) {
                const firstAcked = run.seen.findIndex(
                  (s) => isWrite(s) && s.acked && (s.status ?? 0) < 300,
                );
                return run.seen.some(
                  (s, i) =>
                    s.reached &&
                    s.method === e.request.method &&
                    e.request.path.test(s.path) &&
                    (s.status ?? 0) < 400 &&
                    (!e.request.afterWrite || (firstAcked >= 0 && i > firstAcked)),
                );
              }
              if ('copy' in e)
                return run.results.some(
                  (x) => x.ok && x.copy?.records.some((r) => r.resource === e.copy),
                );
              if ('step' in e)
                return outcomes.some((out) =>
                  out.steps.some(
                    (st) =>
                      e.step.action.test(st.action) &&
                      (e.step.resource === undefined || e.step.resource === st.resource),
                  ),
                );
              return outcomes.some((out) =>
                (out.coverage ?? []).some(
                  (c) =>
                    c.state === e.coverage.state &&
                    (e.coverage.resource === undefined || e.coverage.resource === c.resource),
                ),
              );
            });

          const problems: string[] = [];
          const known = new Set<string>();
          for (const r of caps.resources)
            for (const op of OPERATIONS) {
              const sup = r.operations[op];
              const key = `${r.resource}.${op}`;
              known.add(key);
              if (!sup) continue;
              const list = asList(table[key]);
              if (sup.implemented) {
                if (list.length === 0)
                  problems.push(`${key}: implemented but no evidence is declared in the test`);
                else if (!list.some(observed))
                  problems.push(
                    `${key}: declared implemented, but no declared request/step was observed`,
                  );
              } else if (list.some(observed))
                problems.push(`${key}: declared NOT implemented, but its evidence was observed`);
              if (sup.verified === 'sandbox' || sup.verified === 'production')
                problems.push(
                  `${key}: verified "${sup.verified}" cannot be backed by this suite (a local fake): at most "mock"`,
                );
              if (op === 'erase' && sup.implemented)
                for (const e of list)
                  if (
                    ('request' in e &&
                      /unsubscribe|archive|opt.?out/i.test(e.request.path.source)) ||
                    ('step' in e && /unsubscribe|archive|opt.?out/i.test(e.step.action.source))
                  )
                    problems.push(`${key}: unsubscribe or archive offered as proof of erase`);
            }
          for (const key of Object.keys(table))
            if (!known.has(key))
              problems.push(`${key}: evidence for an operation not in the capabilities`);

          // One request must not prove two different operations without a stated reason.
          const implemented = [...known].filter((k) => {
            const [res, op] = k.split('.') as [string, (typeof OPERATIONS)[number]];
            return (
              caps.resources.find((x) => x.resource === res)?.operations[op]?.implemented === true
            );
          });
          const opOf = (k: string): string => k.split('.')[1] ?? '';
          const finger = (e: Evidence): string =>
            'request' in e
              ? `${e.request.method} ${e.request.path.source} ${String(e.request.afterWrite ?? false)}`
              : '';
          for (const a of implemented)
            for (const b of implemented) {
              if (a >= b || opOf(a) === opOf(b)) continue;
              const same = asList(table[a]).some(
                (x) => 'request' in x && asList(table[b]).some((y) => finger(x) === finger(y)),
              );
              if (same && o.sharedEvidence?.[`${a}|${b}`] === undefined)
                problems.push(
                  `${a} and ${b} are proved by the same request; explain it in sharedEvidence["${a}|${b}"]`,
                );
            }
          for (const run of runs)
            for (const [i, sn] of run.seen.entries()) {
              if (!sn.reached || (sn.status ?? 0) >= 400) continue;
              const firstAcked = run.seen.findIndex((x) => isWrite(x) && x.acked);
              const hit = implemented.filter((k) =>
                asList(table[k]).some(
                  (e) =>
                    'request' in e &&
                    e.request.method === sn.method &&
                    e.request.path.test(sn.path) &&
                    (!e.request.afterWrite || (firstAcked >= 0 && i > firstAcked)),
                ),
              );
              for (const a of hit)
                for (const b of hit)
                  if (a < b && opOf(a) !== opOf(b) && o.sharedEvidence?.[`${a}|${b}`] === undefined)
                    problems.push(
                      `one request (${sn.method} ${sn.path.replace(/[A-Za-z0-9|_-]{8,}/g, '{id}')}) proves ${a} and ${b}; explain it in sharedEvidence`,
                    );
            }

          // Every acknowledged write must belong to an operation that writes.
          const writing = Object.entries(table).filter(([k]) =>
            /\.(erase|unsubscribe|restrict)$/.test(k),
          );
          const unexplained = new Set<string>();
          for (const run of runs)
            for (const s of run.seen.filter((x) => isWrite(x) && x.acked))
              if (
                !writing.some(([, e]) =>
                  asList(e).some(
                    (x) =>
                      'request' in x &&
                      x.request.method === s.method &&
                      x.request.path.test(s.path),
                  ),
                )
              )
                unexplained.add(`${s.method} ${s.path.replace(/[A-Za-z0-9|_-]{8,}/g, '{id}')}`);
          for (const w of unexplained) problems.push(`write not explained by any evidence: ${w}`);

          expect(problems.join('\n'), 'declaration and code disagree').toBe('');
        },
      );

      // A place that the declaration names and a result does not would let a request read as
      // finished while data of hers may stay there. On an error the plugin throws and the whole
      // connector is one open row (`*`), so there is no result to look at.
      check(
        'caps.every_place',
        'every declared resource stands in every result: trial, real, nobody, no identifier',
        async () => {
          const caps = o.plugin.capabilities;
          if (!caps)
            throw new Error(`plugin "${type}" has no \`capabilities\` (see caps.declared)`);
          const cases: [string, RunOptions][] = [
            ['real run', {}],
            ['trial run', { dryRun: true }],
            ['no identifier', { identity: {} }],
            ['no identifier, trial run', { identity: {}, dryRun: true }],
          ];
          if (o.absent) {
            cases.push(['unknown person', { identity: o.absent.identity }]);
            cases.push([
              'unknown person, trial run',
              { identity: o.absent.identity, dryRun: true },
            ]);
          }
          if (o.ambiguous)
            cases.push([
              'several records',
              { fake: o.ambiguous.fake(), identity: o.ambiguous.identity },
            ]);
          for (const [i, x] of (o.extraRuns ?? []).entries())
            cases.push([`extra run ${i + 1}`, { fake: x.fake(), identity: x.identity }]);
          const problems: string[] = [];
          let looked = 0;
          for (const [name, options] of cases) {
            const run = await execute(options);
            for (const result of run.results) {
              if (!result.ok || !result.outcome) continue;
              looked++;
              const named = new Set((result.outcome.coverage ?? []).map((c) => c.resource));
              if (named.has('*')) continue;
              for (const r of caps.resources)
                if (!named.has(r.resource)) problems.push(`${name}: ${r.resource} is not named`);
            }
          }
          expect(looked, 'no result was looked at').toBeGreaterThan(0);
          expect(problems, 'a declared place is missing in a result').toEqual([]);
        },
      );
    });

    describe('copy for the person', () => {
      const copyOf = async (r: RunOptions): Promise<{ run: Run; copy: ProviderCopy }> => {
        const run = await execute({ ...r, op: 'export' });
        const s = run.results[0] ?? skip('the plugin makes no copy (no `export`)');
        if (!s.ok || !s.copy) throw new Error('the copy failed');
        return { run, copy: s.copy };
      };

      check('export.read_only', 'only reads, and holds no secret', async () => {
        const { run, copy } = await copyOf({});
        expect(run.seen.filter(isWrite)).toEqual([]);
        expect(run.after).toEqual(run.before);
        expect(copy.records.length).toBeGreaterThan(0);
        for (const secret of Object.values(o.env))
          expect(JSON.stringify(copy)).not.toContain(secret);
      });

      check('export.ambiguous', 'records that may be somebody else’s stay out', async () => {
        await copyOf({});
        const c = fixture('ambiguity.several_matches', o.ambiguous);
        const { copy } = await copyOf({ fake: c.fake(), identity: c.identity });
        expect(copy.records).toEqual([]);
        expect(copy.undecided).toBeGreaterThan(0);
      });

      check('export.failed_read', 'a copy that cannot be read in full is no copy', async () => {
        await copyOf({});
        for (const respond of [{ status: 503 }, { status: 403 }, { status: 200, raw: '<html>' }]) {
          const r = await execute({ op: 'export', rules: [{ match: GET, respond }] });
          expect(first(r).ok, `answer ${respond.status}`).toBe(false);
        }
      });
    });

    describe('unrecognised bodies', () => {
      const bodies: [string, FaultRule['respond']][] = [
        ['html', { status: 200, raw: `<html>${LEAK_MARKER}</html>` }],
        ['empty', { status: 200, raw: '', contentType: 'application/json' }],
        [
          'wrong_type',
          {
            status: 200,
            raw: JSON.stringify(`unexpected ${LEAK_MARKER}`),
            contentType: 'application/json',
          },
        ],
        ['wrong_shape', { status: 200, body: { unexpected: true, note: LEAK_MARKER } }],
      ];
      for (const [name, respond] of bodies) {
        check(`body.${name}`, '200 with a body of another shape proves nothing', async () => {
          if (!respond) return;
          const r = await execute({ rules: [{ match: GET, respond }] });
          const s = first(r);
          if (!s.ok) {
            expect(leaksIn(errorText(s.error))).toEqual([]);
            return;
          }
          const st = s.outcome ? states(s.outcome) : [];
          expect(st, 'nothing was understood, so "no match" is not an answer').not.toContain(
            'no_match',
          );
          if (ackedWrites(r.seen).length === 0)
            expect(st, 'nothing was written, so nothing is executed').not.toContain('executed');
        });
      }

      for (const status of [400, 422]) {
        check(
          `body.error_${status}`,
          'provider text in an error body is not repeated',
          async () => {
            for (const m of [GET, WRITE]) {
              const r = await execute({ rules: [{ match: m, respond: { status } }] });
              notAClaim(r, ['executed'], `${status}`);
            }
          },
        );
      }
    });

    describe('repeat and credentials', () => {
      check(
        'idempotent.erase_twice',
        'a second erase succeeds and changes nothing more',
        async () => {
          const fake = o.fake();
          const r = await execute({ fake, repeat: 2 });
          const second = outcomeOf(r, 1);
          expect(r.results.every((x) => x.ok)).toBe(true);
          expect(second.status).not.toBe('failed');
          expect(states(second)).not.toContain('error');
          if (fake.snapshot) {
            // The state after the second run equals the state after the first.
            const once = o.fake();
            const r1 = await execute({ fake: once });
            expect(r.after).toEqual(r1.after);
          }
        },
      );

      check('verify.no_proof', 'a credential check writes nothing and proves nothing', async () => {
        const r = await execute({ op: 'verify' });
        expect(r.results[0]?.ok).toBe(true);
        expect(r.seen.filter(isWrite).map((s) => `${s.method} ${s.path}`)).toEqual([]);
        expect(r.after).toEqual(r.before);
        const connector = await o.plugin.create(o.plugin.configSchema.parse(o.entry), {
          secrets: defaultSecretResolver(o.env),
          http: testHttp(),
        });
        // `verifyCredentials` returns nothing: there is no value a caller could mistake for a result.
        active = { fake: o.fake(), seen: [], rules: [] };
        await expect(connector.verifyCredentials()).resolves.toBeUndefined();
      });

      check(
        'unsubscribe.not_erase',
        'unsubscribe is declared apart from erase and never reported as it',
        () => {
          const caps = o.plugin.capabilities;
          if (!caps)
            throw new Error(`plugin "${type}" has no \`capabilities\` (see caps.declared)`);
          for (const res of caps.resources) {
            const unsub = res.operations.unsubscribe;
            const erase = res.operations.erase;
            if (unsub?.implemented && erase?.implemented)
              expect(
                unsub.notePl,
                `"${res.resource}": unsubscribe and erase are both implemented; say how they differ`,
              ).toBeDefined();
          }
        },
      );
    });
  });
}

export type { ResourceCoverage };
