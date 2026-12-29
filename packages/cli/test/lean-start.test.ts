/**
 * The first scan downloads and loads only what a scan needs. The rules are read from the manifests
 * and from the import graph of the sources, so a new dependency or import shows up here first.
 */
import { spawnSync } from 'node:child_process';
import * as nodeModule from 'node:module';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { MissingPackageError, loadOptional, missingPackage, otherVersion } from '@stonekeep/core';
import { afterAll, describe, expect, it } from 'vitest';
import { howToAdd } from '../src/missing-package.js';

const PACKAGES = fileURLToPath(new URL('../../', import.meta.url));
const BIN = join(PACKAGES, 'cli/bin/stonekeep.js');
const built = existsSync(join(PACKAGES, 'cli/dist/index.js'));
const temps: string[] = [];
afterAll(() => temps.forEach((t) => rmSync(t, { recursive: true, force: true })));

/** Downloaded only by people who use the command that needs it. */
const OPTIONAL = [
  '@anthropic-ai/sdk',
  '@faker-js/faker',
  'better-sqlite3',
  'mongodb',
  'mysql2',
  'pg',
];

interface Manifest {
  dependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  peerDependenciesMeta?: Record<string, { optional?: boolean }>;
  exports?: Record<string, { import: string } | string>;
  scripts?: Record<string, string>;
}
const manifest = (name: string): Manifest =>
  JSON.parse(readFileSync(join(PACKAGES, name, 'package.json'), 'utf8')) as Manifest;

describe('what the first run downloads', () => {
  it('is our four packages and three small libraries', () => {
    const seen = new Set<string>();
    const visit = (name: string): void => {
      for (const dep of Object.keys(manifest(name).dependencies ?? {})) {
        if (seen.has(dep)) continue;
        seen.add(dep);
        if (dep.startsWith('@stonekeep/')) visit(dep.slice('@stonekeep/'.length));
      }
    };
    visit('cli');
    expect([...seen].sort()).toEqual([
      '@stonekeep/ai',
      '@stonekeep/connectors',
      '@stonekeep/core',
      'fflate',
      'yaml',
      'zod',
    ]);
  });

  it('names the others as optional peers, so npm does not fetch them', () => {
    for (const [name, peers] of [
      ['core', ['@faker-js/faker', 'better-sqlite3', 'mysql2', 'pg']],
      ['ai', ['@anthropic-ai/sdk']],
    ] as const) {
      const m = manifest(name);
      for (const peer of peers) {
        expect(m.peerDependencies, name).toHaveProperty([peer]);
        expect(m.peerDependenciesMeta?.[peer]?.optional, peer).toBe(true);
      }
    }
  });

  // The driver of MongoDB is the user's own and is named in no manifest: a peer that the lockfile does not know
  // breaks `pnpm install --frozen-lockfile`, and a new entry of the lockfile needs the owner's yes.
  it('names the driver of MongoDB in no manifest and in no lockfile, so nothing fetches it', () => {
    for (const name of ['core', 'cli', 'connectors', 'mcp']) {
      const m = manifest(name) as Record<string, unknown>;
      for (const kind of [
        'dependencies',
        'devDependencies',
        'optionalDependencies',
        'peerDependencies',
        'peerDependenciesMeta',
      ])
        expect(Object.keys((m[kind] as object | undefined) ?? {}), `${name} ${kind}`).not.toContain(
          'mongodb',
        );
    }
    const lock = readFileSync(join(PACKAGES, '..', 'pnpm-lock.yaml'), 'utf8');
    expect(/^\s+'?mongodb'?[@:]/m.test(lock)).toBe(false);
  });

  it('keeps the MCP server whole: its tools use the database engine', () => {
    expect(Object.keys(manifest('mcp').dependencies ?? {})).toEqual(
      expect.arrayContaining(['pg', '@faker-js/faker']),
    );
  });
});

/** Files and packages a module loads before it runs: static imports only, `import type` left out. */
function staticGraph(entry: string): { files: string[]; packages: string[] } {
  const files = new Set<string>();
  const packages = new Set<string>();
  const visit = (file: string): void => {
    if (files.has(file)) return;
    files.add(file);
    const text = readFileSync(file, 'utf8');
    for (const m of text.matchAll(
      /^(?:import|export)\s+(?!type\b)(?:[^'";]*?\sfrom\s+)?'([^']+)';/gm,
    )) {
      const spec = m[1] ?? '';
      if (spec.startsWith('.')) visit(resolve(dirname(file), spec.replace(/\.js$/, '.ts')));
      else if (spec.startsWith('@stonekeep/')) {
        const [, name = '', ...sub] = spec.split('/');
        packages.add(`@stonekeep/${name}`);
        const target = manifest(name).exports?.[sub.length > 0 ? `./${sub.join('/')}` : '.'];
        if (typeof target !== 'object') throw new Error(`no export for ${spec}`);
        visit(
          join(PACKAGES, name, target.import.replace('./dist/', 'src/').replace(/\.js$/, '.ts')),
        );
      } else if (!spec.startsWith('node:')) packages.add(spec);
    }
  };
  visit(entry);
  return {
    files: [...files].map((f) => f.slice(PACKAGES.length).replace(/\\/g, '/')).sort(),
    packages: [...packages].sort(),
  };
}

describe('what a start loads', () => {
  it('scan, check and --help: the scanner, not the engine, connectors, reports or letters', () => {
    const { files, packages } = staticGraph(join(PACKAGES, 'cli/src/index.ts'));
    expect(packages).toEqual(['@stonekeep/core', 'yaml', 'zod']);
    expect(files.filter((f) => /^(connectors|ai)\//.test(f))).toEqual([]);
    expect(files.filter((f) => /\/(orders|shop|retention|recovery|consent)\//.test(f))).toEqual([]);
    expect(files.filter((f) => /\/engine\//.test(f))).toEqual([]);
    expect(files).not.toContain('core/src/index.ts');
    // 0.9.0 loaded 33 files of its own; a version before this test loaded 109.
    // 46 with parsers/marks.ts: the scanner tells with it whether a file too large to parse is a schema.
    // 54 with the readers of Laravel migrations, Doctrine and Drizzle (five files in parsers/) and the PHP
    // parser they share with the code analysis (flows/paths/php: ast, lexer, parser). A scan reads with them.
    // 59 with the readers of dbt, Mongoose and MongoDB validators, the JavaScript literals they share and the
    // SQL of other warehouses (parsers/{dbt,mongoose,mongo-validator,js-literal,sql-other}.ts). A scan reads with
    // them; the engine, SQLite and the MongoDB adapter stay out, as the lines above require.
    // of the code analysis itself nothing but its section of the settings
    // 60 with the reader of models and migrations in Python (parsers/python.ts and its marks) and the Python
    // parser it shares with the code analysis (flows/paths/py: ast, lexer, parser, models). The scanner is
    // synchronous, so it cannot load them only when a project has Python; the front end of the code
    // analysis (py-front.ts) is loaded only then, see below.
    // 65 on 27.12.2026, with both joined: 59 and the six files of the Python reader. The count itself, no room.
    expect(
      files.filter(
        (f) => /\/flows\//.test(f) && !/\/flows\/(?:config\.ts$|paths\/(?:php|py)\/)/.test(f),
      ),
    ).toEqual([]);
    expect(files.filter((f) => /\/mongo\//.test(f))).toEqual([]);
    expect(files.length).toBeLessThanOrEqual(65);
  });

  it('the code analysis loads the front end of Python only for a project that has Python', () => {
    const { files } = staticGraph(join(PACKAGES, 'core/src/flows/paths/analyse.ts'));
    expect(files).toContain('core/src/flows/paths/php-front.ts');
    // the parser itself is there, through the reader of schemas; the front end and what it knows of
    // frameworks is not
    expect(files.filter((f) => /\/py-front\.ts$|\/py\/project\.ts$/.test(f))).toEqual([]);
    const text = readFileSync(join(PACKAGES, 'core/src/flows/paths/analyse.ts'), 'utf8');
    expect(text).toMatch(/project\.py\.length > 0[\s\S]{0,200}await import\('\.\/py-front\.js'\)/);
  });

  it.each([
    ['core', 'src/index.ts'],
    ['core', 'src/scan-entry.ts'],
    ['core', 'src/consent/index.ts'],
    ['core', 'src/engine/config.ts'],
    ['core', 'src/retention/index.ts'],
    ['ai', 'src/index.ts'],
    ['connectors', 'src/index.ts'],
  ])('%s/%s can be imported without any optional package', (name, file) => {
    const { packages } = staticGraph(join(PACKAGES, name, file));
    expect(packages.filter((p) => OPTIONAL.some((o) => p === o || p.startsWith(`${o}/`)))).toEqual(
      [],
    );
  });
});

const notFound = (name: string, esm = true): Error =>
  Object.assign(
    new Error(
      esm
        ? `Cannot find package '${name}' imported from C:\\x\\core\\dist\\engine\\sql.js`
        : `Cannot find module '${name}'\nRequire stack:\n- C:\\x\\ledger.js`,
    ),
    { code: esm ? 'ERR_MODULE_NOT_FOUND' : 'MODULE_NOT_FOUND' },
  );

describe('a package that is not installed', () => {
  it('is recognised only when it is one of ours to ask for', () => {
    expect(missingPackage(notFound('pg'))).toBe('pg');
    expect(missingPackage(notFound('@faker-js/faker'))).toBe('@faker-js/faker');
    expect(missingPackage(notFound('better-sqlite3', false))).toBe('better-sqlite3');
    expect(missingPackage(notFound('left-pad'))).toBeUndefined();
    expect(missingPackage(new Error("Cannot find package 'pg' imported from x"))).toBeUndefined();
    expect(missingPackage('pg')).toBeUndefined();
  });

  it('names every package of the command at once, also when only one is missing', async () => {
    const error = await loadOptional(['pg', '@faker-js/faker'], () =>
      Promise.reject(notFound('@faker-js/faker')),
    ).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(MissingPackageError);
    expect((error as MissingPackageError).packages).toEqual(['pg', '@faker-js/faker']);
  });

  it('names the package that is missing, not the ones it was given, when another one is missing', async () => {
    // The engine for MySQL once loaded pg on the way, and a person was told to install mysql2, which was there.
    const error = await loadOptional(['mysql2', '@faker-js/faker'], () =>
      Promise.reject(notFound('pg')),
    ).catch((e: unknown) => e);
    expect((error as MissingPackageError).packages).toEqual(['pg']);
  });

  it('no file of the engine loads a database driver when it is imported', () => {
    const engine = join(PACKAGES, 'core/src/engine');
    const loads = readdirSync(engine)
      .filter((f) => f.endsWith('.ts'))
      .filter((f) =>
        /^import (?!type )[^;]*from '(?:pg|mysql2(?:\/promise)?)';/m.test(
          readFileSync(join(engine, f), 'utf8'),
        ),
      );
    expect(loads).toEqual([]);
  });

  it('leaves other errors as they are', async () => {
    const other = notFound('left-pad');
    await expect(loadOptional(['pg'], () => Promise.reject(other))).rejects.toBe(other);
    await expect(loadOptional(['pg'], () => Promise.resolve(7))).resolves.toBe(7);
  });

  it('notices another major version, which npm lets through for a package of a package', () => {
    expect(otherVersion('pg', () => '7.18.2')).toBe('pg 7.18.2');
    expect(otherVersion('@faker-js/faker', () => '11.0.0')).toBe('@faker-js/faker 11.0.0');
    expect(otherVersion('pg', () => '8.11.0')).toBeUndefined();
    expect(otherVersion('pg', () => undefined)).toBeUndefined();
    expect(
      otherVersion('pg', () => {
        throw notFound('pg', false);
      }),
    ).toBeUndefined();
    for (const name of ['pg', 'mysql2', '@faker-js/faker', 'better-sqlite3'] as const)
      expect(otherVersion(name), `${name} of this repository`).toBeUndefined();
    const text = howToAdd(
      new MissingPackageError(['pg', '@faker-js/faker'], { found: '@faker-js/faker 9.0.0' }),
      'mask',
      {
        program: '/p/node_modules/@stonekeep/cli/x.js',
        cwd: '/p',
        platform: 'linux',
        version: '1',
      },
    );
    expect(text).toContain('projekt ma @faker-js/faker 9.0.0');
    expect(text).toContain('npx -p @stonekeep/cli@1 -p pg@8 -p @faker-js/faker@10 stonekeep mask');
    expect(text).not.toContain('--save-dev');
  });

  const error = new MissingPackageError(['pg', '@faker-js/faker']);
  const at = (program: string, cwd = '/praca/sklep') =>
    howToAdd(error, 'delete', { program, cwd, platform: 'linux', version: '1.2.3' });

  it('says what, why and what to do, with a command that can be pasted', () => {
    const text = at('/praca/sklep/node_modules/@stonekeep/cli/dist/x.js');
    expect(text.split('\n')).toHaveLength(3);
    expect(text).toMatch(/^brakuje pakietów: pg, @faker-js\/faker\. Niczego nie zmieniono\./);
    expect(text).toContain('Dlaczego: ');
    expect(text).toContain('stonekeep delete');
    expect(text).toContain('Co zrobić: npm install --save-dev pg@8 @faker-js/faker@10');
  });

  it.each([
    [
      'npx',
      '/home/a/.npm/_npx/ab12/node_modules/@stonekeep/cli/dist/x.js',
      'npx -p @stonekeep/cli@1.2.3 -p pg@8 -p @faker-js/faker@10 stonekeep delete',
    ],
    [
      'pnpm',
      '/praca/sklep/node_modules/.pnpm/@stonekeep+cli@1/node_modules/@stonekeep/cli/dist/x.js',
      'pnpm add --save-dev pg@8 @faker-js/faker@10',
    ],
    [
      'a global installation',
      '/usr/lib/node_modules/@stonekeep/cli/dist/x.js',
      'npm install --global pg@8 @faker-js/faker@10',
    ],
  ])('fits the installation: %s', (_name, program, command) => {
    expect(at(program)).toContain(`Co zrobić: ${command}`);
  });

  it('uses npx.cmd on Windows, and a project in a parent folder is not a global installation', () => {
    const win = howToAdd(error, 'delete', {
      program: 'C:\\Users\\a\\npm-cache\\_npx\\ab\\node_modules\\@stonekeep\\cli\\dist\\x.js',
      cwd: 'C:\\praca',
      platform: 'win32',
      version: '1.2.3',
    });
    expect(win).toContain('npx.cmd -p @stonekeep/cli@1.2.3');
    expect(at('/praca/node_modules/@stonekeep/cli/dist/x.js')).toContain('--save-dev');
  });
});

describe.skipIf(!built)('the built program', () => {
  /** Runs with a module hook: the packages in `hidden` are not there. Returns the loaded packages. */
  function start(
    args: string[],
    { hidden = [] as string[], cwd = tmpdir(), node = '', env = {} } = {},
  ) {
    const dir = mkdtempSync(join(tmpdir(), 'stonekeep-start-'));
    temps.push(dir);
    const hook = join(dir, 'hook.mjs');
    writeFileSync(
      hook,
      `import { registerHooks } from 'node:module';
const hidden = ${JSON.stringify(hidden)};
if (${JSON.stringify(node)}) Object.defineProperty(process.versions, 'node', { value: ${JSON.stringify(node)} });
const seen = [];
registerHooks({
  resolve(s, c, next) {
    const name = s.startsWith('@') ? s.split('/').slice(0, 2).join('/') : s.split('/')[0];
    if (hidden.includes(name)) throw Object.assign(new Error("Cannot find package '" + name + "' imported from x"), { code: 'ERR_MODULE_NOT_FOUND' });
    return next(s, c);
  },
  load(u, c, next) { if (!u.startsWith('node:')) seen.push(u); return next(u, c); },
});
process.on('exit', () => process.stderr.write('\\nLOADED ' + JSON.stringify(seen)));
`,
    );
    const r = spawnSync(process.execPath, ['--import', pathToFileURL(hook).href, BIN, ...args], {
      encoding: 'utf8',
      cwd,
      env: { ...process.env, GITHUB_ACTIONS: '', npm_command: '', ...env },
    });
    const [stderr = '', loaded = '[]'] = r.stderr.split('\nLOADED ');
    return { code: r.status, stdout: r.stdout, stderr, loaded: JSON.parse(loaded) as string[] };
  }
  const hooks = 'registerHooks' in nodeModule;

  it.skipIf(!hooks)('scans without the optional packages', () => {
    const dir = mkdtempSync(join(tmpdir(), 'stonekeep-lean-'));
    temps.push(dir);
    writeFileSync(join(dir, '1.sql'), 'CREATE TABLE users (id int, email text);');
    const r = start(['scan', '--dry-run'], { cwd: dir, hidden: OPTIONAL });
    expect(r.stderr).toBe('');
    expect(r.code).toBe(0);
    expect(r.stdout).toContain('users.email');
  });

  it.skipIf(!hooks)('asks for the packages of an engine command and stops', () => {
    const r = start(['delete', '--subject', 'tajny-klucz', '--apply'], { hidden: OPTIONAL });
    expect(r.code).toBe(2);
    expect(r.stderr).toContain('brakuje pakietów: pg, @faker-js/faker');
    expect(r.stderr).not.toContain('tajny-klucz');
    expect(r.stderr).not.toMatch(/\bat .*\.js/);
  });

  it.skipIf(!hooks)(
    'asks for the driver of the database the config names, and only for that one',
    () => {
      const dir = mkdtempSync(join(tmpdir(), 'stonekeep-lean-'));
      temps.push(dir);
      writeFileSync(
        join(dir, 'stonekeep.connector.yaml'),
        'version: 1\nconnector: mysql\nsubject: { table: klienci, key: id }\n',
      );
      const env = { STONEKEEP_DATABASE_URL: 'mysql://u:p@127.0.0.1:1/sklep' };
      const missing = start(['discover'], {
        cwd: dir,
        hidden: ['mysql2', '@faker-js/faker'],
        env,
      });
      expect(missing.code).toBe(2);
      expect(missing.stderr).toContain('brakuje pakietów: mysql2, @faker-js/faker');
      expect(missing.stderr).toContain('mysql2@3');
      const other = start(['discover'], { cwd: dir, hidden: ['pg'], env });
      expect(other.stderr).not.toContain('brakuje');
      expect(other.stderr).toContain('ECONNREFUSED');
    },
  );

  it.skipIf(!hooks)('asks for the SDK before it says that it sends anything', () => {
    const r = start(['setup'], { hidden: OPTIONAL });
    expect(r.code).toBe(2);
    expect(r.stderr).toContain('brakuje pakietu: @anthropic-ai/sdk');
    expect(r.stderr).not.toContain('Sending');
  });

  it.each(['12.22.0', '16.20.2', '18.19.0', '20.18.3', '21.7.3', '22.12.0'])(
    'Node %s: one Polish sentence, and nothing of ours is loaded',
    (node) => {
      if (!hooks) return;
      const r = start(['scan'], { node });
      expect(r.code).toBe(2);
      expect(r.stdout).toBe('');
      expect(r.stderr.trim().split('\n')).toHaveLength(1);
      expect(r.stderr).toContain('Stonekeep potrzebuje Node.js');
      expect(r.stderr).toContain(node);
      expect(r.loaded.map((u) => u.replace(/.*\//, ''))).toEqual(['stonekeep.js']);
    },
  );

  it.each(['20.19.0', '22.13.0', '23.1.0', '24.0.0', '100.0.0'])('Node %s starts', (node) => {
    if (!hooks) return;
    expect(start(['--version'], { node }).code).toBe(0);
  });
});
