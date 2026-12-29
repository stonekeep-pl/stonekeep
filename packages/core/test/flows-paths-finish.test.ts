/** Overrides and defaults, what is reported when the time runs out, and names in plain words. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  analysePaths,
  isIncomplete,
  renderPaths,
  renderPathsForClient,
  resolveConfig,
  type PathReport,
} from '../src/index.js';

let root: string;
beforeEach(() => (root = mkdtempSync(join(tmpdir(), 'stonekeep-finish-'))));
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(root, { recursive: true, force: true });
});

function write(files: Record<string, string>): void {
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), text);
  }
}
function run(timeBudgetMs?: number): Promise<PathReport> {
  const { ruleSet } = resolveConfig(root, {});
  return analysePaths({
    root,
    config: { targets: { KURIER_URL: { name: 'Kurier Testowy', kind: 'external_service' } } },
    map: { version: 1, fields: [] },
    ruleSet,
    ...(timeBudgetMs === undefined ? {} : { timeBudgetMs }),
  });
}
const lines = (r: PathReport): string[] =>
  r.findings.flatMap((f) =>
    [f.sink.location, ...f.alsoAt].map(
      (at) => `${at.line} ${f.source.field}${f.transformations.map((t) => ` ${t.kind}`).join('')}`,
    ),
  );

describe('a later value replaces an earlier one', () => {
  it('Object.assign and lodash assign', async () => {
    write({
      'a.ts': `import assign from 'lodash/assign';
interface Klient { phone: string; email: string }
const maska = (s: string) => s.slice(-3);
export function a(k: Klient) {
  console.log(Object.assign({}, k, { phone: maska(k.phone) }));
  console.info(Object.assign({}, k, { phone: undefined, email: undefined }));
  console.warn(assign({}, k, { phone: null, email: 'x' }));
  console.error(Object.assign({}, { phone: maska(k.phone) }, k));
  const x = { phone: maska(k.phone), ...k };
  console.log(x.phone);
}
`,
    });
    expect(lines(await run()).sort()).toEqual([
      '10 phone',
      '5 email',
      '5 phone mask',
      '8 email',
      '8 phone',
    ]);
  });

  it('array_merge and array_replace', async () => {
    write({
      'a.php': `<?php
function dane($id) {
    $o = wc_get_order($id);
    $a = ['phone' => $o->get_billing_phone(), 'email' => $o->get_billing_email()];
    error_log(json_encode(array_merge($a, ['phone' => substr($a['phone'], -3)])));
    error_log(json_encode(array_replace($a, ['phone' => '', 'email' => ''])));
    $b = array_merge($_POST, ['email' => '']);
    error_log($b['email']);
}
`,
    });
    const found = (await run()).findings.map((f) => `${f.sink.location.line} ${f.source.field}`);
    expect(found.filter((x) => x.startsWith('5')).sort()).toEqual([
      '5 billing_email',
      '5 billing_phone',
    ]);
    expect(found.filter((x) => !x.startsWith('5'))).toEqual([]);
  });
});

it('a function as a default parameter is followed', async () => {
  write({
    'a.ts': `interface Klient { phone: string }
export function wyslij(k: Klient, zapisz = (x: Klient) => console.log(x.phone)) {
  zapisz(k);
}
export function inaczej(k: Klient, log = console) {
  log.info(k.phone);
}
`,
  });
  expect(lines(await run()).sort()).toEqual(['2 phone', '6 phone']);
});

describe('when the time runs out', () => {
  const COUNT = 30;
  beforeEach(() => {
    for (let i = 0; i < COUNT; i++)
      write({
        [`ts/m${i}.ts`]: `export const x${i} = [1, 2, 3].map((a) => a + 1).join();
export function h(req: import('express').Request) {
  for (const n of [1, 2, 3]) { console.debug(n, n + 1, \`\${n}\`); }
  console.log(req.body.email);
}`,
        [`php/m${i}.php`]: `<?php
function h${i}() {
    foreach ([1, 2, 3] as $n) { $x = $n + 1; error_log("n $x"); }
    error_log($_POST['phone']);
}`,
      });
  });

  it('what was finished is reported and every other file is named', async () => {
    const files = Array.from({ length: COUNT }, (_, i) => [`ts/m${i}.ts`, `php/m${i}.php`]).flat();
    let partial = 0;
    let complete = 0;
    for (const budget of [1, 8, 20, 40, 60, 90, 130, 180, 250, 400, 100_000]) {
      // the clock moves with every look at it, so each budget ends at another, fixed place
      let now = 0;
      vi.spyOn(performance, 'now').mockImplementation(() => ++now);
      const r = await run(budget);
      vi.restoreAllMocks();
      const found = new Set(
        r.findings.flatMap((f) => [f.sink.location, ...f.alsoAt]).map((l) => l.file),
      );
      const unread = r.coverage.unread.map((u) => u.file);
      expect(unread).not.toContain('*');
      expect(new Set(unread).size).toBe(unread.length);
      expect([budget, files.filter((f) => !found.has(f) && !unread.includes(f))]).toEqual([
        budget,
        [],
      ]);
      expect(isIncomplete(r)).toBe(
        unread.length > 0 || r.coverage.gaps.some((g) => g.code === 'not_settled'),
      );
      if (found.size > 0 && unread.length > 0) partial++;
      if (!isIncomplete(r)) complete++;
    }
    expect(partial).toBeGreaterThan(0);
    expect(complete).toBeGreaterThan(0);
  });
});

describe('plain words', () => {
  it('the client reads who it is, not a variable of the code', async () => {
    write({
      'a.php': `<?php
add_action('woocommerce_payment_complete', function ($id) {
    global $wpdb;
    $o = wc_get_order($id);
    file_put_contents($plik, $o->get_billing_email());
    $wpdb->insert($wpdb->prefix . 'x', ['phone' => $o->get_billing_phone()]);
    error_log($o->get_billing_phone());
    wp_remote_post(KURIER_URL, ['body' => ['phone' => $o->get_billing_phone()]]);
    wp_remote_post(CRM_URL, ['body' => ['phone' => $o->get_billing_phone()]]);
    OpenAI::client('x')->chat()->create(['messages' => [['content' => $o->get_billing_phone()]]]);
});
`,
    });
    const r = await run();
    const client = renderPathsForClient(r);
    for (const name of ['`plik`', 'wpdb', 'error_log', 'CRM_URL', 'openai'])
      expect(client).not.toContain(name);
    for (const name of [
      'plik na serwerze',
      'dziennik zdarzeń sklepu lub aplikacji',
      'zewnętrzna firma: Kurier Testowy',
      'usługa AI: OpenAI',
      'zewnętrzny adres, którego właściciela jeszcze nie opisano',
    ])
      expect(client).toContain(name);
    const text = renderPaths(r);
    expect(text).not.toContain('plik `plik`');
    expect(text).not.toContain('baza `wpdb');
    expect(text).toContain('CRM_URL');
  });

  it('says how many places are not listed', async () => {
    write({
      'a.js': `export function a(req) {\n${'  console.log(req.body[req.x]);\n'.repeat(27)}}\n`,
    });
    const r = await run();
    const gap = r.coverage.gaps.find((g) => g.code === 'dynamic_property');
    expect([gap?.count, gap?.at.length, gap?.more]).toEqual([27, 20, 7]);
    expect(renderPaths(r)).toContain('i jeszcze 24');
  });
});
