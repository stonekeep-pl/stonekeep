import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { pluginCapabilitiesSchema, type PluginCapabilities } from '../src/capabilities.js';
import { CONNECTOR_RUNS } from '../src/capabilities/connector-runs.js';
import { createDefaultRegistry } from '../src/index.js';
import {
  GDPR_ROLE_PL,
  buildCapabilityModel,
  buildStateModel,
  howCheckedPl,
  renderCapabilityHtml,
  renderCapabilityMarkdown,
  renderCapabilitySummaryHtml,
  renderCapabilitySummaryMarkdown,
  renderStateMarkdown,
  replaceGenerated,
  type CapabilityInput,
} from '../src/capability-table.js';

// Synthetic declarations, not the real ones.
const alpha: PluginCapabilities = {
  version: 1,
  labelPl: 'Alfa <script>alert(1)</script> | "x"',
  resources: [
    {
      resource: 'people',
      labelPl: 'Osoby & kontakty',
      operations: {
        search: { api: 'documented', implemented: true, verified: 'mock' },
        export: { api: 'documented', implemented: false, verified: 'none' },
        unsubscribe: {
          api: 'documented',
          implemented: true,
          verified: 'sandbox',
          notePl: 'Rekord zostaje.',
        },
        erase: { api: 'not_documented', implemented: false, verified: 'none' },
        manual: { api: 'unknown', implemented: true, verified: 'none' },
      },
    },
  ],
  matching: [{ field: 'email', trust: 'probable', notePl: 'Tylko po adresie.' }],
  permissions: ['read:people'],
  dryRun: 'reads_only',
  docs: [
    { url: 'https://example.test/docs?a=1&b="2"', checkedOn: '2026-01-02' },
    { url: 'javascript:alert(1)', checkedOn: '2026-01-02' },
  ],
  limitsPl: ['Limit 10 zapytań.'],
  gdprRole: 'to_be_assessed',
};
const beta: PluginCapabilities = {
  version: 1,
  labelPl: 'Beta',
  resources: [
    {
      resource: 'orders',
      labelPl: 'Zamówienia',
      operations: { erase: { api: 'documented', implemented: true, verified: 'production' } },
    },
  ],
  matching: [{ field: 'id', trust: 'exact', notePl: 'Identyfikator dostawcy.' }],
  permissions: [],
  dryRun: 'no_calls',
  docs: [{ url: 'https://example.test/beta', checkedOn: '2026-02-03' }],
  limitsPl: ['Brak.'],
  gdprRole: 'to_be_assessed',
};
const inputs: CapabilityInput[] = [
  { type: 'beta', capabilities: beta },
  { type: 'alpha', capabilities: alpha },
];

function cellsOf(i: number) {
  const cells = buildCapabilityModel(inputs)[i]?.resources[0]?.cells;
  if (!cells) throw new Error('missing provider');
  return cells;
}

describe('model', () => {
  it('sorts providers and gives each state its own plain label', () => {
    const m = buildCapabilityModel(inputs);
    expect(m.map((p) => p.type)).toEqual(['alpha', 'beta']);
    const c = cellsOf(0);
    expect(c.search.stateLabel).toBe('Automatycznie');
    expect(c.manual.stateLabel).toBe('Ręcznie');
    expect(c.export.stateLabel).toBe('API dostawcy na to pozwala, Stonekeep jeszcze nie');
    expect(c.erase.stateLabel).toBe('Dostawca nie opisuje takiej możliwości');
    expect(c.restrict.stateLabel).toBe('Nie wiadomo');
  });

  it('never hides a mock and keeps unsubscribe apart from erase', () => {
    const c = cellsOf(0);
    expect(c.search.verifiedLabel).toContain('tylko na atrapie API');
    expect(c.unsubscribe.verifiedLabel).toBe('na środowisku testowym dostawcy');
    expect(c.unsubscribe.stateLabel).not.toBe(c.erase.stateLabel);
  });

  it('treats an operation left out as unknown', () => {
    const c = cellsOf(1);
    expect(c.search.state).toBe('unknown');
    expect(c.search.verifiedLabel).toBeNull();
    expect(c.erase.verifiedLabel).toBe('na produkcyjnym API dostawcy');
  });
});

describe('markdown', () => {
  const md = renderCapabilityMarkdown(inputs);

  it('states the checks, trust, dry run, dates, limits and the role sentence', () => {
    expect(md).toContain('sprawdzono: tylko na atrapie API');
    expect(md).toContain('Prawdopodobne');
    expect(md).toContain('Dokładne');
    expect(md).toContain('wywołuje API dostawcy tylko do odczytu');
    expect(md).toContain('w ogóle nie wywołuje dostawcy');
    expect(md).toContain('sprawdzona 2026-01-02');
    expect(md).toContain('Limit 10 zapytań.');
    expect(md).toContain('Wypisanie z wiadomości');
    expect(md).toContain('Usunięcie danych');
    expect(md).toContain(GDPR_ROLE_PL);
    expect(md).toContain('**Nie wiadomo**');
  });

  it('escapes table breakers and markup', () => {
    expect(md).not.toContain('<script>');
    expect(md).toContain('\\<script\\>');
    expect(md).toContain('\\|');
    for (const line of md.split('\n').filter((l) => l.startsWith('| Osoby')))
      expect(line.split(/(?<!\\)\|/).length).toBe(10);
  });

  it('is deterministic regardless of input order', () => {
    expect(renderCapabilityMarkdown([...inputs].reverse())).toBe(md);
    expect(renderCapabilityMarkdown(inputs)).toBe(md);
  });

  it('says so when nothing is declared', () => {
    expect(renderCapabilityMarkdown([])).toContain('Brak zadeklarowanych możliwości.');
  });
});

describe('html', () => {
  const html = renderCapabilityHtml(inputs);

  it('is an accessible table with caption, scopes and data-label', () => {
    expect(html).toContain('<caption>');
    expect(html).toContain('<th scope="col">Usunięcie danych</th>');
    expect(html).toContain('<th scope="row" data-label="Rodzaj danych">');
    expect(html).toContain('data-label="Wypisanie z wiadomości"');
    expect(html).toContain('Sprawdzono: tylko na atrapie API');
    expect(html).toContain(GDPR_ROLE_PL);
  });

  it('escapes text and attributes, has no scripts or inline styles, and links only http(s)', () => {
    expect(html).not.toContain('<script');
    expect(html).not.toMatch(/\sstyle=/);
    expect(html).not.toMatch(/\son[a-z]+=/);
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('href="https://example.test/docs?a=1&amp;b=&quot;2&quot;"');
    expect(html).not.toContain('href="javascript');
    expect(html).toContain('javascript:alert(1)');
  });

  it('prefixes every class with cap-', () => {
    const classes = [...html.matchAll(/class="([^"]+)"/g)].flatMap((m) => (m[1] ?? '').split(' '));
    expect(classes.length).toBeGreaterThan(0);
    for (const c of classes) expect(c.startsWith('cap-')).toBe(true);
  });

  it('is deterministic', () => {
    expect(renderCapabilityHtml([...inputs].reverse())).toBe(html);
  });
});

describe('replaceGenerated', () => {
  const s = '<!-- generated:t:start -->';
  const e = '<!-- generated:t:end -->';

  it('replaces only what is between the markers, idempotently', () => {
    const once = replaceGenerated(`a\n${s}\nold\n${e}\nz`, 't', 'new');
    expect(once).toBe(`a\n${s}\nnew\n${e}\nz`);
    expect(replaceGenerated(once, 't', 'new')).toBe(once);
    expect(replaceGenerated(once, 't', '')).toBe(`a\n${s}\n${e}\nz`);
  });

  it('throws on missing, duplicated or reversed markers', () => {
    expect(() => replaceGenerated('nothing', 't', 'x')).toThrow(/missing/);
    expect(() => replaceGenerated(`${s}\n${e}`, 'other', 'x')).toThrow(/missing/);
    expect(() => replaceGenerated(`${s}${s}${e}`, 't', 'x')).toThrow(/duplicated/);
    expect(() => replaceGenerated(`${s}${e}${e}`, 't', 'x')).toThrow(/duplicated/);
    expect(() => replaceGenerated(`${e}${s}`, 't', 'x')).toThrow(/reversed/);
  });
});

describe('declarations of the built-in plugins', () => {
  const declared = createDefaultRegistry()
    .listCapabilities()
    .map(({ type, capabilities }) => {
      if (!capabilities) throw new Error(`plugin "${type}" declares no capabilities`);
      return { type, capabilities: pluginCapabilitiesSchema.parse(capabilities) };
    });
  const generated = (file: string, id = 'capabilities'): string => {
    const text = readFileSync(new URL(file, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
    const part = new RegExp(
      `<!-- generated:${id}:start -->([\\s\\S]*?)<!-- generated:${id}:end -->`,
    );
    const found = part.exec(text)?.[1];
    if (found === undefined) throw new Error(`${file} has no generated part`);
    return found.trim();
  };
  // Run `node packages/connectors/scripts/write-capability-table.mjs` after changing a declaration.
  it('the docs table says what the registry declares', () => {
    expect(generated('../../docs/integracje.md')).toBe(renderCapabilityMarkdown(declared).trim());
  });

  it('the docs summary says what the registry declares', () => {
    expect(generated('../../docs/integracje.md', 'capabilities-summary')).toBe(
      renderCapabilitySummaryMarkdown(declared).trim(),
    );
  });

  it('the docs state table says what the registry declares', () => {
    expect(generated('../../docs/integracje.md', 'integration-state')).toBe(
      renderStateMarkdown(declared).trim(),
    );
  });

  it('the state table claims no real account and no erasure where there is none', () => {
    const rows = buildStateModel(declared);
    expect(rows.map((r) => r.type).sort()).toEqual([
      ...['auth0', 'baselinker', 'brevo', 'fakturownia', 'freshdesk', 'getresponse', 'hubspot'],
      ...['idosell', 'inpost', 'intercom', 'klaviyo', 'livespace', 'mailchimp', 'mailerlite'],
      ...['payu', 'pipedrive', 'przelewy24', 'sendgrid', 'shopify', 'smsapi', 'stripe'],
      ...['usercom', 'woocommerce', 'zendesk'],
    ]);
    // The services described by data find and copy, name a manual step, and erase nothing.
    for (const type of [
      ...['brevo', 'mailerlite', 'freshdesk', 'pipedrive', 'woocommerce'],
      ...['idosell', 'smsapi', 'inpost', 'usercom', 'livespace'],
      ...['hubspot', 'klaviyo', 'zendesk', 'intercom'],
      ...['shopify', 'sendgrid'],
    ]) {
      const row = rows.find((r) => r.type === type);
      expect(row?.erases, type).toEqual([]);
      expect(row?.finds.length, type).toBeGreaterThan(0);
      expect(row?.manual.length, type).toBeGreaterThan(0);
    }
    // Two were seen on a real account by the contract check, in part. The words say which part, and
    // whether the program itself ran there: that follows from the recorded runs alone.
    const partly: Record<string, string> = {
      payu: 'założenia sprawdzono 2026-12-27 na publicznym sandboksie PayU (logowanie, pusta lista kart wymyślonego klienta i odmowa usunięcia cudzego tokenu, bez usunięcia prawdziwego tokenu karty)',
      fakturownia:
        'założenia sprawdzono 2026-12-27 na koncie próbnym Fakturowni (klienci i faktury proforma: wyszukanie, zmiana i usunięcie karty, lista faktur klienta, faktura po wyczyszczeniu i po usunięciu karty, bez zwykłej faktury VAT, bez KSeF i bez wysyłki e-mailem)',
    };
    for (const r of rows) {
      const ran = CONNECTOR_RUNS[r.type];
      if (ran !== undefined)
        expect(r.checkedPl).toContain(`prawdziwe konto: sam program działał ${ran.on} `);
      else if (partly[r.type] !== undefined)
        expect(r.checkedPl).toContain('prawdziwe konto: sam program dotąd nie, a same założenia');
      else expect(r.checkedPl).toContain('prawdziwe konto: dotąd nie');
      if (partly[r.type] !== undefined)
        expect(r.checkedPl.endsWith(partly[r.type] ?? '')).toBe(true);
      expect(r.checkedPl).not.toContain('prawdziwe konto: tak');
      expect(r.checkedPl).toMatch(/dokumentacja dostawcy: czytana 2026-12-\d\d/);
      expect(r.checkedPl).toContain('atrapa (program udający usługę): tak');
    }
    const p24 = rows.find((r) => r.type === 'przelewy24');
    expect(p24).toMatchObject({ finds: [], exports: [], erases: [] });
    expect(p24?.manual.length).toBeGreaterThan(0);
    expect(p24?.checkedPl).toContain('nieodczytanych 0');
    // a part of these API pages could not be read, and the table does not hide that
    const getresponse = rows.find((r) => r.type === 'getresponse');
    expect(getresponse?.checkedPl).toMatch(/nieodczytanych [1-9]/);
    // an undeclared plugin gets no guess
    expect(renderStateMarkdown([{ type: 'x' }])).toContain('Nie wiadomo: brak deklaracji');
    expect(howCheckedPl('x', undefined)).toBe('Nie wiadomo: brak deklaracji');
  });

  it('never promises an erasure that no plugin performs', () => {
    const erases = (type: string, resource: string) =>
      declared
        .find((d) => d.type === type)
        ?.capabilities.resources.find((r) => r.resource === resource)?.operations.erase
        ?.implemented;
    expect(erases('przelewy24', 'transaction')).toBe(false);
    expect(erases('payu', 'blik_token')).toBe(false);
    expect(erases('payu', 'order')).toBe(false);
    // Above a stand-in is only what a recorded run of the connector did on a record, and all of that.
    for (const { type, capabilities } of declared)
      for (const r of capabilities.resources)
        for (const [operation, support] of Object.entries(r.operations)) {
          const ran = CONNECTOR_RUNS[type]?.record.includes(`${r.resource}.${operation}`) === true;
          if (ran)
            expect(['sandbox', 'production'], `${type} ${r.resource}`).toContain(support.verified);
          else expect(['none', 'mock'], `${type} ${r.resource}`).toContain(support.verified);
        }
  });
});

describe('undeclared plugin, summary, unknown rows, urls', () => {
  const gamma: PluginCapabilities = {
    ...beta,
    labelPl: 'Gamma',
    resources: [
      { resource: 'empty', labelPl: 'Puste dane', operations: {} },
      ...beta.resources,
      {
        resource: 'subs',
        labelPl: 'Subskrypcje',
        operations: {
          export: { api: 'documented', implemented: false, verified: 'none' },
          manual: {
            api: 'unknown',
            implemented: true,
            verified: 'none',
            notePl: 'Zrób to w panelu.',
          },
        },
      },
    ],
    docs: [{ url: 'https://example.test/a_b/c_d', checkedOn: '2026-02-03' }],
  };
  const all: CapabilityInput[] = [
    ...inputs,
    { type: 'gamma', capabilities: gamma },
    { type: 'legacy' },
  ];

  it('renders a plugin without declaration instead of throwing', () => {
    for (const out of [
      renderCapabilityMarkdown(all),
      renderCapabilityHtml(all),
      renderCapabilitySummaryMarkdown(all),
      renderCapabilitySummaryHtml(all),
    ])
      expect(out).toContain('Nie wiadomo: brak deklaracji');
  });

  it('summarises one row per service in three plain columns, from declarations only', () => {
    const md = renderCapabilitySummaryMarkdown(all);
    expect(md).toContain('| Usługa | Automatycznie | Z udziałem człowieka | Poza zakresem |');
    expect(md).toContain('Sprawdzone tylko na atrapie API, nie na prawdziwym dostawcy: Alfa');
    expect(md.match(/atrapie API/g)?.length).toBe(1);
    expect(md).toContain('wyszukiwanie po polu email: wynik prawdopodobny');
    // A manual step already says what to do; the approved basis is in the full table.
    expect(md).not.toContain('pozostaje: potrzebna zatwierdzona podstawa');
    expect(md).toContain('krok ręczny, Zrób to w panelu.');
    expect(md).toContain('eksport danych (API dostawcy pozwala, Stonekeep jeszcze nie)');
    expect(md).toContain(GDPR_ROLE_PL);
    expect(md.split('\n').filter((l) => l.startsWith('| ')).length).toBe(2 + 4);
    const html = renderCapabilitySummaryHtml(all);
    expect(html).toContain('<th scope="row" data-label="Usługa">');
    expect(html).toContain('data-label="Z udziałem człowieka"');
    expect(html).not.toMatch(/\sstyle=|<script/);
    for (const m of html.matchAll(/class="([^"]+)"/g))
      for (const c of (m[1] ?? '').split(' ')) expect(c.startsWith('cap-')).toBe(true);
  });

  it('folds all-unknown rows into one sentence', () => {
    for (const out of [renderCapabilityMarkdown(all), renderCapabilityHtml(all)]) {
      expect(out).toContain('Tego Stonekeep nie sprawdza: Puste dane.');
      expect(out).not.toMatch(/Puste dane<\/th>|\| Puste dane/);
    }
  });

  it('keeps underscores in URLs by using an autolink', () => {
    expect(renderCapabilityMarkdown(all)).toContain('- <https://example.test/a_b/c_d>, sprawdzona');
  });
});
