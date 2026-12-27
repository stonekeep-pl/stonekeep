/**
 * The promise that stays true with the connection to the panel: the network is reached from ONE file of
 * `@stonekeep/cli` and `@stonekeep/core`, and the commands that never talked to anybody still open no
 * connection, also in a project that is connected and with the secret of a CI in the environment.
 *
 * The first half reads the sources with the compiler of TypeScript and names calls the way the network list
 * of core does (`core/src/changes/network.ts`): the global functions and classes, the modules of Node.js
 * that open a connection, and the HTTP libraries.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { main, type Io } from '../src/index.js';
import { CI_VARIABLE } from '../src/panel-profil.js';
import { startFakePanel, type FakePanel } from './support/panel-atrapa.js';

const PACKAGES = fileURLToPath(new URL('../../', import.meta.url));
const THE_ONE = 'cli/src/panel-lacze.ts';

/** As in core's list: these modules also listen, so only what opens a connection counts. */
const NODE_MODULES: Readonly<Record<string, readonly string[]>> = {
  http: ['request', 'get'],
  https: ['request', 'get'],
  http2: ['connect'],
  net: ['connect', 'createConnection', 'Socket'],
  tls: ['connect', 'TLSSocket'],
  dgram: ['createSocket'],
};
const HTTP_LIBRARIES = new Set(
  'axios got ky node-fetch cross-fetch isomorphic-fetch whatwg-fetch undici superagent needle request request-promise phin wretch ofetch redaxios bent ws socket.io-client graphql-request @apollo/client'.split(
    ' ',
  ),
);
const GLOBAL_FUNCTIONS = new Set(['fetch', 'importScripts']);
const GLOBAL_CLASSES = new Set(['XMLHttpRequest', 'WebSocket', 'EventSource', 'WebTransport']);

const sourcesOf = (folder: string): string[] =>
  readdirSync(folder, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? sourcesOf(join(folder, entry.name))
      : /\.tsx?$/.test(entry.name)
        ? [join(folder, entry.name)]
        : [],
  );

/** Every place of one file that reaches the network, or could: `what` at a line. */
function reaches(path: string, text: string): string[] {
  const file = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
  const found: string[] = [];
  const at = (node: ts.Node, what: string): void => {
    found.push(`${what} (line ${file.getLineAndCharacterOfPosition(node.getStart()).line + 1})`);
  };
  /** Names bound to a whole module of Node.js: `import http from`, `import * as net from`. */
  const whole = new Map<string, string>();
  const moduleOf = (name: string): string => name.replace(/^node:/, '');
  const typeOnly = (clause: ts.ImportClause): boolean =>
    clause.phaseModifier === ts.SyntaxKind.TypeKeyword;
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const name = moduleOf(node.moduleSpecifier.text);
      const clause = node.importClause;
      if (HTTP_LIBRARIES.has(name) && (clause === undefined || !typeOnly(clause)))
        at(node, `import of ${name}`);
      const opening = NODE_MODULES[name];
      if (opening !== undefined && clause !== undefined && !typeOnly(clause)) {
        if (clause.name) whole.set(clause.name.text, name);
        const bound = clause.namedBindings;
        if (bound && ts.isNamespaceImport(bound)) whole.set(bound.name.text, name);
        if (bound && ts.isNamedImports(bound))
          for (const element of bound.elements)
            if (
              !element.isTypeOnly &&
              opening.includes((element.propertyName ?? element.name).text)
            )
              at(element, `${name}.${(element.propertyName ?? element.name).text}`);
      }
    }
    // import('node:https'), require('undici')
    if (
      ts.isCallExpression(node) &&
      (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(node.expression) && node.expression.text === 'require'))
    ) {
      const [first] = node.arguments;
      if (first === undefined || !ts.isStringLiteralLike(first)) {
        if (node.expression.kind !== ts.SyntaxKind.ImportKeyword) return;
      } else {
        const name = moduleOf(first.text);
        if (NODE_MODULES[name] !== undefined || HTTP_LIBRARIES.has(name))
          at(node, `import("${name}")`);
      }
    }
    if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression)) {
      const name = whole.get(node.expression.text);
      if (name !== undefined && NODE_MODULES[name]?.includes(node.name.text))
        at(node, `${name}.${node.name.text}`);
    }
    if (ts.isCallExpression(node)) {
      const called = node.expression;
      if (ts.isIdentifier(called) && GLOBAL_FUNCTIONS.has(called.text)) at(node, called.text);
      if (
        ts.isPropertyAccessExpression(called) &&
        GLOBAL_FUNCTIONS.has(called.name.text) &&
        ts.isIdentifier(called.expression) &&
        ['globalThis', 'window', 'self', 'global'].includes(called.expression.text)
      )
        at(node, called.name.text);
    }
    if (ts.isNewExpression(node) && ts.isIdentifier(node.expression))
      if (GLOBAL_CLASSES.has(node.expression.text)) at(node, `new ${node.expression.text}`);
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

describe('the network is reached from one file', () => {
  const files = [
    ...sourcesOf(join(PACKAGES, 'cli', 'src')),
    ...sourcesOf(join(PACKAGES, 'core', 'src')),
  ];
  const name = (path: string): string => path.slice(PACKAGES.length).split('\\').join('/');

  it('the check itself sees a call when there is one', () => {
    const text = `
      import https from 'node:https';
      import { connect as open, isIP } from 'node:net';
      import type { Socket } from 'node:net';
      import axios from 'axios';
      https.request('https://example.test');
      await fetch('https://example.test');
      globalThis.fetch('x');
      new WebSocket('wss://example.test');
      const tls = await import('node:tls');
      // fetch('in a comment')
      const words = "fetch('in a text')";
      isIP('127.0.0.1'); ({ fetch: 1 }).fetch;
    `;
    expect(reaches('x.ts', text).map((r) => r.replace(/ \(line \d+\)/, ''))).toEqual([
      'net.connect',
      'import of axios',
      'https.request',
      'fetch',
      'fetch',
      'new WebSocket',
      'import("tls")',
    ]);
  });

  it('only panel-lacze.ts opens a connection', () => {
    expect(files.length).toBeGreaterThan(300);
    const found = Object.fromEntries(
      files
        .map((path) => [name(path), reaches(path, readFileSync(path, 'utf8'))] as const)
        .filter(([, list]) => list.length > 0),
    );
    expect(Object.keys(found)).toEqual([THE_ONE]);
    expect(found[THE_ONE]?.map((r) => r.replace(/ \(line \d+\)/, ''))).toEqual([
      'http.request',
      'https.request',
    ]);
  });

  it('and only the commands of the connection load that file, each time when they run', () => {
    const importers = files.filter((path) =>
      /panel-lacze(?:\.js)?['"]/.test(readFileSync(path, 'utf8')),
    );
    expect(importers.map(name)).toEqual(['cli/src/panel-polaczenie.ts']);
    const commands = readFileSync(join(PACKAGES, 'cli', 'src', 'panel-polaczenie.ts'), 'utf8');
    // a type or a value at the top of the file would load the module with every `panel` command
    expect(commands.match(/^import .*panel-lacze.*$/gm)).toBeNull();
    expect(commands).toContain("import('./panel-lacze.js')");
    const whoLoads = files.filter((path) =>
      /panel-polaczenie(?:\.js)?['"]/.test(readFileSync(path, 'utf8')),
    );
    expect(whoLoads.map(name)).toEqual(['cli/src/panel-command.ts']);
    expect(readFileSync(join(PACKAGES, 'cli', 'src', 'panel-command.ts'), 'utf8')).not.toMatch(
      /^import .*panel-polaczenie.*$/m,
    );
  });
});

describe('commands that talk to nobody', () => {
  let work: string;
  let dir: string;
  let profile: string;
  let panel: FakePanel;
  const put = (path: string, text: string): void => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  };
  const git = (...args: string[]): void => {
    execFileSync(
      'git',
      [
        '-c',
        'user.name=T',
        '-c',
        'user.email=t@example.test',
        '-c',
        'commit.gpgsign=false',
        ...args,
      ],
      { cwd: dir, stdio: 'pipe' },
    );
  };
  async function run(argv: string[], answers?: string[], more: Record<string, string> = {}) {
    let out = '';
    let err = '';
    const left = [...(answers ?? [])];
    const io: Io = {
      stdout: (t) => (out += t),
      stderr: (t) => (err += t),
      cwd: dir,
      env: { APPDATA: profile, XDG_CONFIG_HOME: profile, HOME: profile, ...more },
      ...(answers ? { ask: () => Promise.resolve(left.shift() ?? '') } : {}),
    };
    return { code: await main(argv, io), out, err };
  }

  beforeEach(async () => {
    work = mkdtempSync(join(tmpdir(), 'stonekeep-cisza-'));
    dir = join(work, 'projekt');
    profile = join(work, 'profil');
    mkdirSync(dir);
    put('stonekeep.config.json', '{ "project": "sklep-wisla" }\n');
    put('schema.sql', 'CREATE TABLE users (id INT PRIMARY KEY, email TEXT);\n');
    git('init', '-q', '-b', 'main');
    git('add', '-A');
    git('commit', '-q', '-m', 'start');
    panel = await startFakePanel();
    panel.codes.add('0123456789ABCDEFGHJK');
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await panel.close();
    rmSync(work, { recursive: true, force: true, maxRetries: 3 });
  });

  it('scan, check, pr, statystyki and panel plik open no socket in a connected project', async () => {
    // connected by a person, and with the secret of a CI in the environment as well
    const forCi = await run(
      ['panel', 'polacz', panel.url, '0123456789ABCDEFGHJK', '--dla-ci'],
      ['', 't'],
    );
    const secret = /^skp1_\S+$/m.exec(forCi.out)?.[0] ?? '';
    expect(secret).not.toBe('');
    panel.codes.add('0123456789ABCDEFGHJK');
    expect(
      (await run(['panel', 'polacz', panel.url, '0123456789ABCDEFGHJK'], ['', 't'])).code,
    ).toBe(0);
    const before = panel.seen.length;
    expect(before).toBe(2);

    const opened: string[] = [];
    // eslint-disable-next-line @typescript-eslint/unbound-method -- called with `this` below
    const connect = net.Socket.prototype.connect;
    vi.spyOn(net.Socket.prototype, 'connect').mockImplementation(function (
      this: net.Socket,
      ...args: unknown[]
    ) {
      opened.push(JSON.stringify(args[0]));
      return (connect as (...a: unknown[]) => net.Socket).apply(this, args);
    });
    const env = { [CI_VARIABLE]: secret };

    const scan = await run(['scan'], undefined, env);
    expect(scan.err).not.toContain('error');
    expect(scan.code).toBe(0);
    git('add', '-A');
    git('commit', '-q', '-m', 'mapa');
    put('schema.sql', 'CREATE TABLE users (id INT PRIMARY KEY, email TEXT, phone TEXT);\n');
    expect([0, 1]).toContain((await run(['check'], undefined, env)).code);
    const pr = await run(['pr', '--base', 'HEAD'], undefined, env);
    expect([0, 1]).toContain(pr.code);
    const stats = await run(['statystyki', '--json'], undefined, env);
    expect(stats.code).toBe(0);
    expect(JSON.parse(stats.out)).toMatchObject({ kind: 'stonekeep-statistics' });
    const page = await run(['statystyki'], undefined, env);
    expect(page.out).toContain('Niczego nie wysłano');
    for (const f of (
      JSON.parse(
        readFileSync(fileURLToPath(new URL('./most/wydanie.json', import.meta.url)), 'utf8'),
      ) as { files: { path: string; text: string }[] }
    ).files)
      if (!f.path.startsWith('podpis-')) put(`wydanie/${f.path}`, f.text);
    const file = await run(
      [
        ...['panel', 'plik', '--typ', 'wydanie', '--project', 'sklep-wisla'],
        ...['--folder', 'wydanie', '--technical', 'wydanie', '-o', 'do-panelu.json'],
      ],
      undefined,
      env,
    );
    expect(file.err).not.toContain('error');
    expect(file.code).toBe(0);
    expect(file.out).toContain('Niczego nie wysłano');
    expect((await run(['panel', '--help'], undefined, env)).code).toBe(0);
    expect((await run(['panel', 'automat', '--cron'], undefined, env)).code).toBe(0);

    expect(opened).toEqual([]);
    expect(panel.seen).toHaveLength(before);
    // the spy does see a connection when a command of the connection makes one
    expect((await run(['panel', 'stan'], undefined, env)).code).toBe(0);
    expect(opened).toHaveLength(1);
    expect(panel.seen).toHaveLength(before + 1);
  }, 120_000);
});
