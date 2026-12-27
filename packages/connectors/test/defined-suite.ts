/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-return -- answers of stand-ins are edited freely */
/**
 * What every service that is described by data has to pass, whatever it is: the plugin contract twice
 * (as shipped, and with the write path against the stand-in) and the behaviour of the engine with it.
 * A test file of a service calls both with its case.
 */
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  NOT_PROVEN_PL,
  definedPlugin,
  defaultSecretResolver,
  describeError,
  type HttpEvent,
  type SaasConnector,
  type SaasOutcome,
} from '../src/index.js';
import {
  LEAK_MARKER,
  describePluginContract,
  type ContractFake,
  type Evidence,
} from './contract.js';
import { definitionOf, entryOf, herOf, keyOf, nobodyOf, type Case } from './defined-cases.js';
import { ALICE, BOB, person, type Standin } from './defined-fakes.js';
import { testHttp } from './fakes.js';

export const server = setupServer();
/** Call once in a test file that uses `connect`. */
export function useServer(): void {
  beforeAll(() => {
    server.listen({ onUnhandledRequest: 'error' });
  });
  afterAll(() => {
    server.close();
  });
}

export interface Seen {
  method: string;
  path: string;
  /** A search sent by POST: a read. */
  read?: boolean;
}
/** A connector in front of this stand-in, and every request it sends. */
export async function connect(
  c: Case,
  fake: Standin,
  o: { erase?: 'refused' | 'stand_in'; origin?: 'builtin' | 'user'; more?: object } = {},
): Promise<{ c: SaasConnector; seen: Seen[]; events: HttpEvent[] }> {
  const seen: Seen[] = [];
  const events: HttpEvent[] = [];
  server.resetHandlers(
    http.all('*', ({ request }) => {
      const path = new URL(request.url).pathname;
      seen.push({
        method: request.method,
        path,
        ...((c.searchMethod === request.method && c.search.test(path)) ||
        (request.method === 'POST' && c.tokenPath?.test(path) === true)
          ? { read: true }
          : {}),
      });
    }),
    ...fake.handlers(),
  );
  const plugin = definedPlugin(definitionOf(c), {
    origin: o.origin ?? 'builtin',
    erase: o.erase ?? 'refused',
  });
  const config = plugin.configSchema.parse({ ...entryOf(c), ...o.more });
  const connector = await plugin.create(config, {
    secrets: defaultSecretResolver(c.env),
    logger: (e) => events.push(e),
    http: testHttp(),
  });
  return { c: connector, seen, events };
}
export const run = (c: SaasConnector, identity: Record<string, string>, dryRun = false) =>
  c.erase(identity, 'delete', { dryRun });
export const of = (o: SaasOutcome, resource: string) =>
  (o.coverage ?? []).filter((x) => x.resource === resource);
export const writes = (seen: Seen[]): Seen[] =>
  seen.filter((s) => s.method !== 'GET' && s.read !== true);

const fakeOf = (c: Case, people?: ReturnType<typeof person>[]): ContractFake => {
  const s = c.make();
  if (people) s.people = people;
  const d = definitionOf(c);
  return {
    handlers: s.handlers(),
    snapshot: () => s.snapshot(),
    held: () => ({ [d.record.resource]: s.ids() }),
  };
};

/** The plugin contract, as shipped and with the write path opened for the stand-in. */
export function describeDefinedContract(c: Case): void {
  const d = definitionOf(c);
  // Without a documented erase there is no write path to open, not even for a stand-in.
  for (const erase of d.record.erase === undefined
    ? (['refused'] as const)
    : (['refused', 'stand_in'] as const)) {
    const res = d.record.resource;
    const one = d.record.find.result === 'one' || c.single === true;
    const search: Evidence = { request: { method: c.searchMethod ?? 'GET', path: c.search } };
    const writes = erase === 'stand_in';
    const isSearch = (r: { method: string; path: string }): boolean =>
      r.method === (c.searchMethod ?? 'GET') && c.search.test(r.path);
    describePluginContract({
      ...(c.searchMethod === 'POST' ? { isRead: isSearch } : {}),
      ...(c.tokenPath === undefined
        ? {}
        : { isToken: (r) => r.method === 'POST' && c.tokenPath?.test(r.path) === true }),
      plugin: definedPlugin(d, { origin: 'builtin', erase }),
      entry: entryOf(c),
      env: c.env,
      identity: herOf(c),
      fake: () => fakeOf(c),
      writes: writes ? 'erase' : 'none',
      evidence: {
        [`${res}.search`]: search,
        [`${res}.export`]: { copy: res },
        ...(d.record.erase === undefined ? {} : { [`${res}.erase`]: { request: c.write } }),
        ...(writes && d.record.erase?.readBack === true
          ? { [`${res}.confirm`]: { step: { action: /^confirm$/, resource: res } } }
          : {}),
        ...(writes
          ? {}
          : { [`${res}.manual`]: { coverage: { state: 'manual_required', resource: res } } }),
        [`other_${res}.search`]: search,
        ...Object.fromEntries(
          d.staying.map((s) => [
            `${s.resource}.manual`,
            { coverage: { state: 'unknown', resource: s.resource } },
          ]),
        ),
      },
      sharedEvidence: {
        [[`${res}.search`, `other_${res}.search`].sort().join('|')]:
          'one search brings every record with the address; which of them is hers is decided afterwards',
      },
      // Nobody knows how these services compare letters, so "not found" is no "not there".
      absent: { identity: nobodyOf(c), expect: 'not_executed' },
      ...(one
        ? {}
        : {
            ambiguous: {
              identity: keyOf(c),
              fake: () => fakeOf(c, [person('101'), person('103', ALICE, 'Henry', 'Liddell')]),
            },
          }),
      ...(one || !writes
        ? {}
        : {
            partial: {
              identity: { ...herOf(c), recordIds: 'wszystkie' },
              fake: () => fakeOf(c, [person('101'), person('103')]),
            },
          }),
      ...(c.samePage === undefined
        ? {}
        : {
            incomplete: [
              {
                name: 'search',
                rules: [
                  {
                    match: isSearch,
                    respond: { status: 200, body: c.samePage() },
                  },
                ],
              },
            ],
          }),
      notFound: {
        wrongPath: {
          rules: [
            {
              match: (r) => r.method === 'GET' || isSearch(r),
              respond: { status: 404, body: { message: LEAK_MARKER } },
            },
          ],
        },
        // The search of some of these services documents a 404 without a body: it must still prove nothing.
        undocumented: {
          rules: [
            {
              match: (r) => r.method === 'GET' || isSearch(r),
              respond: { status: 404, raw: '' },
            },
          ],
        },
      },
      notApplicable: {
        ...(!one && c.samePage === undefined
          ? {
              'pagination.incomplete':
                'the documentation says the search gives every match in one answer: there is no next page',
            }
          : {}),
        ...(one
          ? {
              'ambiguity.several_matches':
                'the search by the address answers with one record or with none; the service keeps an address once',
              'pagination.incomplete': 'the search answers with one record, there is no list',
              ...(writes
                ? {
                    'write_lost.partial':
                      'one address leads to at most one record, so to one write',
                  }
                : {}),
            }
          : {}),
      },
    });
  }
}

/** The behaviour that is the same for every described service. Needs `useServer()` in the file. */
export function describeDefinedBehaviour(c0: Case): void {
  const id = c0.id;
  const HER = herOf(c0);
  const NOBODY = nobodyOf(c0);
  const fakeOf = (): Standin => c0.make();
  const caseOf = (): Case => c0;
  describe(`${id} as shipped: erasing is refused`, () => {
    const resource = definitionOf(c0).record.resource;

    it('a real run finds her record, changes nothing and gives the manual step', async () => {
      const fake = fakeOf();
      const before = fake.snapshot();
      const { c, seen } = await connect(c0, fake);
      const out = await run(c, HER);
      expect(writes(seen)).toEqual([]);
      expect(fake.snapshot()).toBe(before);
      expect(of(out, resource)).toEqual([
        {
          resource,
          state: 'manual_required',
          reason: definitionOf(c0).record.erase === undefined ? 'no_erase_api' : 'erase_not_proven',
          count: 1,
        },
      ]);
      expect(out.steps).toEqual([]);
      if (definitionOf(c0).record.erase !== undefined) expect(out.note).toContain(NOT_PROVEN_PL);
      const manual = definedPlugin(definitionOf(c0)).capabilities?.resources[0]?.operations.manual;
      expect(manual?.stepsPl?.length).toBeGreaterThan(1);
      expect(
        definedPlugin(definitionOf(c0)).capabilities?.resources[0]?.operations.erase,
      ).toMatchObject({ implemented: false, verified: 'none' });
    });

    it('nobody found is "not found", never "not there"', async () => {
      const { c } = await connect(c0, fakeOf());
      const out = await run(c, NOBODY);
      expect(of(out, resource)).toEqual([
        { resource, state: 'unknown', reason: 'search_not_conclusive', count: null },
      ]);
    });

    it('her copy holds her record and nobody else’s, and names what is missing', async () => {
      const { c, seen } = await connect(c0, fakeOf());
      const copy = await c.export?.(HER);
      expect(copy?.records).toHaveLength(1);
      expect(JSON.stringify(copy?.records)).toContain(ALICE);
      expect(JSON.stringify(copy?.records)).not.toContain(BOB);
      expect(copy?.missingPl.length).toBeGreaterThan(0);
      expect(writes(seen)).toEqual([]);
    });

    it('a record with her address and another name is a question for a person', async () => {
      const fake = fakeOf();
      fake.people = [person('101', ALICE, 'Henry', 'Liddell')];
      const { c } = await connect(c0, fake);
      const blocks = await c.precheck?.(HER);
      expect(blocks).toHaveLength(1);
      expect(blocks?.[0]?.code).toBe('owner_not_confirmed');
      expect(blocks?.[0]?.messagePl).not.toContain(ALICE);
      expect(blocks?.[0]?.messagePl).toContain(`${id}.recordIds=`);
      expect(of(await run(c, HER), resource)).toMatchObject([
        { state: 'unknown', cause: 'owner_not_confirmed', count: 1 },
      ]);
    });

    it('a wrong key ends as an error that holds neither the key nor an address', async () => {
      const fake = fakeOf();
      const { c } = await connect(c0, fake);
      server.resetHandlers(
        http.all('*', () => HttpResponse.json({ message: `no ${ALICE}` }, { status: 401 })),
      );
      const error: unknown = await run(c, HER).catch((e: unknown) => e);
      const text = `${String(error)} ${JSON.stringify(describeError(error))}`;
      expect(text).toContain('401');
      expect(text).not.toContain(ALICE);
      for (const secret of Object.values(caseOf().env)) expect(text).not.toContain(secret);
    });

    it.each([
      ['a page of HTML', new HttpResponse('<html>login</html>', { status: 200 })],
      ['a JSON of another shape', HttpResponse.json({ ok: true, result: 'yes' })],
      ['a JSON string', HttpResponse.json('ok')],
    ])(
      '%s instead of the documented answer ends as "nie wiadomo, sprawdź ręcznie"',
      async (_, answer) => {
        const fake = fakeOf();
        const before = fake.snapshot();
        const { c } = await connect(c0, fake, { erase: 'stand_in' });
        server.resetHandlers(http.all('*', () => answer.clone()));
        const error: unknown = await run(c, HER).catch((e: unknown) => e);
        expect(String(error)).toMatch(/nie wiadomo, sprawdź ręcznie|failed with/);
        expect(error).toBeInstanceOf(Error);
        expect(fake.snapshot()).toBe(before);
      },
    );

    it('a redirect is not followed, also to a host that looks the same', async () => {
      const fake = fakeOf();
      const { c, seen } = await connect(c0, fake);
      server.resetHandlers(
        http.all('https://elsewhere.example/*', () => {
          seen.push({ method: 'FOLLOWED', path: '' });
          return HttpResponse.json({});
        }),
        http.all(
          '*',
          () =>
            new HttpResponse(null, {
              status: 302,
              headers: { location: 'https://elsewhere.example/x' },
            }),
        ),
      );
      await expect(run(c, HER)).rejects.toThrow();
      expect(seen.filter((s) => s.method === 'FOLLOWED')).toEqual([]);
    });

    it('the log holds templates of paths, never her address or a record id', async () => {
      const { c, events } = await connect(c0, fakeOf(), { erase: 'stand_in' });
      await run(c, HER);
      const text = JSON.stringify(events);
      expect(events.length).toBeGreaterThan(0);
      expect(text).not.toContain(ALICE);
      expect(text).not.toContain(encodeURIComponent(ALICE));
      expect(text).not.toMatch(/\/101\b/);
    });
  });

  if (definitionOf(c0).record.erase === undefined) return;
  describe(`${id}: the write path, against the stand-in only`, () => {
    it('her record goes, the other person stays', async () => {
      const fake = fakeOf();
      const { c, seen } = await connect(c0, fake, { erase: 'stand_in' });
      const resource = definitionOf(c0).record.resource;
      expect(of(await run(c, HER, true), resource)).toMatchObject([{ state: 'planned', count: 1 }]);
      expect(writes(seen)).toEqual([]);
      const out = await run(c, HER);
      expect(of(out, resource)).toMatchObject([{ state: 'executed', count: 1 }]);
      expect(writes(seen)).toHaveLength(1);
      expect(fake.ids()).toEqual(['102']);
      // The same run again changes nothing and does not call it done a second time.
      const again = await run(c, HER);
      expect(of(again, resource)).toMatchObject([{ state: 'unknown' }]);
      expect(writes(seen)).toHaveLength(1);
    });
  });
}
