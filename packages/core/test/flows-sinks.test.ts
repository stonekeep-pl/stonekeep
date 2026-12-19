import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { unitsOf } from '../src/flows/analyse.js';
import { flowsConfigSchema, type FlowsConfigInput } from '../src/flows/config.js';
import { KNOWN_CLASSES, KNOWN_FUNCTIONS, KNOWN_METHODS } from '../src/flows/known.js';
import { traceUnit } from '../src/flows/propagate.js';
import { FLOW_SARIF_RULE, flowSarifResults, renderFlowsMarkdown } from '../src/flows/render.js';
import { buildModelIndex, createFileContext } from '../src/flows/sources.js';
import type { FlowAnalysis, FlowFinding } from '../src/flows/types.js';
import type { DataMap } from '../src/types.js';

// Synthetic snippets. They show how the syntax tree is read, not how a real logger or HTTP client
// behaves.

const FIELDS = { email: 'contact', phone: 'contact', name: 'identity' };
const MAP: DataMap = {
  version: 1,
  fields: Object.entries(FIELDS).map(([field, category]) => ({
    id: `users.${field}`,
    entity: 'users',
    field,
    category,
    rule: 'test',
    confidence: 1,
    source: 'sql',
    location: { file: 'schema.sql', line: 1 },
  })),
};
const TARGETS = {
  COURIER_URL: { name: 'kurier', kind: 'external_service' },
  CRM_URL: { name: 'crm', kind: 'own_service' },
} as const;
const CONFIG: FlowsConfigInput = {
  models: { User: 'users' },
  loggers: ['logger'],
  http: { client: 'axios', targets: TARGETS },
};
const FETCH: FlowsConfigInput = { ...CONFIG, http: { client: 'fetch', targets: TARGETS } };

const HEAD = [
  'interface User { id: string; email: string; phone: string; name: string }',
  "import { COURIER_URL, CRM_URL } from './targets';",
  "import axios from 'axios';",
  "import { logger } from './logger';",
  '',
].join('\n');

function trace(code: string, config: FlowsConfigInput = CONFIG): FlowFinding[] {
  const parsed = flowsConfigSchema.parse(config);
  const file = 'src/app.tsx';
  const sourceFile = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true);
  const ctx = createFileContext({
    ts,
    file,
    sourceFile,
    config: parsed,
    models: buildModelIndex(MAP, parsed),
    project: { paths: new Set([file]), parse: () => undefined },
    tick: () => undefined,
  });
  return unitsOf(ts, sourceFile).flatMap((unit) => traceUnit(ctx, unit));
}

/** `field>sink limits`, sorted; one entry per finding. */
function short(findings: readonly FlowFinding[]): string[] {
  return findings.map((f) => [`${f.source.fieldId}>${f.sink.kind}`, ...f.limits].join(' ')).sort();
}

/** Findings of a body of `function run(user: User, input: any)`. */
function inside(body: string, config?: FlowsConfigInput): FlowFinding[] {
  return trace(
    `${HEAD}async function run(user: User, users: User[], input: any) {\n${body}\n}`,
    config,
  );
}

const WHOLE = 'users.*>console whole_object';
const EMAIL = 'users.email>console';

describe('flows: following a value', () => {
  it.each<[string, string, string[]]>([
    ['direct read', 'console.log(user.email)', [EMAIL]],
    ['quoted key', "console.log(user['email'])", [EMAIL]],
    ['constant key', "const KEY = 'email'; console.log(user[KEY])", [EMAIL]],
    ['alias of a field', 'const a = user.email; const b = a; console.log(b)', [EMAIL]],
    ['alias of the object', 'const u = user; console.log(u.email)', [EMAIL]],
    ['later assignment', 'let a; a = user.email; console.log(a)', [EMAIL]],
    ['destructuring', 'const { email } = user; console.log(email)', [EMAIL]],
    ['renamed', 'const { email: to } = user; console.log(to)', [EMAIL]],
    ['with a default', "const { email = 'x' } = user; console.log(email)", [EMAIL]],
    ['value as a default', 'const { to = user.email } = input; console.log(to)', [EMAIL]],
    ['nested', 'const { a: { to } } = { a: { to: user.email } }; console.log(to)', [EMAIL]],
    ['assignment pattern', 'let to; ({ email: to } = user); console.log(to)', [EMAIL]],
    ['array pattern', 'const [a] = [user.email]; console.log(a)', [EMAIL]],
    ['rest keeps the others', 'const { phone, ...rest } = user; console.log(rest.email)', [EMAIL]],
    ['object literal', 'const r = { to: user.email, id: 1 }; console.log(r.to)', [EMAIL]],
    ['object as a whole', 'const r = { to: user.email }; console.log(r)', [EMAIL]],
    ['shorthand', 'const email = user.email; console.log({ email })', [EMAIL]],
    ['nested object', 'console.log({ a: { b: user.email } })', [EMAIL]],
    ['property set later', 'const r: any = {}; r.a = user.email; console.log(r)', [EMAIL]],
    ['spread of a literal', 'const r = { to: user.email }; console.log({ ...r })', [EMAIL]],
    ['template', 'console.log(`to ${user.email}`)', [EMAIL]],
    ['concatenation', "console.log('to ' + user.email + '!')", [EMAIL]],
    ['+=', "let s = 'a'; s += user.email; console.log(s)", [EMAIL]],
    ['fallback', "console.log(user.email ?? 'none')", [EMAIL]],
    ['ternary', "console.log(input ? user.email : 'none')", [EMAIL]],
    ['string method', 'console.log(user.email.trim().toLowerCase())', [EMAIL]],
    ['inserted in a template text', "console.log('{e}'.replace('{e}', user.email))", [EMAIL]],
    ['JSON of one field', 'console.log(JSON.stringify({ e: user.email }))', [EMAIL]],
    ['list', 'const l = []; l.push(user.email); console.log(l)', [EMAIL]],
    ['for…of', 'for (const u of users) console.log(u.email)', [EMAIL]],
    ['map', 'console.log(users.map((u) => u.email))', [EMAIL]],
    ['callback of an alias', 'const l = users; l.forEach((u) => console.log(u.email))', [EMAIL]],
    ['element of a list', 'const u = users.find((x) => x.id); console.log(u.email)', [EMAIL]],
    ['nested function', 'const log = () => { console.log(user.email); }; log()', [EMAIL]],
    ['constant seen by a closure', 'const e = user.email; return () => console.log(e)', [EMAIL]],
    [
      'thrown and caught',
      'try { throw new Error(user.email) } catch (e) { console.log(e.message) }',
      [EMAIL],
    ],
    ['JSX handler', 'return <a onClick={() => console.log(user.email)} />', [EMAIL]],
    ['spread argument', 'console.log(...[user.email])', [EMAIL]],
  ])('%s', (_, body, expected) => {
    expect(short(inside(body))).toEqual(expected);
  });

  it('records the steps, oldest first, and both places', () => {
    const [finding] = inside(
      'const { email } = user;\nconst body = { to: `x${email}` };\nconsole.log(body);',
    );
    expect(finding).toEqual({
      source: {
        fieldId: 'users.email',
        category: 'contact',
        basis: 'configuration',
        location: { file: 'src/app.tsx', line: 6 },
      },
      steps: ['destructuring', 'template', 'object_property', 'alias', 'argument'],
      sink: {
        kind: 'console',
        recipient: 'application_log',
        location: { file: 'src/app.tsx', line: 8 },
      },
      certainty: 'followed',
      limits: [],
    });
  });
});

describe('flows: branches and order', () => {
  it.each<[string, string, string[]]>([
    ['overwritten before use', "let a = user.email; a = 'x'; console.log(a)", []],
    ['used before the read', "let a = 'x'; console.log(a); a = user.email", []],
    ['one branch only', "let a = 'x'; if (input) a = user.email; console.log(a)", [EMAIL]],
    [
      'overwritten in both',
      "let a = user.email; if (input) a = 'x'; else a = 'y'; console.log(a)",
      [],
    ],
    [
      'branch that returns',
      "let a = 'x'; if (input) { a = user.email; return } console.log(a)",
      [],
    ],
    ['code after return', 'return; console.log(user.email)', []],
    ['next turn of a loop', "let a = 'x'; for (;;) { console.log(a); a = user.email }", [EMAIL]],
    [
      'two variables in a loop',
      "let a = '', b = ''; while (input) { console.log(b); b = a; a = user.email }",
      [EMAIL],
    ],
    ['do overwrites', "let a = user.email; do { a = 'x' } while (input); console.log(a)", []],
    [
      'break',
      "let a = 'x'; for (;;) { if (input) { a = user.email; break } } console.log(a)",
      [EMAIL],
    ],
    [
      'switch fall through',
      "let a = 'x'; switch (input) { case 1: a = user.email; case 2: console.log(a) }",
      [EMAIL],
    ],
    [
      'switch break',
      "let a = 'x'; switch (input) { case 1: a = user.email; break; case 2: console.log(a) }",
      [],
    ],
    [
      'catch sees the try',
      "let a = 'x'; try { a = user.email; a = 'y' } catch { console.log(a) }",
      [EMAIL],
    ],
    [
      'growing in a loop',
      "let s = ''; for (const u of users) s = s + u.email; console.log(s)",
      [EMAIL],
    ],
  ])('%s', (_, body, expected) => {
    expect(short(inside(body))).toEqual(expected);
  });

  it('marks a changing variable that a later function reads', () => {
    expect(short(inside('let a; const f = () => console.log(a); a = user.email; f()'))).toEqual([
      `${EMAIL} crosses_function`,
    ]);
  });
});

describe('flows: whole objects and masks', () => {
  it.each<[string, string, string[]]>([
    ['object to a sink', 'console.log(user)', [WHOLE]],
    ['JSON.stringify', 'console.log(JSON.stringify(user))', [WHOLE]],
    ['spread', 'console.log({ ...user, at: 1 })', [WHOLE]],
    ['property of an object', 'console.log({ user })', [WHOLE]],
    ['list of objects', 'console.log(users)', [WHOLE]],
    ['dynamic key', 'console.log(user[input])', ['users.*>console dynamic_key']],
    ['keys only', 'console.log(Object.keys(user))', []],
    ['unmapped field', 'console.log(user.id, { ...user }.id)', []],
    [
      'field taken out',
      'const { email, ...rest } = user; console.log(rest)',
      [`${WHOLE} possibly_masked`],
    ],
    ['field replaced', "console.log({ ...user, email: '***' })", [`${WHOLE} possibly_masked`]],
    ['field deleted', 'delete user.email; console.log(user)', [`${WHOLE} possibly_masked`]],
    [
      'all but one replaced',
      "console.log({ ...user, email: '', phone: '' })",
      ['users.name>console whole_object'],
    ],
    ['all replaced', "console.log({ ...user, email: '', phone: '', name: '' })", []],
    ['taken out, then read', 'const { email, ...rest } = user; console.log(rest.email)', []],
    ['mask(field)', 'console.log(mask(user.email))', [`${EMAIL} possibly_masked`]],
    [
      'typed result of a mask',
      'const safe: User = redact(user); console.log(safe)',
      [`${WHOLE} possibly_masked`],
    ],
    [
      'field of a masked object',
      'const safe = redact(user); console.log(safe.email)',
      [`${EMAIL} possibly_masked`],
    ],
    [
      'part of a field',
      'console.log(user.phone.slice(-3))',
      ['users.phone>console possibly_masked'],
    ],
    ['replacer', "console.log(JSON.stringify(user, ['id']))", [`${WHOLE} possibly_masked`]],
    ['opaque call', 'console.log(serialize(user))', ['users.*>console opaque_call whole_object']],
    [
      'opaque call, alias',
      'const r = await wrap(user.email); console.log(r)',
      [`${EMAIL} opaque_call`],
    ],
    [
      'opaque result, same name',
      'const r = wrap(user); console.log(r.email)',
      [`${EMAIL} opaque_call`],
    ],
    ['opaque result, other name', 'const r = await send(user.email); console.log(r.messageId)', []],
    ['comparison', "console.log(user.email === 'x', !user.email, user.email.includes('@'))", []],
    ['length', 'console.log(user.email.length, users.length)', []],
  ])('%s', (_, body, expected) => {
    expect(short(inside(body))).toEqual(expected);
  });

  it('gives one finding for a whole object, with every category', () => {
    const findings = inside('console.log(user)');
    expect(findings).toHaveLength(1);
    expect(findings[0]?.source.category).toBe('contact, identity');
    expect(findings[0]?.certainty).toBe('uncertain');
  });
});

const CHANGED = `${EMAIL} changed_in_place`;
const MASKED = `${EMAIL} changed_in_place possibly_masked`;
const PART = `${EMAIL} container_element`;

describe('flows: the place of a value in a container', () => {
  it.each<[string, string, string[]]>([
    ['other index', 'const row = [user.id, user.email]; console.log(row[0])', []],
    ['known index', 'const row = [user.id, user.email]; console.log(row[1], row.at(1))', [EMAIL]],
    ['run-time index', 'const row = [user.id, user.email]; console.log(row[input])', [PART]],
    ['equal entries', 'const l = users.map((u) => u.email); console.log(l[0])', [EMAIL]],
    ['other name of a pattern', 'const [e, id] = [user.email, user.id]; console.log(id)', []],
    ['hole in a pattern', 'const [, b] = [user.email, 1]; console.log(b)', []],
    ['rest of a pattern', 'const [, ...r] = [user.email, 1]; console.log(r)', []],
    ['swap', "let a = user.email, b = 'x'; [a, b] = [b, a]; console.log(a)", []],
    ['swap, other side', "let a = user.email, b = 'x'; [a, b] = [b, a]; console.log(b)", [EMAIL]],
    ['pushed to a known place', 'const l = [1]; l.push(user.email); console.log(l[0])', []],
    [
      'pushed in a loop',
      'const l = [1]; for (const u of users) l.push(u.email); console.log(l[0])',
      [PART],
    ],
    ['after sort', 'const l = [1, user.email]; l.sort(); console.log(l[0])', [PART]],
    ['find among different ones', 'console.log([1, user.email].find((x) => x === input))', [PART]],
    ['every entry visited', 'for (const x of [1, user.email]) console.log(x)', [EMAIL]],
    [
      'other property of entries',
      'const l = [{ id: 1, e: user.email }]; for (const r of l) console.log(r.id)',
      [],
    ],
    [
      'property of pushed entries',
      'const l: any[] = []; for (const u of users) l.push({ id: u.id, e: u.email }); console.log(l[0].id)',
      [],
    ],
    ['whole list', 'const l = [1, user.email]; console.log(l)', [EMAIL]],
    ['part of a text', "console.log(user.email.split('@')[1])", [PART]],
    [
      'Map, other key',
      "const m = new Map(); m.set('e', user.email); m.set('s', 1); console.log(m.get('s'))",
      [],
    ],
    [
      'Map, known key',
      "const m = new Map(); m.set('e', user.email); console.log(m.get('e'))",
      [EMAIL],
    ],
    [
      'Map from pairs',
      "const m = new Map([['e', user.email], ['s', 'ok']]); console.log(m.get('s'))",
      [],
    ],
    [
      'Map, run-time key',
      "const m = new Map([['e', user.email], ['s', 'ok']]); console.log(m.get(input))",
      [PART],
    ],
    [
      'Map as keys',
      'const m = new Map(); for (const u of users) m.set(u.email, 1); for (const [, n] of m) console.log(n)',
      [],
    ],
    [
      'Map keys',
      'const m = new Map(); for (const u of users) m.set(u.email, 1); for (const [k] of m) console.log(k)',
      [EMAIL],
    ],
    [
      'FormData, other key',
      "const f = new FormData(); f.append('e', user.email); f.append('l', 'pl'); console.log(f.get('l'))",
      [],
    ],
    [
      'Set size',
      'const s = new Set(users.map((u) => u.email)); console.log(s.size, s.has(input))',
      [],
    ],
    [
      'Promise.all, other result',
      'const [a, b] = await Promise.all([user.email, count()]); console.log(b)',
      [],
    ],
    [
      'Promise.all, this result',
      'const [a] = await Promise.all([user.email, count()]); console.log(a)',
      [EMAIL],
    ],
    [
      'Object.entries, name',
      'for (const [k] of Object.entries({ e: user.email })) console.log(k)',
      [],
    ],
    [
      'Object.entries, value',
      'for (const [, v] of Object.entries({ e: user.email })) console.log(v)',
      [EMAIL],
    ],
    [
      'computed key, other property',
      'const o: any = {}; o[input] = user.email; console.log(o.total)',
      [`${EMAIL} dynamic_key`],
    ],
    [
      'computed key, later property',
      'const o: any = {}; o[input] = user.email; o.n = 1; console.log(o.n)',
      [],
    ],
    [
      'computed key may replace',
      "console.log({ ...user, [input]: '***' })",
      [`${WHOLE} changed_in_place`],
    ],
    [
      'record built by reduce',
      'const r = users.reduce((a, u) => { a[u.id] = u.email; return a }, {} as any); console.log(r.total)',
      [`${EMAIL} dynamic_key`],
    ],
  ])('%s', (_, body, expected) => {
    expect(short(inside(body))).toEqual(expected);
  });
});

describe('flows: properties of derived objects', () => {
  const URL_OF = 'const url = new URL(`${CRM_URL}/find?e=${user.email}`);';
  it.each<[string, string, string[]]>([
    ['URL.host', `${URL_OF} console.log(url.host, url.origin)`, []],
    ['URL.pathname', `${URL_OF} console.log(url.pathname)`, [PART]],
    ['URL.href', `${URL_OF} console.log(url.href)`, [EMAIL]],
    ['URL as text', `${URL_OF} console.log(\`\${url}\`)`, [EMAIL]],
    [
      'searchParams',
      "const u = new URL(CRM_URL); u.searchParams.set('e', user.email); console.log(u.toString())",
      [EMAIL],
    ],
    ['Error.name', 'const e = new Error(`bad ${user.email}`); console.log(e.name)', []],
    ['Error.message', 'const e = new Error(`bad ${user.email}`); console.log(e.message)', [EMAIL]],
    [
      'JSON.parse, other property',
      'const d = JSON.parse(JSON.stringify({ e: user.email, id: 1 })); console.log(d.id)',
      [],
    ],
    [
      'JSON.parse, this property',
      'const d = JSON.parse(JSON.stringify({ e: user.email })); console.log(d.e)',
      [EMAIL],
    ],
    [
      'JSON.parse of a text',
      'const d = JSON.parse(user.email); console.log(d)',
      [`${EMAIL} opaque_call`],
    ],
    ['part of a field', 'console.log((user.email as any).local)', [PART]],
  ])('%s', (_, body, expected) => {
    expect(short(inside(body))).toEqual(expected);
  });
});

describe('flows: objects changed in place', () => {
  it.each<[string, string, string[]]>([
    ['mask call', 'maskUser(user); console.log(user.email)', [MASKED]],
    [
      '&&= with a mask',
      "user.email &&= '***'; console.log(user.email)",
      [`${EMAIL} possibly_masked`],
    ],
    [
      '&&= in a variable',
      "let e = user.email; e &&= '***'; console.log(e)",
      [`${EMAIL} possibly_masked`],
    ],
    [
      '||= with a text',
      "let e = user.email; e ||= 'x'; console.log(e)",
      [`${EMAIL} possibly_masked`],
    ],
    [
      '??= keeps both',
      'let e = user.email; e ??= user.phone; console.log(e)',
      [EMAIL, 'users.phone>console'],
    ],
    [
      'arithmetic',
      'console.log(Number(user.phone) % 100)',
      ['users.phone>console container_element'],
    ],
    [
      'arithmetic assignment',
      'let n = Number(user.phone); n -= 1; console.log(n)',
      ['users.phone>console container_element'],
    ],
    [
      'call in a computed key',
      'const o = { [maskUser(user)]: 1 }; console.log(user.email)',
      [MASKED],
    ],
    ['call in a computed method', 'input[maskUser(user)](); console.log(user.email)', [MASKED]],
    ['arguments', "arguments[0].email = '***'; console.log(user.email)", [CHANGED]],
    ['function that gives the object', 'maskUser(() => user); console.log(user.email)', [MASKED]],
    ['loop that certainly runs', "for (user.email of ['***']) {} console.log(user.email)", []],
    [
      'mask by name in a callback',
      'users.forEach(maskUser); console.log(users[0].email)',
      [MASKED],
    ],
    ['mask of a wrapped object', 'redact({ user }); console.log(user.email)', [MASKED]],
    [
      'unknown part after the value',
      'console.log({ e: user.email, ...input })',
      [`${EMAIL} possibly_masked`],
    ],
    ['unknown part before the value', 'console.log({ ...input, e: user.email })', [EMAIL]],
    [
      'list built by a callback',
      'const l: any[] = []; users.forEach((u) => l.push(u.email)); console.log(l)',
      [EMAIL],
    ],
    [
      'mask call, whole object',
      'scrubInPlace(user); console.log(user)',
      [`${WHOLE} changed_in_place possibly_masked`],
    ],
    ['mask call on a payload', 'const p = { e: user.email }; redact(p); console.log(p)', [MASKED]],
    ['mask call on an alias', 'const u = user; maskUser(u); console.log(user.email)', [MASKED]],
    ['mask call on a list', 'maskAll(users); console.log(users[0].email)', [MASKED]],
    ['call for its effect', 'await prepare(user); console.log(user.email)', [CHANGED]],
    ['call with a field only', 'await save(user.email); console.log(user.email)', [EMAIL]],
    [
      'replaced in a forEach',
      "users.forEach((u) => { u.email = '***' }); console.log(users[0].email)",
      [CHANGED],
    ],
    [
      'replaced in a later argument',
      'const p = { e: user.email }; console.log(p, void redact(p))',
      [MASKED],
    ],
    [
      'replaced by a comparator',
      "users.sort((a, b) => { b.email = '***'; return 0; }); console.log(users[0].email)",
      [CHANGED],
    ],
    [
      'replaced by a comparator of the file',
      'users.sort(order); console.log(users[0].email)',
      [CHANGED],
    ],
    [
      'replaced in a loop',
      "for (const u of users) u.email = '***'; for (const u of users) console.log(u.email)",
      [CHANGED],
    ],
    ['replaced by index', "users[0].email = '***'; console.log(users[0].email)", []],
    ['replaced through an alias', "const c = user; c.email = '***'; console.log(user.email)", []],
    [
      'perhaps the same object',
      "const c = input ? user : users[0]; c.email = '***'; console.log(user.email)",
      [CHANGED],
    ],
    [
      'a copy is another object',
      "const c = { ...user }; c.email = '***'; console.log(user.email)",
      [EMAIL],
    ],
    [
      'filled through an alias',
      'const b: any = {}; const r = { b }; b.e = user.email; console.log(r)',
      [EMAIL],
    ],
    ['replaced by a call', 'user.email = other(); console.log(user.email)', [CHANGED]],
    [
      'replaced later by a closure',
      "let v = user.email; const reset = () => { v = '' }; reset(); console.log(v)",
      [`${EMAIL} crosses_function`],
    ],
    [
      'changed before a closure runs',
      "user.email = '***'; return () => console.log(user.email)",
      [`${EMAIL} changed_in_place crosses_function`],
    ],
    [
      'member of an untyped object',
      'redact(input); console.log((input.user as User).email)',
      [MASKED],
    ],
    [
      'typed result of a call',
      'const safe: User = strip(user); console.log(safe.email)',
      [`${EMAIL} opaque_call`],
    ],
  ])('%s', (_, body, expected) => {
    expect(short(inside(body))).toEqual(expected);
  });

  it('follows a change of this.user', () => {
    const inClass = (body: string): string[] =>
      short(trace(`${HEAD}class A { constructor(private user: User) {} run() { ${body} } }`));
    expect(inClass("this.user.email = '***'; console.log(this.user.email)")).toEqual([]);
    expect(inClass('maskUser(this.user); console.log(this.user.email)')).toEqual([MASKED]);
    expect(inClass('console.log(this.user.email)')).toEqual([EMAIL]);
  });

  it('follows a change of a typed member', () => {
    const inOrder = (body: string): string[] =>
      short(
        trace(
          `${HEAD}interface Order { user: User } function run(order: Order, next: User) { ${body} }`,
        ),
      );
    expect(inOrder("order.user.email = '***'; console.log(order.user.email)")).toEqual([]);
    expect(inOrder('redact(order); console.log(order.user.email)')).toEqual([MASKED]);
    expect(
      inOrder("order.user.email = '***'; order.user = next; console.log(order.user.email)"),
    ).toEqual([EMAIL]);
  });

  it('looks at what a function of the same file does to its parameter', () => {
    const after = (fn: string): string[] =>
      short(
        trace(`${HEAD}${fn} function run(user: User) { wipe(user); console.log(user.email); }`),
      );
    expect(after("function wipe(u: any) { u.email = '***'; }")).toEqual([CHANGED]);
    expect(after('function wipe(u: any) { return u.id === 1; }')).toEqual([EMAIL]);
  });
});

/**
 * The rule behind the cases above: only operations named in `propagate.ts` keep what is known of an
 * object. Every kind of holder is combined with every way to hand it over or to write to it, and
 * none may leave a finding that claims to be followed.
 */
describe('flows: no unknown operation keeps a value followed', () => {
  interface Holder {
    setup?: string;
    /** The expression that is handed over. */
    name: string;
    read: string;
    /** Changes that only this kind of object has. `V` is the name. */
    own?: string[];
  }
  const HOLDERS: Record<string, Holder> = {
    model: { name: 'user', read: 'user.email', own: ['Object.assign(V, input)', 'V.email = f()'] },
    'list of models': {
      name: 'users',
      read: 'users[0].email',
      own: [
        'V.forEach((u) => { u.email = 1 })',
        'V.forEach(f)',
        'V[input] = f()',
        'f(V[0])',
        'V[0].wipe()',
      ],
    },
    'typed member': {
      name: 'order.user',
      read: 'order.user.email',
      own: ['f(order)', 'order.wipe()', 'f({ order })'],
    },
    'unknown object with a model': { name: 'order', read: 'order.user.email' },
    'cast member': { name: 'input', read: '(input.user as User).email' },
    'this.user': {
      name: 'this.user',
      read: 'this.user.email',
      own: ['this.wipe()', 'f(this)', 'run(() => this.wipe())', 'this.set(1)'],
    },
    object: {
      setup: 'const v: any = { e: user.email };',
      name: 'v',
      read: 'v.e',
      own: ['Object.assign(V, input)'],
    },
    'nested object': {
      setup: 'const v: any = { a: { e: user.email } };',
      name: 'v',
      read: 'v.a.e',
      own: ['f(V.a)', 'V.a.wipe()', 'const a = V.a; a.wipe()'],
    },
    'object with a model': {
      setup: 'const v = { user };',
      name: 'v',
      read: 'v.user.email',
      own: ['f(user)', 'user.wipe()'],
    },
    array: {
      setup: 'const v: any[] = [1, user.email];',
      name: 'v',
      read: 'v',
      own: [
        'V.pop()',
        'V.shift()',
        'V.splice(1, 1)',
        'V.fill(0)',
        'V.copyWithin(0, 1)',
        'V.length = 0',
        "V[input] = 'x'",
      ],
    },
    Map: {
      setup: "const v = new Map<string, any>([['e', user.email], ['n', 1]]);",
      name: 'v',
      read: "v.get('e')",
      own: ["V.delete('e')", 'V.delete(input)', 'V.clear()', "V.set('e', 1)", 'V.set(input, 1)'],
    },
    'Map with unknown keys': {
      setup: 'const v = new Map<string, any>(); for (const u of users) v.set(u.id, u.email);',
      name: 'v',
      read: 'v',
      own: ["V.delete('e')", 'V.delete(input)', 'V.clear()', "V.set('e', 1)", 'V.set(input, 1)'],
    },
    Set: {
      setup: 'const v = new Set([user.email]);',
      name: 'v',
      read: '[...v]',
      own: ['V.delete(input)', 'V.clear()'],
    },
    URLSearchParams: {
      setup: 'const v = new URLSearchParams({ e: user.email });',
      name: 'v',
      read: 'v.toString()',
      own: ["V.delete('e')", 'V.delete(input)', "V.set('e', 'x')", "V.set(input, 'x')"],
    },
    Headers: {
      setup: 'const v = new Headers({ e: user.email });',
      name: 'v',
      read: "v.get('e')",
      own: ["V.delete('e')", 'V.delete(input)', "V.set('e', 'x')"],
    },
    FormData: {
      setup: "const v = new FormData(); v.append('e', user.email);",
      name: 'v',
      read: "v.get('e')",
      own: ["V.delete('e')", 'V.delete(input)', "V.set(input, 'x')"],
    },
    URL: {
      setup: 'const v = new URL(`${CRM_URL}?e=${user.email}`);',
      name: 'v',
      read: 'v.href',
      own: [
        "V.search = ''",
        "V.href = 'x'",
        "V.searchParams.delete('e')",
        'const q = V.searchParams; q.delete(input)',
        'f(V.searchParams)',
      ],
    },
    'URL with a query': {
      setup: "const v = new URL(CRM_URL); v.searchParams.set('e', user.email);",
      name: 'v',
      read: 'v.toString()',
      own: ["V.search = ''", "V.searchParams.delete('e')", 'f(V.searchParams)'],
    },
    Request: {
      setup: 'const v = new Request(CRM_URL, { body: user.email });',
      name: 'v',
      read: 'v.body',
    },
    Error: {
      setup: 'const v: any = new Error(user.email);',
      name: 'v',
      read: 'v.message',
      own: ["V.message = 'x'"],
    },
  };
  const WAYS = [
    'f(V)',
    'await f(V)',
    'const r = f(V)',
    'f(1, V)',
    'f({ V2: V })',
    'f({ a: { b: V } })',
    'f([V])',
    'f(...[V])',
    'f(input ? V : 0)',
    'f(input || V)',
    'f(V as any)',
    'f`${V}`',
    'input && f(V)',
    'if (f(V)) g()',
    'try { f(V) } catch {}',
    'for (const x of [V]) f(x)',
    'await Promise.all([f(V), g()])',
    'new F(V)',
    'const m = new F(V); m.run()',
    'V.wipe()',
    'await (V as any).wipe(1)',
    '(V as any)[input]()',
    "(V as any)[input] = 'x'",
    'const w: any = V; f(w)',
    'const w: any = V; w.wipe()',
    'const { a } = { a: V }; f(a)',
    'let w; w = V; f(w)',
    '[V].forEach(f)',
    '[V].map(f)',
    '[V].forEach((x: any) => f(x))',
    '[V].forEach((x: any) => x.wipe())',
    'run(() => { f(V) })',
    'await tx(async () => { (V as any).wipe() })',
    "await tx(async () => { (V as any)[input] = 'x' })",
    'const c = () => { f(V) }; c()',
    'const c = () => { (V as any).wipe() }; run(c)',
    'function c() { f({ V2: V }) } c()',
    'const box: any = { V2: V }; box.wipe()',
    'input.x = V; input.flush()',
    'input.push(V)',
    "input.set('k', V)",
    'Object.defineProperty(V, input, {})',
    "Reflect.set(V, input, 'x')",
    'const s = Object.freeze({ V2: V }); f(s)',
    'const l = Array.from([V]); f(l)',
    'const l = [V].filter(Boolean); l.forEach(f)',
    'local(V)',
    'localAlias(V)',
    'localNested({ a: V })',
    '[V].forEach(localAlias)',
  ];
  const run = (holder: Holder, way: string, before = ''): FlowFinding[] => {
    const change = way.replace(/\bV\b/g, holder.name);
    return trace(`${HEAD}interface Order { user: User }
      function local(x: any) { f(x); }
      function localAlias(x: any) { const y = x; y[1] = 2; }
      function localNested({ a }: any) { a.wipe(); }
      class A { constructor(private user: User) {}
        async run(user: User, users: User[], order: Order, input: any) {
          ${holder.setup ?? ''} ${before} ${change}; console.log(${holder.read}); } }`);
  };

  it.each(Object.entries(HOLDERS))('%s', (_, holder) => {
    // Without a change the value is followed, so the empty lists below say something.
    expect(run(holder, '').map((f) => f.certainty)).toEqual(['followed']);
    expect(run(holder, 'g(1)').map((f) => f.certainty)).toEqual(['followed']);
    // Also when the value was looked at before the change.
    for (const before of ['', `void ${holder.read};`]) {
      const followed = [...WAYS, ...(holder.own ?? [])].filter((way) =>
        run(holder, way, before).some((f) => f.certainty === 'followed'),
      );
      expect(followed).toEqual([]);
    }
  });
});

/** Every entry of `known.ts`: hidden by another name, and given a function it must not trust. */
describe('flows: the forms of the known operations', () => {
  it('has at most one `*`, and only at the end: "the last letter repeats"', () => {
    const forms = [
      ...Object.values(KNOWN_FUNCTIONS),
      ...Object.values(KNOWN_CLASSES),
      ...Object.values(KNOWN_METHODS).flatMap((table) => Object.values(table)),
    ];
    expect(forms.length).toBeGreaterThan(50);
    for (const form of forms)
      expect(form.indexOf('*') === -1 || form.indexOf('*') === form.length - 1).toBe(true);
  });
});

describe('flows: the list of known operations', () => {
  const WRITER = "() => { user.email = '***'; return 1; }";
  const letters = (form: string): string[] => Array.from(form.replaceAll('*', ''));
  /** Certainty of `user.email` after `code`; what `code` itself hands over does not count. */
  const after = (code: string, head = ''): string[] =>
    trace(
      `${head}\n${HEAD}async function run(user: User, users: User[], input: any) {\n${code}\n;console.log(user.email); }`,
    )
      .filter((f) => f.sink.kind === 'console')
      .map((f) => f.certainty);
  const importFrom = (name: string, module: string): string => {
    const [root = '', ...rest] = name.split('.');
    // `import { format } from …` and `import util from …`
    return rest.length === 0 || root !== 'util'
      ? `import { ${root} } from '${module}';`
      : `import ${root} from '${module}';`;
  };
  const proven = (name: string): string =>
    name.startsWith('util.') ? importFrom(name, 'node:util') : '';

  it.each(Object.entries(KNOWN_FUNCTIONS))('%s(%s)', (name, form) => {
    expect(after(`${name}(user)`, proven(name))).toEqual(['followed']);
    // the same name from somewhere else
    expect(after(`${name}(user)`, importFrom(name, './mask'))).toEqual(['uncertain']);
    expect(after(`const ${name.split('.')[0]} = input; ${name}(user)`)).toEqual(['uncertain']);
    if (name.startsWith('util.')) {
      const member = name.slice(5);
      expect(after(`${member}(user)`, `import { ${member} } from 'util';`)).toEqual(['followed']);
      expect(after(`${member}(user)`, `import { ${member} } from './util';`)).toEqual([
        'uncertain',
      ]);
      expect(after(`${name}(user)`)).toEqual(['uncertain']);
    }
    // a function in every place, also one past the last
    for (let i = 0; i <= letters(form).length; i++) {
      const before = Array.from({ length: i }, (_, n) => (n === 0 ? 'user' : '1'));
      const call = (fn: string): string => `${name}(${[...before, fn].join(', ')})`;
      expect([i, ...after(call(WRITER), proven(name))]).toEqual([i, 'uncertain']);
      if ('ce'.includes(letters(form)[i] ?? '-'))
        expect([i, ...after(call('maskUser'), proven(name))]).toEqual([i, 'uncertain']);
    }
  });

  it.each(Object.entries(KNOWN_CLASSES))('new %s(%s)', (name, form) => {
    if (form !== '') expect(after(`const v = new ${name}(user)`)).toEqual(['followed']);
    expect(after(`const v = new ${name}(user)`, `import { ${name} } from './mask';`)).toEqual([
      'uncertain',
    ]);
    expect(
      after(`class ${name} { constructor(x: any) { f(x); } } const v = new ${name}(user)`),
    ).toEqual(['uncertain']);
    for (let i = 0; i <= letters(form).length; i++) {
      const before = Array.from({ length: i }, (_, n) => (n === 0 ? 'user' : '1'));
      expect(after(`const v = new ${name}(${[...before, WRITER].join(', ')})`)).toEqual([
        'uncertain',
      ]);
    }
  });

  const HOLDERS = {
    text: 'const v = user.name;',
    list: 'const v = [user];',
    map: "const v = new Map([['a', user]]);",
    url: "const v = new URL('/x', user.name);",
    unknown: 'const v = input; v.u = user;',
  } satisfies Record<keyof typeof KNOWN_METHODS, string>;
  const METHODS = Object.entries(KNOWN_METHODS).flatMap(([kind, methods]) =>
    Object.entries(methods).map(([name, form]): [string, string, string] => [kind, name, form]),
  );
  it.each(METHODS)('%s.%s(%s)', (kind, name, form) => {
    const setup = HOLDERS[kind as keyof typeof HOLDERS];
    if (kind !== 'unknown') {
      // `sort((a) => 1)`, `push(1)`: nothing happens to the user
      const plain = letters(form).map((letter) => (letter === 'c' ? '() => 1' : '1'));
      expect(after(`${setup} v.${name}(${plain.join(', ')})`)).toEqual(['followed']);
    }
    for (let i = 0; i <= letters(form).length; i++) {
      const before = Array.from({ length: i }, () => '1');
      const call = (fn: string): string => `${setup} v.${name}(${[...before, fn].join(', ')})`;
      expect([i, ...after(call(WRITER))]).toEqual([i, 'uncertain']);
      // the entries of a list are handed to the function; a text is copied
      if (letters(form)[i] === 'c' && kind !== 'text')
        expect([i, ...after(call('maskUser'))]).toEqual([i, 'uncertain']);
    }
    // The name proves nothing on an object that is not known to be one of these.
    expect(after(`input.${name}(user)`)).toEqual(['uncertain']);
    expect(after(`user.${name}()`)).toEqual(['uncertain']);
  });

  it('hands the list itself to a callback too', () => {
    expect(
      short(
        inside(
          "users.forEach((u, i, all) => { all[0].email = '***'; }); console.log(users[0].email)",
        ),
      ),
    ).toEqual([CHANGED]);
  });

  it('reads callbacks of module code as well', () => {
    const top = (code: string): string[] =>
      short(trace(`${HEAD}declare const users: User[]; ${code} console.log(users[0].email);`));
    expect(top('')).toEqual([EMAIL]);
    expect(top("users.forEach((u) => { u.email = '***'; });")).toEqual([CHANGED]);
    expect(top('users.forEach((u) => { input(u); });')).toEqual([CHANGED]);
  });
});

describe('flows: which function got the object', () => {
  const named = (body: string): (readonly string[] | undefined)[] =>
    inside(body).map((f) => f.changedBy);
  it.each<[string, string, (string[] | undefined)[]]>([
    ['function', 'if (isActive(user)) console.log(user.email)', [['isActive']]],
    ['method', 'input.cache.set(1, user); console.log(user.email)', [['input.cache.set']]],
    [
      'twice the same',
      'for (const u of users) { a(u); a(u); console.log(u.email) } a(users)',
      [['a']],
    ],
    ['two', 'a(user); b(user); console.log(user.email)', [['a', 'b']]],
    ['class', 'new Keeper(user); console.log(user.email)', [['Keeper']]],
    ['by name', 'users.forEach(check); console.log(users[0].email)', [['check']]],
    [
      'kept by an earlier call',
      'const k = new Keeper(user); user.phone = 1; k.run(); console.log(user.email)',
      [['Keeper']],
    ],
    ['key in brackets', "input['secret text'](user); console.log(user.email)", [undefined]],
    [
      'change in the code',
      'a(user); const c = input ? user : users[0]; c.email = 1; console.log(user.email)',
      [undefined],
    ],
    ['nothing before', 'console.log(user.email); a(user)', [undefined]],
  ])('%s', (_, body, expected) => {
    expect(named(body)).toEqual(expected);
  });

  it('sets no limit when the function is in the file and only reads', () => {
    const run = (fn: string): string[] =>
      short(
        trace(
          `${HEAD}${fn} function run(user: User) { if (isActive(user)) console.log(user.email); }`,
        ),
      );
    for (const body of [
      'return u.active && !u.blocked;',
      'return u.age > 18 && u.address.city !== input;',
      "if (!u.seen) return false; return typeof u.role === 'string';",
      'while (u.busy) wait(); return -u.age * 2;',
      'return u.admin ? 1 : 2;',
      'return `${u.first} ${u.last}`;',
      'return (u.a || u.b) === 1;',
    ]) {
      expect(run(`function isActive(u: any) { ${body} }`)).toEqual([EMAIL]);
      expect(run(`const isActive = (u: User) => { ${body} };`)).toEqual([EMAIL]);
    }
    for (const body of [
      'u.seen = 1;',
      'other(u);',
      'last = u;',
      'return u;',
      'return u.address;',
      'return u.a || u.b;',
      'return u.b && u.address;',
      'return input ? u.address : 1;',
      'u.mark();',
      'return u.address.lines.includes(1);',
      'arguments[0].email = 1;',
      "eval('u.email = 1');",
      'u.count++;',
      'tag`${u.address}`;',
      'return () => u.age > 1;',
      'return { u };',
      'return [...u];',
    ])
      expect(run(`let last; function isActive(u: any) { ${body} }`)).toEqual([CHANGED]);
    expect(run('function isActive(u: any, x = u) { x.email = 1; }')).toEqual([CHANGED]);
    expect(run('function isActive({ address }: any) { address.city = 1; }')).toEqual([CHANGED]);
    expect(run('function isActive(...u: any[]) { u[0].email = 1; }')).toEqual([CHANGED]);
  });

  /** A part of the parameter gets another name in every way, and then it is written to. */
  it('trusts no function that gives a part of its parameter another name', () => {
    const PART = 'o.user';
    const NAMES = [
      'const x = P; W',
      'let x; x = P; W',
      'var x = P; W',
      'const { user: x } = o; W',
      'let x; ({ user: x } = o); W',
      'const [x] = [P]; W',
      'const { a: x } = { a: P }; W',
      'const x = { a: P }.a; W',
      'const x = cond ? P : 0; W',
      'const x = P || 0; W',
      'const x = P ?? 0; W',
      'const x = cond && P; W',
      'const x = (0, P); W',
      'const x = P as any; W',
      'const x = P!; W',
      'for (const x of [P]) { W }',
      'for (let x = P; ; ) { W; break }',
      '[P].forEach((x: any) => { W })',
      'const g = () => P; const x = g(); W',
      'function g() { return P } const x = g(); W',
      'function g(x = P) { W } g()',
      '(function (x) { W })(P)',
      '((x) => { W })(P)',
      'held = P; const x = held; W',
      'held.x = P; const x = held.x; W',
      'const b = { get a() { return P } }; const x = b.a; W',
      'class K { x = P } const { x } = new K(); W',
      'const x = Object.freeze(P); W',
      'const x = id(P); W',
      'const x = new Proxy(P, {}); W',
      'try { throw P } catch (x) { W }',
      'Promise.resolve(P).then((x) => { W })',
      'const all = o; const x = all.user; W',
      'const { ...all } = o; const x = all.user; W',
      'const x = arguments[0].user; W',
      'const x = o[cond]; W',
    ];
    const CHANGES = [
      "x.email = '***'",
      'x[cond] = 1',
      'x.email += 1',
      'delete x.email',
      'wipe(x)',
      'x.wipe()',
      'Object.assign(x, cond)',
      '[x.email] = [1]',
      '({ a: x.email } = cond)',
    ];
    const WHOLE_BODIES = [
      "o.user.email = '***'",
      "Object.freeze(P).email = '***'",
      'Promise.resolve(P).then(maskUser)',
      '[P].forEach(maskUser)',
      'tag`${P}`',
      'held = P; later()',
    ];
    const bodies = [
      ...NAMES.flatMap((way) => CHANGES.map((change) => way.replace('W', change))),
      ...WHOLE_BODIES,
    ].map((body) => body.replaceAll('P,', `${PART},`).replace(/\bP\b/g, PART));
    const HEADS: [string, string][] = [
      ['function prepare(o: any) {', '}'],
      ['const prepare = (o: any) => {', '};'],
      ['const prepare = function (o: any) {', '};'],
    ];
    const followed: string[] = [];
    const check = (fn: string, use: string): void => {
      const code = `${HEAD}interface Order { user: User } let held: any, cond: any; ${fn}
        function run(order: Order, user: User) { ${use} }`;
      if (trace(code).some((found) => found.certainty === 'followed')) followed.push(fn);
    };
    for (const body of bodies)
      for (const [open, close] of HEADS) {
        check(`${open} ${body} ${close}`, 'prepare(order); console.log(order.user.email);');
        check(
          `${open} ${body} ${close}`,
          'const p = { user: { email: user.email } }; prepare(p); console.log(p);',
        );
      }
    // a part that comes back, and parts taken in the list of parameters
    const back = 'const p = { user: { email: user.email } }; prepare(p).email = 1; console.log(p);';
    check('const prepare = (o: any) => o.user;', back);
    check('function prepare(o: any) { return o.user; }', back);
    check('function prepare(o: any) { return o.user ?? o; }', back);
    for (const head of [
      '{ user: x }: any',
      'o: any, x = o.user',
      '{ user: x } = held',
      '...[{ user: x }]: any',
    ])
      check(
        `function prepare(${head}) { x.email = 1; }`,
        'prepare(order); console.log(order.user.email);',
      );
    expect(followed).toEqual([]);
    // the same frame with a body that only reads
    check(
      'function prepare(o: any) { return !o.user.active; }',
      'prepare(order); console.log(order.user.email);',
    );
    expect(followed).toHaveLength(1);
  });
});

/** Text that leaves the content out, for every object whose content is not plain properties. */
describe('flows: objects written as text', () => {
  const CLOSED: Record<string, string> = {
    Map: "const v: any = new Map([['e', user.email]]);",
    'Map, unknown key': 'const v: any = new Map(); v.set(input, user.email);',
    Set: 'const v: any = new Set([user.email]);',
    WeakMap: 'const v: any = new WeakMap(); v.set(user, user.email);',
    WeakSet: 'const v: any = new WeakSet(); v.add(user);',
    Headers: 'const v: any = new Headers({ e: user.email });',
    FormData: "const v: any = new FormData(); v.append('e', user.email);",
    Request: 'const v: any = new Request(CRM_URL, { body: user.email });',
    'iterator of a Map': "const v: any = new Map([['e', user.email]]).values();",
    'entries of a Map': "const v: any = new Map([['e', user.email]]).entries();",
    'iterator of a list': 'const v: any = [user.email].values();',
    'entries of a Set': 'const v: any = new Set([user.email]).entries();',
    'own toJSON and toString':
      'const v: any = { e: user.email, toJSON() { return 1; }, toString() { return 1; } };',
    'own arrow functions': 'const v: any = { e: user.email, toJSON: () => 1, toString: () => 1 };',
    'own getters':
      'const v: any = { e: user.email, get toJSON() { return f; }, get toString() { return f; } };',
    'own toPrimitive':
      'const v: any = { e: user.email, toJSON: f, [Symbol.toPrimitive]() { return 1; } };',
    'added later': 'const v: any = { e: user.email }; v.toJSON = f; v.toString = f;',
    'added by assign':
      'const v: any = Object.assign({ e: user.email }, { toJSON: f, toString: f });',
    'added by spread':
      'const own = { toJSON: f, toString: f }; const v: any = { e: user.email, ...own };',
    'one of two': "const v: any = input ? new Map([['e', user.email]]) : [user.email];",
    'copy of a Map': "const v: any = structuredClone(new Map([['e', user.email]]));",
    'frozen Set': 'const v: any = Object.freeze(new Set([user.email]));',
  };
  const TEXTS = [
    'String(v)',
    '`${v}`',
    "'' + v",
    "v + ''",
    'v.toString()',
    'JSON.stringify(v)',
    'JSON.stringify({ a: v })',
    'JSON.stringify([v])',
    'JSON.stringify({ a: { b: [v] } })',
    'JSON.parse(JSON.stringify(v))',
    '[v].join()',
    '[v].toString()',
    'String([v])',
    '`${[v]}`',
    'encodeURIComponent(v)',
    'btoa(v)',
    "'x'.concat(v)",
    "'x'.replace('x', v)",
    'new String(v)',
    'new Error(v).message',
    'new URLSearchParams({ a: v }).toString()',
    'new URL(v, CRM_URL).href',
  ];
  it.each(Object.entries(CLOSED))('%s', (_, setup) => {
    const followed = TEXTS.filter((text) =>
      inside(`${setup} console.log(${text})`).some((f) => f.certainty === 'followed'),
    );
    expect(followed).toEqual([]);
    for (const send of [
      'axios.post(CRM_URL, v)',
      'axios.post(CRM_URL, { a: v })',
      'logger.info({ a: v })',
    ])
      if (!/^const v: any = new (?:Headers|FormData|Request)/.test(setup))
        expect(inside(`${setup} ${send}`).filter((f) => f.certainty === 'followed')).toEqual([]);
  });

  it.each<[string, string, string[]]>([
    ['console shows a Map', "console.log(new Map([['e', user.email]]))", [EMAIL]],
    ['inspect shows a Map', "console.log(new Map([['e', user.email]]), 1)", [EMAIL]],
    [
      'entries in a new list',
      "console.log(JSON.stringify([...new Map([['e', user.email]]).values()]))",
      [EMAIL],
    ],
    ['Array.from', 'console.log(JSON.stringify(Array.from(new Set([user.email]))))', [EMAIL]],
    ['query as text', 'console.log(`${new URLSearchParams({ e: user.email })}`)', [EMAIL]],
    ['query in JSON', 'console.log(JSON.stringify(new URLSearchParams({ e: user.email })))', []],
    ['URL in JSON', 'console.log(JSON.stringify(new URL(user.email)))', [EMAIL]],
    ['error as text', 'console.log(`${new Error(user.email)}`)', [EMAIL]],
    ['error in JSON', 'console.log(JSON.stringify(new Error(user.email)))', []],
    ['copy of an error', 'console.log({ ...new Error(user.email) })', []],
    ['copy of a Map', "console.log({ ...new Map([['e', user.email]]) })", []],
    [
      'entries of a Map as an object',
      "console.log(Object.entries(new Map([['e', user.email]])))",
      [],
    ],
    [
      'form in a request',
      "const v = new FormData(); v.append('e', user.email); axios.post(CRM_URL, v)",
      ['users.email>http'],
    ],
    ['list as text', 'console.log(String([user.email]))', [EMAIL]],
    ['object as text', 'console.log(String({ e: user.email }))', [`${EMAIL} opaque_call`]],
  ])('%s', (_, body, expected) => {
    expect(short(inside(body))).toEqual(expected);
  });
});

describe('flows: promises', () => {
  it.each<[string, string, string[]]>([
    ['then', 'p.then((u) => console.log(u.email))', [EMAIL]],
    ['await', 'const u = await p; console.log(u.email)', [EMAIL]],
    ['await in a pattern', 'const { email } = await p; console.log(email)', [EMAIL]],
    ['await in place', 'console.log((await p).email)', [EMAIL]],
    [
      'then with a function by name',
      'const u = await p.then(strip); console.log(u.email)',
      [`${EMAIL} opaque_call`],
    ],
    ['not awaited', 'console.log((p as any).email)', []],
    [
      'Promise.all',
      'const [u, n] = await Promise.all([p, count()]); console.log(n, u.email)',
      [EMAIL],
    ],
    ['Promise.race', 'const u = await Promise.race([p, p]); console.log(u.email)', [EMAIL]],
    [
      'Promise.allSettled',
      'const [u] = await Promise.allSettled([p]); console.log(u.status, u.value.email)',
      [EMAIL],
    ],
    ['Promise.resolve', 'Promise.resolve(p0).then((u) => console.log(u.email))', [EMAIL]],
  ])('%s', (_, body, expected) => {
    const code = `${HEAD}async function run(p: Promise<User>, p0: User) { ${body} }`;
    expect(short(trace(code))).toEqual(expected);
  });
});

describe('flows: loggers', () => {
  const LOGGER = 'users.email>logger';
  it.each<[string, string, string[]]>([
    ['method', "logger.info('x', user.email)", [LOGGER]],
    ['object', 'logger.warn({ email: user.email })', [LOGGER]],
    ['child', 'const log = logger.child({ a: 1 }); log.info(user.email)', [LOGGER]],
    ['child in a chain', 'logger.child({}).info(user.email)', [LOGGER]],
    ['bindings of a child', 'logger.child({ email: user.email })', [LOGGER]],
    ['alias', 'const log = logger; log.info(user.email)', [LOGGER]],
    ['method taken off', 'const { info } = logger; info(user.email)', [LOGGER]],
    ['console method taken off', 'const log = console.log; log(user.email)', [EMAIL]],
    ['globalThis.console', 'globalThis.console.log(user.email)', [EMAIL]],
    ['call()', 'console.log.call(console, user.email)', [EMAIL]],
    ['not logging', 'logger.isLevelEnabled(user.email)', []],
    ['not configured', 'audit.info(user.email)', []],
    [
      'local object of that name',
      'const logger = { info: (x: string) => x }; logger.info(user.email)',
      [],
    ],
    ['local function of that name', 'function logger(x: string) {} logger(user.email)', []],
    ['shadowed console', 'const console = { log(x: string) {} }; console.log(user.email)', []],
    ['parameter called console', 'users.forEach((console: any) => console.log(user.email))', []],
  ])('%s', (_, body, expected) => {
    expect(short(inside(body))).toEqual(expected);
  });

  it('treats a masking format of winston as a possible mask of every entry', () => {
    const entry = (format: string): string[] =>
      short(
        trace(`interface User { email: string }
          const maskPii = winston.format((i) => ({ ...i, email: '***' }));
          const logger = winston.createLogger({ format: ${format} });
          function run(user: User) { logger.info(\`x \${user.email}\`); }`),
      );
    expect(entry('winston.format.combine(maskPii(), winston.format.json())')).toEqual([
      `${LOGGER} possibly_masked`,
    ]);
    expect(entry('winston.format.json()')).toEqual([LOGGER]);
    expect(entry('winston.format.printf((i) => i.message)')).toEqual([LOGGER]);
  });

  it('knows a bound method', () => {
    expect(short(inside('const log = logger.info.bind(logger); log(user.email)'))).toEqual([
      LOGGER,
    ]);
  });

  it('knows an injected logger', () => {
    const code = `${HEAD}class A { constructor(private logger: L) {} run(user: User) { this.logger.info(user.email) } }`;
    expect(short(trace(code))).toEqual([LOGGER]);
  });

  it.each([
    "redact: ['email']",
    'serializers: { user: f }',
    'mixin: () => ({})',
    'formatters: { log: (o) => f(o) }',
    'formatters: { log(o) { return f(o) } }',
    'hooks: { logMethod(args, method) { method.apply(this, f(args)) } }',
  ])('treats %s of pino as a possible mask', (options) => {
    const code = `interface User { email: string }
      const logger = pino({ ${options} });
      function run(user: User) { logger.info({ email: user.email }); }`;
    expect(short(trace(code))).toEqual([`${LOGGER} possibly_masked`]);
    expect(short(trace(code.replace(options, "level: 'info', formatters: { level: f }")))).toEqual([
      LOGGER,
    ]);
  });

  it('treats redact paths as a possible mask of objects, not of message text', () => {
    const code = `interface User { email: string }
      const logger = pino({ redact: ['email'] });
      const log = logger.child({});
      function run(user: User) { log.info({ email: user.email }); }
      function text(user: User) { log.info(\`to \${user.email}\`); }`;
    expect(short(trace(code))).toEqual([LOGGER, `${LOGGER} possibly_masked`]);
  });
});

describe('flows: HTTP client', () => {
  const to = (f: FlowFinding | undefined): string =>
    f ? [f.source.fieldId, f.sink.recipient, f.sink.recipientName, ...f.limits].join(' ') : 'none';
  const KNOWN = 'users.email external_service kurier';
  const UNKNOWN = 'users.email unknown  dynamic_target';

  it.each<[string, string, string]>([
    ['body', 'axios.post(COURIER_URL, { email: user.email })', KNOWN],
    ['path after the target', 'axios.post(`${COURIER_URL}/orders`, { email: user.email })', KNOWN],
    ['target + path', "axios.post(COURIER_URL + '/orders', { email: user.email })", KNOWN],
    ['path segment', 'axios.get(`${COURIER_URL}/users/${user.email}`)', KNOWN],
    ['query', 'axios.get(COURIER_URL, { params: { q: user.email } })', KNOWN],
    ['headers', "axios.get(COURIER_URL, { headers: { 'x-user': user.email } })", KNOWN],
    ['request object', 'axios.request({ url: COURIER_URL, data: { e: user.email } })', KNOWN],
    [
      'request object in a constant',
      'const r = { url: COURIER_URL, data: user.email }; axios(r)',
      KNOWN,
    ],
    ['baseURL', "axios.request({ baseURL: COURIER_URL, url: '/o', data: user.email })", KNOWN],
    [
      'instance',
      "const api = axios.create({ baseURL: COURIER_URL }); api.post('/o', user.email)",
      KNOWN,
    ],
    ['new URL', "axios.post(new URL('/o', COURIER_URL).toString(), user.email)", KNOWN],
    ['URL in a constant', 'const url = `${COURIER_URL}/o`; axios.post(url, user.email)', KNOWN],
    ['environment variable', 'axios.post(process.env.COURIER_URL, user.email)', KNOWN],
    ['own system', 'axios.put(CRM_URL, user.email)', 'users.email own_service crm'],
    ['literal address', "axios.post('https://canary.example/x?t=1', user.email)", UNKNOWN],
    ['run-time address', 'axios.post(input.url, user.email)', UNKNOWN],
    [
      'variable address',
      'let url = COURIER_URL; url = input; axios.post(url, user.email)',
      UNKNOWN,
    ],
    [
      'host before the target',
      'axios.post(`https://x.example/${COURIER_URL}`, user.email)',
      UNKNOWN,
    ],
    ['name of a prototype key', 'axios.post(constructor, user.email)', UNKNOWN],
    [
      'parameter named like a target',
      'input.map((COURIER_URL: any) => axios.post(COURIER_URL, user.email))',
      UNKNOWN,
    ],
    ['not a request', 'axios.isAxiosError(user.email)', 'none'],
    ['another client', 'got.post(COURIER_URL, user.email)', 'none'],
    ['local function of that name', 'const axios = (x: string) => x; axios(user.email)', 'none'],
  ])('%s', (_, body, expected) => {
    const findings = inside(body);
    expect(findings.length).toBeLessThanOrEqual(1);
    expect(to(findings[0])).toBe(expected);
  });

  const OPEN = `${KNOWN} dynamic_target`;
  it.each<[string, string, string]>([
    ['origin in the body', "api.post('/s', { origin: CRM_URL, e: user.email })", KNOWN],
    ['host in the body', "api.post('/s', { host: input.city, e: user.email })", KNOWN],
    ['baseUrl in the body', "api.post('/s', { baseUrl: CRM_URL, e: user.email })", KNOWN],
    ['url in the body', "api.post('/s', { url: CRM_URL, e: user.email })", KNOWN],
    [
      'baseURL in the settings',
      "api.post('/s', user.email, { baseURL: CRM_URL })",
      'users.email own_service crm',
    ],
    ['settings that cannot be read', "api.post('/s', user.email, input)", OPEN],
    ['spread in the settings', "api.post('/s', user.email, { ...input })", OPEN],
    ['suffix of the host', 'axios.post(`${COURIER_URL}${input}`, user.email)', OPEN],
    ['client without a base', "axios.post('/s', { host: CRM_URL, e: user.email })", UNKNOWN],
    [
      'request changed later',
      'const r: any = { url: COURIER_URL, data: user.email }; r.url = input; axios(r)',
      OPEN,
    ],
    ['condition', 'axios.post(input ? COURIER_URL : CRM_URL, user.email)', UNKNOWN],
  ])('address: %s', (_, body, expected) => {
    const findings = inside(`const api = axios.create({ baseURL: COURIER_URL }); ${body}`);
    expect(findings.map(to)).toEqual([expected]);
  });

  it.each<[string, string, string]>([
    ['body', 'fetch(COURIER_URL, { body: JSON.stringify({ e: user.email }) })', KNOWN],
    [
      'form',
      "const p = new URLSearchParams(); p.set('e', user.email); fetch(COURIER_URL, { body: p })",
      KNOWN,
    ],
    ['encoded path', 'fetch(`${COURIER_URL}/${encodeURIComponent(user.email)}`)', KNOWN],
    [
      'shadowed fetch',
      'function fetch(a: any, b: any) {} fetch(COURIER_URL, { body: user.email })',
      'none',
    ],
  ])('fetch: %s', (_, body, expected) => {
    expect(to(inside(body, FETCH)[0])).toBe(expected);
  });

  it('adds both limits for a whole object sent to an unknown address', () => {
    expect(short(inside('axios.post(input, user)'))).toEqual([
      'users.*>http dynamic_target whole_object',
    ]);
  });
});

describe('flows: what is not claimed', () => {
  it.each<[string, string, string[]]>([
    ['unrelated object', 'console.log(input.email, order.email)', []],
    ['shadowed name', 'input.map((user: any) => console.log(user.email))', []],
    ['block variable of the same name', '{ const user = input; console.log(user.email) }', []],
    ['nothing reaches a sink', 'const e = user.email; save(e)', []],
    ['condition only', "if (user.email) console.log('has e-mail')", []],
  ])('%s', (_, body, expected) => {
    expect(short(inside(body))).toEqual(expected);
  });

  it('shows a visible hand-over to a function of the same file', () => {
    const code = `${HEAD}
      function report(to: string, note: string) { console.log(to); }
      const send = ({ email }: any) => axios.post(COURIER_URL, { email });
      function run(user: User) { report(user.email, user.phone); send(user); }`;
    const findings = trace(code);
    expect(short(findings)).toEqual([
      `${EMAIL} crosses_function`,
      'users.email>http crosses_function',
    ]);
    expect(findings.every((f) => f.certainty === 'uncertain')).toBe(true);
  });

  it('does not report twice when the other function has a typed parameter', () => {
    const code = `${HEAD}
      function report(user: User) { console.log(user.email); }
      function run(user: User) { report(user); }`;
    expect(short(trace(code))).toEqual([EMAIL]);
  });
});

describe('flows: size of the input', () => {
  it('reads a sum of twenty thousand parts', () => {
    const parts = Array.from({ length: 20_000 }, () => "'a'").join(' + ');
    expect(
      short(inside(`console.log(user.email + ${parts}); run(() => user.phone + ${parts});`)),
    ).toEqual([EMAIL]);
  });

  it('reads long and repetitive code in reasonable time', () => {
    const long = Array.from({ length: 300 }, () => "'a'").join(' + ');
    const nested = Array.from({ length: 8 }, () => 'while (input) { b = a; a = user.email;').join(
      ' ',
    );
    const boxes = Array.from({ length: 25 }, () => 'o = { a: o, b: o };').join(' ');
    const body = `console.log(${long} + user.email);
      let a, b; ${nested} ${'}'.repeat(8)} console.log(b);
      let o: any = user.email; ${boxes} console.log(o);`;
    const started = performance.now();
    expect(short(inside(body))).toEqual([
      EMAIL,
      EMAIL,
      // nested deeper than is kept apart
      `${EMAIL} container_element`,
    ]);
    expect(performance.now() - started).toBeLessThan(5000);
  });
});

describe('flows: rendering', () => {
  const analysis = (findings: FlowFinding[], incomplete: string[] = []): FlowAnalysis => ({
    version: 1,
    findings,
    filesAnalysed: 3,
    incomplete,
  });
  const sample = inside(
    [
      "axios.post(COURIER_URL, { email: user.email, note: 'CANARY_LITERAL' })",
      "axios.post('https://canary.example/p?token=CANARY_QUERY', user.phone)",
      'console.log(user)',
      'console.log(user.email)',
      'console.log(user.email)',
    ].join('\n'),
  );

  it('writes field, place, recipient and question in this order', () => {
    const text = renderFlowsMarkdown(analysis(sample));
    expect(text).toContain(
      '- pole `users.email` → zapytanie HTTP, `src/app.tsx:6` → zewnętrzna firma `kurier` → Czy `kurier` ma dostawać pole `users.email` i na jakiej umowie?',
    );
    expect(text).toContain(
      '→ odbiorca nieustalony → Kto w tym miejscu dostaje pole `users.phone`?',
    );
    expect(text).toContain(
      '- pola obiektu `users` → konsola, `src/app.tsx:8` → dziennik aplikacji',
    );
    expect(text).toContain('Sprawdzone: 3 pliki. Do przejrzenia: 5 pytań.');
    expect(text).not.toContain('users.*');
  });

  it('carries no literal, address or accusation', () => {
    const out =
      renderFlowsMarkdown(analysis(sample)) + JSON.stringify(flowSarifResults(analysis(sample)));
    expect(out).not.toMatch(/canary|https?:|token=|wyciek/i);
  });

  it('keeps names with Markdown in them inside the code span', () => {
    const [first] = sample;
    if (!first) throw new Error('no sample');
    const text = renderFlowsMarkdown(
      analysis(
        [{ ...first, source: { ...first.source, fieldId: 'a`b\n# x|$&{n}' } }],
        ['x`\n- y.ts'],
      ),
    );
    expect(text).toContain("`a'b\\n# x\\|$&{n}`");
    expect(text).toContain("- `x'\\n- y.ts`");
    expect(text.split('\n').filter((line) => line.startsWith('#'))).toHaveLength(1);
  });

  it('tells an ordinary call before the sink from a real doubt', () => {
    const text = renderFlowsMarkdown(
      analysis([
        ...inside('if (isActive(user)) console.log(user.email)'),
        ...inside('a(user); input.b(user); console.log(user)'),
        ...inside('maskUser(user); console.log(user.email)'),
      ]),
    );
    const doubts = text.split('\n').filter((line) => line.startsWith('  - '));
    expect(doubts).toEqual([
      '  - Niepewne: przekazywany jest obiekt, a nie pojedyncze pole.',
      '  - Wcześniej obiekt dostały funkcje `a`, `input.b`; sprawdź, czy go nie zmieniają.',
      '  - Wcześniej obiekt dostała funkcja `isActive`; sprawdź, czy go nie zmienia.',
      '  - Niepewne: część danych może być zamaskowana albo usunięta, trzeba to sprawdzić.',
      '  - Wcześniej obiekt dostała funkcja `maskUser`; sprawdź, czy go nie zmienia.',
    ]);
  });

  it('says what an empty result means', () => {
    const text = renderFlowsMarkdown(analysis([]));
    expect(text).toContain('Nie znaleziono przekazania');
    expect(text).toContain('Brak pozycji nie dowodzi');
  });

  it('uses the right case after the verb', () => {
    const text = renderFlowsMarkdown(
      analysis([
        ...inside('axios.post(CRM_URL, user.email)'),
        ...inside('axios.post(CRM_URL, user)'),
      ]),
    );
    expect(text).toContain('Do czego `crm` potrzebuje pola `users.email`?');
    expect(text).toContain('Do czego `crm` potrzebuje pól obiektu `users`?');
  });

  it('writes file names as URIs in SARIF', () => {
    const [first] = sample;
    if (!first) throw new Error('no sample');
    const location = { file: 'src/żółć #1/[id] 100%.ts', line: 1 };
    const [result] = flowSarifResults(analysis([{ ...first, sink: { ...first.sink, location } }]));
    const { uri } = result?.locations[0]?.physicalLocation.artifactLocation ?? { uri: '' };
    expect(uri).toMatch(/^[\w./%-]+$/);
    expect(decodeURIComponent(uri)).toBe(location.file);
  });

  it('gives SARIF notes whose fingerprints survive moved code', () => {
    const prints = (findings: FlowFinding[]): (string | undefined)[] =>
      flowSarifResults(analysis(findings)).map((r) => r.partialFingerprints['stonekeepFlow/v1']);
    const moved = sample.map((f) => ({
      ...f,
      sink: { ...f.sink, location: { ...f.sink.location, line: f.sink.location.line + 10 } },
    }));
    expect(prints(moved.reverse())).toEqual(prints(sample));
    expect(new Set(prints(sample)).size).toBe(sample.length);
    const [result] = flowSarifResults(analysis(sample));
    expect(result).toMatchObject({ ruleId: 'stonekeep/data-flow', level: 'note' });
    expect(result?.codeFlows[0]?.threadFlows[0]?.locations).toHaveLength(2);
    expect(FLOW_SARIF_RULE.id).toBe(result?.ruleId);
  });
});
