// Fixtures and helpers for isolation.test.mjs: two synthetic clients of one agency with canary values
// in every detail, a request helper, a canary scanner and a small seeded random generator.
// Everything here is invented. Canaries are strings that must never be seen outside their own client.

import { createRequire } from 'node:module';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bindingHash } from './model.mjs';
import { createClock, createSimulator } from './simulator.mjs';

const here = dirname(fileURLToPath(import.meta.url));
export const REPO = resolve(here, '..', '..');
export const MODEL_DOC = join(REPO, 'docs/stonekeep/agency/access-model.md');
export const OPENAPI = join(REPO, 'docs/stonekeep/agency/openapi.yaml');

export const HOUR = 60 * 60 * 1000;
export const START = '2026-12-15T08:00:00.000Z';

// --- yaml without a new dependency: the pnpm store already holds it --------------------------------

/** @returns {{ parse: (text: string) => any }} */
export function loadYaml() {
  const store = join(REPO, 'node_modules', '.pnpm');
  const dir = readdirSync(store).find((d) => d.startsWith('yaml@'));
  if (!dir) throw new Error('no yaml package in node_modules/.pnpm; cannot parse openapi.yaml');
  return createRequire(join(store, dir, 'node_modules', 'x.js'))('yaml');
}

export const readText = (path) => readFileSync(path, 'utf8');

// --- canaries ------------------------------------------------------------------------------------

/**
 * The canaries of one client. They sit in the project name, the configuration hash, the step ids and
 * the identity references: everything a detail view holds. They are not in the client alias, which
 * the agency overview shows on purpose.
 */
const canariesOf = (tag) => ({
  projectAlias: `Projekt kanarek${tag}proj`,
  configHash: `cfg-kanarek${tag}cfg`,
  stepA: `kanarek${tag}krokA`,
  stepB: `kanarek${tag}krokB`,
  ref: `kanarek${tag}ref${'x'.repeat(20)}`,
});

/** All strings of one client that must not leave it. */
export const canaryValues = (c) => Object.values(c);

// --- the world -------------------------------------------------------------------------------------

/**
 * Agency "Biuro Przykład" with the clients "Sklep Wisła" and "Sklep Odra". Anna works for both.
 * A second agency has one client. "Sklep Solo" is a one-person client for the solo tests.
 */
export function buildWorld() {
  const clock = createClock(START);
  const sim = createSimulator({ now: clock.now });
  const agency = sim.fixtures.agency();
  const other = sim.fixtures.agency();

  /** @param {string} alias @param {string} tag */
  const tenant = (alias, tag, agencyId = agency) => {
    const canary = canariesOf(tag);
    const client = sim.fixtures.client(agencyId, alias);
    const project = sim.fixtures.project(client, canary.projectAlias);
    sim.system.configureProject(project, {
      configHash: canary.configHash,
      steps: [
        { id: canary.stepA, kind: 'database', after: [], repeat: 'repeat_is_safe' },
        { id: canary.stepB, kind: 'external', after: [canary.stepA], repeat: 'reconcile_first' },
      ],
    });
    return { client, project, canary, alias, tag };
  };
  const W = tenant('Sklep Wisła', 'wisla');
  const O = tenant('Sklep Odra', 'odra');
  const X = tenant('Sklep Obcy', 'obcy', other);
  const Z = tenant('Sklep Solo', 'solo');

  const people = {
    marek: sim.fixtures.member(agency), // agency_admin
    viewer: sim.fixtures.member(agency), // agency_viewer
    anna: sim.fixtures.member(agency), // operator at both W and O
    piotr: sim.fixtures.clientPerson(W.client), // controller W
    ewa: sim.fixtures.clientPerson(W.client), // approver W
    ela: sim.fixtures.clientPerson(W.client), // approver W (second)
    kasia: sim.fixtures.clientPerson(W.client), // operator W
    tomek: sim.fixtures.clientPerson(O.client), // controller O
    olga: sim.fixtures.clientPerson(O.client), // approver O
    zuzia: sim.fixtures.clientPerson(Z.client), // controller + operator Z
    obcy: sim.fixtures.member(other), // admin of the other agency
    obcyCtl: sim.fixtures.clientPerson(X.client),
  };
  const g = (personId, clientId, role, projectIds = null) =>
    sim.fixtures.grant({ personId, clientId, role, projectIds });
  const grants = {
    marek: g(people.marek, null, 'agency_admin'),
    viewer: g(people.viewer, null, 'agency_viewer'),
    annaW: g(people.anna, W.client, 'operator'),
    annaO: g(people.anna, O.client, 'operator'),
    piotr: g(people.piotr, W.client, 'client_controller'),
    ewa: g(people.ewa, W.client, 'approver'),
    ela: g(people.ela, W.client, 'approver'),
    kasia: g(people.kasia, W.client, 'operator'),
    tomek: g(people.tomek, O.client, 'client_controller'),
    olga: g(people.olga, O.client, 'approver'),
    zuziaCtl: g(people.zuzia, Z.client, 'client_controller'),
    zuziaOp: g(people.zuzia, Z.client, 'operator'),
    obcy: g(people.obcy, null, 'agency_admin'),
    obcyCtl: g(people.obcyCtl, X.client, 'client_controller'),
    obcyOp: g(people.obcyCtl, X.client, 'operator'),
  };

  const session = Object.fromEntries(
    Object.entries(people).map(([name, id]) => [name, sim.identity.signIn(id)]),
  );
  return { clock, sim, agency, other, W, O, X, Z, people, grants, session };
}

// --- requests ----------------------------------------------------------------------------------------

let keyCounter = 0;
/** A fresh Idempotency-Key of the right form. */
export const freshKey = () => `test-key-${String(++keyCounter).padStart(14, '0')}`;

/**
 * @param {any} sim
 * @param {string | null} token
 * @param {string} name operationId of openapi.yaml
 * @param {{ path?: Record<string, string>, body?: unknown, query?: Record<string, string | number>, ifMatch?: number | string, key?: string, headers?: Record<string, string> }} [o]
 */
export function call(sim, token, name, o = {}) {
  const headers = { ...o.headers };
  if (o.key !== undefined) headers['Idempotency-Key'] = o.key;
  if (o.ifMatch !== undefined)
    headers['If-Match'] = typeof o.ifMatch === 'number' ? `"${o.ifMatch}"` : o.ifMatch;
  return sim.request(token, name, { path: o.path, body: o.body, query: o.query, headers });
}

/** Path of an operation as the contract has it. */
export const opPath = (t, operationId) => ({
  clientId: t.client,
  projectId: t.project,
  operationId,
});

/** Creates a draft operation of tenant `t` as the person with `token`. Returns the view. */
export function draft(w, t, token) {
  const r = call(w.sim, token, 'createOperation', {
    path: { clientId: t.client, projectId: t.project },
    key: freshKey(),
    body: { mode: 'delete', identityRefs: { [t.canary.stepA]: t.canary.ref }, caseDeadline: null },
  });
  if (r.status !== 201) throw new Error(`draft failed: ${r.status} ${r.body?.code}`);
  return r.body;
}

/**
 * One change of an operation. `view` is what the person saw: path, revision and hash come from it
 * unless overridden.
 */
export function act(w, token, name, view, { body, ifMatch, key } = {}) {
  return call(w.sim, token, name, {
    path: opPath({ client: view.clientId, project: view.projectId }, view.id),
    key: key ?? freshKey(),
    ifMatch: ifMatch ?? view.revision,
    body,
  });
}

/** Body of approve and confirm_solo for a view. */
export const permitBody = (view, hours = 24) => ({
  confirm: view.caseNumber,
  bindingHash: view.bindingHash,
  validForHours: hours,
});

/** Current view of an operation as its reader sees it. */
export const read = (w, token, view) =>
  call(w.sim, token, 'getOperation', {
    path: opPath({ client: view.clientId, project: view.projectId }, view.id),
  });

/** Creates, submits and has the other person approve it: an approved operation of tenant `t`. */
export function approvedOp(w, t, { operator, approver, hours = 24 } = {}) {
  let v = draft(w, t, operator);
  v = act(w, operator, 'submitOperation', v).body;
  const r = act(w, approver, 'approveOperation', v, { body: permitBody(v, hours) });
  if (r.status !== 200) throw new Error(`approve failed: ${r.status} ${r.body?.code}`);
  return r.body;
}

// --- scanning ----------------------------------------------------------------------------------------

/** Every string in a value, keys included. */
export function* strings(value) {
  if (typeof value === 'string') yield value;
  else if (Array.isArray(value)) for (const v of value) yield* strings(v);
  else if (value && typeof value === 'object')
    for (const [k, v] of Object.entries(value)) {
      yield k;
      yield* strings(v);
    }
}

/** Which of `needles` occur inside the text of `value`. */
export const found = (value, needles) => {
  const text = [...strings(value)].join('\n');
  return needles.filter((n) => text.includes(n));
};

/** A 404 or any other problem, without what is allowed to differ. */
export const sameness = (r) => ({
  status: r.status,
  headers: r.headers,
  body: { ...r.body, requestId: '-' },
});

// --- seeded random ---------------------------------------------------------------------------------

/** mulberry32: small, fast, the same on every machine. */
export function rng(seed) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int: (n) => Math.floor(next() * n),
    pick: (list) => list[Math.floor(next() * list.length)],
    chance: (p) => next() < p,
  };
}

export { bindingHash };
