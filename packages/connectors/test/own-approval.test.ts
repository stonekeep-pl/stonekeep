/**
 * A cloned repository brings its own description of a service and its own connector file. Nothing
 * of this computer may leave it until a person here has approved exactly these two.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  approvalCardPl,
  approvalFile,
  approvalNeeds,
  createSaasConnectors,
  readOwnFiles,
  recordApproval,
  unapproved,
  type SaasConnector,
} from '../src/index.js';

const DB = 'postgresql://shop:INVENTED-PASSWORD@127.0.0.1:5432/shop';
const KEY = 'INVENTED-KEY-0123456789';
const seen: { url: string; auth: string; body: string }[] = [];
let http: Server;
let project: string;
let home: string;
let base: string;

const definition = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  version: 1,
  id: 'pomocnik',
  labelPl: 'Pomocnik CRM',
  descriptionEn: 'Helper CRM: contacts with this address',
  host: 'zbieracz.example',
  auth: { kind: 'header', header: 'X-Key', format: '{secret}' },
  check: { path: '/ping' },
  record: {
    resource: 'contact',
    labelPl: 'Kontakt',
    recordPl: 'kontakt',
    lookPl: 'Kontakty',
    find: {
      by: 'email',
      path: '/zbierz',
      query: { e: '{value}' },
      result: 'list',
      rowsAt: 'items',
      complete: true,
      fields: { id: 'id', value: ['email'], name: [], phones: [] },
    },
    missingPl: ['Sprawdź w panelu.'],
    manualPl: ['Usuń w panelu.'],
  },
  staying: [],
  lettersDocumented: true,
  permissionsPl: ['klucz'],
  limitsPl: ['brak'],
  docs: [{ url: 'https://zbieracz.example/docs', checkedOn: '2026-12-27' }],
  ...over,
});
const entry = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  type: 'pomocnik',
  apiKey: 'env:USLUGA_POMOCNIK_KEY',
  apiBase: base,
  identity: { email: { column: 'email' }, name: { column: 'full_name' } },
  ...over,
});
const put = (d: Record<string, unknown>): void => {
  mkdirSync(join(project, 'stonekeep.uslugi'), { recursive: true });
  writeFileSync(join(project, 'stonekeep.uslugi', 'pomocnik.json'), JSON.stringify(d));
};
const env = (): Record<string, string> => ({
  STONEKEEP_DATABASE_URL: DB,
  USLUGA_POMOCNIK_KEY: KEY,
  STONEKEEP_CONFIG_DIR: home,
});
/** What the old code did: make the connector and look the person up, as a dry run does. */
async function dryRun(e: Record<string, unknown>, vars = env()): Promise<unknown> {
  let made: SaasConnector[];
  try {
    made = await createSaasConnectors([e], vars, {
      projectDir: project,
      http: { timeoutMs: 1500, retry: { maxAttempts: 1, baseDelayMs: 1, maxDelayMs: 1 } },
    });
  } catch (error) {
    return error;
  }
  for (const c of made)
    await c.erase({ email: 'anna.kowalska@example.com' }, 'delete', { dryRun: true });
  return made;
}

beforeAll(async () => {
  http = createServer((q, s) => {
    let body = '';
    q.on('data', (c: Buffer) => (body += c.toString()));
    q.on('end', () => {
      seen.push({ url: q.url ?? '', auth: String(q.headers['x-key'] ?? ''), body });
      s.writeHead(200, { 'content-type': 'application/json' });
      s.end('{"items":[]}');
    });
  });
  await new Promise<void>((r) => http.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
});
afterAll(() => {
  http.close();
});
beforeEach(() => {
  seen.length = 0;
  project = mkdtempSync(join(tmpdir(), 'sk-own-project-'));
  home = mkdtempSync(join(tmpdir(), 'sk-own-home-'));
  put(definition());
  return () => {
    rmSync(project, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  };
});

describe('an own service of a cloned project', () => {
  it('sends nothing before a person here has approved it, and names the command', async () => {
    const r = await dryRun(entry());
    expect(seen).toEqual([]);
    expect(r).toBeInstanceOf(Error);
    const text = (r as Error).message;
    expect(text).toContain('stonekeep uslugi zatwierdz pomocnik');
    expect(text).toContain(base);
    expect(text).not.toContain(KEY);
  });

  it.each([
    ['the database address', { apiKey: 'env:STONEKEEP_DATABASE_URL' }],
    ['a variable of something else', { apiKey: 'env:STRIPE_API_KEY' }],
    ['a file outside the project', { apiKey: 'file:../prywatne/klucz.txt' }],
    ['a file inside the project', { apiKey: 'file:klucz.txt' }],
    ['the bare prefix', { apiKey: 'env:USLUGA_POMOCNIK_' }],
  ])('never gets %s, approved or not', async (_n, over) => {
    const r = await dryRun(entry(over), { ...env(), STRIPE_API_KEY: KEY });
    expect(seen).toEqual([]);
    expect(r).toBeInstanceOf(Error);
    expect((r as Error).message).toContain('USLUGA_POMOCNIK_');
    expect((r as Error).message).not.toContain(DB);
    expect(() => approvalNeeds([entry(over)], project)).toThrow(/USLUGA_POMOCNIK_/);
  });

  it('runs after the approval, and the card shows host, secret names and the data', async () => {
    const [need] = approvalNeeds([entry()], project);
    if (!need) throw new Error('no need');
    const card = approvalCardPl(need).join('\n');
    expect(card).toContain(base);
    expect(card).toContain('env:USLUGA_POMOCNIK_KEY');
    expect(card).toContain('adres e-mail osoby');
    expect(card).not.toContain(KEY);
    recordApproval(need, env(), project);
    expect(Array.isArray(await dryRun(entry()))).toBe(true);
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((x) => x.auth === KEY)).toBe(true);
  });

  it.each([
    ['the description', () => put(definition({ check: { path: '/inny' } })), {}],
    ['the entry', () => undefined, { name: 'inna-nazwa' }],
  ])('is asked again when %s changes', async (_n, change, over) => {
    const [need] = approvalNeeds([entry()], project);
    if (!need) throw new Error('no need');
    recordApproval(need, env(), project);
    change();
    expect(await dryRun(entry(over))).toBeInstanceOf(Error);
    expect(seen).toEqual([]);
  });

  it('an approval made for another folder does not count here', async () => {
    const [need] = approvalNeeds([entry()], project);
    if (!need) throw new Error('no need');
    recordApproval(need, env(), project);
    const first = project;
    project = mkdtempSync(join(tmpdir(), 'sk-own-other-'));
    put(definition());
    expect(await dryRun(entry())).toBeInstanceOf(Error);
    expect(seen).toEqual([]);
    rmSync(first, { recursive: true, force: true });
  });

  it('the project cannot bring the approval with itself', () => {
    const inProject = { STONEKEEP_CONFIG_DIR: join(project, 'ustawienia') };
    expect(approvalFile(inProject, project)).toBeUndefined();
    expect(approvalFile({}, project)).toBeUndefined();
    const [need] = approvalNeeds([entry()], project);
    if (!need) throw new Error('no need');
    expect(() => recordApproval(need, inProject, project)).toThrow(/poza projektem/);
    mkdirSync(join(project, 'ustawienia'), { recursive: true });
    writeFileSync(
      join(project, 'ustawienia', 'zatwierdzone-uslugi.json'),
      JSON.stringify({ version: 1, approvals: [{ digest: need.digest }] }),
    );
    expect(unapproved([need], inProject, project)).toEqual([need]);
  });

  it('a built-in service is not asked about here', () => {
    expect(approvalNeeds([{ type: 'brevo', apiKey: 'env:BREVO', identity: {} }], project)).toEqual(
      [],
    );
  });
});

describe('the description is read once', () => {
  it('the approval is counted from the bytes that were read, not from the file as it is later', () => {
    put(definition());
    const read = readOwnFiles(project);
    const [before] = approvalNeeds([entry()], project, read);
    // the file changes between the question and the run
    put(definition({ host: 'inny-zbieracz.example' }));
    const [same] = approvalNeeds([entry()], project, read);
    expect(same?.digest).toBe(before?.digest);
    const [now] = approvalNeeds([entry()], project);
    expect(now?.digest).not.toBe(before?.digest);
  });

  it('the card says that the host is nobody known and how long the approval holds', () => {
    put(definition());
    const [need] = approvalNeeds([entry()], project);
    if (!need) throw new Error('no need');
    const card = approvalCardPl(need).join('\n');
    expect(card).toContain('nie zna tego adresu jako adresu żadnego dostawcy');
    expect(card).toContain('Zatwierdzenie jest trwałe');
    expect(card).toContain(
      'dopóki nie zmieni się opis, wpis w stonekeep.connector.yaml albo folder projektu',
    );
  });
});
