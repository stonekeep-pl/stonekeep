/** One pair of names in the code can mean fields of several tables. All of them have to be named. */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  analysePaths,
  applyDecisions,
  decide,
  openFindings,
  parseDecisions,
  renderPaths,
  renderPathsForClient,
  resolveConfig,
  type DataMap,
  type PathReport,
} from '../src/index.js';

let root: string;
beforeEach(() => (root = mkdtempSync(join(tmpdir(), 'stonekeep-fields-'))));
afterEach(() => rmSync(root, { recursive: true, force: true }));

/** `auth.users.email` → table `users` in the schema `auth`, as the data map writes it. */
const mapOf = (...ids: string[]): DataMap => ({
  version: 1,
  fields: ids.map((id) => {
    const [field = '', entity = ''] = id.split('.').reverse();
    return {
      id,
      entity,
      field,
      category: field === 'phone' || field === 'email' ? 'contact' : 'identity',
      confidence: 0.9,
      rule: 'test',
      source: 'sql',
      location: { file: 'db/1.sql', line: 1 },
    } as DataMap['fields'][number];
  }),
});
const CODE = `import { PrismaClient } from '@prisma/client';
const prisma = new PrismaClient();
export async function wyslij(id: number) {
  const user = await prisma.users.findUnique({ where: { id } });
  await fetch(process.env.KURIER_URL!, { method: 'POST', body: JSON.stringify({ e: user.email }) });
}
`;
async function run(map: DataMap, code = CODE, models: Record<string, string> = {}) {
  writeFileSync(join(root, 'a.ts'), code);
  const { ruleSet } = resolveConfig(root, {});
  return analysePaths({
    root,
    config: {
      organization: 'agencja',
      project: 'sklep',
      models,
      targets: { KURIER_URL: { name: 'kurier', kind: 'external_service' } },
    },
    map,
    ruleSet,
  });
}
const TODAY = '2026-12-20';
const by = {
  owner: 'Anna Testowa',
  reason: 'Kurier pisze do klienta',
  until: '2027-06-30',
  today: TODAY,
};
const TWO = mapOf('app.users.email', 'app.users.surname', 'auth.users.email');

describe('a field of two tables with one name', () => {
  it('is one finding with both ids, and stays certain', async () => {
    const r = await run(TWO);
    expect(r.findings).toHaveLength(1);
    const [f] = r.findings;
    expect(f?.source.fieldIds).toEqual(['app.users.email', 'auth.users.email']);
    expect(f?.source.ambiguous).toBe(true);
    expect(f?.certainty).toBe('followed');
    // the id does not depend on the map, so old decisions still find their path
    expect((await run(mapOf('users.email'))).findings[0]?.id).toBe(f?.id);
    expect(renderPaths(r)).toContain('`app.users.email` lub `auth.users.email`');
    expect(renderPathsForClient(r)).toContain('`app.users.email` lub `auth.users.email`');
  });

  it('one table, no table and a request', async () => {
    const one = (await run(mapOf('users.email'))).findings[0]?.source;
    expect(one?.fieldIds).toEqual(['users.email']);
    expect(one).not.toHaveProperty('ambiguous');
    const none = (await run({ version: 1, fields: [] })).findings[0]?.source;
    expect(none?.fieldIds).toEqual([]);
    const request = await run(
      mapOf('app.request.email', 'auth.request.email'),
      `export function h(req: import('express').Request) { console.log(req.body.email); }`,
    );
    expect(request.findings.map((f) => [f.source.field, f.source.fieldIds])).toEqual([
      ['email', []],
    ]);
  });

  it('a whole record means every field of every table of that name', async () => {
    const code = CODE.replace('{ e: user.email }', 'user');
    const r = await run(TWO, code);
    const all = new Set(r.findings.flatMap((f) => f.source.fieldIds));
    expect([...all].sort()).toEqual(['app.users.email', 'app.users.surname', 'auth.users.email']);
  });

  it('`User` of one source and `users` of another; a type named in the configuration settles it', async () => {
    const map = mapOf('User.email', 'users.email');
    expect((await run(map)).findings[0]?.source).toMatchObject({
      fieldIds: ['User.email', 'users.email'],
      ambiguous: true,
    });
    const chosen = (await run(map, CODE, { users: 'users' })).findings[0]?.source;
    expect(chosen?.fieldIds).toEqual(['users.email']);
  });
});

describe('a decision counts for the fields it was made for', () => {
  const judge = async (
    map: DataMap,
    change: (d: Record<string, unknown>) => void = () => undefined,
    now = map,
  ) => {
    const before = await run(map);
    const [made] = decide(before, before.findings[0]?.id ?? '', by);
    const raw = { ...made } as Record<string, unknown>;
    change(raw);
    const { decisions } = parseDecisions({ version: 1, decisions: [raw] }, 'test');
    const r: PathReport = await run(now);
    applyDecisions(r, decisions, TODAY);
    return {
      open: openFindings(r).length,
      ignored: r.decisions?.ignored.map((x) => x.why),
      raw,
      r,
    };
  };
  const withoutIds = (d: Record<string, unknown>) => {
    delete d.fieldIds;
  };

  it('keeps both ids and covers both', async () => {
    const { raw, open } = await judge(TWO);
    expect(raw.fieldIds).toEqual(['app.users.email', 'auth.users.email']);
    expect(open).toBe(0);
  });

  it('asks again when the path can now mean a table that nobody agreed to', async () => {
    const { open, ignored, r } = await judge(mapOf('app.users.email'), undefined, TWO);
    expect([open, ignored]).toEqual([1, ['other_fields']]);
    expect(renderPaths(r)).toContain('potrzebna jest nowa decyzja');
  });

  it('a table that went away does not matter', async () => {
    expect((await judge(TWO, undefined, mapOf('auth.users.email'))).open).toBe(0);
  });

  it('an old decision without ids asks again only where several tables are possible', async () => {
    expect((await judge(TWO, withoutIds)).ignored).toEqual(['other_fields']);
    expect((await judge(mapOf('users.email'), withoutIds)).open).toBe(0);
  });
});
