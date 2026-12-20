import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import ts from 'typescript';
import { afterAll, describe, expect, it } from 'vitest';
import { resolveConfig } from '../src/config.js';
import { analyseFlows, analyseFlowsWith } from '../src/flows/analyse.js';
import { flowsConfigSchema } from '../src/flows/config.js';
import { renderFlowsMarkdown } from '../src/flows/render.js';
import { flowsToSarif } from '../src/flows/sarif.js';
import { loadTypeScript, type FileContext, type TraceUnit } from '../src/flows/internal.js';
import { isFunctionWithBody, walk } from '../src/flows/scopes.js';
import { buildModelIndex, createFileContext, resolveModule } from '../src/flows/sources.js';
import type { DataMap, DataMapField, SourceKind } from '../src/types.js';

const field = (
  entity: string,
  name: string,
  source: SourceKind = 'sql',
  file = 'schema.sql',
): DataMapField => ({
  id: `${entity}.${name}`,
  entity,
  field: name,
  category: 'contact',
  rule: 'test',
  confidence: 1,
  source,
  location: { file, line: 1 },
});
const mapOf = (...fields: DataMapField[]): DataMap => ({ version: 1, fields });

const SQL_MAP = mapOf(
  field('users', 'email'),
  field('users', 'first_name'),
  field('users', 'home_phone'),
  field('users', 'homePhone'),
);
const CLASS_MAP = mapOf(
  field('User', 'email', 'typeorm', 'src/user.entity.ts'),
  field('User', 'firstName', 'typeorm', 'src/user.entity.ts'),
);

interface Project {
  map?: DataMap;
  models?: Record<string, string>;
  modelModules?: Record<string, string[]>;
  /** Path of the analysed file; the others are only there to be imported. */
  file?: string;
  others?: Record<string, string>;
}

function contextOf(code: string, project: Project = {}): FileContext {
  const file = project.file ?? 'src/app.ts';
  const config = flowsConfigSchema.parse({
    models: project.models ?? { User: 'users' },
    modelModules: project.modelModules ?? {},
  });
  const parse = (name: string, text: string): ts.SourceFile =>
    ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true);
  const others = project.others ?? {};
  return createFileContext({
    ts,
    file,
    sourceFile: parse(file, code),
    config,
    models: buildModelIndex(project.map ?? SQL_MAP, config),
    project: {
      paths: new Set([file, ...Object.keys(others)]),
      parse: (path) => (others[path] === undefined ? undefined : parse(path, others[path])),
    },
    tick: () => undefined,
  });
}

/** What each `probe(x)` in the code is: `users`, `users[]`, a field id, or `-`. */
function probes(code: string, project: Project = {}): string[] {
  const ctx = contextOf(code, project);
  const out: string[] = [];
  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === 'probe'
    ) {
      const [argument] = node.arguments;
      if (argument) out.push(describeExpression(ctx, argument));
    }
    ts.forEachChild(node, visit);
  };
  visit(ctx.sourceFile);
  return out;
}

function describeExpression(ctx: FileContext, node: ts.Expression): string {
  const model = ctx.modelOf(node);
  if (model) return model.entity + (model.list ? '[]' : '');
  if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
    const owner = ctx.modelOf(node.expression);
    const key = ts.isPropertyAccessExpression(node)
      ? node.name.text
      : ctx.staticKey(node.argumentExpression);
    const source = owner && key !== undefined ? ctx.readField(owner, key, node) : undefined;
    if (source) return source.fieldId;
  }
  return '-';
}

const TYPES = `
interface User { id: string; email: string }
interface Order { id: string; email: string; buyer: User; lines: string[] }
`;

describe('flows: binding by a declared type', () => {
  it.each<[string, string, string[]]>([
    ['a parameter', 'function f(u: User) { probe(u.email); }', ['users.email']],
    ['a variable', 'const u: User = load(); probe(u.email);', ['users.email']],
    [
      'an assertion',
      'const x = 1; probe((x as User).email); probe((<User>x).email);',
      ['users.email', 'users.email'],
    ],
    ['an assertion through unknown', 'probe((x as unknown as User).email);', ['users.email']],
    [
      'any keeps what was declared',
      'function f(u: User) { probe((u as any).email); }',
      ['users.email'],
    ],
    ['another type in an assertion', 'function f(u: User) { probe((u as Order).email); }', ['-']],
    [
      'satisfies and !',
      'function f(u?: User) { probe((u! satisfies object).email); }',
      ['users.email'],
    ],
    [
      'optional chaining',
      'function f(u?: User) { probe(u?.email); probe(u?.["email"]); }',
      ['users.email', 'users.email'],
    ],
    ['a nullable union', 'function f(u: User | null | undefined) { probe(u); }', ['users']],
    ['a union of two objects', 'function f(u: User | Order) { probe(u.email); }', ['-']],
    ['an intersection', 'function f(u: User & { token: string }) { probe(u); }', ['users']],
    ['an intersection without it', 'function f(u: Order & { a: 1 }) { probe(u); }', ['-']],
    ['Readonly and Partial', 'function f(u: Readonly<Partial<User>>) { probe(u); }', ['users']],
    ['Pick is not read', 'function f(u: Pick<User, "id">) { probe(u); }', ['-']],
    ['a generic wrapper', 'function f(u: Repository<User>) { probe(u); }', ['-']],
    ['a constrained type parameter', 'function f<T extends User>(u: T) { probe(u); }', ['users']],
    ['a type parameter of the same name', 'function f<User>(u: User) { probe(u); }', ['-']],
    ['an alias of the type', 'type Row = User; function f(u: Row) { probe(u); }', ['users']],
    ['a recursive alias', 'type A = B; type B = A; function f(u: A) { probe(u); }', ['-']],
    [
      'an interface that extends it',
      'interface Admin extends User {} function f(u: Admin) { probe(u.email); }',
      ['users.email'],
    ],
    [
      'a promise',
      'async function f(u: Promise<User>) { probe(u); probe(await u); }',
      ['-', 'users'],
    ],
    [
      'no type at all',
      'function f(u) { probe(u.email); } const v = load(); probe(v.email);',
      ['-', '-'],
    ],
    ['the same field of another type', 'function f(o: Order) { probe(o.email); }', ['-']],
    ['a field that is not mapped', 'function f(u: User) { probe(u.id); }', ['-']],
    [
      'either way the same model',
      'function f(a: User, b?: User) { probe(b ?? a); probe(a ? b : null); }',
      ['users', 'users'],
    ],
    ['one way another object', 'function f(a: User, b: Order) { probe(a || b); }', ['-']],
  ])('%s', (_name, code, expected) => {
    expect(probes(TYPES + code)).toEqual(expected);
  });

  it.each<[string, string, string[]]>([
    [
      'a list is not its element',
      'function f(us: User[]) { probe(us); probe(us.email); }',
      ['users[]', '-'],
    ],
    [
      'an index',
      'function f(us: readonly User[], i: number) { probe(us[0]); probe(us[i].email); }',
      ['users', 'users.email'],
    ],
    [
      'for…of',
      'function f(us: Array<User>) { for (const u of us) probe(u.email); }',
      ['users.email'],
    ],
    [
      'for…of with a pattern in scope',
      'function f(us: Set<User>, u: Order) { for (const u of us) { probe(u.email); } probe(u.email); }',
      ['users.email', '-'],
    ],
    [
      'map and filter',
      'function f(us: User[]) { us.filter((u) => probe(u.email)).map((v) => probe(v)); }',
      ['users.email', 'users'],
    ],
    ['the index parameter', 'function f(us: User[]) { us.map((u, i) => probe(i)); }', ['-']],
    [
      'sort and reduce',
      'function f(us: User[]) { us.sort((a, b) => probe(b)); us.reduce((sum, u) => probe(u), 0); us.reduce((sum, u) => probe(sum), 0); }',
      ['users', 'users', '-'],
    ],
    ['find', 'function f(us: User[]) { probe(us.find((u) => u.id)); }', ['users']],
    [
      'a list behind a const',
      'function f(us: User[]) { const some = us.slice(1); some.forEach((u) => probe(u)); }',
      ['users'],
    ],
    [
      'a list that can change',
      'function f(us: User[]) { let some = us; some.forEach((u) => probe(u)); }',
      ['-'],
    ],
    [
      'a list of something else',
      'function f(os: Order[]) { os.map((o) => probe(o.email)); }',
      ['-'],
    ],
    [
      'a method that is not of a list',
      'function f(us: User[]) { us.custom((u) => probe(u)); }',
      ['-'],
    ],
  ])('lists: %s', (_name, code, expected) => {
    expect(probes(TYPES + code)).toEqual(expected);
  });

  it.each<[string, string, string[]]>([
    [
      'a typed member',
      'function f(o: Order) { probe(o.buyer.email); probe(o.lines); }',
      ['users.email', '-'],
    ],
    [
      'a member of an inline type',
      'function f(ctx: { user?: User }) { probe(ctx.user?.email); }',
      ['users.email'],
    ],
    [
      'a destructured member',
      'function f({ buyer: b, email }: Order) { probe(b.email); probe(email); }',
      ['users.email', '-'],
    ],
    [
      'nested patterns',
      'function f({ a: { list: [first] } }: { a: { list: User[] } }) { probe(first); }',
      ['users'],
    ],
    [
      'this.member',
      'class S { private user: User; other: Order; f() { probe(this.user.email); [1].map(() => probe(this.user)); probe(this.other.email); } }',
      ['users.email', 'users', '-'],
    ],
    [
      'a parameter property',
      'class S { constructor(private readonly user: User) {} f() { probe(this.user); } }',
      ['users'],
    ],
    ['a private member', 'class S { #user: User; f() { probe(this.#user); } }', ['users']],
    [
      'an inherited member',
      'class A { user: User } class B extends A { f() { probe(this.user); } }',
      ['users'],
    ],
    [
      'this in a plain function',
      'class S { user: User; f() { return function () { probe(this.user); }; } }',
      ['-'],
    ],
    ['this in a static method', 'class S { user: User; static f() { probe(this.user); } }', ['-']],
    [
      'this in an object literal',
      'class S { user: User; x = { g() { probe(this.user); } } }',
      ['-'],
    ],
    ['a this parameter', 'function f(this: User) { probe(this.email); }', ['users.email']],
  ])('members: %s', (_name, code, expected) => {
    expect(probes(TYPES + code)).toEqual(expected);
  });
});

describe('flows: promises', () => {
  it.each<[string, string, string[]]>([
    [
      'await in place',
      'async function f(p: Promise<User>) { probe((await p).email); probe(p); }',
      ['users.email', '-'],
    ],
    [
      'a name for the result',
      'async function f(p: Promise<User | null>) { const u = await p; probe(u?.email); }',
      ['users.email'],
    ],
    [
      'a pattern',
      'async function f(p: Promise<Order>) { const { buyer } = await p; probe(buyer); }',
      ['users'],
    ],
    ['then', 'function f(p: Promise<User>) { p.then((u) => probe(u.email)); }', ['users.email']],
    [
      'then after catch',
      'function f(p: Promise<User>) { p.catch(() => null).then((u) => probe(u)); }',
      ['users'],
    ],
    [
      'the error handler of then',
      'function f(p: Promise<User>) { p.then(ok, (e) => probe(e)); }',
      ['-'],
    ],
    [
      'a list',
      'async function f(p: Promise<User[]>) { for (const u of await p) probe(u); (await p).map((u) => probe(u)); }',
      ['users', 'users'],
    ],
    [
      'for await',
      'async function f(s: AsyncIterable<User>) { for await (const u of s) probe(u); }',
      ['users'],
    ],
    [
      'a promise of something else',
      'async function f(p: Promise<Order>) { const o = await p; probe(o.email); p.then((x) => probe(x.email)); }',
      ['-', '-'],
    ],
  ])('%s', (_name, code, expected) => {
    expect(probes(TYPES + code)).toEqual(expected);
  });

  it('reaches a log through await and then', async () => {
    const root = projectDir({
      'a.ts': `${TYPES}
export async function f(p: Promise<User>) {
  const u = await p;
  console.log(u.email);
  return p.then((x) =>
    console.log(x.email));
}`,
    });
    const result = await analyseFlows({ root, config: CONFIG, map: SQL_MAP });
    expect(result.findings.map((f) => [f.source.fieldId, f.sink.location.line])).toEqual([
      ['users.email', 7],
      ['users.email', 9],
    ]);
  });
});

describe('flows: scopes', () => {
  it.each<[string, string, string[]]>([
    [
      'a block',
      'function f(u: User) { { const u: Order = o; probe(u.email); } probe(u.email); }',
      ['-', 'users.email'],
    ],
    ['a closure parameter', 'function f(u: User) { return (u: Order) => probe(u.email); }', ['-']],
    ['a closure over it', 'function f(u: User) { return () => probe(u.email); }', ['users.email']],
    ['a catch variable', 'function f(u: User) { try { } catch (u) { probe(u.email); } }', ['-']],
    [
      'a loop variable',
      'function f(u: User) { for (let u = 0; u < 1; u++) probe(u.email); probe(u); }',
      ['-', 'users'],
    ],
    [
      'a switch',
      'function f(u: User) { switch (1) { case 1: const u: Order = o; probe(u.email); } probe(u); }',
      ['-', 'users'],
    ],
    [
      'a function name',
      'const u: User = x; function f() { function u() {} probe(u.email); }',
      ['-'],
    ],
    [
      'a hoisted var',
      'const u: User = x; function f() { probe(u.email); if (a) { var u = 1; } }',
      ['-'],
    ],
    ['var over a parameter', 'function f(u: User) { var u; probe(u.email); }', ['users.email']],
    [
      'the body does not reach a default',
      'const u: User = x; function f(a = probe(u.email)) { const u: Order = o; }',
      ['users.email'],
    ],
    [
      'a type inside a function',
      'function f() { interface Local { a: 1 } function g(u: Local) { probe(u); } }',
      ['-'],
    ],
    // the declared type holds for every value that is assigned later
    [
      'reassignment of a typed variable',
      'let u: User = a; u = b; probe(u.email);',
      ['users.email'],
    ],
  ])('%s', (_name, code, expected) => {
    expect(probes(TYPES + code)).toEqual(expected);
  });

  it('tells a global from a declaration of the same name', () => {
    const ctx = contextOf('console.log(1); function f(console: X) { console.log(2); }');
    const seen: boolean[] = [];
    const visit = (node: ts.Node): void => {
      if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression))
        seen.push(ctx.resolve(node.expression) === undefined);
      ts.forEachChild(node, visit);
    };
    visit(ctx.sourceFile);
    expect(seen).toEqual([true, false]);
  });
});

describe('flows: which type is the mapped entity', () => {
  const read = 'function f(u: User) { probe(u.email); }';
  const classes = (others: Record<string, string> = {}): Project => ({
    map: CLASS_MAP,
    models: {},
    others: { 'src/user.entity.ts': 'export class User {}', ...others },
  });

  it('the class itself, and `this` inside it', () => {
    expect(
      probes(`@Entity() export class User { email: string; f() { probe(this.email); } } ${read}`, {
        ...classes(),
        file: 'src/user.entity.ts',
      }),
    ).toEqual(['User.email', 'User.email']);
  });

  it.each<[string, string, string]>([
    ['import', `import { User } from './user.entity.js';`, 'User.email'],
    ['import of a type', `import type { User } from './user.entity';`, 'User.email'],
    ['import from the root', `import { User } from 'src/user.entity';`, 'User.email'],
    ['import through a barrel', `import { User } from './index.js';`, 'User.email'],
    ['import through a directory', `import { User } from './models';`, 'User.email'],
    ['import of the same name from another file', `import { User } from './github.js';`, '-'],
    ['import from a package', `import { User } from '@octokit/types';`, '-'],
    [
      'import under this name of something else',
      `import { Order as User } from './user.entity';`,
      '-',
    ],
    ['a local interface of the same name', `interface User { email: string }`, '-'],
    ['no declaration at all', ``, '-'],
  ])('%s', (_name, head, expected) => {
    const others = {
      'src/github.ts': 'export interface User { email: string }',
      'src/index.ts': `export * from './github2.js'; export { User } from './user.entity.js';`,
      'src/github2.ts': 'export const a = 1;',
      'src/models/index.ts': `import { User } from '../user.entity'; export { User };`,
    };
    expect(probes(`${head} ${read}`, classes(others))).toEqual([expected]);
  });

  it('renamed imports, namespaces and import types', () => {
    expect(
      probes(
        `import { User as U } from './user.entity'; import * as e from './user.entity';
         function f(a: U, b: e.User, c: import('./user.entity').User) { probe(a); probe(b); probe(c); }`,
        classes(),
      ),
    ).toEqual(['User', 'User', 'User']);
  });

  it('a barrel that exports itself does not loop', () => {
    const others = { 'src/index.ts': `export * from './index';` };
    expect(probes(`import { User } from './index'; ${read}`, classes(others))).toEqual(['-']);
  });

  it('a Prisma model from the client', () => {
    const project: Project = { map: mapOf(field('User', 'email', 'prisma')), models: {} };
    expect(probes(`import { User } from '@prisma/client'; ${read}`, project)).toEqual([
      'User.email',
    ]);
    // the same name from anywhere else is somebody else's type
    const others = { 'src/discord/types.ts': 'export interface User { email: string }' };
    for (const head of [
      `import { User } from 'stripe';`,
      `import { User } from './discord/types';`,
      `import { User } from './generated/prisma';`,
      `interface User { email: string }`,
      `class User { email = ''; }`,
    ])
      expect(probes(`${head} ${read}`, { ...project, others }), head).toEqual(['-']);
  });

  it('an entity of another schema needs the configuration: there is no type to compare with', () => {
    const project: Project = { map: mapOf(field('User', 'email', 'openapi')), models: {} };
    expect(probes(`interface User { email: string } ${read}`, project)).toEqual(['-']);
    expect(
      probes(`interface User { email: string } ${read}`, { ...project, models: { User: 'User' } }),
    ).toEqual(['User.email']);
  });

  it('a generated Prisma client counts when its path is configured, scanned or not', () => {
    const project: Project = {
      map: mapOf(field('User', 'email', 'prisma')),
      models: {},
      modelModules: { User: ['./src/generated/prisma/'] },
    };
    expect(probes(`import { User } from './generated/prisma/client.js'; ${read}`, project)).toEqual(
      ['User.email'],
    );
    expect(probes(`import { User } from './generated/other'; ${read}`, project)).toEqual(['-']);
  });

  it('flows.models does not reach into a function or a namespace', () => {
    for (const code of [
      `function f() { interface User { email: string } const u: User = x; probe(u.email); }`,
      `function f() { class User { email = ''; } const u: User = new User(); probe(u.email); }`,
      `function f() { type User = { email: string }; const u: User = x; probe(u.email); }`,
      `namespace Discord { export interface User { email: string } function f(u: User) { probe(u.email); } }`,
    ])
      expect(probes(code), code).toEqual(['-']);
  });

  it('flows.models asks for the module of an imported type instead of guessing', () => {
    const others = { 'src/discord/types.ts': 'export interface User { email: string }' };
    for (const from of ['./discord/types', '@app/models'])
      expect(() => probes(`import { User } from '${from}'; ${read}`, { others })).toThrow(
        /flows\.models\.User: src\/app\.ts imports .*modelModules/,
      );
  });

  it.each<[string, string, string]>([
    ['the file', './models/user.js', 'users.email'],
    ['a barrel in front of it', './index', 'users.email'],
    ['a named package', '@app/models', 'users.email'],
    ['a path below a named package', '@app/models/user', 'users.email'],
    ['a package whose name only starts the same', '@app/models-legacy', '-'],
    ['another file', './discord/types', '-'],
    ['another package', 'discord.js', '-'],
  ])('flows.modelModules: %s', (_name, from, expected) => {
    const project: Project = {
      modelModules: { User: ['src/models/user.ts', '@app/models'] },
      others: {
        'src/models/user.ts': 'export interface User { email: string }',
        'src/discord/types.ts': 'export interface User { email: string }',
        'src/index.ts': `export { User } from './models/user';`,
      },
    };
    expect(probes(`import { User } from '${from}'; ${read}`, project)).toEqual([expected]);
  });

  it('flows.modelModules also decides about a type declared in the file itself', () => {
    const code = `export interface User { email: string } ${read}`;
    const modelModules = { User: ['src/models'] };
    expect(probes(code, { modelModules, file: 'src/models/user.ts' })).toEqual(['users.email']);
    expect(probes(code, { modelModules, file: 'src/discord/types.ts' })).toEqual(['-']);
  });

  it('says that the configuration vouched for the type', () => {
    const ctx = contextOf(`import { Person } from '@app/models'; let p: Person; p;`, {
      models: { Person: 'users' },
      modelModules: { Person: ['@app/models'] },
    });
    const statement = ctx.sourceFile.statements.at(-1);
    if (!statement || !ts.isExpressionStatement(statement)) throw new Error('unexpected tree');
    expect(ctx.modelOf(statement.expression)).toEqual({
      entity: 'users',
      basis: 'configuration',
      list: false,
    });
  });

  it('matches a column name in camelCase, and neither of two columns that look the same', () => {
    expect(
      probes(`${TYPES} function f(u: User) {
        probe(u.firstName); probe(u.first_name); probe(u['email']); probe(u.homePhone);
        probe(u.home_phone); probe(u.HomePhone); probe(u[key]); probe(u.constructor); }`),
    ).toEqual([
      'users.first_name',
      'users.first_name',
      'users.email',
      'users.homePhone',
      'users.home_phone',
      '-',
      '-',
      '-',
    ]);
  });

  it('a class property is matched exactly: the map already holds the property name', () => {
    const code = `import { User } from './user.entity'; function f(u: User) { probe(u.firstName); probe(u.first_name); }`;
    expect(probes(code, classes())).toEqual(['User.firstName', '-']);
  });

  it('resolves a module without leaving the project', () => {
    const paths = new Set(['src/a.ts', 'src/b/index.ts', 'src/c.js.ts', 'x.mts']);
    expect(resolveModule('./a.js', 'src/app.ts', paths)).toBe('src/a.ts');
    expect(resolveModule('./b', 'src/app.ts', paths)).toBe('src/b/index.ts');
    expect(resolveModule('../x.mjs', 'src/app.ts', paths)).toBe('x.mts');
    expect(resolveModule('../../../a', 'src/app.ts', paths)).toBeUndefined();
  });
});

// --- the whole pass, with a tracer that reports every mapped read ---------------------------------

const reads: TraceUnit = (ctx, unit) => {
  const found: ReturnType<TraceUnit> = [];
  const visit = (node: ts.Node): void => {
    ctx.tick();
    if (node !== unit && ts.isSourceFile(unit) && isFunctionWithBody(ts, node)) return;
    if (ts.isPropertyAccessExpression(node)) {
      const model = ctx.modelOf(node.expression);
      const source = model && ctx.readField(model, node.name.text, node);
      if (source)
        found.push({
          source,
          steps: [],
          sink: {
            kind: 'console',
            recipient: 'application_log',
            location: source.location,
          },
          certainty: 'followed',
          limits: [],
        });
    }
    ts.forEachChild(node, visit);
  };
  visit(unit);
  return found;
};

const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});
function projectDir(files: Record<string, string | Buffer>): string {
  const dir = mkdtempSync(join(tmpdir(), 'stonekeep-flow-sources-'));
  dirs.push(dir);
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
  return dir;
}
const LOGS = `${TYPES}export function f(u: User) {\n  return u.email;\n}\n`;
const CONFIG = { models: { User: 'users' } };

describe('flows: the pass over a project', () => {
  it('selects files like the scanner and reports in a fixed order', async () => {
    const root = projectDir({
      'b.ts': LOGS,
      'a.tsx': LOGS,
      'sub/c.mts': LOGS,
      'sub/skip.ts': LOGS,
      // a bundler runs the code in a declaration file too
      'types.d.ts': LOGS,
      'only.d.ts': 'export interface User { email: string }\nexport declare const u: User;',
      'script.js': LOGS,
      'node_modules/x/index.ts': LOGS,
      'dist/d.ts': LOGS,
      'other.ts': 'export const a = 1;',
    });
    const options = { root, config: CONFIG, map: SQL_MAP, exclude: ['sub/skip.ts'] };
    const result = await analyseFlowsWith(reads, options);
    expect(result.findings.map((f) => f.source.location)).toEqual([
      { file: 'a.tsx', line: 5 },
      { file: 'b.ts', line: 5 },
      { file: 'sub/c.mts', line: 5 },
      { file: 'types.d.ts', line: 5 },
    ]);
    expect(result.filesAnalysed).toBe(5);
    expect(result.incomplete).toEqual([]);
    expect(await analyseFlowsWith(reads, options)).toEqual(result);

    const some = await analyseFlowsWith(reads, { ...options, files: ['b.ts', 'sub/skip.ts'] });
    expect(some.findings.map((f) => f.source.location.file)).toEqual(['b.ts']);
    expect(some.filesAnalysed).toBe(1);
  });

  it('cuts a file into units once each: no read is seen twice or missed', async () => {
    const root = projectDir({
      'a.ts': `${TYPES}
const u: User = load();
u.email;
class S { x = () => u.email; get g() { return u.email; }
  m() { return () =>
    u.email; } }`,
    });
    const calls: number[] = [];
    const counting: TraceUnit = (ctx, unit) => {
      const found = reads(ctx, unit);
      calls.push(found.length);
      return found;
    };
    const result = await analyseFlowsWith(counting, { root, config: CONFIG, map: SQL_MAP });
    expect(calls).toEqual([1, 1, 1, 1]);
    // `x` and `g` stand on one line and say the same: one finding
    expect(result.findings.map((f) => f.source.location.line)).toEqual([6, 7, 9]);
  });

  it('lists what it could not read, and goes on', async () => {
    const root = projectDir({
      'broken.ts': `${LOGS}const x = {`,
      'binary.ts': Buffer.from([0x55, 0x00, 0x01, 0x02]),
      'large.ts': Buffer.alloc(5 * 1024 * 1024 + 1, 32),
      'deep.ts': `${LOGS}const d = ${'('.repeat(20_000)}1${')'.repeat(20_000)};`,
      'made.ts': `// @generated by a tool\n${LOGS}`,
      'mentions.ts': `${LOGS}export const marker = '@generated';`,
      'ok.ts': LOGS,
    });
    const result = await analyseFlowsWith(reads, { root, config: CONFIG, map: SQL_MAP });
    expect(result.incomplete).toEqual(['binary.ts', 'broken.ts', 'deep.ts', 'large.ts', 'made.ts']);
    expect(result.findings.map((f) => f.source.location.file)).toEqual(['mentions.ts', 'ok.ts']);
  });

  it('a very long sum is followed here, and is never passed over in silence', async () => {
    const sum = Array.from({ length: 20_000 }, () => `'x'`).join(' +\n');
    const root = projectDir({ 'a.ts': `${LOGS}export const s = ${sum};`, 'b.ts': LOGS });
    const options = { root, config: CONFIG, map: SQL_MAP };
    const own: TraceUnit = (ctx, unit) => {
      const found: ReturnType<TraceUnit> = [];
      walk(ts, unit, (node) => {
        if (ts.isSourceFile(unit) && isFunctionWithBody(ts, node)) return false;
        if (ts.isPropertyAccessExpression(node)) found.push(...reads(ctx, node as never));
        return true;
      });
      return found;
    };
    expect((await analyseFlowsWith(own, options)).incomplete).toEqual([]);

    // what follows the values may still run out of stack: then the file has to be named
    const real = await analyseFlows({ ...options, map: SQL_MAP });
    expect(real.incomplete.length + real.filesAnalysed).toBe(2);
    expect(real.incomplete).not.toContain('b.ts');
  });

  it('stops when the time is up and names the files that were not reached', async () => {
    const root = projectDir({ 'a.ts': LOGS, 'b.ts': LOGS });
    const none = await analyseFlowsWith(reads, {
      root,
      config: CONFIG,
      map: SQL_MAP,
      timeBudgetMs: 0,
    });
    expect(none).toEqual({
      version: 1,
      findings: [],
      filesAnalysed: 0,
      incomplete: ['a.ts', 'b.ts'],
    });
    const endless: TraceUnit = (ctx) => {
      for (;;) ctx.tick();
    };
    const cut = await analyseFlowsWith(endless, {
      root,
      config: CONFIG,
      map: SQL_MAP,
      timeBudgetMs: 400,
    });
    expect(cut.incomplete).toEqual(['a.ts', 'b.ts']);
  });

  it('a failure inside one file does not carry its text out', async () => {
    const root = projectDir({ 'a.ts': LOGS });
    const failing: TraceUnit = () => {
      throw new Error('CANARY text of the source');
    };
    const result = await analyseFlowsWith(failing, { root, config: CONFIG, map: SQL_MAP });
    expect(result.incomplete).toEqual(['a.ts']);
    expect(JSON.stringify(result)).not.toContain('CANARY');
  });

  it('keeps literals, computed names and templates out of the result', async () => {
    const root = projectDir({
      'a.ts': `${TYPES}
const CANARY_KEY = 'x';
export function f(u: User) {
  // CANARY_COMMENT
  const o = { ['CANARY_NAME']: u.email, [\`CANARY_\${u.email}\`]: 1 };
  return u['CANARY_KEY'] + \`https://canary.example/?t=\${u.email}\` + o;
}`,
    });
    const result = await analyseFlowsWith(reads, { root, config: CONFIG, map: SQL_MAP });
    expect(result.findings).toHaveLength(2);
    expect(JSON.stringify(result).toLowerCase()).not.toContain('canary');
  });
});

describe('flows: modelModules that do not fit the code', () => {
  const APP = {
    'src/models/user.ts': 'export interface User { email: string }',
    'src/app.ts': `import { User } from './models/user';
export function f(u: User) { console.log(u.email); }`,
  };
  const run = (
    files: Record<string, string>,
    modules: string[],
    more: { files?: string[]; timeBudgetMs?: number } = {},
  ) =>
    analyseFlows({
      root: projectDir(files),
      config: { models: { User: 'users' }, modelModules: { User: modules } },
      map: SQL_MAP,
      ...more,
    });
  const missed = (file: string, ...suggestions: string[]) => ({
    code: 'import_not_matched',
    type: 'User',
    location: { file, line: 1 },
    suggestions,
  });

  it('says nothing when they fit, in every way of writing the path', async () => {
    for (const entry of ['src/models/user.ts', './src/models/user', 'src/models/', 'src\\models']) {
      const result = await run(APP, [entry]);
      expect(result.findings, entry).toHaveLength(1);
      expect(result, entry).not.toHaveProperty('warnings');
    }
  });

  it.each([
    ['a typing error', 'src/model/user.ts'],
    ['the path of the import, which is not a path from the root', './models/user'],
  ])('%s', async (_name, entry) => {
    const result = await run(APP, [entry]);
    expect(result.findings).toEqual([]);
    expect(result.warnings).toEqual([
      { code: 'module_entry_unused', type: 'User', entry, suggestions: ['src/models/user.ts'] },
      missed('src/app.ts', 'src/models/user.ts'),
    ]);
    const text = renderFlowsMarkdown(result);
    expect(text).toContain('Wynik jest niepełny');
    expect(text).toContain(entry);
    expect(text).toContain('src/app.ts:1');
    const [sarif] = flowsToSarif(result).runs;
    expect(sarif?.invocations?.[0]?.toolConfigurationNotifications).toHaveLength(2);
  });

  it('./models/user is a path from the root when the models are there', async () => {
    const result = await run(
      { 'models/user.ts': APP['src/models/user.ts'], 'app.ts': APP['src/app.ts'] },
      ['./models/user'],
    );
    expect(result.findings).toHaveLength(1);
    expect(result).not.toHaveProperty('warnings');
  });

  it('an import through a path alias, with the right file in the configuration', async () => {
    const files = { ...APP, 'src/app.ts': APP['src/app.ts'].replace('./models', '@/models') };
    const result = await run(files, ['src/models/user.ts']);
    expect(result.findings).toEqual([]);
    expect(result.warnings).toEqual([missed('src/app.ts', '@/models/user')]);

    // what the hint says to add is enough
    const fixed = await run(files, ['src/models/user.ts', '@/models/user']);
    expect(fixed.findings).toHaveLength(1);
    expect(fixed).not.toHaveProperty('warnings');
  });

  it('another type of the same name is reported until the configuration says so', async () => {
    const files = {
      ...APP,
      'src/bot.ts': `import { User } from 'discord.js'; export const a = 1;`,
    };
    const result = await run(files, ['src/models/user.ts']);
    expect(result.findings).toHaveLength(1);
    expect(result.warnings).toEqual([missed('src/bot.ts', 'discord.js')]);
    expect(await run(files, ['src/models/user.ts', '!discord.js'])).not.toHaveProperty('warnings');
  });

  it('does not judge an entry when only a part of the files was read', async () => {
    const part = await run(APP, ['src/model/user.ts'], { files: ['src/models/user.ts'] });
    expect(part).not.toHaveProperty('warnings');
    expect(await run(APP, ['src/model/user.ts'], { timeBudgetMs: 0 })).not.toHaveProperty(
      'warnings',
    );
  });

  it('keeps an address in an import out of the warning', async () => {
    const result = await run(
      { 'a.ts': `import { User } from 'https://x.example/u.ts?token=CANARY';`, ...APP },
      ['src/models/user.ts'],
    );
    expect(result.warnings).toEqual([missed('a.ts')]);
    const output = JSON.stringify([result, flowsToSarif(result)]) + renderFlowsMarkdown(result);
    expect(output).not.toContain('CANARY');
  });
});

describe('flows: configuration', () => {
  it('without a section nothing runs', async () => {
    const result = await analyseFlowsWith(reads, {
      root: join(tmpdir(), 'does-not-exist-stonekeep'),
      config: undefined,
      map: SQL_MAP,
    });
    expect(result).toEqual({ version: 1, findings: [], filesAnalysed: 0, incomplete: [] });
  });

  it('names the type that leads to no entity, not what was written as the entity', async () => {
    const run = (config: Record<string, unknown>): Promise<unknown> =>
      analyseFlowsWith(reads, { root: '.', config, map: SQL_MAP });
    await expect(run({ models: { User: 'CANARY' } })).rejects.toThrow(/data map for: User$/);
    await expect(run({ modelModules: { Person: ['src/a.ts'] } })).rejects.toThrow(/for: Person$/);
  });

  it('a question about the configuration stops the run instead of hiding in `incomplete`', async () => {
    const root = projectDir({
      'a.ts': `import { User } from './b'; export function f(u: User) { return u.email; }`,
      'b.ts': LOGS,
    });
    await expect(analyseFlowsWith(reads, { root, config: CONFIG, map: SQL_MAP })).rejects.toThrow(
      /flows\.models\.User: a\.ts/,
    );
  });

  it('fills in defaults and is stable when parsed twice', () => {
    const once = flowsConfigSchema.parse({ http: { client: 'axios' } });
    expect(once).toEqual({
      targets: {},
      models: {},
      modelModules: {},
      loggers: [],
      http: { client: 'axios', targets: {} },
    });
    expect(flowsConfigSchema.parse(once)).toEqual(once);
  });

  it.each<[string, unknown]>([
    ['an unknown key', { model: {} }],
    ['a client that is an expression', { http: { client: 'axios.create()' } }],
    ['a logger that is an expression', { loggers: ['log ger'] }],
    ['a list instead of an object', { models: [] }],
    ['an unknown kind', { http: { client: 'a', targets: { X: { name: 'x', kind: 'other' } } } }],
    [
      'an address as the name',
      {
        http: { client: 'a', targets: { X: { name: 'https://x.example', kind: 'own_service' } } },
      },
    ],
    ['a prototype key', JSON.parse('{"models":{"__proto__":"users"}}')],
  ])('refuses %s', (_name, raw) => {
    expect(flowsConfigSchema.safeParse(raw).success).toBe(false);
  });

  const PASTED = 'https://x.example/?token=CANARY';
  it.each<[string, unknown, RegExp]>([
    ['the section', PASTED, /flows: expected object/],
    [
      'a key of the section',
      { [PASTED]: 1 },
      /flows: only "organization", "project", "targets", "models"/,
    ],
    ['models', { models: PASTED }, /flows\.models: expected an object/],
    ['a type name', { models: { [PASTED]: 'users' } }, /flows\.models: key no\. 1/],
    ['an entity', { models: { User: { url: PASTED } } }, /flows\.models\.User: expected string/],
    ['a module', { modelModules: { User: [PASTED] } }, /flows\.modelModules\.User\.0: must be/],
    ['a logger', { loggers: [PASTED] }, /flows\.loggers\.0: must be/],
    ['http', { http: PASTED }, /flows\.http: expected object/],
    ['a key of http', { http: { client: 'a', [PASTED]: 1 } }, /flows\.http: only "client"/],
    ['the client', { http: { client: PASTED } }, /flows\.http\.client: must be/],
    ['a target key', { http: { client: 'a', targets: { [PASTED]: {} } } }, /targets: key no\. 1/],
    ['a target', { http: { client: 'a', targets: { X: PASTED } } }, /targets\.X: expected object/],
    [
      'a target name',
      { http: { client: 'a', targets: { X: { name: PASTED, kind: 'own_service' } } } },
      /X\.name: use a plain/,
    ],
    [
      'a kind',
      { http: { client: 'a', targets: { X: { name: 'x', kind: PASTED } } } },
      /X\.kind: expected one of: own_service, external_service/,
    ],
    [
      'a key of a target',
      { http: { client: 'a', targets: { X: { name: 'x', kind: 'own_service', [PASTED]: 1 } } } },
      /targets\.X: only "name"/,
    ],
  ])('does not repeat what was pasted as %s, in any command', (_name, flows, expected) => {
    let message = '';
    try {
      // what `scan`, `check` and `flows` all call
      resolveConfig('.', { flows });
    } catch (error) {
      message = String(error);
    }
    expect(message).toMatch(expected);
    expect(message).not.toMatch(/CANARY|x\.example/);
    expect(JSON.stringify(flowsConfigSchema.safeParse(flows))).not.toContain('CANARY');
  });

  it('says what to install when the compiler is missing or has no such interface', async () => {
    await expect(loadTypeScript(() => Promise.reject(new Error('/secret/path')))).rejects.toThrow(
      /npm install --save-dev typescript/,
    );
    await expect(loadTypeScript(() => Promise.resolve({ default: {} }))).rejects.toThrow(
      /no compiler API/,
    );
    expect((await loadTypeScript()).version).toBe(ts.version);
  });
});
