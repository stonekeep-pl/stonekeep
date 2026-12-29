// Reproduces the axe-core rule `landmark-unique` on any built folder and prints the nodes and the cause.
//   STONEKEEP_PLAYWRIGHT=%LOCALAPPDATA%/Stonekeep/tools/visual node test/axe-landmark.mjs <dist-folder> [out.json]
// axe-core comes from the same tools folder (no install, no network).
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { launchEdge, loadPlaywright, openContext, serve, usage } from './lab.mjs';
const say = (s = '') => process.stdout.write(`${s}\n`);

const chromium = loadPlaywright();
const dist = process.argv[2] && resolve(process.argv[2]);
if (!chromium || !dist) {
  say(usage);
  process.exit(2);
}
const req = createRequire(join(resolve(process.env.STONEKEEP_PLAYWRIGHT), 'x.cjs'));
const axeSrc = readFileSync(req.resolve('axe-core/axe.min.js'), 'utf8');
const server = serve(dist);
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await launchEdge(chromium);
try {
  const { page } = await openContext(browser, base, { instrument: false });
  await page.goto(`${base}/`, { waitUntil: 'load' });
  await page.addScriptTag({ content: axeSrc });
  const res = await page.evaluate(async () => {
    const r = await window.axe.run(document, {
      runOnly: { type: 'rule', values: ['landmark-unique'] },
    });
    return {
      version: window.axe.version,
      violations: r.violations,
      incomplete: r.incomplete.map((i) => i.id),
    };
  });
  const rows = res.violations.flatMap((v) =>
    v.nodes.map((n) => ({
      id: v.id,
      impact: v.impact,
      target: n.target,
      html: n.html.slice(0, 160),
      why: n.any.map((a) => a.message),
    })),
  );
  say(`axe-core ${res.version}: ${rows.length} node(s) with landmark-unique`);
  for (const r of rows) say(JSON.stringify(r));
  if (process.argv[3])
    writeFileSync(process.argv[3], JSON.stringify({ axe: res.version, rows }, null, 2));
  process.exitCode = rows.length ? 1 : 0;
} finally {
  await browser.close();
  server.close();
}
