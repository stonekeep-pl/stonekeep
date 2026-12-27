/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment -- a description is edited freely here */
/**
 * The page for agencies holds one whole example of an own description. It is taken from the page and
 * run here, so the page cannot drift from the program. Also the checker that speaks Polish, the
 * proposals for `init`, and the phone numbers.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  BUILTIN_DEFINITIONS,
  OWN_PL,
  SERVICE_SIGNS,
  connectorSnippet,
  defaultSecretResolver,
  definedPlugin,
  explainDefinitionPl,
  parseServiceDefinition,
  phoneDigits,
  proposeServices,
} from '../src/index.js';
import { testHttp } from './fakes.js';

const page = readFileSync(
  fileURLToPath(new URL('../../docs/wlasna-usluga.md', import.meta.url)),
  'utf8',
);
const example = /```json\n([\s\S]*?)\n```/.exec(page)?.[1] ?? '';

const server = setupServer();
beforeAll(() => {
  server.listen({ onUnhandledRequest: 'error' });
});
afterAll(() => {
  server.close();
});

/** The fragments under "Mniej typowe usługi": each replaces fields of the example. */
const fragments = [...page.matchAll(/```json\n([\s\S]*?)\n```/g)].slice(1).map((m) => m[1] ?? '');

describe('the fragments on the page for less usual services', () => {
  it('there are six of them and together they name names another option', () => {
    expect(fragments).toHaveLength(6);
    const all = fragments.join('\n');
    for (const option of [
      ...['"kind": "token"', '"pagingAt"', '"nextParam"', '"kind": "link"'],
      ...['"rowsKeyed"', '"oneOf"', '"headers"', '"notFound"'],
    ])
      expect(all, option).toContain(option);
  });

  it.each(fragments.map((f, i) => [i + 1, f] as const))(
    'fragment %i put into the example passes the same check as a whole file',
    (_, fragment) => {
      const whole = JSON.parse(example) as Record<string, any>;
      const part = JSON.parse(fragment) as Record<string, any>;
      const merged = {
        ...whole,
        ...part,
        record: { ...whole['record'], ...part['record'] },
      };
      expect(explainDefinitionPl(JSON.stringify(merged))).toEqual({ ok: true, problemsPl: [] });
    },
  );

  it('the same options written wrongly are named in Polish', () => {
    const whole = JSON.parse(example) as Record<string, any>;
    const broken = {
      ...whole,
      headers: { Authorization: 'x' },
      record: {
        ...whole['record'],
        find: {
          ...whole['record'].find,
          rowsKeyed: true,
          paging: { kind: 'link', param: 'page_info', sizeParam: 'limit', size: 100 },
          pagingIn: 'body',
        },
      },
    };
    const verdict = explainDefinitionPl(JSON.stringify(broken));
    expect(verdict.ok).toBe(false);
    const text = verdict.problemsPl.join('\n');
    expect(text).toContain('rowsKeyed: true wymaga');
    expect(text).toContain('stronicowanie link działa tylko');
    expect(text).toContain('tego nagłówka nie można ustawić');
  });
});

describe('the example on the page "Dodaj własną usługę"', () => {
  it('passes the check and runs: finds her, copies her record, erases nothing', async () => {
    expect(explainDefinitionPl(example)).toEqual({ ok: true, problemsPl: [] });
    const parsed = parseServiceDefinition(JSON.parse(example));
    if (!parsed.ok) throw new Error(parsed.problems.join('; '));
    const plugin = definedPlugin(parsed.definition, { origin: 'user', erase: 'refused' });
    const methods: string[] = [];
    const row = {
      id: 7,
      email: 'alice@wonderland-mail.net',
      first_name: 'Alice',
      last_name: 'Liddell',
    };
    server.resetHandlers(
      http.all('*', ({ request }) => {
        methods.push(request.method);
        if (request.headers.get('authorization') !== 'Bearer own-key-0000')
          return new HttpResponse(null, { status: 401 });
        return undefined;
      }),
      http.get('https://moj-crm.test/v1/contacts', ({ request }) =>
        HttpResponse.json({
          items: new URL(request.url).searchParams.get('page') === '1' ? [row] : [],
        }),
      ),
      http.get('https://moj-crm.test/v1/contacts/7', () => HttpResponse.json(row)),
    );
    const connector = await plugin.create(
      plugin.configSchema.parse({
        type: 'moj-crm',
        apiKey: 'env:KEY',
        apiBase: 'https://moj-crm.test',
        identity: { email: { column: 'email' }, name: { column: 'full_name' } },
      }),
      {
        secrets: defaultSecretResolver({ KEY: 'own-key-0000' }),
        logger: () => undefined,
        http: testHttp(),
      },
    );
    const her = { email: 'alice@wonderland-mail.net', name: 'Alice Liddell' };
    const copy = await connector.export?.(her);
    expect(copy?.records).toEqual([{ resource: 'contact', data: row }]);
    expect(copy?.missingPl).toContain(OWN_PL);
    const out = await connector.erase(her, 'delete', { dryRun: false });
    expect(out.coverage).toContainEqual({
      resource: 'contact',
      state: 'manual_required',
      reason: 'no_erase_api',
      count: 1,
    });
    expect(JSON.stringify(out.coverage)).not.toMatch(/executed|planned/);
    expect(new Set(methods)).toEqual(new Set(['GET']));
  });
});

describe('the check of a description speaks Polish and calls nothing', () => {
  const broken = (change: (d: Record<string, any>) => void): string[] => {
    const d = JSON.parse(example) as Record<string, any>;
    change(d);
    return explainDefinitionPl(JSON.stringify(d)).problemsPl;
  };
  it.each([
    [
      'not JSON',
      (): string[] => explainDefinitionPl('{ nie json').problemsPl,
      'plik: to nie jest poprawny JSON',
    ],
    [
      'a host with a scheme',
      () => broken((d) => (d.host = 'https://api.moj-crm.example')),
      'host: niedozwolony zapis',
    ],
    ['an unknown field', () => broken((d) => (d.script = 'rm -rf')), 'nieznane pola: script'],
    [
      'a missing field',
      () => broken((d) => delete d.record.manualPl),
      'record.manualPl: pole jest wymagane',
    ],
    [
      'a list without paging',
      () => broken((d) => delete d.record.find.paging),
      'lista wymaga paging albo complete: true',
    ],
    [
      'a search without the value',
      () => broken((d) => (d.record.find.query = {})),
      'wyszukiwanie musi używać {value}',
    ],
    [
      'a page of docs without https',
      () => broken((d) => (d.docs[0].url = 'http://moj-crm.example')),
      'docs.0.url',
    ],
    [
      'a wrong kind of search',
      () => broken((d) => (d.record.find.by = 'pesel')),
      'dozwolone wartości: email, phone',
    ],
  ])('%s', (_, run, expected) => {
    const problems = run();
    expect(problems.join('\n')).toContain(expected);
    // Every line names the place and has no English sentence of the validator.
    for (const p of problems) expect(p).toMatch(/^[\w.]+: /);
    expect(problems.join('\n')).not.toMatch(/Required|Invalid|Expected|Unrecognized/);
  });
});

describe('what init can propose', () => {
  it('every described service has signs, and a snippet that names no value', () => {
    for (const d of BUILTIN_DEFINITIONS) {
      expect(SERVICE_SIGNS[d.id], d.id).toBeDefined();
      const snippet = connectorSnippet(d);
      expect(snippet).toContain(`- type: ${d.id}`);
      expect(snippet).toMatch(/apiKey: env:[A-Z0-9_]+_API_KEY/);
      for (const name of Object.keys(d.settings)) expect(snippet).toContain(`${name}:`);
    }
  });
  it('proposes by a package, a host or a name, once per service, and nothing for strangers', () => {
    expect(proposeServices({})).toEqual([]);
    expect(proposeServices({ npm: ['left-pad'], envNames: ['DATABASE_URL'] })).toEqual([]);
    const seen = proposeServices({
      npm: ['smsapi', '@getbrevo/brevo'],
      envNames: ['BREVO_API_KEY'],
      hosts: ['https://firma.livespace.io/api/v2'],
    });
    expect(seen.map((p) => [p.id, p.seen])).toEqual([
      ['brevo', 'npm: @getbrevo/brevo'],
      ['smsapi', 'npm: smsapi'],
      ['livespace', 'adres: livespace.io'],
    ]);
    for (const p of seen) expect(p.docs).toMatch(/^https:\/\//);
  });
});

describe('phone numbers', () => {
  it('+48, 0048, spaces and dashes are one number; too short is none', () => {
    for (const v of [
      '+48 600 100 200',
      '0048600100200',
      '600-100-200',
      '48600100200',
      ' 600100200 ',
    ])
      expect(phoneDigits(v), v).toBe('48600100200');
    expect(phoneDigits('+49 30 1234567')).toBe('49301234567');
    expect(phoneDigits('12345')).toBe('');
    expect(phoneDigits(undefined)).toBe('');
  });
});
