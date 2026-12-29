import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import {
  WOO_DECISION_PL,
  WOO_FAILED_SEARCH,
  WOO_GROUPS,
  WOO_KNOWN_ERASERS,
  WOO_KNOWN_EXPORTERS,
  WOO_LIMITS,
  WOO_NEVER_CHECKED,
  WOO_PLAN_REASONS,
  WOO_REASON_PL,
  buildWooPlan,
  parseWooReport,
  parseWooShopRules,
  renderWooPlanPl,
  wooReportSchema,
  type WooPlan,
  type WooReport,
  type WooRequest,
} from '../src/shop/index.js';
import { REQUEST_RECEIVED_AT, wooCases } from './woo-cases.js';

const path = (p: string): string => fileURLToPath(new URL(`../../../${p}`, import.meta.url));
const fixture = (file: string): string =>
  readFileSync(path(`fixtures/woocommerce/${file}`), 'utf8');
const requestFor = (report: WooReport, over: Partial<WooRequest> = {}): WooRequest => ({
  receivedAt: REQUEST_RECEIVED_AT,
  requestRef: report.requestRef,
  identityConfirmed: true,
  ...over,
});
const RULES_WITH = (basis: string): string => `version: 1
shopId: a0000000-0000-4000-8000-000000000100
claimsPeriodMonths: 24
orderRetention:
  basis: ${basis}
  approvedBy: IOD
`;
const baseline = (): WooReport => parseWooReport(fixture('01-registered-customer.json'));
const decisions = (p: WooPlan): string[] => [...p.sections, ...p.additional].map((s) => s.decision);

function messageOf(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    return (error as Error).message;
  }
  throw new Error('expected an error');
}

describe('WooCommerce plan: fixtures', () => {
  it('has a case for every fixture', () => {
    const files = readdirSync(path('fixtures/woocommerce')).filter((f) => f.endsWith('.json'));
    expect(wooCases.map((c) => c.file).sort()).toEqual(files.sort());
  });

  it.each(wooCases.map((c) => [c.file, c] as const))('%s', (file, c) => {
    if ('rejected' in c.expect) {
      const message = messageOf(() => parseWooReport(fixture(file)));
      expect(message).toContain(
        c.expect.rejected === 'invalid_json' ? 'not valid JSON' : (c.expect.schemaProblem ?? ''),
      );
      for (const value of c.mustNotAppear ?? []) expect(message).not.toContain(value);
      if (c.noPollution) expect(Object.keys(Object.prototype)).toEqual([]);
      return;
    }
    const report = parseWooReport(fixture(file));
    const plan = buildWooPlan(report, requestFor(report), null);
    expect(plan.sections.map(({ id, decision, reason }) => ({ id, decision, reason }))).toEqual(
      c.expect.sections,
    );
    expect(plan.closable).toBe(false);
    expect(plan.requestLinked).toBe(c.requestLinked ?? true);
    for (const l of c.reportLimits ?? []) expect(plan.notChecked).toContain(l);
    for (const value of c.mustNotAppear ?? [])
      expect(JSON.stringify(plan) + renderWooPlanPl(plan)).not.toContain(value);
    if (c.neverMergedWith !== undefined) {
      const other = parseWooReport(fixture(c.neverMergedWith));
      expect(buildWooPlan(other, requestFor(other), null).shopId).not.toBe(plan.shopId);
    }
  });
});

describe('WooCommerce plan: safety', () => {
  const RULES = `version: 1
shopId: a0000000-0000-4000-8000-000000000100
claimsPeriodMonths: 24
orderRetention: { basis: "ROPA: faktury", approvedBy: IOD }
`;

  it('keeps every section open in terms of request coverage', () => {
    for (const c of wooCases) {
      if ('rejected' in c.expect) continue;
      const report = parseWooReport(fixture(c.file));
      const plan = buildWooPlan(report, requestFor(report), null);
      for (const s of [...plan.sections, ...plan.additional]) {
        expect(['manual_required', 'unknown']).toContain(s.coverage.state);
        expect(s.coverage.count).toBe(s.count);
      }
      expect(plan.additional.map((s) => s.id)).toEqual([
        'tokens',
        'downloads',
        'sessions',
        'analytics',
      ]);
    }
  });

  it.each([
    ['no request date', { receivedAt: null }, 'request_date_missing'],
    ['identity not confirmed', { identityConfirmed: false }, 'identity_not_confirmed'],
    ['report older than the request', { receivedAt: '2026-03-11' }, 'report_predates_request'],
    // Only the day is known: the report may have been made before the request that day.
    ['same day, no time', { receivedAt: '2026-03-10' }, 'report_predates_request'],
  ] as const)('%s: a person decides everything', (_name, over, reason) => {
    const plan = buildWooPlan(baseline(), requestFor(baseline(), over), null);
    expect(new Set(decisions(plan))).toEqual(new Set(['person_decides']));
    expect(plan.sections.every((s) => s.reason === reason)).toBe(true);
  });

  it.each(['2026-02-31', 'yesterday', '2026-03-09T09:00:00', '2026-13-01'])(
    'refuses the request date %s',
    (receivedAt) => {
      const message = messageOf(() =>
        buildWooPlan(baseline(), requestFor(baseline(), { receivedAt }), null),
      );
      expect(message).toContain('request date');
      expect(message).not.toContain(receivedAt);
    },
  );

  it('refuses a report made for another request and rules of another shop', () => {
    const other = '00000000-0000-4000-8000-00000000000f';
    expect(() =>
      buildWooPlan(baseline(), requestFor(baseline(), { requestRef: other }), null),
    ).toThrow(/another request/);
    const foreign = parseWooShopRules(RULES.replace(/a0000000\S+/, other));
    expect(() => buildWooPlan(baseline(), requestFor(baseline()), foreign)).toThrow(/another shop/);
  });

  it('leaves everything to a person when the operator gives no request id', () => {
    const plan = buildWooPlan(baseline(), requestFor(baseline(), { requestRef: null }), null);
    expect(plan.requestLinked).toBe(false);
    expect(new Set(decisions(plan))).toEqual(new Set(['person_decides']));
    expect(plan.sections.every((s) => s.reason === 'request_not_linked')).toBe(true);
    expect(renderWooPlanPl(plan)).toContain('UWAGA');
  });

  it('shop rules name a basis or add caution, and never loosen a decision', () => {
    const without = buildWooPlan(baseline(), requestFor(baseline()), null);
    const withRules = buildWooPlan(baseline(), requestFor(baseline()), parseWooShopRules(RULES));
    expect(decisions(withRules)).toEqual(decisions(without));
    expect(withRules.retentionBasis).toBe('ROPA: faktury (IOD)');

    const longer = parseWooShopRules(RULES.replace('24', '36'));
    const orders = buildWooPlan(baseline(), requestFor(baseline()), longer).sections[1];
    expect(orders).toMatchObject({ decision: 'person_decides', reason: 'claims_period_differs' });
  });

  it('refuses personal data and unknown keys in shop rules without repeating them', () => {
    for (const bad of [
      RULES.replace('IOD', 'anna@example.test'),
      RULES.replace('ROPA: faktury', 'tel. 600 100 200'),
      `${RULES}anna@example.test: 1\n`,
      `${RULES}  - anna@example.test: [\n`,
    ])
      expect(messageOf(() => parseWooShopRules(bad))).not.toMatch(/anna|600/);
  });

  it('sends trashed orders to a person', () => {
    const r = baseline();
    const statuses = { ...r.statuses, closed: 1, trashed: 1 };
    const report = wooReportSchema.parse({ ...r, statuses });
    expect(buildWooPlan(report, requestFor(report), null).sections[1]).toMatchObject({
      decision: 'person_decides',
      reason: 'trashed_orders',
    });
  });

  it('compares extension names again, because the plugin may be older', () => {
    const r = baseline();
    const report = wooReportSchema.parse({
      ...r,
      unrecognised: { ...r.unrecognised, exporters: ['wordpress-user'] },
    });
    const plan = buildWooPlan(report, requestFor(report), null);
    expect(plan.unrecognised.exporters).toEqual([]);
    expect(plan.sections[5]?.decision).toBe('not_covered');
  });
});

describe('WooCommerce plan: regressions of review 09', () => {
  const drafts = (): WooReport => parseWooReport(fixture('01-registered-drafts-only.json'));
  const set = (r: WooReport, id: string, over: Partial<WooReport['groups'][number]>): void => {
    Object.assign(r.groups.find((g) => g.id === id) ?? {}, over);
  };
  const planOf = (r: WooReport): WooPlan => buildWooPlan(r, requestFor(r), null);
  const find = (p: WooPlan, id: string) =>
    [...p.sections, ...p.additional].find((s) => s.id === id);
  const valid = (r: WooReport): WooReport => parseWooReport(JSON.stringify(r));

  it.each(WOO_FAILED_SEARCH)('1: a number next to %s is refused and never used', (code) => {
    for (const id of ['account', 'orders', 'refunds', 'shipping', 'notes', 'tokens', 'sessions']) {
      for (const count of [0, 1]) {
        const r = drafts();
        set(r, id, { count, limits: [code], containsThirdPartyRisk: true });
        expect(wooReportSchema.safeParse(r).error?.issues.map((i) => i.message)).toContain(
          'measured_but_search_failed',
        );
        expect(find(planOf(r), id)).toMatchObject({ decision: 'person_decides', count: null });
      }
    }
  });

  it.each<[string, string, (r: WooReport) => void]>([
    ['a shared e-mail', 'shared_email_possible', (r) => (r.person.sharedEmail = 'possible')],
    [
      'an unchecked e-mail',
      'shared_email_not_checked',
      (r) => (r.person.sharedEmail = 'not_checked'),
    ],
    [
      'open orders',
      'open_orders',
      (r) => {
        if (r.statuses) Object.assign(r.statuses, { open: 1, draft: 1 });
      },
    ],
    [
      'a subscription type',
      'extension_order_types',
      (r) => r.unrecognised.orderTypes.push('shop_subscription'),
    ],
    [
      'a network of sites',
      'account_shared_in_network',
      (r) => {
        r.multisite = true;
        r.limits.push('other_sites_not_checked');
      },
    ],
  ])('2: %s stops the account and everything tied to it', (_name, reason, change) => {
    const r = drafts();
    for (const id of ['tokens', 'sessions', 'downloads'])
      set(r, id, { count: 1, matchedBy: 'account_id' });
    expect(find(planOf(r), 'account')?.decision).toBe('erase_candidate');
    expect(find(planOf(r), 'tokens')?.decision).toBe('erase_candidate');
    change(r);
    for (const id of ['account', 'tokens', 'sessions', 'downloads']) {
      const s = find(planOf(valid(r)), id);
      expect(s?.decision, id).toBe('person_decides');
      expect([s?.reason, ...(s?.otherReasons ?? [])], id).toContain(reason);
    }
  });

  const ERASABLE = ['account', 'orders', 'tokens', 'sessions', 'downloads'];
  /** Drafts only, with a token, a session and a download: everything here is a candidate. */
  const full = (): WooReport => {
    const r = drafts();
    for (const id of ['tokens', 'sessions', 'downloads'])
      set(r, id, { count: 1, matchedBy: 'account_id' });
    return r;
  };
  const candidates = (r: WooReport): string[] => {
    const plan = planOf(valid(r));
    return [...plan.sections, ...plan.additional]
      .filter((s) => s.decision === 'erase_candidate')
      .map((s) => s.id);
  };
  const statuses = (r: WooReport, over: Partial<NonNullable<WooReport['statuses']>>): void => {
    if (r.statuses) Object.assign(r.statuses, over);
  };

  it.each<[string, (r: WooReport) => void]>([
    ['an order in the trash', (r) => statuses(r, { draft: 1, trashed: 1 })],
    [
      'a running claims period',
      (r) => statuses(r, { draft: 0, closed: 2, claimsPeriod: { months: 24, count: 1 } }),
    ],
    ['no claims period', (r) => statuses(r, { draft: 0, closed: 2, claimsPeriod: null })],
    ['closed orders that have to stay', (r) => statuses(r, { draft: 0, closed: 2 })],
    ['another e-mail on the account', (r) => (r.person.otherEmailsOnAccount = true)],
    ['a second copy not checked', (r) => r.limits.push('second_copy_not_checked')],
    ['a confirmed account that is missing', (r) => set(r, 'account', { count: 0 })],
    [
      'an account that was not measured',
      (r) =>
        set(r, 'account', {
          count: null,
          measured: false,
          matchedBy: 'none',
          limits: ['account_not_confirmed'],
        }),
    ],
    ...ERASABLE.map((id): [string, (r: WooReport) => void] => [
      `account_not_confirmed on ${id}`,
      (r) => set(r, id, { limits: ['account_not_confirmed'] }),
    ]),
  ])('%s: nothing is a candidate for erasure', (_name, change) => {
    expect(candidates(full()).sort()).toEqual([...ERASABLE].sort());
    const r = full();
    change(r);
    expect(candidates(r)).toEqual([]);
  });

  it.each<[string, (r: WooReport) => void]>([
    ['omitted names', (r) => (r.unrecognised.omittedNames = 1)],
    ['other sites not checked', (r) => r.limits.push('other_sites_not_checked')],
  ])('%s: the account and what belongs to it wait for a person', (_name, change) => {
    const r = full();
    change(r);
    expect(candidates(r)).toEqual(['orders']);
  });

  it('refuses a shared e-mail limit next to "no signal"', () => {
    for (const id of ['orders', 'downloads', 'analytics']) {
      const r = full();
      set(r, id, { limits: ['shared_email_possible'] });
      expect(messageOf(() => valid(r))).toContain('shared_email_disagrees');
    }
  });

  it('refuses a phone number in any common notation as a basis', () => {
    for (const phone of ['600.100.200', '+48 600-100-200', '(22) 600/10/20', '600 100 200'])
      expect(messageOf(() => parseWooShopRules(RULES_WITH(`"tel ${phone}"`)))).toContain(
        'looks_like_personal_data',
      );
    expect(() => parseWooShopRules(RULES_WITH('"ROPA 4.2, z 2026-12-15"'))).not.toThrow();
  });

  it('4: a YAML warning is an error and prints nothing', () => {
    const warn = vi.spyOn(process, 'emitWarning').mockImplementation(() => undefined);
    const log = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      for (const basis of [
        '!jan.kowalski@example.test x',
        '!!jan.kowalski x',
        '"a\\qjan.kowalski"',
      ])
        expect(messageOf(() => parseWooShopRules(RULES_WITH(basis)))).toBe(
          'The shop rules are not valid YAML',
        );
      expect(warn).not.toHaveBeenCalled();
      expect(log).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
      log.mockRestore();
    }
  });

  it('5: names that may be a person are counted, not shown', () => {
    const r = drafts();
    r.unrecognised.exporters = ['jan.kowalski', 'anna-nowak-export', 'wc-bookings'];
    r.unrecognised.orderTypes = ['shop_subscription'];
    const plan = planOf(valid(r));
    expect(plan.unrecognised).toEqual({
      exporters: ['wc-bookings'],
      erasers: [],
      orderTypes: ['shop_subscription'],
      omittedNames: 2,
    });
    expect(JSON.stringify(plan) + renderWooPlanPl(plan)).not.toMatch(/kowalski|nowak/);
    // Hidden names still count as an extension with its own tool.
    expect(find(plan, 'unknown_extensions')?.decision).toBe('person_decides');
  });

  it('5: a phone number is not a technical name', () => {
    for (const name of ['600-100-200', 'tel.600.100.200', 'a600100b']) {
      const r = drafts();
      r.unrecognised.exporters = [name];
      const message = messageOf(() => valid(r));
      expect(message).toContain('not_a_technical_name');
      expect(message).not.toContain('600');
    }
  });

  it('6: adds what no report checks, also when the file says nothing', () => {
    const r = drafts();
    r.limits = [];
    const plan = planOf(valid(r));
    expect(plan.notChecked).toEqual(WOO_NEVER_CHECKED);
    expect(renderWooPlanPl(plan)).toContain('kopie zapasowe');
  });

  it('refuses a report from the future', () => {
    const r = drafts();
    const at = (iso: string) => () => buildWooPlan(r, requestFor(r), null, new Date(iso));
    expect(at('2026-03-10T09:00:00Z')).toThrow(/date in the future/);
    expect(at('2026-03-10T09:58:00Z')).not.toThrow();
  });

  it('says that an account with the address exists when nobody confirmed it', () => {
    const r = parseWooReport(fixture('02-guest-orders-only.json'));
    set(r, 'account', { count: 1, matchedBy: 'email', limits: ['account_not_confirmed'] });
    const plan = planOf(valid(r));
    expect(find(plan, 'account')).toMatchObject({
      decision: 'person_decides',
      reason: 'account_exists_not_confirmed',
    });
    expect(renderWooPlanPl(plan)).toContain('istnieje konto z tym adresem');
  });

  it('says in every plan that the plugin was not tested in a real shop', () => {
    const plan = planOf(drafts());
    expect(plan.pluginTestedOnLiveShop).toBe(false);
    expect(renderWooPlanPl(plan)).toContain('NIEPRZETESTOWANE na żywym sklepie');
  });
});

describe('WooCommerce plan: Polish text', () => {
  it('explains the plan, WordPress and what stays open', () => {
    const text = renderWooPlanPl(buildWooPlan(baseline(), requestFor(baseline()), null));
    for (const part of [
      'Konto',
      'Zamówienia',
      'Zwroty',
      'Dostawa',
      'Notatki do zamówień',
      'Nieznane rozszerzenia',
      'Rekordy z ograniczeniami',
      'Nic nie zostało zmienione',
      'Wniosek pozostaje otwarty',
      'Co już potrafi WordPress',
      'Co dodaje Stonekeep',
    ])
      expect(text).toContain(part);
  });

  it('never shows a missing number as zero', () => {
    const r = parseWooReport(fixture('14-count-null-refunds-only.json'));
    const line = renderWooPlanPl(buildWooPlan(r, requestFor(r), null))
      .split('\n')
      .find((l) => l.includes('Zwroty'));
    expect(line).toContain('nie policzono');
  });

  it('has a text for every code', () => {
    expect(Object.keys(WOO_REASON_PL).sort()).toEqual([...WOO_PLAN_REASONS].sort());
    expect(Object.keys(WOO_DECISION_PL)).toHaveLength(5);
    const reportLimits = Object.entries(WOO_LIMITS).filter(([, places]) =>
      (places as readonly string[]).includes('report'),
    );
    const r = baseline();
    const report = wooReportSchema.parse({ ...r, limits: reportLimits.map(([code]) => code) });
    expect(renderWooPlanPl(buildWooPlan(report, requestFor(report), null))).not.toMatch(
      /- \w+_\w+/,
    );
  });
});

/**
 * There is no PHP here, so this reads the source. It proves what the file does not contain and that
 * names match the schema. It does not prove that the plugin runs or counts correctly in a shop.
 */
describe('WordPress plugin source', () => {
  const dir = 'integrations/woocommerce/stonekeep-report/';
  const main = readFileSync(path(`${dir}stonekeep-report.php`), 'utf8');
  const uninstall = readFileSync(path(`${dir}uninstall.php`), 'utf8');
  const strip = (s: string): string =>
    s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/[^\n]*/g, '$1');
  const code = strip(main);

  it('consists of the two reviewed PHP files', () => {
    const php = readdirSync(path(dir), { recursive: true }).filter((f) =>
      /\.php$/i.test(String(f)),
    );
    expect(php.sort()).toEqual(['stonekeep-report.php', 'uninstall.php']);
    expect(strip(uninstall).replace(/\s+/g, ' ').trim()).toBe(
      "<?php defined( 'WP_UNINSTALL_PLUGIN' ) || exit;",
    );
  });

  it.each([
    ['a write to the database', /\b(INSERT|UPDATE|DELETE|REPLACE|ALTER|DROP|TRUNCATE|CREATE)\b/],
    ['a write through wpdb', /\$wpdb->(query|insert|update|delete|replace)\b/],
    [
      'a write through WordPress',
      /\b(add|update|delete|set)_(\w+_)?(option|transient|meta|post|user|comment)\b/,
    ],
    ['a change of an order', /->(save|delete|set_\w+|update_\w+|add_\w+|payment_complete)\s*\(/],
    [
      'a new WordPress object',
      /\bwp_(insert|update|delete|trash|set)_\w+|\bwc_(create|delete|update)_\w+/,
    ],
    [
      'an eraser or exporter call',
      /WC_Privacy|'callback'|_eraser\b|_exporter\b|call_user_func|remove_order_personal_data|do_action/,
    ],
    [
      'an HTTP request',
      /wp_(safe_)?remote_|curl_|fsockopen|stream_socket|wp_mail|\bmail\s*\(|https?:/,
    ],
    [
      'a web address, page or form',
      /rest_api_init|register_rest_route|wp_ajax|admin_menu|add_\w*page|add_shortcode|\$_(GET|POST|REQUEST|COOKIE|SERVER)/,
    ],
    ['a scheduled task', /wp_schedule|as_schedule|as_enqueue|wp_cron/],
    [
      'a file operation',
      /\b(fopen|fwrite|file_put_contents|unlink|rename|mkdir|include|require)(_once)?\b/,
    ],
    [
      'running other code',
      /\b(eval|exec|shell_exec|system|passthru|proc_open|create_function)\s*\(|`/,
    ],
    ['a debug print', /\b(var_dump|print_r|var_export|error_log|echo|printf)\b/],
  ])('contains no %s', (_name, pattern) => {
    expect(code.match(pattern)?.[0]).toBeUndefined();
  });

  it('hooks into WordPress in two known places and runs only under WP-CLI', () => {
    const hooks = [...code.matchAll(/add_(?:action|filter)\(\s*'([^']+)'/g)].map((m) => m[1]);
    expect(hooks).toEqual(['before_woocommerce_init', 'woocommerce_hpos_enable_sync_on_read']);
    expect(code.indexOf("defined( 'WP_CLI' )")).toBeLessThan(code.indexOf('final class'));
    expect(code.match(/WP_CLI::add_command/g)).toHaveLength(1);
    expect(code.match(/public function (\w+)/g)).toEqual(['public function raport']);
  });

  it('prepares every query that uses the e-mail or the account', () => {
    for (const line of code.split('\n'))
      if (/SELECT/.test(line))
        expect(line).not.toMatch(/\{?\$(email|user_id|user_in|args)\b[^,)]*"/);
    expect(code).not.toMatch(/\$email\s*\./);
  });

  it('uses the groups, field names and limits of the schema', () => {
    const ids = [...code.matchAll(/self::group\(\s*'(\w+)'/g)].map((m) => m[1]);
    expect(new Set(ids)).toEqual(new Set(WOO_GROUPS));

    const keys = new Set<string>();
    const values = new Set<string>();
    const collect = (t: z.ZodTypeAny): void => {
      if (t instanceof z.ZodEffects) collect(t.innerType() as z.ZodTypeAny);
      else if (t instanceof z.ZodNullable) collect(t.unwrap() as z.ZodTypeAny);
      else if (t instanceof z.ZodArray) collect(t.element as z.ZodTypeAny);
      else if (t instanceof z.ZodEnum) (t.options as string[]).forEach((v) => values.add(v));
      else if (t instanceof z.ZodObject)
        for (const [key, inner] of Object.entries(t.shape as z.ZodRawShape)) {
          keys.add(key);
          collect(inner);
        }
    };
    collect(wooReportSchema);
    // The order query and the internal tally have keys of their own; everything else is the report.
    const part = (from: string, to: string): string =>
      code.slice(code.indexOf(from), code.indexOf(to, code.indexOf(from)));
    const reported = [
      part("return array(\n\t\t\t'kind'", '\n\t}'),
      part('private static function group(', '\n\t}'),
      part('private static function storage(', '\n\t}'),
      part('private static function unrecognised(', '\n\t}'),
    ].join('\n');
    const used = new Set([...reported.matchAll(/'(\w+)'\s*=>/g)].map((m) => m[1]));
    expect([...used].sort()).toEqual([...keys].sort());

    const codes = [...code.matchAll(/'(\w+)'/g)].map((m) => m[1] ?? '');
    const looksLikeLimit =
      /_(checked|counted|possible|confirmed|attributable|countable|failed|read|lag|records|available)$/;
    for (const c of codes.filter((x) => looksLikeLimit.test(x) && !x.startsWith('woocommerce_')))
      expect([...values]).toContain(c);
  });

  it('7: treats a failed query as unknown, not as zero', () => {
    expect(code).not.toContain('get_refunds(');
    // Every direct order query goes through the helper that checks for a database error.
    expect(code.match(/wc_get_orders\( \$query \)/g)).toHaveLength(1);
    expect(code.match(/wc_get_orders\(/g)).toHaveLength(1);
    expect(code).toMatch(/is_array\( \$ids \) && '' === \$wpdb->last_error \? \$ids : null/);
    expect(code).toMatch(/null === \$refunds \) \{\s*\$r\['refunds'\] = null;/);
    expect(code).toMatch(/instanceof WC_Order \|\| self::database_errors\(\) > \$before/);
    expect(code).toMatch(/\$failed\s+= self::database_errors\(\) > \$before/);
    expect(code).toMatch(/\$in_sync && ! \$failed/);
    // The error of SHOW TABLES is looked at before the next query clears it.
    const storage = code.slice(code.indexOf('SHOW TABLES'));
    expect(storage.indexOf('last_error')).toBeLessThan(storage.indexOf('self::number('));
  });

  it('9: compares the billing e-mail of the profile with the address in the request', () => {
    expect(code).toContain("get_user_meta( $user_id, 'billing_email', true )");
    expect(code).toContain("'' !== $billing && $billing !== $email");
  });

  it('reports an existing account, the site of a network and what it never checks', () => {
    expect(code).toContain("get_user_by( 'email', $email ) ? 0 : 1, 'email', $no_person");
    expect(main).toContain('--url');
    const limits = /\$limits = array\(([^)]*)\)/g;
    const listed = [...code.matchAll(limits)].map((m) =>
      [...(m[1] ?? '').matchAll(/'(\w+)'/g)].map((x) => x[1]),
    );
    expect(listed).toContainEqual([...WOO_NEVER_CHECKED]);
  });

  it('8: the staging checklist covers every counted group and limit', () => {
    const doc = readFileSync(path('packages/docs/woocommerce.md'), 'utf8');
    const list = doc.slice(doc.indexOf('## Lista kontrolna'), doc.indexOf('## Pełne usunięcie'));
    for (const part of [
      'php -l stonekeep-report.php',
      'Zapisane płatności',
      'Pliki do pobrania',
      'Sesje',
      'Analityka',
      'Okres reklamacji',
      'z 501',
      'query_failed',
      '--url',
    ])
      expect(list).toContain(part);
  });

  it('knows the same privacy tools as Stonekeep', () => {
    const list = (name: string): string[] => {
      const body = new RegExp(`const ${name} = array\\(([^)]*)\\)`).exec(code)?.[1] ?? '';
      return [...body.matchAll(/'([^']+)'/g)].map((m) => m[1] ?? '');
    };
    expect(list('KNOWN_EXPORTERS')).toEqual(WOO_KNOWN_EXPORTERS);
    expect(list('KNOWN_ERASERS')).toEqual(WOO_KNOWN_ERASERS);
  });

  it('has balanced brackets (the only syntax check possible without PHP)', () => {
    const bare = code.replace(/'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"/g, "''");
    const stack: string[] = [];
    const open: Record<string, string> = { ')': '(', ']': '[', '}': '{' };
    for (const ch of bare) {
      if ('([{'.includes(ch)) stack.push(ch);
      else if (ch in open) expect(stack.pop()).toBe(open[ch]);
    }
    expect(stack).toEqual([]);
  });

  it('says that it was not tested on a live shop', () => {
    expect(main).toMatch(/Description:\s+NIEPRZETESTOWANE na żywym sklepie/);
    expect(readFileSync(path(`${dir}readme.txt`), 'utf8')).toContain(
      'NIEPRZETESTOWANE na żywym sklepie',
    );
    expect(readFileSync(path('packages/docs/woocommerce.md'), 'utf8')).toContain(
      'NIEPRZETESTOWANE na żywym sklepie',
    );
  });
});
