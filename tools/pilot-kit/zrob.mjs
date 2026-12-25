/**
 * Makes the pilot kit: one ZIP with which somebody installs and tries Stonekeep without npm and without
 * the internet.
 *
 *   node tools/pilot-kit/zrob.mjs --key <private key> --out <folder> [--passphrase-env <NAME>]
 *       [--no-build]   take the `dist` folders as they are
 *       [--draft]      also from a checkout with changes that are not committed; the name says so
 *
 * The packages are those of `pnpm gate`, with every library they need at run time. The key is read from
 * the path and is never made, copied or printed. From one commit the ZIP is the same, byte for byte:
 * every date in it is the date of the commit. Publishes nothing and writes only into <folder>.
 */
import { Buffer } from 'node:buffer';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { gunzipSync } from 'node:zlib';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const HERE = join(ROOT, 'tools/pilot-kit');
const OURS = ['core', 'connectors', 'ai', 'cli'];
/**
 * Optional for the packages and needed by a command of the pilot: `pr` and `flows` read TypeScript, the
 * database commands need pg and faker. Left out on purpose: better-sqlite3 is compiled for one system,
 * @anthropic-ai/sdk sends data out. The instruction says so.
 */
const OPTIONAL = ['typescript', 'pg', '@faker-js/faker'];
/**
 * In the kit as soon as the core names it among its optional packages, with all that it needs: the
 * library for MySQL and MariaDB, where WooCommerce and PrestaShop keep their data. The lockfile says
 * which version; until the core knows these databases the kit is made without it.
 */
const WHEN_DECLARED = ['mysql2'];
/** The release that the kit is a trial of. The repository keeps its own number until then. */
const NEXT = '0.10.0';
const NATIVE = /\.(?:node|so|dylib|dll)$|(?:^|\/)binding\.gyp$/;
const windows = process.platform === 'win32';

const say = (text) => process.stdout.write(`${text}\n`);
const sha256 = (data) => createHash('sha256').update(data).digest('hex');
const inCore = createRequire(join(ROOT, 'packages/core/package.json'));
// the DOS date of a ZIP has no zone, so the same local date gives the same bytes everywhere
const { gzipSync, zipSync } = inCore('fflate');
const FIXED = new Date(2000, 0, 1);
const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

function run(name, args, cwd = ROOT) {
  const r =
    windows && name === 'pnpm'
      ? spawnSync([name, ...args.map((a) => `"${a}"`)].join(' '), {
          cwd,
          shell: true,
          encoding: 'utf8',
        })
      : spawnSync(name, args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0)
    throw new Error(`${name} ${args.join(' ')} failed:\n${r.stdout ?? ''}${r.stderr ?? ''}`);
  return r.stdout.trim();
}

/** Files of a folder without nested packages, as `name -> bytes`. */
function filesOf(dir) {
  const out = new Map();
  const walk = (folder) => {
    for (const e of readdirSync(folder, { withFileTypes: true })) {
      if (e.name === 'node_modules') continue;
      const path = join(folder, e.name);
      if (e.isDirectory()) walk(path);
      else if (e.isFile()) out.set(relative(dir, path).replaceAll('\\', '/'), readFileSync(path));
    }
  };
  walk(dir);
  return out;
}
/** Files of a tarball that `pnpm pack` made. */
function filesOfTarball(bytes) {
  const tar = gunzipSync(bytes);
  const text = (from, length) => tar.toString('utf8', from, from + length).replace(/\0.*/s, '');
  const out = new Map();
  for (let at = 0; at + 512 <= tar.length && tar[at] !== 0;) {
    const size = Number.parseInt(text(at + 124, 12), 8);
    const prefix = text(at + 345, 155);
    const name = `${prefix === '' ? '' : `${prefix}/`}${text(at, 100)}`.replace(/^package\//, '');
    out.set(name, Buffer.from(tar.subarray(at + 512, at + 512 + size)));
    at += 512 + Math.ceil(size / 512) * 512;
  }
  return out;
}
/** The same tarball for the same files: sorted, no dates, no owner. */
function tarball(files) {
  const blocks = [];
  for (const [file, body] of [...files].sort(([a], [b]) => compare(a, b))) {
    const name = `package/${file}`;
    const cut = Buffer.byteLength(name) <= 100 ? -1 : name.indexOf('/', name.length - 101);
    if (
      Buffer.byteLength(name.slice(cut + 1)) > 100 ||
      Buffer.byteLength(name.slice(0, Math.max(cut, 0))) > 155
    )
      throw new Error(`the path is too long for a tarball: ${name}`);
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
  return Buffer.from(
    gzipSync(Buffer.concat([...blocks, Buffer.alloc(1024)]), { level: 9, mtime: 0 }),
  );
}

/** The folder of an installed package, as the package that needs it finds it. */
function folderOf(name, from) {
  let dir = from;
  for (;;) {
    const found = join(dir, 'node_modules', ...name.split('/'));
    if (existsSync(join(found, 'package.json'))) return realpathSync(found);
    if (dirname(dir) === dir)
      throw new Error(`${name} is not installed: run \`pnpm install\` first`);
    dir = dirname(dir);
  }
}

/** A text in a packed file that has to be there once: otherwise the switch would be silently lost. */
function rewrite(files, path, from, to) {
  const parts = files.get(path)?.toString('utf8').split(from) ?? [];
  if (parts.length !== 2)
    throw new Error(`${path} does not hold "${from}" once, so the kit cannot be marked`);
  files.set(path, Buffer.from(parts.join(to)));
}

/**
 * Our packages get the version of the kit, so that no program with other code calls itself by the number
 * on npm, and the switch that keeps the kit from changing a database.
 */
function mark(manifest, files, version) {
  if (manifest.name === '@stonekeep/core') {
    rewrite(files, 'dist/version.js', `VERSION = '${manifest.version}'`, `VERSION = '${version}'`);
    rewrite(files, 'dist/version.js', 'PILOT = false', 'PILOT = true');
    rewrite(
      files,
      'dist/version.d.ts',
      `VERSION = "${manifest.version}"`,
      `VERSION = "${version}"`,
    );
  }
  manifest.version = version;
  for (const name of Object.keys(manifest.dependencies ?? {}))
    if (name.startsWith('@stonekeep/')) manifest.dependencies[name] = version;
}

function collect(work, version) {
  const packages = new Map();
  const queue = [];
  for (const name of OURS) {
    run('pnpm', ['pack', '--pack-destination', work], join(ROOT, 'packages', name));
    const file = readdirSync(work).find((f) => f.startsWith(`stonekeep-${name}-`));
    const files = filesOfTarball(readFileSync(join(work, file)));
    const manifest = JSON.parse(files.get('package.json'));
    mark(manifest, files, version);
    // pnpm writes the packages of the workspace in the order in which it happens to resolve them
    const inOrder = Object.entries(manifest.dependencies ?? {}).sort(([a], [b]) => compare(a, b));
    manifest.dependencies = Object.fromEntries(inOrder);
    files.set('package.json', Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`));
    packages.set(manifest.name, { manifest, files });
    queue.push([Object.keys(manifest.dependencies ?? {}), join(ROOT, 'packages', name)]);
  }
  const core = JSON.parse(readFileSync(join(ROOT, 'packages/core/package.json'), 'utf8'));
  const declared = WHEN_DECLARED.filter((name) => name in (core.peerDependencies ?? {}));
  queue.push([[...OPTIONAL, ...declared], join(ROOT, 'packages/core')]);
  for (const [names, from] of queue)
    for (const name of names) {
      if (name.startsWith('@stonekeep/')) continue;
      const dir = folderOf(name, from);
      const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
      const known = packages.get(name);
      if (known) {
        // all packages lie side by side in the kit, so there is room for one version of each
        if (known.manifest.version !== manifest.version)
          throw new Error(
            `two versions of ${name}: ${known.manifest.version} and ${manifest.version}`,
          );
        continue;
      }
      packages.set(name, { manifest, files: filesOf(dir) });
      queue.push([Object.keys(manifest.dependencies ?? {}), dir]);
    }
  for (const [name, { manifest, files }] of packages) {
    const native = [...files.keys()].find((f) => NATIVE.test(f));
    const script = ['preinstall', 'install', 'postinstall'].find((s) => manifest.scripts?.[s]);
    const why = native ?? script ?? manifest.os ?? manifest.cpu;
    if (why !== undefined)
      throw new Error(
        `${name} is made for one system or runs a script on installation (${why}). The kit serves every system, so it cannot hold it.`,
      );
  }
  return new Map([...packages].sort(([a], [b]) => compare(a, b)));
}

function licences(packages) {
  const rows = [];
  const texts = [];
  for (const [name, { manifest, files }] of packages) {
    const found = [...files.keys()]
      .filter((f) => /^(?:licen[cs]e|copying|notice|thirdpartynotice)[^/]*$/i.test(f))
      .sort();
    if (typeof manifest.license !== 'string') throw new Error(`${name} does not say its licence`);
    const where =
      typeof manifest.repository === 'string'
        ? manifest.repository
        : (manifest.repository?.url ?? '');
    rows.push(
      `| ${name} | ${manifest.version} | ${manifest.license} | ${found.join(', ') || 'brak pliku, licencja według package.json'} | ${where.replace(/^git\+/, '')} |`,
    );
    for (const f of found)
      texts.push(
        `## ${name} ${manifest.version}: ${f}\n\n\`\`\`text\n${files.get(f).toString('utf8').replaceAll('\r\n', '\n').replaceAll('```', "'''").trim()}\n\`\`\`\n`,
      );
  }
  return `# Licencje\n\nStonekeep (pakiety \`@stonekeep/…\`) ma licencję Apache-2.0. Pozostałe pakiety to biblioteki innych autorów, dołączone bez zmian.\n\n| Pakiet | Wersja | Licencja | Plik z tekstem | Źródło |\n| --- | --- | --- | --- | --- |\n${rows.join('\n')}\n\n${texts.join('\n')}`;
}

/** The installer with the code of the signature in it. esbuild comes with vitest, as for podglad.html. */
async function installer() {
  const vitest = createRequire(
    createRequire(join(ROOT, 'package.json')).resolve('vitest/package.json'),
  );
  const esbuild = createRequire(vitest.resolve('vite/package.json'))('esbuild');
  const r = await esbuild.build({
    entryPoints: [join(HERE, 'instaluj.src.mjs')],
    absWorkingDir: ROOT,
    bundle: true,
    platform: 'node',
    target: 'node20',
    format: 'esm',
    write: false,
    legalComments: 'none',
    logLevel: 'error',
  });
  return Buffer.from(r.outputFiles[0].contents);
}

async function main() {
  const { values } = parseArgs({
    options: {
      key: { type: 'string' },
      out: { type: 'string' },
      'passphrase-env': { type: 'string' },
      'no-build': { type: 'boolean', default: false },
      draft: { type: 'boolean', default: false },
    },
  });
  if (!values.key || !values.out)
    throw new Error(
      'usage: node tools/pilot-kit/zrob.mjs --key <private key> --out <folder> [--passphrase-env <NAME>] [--no-build] [--draft]',
    );
  if (!existsSync(values.key))
    throw new Error('the key file does not exist; `stonekeep report keygen` makes one');
  const commit = run('git', ['rev-parse', 'HEAD']);
  const changed = run('git', ['status', '--porcelain']) !== '';
  if (changed && !values.draft)
    throw new Error(
      'there are changes that are not committed, so the kit would not be the named commit. Commit them, or use --draft',
    );

  if (!values['no-build']) {
    // a file that the sources no longer have would stay in dist
    for (const name of OURS)
      rmSync(join(ROOT, 'packages', name, 'dist'), { recursive: true, force: true });
    run('pnpm', [...OURS.map((n) => `--filter=@stonekeep/${n}`), 'run', 'build']);
  }
  const { parsePrivateKey, formatFingerprint, signFolder, describeFolder } = await import(
    new URL('../../packages/core/dist/signing/index.js', import.meta.url)
  );
  const pass =
    values['passphrase-env'] === undefined ? undefined : process.env[values['passphrase-env']];
  const privateKey = parsePrivateKey(readFileSync(values.key, 'utf8'), pass);

  const out = resolve(values.out);
  const work = mkdtempSync(join(tmpdir(), 'stonekeep-zestaw-'));
  try {
    const packs = join(work, 'pack');
    mkdirSync(packs);
    const version = `${NEXT}-pilot.g${commit.slice(0, 7)}${changed ? '.roboczy' : ''}`;
    const packages = collect(packs, version);
    const when = new Date(run('git', ['show', '-s', '--format=%cI', 'HEAD']));
    const date = when.toISOString().slice(0, 10);
    const name = `stonekeep-zestaw-${version}`;
    const kit = join(work, name);
    const write = (path, body) => {
      const file = join(kit, ...path.split('/'));
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, body);
    };
    const list = [];
    for (const [pkg, { manifest, files }] of packages) {
      const file = `${pkg.replace(/^@/, '').replaceAll('/', '-')}-${manifest.version}.tgz`;
      write(`paczki/${file}`, tarball(files));
      list.push({ name: pkg, version: manifest.version, licence: manifest.license, file });
    }
    write(
      'zestaw.json',
      `${JSON.stringify({ format: 1, version, commit, date, changed, packages: list }, null, 1)}\n`,
    );
    write('instaluj.mjs', await installer());
    write('LICENCJE.md', licences(packages));
    write('LICENSE', readFileSync(join(ROOT, 'LICENSE')));
    const facts = {
      version,
      commit: commit.slice(0, 7) + (changed ? ' ze zmianami roboczymi' : ''),
      date,
      name,
      count: String(list.length),
      engines: packages.has('mysql2')
        ? 'PostgreSQL, MySQL albo MariaDB'
        : 'PostgreSQL. Baz MySQL i MariaDB, na których działają WooCommerce i PrestaShop, ta wersja jeszcze nie obsługuje',
    };
    write(
      'INSTRUKCJA.md',
      readFileSync(join(HERE, 'instrukcja.md'), 'utf8').replace(/\{\{(\w+)\}\}/g, (_, k) => {
        if (!(k in facts))
          throw new Error(`instrukcja.md asks for {{${k}}}, which nobody fills in`);
        return facts[k];
      }),
    );
    for (const f of readdirSync(join(HERE, 'ci')))
      write(`ci/${f}`, readFileSync(join(HERE, 'ci', f)));
    // the version of the action on GitHub does not know the input `cli` yet
    write('ci/action.yml', readFileSync(join(ROOT, 'action.yml')));
    write(
      'SUMY.txt',
      describeFolder(kit)
        .map((f) => `${f.sha256}  ${f.path}\n`)
        .join(''),
    );
    const signed = signFolder(kit, {
      privateKey,
      meta: {
        toolVersion: version,
        project: `Stonekeep ${version}, zestaw pilotażowy`,
        createdAt: when,
        revisions: { head: commit },
      },
    });

    const content = {};
    for (const [path, body] of [...filesOf(kit)].sort(([a], [b]) => compare(a, b)))
      content[`${name}/${path}`] = [body, { level: path.endsWith('.tgz') ? 0 : 9, mtime: FIXED }];
    const zip = Buffer.from(zipSync(content, { mtime: FIXED }));
    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, `${name}.zip`), zip);
    writeFileSync(join(out, `${name}.zip.sha256`), `${sha256(zip)}  ${name}.zip\n`);
    say(
      `Zestaw: ${join(out, `${name}.zip`)} (${(zip.length / 1e6).toFixed(1)} MB, liczba paczek: ${list.length})`,
    );
    say(`SHA-256: ${sha256(zip)}`);
    say(`Odcisk klucza: ${formatFingerprint(signed.fingerprint)}`);
    say('Sumę i odcisk przekaż odbiorcy inną drogą niż sam zestaw. Niczego nie opublikowano.');
  } finally {
    rmSync(work, { recursive: true, force: true, maxRetries: 5 });
  }
}

try {
  await main();
} catch (error) {
  process.stderr.write(`error: ${error.message}\n`);
  process.exitCode = 1;
}
