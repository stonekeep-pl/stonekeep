/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-return -- a description is edited into shapes that its type forbids */
/**
 * The mechanism behind the services that are described by data: what a description may say, what the
 * engine refuses, and what is special to each of the first five services. The stand-ins say nothing
 * about the real services.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { http, HttpResponse } from 'msw';
import { afterAll, describe, expect, it } from 'vitest';
import {
  BUILTIN_DEFINITIONS,
  ConnectorRegistry,
  OWN_PL,
  createDefaultRegistry,
  createProjectRegistry,
  definedPlugin,
  defaultSecretResolver,
  parseServiceDefinition,
  pluginCapabilitiesSchema,
  type ServiceDefinitionInput,
} from '../src/index.js';
import { brevo } from '../src/defined/services/brevo.js';
import { CASES, definitionOf, type Case } from './defined-cases.js';
import {
  connect,
  describeDefinedBehaviour,
  of,
  run,
  server,
  useServer,
  writes,
} from './defined-suite.js';
import {
  ALICE,
  BOB,
  BREVO_KEY,
  FakeBrevo,
  FakeFreshdesk,
  FakeMailerlite,
  FakePipedrive,
  FakeWoocommerce,
  person,
} from './defined-fakes.js';
import { testHttp } from './fakes.js';

useServer();
const caseOf = (id: string): Case => {
  const c = CASES.find((one) => one.id === id);
  if (!c) throw new Error(id);
  return c;
};
const HER = { email: ALICE, name: 'Alice Liddell' };
for (const c of CASES) describeDefinedBehaviour(c);

describe('a description is checked before anything is asked', () => {
  const change = (edit: (d: Record<string, any>) => void): string[] => {
    const d = structuredClone(brevo) as Record<string, any>;
    edit(d);
    const r = parseServiceDefinition(d);
    return r.ok ? [] : r.problems;
  };

  it('the built-in ones pass, and each is a plugin with a valid declaration', () => {
    expect(BUILTIN_DEFINITIONS.map((d) => d.id)).toEqual([
      'brevo',
      'mailerlite',
      'freshdesk',
      'pipedrive',
      'woocommerce',
      ...['idosell', 'smsapi', 'inpost', 'usercom', 'livespace'],
      ...['hubspot', 'klaviyo', 'zendesk', 'intercom'],
      ...['shopify', 'sendgrid'],
    ]);
    const registry = createDefaultRegistry();
    for (const d of BUILTIN_DEFINITIONS) {
      const caps = registry.get(d.id)?.capabilities;
      expect(pluginCapabilitiesSchema.safeParse(caps).success).toBe(true);
      // Nobody has run any of them on a real account.
      expect(JSON.stringify(caps)).not.toMatch(/"verified":"(sandbox|production)"/);
    }
  });

  it.each<[string, (d: Record<string, any>) => void]>([
    ['a host with a path', (d) => (d.host = 'api.brevo.com/v3')],
    ['a host with a port', (d) => (d.host = 'api.brevo.com:8443')],
    ['an address instead of a host', (d) => (d.host = 'http://api.brevo.com')],
    ['an IP address as the host', (d) => (d.host = '10.0.0.7')],
    ['a host made of two settings', (d) => (d.host = '{a}.{b}.example.com')],
    ['a host from a setting that nobody declared', (d) => (d.host = '{domain}.example.com')],
    ['a path that leaves upwards', (d) => (d.record.read.path = '/v3/../admin/{id}')],
    ['a path with another host', (d) => (d.record.read.path = '//evil.example/{id}')],
    ['a path with a query of its own', (d) => (d.record.read.path = '/v3/contacts/{id}?x=1')],
    ['an unknown placeholder', (d) => (d.record.read.path = '/v3/contacts/{id}/{secret}')],
    ['a person in the check of the key', (d) => (d.check.path = '/v3/contacts/{value}')],
    ['a search that does not use the address', (d) => (d.record.find.path = '/v3/contacts')],
    ['a field path with brackets', (d) => (d.record.find.fields.id = 'items[0].id')],
    ['a field named __proto__ with a dot trick', (d) => (d.record.find.fields.id = 'a..b')],
    [
      'a documentation link without https',
      (d) => (d.docs[0].url = 'http://developers.brevo.com/x'),
    ],
    ['no documentation at all', (d) => (d.docs = [])],
    ['a date that is none', (d) => (d.docs[0].checkedOn = 'yesterday')],
    ['an unknown key', (d) => (d.script = 'rm -rf')],
    ['an unknown key inside the search', (d) => (d.record.find.transform = 'x => x')],
    ['a success status that is none', (d) => (d.record.erase.success = [404])],
    ['a method that is no change', (d) => (d.record.erase.method = 'GET')],
    ['a header with a line break', (d) => (d.auth.header = 'api-key\r\nx-evil')],
    ['a key format without the key', (d) => (d.auth.format = 'fixed')],
    ['no manual step', (d) => (d.record.manualPl = [])],
    [
      'one record with paging',
      (d) => (d.record.find.paging = { kind: 'page', param: 'p', sizeParam: 's', size: 5 }),
    ],
    ['a staying resource named like the record', (d) => (d.staying[0].resource = 'contact')],
    ['another version', (d) => (d.version = 2)],
  ])('refused: %s', (_, edit) => {
    expect(change(edit)).not.toEqual([]);
  });

  it('a list needs paging, and one record needs the answer for "not there"', () => {
    const list = change((d) =>
      Object.assign(d.record.find, { result: 'list', notFound: undefined }),
    );
    expect(list.join()).toContain('a list needs paging');
    expect(change((d) => delete d.record.find.notFound).join()).toContain('needs notFound');
  });
});

describe('the entry of a project', () => {
  const schema = (id: string) => definedPlugin(definitionOf(caseOf(id))).configSchema;
  const base = { type: 'brevo', apiKey: 'env:KEY', identity: { email: { column: 'email' } } };

  it('a key written into the file is refused, a reference passes', () => {
    expect(schema('brevo').safeParse(base).success).toBe(true);
    expect(schema('brevo').safeParse({ ...base, apiKey: BREVO_KEY }).success).toBe(false);
  });

  it.each([
    ['another host', 'https://evil.example'],
    ['the right host without https', 'http://api.brevo.com'],
    ['the right host with a path', 'https://api.brevo.com/proxy'],
    ['the right host with a user', 'https://user@api.brevo.com'],
    ['a host that only ends like a stand-in', 'https://brevo.test.evil.example'],
    ['a stand-in that a DNS server is asked for, without https', 'http://brevo.test'],
  ])('apiBase: %s is refused', (_, apiBase) => {
    expect(schema('brevo').safeParse({ ...base, apiBase }).success).toBe(false);
  });

  it.each(['https://api.brevo.com', 'https://brevo.test', 'http://127.0.0.1:4010'])(
    'apiBase: %s passes',
    (apiBase) => {
      expect(schema('brevo').safeParse({ ...base, apiBase }).success).toBe(true);
    },
  );

  it.each([
    ['freshdesk', { domain: 'sklep.evil.example/x' }],
    ['freshdesk', { domain: 'evil.example#' }],
    ['freshdesk', { domain: 'Sklep' }],
    ['freshdesk', {}],
    ['woocommerce', { shopHost: 'https://sklep.example', apiSecret: 'env:S' }],
    ['woocommerce', { shopHost: 'sklep.example/wp', apiSecret: 'env:S' }],
    ['woocommerce', { shopHost: 'sklep.example:8443', apiSecret: 'env:S' }],
    ['woocommerce', { shopHost: 'user@sklep.example', apiSecret: 'env:S' }],
    ['woocommerce', { shopHost: 'sklep.example' }],
  ])('%s: the setting %j is refused', (id, more) => {
    expect(schema(id).safeParse({ ...base, type: id, ...more }).success).toBe(false);
  });

  it('a setting of the host decides where requests go, and only there', () => {
    const fd = { ...base, type: 'freshdesk', domain: 'sklep' };
    expect(schema('freshdesk').safeParse(fd).success).toBe(true);
    expect(
      schema('freshdesk').safeParse({ ...fd, apiBase: 'https://inny.freshdesk.com' }).success,
    ).toBe(false);
    expect(
      schema('freshdesk').safeParse({ ...fd, apiBase: 'https://sklep.freshdesk.com' }).success,
    ).toBe(true);
  });
});

describe('the write path, against the stand-in only', () => {
  it('brevo: the service says 204 and still shows the contact: not counted as done', async () => {
    const fake = new FakeBrevo();
    const { c } = await connect(caseOf('brevo'), fake, { erase: 'stand_in' });
    server.use(
      http.delete(`${fake.host}/v3/contacts/:id`, () => new HttpResponse(null, { status: 204 })),
    );
    expect(of(await run(c, HER), 'contact')).toMatchObject([
      { state: 'unknown', cause: 'still_there', count: 1 },
    ]);
  });

  it('brevo: a 200 with a body where the documentation says 204 is no proof of a change', async () => {
    const fake = new FakeBrevo();
    const { c } = await connect(caseOf('brevo'), fake, { erase: 'stand_in' });
    server.use(http.delete(`${fake.host}/v3/contacts/:id`, () => HttpResponse.json({ ok: 1 })));
    await expect(run(c, HER)).rejects.toThrow();
  });

  it('mailerlite: the forget call is used, never the plain DELETE that keeps the data', async () => {
    const fake = new FakeMailerlite();
    const { c, seen } = await connect(caseOf('mailerlite'), fake, { erase: 'stand_in' });
    const out = await run(c, HER);
    expect(writes(seen)).toEqual([{ method: 'POST', path: '/api/subscribers/101/forget' }]);
    expect(fake.forgotten).toEqual(['101']);
    // Accepted, and nothing read back: the documentation does not say what a read shows afterwards.
    expect(out.steps).toEqual([{ action: 'delete', resource: 'subscriber', count: 1 }]);
    expect(of(out, 'pending_forget')).toMatchObject([{ state: 'unknown', cause: 'out_of_reach' }]);
  });

  it('freshdesk: the permanent deletion is sent with force, as documented', async () => {
    const fake = new FakeFreshdesk();
    const { c, seen } = await connect(caseOf('freshdesk'), fake, { erase: 'stand_in' });
    await run(c, HER);
    expect(writes(seen)).toEqual([{ method: 'DELETE', path: '/api/v2/contacts/101/hard_delete' }]);
  });
});

describe('what is special to a service', () => {
  it.each([
    [['FNAME', 'LNAME'], 'manual_required'],
    [['FIRST_NAME', 'LAST_NAME'], 'manual_required'],
    // Names of attributes that the description does not know: nothing to compare, so a person decides.
    [['IMIE', 'NAZWISKO'], 'unknown'],
  ] as const)('brevo: attributes %j end as %s', async (names, state) => {
    const fake = new FakeBrevo();
    fake.names = [...names];
    const { c } = await connect(caseOf('brevo'), fake);
    expect(of(await run(c, HER), 'contact')).toMatchObject([{ state }]);
  });

  it('brevo: the address in other letters is found by the second spelling and compared here', async () => {
    const fake = new FakeBrevo();
    fake.people = [person('101', ALICE)];
    const { c } = await connect(caseOf('brevo'), fake);
    const out = await run(c, { email: 'Alice.Liddell@Wonderland-Mail.net', name: 'Alice Liddell' });
    expect(of(out, 'contact')).toMatchObject([{ state: 'manual_required', count: 1 }]);
  });

  it('brevo: an answer with another address than the one asked for is refused', async () => {
    const fake = new FakeBrevo();
    const { c } = await connect(caseOf('brevo'), fake);
    server.use(
      http.get(`${fake.host}/v3/contacts/:id`, () =>
        HttpResponse.json(fake.contact(person('102', BOB, 'Bob', 'Hatter'))),
      ),
    );
    await expect(run(c, HER)).rejects.toThrow(/nie wiadomo, sprawdź ręcznie/);
  });

  it('brevo names the account of the key; mailerlite and woocommerce have no call for it', async () => {
    expect(await (await connect(caseOf('brevo'), new FakeBrevo())).c.account?.()).toEqual({
      id: '5fa2b8c123456789abcdef01',
      name: 'Sklep Testowy',
    });
    expect(typeof (await connect(caseOf('mailerlite'), new FakeMailerlite())).c.account).toBe(
      'undefined',
    );
    expect(typeof (await connect(caseOf('woocommerce'), new FakeWoocommerce())).c.account).toBe(
      'undefined',
    );
    expect(
      await (await connect(caseOf('pipedrive'), new FakePipedrive())).c.account?.(),
    ).toMatchObject({
      id: '54235233',
    });
    expect(
      await (await connect(caseOf('freshdesk'), new FakeFreshdesk())).c.account?.(),
    ).toMatchObject({
      id: '4411223',
    });
  });

  it('pipedrive: the cursor is followed to the end, and two persons with her address are a question', async () => {
    const fake = new FakePipedrive();
    fake.pageSize = 1;
    fake.people = [person('101'), person('103'), person('104', ALICE, 'Henry', 'Liddell')];
    const { c, seen } = await connect(caseOf('pipedrive'), fake);
    const out = await run(c, HER);
    expect(of(out, 'person')).toMatchObject([
      { state: 'unknown', cause: 'several_records', count: 3 },
    ]);
    expect(seen.filter((s) => s.path.endsWith('/search')).length).toBeGreaterThanOrEqual(3);
    // A person answers: the two with her name are hers, the third is not touched.
    const named = await run(c, { ...HER, recordIds: 'wszystkie', notRecordIds: '104' });
    expect(of(named, 'person')).toMatchObject([{ state: 'manual_required', count: 2 }]);
  });

  it('woocommerce: more accounts than one page are all read', async () => {
    const fake = new FakeWoocommerce();
    fake.people = Array.from({ length: 23 }, (_, i) => person(String(200 + i)));
    const { c } = await connect(caseOf('woocommerce'), fake);
    expect(of(await run(c, HER), 'customer')).toMatchObject([
      { cause: 'several_records', count: 23 },
    ]);
  });

  // Was: such a row is skipped and the search ends as "nobody". A row that came back for her
  // address and cannot be read is not somebody else's: the run stops and says why.
  it('woocommerce: a row without an address is not skipped: nobody knows whose it is', async () => {
    const fake = new FakeWoocommerce();
    const { c } = await connect(caseOf('woocommerce'), fake);
    server.use(
      http.get(`${fake.host}/wp-json/wc/v3/customers`, ({ request }) => {
        const page = new URL(request.url).searchParams.get('page');
        const row = { ...fake.customer(person('300')), email: '', billing: {} };
        return HttpResponse.json(page === '1' ? [row] : []);
      }),
    );
    await expect(run(c, HER)).rejects.toThrow(/nie da się odczytać adresu e-mail.*nie wiadomo/);
  });

  it('woocommerce: the orders stay, and every run says so', async () => {
    const fake = new FakeWoocommerce();
    const { c } = await connect(caseOf('woocommerce'), fake, { erase: 'stand_in' });
    const out = await run(c, HER);
    expect(fake.orders).toHaveLength(1);
    expect(of(out, 'order')).toMatchObject([{ state: 'unknown', cause: 'out_of_reach' }]);
    expect(out.retained.map((r) => r.resource)).toEqual(['order', 'review']);
  });

  it('freshdesk: a full page that comes again is not read as the whole list', async () => {
    const fake = new FakeFreshdesk();
    const { c } = await connect(caseOf('freshdesk'), fake);
    server.use(
      http.get(`${fake.host}/api/v2/contacts`, () =>
        HttpResponse.json([fake.contact(person('101'))]),
      ),
    );
    await expect(run(c, HER)).rejects.toThrow(/nie wiadomo, sprawdź ręcznie/);
  });
});

describe('a description of the user', () => {
  const own: ServiceDefinitionInput = {
    ...structuredClone(brevo),
    id: 'moj-crm',
    labelPl: 'Mój CRM',
  };
  const project = (files: Record<string, unknown>): string => {
    const dir = mkdtempSync(join(tmpdir(), 'stonekeep-uslugi-'));
    mkdirSync(join(dir, 'stonekeep.uslugi'));
    for (const [name, content] of Object.entries(files))
      writeFileSync(
        join(dir, 'stonekeep.uslugi', name),
        typeof content === 'string' ? content : JSON.stringify(content),
      );
    return dir;
  };
  const dirs: string[] = [];
  const at = (files: Record<string, unknown>): string => {
    const dir = project(files);
    dirs.push(dir);
    return dir;
  };
  afterAll(() => {
    for (const d of dirs) rmSync(d, { recursive: true, force: true });
  });

  it('is added, called the user’s own and unproven, and erases nothing', async () => {
    const registry = createProjectRegistry(at({ 'moj-crm.json': own }));
    const plugin = registry.get('moj-crm');
    expect(plugin?.description).toContain("the user's own definition, unproven");
    expect(plugin?.capabilities?.labelPl).toBe('Mój CRM (definicja własna)');
    expect(plugin?.capabilities?.limitsPl[0]).toBe(OWN_PL);
    expect(JSON.stringify(plugin?.capabilities)).not.toMatch(
      /"verified":"(mock|sandbox|production)"/,
    );
    const fake = new FakeBrevo();
    server.resetHandlers(...fake.handlers());
    const [c] = await registry.createAll(
      [
        {
          type: 'moj-crm',
          apiKey: 'env:KEY',
          apiBase: fake.host,
          identity: { email: { column: 'e' } },
        },
      ],
      { secrets: defaultSecretResolver({ KEY: BREVO_KEY }), http: testHttp() },
    );
    const out = await c?.erase(HER, 'delete', { dryRun: false });
    expect(out?.note).toContain(OWN_PL);
    expect(fake.ids()).toEqual(['101', '102']);
    expect((await c?.export?.(HER))?.missingPl).toContain(OWN_PL);
  });

  it('a project without the folder has the built-in services only', () => {
    const dir = mkdtempSync(join(tmpdir(), 'stonekeep-uslugi-'));
    dirs.push(dir);
    expect(createProjectRegistry(dir).list().length).toBe(createDefaultRegistry().list().length);
  });

  it.each<[string, Record<string, unknown>, RegExp]>([
    ['the name of a built-in service', { 'brevo.json': { ...own, id: 'brevo' } }, /zajęta/],
    ['the name of a hand-written plugin', { 'stripe.json': { ...own, id: 'stripe' } }, /zajęta/],
    ['a file named differently than its id', { 'inny.json': own }, /nazwa pliku/],
    ['a file that is no JSON', { 'moj-crm.json': '{ nope' }, /poprawny JSON/],
    ['plain http', { 'moj-crm.json': { ...own, host: 'http://crm.example' } }, /odrzucona/],
    ['a field too many', { 'moj-crm.json': { ...own, erase: 'allowed' } }, /odrzucona/],
    [
      'one good file beside a bad one',
      { 'moj-crm.json': own, 'zly.json': { id: 'zly' } },
      /zly\.json.*odrzucona/s,
    ],
  ])('refused as a whole: %s', (_, files, why) => {
    expect(() => createProjectRegistry(at(files))).toThrow(why);
  });

  it('no key of a description opens erasing', () => {
    const r = parseServiceDefinition({ ...own, eraseProven: true });
    expect(r.ok).toBe(false);
    expect(
      new ConnectorRegistry().register(definedPlugin(definitionOf(caseOf('brevo')))).get('brevo')
        ?.capabilities?.resources[0]?.operations.erase?.implemented,
    ).toBe(false);
  });
});
