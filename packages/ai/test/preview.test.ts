import {
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspect } from 'node:util';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DataMap } from '@stonekeep/core';
import {
  GuardedProvider,
  aliasNames,
  buildPrompt,
  buildSchemaMetadata,
  createAnthropicProvider,
  goldenMetadata,
  heuristicProposal,
  heuristicProvider,
  inspectPayload,
  loadGolden,
  previewSend,
  renderPreviewPl,
  restoreProposal,
  runSetup,
  suggestSensitiveNames,
  type PromptPayload,
  type Proposal,
  type ProposalProvider,
  type SchemaMetadata,
  type SetupOptions,
} from '../src/index.js';
import { similarNames } from '../src/aliases.js';
import { IDENTIFIER } from '../src/guard.js';

// A mocked transport shows what Stonekeep hands over, not how the real provider behaves.

type Pii = SchemaMetadata['entities'][number]['columns'][number]['pii'];
const col = (name: string, type: string | null = 'text', pii: Pii = null) => ({ name, type, pii });
const pii = (category: string, rule: string, confidence = 0.87): Pii => ({
  category,
  rule,
  confidence,
});

const clinic = (): SchemaMetadata => ({
  entities: [
    {
      name: 'invoices',
      columns: [
        col('id', 'integer'),
        col('pacjenci_onkologia_id', 'integer'),
        col('billing_email', 'varchar(255)', pii('contact', 'email')),
      ],
    },
    {
      name: 'pacjenci_onkologia',
      columns: [
        col('id', 'integer'),
        col('wyznanie', 'varchar(40)', pii('special_category', 'cee-special-category')),
        col('kowalski_email', 'varchar(255)', pii('contact', 'email')),
        col('stadium', 'StadiumOnkologiczne', pii('onko_dane', 'pacjent-onko')),
        col('faktury', 'PacjenciOnkologia[]'),
      ],
    },
  ],
});

beforeEach(() => {
  for (const name of ['ANTHROPIC_BASE_URL', 'ANTHROPIC_CUSTOM_HEADERS']) vi.stubEnv(name, '');
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('previewSend', () => {
  it('shows the destination, the model, the counts and the exact payload', () => {
    const metadata = goldenMetadata(loadGolden());
    const p = previewSend(metadata, { model: 'claude-test' });
    expect(p).toMatchObject({
      destination: 'https://api.anthropic.com/v1/messages',
      model: 'claude-test',
      findings: [],
      blocked: false,
    });
    expect(p.payload).toEqual(buildPrompt(metadata));
    expect(p.categories.find((c) => c.id === 'column-names')?.count).toBe(30);
  });

  it('matches the request on the wire, which adds only constants', async () => {
    const metadata = clinic();
    const requests: { url: string; headers: Headers; body: Record<string, unknown> }[] = [];
    const fetchSpy = vi.fn((url: unknown, init?: RequestInit) => {
      requests.push({
        url: String(url),
        headers: new Headers(init?.headers),
        body: JSON.parse(init?.body as string) as Record<string, unknown>,
      });
      // The first attempt fails, so the retry is compared as well.
      return Promise.resolve(
        new Response(
          JSON.stringify({
            id: 'msg_test',
            type: 'message',
            role: 'assistant',
            model: 'claude-test',
            content: [{ type: 'text', text: JSON.stringify(heuristicProposal(metadata)) }],
            stop_reason: 'end_turn',
            stop_sequence: null,
            usage: { input_tokens: 1, output_tokens: 1 },
          }),
          {
            status: requests.length === 1 ? 500 : 200,
            headers: { 'content-type': 'application/json', 'retry-after-ms': '1' },
          },
        ),
      );
    });
    const preview = previewSend(metadata, { model: 'claude-test' });
    const provider = createAnthropicProvider({
      apiKey: 'test-key',
      model: 'claude-test',
      fetch: fetchSpy,
    });
    expect(provider.model).toBe('claude-test');
    await provider.propose(buildPrompt(metadata));

    expect(requests).toHaveLength(2);
    expect(requests[1]?.body).toEqual(requests[0]?.body);
    for (const r of requests) {
      const url = new URL(r.url);
      expect(url.origin + url.pathname).toBe(preview.destination);
      expect(r.body.model).toBe(preview.model);
      expect(r.body.system).toBe(preview.payload.system);
      expect(r.body.messages).toEqual([{ role: 'user', content: preview.payload.user }]);
      expect(Object.keys(r.body).sort()).toEqual([
        'fallbacks',
        'max_tokens',
        'messages',
        'model',
        'output_config',
        'system',
      ]);
      const rest = JSON.stringify([r.url, r.body.output_config, [...r.headers.entries()]]);
      for (const e of metadata.entities) expect(rest).not.toContain(e.name);
      expect(r.headers.has('traceparent')).toBe(false);
    }
  });

  it('follows ANTHROPIC_BASE_URL and does not print credentials from it', () => {
    vi.stubEnv('ANTHROPIC_BASE_URL', 'https://user:hunter2@gateway.example/llm/?key=abc');
    const p = previewSend(clinic());
    expect(p.destination).toBe('https://gateway.example/llm/v1/messages');
    const text = renderPreviewPl(p);
    expect(text).toContain('pod adres ustawiony w ANTHROPIC_BASE_URL: https://gateway.example/llm');
    expect(text).not.toContain('do firmy Anthropic');
    expect(text).not.toContain('hunter2');
  });

  it.each([
    ['number_sequence', 'ref_4155550199123'],
    ['identifier', 'Jan Kowalski'],
    ['email', 'jan.kowalski@example.test'],
  ])('when blocked, shows the kind %s and the path but not the value', (kind, value) => {
    const metadata: SchemaMetadata = { entities: [{ name: 'users', columns: [col(value)] }] };
    const p = previewSend(metadata);
    expect(p.blocked).toBe(true);
    expect(p.findings).toContainEqual({ kind, path: '$.entities[0].columns[0].name' });
    expect(p.payload).toEqual({ system: '', user: '' });
    const text = renderPreviewPl(p);
    expect(text).toContain('ZABLOKOWANE');
    expect(text).toContain(`(${kind}): $.entities[0].columns[0].name`);
    expect(JSON.stringify(p) + text).not.toContain(value);
  });

  it('blocks whatever the provider guard would block', async () => {
    const inner = vi.fn(() => Promise.resolve(heuristicProposal({ entities: [] })));
    const guarded = new GuardedProvider({ name: 'inner', propose: inner });
    for (const name of ['users', 'tel_4155550199', 'a_198.51.100.23', 'sk-ant-api03-abcdefghij']) {
      inner.mockClear();
      const metadata: SchemaMetadata = { entities: [{ name, columns: [] }] };
      await guarded.propose(buildPrompt(metadata)).catch(() => undefined);
      if (inner.mock.calls.length === 0) expect(previewSend(metadata).blocked).toBe(true);
    }
  });

  it('blocks metadata that still holds a name the aliases should hide', () => {
    const { metadata, aliases } = aliasNames(clinic(), ['pacjenci_onkologia']);
    expect(previewSend(metadata, { aliases }).blocked).toBe(false);
    expect(previewSend(clinic(), { aliases })).toMatchObject({ blocked: true });
  });

  it('explains in Polish what leaves, what stays and what is out of control', () => {
    const { metadata, aliases } = aliasNames(clinic(), ['pacjenci_onkologia']);
    const p = previewSend(metadata, { aliases });
    const text = renderPreviewPl(p);
    for (const part of [
      'Nic nie zostało wysłane',
      'do firmy Anthropic',
      'Co opuści to urządzenie',
      'nazwy kolumn i pól: 8',
      'Czego nie wysyłamy',
      'wartości z bazy danych',
      'Nazwy też mogą coś ujawnić',
      'Stonekeep nie ma już wpływu',
      'lista zamian',
      p.payload.user,
    ])
      expect(text).toContain(part);
    expect(text).not.toMatch(/pacjenci/i);
  });

  it('never repeats a flagged key in the paths below it', () => {
    const findings = inspectPayload({ 'jan@example.test': { note: '198.51.100.23' } });
    expect(findings.map((f) => f.kind)).toEqual(['email', 'ipv4']);
    expect(JSON.stringify(findings)).not.toContain('jan@');
  });

  it('rejects free text in a hand-edited rule id', () => {
    const datamap: DataMap = {
      version: 1,
      fields: [
        {
          id: 'users.email',
          entity: 'users',
          field: 'email',
          category: 'contact',
          rule: 'Jan Kowalski',
          confidence: 1,
          source: 'sql',
          location: { file: 'a.sql', line: 1 },
        },
      ],
    };
    expect(() => buildSchemaMetadata({ datamap })).toThrow(
      /identifier at \$\.datamap\.fields\[0\]\.rule/,
    );
  });
});

describe('aliasNames', () => {
  it('hides the name, names that contain it, and what the neighbouring fields reveal', () => {
    const { metadata, aliases } = aliasNames(clinic(), [
      'pacjenci_onkologia',
      'wyznanie',
      'kowalski_email',
    ]);
    const sent = JSON.stringify(metadata);
    for (const leak of ['onko', 'pacjen', 'wyznanie', 'kowalski', 'special', 'cee-', 'Stadium'])
      expect(sent).not.toContain(leak);
    const [first, second] = metadata.entities;
    expect(first?.name).toBe('entity_1'); // sorted again, not left in the place of "p"
    expect(second?.columns.map((c) => c.name)).toEqual(['id', 'entity_1_id', 'billing_email']);
    expect(first?.columns).toEqual([
      col('id', 'integer'),
      col('column_2', 'varchar', { category: 'personal_data', rule: 'undisclosed', confidence: 1 }),
      col('column_1', 'varchar', { category: 'contact', rule: 'email', confidence: 1 }),
      col('stadium', null, {
        category: 'personal_data',
        rule: 'undisclosed',
        confidence: 0.87,
      }),
      col('faktury', null),
    ]);
    expect(aliases.hiddenNames()).toEqual([
      'kowalski_email',
      'pacjenci_onkologia',
      'pacjenci_onkologia_id',
      'wyznanie',
    ]);
  });

  it('is stable, collision-free and passes the guard', () => {
    const metadata = clinic();
    metadata.entities.push({ name: 'Entity_1', columns: [col('column_1_old'), col('column_2')] });
    const list = ['pacjenci_onkologia', 'wyznanie', 'stadium'];
    const a = aliasNames(metadata, list);
    const b = aliasNames(metadata, [...list].reverse());
    expect(b.metadata).toEqual(a.metadata);
    const names = a.metadata.entities.flatMap((e) => [e.name, ...e.columns.map((c) => c.name)]);
    for (const n of names) expect(n).toMatch(IDENTIFIER);
    expect(names).toEqual(expect.arrayContaining(['entity_2', 'Entity_1', 'column_3', 'column_4']));
    expect(new Set(a.metadata.entities.map((e) => e.name)).size).toBe(3);
    expect(inspectPayload(a.metadata)).toEqual([]);
    expect(previewSend(a.metadata, { aliases: a.aliases }).blocked).toBe(false);
  });

  it('accepts table.column and other spellings, and refuses unknown names', () => {
    const { aliases } = aliasNames(clinic(), ['PacjenciOnkologia.Wyznanie']);
    expect(aliases.hiddenNames()).toEqual(['wyznanie']);
    expect(() => aliasNames(clinic(), ['wyznanie', 'pacjenci_onkolgia'])).toThrow(
      /not found in the schema: pacjenci_onkolgia/,
    );
  });

  it('leaves the input unchanged and does nothing for an empty list', () => {
    const metadata = clinic();
    aliasNames(metadata, ['wyznanie']);
    expect(metadata).toEqual(clinic());
    expect(aliasNames(metadata, []).metadata).toEqual(metadata);
  });

  it('does not write the map out by accident', () => {
    const { aliases } = aliasNames(clinic(), ['wyznanie']);
    const dumps = [JSON.stringify({ aliases }), inspect(aliases, { showHidden: true, depth: 9 })];
    for (const text of [...dumps, JSON.stringify(Object.entries(aliases))])
      expect(text).not.toContain('wyznanie');
  });
});

describe('aliasNames: forms of a hidden word', () => {
  const schema = (entities: Record<string, string[]>): SchemaMetadata => ({
    entities: Object.entries(entities).map(([name, columns]) => ({
      name,
      columns: columns.map((c) => col(c)),
    })),
  });
  /** Names left readable after hiding `hide`. */
  const left = (hide: string, entities: Record<string, string[]>): string[] => {
    const { metadata, aliases } = aliasNames(schema(entities), [hide]);
    return metadata.entities
      .flatMap((e) => [e.name, ...e.columns.map((c) => c.name)])
      .filter((n) => !aliases.isPseudonym(n));
  };

  it.each<[string, string[]]>([
    ['pacjenci', ['pacjent_id', 'pacjentId', 'kod_pacjenta', 'lista_pacjentow', 'pacjentka']],
    ['pacjent', ['pacjenci_ids', 'pacjentami', 'PACJENT_REF']],
    ['pracownicy', ['pracownik_id', 'pracownika']],
    ['diagnoza', ['diagnozy', 'kod_diagnozie']],
    ['company', ['companies', 'companies_count', 'companyname']],
    ['companies', ['company_id', 'companyId', 'COMPANY_NAME']],
    ['diagnosis', ['diagnoses', 'diagnoses_count']],
    ['diagnoses', ['diagnosis_id']],
    ['addresses', ['address_id']],
    ['address', ['addresses', 'addresses_count']],
    ['boxes', ['box_id']],
    ['hc', ['hc_id', 'old_hc']],
    ['hiv', ['hiv_test', 'last_hiv']],
    ['acme', ['acmeorders', 'acmeref', 'acme_orders']],
    ['pacjenci_onkologia', ['pacjent_onkologii', 'pacjencionkologia_id']],
  ])('hiding the table %s hides %j', (hide, names) => {
    expect(left(hide, { [hide]: ['id'], wizyty: names })).toEqual(['id', 'wizyty']);
  });

  it('keeps the link to the entity for an inflected key', () => {
    const { metadata } = aliasNames(schema({ pacjenci: ['id'], wizyty: ['pacjent_id'] }), [
      'pacjenci',
    ]);
    expect(metadata.entities[1]?.columns[0]?.name).toBe('entity_1_id');
  });

  it('does not rename unrelated names because of a common word', () => {
    expect(
      left('users', {
        users: ['id'],
        x: ['user_id', 'user_agent', 'username', 'used_at', 'order_id'],
      }),
    ).toEqual(['id', 'x', 'user_agent', 'username', 'used_at', 'order_id']);
    expect(left('id', { users: ['id', 'order_id', 'paid'] })).toEqual([
      'users',
      'order_id',
      'paid',
    ]);
    expect(left('email', { users: ['email', 'billing_email', 'name'] })).toEqual([
      'users',
      'billing_email',
      'name',
    ]);
    expect(left('posts', { posts: ['id'], x: ['post_id', 'postal_code', 'post_code'] })).toEqual([
      'id',
      'x',
      'postal_code',
      'post_code',
    ]);
    expect(left('hiv', { hiv: ['id'], x: ['archive', 'hive'] })).toEqual([
      'id',
      'x',
      'archive',
      'hive',
    ]);
  });

  it('lists similar names that were left', () => {
    const check = (hide: string, names: string[]): string[] => {
      const { metadata, aliases } = aliasNames(schema({ [hide]: ['id'], x: names }), [hide]);
      return similarNames(metadata, aliases);
    };
    expect(check('hiv', ['hivstatus', 'hiv_test', 'archive', 'created_at'])).toEqual(['hivstatus']);
    expect(check('hc', ['hcstatus', 'created_at'])).toEqual(['hcstatus']);
    expect(check('acme', ['myacme'])).toEqual(['myacme']);
    expect(check('pacjenci_onkologia', ['onkologia', 'pacjent_id', 'order_id'])).toEqual([
      'onkologia',
      'pacjent_id',
    ]);
    expect(check('users', ['username', 'user_id', 'order_id'])).toEqual(['username']);
  });

  it('the preview lists them and says that other forms may remain', () => {
    const render = (names: string[]): string => {
      const { metadata, aliases } = aliasNames(schema({ hiv: names }), ['hiv']);
      return renderPreviewPl(previewSend(metadata, { aliases }));
    };
    expect(render(['hivstatus'])).toMatch(/formy ukrytych słów mogły pozostać.*hivstatus/);
    expect(render(['id'])).toMatch(/formy ukrytych słów mogły pozostać.*nie zna wszystkich/);
    expect(renderPreviewPl(previewSend(schema({ users: ['id'] })))).not.toContain('formy ukrytych');
  });
});

describe('sign-in request before the actual one', () => {
  const keys = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_IDENTITY_TOKEN_FILE'];
  const federation = {
    ANTHROPIC_IDENTITY_TOKEN: 'identity-token-value',
    ANTHROPIC_FEDERATION_RULE_ID: 'rule-test',
    ANTHROPIC_ORGANIZATION_ID: 'org-test',
  };

  it('is in the preview exactly when the SDK makes it', async () => {
    for (const k of keys) vi.stubEnv(k, '');
    vi.stubEnv('ANTHROPIC_PROFILE', '');
    for (const [k, v] of Object.entries(federation)) vi.stubEnv(k, v);
    const urls: string[] = [];
    const bodies: string[] = [];
    const fetchSpy = vi.fn((url: unknown, init?: RequestInit) => {
      urls.push(new URL(String(url)).origin + new URL(String(url)).pathname);
      bodies.push(init?.body as string);
      return Promise.resolve(
        new Response(
          JSON.stringify({ access_token: 'minted', token_type: 'Bearer', expires_in: 3600 }),
          {
            status: urls.length === 1 ? 200 : 400,
            headers: { 'content-type': 'application/json' },
          },
        ),
      );
    });
    const preview = previewSend(clinic());
    const provider = createAnthropicProvider({ fetch: fetchSpy });
    await expect(provider.propose(buildPrompt(clinic()))).rejects.toThrow();
    expect(urls).toEqual([preview.tokenExchange, preview.destination]);
    expect(bodies[0]).toContain('identity-token-value');
    expect(bodies[0]).not.toContain('pacjenci');

    const text = renderPreviewPl(preview);
    expect(text).toContain('https://api.anthropic.com/v1/oauth/token');
    expect(text).not.toContain('identity-token-value');
  });

  it('is not in the preview with an API key', () => {
    for (const [k, v] of Object.entries(federation)) vi.stubEnv(k, v);
    vi.stubEnv('ANTHROPIC_API_KEY', 'test-key');
    const preview = previewSend(clinic());
    expect(preview.tokenExchange).toBeUndefined();
    expect(renderPreviewPl(preview)).not.toContain('/v1/oauth/token');
  });
});

describe('restoreProposal', () => {
  it('restores every place that carries a name, including free text', () => {
    const { aliases } = aliasNames(clinic(), ['pacjenci_onkologia', 'wyznanie']);
    const answer: Proposal = {
      subject: { table: 'entity_1', key: 'id' },
      retain: [{ table: 'invoices', reason: 'Paid by entity_1.', anonymize: ['entity_1_id'] }],
      foreignKeys: [{ table: 'invoices', column: 'entity_1_id', references: 'entity_1.id' }],
      mask: [{ table: 'entity_1', column: 'column_1', strategy: 'token' }],
      exclude: ['entity_1'],
      notes: ['Check Entity_1.column_1 (`column_1`); my_entity_1 and entity_12 are other names.'],
    };
    expect(restoreProposal(answer, aliases)).toEqual({
      subject: { table: 'pacjenci_onkologia', key: 'id' },
      retain: [
        {
          table: 'invoices',
          reason: 'Paid by pacjenci_onkologia.',
          anonymize: ['pacjenci_onkologia_id'],
        },
      ],
      foreignKeys: [
        {
          table: 'invoices',
          column: 'pacjenci_onkologia_id',
          references: 'pacjenci_onkologia.id',
        },
      ],
      mask: [{ table: 'pacjenci_onkologia', column: 'wyznanie', strategy: 'token' }],
      exclude: ['pacjenci_onkologia'],
      notes: [
        'Check pacjenci_onkologia.wyznanie (`wyznanie`); my_entity_1 and entity_12 are other names.',
      ],
    });
  });

  it('keeps more than nine pseudonyms and names with "$" apart', () => {
    const names = Array.from({ length: 12 }, (_, i) => `klient$&_${String.fromCharCode(97 + i)}`);
    const metadata: SchemaMetadata = {
      entities: [{ name: 'users', columns: names.map((n) => col(n)) }],
    };
    const { metadata: sent, aliases } = aliasNames(metadata, names);
    expect(sent.entities[0]?.columns.map((c) => aliases.restore(c.name))).toEqual(names);
  });
});

describe('suggestSensitiveNames', () => {
  it('finds telling, classified and unusual names', () => {
    expect(suggestSensitiveNames(clinic())).toEqual(
      expect.arrayContaining(['pacjenci_onkologia', 'wyznanie', 'kowalski_email']),
    );
    const of = (name: string) =>
      suggestSensitiveNames({ entities: [{ name, columns: [col('id')] }] });
    for (const name of ['hiv_results', 'AcmeOrders', 'whistleblower_reports', 'klient_20394'])
      expect(of(name)).toEqual([name]);
  });

  it('stays quiet on an ordinary shop schema', () => {
    expect(suggestSensitiveNames(goldenMetadata(loadGolden()))).toEqual([]);
    const ordinary = ['partial_refund', 'polityka_prywatnosci', 'health_check', 'race_condition'];
    expect(
      suggestSensitiveNames({
        entities: [{ name: 'zamowienia', columns: ordinary.map((n) => col(n)) }],
      }),
    ).toEqual([]);
  });

  it('leaves nothing more to suggest after its own names are hidden', () => {
    const metadata = clinic();
    const sent = aliasNames(metadata, suggestSensitiveNames(metadata)).metadata;
    expect(suggestSensitiveNames(sent)).toEqual([]);
  });
});

describe('runSetup: preview and alias', () => {
  const FIXTURE = fileURLToPath(new URL('../../../fixtures/postgres-shop/', import.meta.url));
  let dir: string;
  let out: string;
  let sent: PromptPayload[];
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'stonekeep-preview-'));
    for (const f of ['schema.sql', 'stonekeep-datamap.json'])
      cpSync(join(FIXTURE, f), join(dir, f));
    writeFileSync(
      join(dir, 'clinic.sql'),
      'CREATE TABLE pacjenci_onkologia (id integer PRIMARY KEY, wyznanie varchar(40));\n' +
        'CREATE TABLE wizyty (id integer PRIMARY KEY, pacjenci_onkologia_id integer);\n',
    );
    const path = join(dir, 'stonekeep-datamap.json');
    const datamap = JSON.parse(readFileSync(path, 'utf8')) as DataMap;
    datamap.fields.push({
      id: 'pacjenci_onkologia.wyznanie',
      entity: 'pacjenci_onkologia',
      field: 'wyznanie',
      category: 'special_category',
      rule: 'cee-special-category',
      confidence: 0.9,
      source: 'sql',
      location: { file: 'clinic.sql', line: 1 },
    });
    writeFileSync(path, JSON.stringify(datamap));
    out = '';
    sent = [];
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  /** A stand-in for a remote model: plans from the metadata it was sent, nothing else. */
  const remote = (): ProposalProvider => ({
    name: 'fake-remote',
    propose: (p) => {
      sent.push(p);
      const metadata = JSON.parse(p.user.slice(p.user.indexOf('\n'))) as SchemaMetadata;
      const entity = metadata.entities.find((e) =>
        e.columns.some((c) => c.pii?.rule === 'undisclosed'),
      );
      return Promise.resolve({
        ...heuristicProposal(metadata),
        ...(entity ? { notes: [`Is ${entity.name} the subject?`] } : {}),
      });
    },
  });
  const setup = (extra: Partial<SetupOptions>) =>
    runSetup({
      root: dir,
      datamapPath: join(dir, 'stonekeep-datamap.json'),
      connectorPath: join(dir, 'stonekeep.connector.yaml'),
      provider: remote(),
      io: {
        stdout: (t) => (out += t),
        stderr: (t) => (out += t),
        ask: () => Promise.resolve('Y'),
      },
      ...extra,
    });

  it('preview sends nothing and saves nothing, even when the user would say yes', async () => {
    const fetchSpy = vi.fn(() => Promise.reject(new Error('network')));
    vi.stubGlobal('fetch', fetchSpy);
    const before = readdirSync(dir);
    const r = await setup({
      preview: true,
      provider: createAnthropicProvider({ apiKey: 'test-key', model: 'claude-test' }),
    });
    expect(r).toMatchObject({ saved: false, changed: false, yaml: '' });
    expect(r.preview).toMatchObject({ blocked: false, model: 'claude-test' });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(readdirSync(dir)).toEqual(before);
    expect(out).toContain('Podgląd wysyłki');
    expect(out).toMatch(/warto rozważyć ich ukrycie: .*pacjenci_onkologia/);
    expect(out).not.toMatch(/Sending|Wysyłam/);
    expect(out).not.toContain('test-key');
  });

  it('preview shows the same payload a real run sends', async () => {
    const alias = ['pacjenci_onkologia', 'wyznanie'];
    const preview = (await setup({ preview: true, alias })).preview;
    expect(sent).toEqual([]);
    await setup({ alias });
    expect(sent).toEqual([preview?.payload]);
  });

  it('preview of a blocked request explains the reason without the value', async () => {
    const path = join(dir, 'stonekeep-datamap.json');
    const datamap = JSON.parse(readFileSync(path, 'utf8')) as DataMap;
    const [field] = datamap.fields;
    if (!field) throw new Error('fixture has no fields');
    datamap.fields.push({ ...field, id: 'x', field: 'jan.kowalski@example.test' });
    writeFileSync(path, JSON.stringify(datamap));
    const r = await setup({ preview: true });
    expect(r.preview?.blocked).toBe(true);
    expect(out).toContain('ZABLOKOWANE');
    expect(out).toMatch(/\$\.datamap\.fields\[\d+\]\.field/);
    expect(out).not.toContain('kowalski');
  });

  /** The project says its language in its settings; without them it is Polish. */
  const english = (): void => {
    writeFileSync(join(dir, 'stonekeep.config.json'), JSON.stringify({ language: 'en' }));
  };
  const WORDS = {
    pl: {
      hidden: 'Nazwy zastąpione pseudonimami: ',
      similar: 'uwaga: nazwy podobne do ukrytej, ale wysyłane bez zmiany: hivstatus',
      otherForms: 'Inne formy ukrytego słowa mogły zostać',
      sending: 'Wysyłam same nazwy ze schematu',
    },
    en: {
      hidden: 'Hidden behind pseudonyms: ',
      similar: 'warning: similar to a hidden name, but sent as is: hivstatus',
      otherForms: 'Other forms of a hidden word may remain',
      sending: 'Sending schema metadata only',
    },
  } as const;
  const other = { pl: 'en', en: 'pl' } as const;

  it.each([
    [['pacjenci_onkologia', 'wyznanie'], 'pl' as const],
    [['pacjenci_onkologia', 'wyznanie'], 'en' as const],
    ['suggested' as const, 'pl' as const],
    ['suggested' as const, 'en' as const],
  ])(
    'alias %j hides the names from the model and saves the original ones (%s)',
    async (alias, lang) => {
      if (lang === 'en') english();
      const r = await setup({ alias });
      expect(sent).toHaveLength(1);
      expect(sent[0]?.user).not.toMatch(/pacjen|onkolog|wyznanie/i);
      expect(sent[0]?.user).toContain('entity_1_id');
      expect(r.saved).toBe(true);
      const yaml = readFileSync(join(dir, 'stonekeep.connector.yaml'), 'utf8');
      expect(yaml).toContain('pacjenci_onkologia.wyznanie: token');
      expect(yaml).toContain('Is pacjenci_onkologia the subject?');
      expect(yaml).not.toMatch(/entity_\d|column_\d/);
      expect(out).toContain(WORDS[lang].hidden);
      expect(out).not.toContain(WORDS[other[lang]].hidden);
      expect(out).toContain(WORDS[lang].sending);
      expect(r.warnings).toEqual([]);
    },
  );

  it('warns when the model leaves a hidden personal-data column unmasked', async () => {
    const provider: ProposalProvider = {
      name: 'lazy',
      propose: () =>
        Promise.resolve({
          ...heuristicProposal({ entities: [] }),
          subject: { table: 'users', key: 'id' },
        }),
    };
    const r = await setup({ alias: ['wyznanie'], provider });
    expect(r.warnings).toContainEqual(expect.stringContaining('"pacjenci_onkologia.wyznanie"'));
  });

  it.each(['pl', 'en'] as const)(
    'a normal run names what it left and says that forms may remain (%s)',
    async (lang) => {
      if (lang === 'en') english();
      writeFileSync(
        join(dir, 'hiv.sql'),
        'CREATE TABLE hiv (id integer PRIMARY KEY, hivstatus text);\n',
      );
      await setup({ alias: ['hiv'] });
      expect(out).toContain(WORDS[lang].similar);
      expect(out).toContain(WORDS[lang].otherForms);
      for (const word of Object.values(WORDS[other[lang]])) expect(out).not.toContain(word);
      // said before anything leaves
      expect(out).toContain(WORDS[lang].sending);
      expect(out.indexOf('hivstatus')).toBeLessThan(out.indexOf(WORDS[lang].sending));
    },
  );

  it('a typo in the list stops before anything is sent', async () => {
    await expect(setup({ alias: ['pacjenci_onkolgia'] })).rejects.toThrow(/not found/);
    expect(sent).toEqual([]);
  });

  it('offline mode never says it is sending, with or without preview and alias', async () => {
    await setup({ provider: heuristicProvider, alias: 'suggested' });
    expect(out).toContain('niczego nie wysłano');
    expect(out).not.toMatch(/Sending|Wysyłam/);
    expect(readFileSync(join(dir, 'stonekeep.connector.yaml'), 'utf8')).toContain(
      'pacjenci_onkologia.wyznanie: token',
    );
    rmSync(join(dir, 'stonekeep.connector.yaml'));
    out = '';
    const r = await setup({ provider: heuristicProvider, preview: true });
    expect(r.preview).toBeUndefined();
    expect(out).toContain('nic nie jest wysyłane');
    expect(out).not.toMatch(/Sending|Wysyłam/);
    expect(existsSync(join(dir, 'stonekeep.connector.yaml'))).toBe(false);
  });
});
