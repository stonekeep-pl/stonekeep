/**
 * Time of a re-check on a fixed synthetic project of at least 50 000 lines.
 *
 *   node packages/core/eval/flows/perf.mjs [--runs 20] [--modules 66] [--base] [--json <file>]
 *
 * The project is generated, always the same (no randomness), into a temporary folder: TypeScript,
 * JavaScript and PHP in layers (route → service → repository → helpers), with paths across files. Each
 * run is a new process of the built command, `stonekeep flows`, as a developer or CI would start it.
 * A run counts only when every file was read and the number of findings is the expected one.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { cpus, freemem, loadavg, release, tmpdir, totalmem, type, version } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import { parseArgs } from 'node:util';

const { values } = parseArgs({
  options: {
    runs: { type: 'string', default: '20' },
    modules: { type: 'string', default: '66' },
    base: { type: 'boolean', default: false },
    json: { type: 'string' },
  },
});
/** 66 modules are just over 50 000 lines that are not empty. */
const MODULES = Number(values.modules);
const cli = fileURLToPath(new URL('../../../cli/bin/stonekeep.js', import.meta.url));

const FIELDS = ['phone', 'email', 'lastName', 'city', 'status', 'total', 'note', 'sku'];
const many = (n, line) => Array.from({ length: n }, (_, i) => line(i)).join('\n');

/** Plain work with numbers and texts: most of a real project has nothing to do with personal data. */
const helpers = (m, php) =>
  many(22, (i) =>
    php
      ? `function m${m}_sum_${i}(array $rows, int $rate = ${i + 1}): int
{
    $sum = 0;
    foreach ($rows as $row) {
        if (($row['status'] ?? '') === 'closed') {
            continue;
        }
        $sum += (int) round($row['total'] * $rate / 100);
    }
    return $sum + ${(m * 7 + i) % 13};
}
`
      : `export function sum${i}(rows, rate = ${i + 1}) {
  let sum = 0;
  for (const row of rows) {
    if (row.status === 'closed') continue;
    sum += Math.round((row.total * rate) / 100);
  }
  return sum + ${(m * 7 + i) % 13};
}
`,
  );

function module(m) {
  const T = `Record${m}`;
  const dir = `src/m${m}`;
  return {
    [`${dir}/types.ts`]: `export interface ${T} {\n${FIELDS.map((f) => `  ${f}: string;`).join('\n')}\n}\n`,
    [`${dir}/repo.ts`]: `import { PrismaClient } from '@prisma/client';
const prisma = new PrismaClient();
export class Repo${m} {
${many(
  12,
  (i) => `  async find${i}(id: number) {
    const row = await prisma.customer${m % 8}.findUnique({ where: { id } });
    if (!row) return undefined;
    return { ...row, page: ${i} };
  }
  async touch${i}(id: number, status: string) {
    await prisma.customer${m % 8}.update({ where: { id }, data: { status } });
  }`,
)}
}
`,
    [`${dir}/service.ts`]: `import type { ${T} } from './types';
import { Repo${m} } from './repo';
import { logger } from '../shared/logger';
import { sum1, sum2 } from './helpers.js';
import { label } from '../shared/label';
export class Service${m} {
  constructor(private readonly repo: Repo${m}) {}
${many(
  12,
  (i) => `  async handle${i}(id: number): Promise<number> {
    const row = await this.repo.find${i}(id);
    if (!row) return 0;
    const { status, total } = row;
    logger.info({ status, total, page: ${i} }, 'handled');
    ${i === 3 ? `logger.info(label(row.phone));` : `logger.debug(label(status));`}
    return sum1([row]) + sum2([row]);
  }
  describe${i}(row: ${T}): string {
    const parts = [row.status, row.total, row.sku];
    return parts.map((p) => p.trim()).join(', ');
  }`,
)}
}
`,
    [`${dir}/routes.ts`]: `import { Router } from 'express';
import axios from 'axios';
import { Repo${m} } from './repo';
import { Service${m} } from './service';
const router = Router();
const service = new Service${m}(new Repo${m}());
${many(
  12,
  (i) => `router.post('/m${m}/${i}', async (req, res) => {
  const { total, sku } = req.body;
  const points = await service.handle${i}(Number(req.params.id));
  await axios.post(process.env.STOCK_URL, { total, sku${i === 5 ? ', contact: req.body.email' : ''} });
  res.json({ points });
});`,
)}
export default router;
`,
    [`${dir}/helpers.js`]: helpers(m, false),
    [`php/m${m}/plugin.php`]: `<?php
add_action('woocommerce_payment_complete', 'm${m}_paid');
function m${m}_paid($order_id)
{
    $order = wc_get_order($order_id);
    m${m}_note($order->get_status() . ' ' . $order->get_total());
    m${m}_note('tel ' . $order->get_billing_phone());
}
function m${m}_note($text)
{
    error_log('[m${m}] ' . $text);
}
${helpers(m, true)}`,
  };
}

const models = many(
  8,
  (i) => `model Customer${i} {
  id       Int    @id
${FIELDS.map((f) => `  ${f.padEnd(8)} String`).join('\n')}
}
`,
);
const files = {
  'prisma/schema.prisma': models,
  'stonekeep.config.json': JSON.stringify({
    flows: {
      organization: 'synthetic',
      project: 'perf',
      targets: { STOCK_URL: { name: 'stock', kind: 'external_service' } },
    },
  }),
  'src/shared/logger.ts': `import pino from 'pino';\nexport const logger = pino();\n`,
  'src/shared/label.ts': `export const label = (text: string): string => \`[\${text.trim()}]\`;\n`,
};
for (let m = 0; m < MODULES; m++) Object.assign(files, module(m));

const lines = { ts: 0, js: 0, php: 0 };
const hash = createHash('sha256');
const root = mkdtempSync(join(tmpdir(), 'stonekeep-perf-'));
const project = join(root, 'head');
for (const [name, text] of Object.entries(files)) {
  mkdirSync(dirname(join(project, name)), { recursive: true });
  writeFileSync(join(project, name), text);
  hash.update(`${name}\0${text}\0`);
  const ext = name.split('.').pop();
  if (ext in lines) lines[ext] += text.split('\n').filter((l) => l.trim() !== '').length;
}
const total = lines.ts + lines.js + lines.php;
const expected = MODULES * 3;

try {
  const stonekeep = (...args) => {
    const t = performance.now();
    const r = spawnSync(process.execPath, [cli, ...args], {
      cwd: project,
      encoding: 'utf8',
      maxBuffer: 1 << 28,
    });
    return { ms: performance.now() - t, code: r.status, out: r.stdout, err: r.stderr };
  };
  const scan = stonekeep('scan');
  if (scan.code !== 0) throw new Error(scan.err);
  const args = ['flows', '--format', 'json'];
  if (values.base) {
    cpSync(project, join(root, 'base'), { recursive: true });
    args.push('--base', join(root, 'base'));
  }
  const times = [];
  let findings;
  for (let i = 0; i < Number(values.runs); i++) {
    const r = stonekeep(...args);
    if (r.code !== 0) throw new Error(`run ${i + 1}: exit ${r.code}\n${r.err.slice(0, 2000)}`);
    const report = JSON.parse(r.out);
    const places = report.findings.reduce((n, f) => n + 1 + (f.alsoAt?.length ?? 0), 0);
    findings ??= { findings: report.findings.length, places };
    if (places !== expected)
      throw new Error(`run ${i + 1}: ${places} places found, ${expected} expected`);
    // the base is the same project: it has to be read whole and every path found in it again
    const c = report.comparison;
    const same = new Set(c?.unchanged).size === new Set(report.findings.map((f) => f.id)).size;
    if (values.base && (!same || c.baseIncomplete || c.new.length + c.removed.length > 0))
      throw new Error(`run ${i + 1}: the base was not compared`);
    times.push(Math.round(r.ms));
    console.log(`run ${i + 1}: ${Math.round(r.ms)} ms`);
  }
  const sorted = [...times].sort((a, b) => a - b);
  const rank = (p) => sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)];
  const result = {
    command: `stonekeep ${values.base ? 'flows --base' : 'flows'}`,
    files: Object.keys(files).length,
    lines: { ...lines, total },
    projectSha256: hash.digest('hex'),
    ...findings,
    runs: times,
    p50: rank(0.5),
    p95: rank(0.95),
    max: sorted.at(-1),
    machine: {
      cpu: cpus()[0].model.trim(),
      threads: cpus().length,
      ramGiB: Math.round(totalmem() / 2 ** 30),
      freeGiB: Math.round(freemem() / 2 ** 30),
      os: `${type()} ${release()} (${version()})`,
      node: process.version,
      load: loadavg()[0],
    },
  };
  console.log(JSON.stringify(result, null, 2));
  if (values.json) writeFileSync(values.json, `${JSON.stringify(result, null, 2)}\n`);
} finally {
  rmSync(root, { recursive: true, force: true });
}
