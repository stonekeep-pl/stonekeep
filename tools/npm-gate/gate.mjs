/**
 * The gate before `npm publish`: do the tarballs work for somebody who has nothing but npm?
 *
 *   node tools/npm-gate/gate.mjs                     packs packages/{core,connectors,ai,cli} (run `pnpm build` first)
 *   node tools/npm-gate/gate.mjs --tarballs <dir>    checks tarballs that exist already
 *
 * Publishes nothing and uses no network: a registry on 127.0.0.1 serves our tarballs and the three
 * libraries from node_modules. A request for any other package means a dependency nobody expected,
 * and fails the gate. Works in a new temporary folder and removes it. Exit 0: all passed, 1: not.
 */
import { Buffer } from 'node:buffer';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { isBuiltin } from 'node:module';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync, gzipSync } from 'node:zlib';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const OURS = ['core', 'connectors', 'ai', 'cli'];
/** Published too, but nothing here installs them: only their contents are checked. */
const ALSO_PUBLISHED = ['mcp', 'react'];
const LIBRARIES = ['fflate', 'yaml', 'zod'];
/** Half of it is zod, yaml and fflate. A limit against surprises, not a promise: raised from 10 for 0.10.0,
 * which brought the analysis of code, reports, retention, the panel, two providers and two databases, and
 * from 12 for the version after it: Python, the impact assessment, the audit, statistics, SQLite, MongoDB
 * and sixteen services. */
const MAX_MB = 14;
const windows = process.platform === 'win32';

const say = (text) => process.stdout.write(`${text}\n`);
let failed = 0;
/** One line per check; `why` is printed only when it failed. */
function check(name, ok, why = '') {
  say(`${ok ? 'ok  ' : 'FAIL'}  ${name}`);
  if (ok) return;
  failed++;
  if (why !== '') say(String(why).trim().slice(0, 800).replace(/^/gm, '        '));
}

/** Only what a user's shell has: not our npm settings, and not CI, where `odlacz` only shows. */
const cleanEnv = (extra) => ({
  ...Object.fromEntries(
    Object.entries(process.env).filter(
      ([key]) => !/^(npm_.*|CI|GITHUB_ACTIONS|NODE_OPTIONS|NO_COLOR)$/i.test(key),
    ),
  ),
  ...extra,
});

/** npm and pnpm are .cmd files on Windows, which need a shell there; every argument is quoted. */
function tool(name, args, options) {
  const r = windows
    ? spawnSync([name, ...args.map((a) => `"${a}"`)].join(' '), { ...options, shell: true })
    : spawnSync(name, args, options);
  return { code: r.status, stdout: String(r.stdout), stderr: String(r.stderr) };
}

/** A library from node_modules as npm would serve it. `npm pack` crashes on some of them. */
function pack(dir) {
  const blocks = [];
  for (const file of walk(dir)) {
    const name = `package/${file}`;
    const cut = name.length <= 100 ? -1 : name.indexOf('/', name.length - 101);
    const body = readFileSync(join(dir, file));
    const head = Buffer.alloc(512);
    head.write(name.slice(cut + 1), 0);
    head.write('0000644\0' + '0000000\0' + '0000000\0', 100);
    head.write(
      `${body.length.toString(8).padStart(11, '0')}\0${'0'.repeat(11)}\0${' '.repeat(8)}0`,
      124,
    );
    head.write('ustar\u000000', 257);
    if (cut > 0) head.write(name.slice(0, cut), 345);
    const sum = head.reduce((a, b) => a + b, 0);
    head.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148);
    blocks.push(head, body, Buffer.alloc((512 - (body.length % 512)) % 512));
  }
  return gzipSync(Buffer.concat([...blocks, Buffer.alloc(1024)]));
}

/** Names and package.json of a tarball. */
function open(buffer) {
  const tar = gunzipSync(buffer);
  const text = (from, length) => tar.toString('utf8', from, from + length).replace(/\0.*/s, '');
  const names = [];
  let manifest;
  for (let at = 0; at + 512 <= tar.length && tar[at] !== 0;) {
    const size = Number.parseInt(text(at + 124, 12), 8);
    const prefix = text(at + 345, 155);
    const name = `${prefix === '' ? '' : `${prefix}/`}${text(at, 100)}`;
    names.push(name);
    if (name === 'package/package.json') manifest = JSON.parse(text(at + 512, size));
    at += 512 + Math.ceil(size / 512) * 512;
  }
  return { names, manifest };
}

const walk = (dir) =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => relative(dir, join(e.parentPath, e.name)).replaceAll('\\', '/'))
    .sort();

const work = mkdtempSync(join(tmpdir(), 'stonekeep-gate-'));
const asked = new Set();
let server;
try {
  // 1. Tarballs
  const option = process.argv.indexOf('--tarballs');
  const tarballs = join(work, 'tarballs');
  mkdirSync(tarballs);
  if (option === -1) {
    for (const name of [...OURS, ...ALSO_PUBLISHED]) {
      const r = tool('pnpm', ['pack', '--pack-destination', tarballs], {
        cwd: join(ROOT, 'packages', name),
      });
      if (r.code !== 0) throw new Error(`pnpm pack of ${name} failed: ${r.stdout}${r.stderr}`);
    }
  } else {
    const given = resolve(process.argv[option + 1] ?? '');
    for (const name of [...OURS, ...ALSO_PUBLISHED]) {
      const file = readdirSync(given).find(
        (f) => f.startsWith(`stonekeep-${name}-`) && f.endsWith('.tgz'),
      );
      if (file === undefined) throw new Error(`no tarball of @stonekeep/${name} in ${given}`);
      cpSync(join(given, file), join(tarballs, file));
    }
  }
  for (const name of LIBRARIES)
    writeFileSync(
      join(tarballs, `${name}.tgz`),
      pack(realpathSync(join(ROOT, 'packages/core/node_modules', name))),
    );

  const registry = new Map();
  const versions = new Set();
  for (const file of readdirSync(tarballs)) {
    const bytes = readFileSync(join(tarballs, file));
    const { names, manifest } = open(bytes);
    registry.set(manifest.name, { file, bytes, manifest });
    if (!manifest.name.startsWith('@stonekeep/')) continue;
    versions.add(manifest.version);
    const problems = [
      ...(JSON.stringify(manifest).includes('"workspace:')
        ? ['a dependency is still "workspace:", npm cannot install it']
        : []),
      ...['preinstall', 'install', 'postinstall']
        .filter((s) => manifest.scripts?.[s] !== undefined)
        .map((s) => `it runs a script on installation: ${s}`),
      ...names.filter((n) => /\.map$|(^|\/)(\.env|\.npmrc)|\/test\//.test(n)),
      ...(names.some((n) => n === 'package/LICENSE') ? [] : ['LICENSE is missing']),
    ];
    check(
      `${manifest.name}@${manifest.version}: contents`,
      problems.length === 0,
      problems.join('\n'),
    );
  }
  check(
    `one version in all ${OURS.length + ALSO_PUBLISHED.length} packages`,
    versions.size === 1,
    [...versions].join(', '),
  );
  const version = registry.get('@stonekeep/cli').manifest.version;

  // 2. Installation from the registry on this computer
  server = createServer((request, response) => {
    const path = decodeURIComponent(request.url.split('?')[0]).slice(1);
    const tgz = [...registry.values()].find((p) => path === `-/${p.file}`);
    if (tgz) return response.end(tgz.bytes);
    const found = registry.get(path);
    if (!found) {
      if (!path.startsWith('-/')) asked.add(path); // `-/` is npm's audit and ping
      response.statusCode = 404;
      return response.end('{}');
    }
    const { port } = server.address();
    const dist = {
      tarball: `http://127.0.0.1:${port}/-/${found.file}`,
      integrity: `sha512-${createHash('sha512').update(found.bytes).digest('base64')}`,
    };
    const v = found.manifest.version;
    response.setHeader('content-type', 'application/json');
    return response.end(
      JSON.stringify({
        name: path,
        'dist-tags': { latest: v },
        versions: { [v]: { ...found.manifest, dist } },
      }),
    );
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const npm = {
    npm_config_registry: `http://127.0.0.1:${server.address().port}/`,
    npm_config_cache: join(work, 'cache'),
    npm_config_userconfig: join(work, 'no-npmrc'),
    npm_config_audit: 'false',
    npm_config_fund: 'false',
    npm_config_update_notifier: 'false',
  };
  const app = join(work, 'app');
  mkdirSync(app);
  writeFileSync(
    join(app, 'package.json'),
    '{ "name": "app", "version": "1.0.0", "private": true }\n',
  );
  // The registry lives in this process, so npm must not block it.
  const install = await new Promise((done) => {
    const args = ['install', '--save-dev', `@stonekeep/cli@${version}`];
    const child = windows
      ? spawn(['npm', ...args.map((a) => `"${a}"`)].join(' '), {
          cwd: app,
          env: cleanEnv(npm),
          shell: true,
        })
      : spawn('npm', args, { cwd: app, env: cleanEnv(npm) });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (out += d));
    child.on('close', (code) => done({ code, out }));
  });
  check('npm installs it into an empty folder', install.code === 0, install.out);
  check('npm prints no warning', !/\bwarn\b/i.test(install.out), install.out);
  // npm 10 (with Node 22) also reads the pages of optional peers, without installing them; npm 11 does not
  const optional = new Set(
    OURS.flatMap((n) => {
      const { peerDependenciesMeta = {} } = JSON.parse(
        readFileSync(join(ROOT, 'packages', n, 'package.json'), 'utf8'),
      );
      return Object.keys(peerDependenciesMeta).filter((k) => peerDependenciesMeta[k].optional);
    }),
  );
  const unexpected = [...asked].filter((name) => !optional.has(name));
  check(
    'it asks for no package but its optional peers',
    unexpected.length === 0,
    unexpected.join(', '),
  );
  if (install.code === 0) {
    const modules = join(app, 'node_modules');
    const installed = walk(modules)
      .filter((f) => /^(@[^/]+\/)?[^/@][^/]*\/package\.json$/.test(f))
      .map((f) => f.replace('/package.json', ''));
    const expected = [...OURS.map((n) => `@stonekeep/${n}`), ...LIBRARIES].sort();
    check(
      `${expected.length} packages, no more`,
      JSON.stringify(installed.sort()) === JSON.stringify(expected),
      installed.join(', '),
    );
    const mb = walk(modules).reduce((sum, f) => sum + statSync(join(modules, f)).size, 0) / 1e6;
    check(`${mb.toFixed(1)} MB unpacked, at most ${MAX_MB}`, mb <= MAX_MB);

    // A project in TypeScript reads the declarations too (`skipLibCheck: false`). Those of the main entry
    // and of `/scan` may name only what this installation has, and `typescript`, which such a project has.
    const core = join(modules, '@stonekeep/core/dist');
    const seen = new Set();
    const foreign = new Set();
    const follow = (file) => {
      if (seen.has(file)) return;
      seen.add(file);
      const text = readFileSync(file, 'utf8');
      const named =
        /^(?:import|export)\b[^\n'"]*?\bfrom\s+['"]([^'"\n]+)['"];$|\bimport\(['"]([^'"\n]+)['"]\)/gm;
      for (const [, whole, inline] of text.matchAll(named)) {
        const name = whole ?? inline;
        if (name.startsWith('.')) follow(join(file, '..', name.replace(/\.js$/, '.d.ts')));
        else if (!isBuiltin(name))
          foreign.add(
            name
              .split('/')
              .slice(0, name[0] === '@' ? 2 : 1)
              .join('/'),
          );
      }
    };
    for (const entry of ['index.d.ts', 'scan-entry.d.ts']) follow(join(core, entry));
    const lacking = [...foreign].filter((n) => !LIBRARIES.includes(n) && n !== 'typescript');
    check(
      'the declarations of @stonekeep/core and /scan need no other package',
      lacking.length === 0,
      `they name types of: ${lacking.join(', ')}`,
    );

    // 3. The commands, as the installed program
    const bin = join(modules, '@stonekeep/cli/bin/stonekeep.js');
    const run = (...args) => {
      const r = spawnSync(process.execPath, [bin, ...args], {
        cwd: app,
        env: cleanEnv({}),
        encoding: 'utf8',
      });
      return {
        code: r.status,
        stdout: r.stdout,
        stderr: r.stderr,
        all: `kod ${r.status}\n${r.stdout}${r.stderr}`,
      };
    };
    mkdirSync(join(app, 'db'));
    mkdirSync(join(app, '.git'));
    mkdirSync(join(app, '.github'));
    const schema = join(app, 'db/001.sql');
    writeFileSync(schema, 'CREATE TABLE users (\n  id int,\n  email text\n);\n');
    const files = () => walk(app).filter((f) => !f.startsWith('node_modules/'));
    const before = files();

    let r = run('--version');
    check('--version', r.code === 0 && r.stdout.trim() === version, r.all);
    r = run('scan', '--dry-run');
    check('scan finds users.email', r.code === 0 && r.stdout.includes('users.email'), r.all);
    check('scan --dry-run writes nothing', files().join() === before.join(), files().join('\n'));

    r = run('init');
    const written = files();
    check(
      'init writes the map, the workflow and the list of its files',
      r.code === 0 &&
        ['stonekeep-datamap.json', 'stonekeep-files.json', '.github/workflows/stonekeep.yml'].every(
          (f) => written.includes(f),
        ),
      `${r.all}\n${written.join('\n')}`,
    );
    r = run('check');
    check('check passes when the map is complete', r.code === 0, r.all);
    writeFileSync(schema, 'CREATE TABLE users (\n  id int,\n  email text,\n  pesel char(11)\n);\n');
    r = run('check');
    check('check fails on a new field', r.code === 1 && r.all.includes('users.pesel'), r.all);

    r = run('odlacz');
    check(
      'odlacz without a terminal only shows',
      r.code === 0 && files().join() === written.join(),
      r.all,
    );
    r = run('odlacz', '--apply');
    check(
      'odlacz --apply leaves the project as it was',
      r.code === 0 && files().join() === before.join(),
      `${r.all}\n${files().join('\n')}`,
    );

    r = run('delete', '--subject', 'osoba-z-klucza', '--apply');
    const lines = r.stderr.trim().split('\n');
    check(
      'delete without pg: three lines, exit code 2, no stack, no subject key',
      r.code === 2 &&
        lines.length === 3 &&
        lines[0].includes('brakuje pakietów: pg') &&
        lines[1].startsWith('Dlaczego: ') &&
        lines[2].startsWith('Co zrobić: ') &&
        lines[2].includes('pg@') &&
        !r.all.includes('osoba-z-klucza'),
      r.all,
    );
  }
} catch (error) {
  check('the gate itself', false, error instanceof Error ? error.stack : error);
} finally {
  server?.close();
  rmSync(work, { recursive: true, force: true, maxRetries: 5 });
}
say(
  failed === 0
    ? '\nPASSED: these tarballs install and work. Nothing was published.'
    : `\nNOT PASSED: ${failed} check(s) failed. Do not publish.`,
);
process.exitCode = failed === 0 ? 0 : 1;
