import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EXIT_ERROR, EXIT_OK, main } from '../src/index.js';

const fixtures = fileURLToPath(new URL('../../../fixtures/orders/', import.meta.url));
let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'stonekeep-orders-'));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

async function run(...argv: string[]) {
  let stdout = '';
  let stderr = '';
  const code = await main(['zamowienia', ...argv], {
    stdout: (t) => (stdout += t),
    stderr: (t) => (stderr += t),
    cwd: dir,
    env: {},
  });
  return { code, stdout, stderr };
}
const copyFixture = (name: string): string => {
  writeFileSync(join(dir, name), readFileSync(fixtures + name));
  return name;
};

describe('stonekeep zamowienia', () => {
  it('prints a Polish plan with states and counts, and exits 0', async () => {
    const r = await run('plan', copyFixture('01-three-copies-people-unknown.json'));
    expect(r.code).toBe(EXIT_OK);
    expect(r.stdout).toContain('Zamówienie: 1001');
    expect(r.stdout).toContain('Osoby: nie ustalono');
    expect(r.stdout).toContain('Zapisy: 0');
    expect(r.stdout).toContain(
      'allegro [allegro-a]: znaleziono (a1111111-0000-4000-8000-000000000001)',
    );
  });

  it('prints Polish sentences, not codes, and keeps the codes in JSON', async () => {
    const r = await run('plan', copyFixture('19-not-found-is-not-proof.json'));
    expect(r.stdout).toContain('Brak wyniku nie dowodzi, że kopii nie ma.');
    expect(r.stdout).not.toMatch(/absence-not-proof|manual-card/);
    const j = await run('plan', '19-not-found-is-not-proof.json', '--json');
    expect(j.stdout).toContain('absence-not-proof');
  });

  it('prints JSON with writes 0 and people null', async () => {
    const r = await run('plan', copyFixture('21-write-requested.json'), '--json');
    expect(r.code).toBe(EXIT_OK);
    const plan = JSON.parse(r.stdout) as { writes: number; people: null; warnings: string[] };
    expect(plan.writes).toBe(0);
    expect(plan.people).toBeNull();
    expect(plan.warnings).toContain('write-request-ignored');
  });

  it('exits 1 on a stop and shows nothing from the foreign account', async () => {
    const r = await run('plan', copyFixture('07-seller-account-mismatch.json'));
    expect(r.code).toBe(1);
    expect(r.stdout).toContain('STOP: odpowiedź z konta spoza konfiguracji pominięto');
    expect(r.stdout).not.toContain('allegro-OTHER');
  });

  it('does not say "nothing shown" next to shown copies', async () => {
    const part = await run('plan', copyFixture('07-seller-account-mismatch.json'));
    expect(part.stdout).toContain('shop [shop-a]: znaleziono');
    expect(part.stdout).not.toContain('niczego nie pokazano');
    const none = await run('plan', copyFixture('26-source-account-foreign.json'));
    expect(none.code).toBe(1);
    expect(none.stdout).toContain('niczego nie pokazano');
    expect(none.stdout).not.toMatch(/znaleziono|karta ręczna|Różne zamówienia|Osoby/);
    expect(none.stdout).toContain('Żaden z systemów nie został sprawdzony');
    expect(none.stdout).toContain('Co dalej:');
  });

  it('shows which row is not proven, and takes an account for the card', async () => {
    const r = await run('plan', copyFixture('14-same-number-two-shops.json'));
    expect(r.stdout).toContain('allegro [allegro-a]: wymaga sprawdzenia przez człowieka');
    expect(r.stdout).toContain('wybierz konto');
    expect(r.stdout).not.toContain('allegro [allegro-a]: znaleziono');
    const ok = await run('plan', copyFixture('14b-same-number-two-shops-with-account.json'));
    expect(ok.stdout).toContain('allegro [allegro-a]: znaleziono');
    const card = await run('karta', '1001', 'base-2', '--role', 'obsługa klienta');
    expect(card.stdout).toContain('Konto Base: base-2');
  });

  it('shows the reason a row is not proven', async () => {
    writeFileSync(
      join(dir, 'p.json'),
      JSON.stringify({
        request: { orderId: '1001', sourceSystem: 'shop', sourceAccountId: 's', now: 'x' },
        scope: {
          shop: { accounts: ['s'], access: 'local' },
          base: { access: 'adapter' },
          allegro: { accounts: ['a'], access: 'adapter' },
        },
      }),
    );
    const r = await run('plan', 'p.json');
    expect(r.stdout).toContain('base: do sprawdzenia; nie podano konta');
  });

  it('stops on an invalid order id', async () => {
    const r = await run('plan', copyFixture('16-id-invalid.json'));
    expect(r.code).toBe(1);
    expect(r.stdout).toContain('STOP: niepoprawny numer zamówienia');
    expect(r.stdout).toContain('Żaden z systemów nie został sprawdzony');
    expect(r.stdout).not.toContain('Różne zamówienia');
  });

  it('survives the hostile fixture without echoing its content', async () => {
    const r = await run('plan', copyFixture('17-hostile-extra-fields.json'));
    expect(r.code).toBe(EXIT_OK);
    expect(r.stdout).not.toMatch(/<script|<img/);
  });

  it('reports bad input and wrong usage as errors without quoting the file', async () => {
    writeFileSync(join(dir, 'zly.json'), '{ "secret": ');
    const bad = await run('plan', 'zly.json');
    expect(bad.code).toBe(EXIT_ERROR);
    expect(bad.stderr).not.toContain('secret');
    expect((await run('plan')).code).toBe(EXIT_ERROR);
    expect((await run('nieznane', 'x')).code).toBe(EXIT_ERROR);
  });

  it('prints the manual Base card with the role, or marks it incomplete', async () => {
    const ok = await run('karta', '1001', '--role', 'obsługa klienta');
    expect(ok.code).toBe(EXIT_OK);
    expect(ok.stdout).toContain('Odpowiedzialna rola: obsługa klienta');
    const none = await run('karta', '1001');
    expect(none.stdout).toContain('karta niepełna');
    expect((await run('karta', '../x')).code).toBe(EXIT_ERROR);
  });
  it('says the count is impossible when readings contradict, in text and in JSON', async () => {
    const link = [{ system: 'shop', ref: '1001', accountId: 's' }];
    const base = (extra: object) => ({
      system: 'base',
      accountId: 'b1',
      at: 'x',
      outcome: 'found',
      orders: [{ ref: 'B1', sellerAccountId: 'b1', linkedTo: link, ...extra }],
    });
    writeFileSync(
      join(dir, 'c.json'),
      JSON.stringify({
        request: { orderId: '1001', sourceSystem: 'shop', sourceAccountId: 's', now: 'x' },
        scope: {
          shop: { accounts: ['s'], access: 'local' },
          base: { accounts: ['b1'], access: 'adapter' },
          allegro: { accounts: ['a'], access: 'adapter' },
        },
        readings: [
          {
            system: 'shop',
            accountId: 's',
            at: 'x',
            outcome: 'found',
            orders: [{ ref: '1001', sellerAccountId: 's' }],
          },
          base({ status: 'NEW' }),
          base({ status: 'SENT' }),
        ],
      }),
    );
    const text = await run('plan', 'c.json');
    expect(text.stdout).toContain('Różne zamówienia: nie da się policzyć, bo odczyty są sprzeczne');
    expect(text.stdout).not.toContain('co najmniej');
    const json = JSON.parse((await run('plan', 'c.json', '--json')).stdout) as {
      distinctOrders: unknown;
      distinctOrdersReason: string;
    };
    expect(json.distinctOrders).toBeNull();
    expect(json.distinctOrdersReason).toBe('readings-differ');
  });
});
