// Proof that the checks can fail. Builds the fixture, runs the whole suite on it (must pass), then damages it
// one way at a time (mutacje.mjs) and requires the named checks to fail. A check that never failed on its own
// mutant is NOT proven.
//
//   STONEKEEP_PLAYWRIGHT=... node packages/site/test/weryfikacja.mjs [--out <dir>] [--only id,id] [--skip-clean] [--static-only]
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { zbuduj } from './makieta.mjs';
import { sprawdz } from './inwentarz.mjs';
import { spawnSync } from 'node:child_process';
import { MUTANTY, MUTANTY_STATYCZNE, MUTANTY_TESTY } from './mutacje.mjs';
import { uruchom } from './scenariusze.mjs';
const say = (s = '') => process.stdout.write(`${s}\n`);

const here = dirname(fileURLToPath(import.meta.url));
const a = process.argv.slice(2);
const get = (k) => (a.includes(k) ? a[a.indexOf(k) + 1] : undefined);
const out = resolve(
  get('--out') ??
    join(
      here,
      '..',
      '..',
      '..',
      '.git',
      'stonekeep-master',
      'evidence',
      'monolith-v2',
      'weryfikacja',
    ),
);
const only = get('--only')?.split(',');
mkdirSync(out, { recursive: true });
const inv = JSON.parse(readFileSync(join(here, 'inwentarz.json'), 'utf8'));
const work = mkdtempSync(join(tmpdir(), 'stonekeep-qa-'));
const fixture = zbuduj(join(work, 'makieta'));
const quiet = () => {};
const raport = { czysta: null, statyczne: [], testyStatyczne: [], przegladarkowe: [] };

try {
  // 1. inventory on the clean fixture and on each static mutant
  const clean = sprawdz(fixture, inv);
  say(
    `${clean.length ? 'FAIL' : 'PASS'} inventory on the clean fixture${clean.length ? `: ${clean.slice(0, 3)}` : ''}`,
  );
  raport.czysta = { inwentarz: clean };
  for (const m of MUTANTY_STATYCZNE) {
    if (only && !only.includes(m.id)) continue;
    const d = join(work, `s-${m.id}`);
    cpSync(fixture, d, { recursive: true });
    m.apply(d);
    const p = sprawdz(d, inv);
    const hit = p.filter((x) => x.includes(m.fails));
    const ok = hit.length > 0;
    raport.statyczne.push({
      id: m.id,
      expected: m.fails,
      caught: ok,
      report: hit[0] ?? p[0] ?? null,
    });
    say(
      `${ok ? 'CAUGHT ' : 'MISSED '} static ${m.id} -> ${hit[0] ?? `(${p.length} other problems) ${p[0] ?? 'nothing reported'}`}`,
    );
    rmSync(d, { recursive: true, force: true });
  }
  // the static test file on the fixture and on its mutants: the named test (and nothing else of the contract) must fail
  const runTests = (dir, pattern) => {
    const r = spawnSync(
      process.execPath,
      ['--test', `--test-name-pattern=${pattern}`, join(here, 'static.test.mjs')],
      { env: { ...process.env, STONEKEEP_SITE_DIST: dir }, encoding: 'utf8' },
    );
    const failed = [...r.stdout.matchAll(/^\s+✖ (.+?) \([\d.]+ms\)$/gm)].map((m) => m[1]);
    return { failed, status: r.status };
  };
  const PATTERN = 'chapter of the scene|inventory|ids and hooks|simulation marks';
  const base = runTests(fixture, PATTERN);
  raport.czysta.testyStatyczne = base.failed;
  say(
    `${base.failed.length ? 'FAIL' : 'PASS'} static contract tests on the clean fixture${base.failed.length ? `: ${base.failed}` : ''}`,
  );
  for (const m of MUTANTY_TESTY) {
    if (only && !only.includes(m.id)) continue;
    const d = join(work, `t-${m.id}`);
    cpSync(fixture, d, { recursive: true });
    m.apply(d);
    const r = runTests(d, PATTERN);
    const ok = r.failed.some((n) => n.includes(m.test));
    raport.testyStatyczne.push({ id: m.id, expected: m.test, caught: ok, failed: r.failed });
    say(
      `${ok ? 'CAUGHT ' : 'MISSED '} static test ${m.id} -> ${r.failed.join(' | ') || '(nothing failed)'}`,
    );
    rmSync(d, { recursive: true, force: true });
  }
  if (!a.includes('--static-only')) {
    // 2. the whole suite on the clean fixture
    if (!a.includes('--skip-clean')) {
      const r = await uruchom({
        dist: fixture,
        out: join(out, 'czysta'),
        json: join(out, 'czysta.json'),
        log: quiet,
      });
      raport.czysta.przegladarka = {
        all: r.wyniki.length,
        failed: r.bledy.map((b) => `${b.id}: ${b.detail}`),
      };
      say(
        `${r.bledy.length ? 'FAIL' : 'PASS'} clean fixture: ${r.wyniki.length - r.bledy.length}/${r.wyniki.length} browser checks${r.bledy.length ? ` (failed: ${r.bledy.map((b) => b.id)})` : ''}`,
      );
    }
    // 3. each browser mutant
    for (const m of MUTANTY) {
      if (only && !only.includes(m.id)) continue;
      const d = join(work, `b-${m.id}`);
      cpSync(fixture, d, { recursive: true });
      m.apply?.(d);
      const scen = [...new Set(m.fails.map((f) => f.split('.')[0]))];
      const r = await uruchom({
        dist: d,
        query: m.query ?? '',
        only: scen,
        out: join(out, `mut-${m.id}`),
        log: quiet,
      });
      const failed = r.bledy.map((b) => b.id);
      const missing = m.fails.filter((f) => !failed.some((x) => x === f || x.startsWith(f)));
      const extra = failed.filter((x) => !m.fails.some((f) => x === f || x.startsWith(f)));
      raport.przegladarkowe.push({
        id: m.id,
        expected: m.fails,
        caught: missing.length === 0,
        missing,
        alsoFailed: extra,
        detail: r.bledy
          .filter((b) => m.fails.some((f) => b.id.startsWith(f)))
          .map((b) => `${b.id}: ${b.detail}`.slice(0, 200)),
      });
      say(
        `${missing.length ? 'MISSED ' : 'CAUGHT '} ${m.id} -> failed: ${failed.join(', ') || '(none)'}${missing.length ? `  | NOT FAILED: ${missing}` : ''}`,
      );
      rmSync(d, { recursive: true, force: true });
    }
  }
} finally {
  writeFileSync(join(out, 'mutanty.json'), JSON.stringify(raport, null, 2));
  rmSync(work, { recursive: true, force: true });
}
const everything = [...raport.statyczne, ...raport.testyStatyczne, ...raport.przegladarkowe];
const missed = everything.filter((m) => !m.caught);
say(
  `\nmutants: ${everything.length}, caught ${everything.length - missed.length}, missed ${missed.length}${missed.length ? ` (${missed.map((m) => m.id)})` : ''}`,
);
process.exitCode =
  missed.length ||
  raport.czysta?.inwentarz?.length ||
  raport.czysta?.testyStatyczne?.length ||
  raport.czysta?.przegladarka?.failed?.length
    ? 1
    : 0;
