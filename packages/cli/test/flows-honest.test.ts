/** What the analysis did not read has to be in the report, and nothing read is never a clean result. */
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { main, type Io } from '../src/index.js';

let dir: string;
beforeEach(() => (dir = mkdtempSync(join(tmpdir(), 'stonekeep-honest-'))));
afterEach(() => rmSync(dir, { recursive: true, force: true }));

async function run(...argv: string[]) {
  let out = '';
  let err = '';
  const io: Io = { stdout: (t) => (out += t), stderr: (t) => (err += t), cwd: dir, env: {} };
  return { code: await main(argv, io), out, err };
}
function write(files: Record<string, string>): void {
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
}
const CONFIG = JSON.stringify({ flows: {} });
const MAP = JSON.stringify({ version: 1, fields: [] });

interface Report {
  findings: { source: { field: string }; sink: { kind: string; location: { file: string } } }[];
  coverage: {
    files: { ts: number; js: number; php: number };
    unread: { file: string; reason: string }[];
    gaps: { code: string; count: number; at: { file: string }[] }[];
  };
}
async function report(): Promise<{ code: number; err: string; r: Report }> {
  const { code, out, err } = await run('flows', 'p', '--format', 'json');
  // Once, on a busy machine, there was no output at all: say then what the command said instead.
  if (out.trim() === '') throw new Error(`flows wrote nothing, exit code ${code}: ${err}`);
  return { code, err, r: JSON.parse(out) as Report };
}

describe('code nested too deeply for the parser', () => {
  const GOOD = `<?php error_log($_POST['email']);`;
  const deep: Record<string, string> = {
    brackets: `export const x = ${'['.repeat(3000)}1${']'.repeat(3000)};`,
    ifs: `export function f(a) { ${'if (a) {\n'.repeat(3000)}g();${'\n}'.repeat(3000)} }`,
    callbacks: `${'f(() => {\n'.repeat(3000)}g();${'\n});'.repeat(3000)}`,
  };
  for (const [what, text] of Object.entries(deep))
    for (const ext of ['ts', 'js'])
      it(`${what} in .${ext}: that file is named, the others are read`, async () => {
        write({
          'p/stonekeep.config.json': CONFIG,
          'p/stonekeep-datamap.json': MAP,
          [`p/src/deep.${ext}`]: text,
          'p/src/ok.js': `export function h(req, res) { console.log(req.body.email); }`,
          'p/a.php': GOOD,
        });
        const { code, r } = await report();
        expect(r.coverage.unread).toEqual([{ file: `src/deep.${ext}`, reason: 'too_deep' }]);
        expect(r.findings.map((f) => f.sink.location.file).sort()).toEqual(['a.php', 'src/ok.js']);
        expect(code).toBe(2);
      });
});

describe('code nested deeply, at every depth', () => {
  // each stage (parser, binder, lowering, engine) gives up at another depth
  const DEPTHS = [60, 150, 300, 500, 800, 1300, 2000];
  const SHAPES: Record<string, (n: number) => string> = {
    ifs: (n) =>
      `export function h(req) { ${'if (req.ok) {\n'.repeat(n)}console.log(req.body.email);${'\n}'.repeat(n)} }`,
    callbacks: (n) =>
      `export function h(req) { const e = req.body.email; ${'run(() => {\n'.repeat(n)}console.log(e);${'\n});'.repeat(n)} }`,
    chain: (n) =>
      `export function h(req) { console.log(req.body.email); return x${'\n.then(y)'.repeat(n)}; }`,
  };
  for (const [what, make] of Object.entries(SHAPES))
    it(`${what}: found, or the place is named`, async () => {
      write({ 'p/stonekeep.config.json': CONFIG, 'p/stonekeep-datamap.json': MAP });
      for (const n of DEPTHS) {
        write({
          'p/deep.js': make(n),
          'p/ok.js': 'export const ok = (req) => console.log(req.body.phone);',
        });
        const { r } = await report();
        const at = (file: string) => r.findings.some((f) => f.sink.location.file === file);
        const named =
          r.coverage.unread.some((u) => u.file === 'deep.js') ||
          r.coverage.gaps.some((g) => g.code === 'depth_limit');
        expect([n, at('ok.js'), at('deep.js') || named]).toEqual([n, true, true]);
      }
    }, 60_000);
});

describe('what is not read is named', () => {
  it('data caught by deeply nested closures', async () => {
    const depth = 24;
    write({
      'p/stonekeep.config.json': CONFIG,
      'p/stonekeep-datamap.json': MAP,
      'p/a.js': `export function h(req) {
  const email = req.body.email;
  ${'(() => { '.repeat(depth)}console.log(email);${' })();'.repeat(depth)}
}`,
    });
    const { r } = await report();
    const found = r.findings.some((f) => f.source.field === 'email' && f.sink.kind === 'log');
    expect(found || r.coverage.gaps.some((g) => g.code === 'depth_limit')).toBe(true);
  });

  it('a linked folder, and a project where nothing was read is not clean', async () => {
    write({
      'p/stonekeep.config.json': CONFIG,
      'p/stonekeep-datamap.json': MAP,
      'wtyczka/a.php': `<?php error_log($_POST['email']);`,
    });
    symlinkSync(join(dir, 'wtyczka'), join(dir, 'p/wtyczka'), 'junction');
    const { code, r } = await report();
    expect(r.coverage.unread).toEqual([{ file: 'wtyczka', reason: 'link' }]);
    expect(code).toBe(2);
    const text = await run('flows', 'p');
    expect(text.out).toContain('wtyczka');
    expect(text.out).toContain('Nie przeczytano żadnego pliku');
    expect(text.out).not.toContain('nie ma możliwej ścieżki');
  });

  it('an empty project is not clean either', async () => {
    write({ 'p/stonekeep.config.json': CONFIG, 'p/stonekeep-datamap.json': MAP });
    const { code } = await report();
    expect(code).toBe(2);
    const client = await run('flows', 'p', '--format', 'klient');
    expect(client.out).toContain('Nie przeczytano żadnego pliku');
  });

  it('folders left out by default', async () => {
    write({
      'p/stonekeep.config.json': CONFIG,
      'p/stonekeep-datamap.json': MAP,
      'p/a.js': 'export const a = 1;',
      'p/vendor/x/y.php': '<?php echo 1;',
      'p/build/z.js': 'a();',
      'p/node_modules/m/index.js': 'b();',
    });
    const { code, r } = await report();
    const left = r.coverage.gaps.find((g) => g.code === 'excluded_folder');
    expect(left?.at.map((a) => a.file)).toEqual(['build', 'node_modules', 'vendor']);
    expect(code).toBe(0);
    expect((await run('flows', 'p')).out).toContain('vendor');
  });

  it('getters of a class: followed', async () => {
    write({
      'p/stonekeep.config.json': CONFIG,
      'p/stonekeep-datamap.json': MAP,
      'p/a.ts': `class Wpis {
  constructor(private dane: { email: string }) {}
  get kontakt() { return this.dane.email; }
}
export function h(req: import('express').Request) {
  const w = new Wpis(req.body);
  console.log(w.kontakt);
}
`,
    });
    const { r } = await report();
    expect(r.findings.map((f) => `${f.source.field} ${f.sink.kind}`)).toContain('email log');
  });
});

describe('a plugin without a schema file', () => {
  const PLUGINS: Record<string, Record<string, string>> = {
    WooCommerce: {
      'p/wtyczka.php': `<?php
/* Plugin Name: Kurier */
add_action('woocommerce_payment_complete', function ($id) {
    $order = wc_get_order($id);
    error_log('telefon ' . $order->get_billing_phone());
});
`,
    },
    PrestaShop: {
      'p/agencja.php': `<?php
class Agencja extends Module {
    public function hookActionValidateOrder($params) {
        $address = new Address((int) $params['order']->id_address_delivery);
        PrestaShopLogger::addLog('telefon ' . $address->phone);
    }
}
`,
    },
  };
  for (const [shop, files] of Object.entries(PLUGINS))
    it(`${shop}: the documented steps work`, async () => {
      write({ ...files, 'p/stonekeep.config.json': CONFIG });
      // scan finds no schema and says so; the code can be analysed all the same
      await run('scan', 'p');
      const { code, r } = await report();
      expect(code).toBe(0);
      expect(r.findings.map((f) => f.sink.kind)).toEqual(['log']);
      const text = await run('flows', 'p');
      expect(text.out).toContain('bez mapy danych');
      // the plugin is read alone: the report says that the shop itself was not
      expect(text.out).toMatch(new RegExp(`Kodu .*${shop}.* tu nie ma, więc go nie czytano`));
      const ai = await run('flows', 'p', '--fail-on-new', '--base', 'p');
      expect(ai.code).toBe(0);
    });

  it('a project with a schema still has to be scanned first', async () => {
    write({
      'p/stonekeep.config.json': CONFIG,
      'p/a.js': 'export const a = 1;',
      'p/schema.prisma': 'model User {\n  id Int @id\n  email String\n}\n',
    });
    const r = await run('flows', 'p');
    expect(r.code).toBe(2);
    expect(r.err).toMatch(/Nie ma mapy danych[^]*stonekeep(?:\.cmd)? scan/);
  });
});
