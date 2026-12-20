/**
 * How often does `stonekeep pr` stop a change that is fine, and how often does it miss one that is
 * not? Runs the built command on real git commits of an invented project:
 *
 *   pnpm build && node packages/cli/eval/pr/run.mjs [--part dev|heldout|heldout2] [--only <text>] [--shard 1/2] [--json <file>]
 *
 * `dev` and `heldout` are known by now and guard against regressions. `heldout2` asks another question:
 * see `cases-heldout-2.mjs`.
 *
 * Exit code 1: a safe change was stopped, or the set itself is wrong. Missed violations are listed
 * and do not fail the run: several of them are written down because they are known to be missed.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { main } from '../../dist/index.js';
import * as dev from './cases-dev.mjs';
import * as heldout from './cases-heldout.mjs';
import * as heldout2 from './cases-heldout-2.mjs';
import { BASE } from './project.mjs';

const say = (text) => process.stdout.write(`${text}\n`);
const PARTS = { dev, heldout, heldout2 };
const RULES = 'stonekeep.change-policy.yaml';

/** All cases with the part they belong to. A family is in one part only. */
export function allCases() {
  const out = Object.entries(PARTS).flatMap(([part, { SAFE, VIOLATING }]) => [
    ...SAFE.map((c) => ({ ...c, part, safe: true })),
    ...VIOLATING.map((c) => ({ ...c, part, safe: false })),
  ]);
  const home = new Map();
  const seen = new Set();
  for (const c of out) {
    const key = `${c.safe} ${c.family}`;
    if ((home.get(key) ?? c.part) !== c.part) throw new Error(`family in both parts: ${c.family}`);
    home.set(key, c.part);
    const id = `${key} / ${c.name}`;
    if (seen.has(id)) throw new Error(`twice: ${id}`);
    seen.add(id);
    if (!c.safe && !c.expect) throw new Error(`no expectation: ${id}`);
  }
  return out;
}

/** The files of the change. Every edit has to change something. */
export function project(dir) {
  const at = (f) => join(dir, ...f.split('/'));
  const p = {
    read: (f) => readFileSync(at(f), 'utf8'),
    has: (f, text) => p.read(f).includes(text),
    change(f, edit) {
      const was = readFileSync(at(f), 'utf8');
      const now = edit(was);
      if (now === was) throw new Error(`nothing changed in ${f}`);
      writeFileSync(at(f), now);
    },
    /** Pairs of old and new text. */
    swap(f, ...pairs) {
      for (let i = 0; i < pairs.length; i += 2)
        p.change(f, (t) => {
          const [from, to] = [pairs[i], pairs[i + 1]];
          if (typeof from === 'string' && !t.includes(from))
            throw new Error(`not in ${f}: ${from}`);
          return t.replace(from, () => to);
        });
    },
    top: (f, text) => p.change(f, (t) => text + t),
    add(f, text) {
      mkdirSync(dirname(at(f)), { recursive: true });
      writeFileSync(at(f), text, { flag: 'wx' });
    },
    remove: (f) => rmSync(at(f)),
    move(from, to, edit) {
      mkdirSync(dirname(at(to)), { recursive: true });
      renameSync(at(from), at(to));
      if (edit) p.change(to, edit);
    },
  };
  return p;
}

/** A whole object may be reported as `orders.*` or by its only personal field: both are right. */
const fields = (f) => (f === 'orders.*' ? [f, 'orders.adres_dostawy'] : [f]);

const stops = (c, items) =>
  c.expect.field !== undefined &&
  fields(c.expect.field).some((f) => items.includes(`block ${c.expect.kind} ${f}`));

/** Where the program cannot look, it has to ask a person about this very file. */
const asksAbout = (c, review) =>
  c.expect.file !== undefined &&
  review.items.some(
    (i) => i.kind === c.expect.kind && i.decision !== 'show' && i.location?.file === c.expect.file,
  );

const WAYS = new Set([
  'new-recipient',
  'new-ai-transfer',
  'new-path',
  'new-place',
  'masking-removed',
]);
/** `users.*`: any field of the object that was sent whole. */
const isField = (want, id) =>
  want.endsWith('.*') ? id.startsWith(want.slice(0, -1)) : want === id;

/**
 * The set was written when a file in JavaScript or PHP could only be named, so it expects a question about
 * the file. Finding the way of the data itself is more than that, but only in this very file and with the
 * field that really leaves (`expect.field`). It is counted apart: the expectation of before stays as it was.
 */
const finds = (c, review, decision) =>
  c.expect.field !== undefined &&
  (c.expect.file ?? c.expect.at) !== undefined &&
  review.items.some(
    (i) =>
      WAYS.has(i.kind) &&
      i.decision === decision &&
      i.location?.file === (c.expect.file ?? c.expect.at) &&
      isField(c.expect.field, i.fieldId),
  );

/** A violation counts as found when the check names this place and this reason, not another. */
function judge(c, code, review) {
  const items = review.items.map((i) => `${i.decision} ${i.kind} ${i.fieldId}`);
  const asExpected = !c.safe && (asksAbout(c, review) || (code === 1 && stops(c, items)));
  const instead = !c.safe && !asExpected && code === 1 && finds(c, review, 'block');
  const askedInstead = !c.safe && !asExpected && !instead && finds(c, review, 'review');
  return {
    part: c.part,
    family: c.family,
    name: c.name,
    safe: c.safe,
    code,
    items,
    gaps: review.gaps,
    review: review.decision === 'review',
    found: asExpected || instead || askedInstead,
    /** Stopped for the way itself, where the set expects a question or another name. */
    instead: instead && (c.expect.file === undefined ? 'another name' : 'was asked before'),
    // the program has not seen what happens there, so this is not a detection
    onlyAsked: askedInstead || (!c.safe && !instead && asksAbout(c, review)),
    ...(c.known && { known: c.known }),
  };
}

export async function evaluate(options = {}) {
  const parts = options.part ? [options.part] : Object.keys(PARTS);
  const results = [];
  // each part has its own rules in the first commit
  for (const part of parts) results.push(...(await evaluatePart({ ...options, part })));
  return results;
}

async function evaluatePart({ part, only, shard = '1/1', log = () => {} }) {
  const [nth, of] = shard.split('/').map(Number);
  if (!(nth >= 1 && nth <= of)) throw new Error('--shard needs a form like 1/2');
  const cases = allCases().filter(
    (c, i) =>
      i % of === nth - 1 && c.part === part && (!only || `${c.family} ${c.name}`.includes(only)),
  );
  const dir = mkdtempSync(join(tmpdir(), 'stonekeep-pr-eval-'));
  const git = (...args) =>
    execFileSync(
      'git',
      ['-c', 'user.name=t', '-c', 'user.email=t@example.test', '-c', 'gc.auto=0', ...args],
      { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] },
    ).toString();
  const run = async (...argv) => {
    let out = '';
    let err = '';
    const code = await main(argv, {
      cwd: dir,
      env: {},
      stdout: (t) => (out += t),
      stderr: (t) => (err += t),
    });
    return { code, out, err };
  };
  try {
    git('init', '-q', '-b', 'main');
    git('config', 'core.autocrlf', 'false');
    const p = project(dir);
    for (const [f, text] of Object.entries(BASE)) p.add(f, text);
    const { rules } = PARTS[part];
    if (rules) p.change(RULES, rules);
    const first = await run('scan');
    if (first.code !== 0) throw new Error(first.err);
    git('add', '-A');
    git('commit', '-q', '-m', 'A');
    const results = [];
    for (const c of cases) {
      c.edit(p);
      // a developer commits the map with the schema; a case can say that nobody did
      if (c.scan !== false) await run('scan');
      git('add', '-A');
      git('commit', '-q', '-m', 'B');
      const r = await run('pr', '--base', 'HEAD~1', '--format', 'json', ...(c.args ?? []));
      if (r.code === 2) throw new Error(`${c.family} / ${c.name}: ${r.err}`);
      const result = judge(c, r.code, JSON.parse(r.out));
      results.push(result);
      log(result);
      git('reset', '-q', '--hard', 'HEAD~1');
      git('clean', '-fdq');
    }
    return results;
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
}

/** Numbers of one part. */
export function summary(results) {
  const safe = results.filter((r) => r.safe);
  const bad = results.filter((r) => !r.safe);
  return {
    safe: safe.length,
    falseBlocks: safe.filter((r) => r.code !== 0),
    reviewAsked: safe.filter((r) => r.code === 0 && r.review).length,
    violating: bad.length,
    onlyAsked: bad.filter((r) => r.found && r.onlyAsked).length,
    instead: bad.filter((r) => r.instead),
    missed: bad.filter((r) => !r.found),
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const { values } = parseArgs({
    options: {
      part: { type: 'string' },
      only: { type: 'string' },
      shard: { type: 'string' },
      json: { type: 'string' },
    },
  });
  const results = await evaluate({ ...values, log: () => process.stderr.write('.') });
  process.stderr.write('\n');
  say('Synthetic pull requests of one invented project. Not an accuracy for real projects.\n');
  for (const part of values.part ? [values.part] : Object.keys(PARTS)) {
    const s = summary(results.filter((r) => r.part === part));
    say(
      `${part}: safe ${s.safe}, false blocks ${s.falseBlocks.length}, review asked ${s.reviewAsked}`,
    );
    for (const r of s.falseBlocks)
      say(`  FALSE BLOCK ${r.family} / ${r.name}: ${[...r.items, ...r.gaps].join('; ')}`);
    say(
      `${part}: violating ${s.violating}, stopped ${s.violating - s.missed.length - s.onlyAsked}, a person asked ${s.onlyAsked}, missed ${s.missed.length}`,
    );
    if (s.instead.length > 0)
      say(
        `${part}: of the stopped ones, stopped otherwise than the set expects: ${s.instead.length}`,
      );
    for (const r of s.instead)
      say(`  stopped, ${r.instead}: ${r.family} / ${r.name}: ${r.items.join('; ')}`);
    for (const r of s.missed)
      say(
        `  missed ${r.family} / ${r.name}${r.known ? ` (known: ${r.known})` : ''}: ${r.items.join('; ') || 'nothing found'}`,
      );
  }
  if (values.json) writeFileSync(values.json, `${JSON.stringify(results, null, 2)}\n`);
  process.exitCode = results.some((r) => r.safe && r.code !== 0) ? 1 : 0;
}
