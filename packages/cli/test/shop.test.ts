import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { assessRequest } from '@stonekeep/connectors';
import { StonekeepError, type WooPlan } from '@stonekeep/core';
import { runShopCommand, type ShopFlags } from '../src/shop-command.js';

const fixture = (name: string): string =>
  fileURLToPath(new URL(`../../../fixtures/woocommerce/${name}`, import.meta.url));
const REF = 'a0000000-0000-4000-8000-000000000200';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'stonekeep-shop-'));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function run(args: string[], flags: Partial<ShopFlags> = {}) {
  let stdout = '';
  let stderr = '';
  const code = runShopCommand(
    args,
    { requestDate: '2026-03-09', requestRef: REF, identityConfirmed: true, ...flags },
    { stdout: (t) => (stdout += t), stderr: (t) => (stderr += t), cwd: dir, env: {} },
  );
  return { code, stdout, stderr };
}
const errorOf = (args: string[], flags: Partial<ShopFlags> = {}): string => {
  try {
    run(args, flags);
  } catch (error) {
    // Anything else would be a crash, not a refusal.
    expect(error).toBeInstanceOf(StonekeepError);
    return (error as Error).message;
  }
  throw new Error('expected an error');
};

describe('stonekeep shop plan', () => {
  it('prints a Polish plan and writes nothing', () => {
    const before = readFileSync(fixture('01-registered-customer.json'), 'utf8');
    const res = run(['plan', fixture('01-registered-customer.json')]);
    expect(res.code).toBe(0);
    expect(res.stdout).toContain('Nic nie zostało zmienione ani usunięte');
    expect(res.stdout).toContain('Co dodaje Stonekeep');
    expect(res.stderr).toBe('');
    expect(readdirSync(dir)).toEqual([]);
    expect(readFileSync(fixture('01-registered-customer.json'), 'utf8')).toBe(before);
  });

  it('cannot close a request, also when its coverage is judged like a real run', () => {
    const res = run(['plan', fixture('01-registered-customer.json')], { format: 'json' });
    const plan = JSON.parse(res.stdout) as WooPlan;
    expect(plan.closable).toBe(false);
    const coverage = [...plan.sections, ...plan.additional].map((s) => s.coverage);
    const request = assessRequest({
      id: plan.reportId,
      status: 'completed',
      dryRun: false,
      connectors: [{ connector: 'woocommerce', type: 'saas', status: 'succeeded', coverage }],
    } as unknown as Parameters<typeof assessRequest>[0]);
    expect(request.canConfirm).toBe(false);
    // Every state was understood: none of them fell back to "invalid report".
    expect(request.resources.map((r) => r.reason)).not.toContain('invalid_report');
    expect(request.resources).toHaveLength(coverage.length);
  });

  it('uses shop rules and shows their basis', () => {
    writeFileSync(
      join(dir, 'reguly.yaml'),
      `version: 1
shopId: a0000000-0000-4000-8000-000000000100
claimsPeriodMonths: 24
orderRetention:
  basis: "ROPA: faktury"
  approvedBy: właściciel sklepu
`,
    );
    const res = run(['plan', fixture('01-registered-customer.json')], { shopRules: 'reguly.yaml' });
    expect(res.stdout).toContain(
      'Podstawa zachowania podana przez sklep: ROPA: faktury (właściciel sklepu)',
    );
  });

  it('decides nothing without the request id', () => {
    const res = run(['plan', fixture('01-registered-drafts-only.json')], {
      requestRef: undefined,
      format: 'json',
    });
    const plan = JSON.parse(res.stdout) as WooPlan;
    expect(plan.sections.map((s) => s.decision)).toEqual(Array(7).fill('person_decides'));
  });

  it('refuses two reports at once, so two shops are never merged', () => {
    const files = [fixture('06-two-shops-a.json'), fixture('06-two-shops-b.json')];
    expect(errorOf(['plan', ...files])).toContain('each report separately');
  });

  it('never repeats file names or rejected values in errors', () => {
    writeFileSync(join(dir, 'anna-nowak.json'), '{"anna.nowak@example.test": ');
    for (const message of [
      errorOf(['plan', 'anna-nowak.json']),
      errorOf(['plan', 'anna-nowak-2.json']),
      errorOf(['plan', fixture('20-extra-fields-with-email.json')]),
      errorOf(['plan', fixture('34-email-as-technical-name.json')]),
      errorOf(['plan', fixture('01-registered-customer.json')], {
        requestRef: 'anna@example.test',
      }),
    ])
      expect(message).not.toMatch(/anna|example\.test/);
  });

  it('refuses a directory, a huge file, an unknown format and a wrong action', () => {
    writeFileSync(join(dir, 'big.json'), ' '.repeat(1_000_001));
    expect(errorOf(['plan', '.'])).toMatch(/cannot be read/);
    expect(errorOf(['plan', 'big.json'])).toMatch(/too large/);
    expect(errorOf(['plan', fixture('01-registered-customer.json')], { format: 'xml' })).toMatch(
      /--format/,
    );
    expect(errorOf(['erase', fixture('01-registered-customer.json')])).toMatch(/Usage/);
    expect(errorOf(['plan'])).toMatch(/Usage/);
  });
});
