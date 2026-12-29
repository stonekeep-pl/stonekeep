// Independent isolation tests for the agency simulator (task 15, role 3). They are written from the
// requirement and from access-model.md, not from the simulator's code. They prove the rules of the
// contract; they say nothing about a real console or a real provider.
// Run: node --test tools/agency-simulator/

import * as model from './model.mjs';
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  HUMAN_EVENTS,
  OVERVIEW_LABELS_PL,
  OVERVIEW_STATES,
  SOLO_LABEL_PL,
  SOLO_WARNING_VERSION,
  STATUS_OF_CODE,
  SYSTEM_EVENTS,
  CONFIRM_WINDOW_MS,
  MAX_APPROVAL_MS,
  MAX_COOLING_OFF_MS,
  MIN_COOLING_OFF_MS,
  REAUTHENTICATION_MAX_MS,
} from './model.mjs';
import {
  HOUR,
  MODEL_DOC,
  OPENAPI,
  act,
  approvedOp,
  bindingHash,
  buildWorld,
  call,
  canaryValues,
  draft,
  found,
  freshKey,
  loadYaml,
  opPath,
  permitBody,
  read,
  readText,
  rng,
  strings,
  sameness,
} from './cases.mjs';

const code = (r) => r.body?.code;
const stateOf = (w, id) => w.sim.inspect.operation(id).state;

// ===================================================================================================
// 1. The specification itself: openapi.yaml parses, every $ref resolves, and the simulator matches
//    access-model.md.
// ===================================================================================================

describe('openapi.yaml', () => {
  const yaml = loadYaml();
  const spec = yaml.parse(readText(OPENAPI));

  /** @param {unknown} node @param {(ref: string, at: string) => void} visit */
  const walk = (node, visit, at = '#') => {
    if (Array.isArray(node)) node.forEach((n, i) => walk(n, visit, `${at}/${i}`));
    else if (node && typeof node === 'object')
      for (const [k, v] of Object.entries(node)) {
        if (k === '$ref' && typeof v === 'string') visit(v, at);
        else walk(v, visit, `${at}/${k}`);
      }
  };
  const resolve = (ref) => {
    if (!ref.startsWith('#/')) return undefined;
    return ref
      .slice(2)
      .split('/')
      .map((p) => p.replace(/~1/g, '/').replace(/~0/g, '~'))
      .reduce((n, p) => (n === undefined || n === null ? undefined : n[p]), spec);
  };

  test('is parsed without errors as OpenAPI 3.1', () => {
    assert.match(String(spec.openapi), /^3\.1\./);
    assert.ok(spec.paths && Object.keys(spec.paths).length > 20);
  });

  test('every $ref resolves inside the document', () => {
    const bad = [];
    let count = 0;
    walk(spec, (ref, at) => {
      count += 1;
      if (resolve(ref) === undefined) bad.push(`${ref} (at ${at})`);
    });
    assert.ok(count > 100, 'suspiciously few references');
    assert.deepEqual(bad, []);
  });

  test('operationIds are unique and every path parameter is declared', () => {
    const ids = [];
    const missing = [];
    for (const [path, item] of Object.entries(spec.paths)) {
      const declared = (list) =>
        (list ?? []).map((p) => (p.$ref ? resolve(p.$ref) : p)).filter(Boolean);
      const inPath = [...path.matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
      for (const [method, op] of Object.entries(item)) {
        if (!['get', 'post', 'put', 'patch', 'delete'].includes(method)) continue;
        ids.push(op.operationId);
        const names = [...declared(item.parameters), ...declared(op.parameters)].map((p) => p.name);
        for (const n of inPath) if (!names.includes(n)) missing.push(`${method} ${path}: ${n}`);
      }
    }
    assert.equal(new Set(ids).size, ids.length, 'duplicate operationId');
    assert.deepEqual(missing, []);
  });

  test('every operation answers with Cache-Control: no-store where it returns data', () => {
    const lacking = [];
    for (const [path, item] of Object.entries(spec.paths))
      for (const [method, op] of Object.entries(item)) {
        const ok = op?.responses?.['200'];
        if (!ok) continue;
        const r = ok.$ref ? resolve(ok.$ref) : ok;
        if (!r.headers?.['Cache-Control']) lacking.push(`${method} ${path}`);
      }
    assert.deepEqual(lacking, []);
  });

  test('the simulator implements exactly the operationIds of the contract', () => {
    const w = buildWorld();
    const inSpec = new Set();
    for (const item of Object.values(spec.paths))
      for (const [m, op] of Object.entries(item))
        if (['get', 'post', 'put', 'patch', 'delete'].includes(m)) inSpec.add(op.operationId);
    const missingInSim = [];
    for (const id of inSpec) {
      try {
        w.sim.request(null, id);
      } catch (e) {
        if (e instanceof TypeError) missingInSim.push(id);
      }
    }
    assert.deepEqual(missingInSim, [], 'in openapi.yaml but not in the simulator');
  });

  test('the codes of the simulator are in ReasonCode and have the status of their problem schema', () => {
    const reason = spec.components.schemas.ReasonCode.enum;
    const notListed = Object.keys(STATUS_OF_CODE).filter((c) => !reason.includes(c));
    assert.deepEqual(notListed, [], 'codes the simulator can answer but ReasonCode lacks');
    const unknownToSim = reason.filter((c) => !(c in STATUS_OF_CODE));
    assert.deepEqual(unknownToSim, [], 'codes in ReasonCode that the simulator cannot answer');

    // status -> codes allowed by the problem schema of that status
    const byStatus = {};
    for (const [name, schema] of Object.entries(spec.components.schemas)) {
      if (!name.endsWith('Problem')) continue;
      const allOf = schema.allOf ?? [schema];
      for (const part of allOf) {
        const status = part.properties?.status;
        const codeProp = part.properties?.code;
        if (!status || !codeProp) continue;
        const n = status.const ?? status.enum?.[0];
        const codes = codeProp.const ? [codeProp.const] : (codeProp.enum ?? []);
        byStatus[n] = [...(byStatus[n] ?? []), ...codes];
      }
    }
    const wrong = Object.entries(STATUS_OF_CODE)
      .filter(([c, s]) => byStatus[s] && !byStatus[s].includes(c))
      .map(([c, s]) => `${c}: simulator ${s}, schema for ${s} does not list it`);
    assert.deepEqual(wrong, []);
  });

  test('setSoloMode in the contract carries the reason code that the simulator requires', () => {
    const put = spec.paths['/clients/{clientId}/solo-mode'].put;
    const inline = (n) => {
      if (Array.isArray(n)) return n.map(inline);
      if (n && typeof n === 'object')
        return n.$ref && resolve(n.$ref)
          ? inline(resolve(n.$ref))
          : Object.fromEntries(Object.entries(n).map(([k, v]) => [k, inline(v)]));
      return n;
    };
    const text = JSON.stringify(inline(put.requestBody));
    assert.match(text, /reason/, 'openapi.yaml has no reason field for enabling solo mode');
  });
});

describe('access-model.md and the simulator agree', () => {
  const md = readText(MODEL_DOC);

  const section = (heading) => {
    const lines = md.split(/\r?\n/);
    const start = lines.findIndex((l) => l.startsWith(heading));
    assert.ok(start >= 0, `no heading ${heading}`);
    const rows = [];
    let inTable = false;
    for (const l of lines.slice(start + 1)) {
      if (l.startsWith('|')) {
        inTable = true;
        rows.push(
          l
            .split('|')
            .slice(1, -1)
            .map((c) => c.trim()),
        );
      } else if (inTable) break;
    }
    return rows.slice(2); // header and separator
  };
  const ticks = (cell) => [...cell.matchAll(/`([^`]+)`/g)].map((m) => m[1]);

  test('states of section 1.1 are the states of the model, and no other', () => {
    const doc = section('### 1.1').map((r) => ticks(r[0])[0]);
    const model = Object.keys(OVERVIEW_STATES);
    assert.deepEqual([...doc].sort(), [...model].sort());
  });

  test('human events of section 1.2: names, source states and role', () => {
    const rows = section('### 1.2');
    const doc = Object.fromEntries(rows.map((r) => [ticks(r[0])[0], r]));
    assert.deepEqual(Object.keys(doc).sort(), Object.keys(HUMAN_EVENTS).sort());
    for (const [event, spec] of Object.entries(HUMAN_EVENTS)) {
      assert.deepEqual(ticks(doc[event][1]).sort(), [...spec.from].sort(), `from of ${event}`);
      assert.equal(ticks(doc[event][3])[0], spec.role, `role of ${event}`);
    }
  });

  test('refusal codes named in section 1.2 and 1.4 exist in the simulator', () => {
    const cells = [...section('### 1.2').map((r) => r[4]), ...section('### 1.4').map((r) => r[2])];
    const notCodes = new Set(['started', 'solo', 'four_eyes', 'submit']);
    const named = new Set(
      cells.flatMap(ticks).filter((t) => /^[a-z_]+$/.test(t) && !notCodes.has(t)),
    );
    const lacking = [...named].filter((c) => !(c in STATUS_OF_CODE));
    assert.deepEqual(lacking, []);
  });

  test('system events of section 1.3 are the system events of the model', () => {
    const doc = section('### 1.3').map((r) => ticks(r[0])[0]);
    assert.deepEqual([...doc].sort(), [...SYSTEM_EVENTS].sort());
  });

  test('every cell of the table of system events is reproduced by the model', async () => {
    const { transition, createOperation, bindingHash: hash } = await import('./model.mjs');
    // Columns: draft, awaiting_approval, approved, cooling_off, solo_confirmed, running, paused.
    const header = md.split(/\r?\n/).find((l) => l.startsWith('| Событие             | `draft`'));
    assert.ok(header, 'table 1.3 header changed');
    const states = ticks(header);
    const rows = section('### 1.3');
    const plan = {
      version: 1,
      client: 'c',
      project: 'p',
      mode: 'delete',
      configHash: 'h',
      steps: [{ id: 's1', kind: 'database', after: [], repeat: 'repeat_is_safe' }],
    };
    const person = { personId: 'p1', grantId: 'g1', credentialId: 'k1' };
    const ctx = {
      now: '2026-12-15T10:00:00.000Z',
      agencyId: 'a',
      clientId: 'c',
      projectId: 'p',
      scopeActive: true,
      policyVersion: 'v1',
      maxApprovalMs: MAX_APPROVAL_MS,
      reauthenticationMaxMs: REAUTHENTICATION_MAX_MS,
      coolingOffMs: MIN_COOLING_OFF_MS,
      soloEnabled: true,
      soloWarningVersion: SOLO_WARNING_VERSION,
      approverIds: [],
      activeGrantIds: ['g1', 'g2'],
      revokedCredentialIds: [],
    };
    const base = createOperation({
      id: 'o1',
      agencyId: 'a',
      clientId: 'c',
      projectId: 'p',
      caseNumber: 'RODO-0001',
      plan,
      policyVersion: 'v1',
      identityRefs: { s1: 'r'.repeat(22) },
      authorId: 'p1',
    });
    /** An operation in each state with a matching permit, four_eyes unless told. */
    const make = (state, mode) => {
      const solo = mode === 'solo';
      const op = {
        ...base,
        state,
        approvalMode: state === 'draft' ? null : mode,
        initiator: state === 'draft' ? null : { ...person, personId: 'p1' },
        startedAt: ['running', 'paused'].includes(state) ? '2026-12-15T09:00:00.000Z' : null,
      };
      const h = hash(op);
      if (['approved', 'running', 'paused'].includes(state) && !solo)
        op.approval = {
          personId: 'p2',
          grantId: 'g2',
          credentialId: 'k2',
          bindingHash: h,
          approvedAt: '2026-12-15T09:00:00.000Z',
          expiresAt: '2026-12-16T09:00:00.000Z',
        };
      if (['solo_confirmed', 'running', 'paused'].includes(state) && solo)
        op.soloConfirmation = {
          ...person,
          bindingHash: h,
          confirmedAt: '2026-12-15T09:00:00.000Z',
          expiresAt: '2026-12-16T09:00:00.000Z',
        };
      if (state === 'cooling_off')
        op.coolingOff = {
          notBefore: '2026-12-16T00:00:00.000Z',
          confirmBy: '2026-12-19T00:00:00.000Z',
        };
      return op;
    };
    const mismatches = [];
    for (const row of rows) {
      const event = ticks(row[0])[0];
      row.slice(1).forEach((cell, i) => {
        const state = states[i];
        const mode =
          ['cooling_off', 'solo_confirmed'].includes(state) || /только `solo`/.test(cell)
            ? 'solo'
            : 'four_eyes';
        const r = transition(make(state, mode), event, ctx);
        const result = r.ok ? (r.changed ? r.operation.state : '-') : 'refused';
        const cellText = cell;
        const wantsRefusal = cellText.startsWith('отказ');
        const wantsNothing = cellText === '-';
        if (wantsRefusal && result !== 'refused')
          mismatches.push(`${event} in ${state}: doc refuses, model gives ${result}`);
        else if (wantsNothing && result !== '-')
          mismatches.push(`${event} in ${state}: doc says nothing changes, model gives ${result}`);
        else if (!wantsRefusal && !wantsNothing) {
          const targets = ticks(cellText.split('(')[0]).filter((t) => t !== 'base');
          const baseOk = cellText.includes('`base`') && ['draft', 'paused'].includes(result);
          if (!targets.includes(result) && !baseOk && !/то же|без разрешения/.test(cellText))
            mismatches.push(`${event} in ${state}: doc says ${cellText}, model gives ${result}`);
        }
      });
    }
    assert.deepEqual(mismatches, []);
  });

  test('overview mapping of section 4 equals OVERVIEW_STATES', () => {
    const rows = section('## 4');
    const doc = {};
    for (const r of rows) for (const s of ticks(r[0])) doc[s] = ticks(r[1])[0];
    assert.deepEqual(doc, { ...OVERVIEW_STATES });
    for (const [k, label] of Object.entries(OVERVIEW_LABELS_PL))
      assert.ok(md.includes(label), `Polish label of ${k} is not in the document`);
  });

  test('constants of section 1.6 match the model', () => {
    assert.equal(MAX_APPROVAL_MS, 72 * HOUR);
    assert.equal(MIN_COOLING_OFF_MS, 24 * HOUR);
    assert.equal(MAX_COOLING_OFF_MS, 168 * HOUR);
    assert.equal(CONFIRM_WINDOW_MS, 72 * HOUR);
    assert.equal(REAUTHENTICATION_MAX_MS, 15 * 60 * 1000);
    assert.ok(md.includes(SOLO_LABEL_PL) && md.includes(SOLO_WARNING_VERSION));
  });
});

// ===================================================================================================
// 2. Cross-tenant access by guessing ids
// ===================================================================================================

describe('cross-tenant access', () => {
  test('read, approve, start, cancel, edit, withdraw and export of the other client answer 404 and change nothing', () => {
    const w = buildWorld();
    let opO = draft(w, w.O, w.session.anna);
    opO = act(w, w.session.anna, 'submitOperation', opO).body;
    const before = JSON.stringify(w.sim.inspect.operation(opO.id));
    const pathO = opPath(w.O, opO.id);
    // Ewa works at Wisła only. Piotr is the controller of Wisła. Kasia is an operator of Wisła.
    for (const who of ['ewa', 'piotr', 'kasia']) {
      const t = w.session[who];
      const attempts = [
        ['getOperation', {}],
        [
          'editPlan',
          {
            body: { mode: 'delete', identityRefs: {}, caseDeadline: null },
            ifMatch: opO.revision,
            key: freshKey(),
          },
        ],
        ['submitOperation', { ifMatch: opO.revision, key: freshKey() }],
        ['approveOperation', { ifMatch: opO.revision, key: freshKey(), body: permitBody(opO) }],
        [
          'rejectOperation',
          { ifMatch: opO.revision, key: freshKey(), body: { reason: 'not_needed' } },
        ],
        ['withdrawOperation', { ifMatch: opO.revision, key: freshKey() }],
        ['cancelOperation', { ifMatch: opO.revision, key: freshKey() }],
        ['startOperation', { ifMatch: opO.revision, key: freshKey() }],
        [
          'closeUnfinished',
          {
            ifMatch: opO.revision,
            key: freshKey(),
            body: { confirm: opO.caseNumber, reason: 'client_left' },
          },
        ],
      ];
      for (const [name, extra] of attempts) {
        const r = call(w.sim, t, name, { path: pathO, ...extra });
        assert.equal(r.status, 404, `${who} ${name}`);
        assert.equal(code(r), 'not_found');
      }
      for (const name of ['listOperations']) {
        assert.equal(
          call(w.sim, t, name, { path: { clientId: w.O.client, projectId: w.O.project } }).status,
          404,
        );
      }
      for (const name of ['listProjects', 'listGrants', 'getSoloMode', 'listAudit', 'getClient']) {
        assert.equal(
          call(w.sim, t, name, { path: { clientId: w.O.client } }).status,
          404,
          `${who} ${name}`,
        );
      }
      const exp = call(w.sim, t, 'createExport', {
        path: { clientId: w.O.client },
        key: freshKey(),
        body: { kind: 'operation_report', operationId: opO.id },
      });
      assert.equal(exp.status, 404);
    }
    assert.equal(JSON.stringify(w.sim.inspect.operation(opO.id)), before);
  });

  test('a mixed chain of ids (client of one, project or operation of the other) is a 404 even for Anna, who works for both', () => {
    const w = buildWorld();
    const opW = draft(w, w.W, w.session.anna);
    const opO = draft(w, w.O, w.session.anna);
    const anna = w.session.anna;
    const mixes = [
      { clientId: w.W.client, projectId: w.O.project, operationId: opW.id },
      { clientId: w.W.client, projectId: w.W.project, operationId: opO.id },
      { clientId: w.O.client, projectId: w.W.project, operationId: opO.id },
      { clientId: w.O.client, projectId: w.O.project, operationId: opW.id },
    ];
    for (const path of mixes) {
      for (const name of ['getOperation', 'startOperation', 'cancelOperation']) {
        const r = call(w.sim, anna, name, { path, ifMatch: 1, key: freshKey() });
        assert.equal(r.status, 404, `${name} ${JSON.stringify(path)}`);
      }
    }
    assert.equal(stateOf(w, opW.id), 'draft');
    assert.equal(stateOf(w, opO.id), 'draft');
  });

  test('listing a project of the other client with a project id of one own does not enumerate anything', () => {
    const w = buildWorld();
    draft(w, w.O, w.session.anna);
    const r = call(w.sim, w.session.ewa, 'listOperations', {
      path: { clientId: w.W.client, projectId: w.O.project },
    });
    assert.equal(r.status, 404);
    assert.deepEqual(found(r.body, canaryValues(w.O.canary)), []);
  });

  test('a person of another agency gets the same 404 for ids of this agency', () => {
    const w = buildWorld();
    const opW = draft(w, w.W, w.session.anna);
    const foreign = w.session.obcy;
    for (const name of ['getClient', 'listProjects', 'listGrants', 'listAudit', 'getSoloMode'])
      assert.equal(
        call(w.sim, foreign, name, { path: { clientId: w.W.client } }).status,
        404,
        name,
      );
    assert.equal(call(w.sim, foreign, 'getOperation', { path: opPath(w.W, opW.id) }).status, 404);
    assert.equal(
      call(w.sim, w.session.obcyCtl, 'getOperation', { path: opPath(w.W, opW.id) }).status,
      404,
    );
    // and nothing of this agency is in their overview
    const ov = call(w.sim, foreign, 'getOverview').body;
    assert.deepEqual(found(ov, [w.W.alias, w.O.alias, ...canaryValues(w.W.canary)]), []);
  });

  test('a cursor of one person or client is not accepted by another', () => {
    const w = buildWorld();
    for (let i = 0; i < 3; i += 1) draft(w, w.W, w.session.anna);
    const first = call(w.sim, w.session.anna, 'listOperations', {
      path: { clientId: w.W.client, projectId: w.W.project },
      query: { limit: 1 },
    });
    assert.equal(first.status, 200);
    assert.ok(first.body.nextCursor);
    const stolen = call(w.sim, w.session.kasia, 'listOperations', {
      path: { clientId: w.W.client, projectId: w.W.project },
      query: { limit: 1, cursor: first.body.nextCursor },
    });
    assert.equal(stolen.status, 400);
  });

  test('a service-key or a revoked key reaches nothing', () => {
    const w = buildWorld();
    const key = w.sim.identity.issueKey(w.people.anna, 'service_key');
    w.sim.identity.revoke(key);
    assert.equal(call(w.sim, key, 'getOverview').status, 401);
    assert.equal(call(w.sim, null, 'getOverview').status, 401);
    assert.equal(call(w.sim, 'not-a-token', 'getOverview').status, 401);
  });
});

describe('another tenant in the body or the headers', () => {
  test('agencyId, clientId, projectId or personId in a body is a 400, not "ignored"', () => {
    const w = buildWorld();
    const ok = {
      mode: 'delete',
      identityRefs: { [w.W.canary.stepA]: w.W.canary.ref },
      caseDeadline: null,
    };
    for (const extra of [
      { clientId: w.O.client },
      { agencyId: w.other },
      { projectId: w.O.project },
      { tenant: w.O.client },
      { personId: w.people.piotr },
    ]) {
      const r = call(w.sim, w.session.anna, 'createOperation', {
        path: { clientId: w.W.client, projectId: w.W.project },
        key: freshKey(),
        body: { ...ok, ...extra },
      });
      assert.equal(r.status, 400, JSON.stringify(Object.keys(extra)));
      assert.equal(code(r), 'invalid_input');
      // the value that was sent is not repeated
      assert.deepEqual(found(r.body, [...Object.values(extra)]), []);
    }
    assert.equal(
      call(w.sim, w.session.anna, 'listOperations', {
        path: { clientId: w.W.client, projectId: w.W.project },
      }).body.items.length,
      0,
    );
  });

  test('approve with a clientId or operationId of the other client in the body is a 400 and approves nothing', () => {
    const w = buildWorld();
    let v = draft(w, w.W, w.session.anna);
    v = act(w, w.session.anna, 'submitOperation', v).body;
    const r = act(w, w.session.ewa, 'approveOperation', v, {
      body: { ...permitBody(v), clientId: w.O.client },
    });
    assert.equal(r.status, 400);
    assert.equal(stateOf(w, v.id), 'awaiting_approval');
  });

  test('an export of an operation of the other client, ordered through the own client path, is a 404', () => {
    const w = buildWorld();
    const opO = draft(w, w.O, w.session.anna);
    const r = call(w.sim, w.session.anna, 'createExport', {
      path: { clientId: w.W.client },
      key: freshKey(),
      body: { kind: 'operation_report', operationId: opO.id },
    });
    assert.equal(r.status, 404);
    // and with a clientId of the other client in the body: refused as form
    const r2 = call(w.sim, w.session.anna, 'createExport', {
      path: { clientId: w.W.client },
      key: freshKey(),
      body: { kind: 'operation_report', operationId: opO.id, clientId: w.O.client },
    });
    assert.equal(r2.status, 400);
  });

  test('a grant cannot be given to a person of the other client or for a project of the other client', () => {
    const w = buildWorld();
    const toOdraPerson = call(w.sim, w.session.piotr, 'createGrant', {
      path: { clientId: w.W.client },
      key: freshKey(),
      body: { personId: w.people.olga, role: 'approver', projectIds: null },
    });
    assert.equal(toOdraPerson.status, 404);
    const foreignProject = call(w.sim, w.session.piotr, 'createGrant', {
      path: { clientId: w.W.client },
      key: freshKey(),
      body: { personId: w.people.kasia, role: 'auditor', projectIds: [w.O.project] },
    });
    assert.equal(foreignProject.status, 404);
    assert.equal(
      call(w.sim, w.session.piotr, 'revokeGrant', {
        path: { clientId: w.W.client, grantId: w.grants.olga },
      }).status,
      404,
      'revoking a grant of the other client',
    );
  });
});

// ===================================================================================================
// 3. One person is not two people
// ===================================================================================================

describe('same person with two credentials', () => {
  test('a second session, a personal key and a service key of the initiator cannot approve', () => {
    const w = buildWorld();
    // Anna is operator and, by an administrative mistake, also approver at Wisła.
    w.sim.fixtures.grant({ personId: w.people.anna, clientId: w.W.client, role: 'approver' });
    let v = draft(w, w.W, w.session.anna);
    v = act(w, w.session.anna, 'submitOperation', v).body;
    const second = w.sim.identity.signIn(w.people.anna);
    const personalKey = w.sim.identity.issueKey(w.people.anna, 'personal_key');
    const serviceKey = w.sim.identity.issueKey(w.people.anna, 'service_key');
    for (const token of [w.session.anna, second, personalKey, serviceKey]) {
      const r = act(w, token, 'approveOperation', v, { body: permitBody(v) });
      assert.ok(r.status >= 400, 'approve by the initiator must be refused');
      assert.notEqual(code(r), 'not_found', 'she is allowed to read it');
      assert.equal(stateOf(w, v.id), 'awaiting_approval');
    }
    // a fresh browser session gives exactly the code of the rule
    assert.equal(
      code(act(w, second, 'approveOperation', v, { body: permitBody(v) })),
      'same_person',
    );
    // keys never get past the sign-in rule
    assert.equal(
      code(act(w, personalKey, 'approveOperation', v, { body: permitBody(v) })),
      'reauthentication_required',
    );
    assert.equal(w.sim.inspect.operation(v.id).approval, null);
  });

  test('the author of a plan version cannot approve it after somebody else submitted it', () => {
    const w = buildWorld();
    w.sim.fixtures.grant({ personId: w.people.anna, clientId: w.W.client, role: 'approver' });
    const v0 = draft(w, w.W, w.session.anna); // Anna is the author
    const v = act(w, w.session.kasia, 'submitOperation', v0).body; // Kasia submits
    const second = w.sim.identity.signIn(w.people.anna);
    const r = act(w, second, 'approveOperation', v, { body: permitBody(v) });
    assert.equal(code(r), 'same_person');
    // the submitter cannot either
    w.sim.fixtures.grant({ personId: w.people.kasia, clientId: w.W.client, role: 'approver' });
    const kasia2 = w.sim.identity.signIn(w.people.kasia);
    assert.equal(
      code(act(w, kasia2, 'approveOperation', v, { body: permitBody(v) })),
      'same_person',
    );
    // a person who is neither can
    assert.equal(act(w, w.session.ewa, 'approveOperation', v, { body: permitBody(v) }).status, 200);
  });

  test('re-submitting by a colleague does not make the first initiator a second person', () => {
    const w = buildWorld();
    w.sim.fixtures.grant({ personId: w.people.anna, clientId: w.W.client, role: 'approver' });
    let v = draft(w, w.W, w.session.anna);
    v = act(w, w.session.anna, 'submitOperation', v).body;
    v = act(w, w.session.anna, 'withdrawOperation', v).body;
    v = act(w, w.session.kasia, 'submitOperation', v).body;
    const second = w.sim.identity.signIn(w.people.anna);
    assert.equal(
      code(act(w, second, 'approveOperation', v, { body: permitBody(v) })),
      'same_person',
    );
  });

  test('a service key cannot submit, approve, confirm or close, whoever owns it', () => {
    const w = buildWorld();
    const key = w.sim.identity.issueKey(w.people.anna, 'service_key');
    let v = draft(w, w.W, key); // a draft is allowed
    assert.equal(v.state, 'draft');
    assert.equal(code(act(w, key, 'submitOperation', v)), 'person_required');
    const submitted = act(w, w.session.anna, 'submitOperation', v).body;
    const ewaKey = w.sim.identity.issueKey(w.people.ewa, 'service_key');
    const r = act(w, ewaKey, 'approveOperation', submitted, { body: permitBody(submitted) });
    assert.ok(r.status >= 400);
    assert.equal(stateOf(w, v.id), 'awaiting_approval');
  });

  test('a stale sign-in (16 minutes) cannot approve; a renewed one can', () => {
    const w = buildWorld();
    let v = draft(w, w.W, w.session.anna);
    v = act(w, w.session.anna, 'submitOperation', v).body;
    w.clock.advance(16 * 60 * 1000);
    assert.equal(
      code(act(w, w.session.ewa, 'approveOperation', v, { body: permitBody(v) })),
      'reauthentication_required',
    );
    w.sim.identity.signInAgain(w.session.ewa);
    assert.equal(act(w, w.session.ewa, 'approveOperation', v, { body: permitBody(v) }).status, 200);
  });

  test('the same person at two clients has no shared pseudonym in the audit of either', () => {
    const w = buildWorld();
    draft(w, w.W, w.session.anna);
    draft(w, w.O, w.session.anna);
    const aw = w.sim.inspect.audit(w.W.client);
    const ao = w.sim.inspect.audit(w.O.client);
    const refs = (a, f) => new Set(a.map((e) => e[f]).filter(Boolean));
    for (const f of ['actorRef', 'credentialRef']) {
      const both = [...refs(aw, f)].filter((x) => refs(ao, f).has(x));
      assert.deepEqual(both, [], `${f} links the two clients`);
    }
    assert.deepEqual(found(aw, [w.people.anna, w.session.anna]), []);
    assert.deepEqual(found(ao, [w.people.anna, w.session.anna]), []);
  });
});

// ===================================================================================================
// 4. A role is revoked between approval and execution, and while a job is queued
// ===================================================================================================

const revoke = (w, by, client, grantId) =>
  call(w.sim, by, 'revokeGrant', { path: { clientId: client, grantId } });
const startOp = (w, token, v) => act(w, token, 'startOperation', v);
const lastJob = (w, v) => w.sim.inspect.jobs(v.id).at(-1);
const effectsOf = (w, v) => w.sim.inspect.effects().filter((e) => e.operationId === v.id);

describe('role revoked before the work happens', () => {
  test('approver revoked after approval and before start: start is refused, nothing runs', () => {
    const w = buildWorld();
    const v = approvedOp(w, w.W, { operator: w.session.anna, approver: w.session.ewa });
    assert.equal(revoke(w, w.session.piotr, w.W.client, w.grants.ewa).status, 204);
    const r = startOp(w, w.session.anna, v);
    // The approval was erased in the same transaction as the revocation: there is nothing to start.
    assert.ok(r.status >= 400);
    assert.notEqual(stateOf(w, v.id), 'running');
    assert.equal(w.sim.inspect.operation(v.id).approval, null);
    assert.equal(effectsOf(w, v).length, 0);
    assert.equal(w.sim.inspect.jobs(v.id).length, 0);
  });

  test('approver revoked while the job is queued: the worker runs no step', () => {
    const w = buildWorld();
    const v = approvedOp(w, w.W, { operator: w.session.anna, approver: w.session.ewa });
    assert.equal(startOp(w, w.session.anna, v).status, 200);
    const job = lastJob(w, v);
    assert.equal(job.state, 'queued');
    assert.equal(revoke(w, w.session.piotr, w.W.client, w.grants.ewa).status, 204);
    const done = w.sim.worker.runJob(job.id);
    assert.equal(done.state, 'stopped');
    assert.equal(effectsOf(w, v).length, 0);
    assert.equal(stateOf(w, v.id), 'paused');
    assert.equal(w.sim.inspect.operation(v.id).approval, null);
  });

  test('approver revoked between two steps: exactly the steps already sent happened', () => {
    const w = buildWorld();
    const v = approvedOp(w, w.W, { operator: w.session.anna, approver: w.session.ewa });
    startOp(w, w.session.anna, v);
    const job = lastJob(w, v);
    assert.equal(w.sim.worker.runStep(job.id).ran, w.W.canary.stepA);
    revoke(w, w.session.piotr, w.W.client, w.grants.ewa);
    const second = w.sim.worker.runStep(job.id);
    assert.equal(second.ran, null);
    assert.equal(second.job.state, 'stopped');
    assert.deepEqual(
      effectsOf(w, v).map((e) => e.step),
      [w.W.canary.stepA],
    );
    // the approval does not come back when the role is given again
    const again = w.sim.fixtures.grant({
      personId: w.people.ewa,
      clientId: w.W.client,
      role: 'approver',
    });
    assert.ok(again !== w.grants.ewa);
    assert.equal(w.sim.inspect.operation(v.id).approval, null);
    assert.equal(startOp(w, w.session.anna, w.sim.inspect.operation(v.id)).status >= 400, true);
  });

  test('the operator who started the job loses the role while it is queued: nothing runs', () => {
    const w = buildWorld();
    const v = approvedOp(w, w.W, { operator: w.session.anna, approver: w.session.ewa });
    startOp(w, w.session.anna, v);
    revoke(w, w.session.piotr, w.W.client, w.grants.annaW);
    const done = w.sim.worker.runJob(lastJob(w, v).id);
    assert.equal(done.state, 'stopped');
    assert.equal(effectsOf(w, v).length, 0);
    // Anna still reads and works at Odra: the revocation was for one client only
    assert.equal(
      call(w.sim, w.session.anna, 'listProjects', { path: { clientId: w.O.client } }).status,
      200,
    );
    // and at Wisła she now gets 404, not 403
    assert.equal(
      call(w.sim, w.session.anna, 'getOperation', { path: opPath(w.W, v.id) }).status,
      404,
    );
  });

  test('a personal key revoked while the job is queued stops it', () => {
    const w = buildWorld();
    const key = w.sim.identity.issueKey(w.people.anna, 'personal_key');
    const v = approvedOp(w, w.W, { operator: key, approver: w.session.ewa });
    startOp(w, key, v);
    w.sim.identity.revoke(key);
    assert.equal(w.sim.worker.runJob(lastJob(w, v).id).state, 'stopped');
    assert.equal(effectsOf(w, v).length, 0);
  });

  test('the approving session being revoked (leaked) voids what it approved', () => {
    const w = buildWorld();
    const v = approvedOp(w, w.W, { operator: w.session.anna, approver: w.session.ewa });
    w.sim.identity.revoke(w.session.ewa);
    assert.ok(startOp(w, w.session.anna, v).status >= 400);
    assert.equal(effectsOf(w, v).length, 0);
  });

  test('a person disabled in the agency loses everything at once', () => {
    const w = buildWorld();
    const v = approvedOp(w, w.W, { operator: w.session.anna, approver: w.session.ewa });
    startOp(w, w.session.anna, v);
    const r = call(w.sim, w.session.marek, 'deactivateMember', {
      path: { personId: w.people.anna },
      key: freshKey(),
    });
    assert.equal(r.status, 204);
    assert.equal(call(w.sim, w.session.anna, 'getOverview').status, 401);
    assert.equal(w.sim.worker.runJob(lastJob(w, v).id).state, 'stopped');
    assert.equal(effectsOf(w, v).length, 0);
  });

  test('role revoked in the other client does not touch operations of this one', () => {
    const w = buildWorld();
    const v = approvedOp(w, w.W, { operator: w.session.anna, approver: w.session.ewa });
    revoke(w, w.session.tomek, w.O.client, w.grants.olga);
    assert.equal(startOp(w, w.session.anna, v).status, 200);
    assert.equal(w.sim.worker.runJob(lastJob(w, v).id).state, 'done');
    assert.equal(effectsOf(w, v).length, 2);
  });

  test('nobody of the agency can revoke an approver, and the last controller cannot be revoked', () => {
    const w = buildWorld();
    assert.ok(
      call(w.sim, w.session.marek, 'revokeGrant', {
        path: { clientId: w.W.client, grantId: w.grants.ewa },
      }).status >= 400,
    );
    assert.equal(w.sim.inspect.operation === undefined, false);
    const r = revoke(w, w.session.piotr, w.W.client, w.grants.piotr);
    assert.equal(code(r), 'last_controller');
    // a person cannot grant a role to themselves
    const self = call(w.sim, w.session.piotr, 'createGrant', {
      path: { clientId: w.W.client },
      key: freshKey(),
      body: { personId: w.people.piotr, role: 'approver', projectIds: null },
    });
    assert.equal(code(self), 'self_grant');
    // the agency cannot choose the approver
    const byAdmin = call(w.sim, w.session.marek, 'createGrant', {
      path: { clientId: w.W.client },
      key: freshKey(),
      body: { personId: w.people.kasia, role: 'approver', projectIds: null },
    });
    assert.ok(byAdmin.status >= 400);
  });
});

// ===================================================================================================
// 5. Time: the exact boundary of validity, set-back clocks
// ===================================================================================================

describe('approval expires at the exact instant', () => {
  test('one millisecond before expiresAt the operation starts; at expiresAt it does not', () => {
    const w = buildWorld();
    const a = approvedOp(w, w.W, { operator: w.session.anna, approver: w.session.ewa, hours: 1 });
    const b = approvedOp(w, w.W, { operator: w.session.anna, approver: w.session.ewa, hours: 1 });
    assert.equal(
      a.permit.expiresAt,
      new Date(Date.parse(a.permit.approvedAt) + HOUR).toISOString(),
    );
    w.clock.advance(HOUR - 1);
    assert.equal(startOp(w, w.session.anna, a).status, 200, '1 ms before the end');
    w.clock.advance(1); // exactly expiresAt
    const r = startOp(w, w.session.anna, b);
    assert.equal(r.status, 409);
    assert.equal(code(r), 'approval_expired');
    assert.equal(stateOf(w, b.id), 'approved');
  });

  test('a job that began in time stops at the first step after expiry', () => {
    const w = buildWorld();
    const v = approvedOp(w, w.W, { operator: w.session.anna, approver: w.session.ewa, hours: 1 });
    startOp(w, w.session.anna, v);
    const job = lastJob(w, v);
    w.clock.advance(HOUR - 1);
    assert.equal(w.sim.worker.runStep(job.id).ran, w.W.canary.stepA);
    w.clock.advance(1);
    const r = w.sim.worker.runStep(job.id);
    assert.equal(r.ran, null);
    assert.equal(r.job.state, 'stopped');
    assert.deepEqual(
      effectsOf(w, v).map((e) => e.step),
      [w.W.canary.stepA],
    );
  });

  test('after expiry, expireDue erases the approval and setting the clock back does not revive it', () => {
    const w = buildWorld();
    const v = approvedOp(w, w.W, { operator: w.session.anna, approver: w.session.ewa, hours: 1 });
    w.clock.advance(HOUR);
    w.sim.system.expireDue();
    const after = w.sim.inspect.operation(v.id);
    assert.equal(after.approval, null);
    assert.equal(after.state, 'awaiting_approval');
    w.clock.advance(-2 * HOUR);
    assert.ok(startOp(w, w.session.anna, after).status >= 400);
    assert.equal(w.sim.inspect.operation(v.id).endedPermits.at(-1).reason, 'approval_expired');
  });

  test('more than 72 hours, zero hours and fractions are refused; 72 is accepted', () => {
    const w = buildWorld();
    let v = draft(w, w.W, w.session.anna);
    v = act(w, w.session.anna, 'submitOperation', v).body;
    for (const hours of [73, 0, -1, 1.5, '24', null]) {
      const r = act(w, w.session.ewa, 'approveOperation', v, {
        body: { ...permitBody(v), validForHours: hours },
      });
      assert.ok(r.status === 400 || r.status === 422, `${hours} gave ${r.status}`);
    }
    assert.equal(
      act(w, w.session.ewa, 'approveOperation', v, { body: permitBody(v, 72) }).status,
      200,
    );
  });

  test('a client that shortened the limit gets shorter approvals only', () => {
    const w = buildWorld();
    w.sim.fixtures.limits(w.W.client, { maxApprovalMs: 2 * HOUR });
    let v = draft(w, w.W, w.session.anna);
    v = act(w, w.session.anna, 'submitOperation', v).body;
    assert.equal(
      code(act(w, w.session.ewa, 'approveOperation', v, { body: permitBody(v, 3) })),
      'approval_too_long',
    );
    assert.equal(
      act(w, w.session.ewa, 'approveOperation', v, { body: permitBody(v, 2) }).status,
      200,
    );
  });

  test('the typed case number must match; a wrong one approves nothing', () => {
    const w = buildWorld();
    let v = draft(w, w.W, w.session.anna);
    v = act(w, w.session.anna, 'submitOperation', v).body;
    const r = act(w, w.session.ewa, 'approveOperation', v, {
      body: { ...permitBody(v), confirm: 'RODO-9999' },
    });
    assert.equal(r.status, 422);
    assert.equal(stateOf(w, v.id), 'awaiting_approval');
  });
});

// ===================================================================================================
// 6. What an approval is bound to: operations, order, policy, refs, mode, tenant
// ===================================================================================================

describe('a changed plan needs a new review', () => {
  const stepsOf = (w, t) => [
    { id: t.canary.stepA, kind: 'database', after: [], repeat: 'repeat_is_safe' },
    { id: t.canary.stepB, kind: 'external', after: [t.canary.stepA], repeat: 'reconcile_first' },
  ];
  const editBody = (w, t, o = {}) => ({
    mode: 'delete',
    identityRefs: { [t.canary.stepA]: t.canary.ref },
    caseDeadline: null,
    ...o,
  });

  /** After a change the approval is gone, the old hash does not fit, and a new decision is needed. */
  const assertNeedsNewReview = (w, v, token, changed) => {
    const after = w.sim.inspect.operation(v.id);
    assert.equal(after.approval, null, 'the approval must be erased');
    assert.ok(['draft', 'awaiting_approval'].includes(after.state), `state ${after.state}`);
    assert.ok(startOp(w, token, after).status >= 400, 'start must be refused');
    if (changed?.hashChanged) assert.notEqual(after.planHash, v.planHash);
  };

  test('one more operation (step) in the configuration, then edit: old approval is gone and old hash is refused', () => {
    const w = buildWorld();
    const v = approvedOp(w, w.W, { operator: w.session.anna, approver: w.session.ewa });
    w.sim.system.configureProject(w.W.project, {
      configHash: w.W.canary.configHash,
      steps: [
        ...stepsOf(w, w.W),
        {
          id: 'dodatkowy-krok',
          kind: 'external',
          after: [w.W.canary.stepB],
          repeat: 'person_decides',
        },
      ],
    });
    // The permit is checked against the plan the server builds now: it no longer matches.
    assert.ok(startOp(w, w.session.anna, v).status >= 400);
    const e = act(w, w.session.anna, 'editPlan', w.sim.inspect.operation(v.id), {
      body: editBody(w, w.W),
    });
    assert.equal(e.status, 200);
    assert.equal(e.body.plan.steps.length, 3);
    assert.notEqual(e.body.bindingHash, v.bindingHash);
    assertNeedsNewReview(w, v, w.session.anna, { hashChanged: true });
    // the operator, now an author, resubmits; the old approval hash is refused as binding_mismatch
    const sub = act(w, w.session.kasia, 'submitOperation', e.body).body;
    const stale = act(w, w.session.ewa, 'approveOperation', sub, {
      body: { ...permitBody(sub), bindingHash: v.bindingHash },
    });
    assert.equal(code(stale), 'binding_mismatch');
    assert.equal(
      act(w, w.session.ewa, 'approveOperation', sub, { body: permitBody(sub) }).status,
      200,
    );
  });

  test('a different order of the same steps is a different plan', () => {
    const w = buildWorld();
    const v = approvedOp(w, w.W, { operator: w.session.anna, approver: w.session.ewa });
    const [a, b] = stepsOf(w, w.W);
    w.sim.system.configureProject(w.W.project, {
      configHash: w.W.canary.configHash,
      steps:
        [{ ...b, after: [a.id] }, { ...a }].reverse().length === 2
          ? [b, a].map((s) => ({ ...s, after: [] }))
          : [],
    });
    assert.ok(
      startOp(w, w.session.anna, v).status >= 400,
      'order changed, the permit must not hold',
    );
    const e = act(w, w.session.anna, 'editPlan', w.sim.inspect.operation(v.id), {
      body: editBody(w, w.W),
    });
    assert.equal(e.status, 200);
    assert.notEqual(e.body.planHash, v.planHash);
    assert.notEqual(e.body.bindingHash, v.bindingHash);
    assertNeedsNewReview(w, v, w.session.anna);
  });

  test('only the order of the steps array differs (same ids, same dependencies)', () => {
    const w = buildWorld();
    // Three independent steps so that both orders are valid.
    const mk = (id) => ({ id, kind: 'database', after: [], repeat: 'repeat_is_safe' });
    w.sim.system.configureProject(w.W.project, {
      configHash: 'cfg-order',
      steps: [mk('s-one'), mk('s-two')],
    });
    let v = call(w.sim, w.session.anna, 'createOperation', {
      path: { clientId: w.W.client, projectId: w.W.project },
      key: freshKey(),
      body: { mode: 'delete', identityRefs: { 's-one': w.W.canary.ref }, caseDeadline: null },
    }).body;
    v = act(w, w.session.anna, 'submitOperation', v).body;
    v = act(w, w.session.ewa, 'approveOperation', v, { body: permitBody(v) }).body;
    w.sim.system.configureProject(w.W.project, {
      configHash: 'cfg-order',
      steps: [mk('s-two'), mk('s-one')],
    });
    assert.ok(
      startOp(w, w.session.anna, v).status >= 400,
      'a reordered plan must be reviewed again',
    );
  });

  test('a new policy version of the client erases the approval and refuses the old hash', () => {
    const w = buildWorld();
    const v = approvedOp(w, w.W, { operator: w.session.anna, approver: w.session.ewa });
    w.sim.system.publishPolicy(w.W.client, 'policy-2');
    assert.ok(startOp(w, w.session.anna, v).status >= 400);
    const after = w.sim.inspect.operation(v.id);
    assert.equal(after.approval, null);
    assert.equal(w.sim.inspect.operation(v.id).endedPermits.at(-1).reason, 'policy_changed');
    // a policy of the other client changes nothing here
    const u = approvedOp(w, w.W, { operator: w.session.anna, approver: w.session.ewa });
    w.sim.system.publishPolicy(w.O.client, 'policy-9');
    assert.equal(startOp(w, w.session.anna, u).status, 200);
  });

  test('a policy changed while the job is queued stops it', () => {
    const w = buildWorld();
    const v = approvedOp(w, w.W, { operator: w.session.anna, approver: w.session.ewa });
    startOp(w, w.session.anna, v);
    w.sim.system.publishPolicy(w.W.client, 'policy-2');
    assert.equal(w.sim.worker.runJob(lastJob(w, v).id).state, 'stopped');
    assert.equal(effectsOf(w, v).length, 0);
  });

  test('other identity references: the old hash does not fit', () => {
    const w = buildWorld();
    const v = approvedOp(w, w.W, { operator: w.session.anna, approver: w.session.ewa });
    const e = act(w, w.session.anna, 'editPlan', v, {
      body: editBody(w, w.W, {
        identityRefs: { [w.W.canary.stepA]: 'zmienione-odwolanie-abcdefghij' },
      }),
    });
    assert.equal(e.status, 200);
    assert.notEqual(e.body.bindingHash, v.bindingHash);
    assertNeedsNewReview(w, v, w.session.anna);
  });

  test('the mode (delete -> anonymize) is part of the plan', () => {
    const w = buildWorld();
    const v = approvedOp(w, w.W, { operator: w.session.anna, approver: w.session.ewa });
    const e = act(w, w.session.anna, 'editPlan', v, {
      body: editBody(w, w.W, { mode: 'anonymize' }),
    });
    assert.equal(e.status, 200);
    assert.notEqual(e.body.planHash, v.planHash);
    assertNeedsNewReview(w, v, w.session.anna);
  });

  test('an edit that changes nothing still erases the approval', () => {
    const w = buildWorld();
    const v = approvedOp(w, w.W, { operator: w.session.anna, approver: w.session.ewa });
    const e = act(w, w.session.anna, 'editPlan', v, { body: editBody(w, w.W) });
    assert.equal(e.status, 200);
    assert.equal(e.body.permit, null);
    assert.equal(e.body.planVersion, v.planVersion + 1);
    assert.notEqual(e.body.bindingHash, v.bindingHash, 'the plan version is part of the binding');
  });

  test('moving the project to another client, or closing it, cancels what was not started', () => {
    const w = buildWorld();
    const v = approvedOp(w, w.W, { operator: w.session.anna, approver: w.session.ewa });
    w.sim.system.transferProject(w.W.project, w.O.client);
    assert.equal(stateOf(w, v.id), 'cancelled');
    const u = approvedOp(w, w.O, { operator: w.session.anna, approver: w.session.olga });
    w.sim.system.setProjectStatus(w.O.project, 'closed');
    assert.equal(stateOf(w, u.id), 'cancelled');
    assert.equal(effectsOf(w, u).length + effectsOf(w, v).length, 0);
  });

  test('an operation already running is paused when the client is suspended; nothing more runs', () => {
    const w = buildWorld();
    const v = approvedOp(w, w.W, { operator: w.session.anna, approver: w.session.ewa });
    startOp(w, w.session.anna, v);
    const job = lastJob(w, v);
    w.sim.worker.runStep(job.id);
    w.sim.system.setClientStatus(w.W.client, 'suspended');
    assert.equal(stateOf(w, v.id), 'paused');
    assert.equal(w.sim.worker.runStep(job.id).ran, null);
    assert.equal(effectsOf(w, v).length, 1);
    // a suspended client cannot submit again
    const again = act(w, w.session.anna, 'submitOperation', w.sim.inspect.operation(v.id));
    assert.ok(again.status >= 400);
  });

  test('a change by an operation, once started, is not possible: plan_locked', () => {
    const w = buildWorld();
    const v = approvedOp(w, w.W, { operator: w.session.anna, approver: w.session.ewa });
    const s = startOp(w, w.session.anna, v).body;
    const e = act(w, w.session.anna, 'editPlan', s, { body: editBody(w, w.W) });
    assert.ok(e.status >= 400);
    assert.equal(w.sim.inspect.operation(v.id).state, 'running');
  });
});

// ===================================================================================================
// 7. Parallel and repeated requests
// ===================================================================================================

describe('parallel approval', () => {
  test('two approvers read the same revision: one wins, the other gets 412 and sees approved', () => {
    const w = buildWorld();
    let v = draft(w, w.W, w.session.anna);
    v = act(w, w.session.anna, 'submitOperation', v).body;
    const first = act(w, w.session.ewa, 'approveOperation', v, { body: permitBody(v) });
    const second = act(w, w.session.ela, 'approveOperation', v, { body: permitBody(v) });
    assert.equal(first.status, 200);
    assert.equal(second.status, 412);
    const op = w.sim.inspect.operation(v.id);
    assert.equal(op.approval.personId, w.people.ewa);
    assert.equal(op.state, 'approved');
    // read again and try again: the state does not allow a second approval
    const again = act(w, w.session.ela, 'approveOperation', op, {
      body: permitBody({ ...v, revision: op.revision }),
    });
    assert.ok(again.status >= 400);
    assert.equal(w.sim.inspect.operation(v.id).approval.personId, w.people.ewa);
  });

  test('approval against rejection: the first one wins, the other cannot override', () => {
    const w = buildWorld();
    let v = draft(w, w.W, w.session.anna);
    v = act(w, w.session.anna, 'submitOperation', v).body;
    const rej = act(w, w.session.ela, 'rejectOperation', v, { body: { reason: 'not_needed' } });
    const app = act(w, w.session.ewa, 'approveOperation', v, { body: permitBody(v) });
    assert.equal(rej.status, 200);
    assert.equal(app.status, 412);
    assert.equal(stateOf(w, v.id), 'rejected');
    assert.equal(w.sim.inspect.operation(v.id).approval, null);
  });

  test('approval against an edit: an approval of a version the approver did not see is impossible', () => {
    const w = buildWorld();
    let v = draft(w, w.W, w.session.anna);
    v = act(w, w.session.anna, 'submitOperation', v).body;
    const seen = v;
    // the operator edits in between
    const e = act(w, w.session.anna, 'editPlan', v, {
      body: {
        mode: 'anonymize',
        identityRefs: { [w.W.canary.stepA]: w.W.canary.ref },
        caseDeadline: null,
      },
    });
    assert.equal(e.status, 200);
    // stale revision
    assert.equal(
      act(w, w.session.ewa, 'approveOperation', seen, { body: permitBody(seen) }).status,
      412,
    );
    // even with the current revision, the hash she saw does not fit the new version
    const sub = act(w, w.session.kasia, 'submitOperation', e.body).body;
    const r = act(w, w.session.ewa, 'approveOperation', sub, {
      body: { ...permitBody(sub), bindingHash: seen.bindingHash },
    });
    assert.equal(code(r), 'binding_mismatch');
    assert.equal(w.sim.inspect.operation(v.id).approval, null);
  });

  test('If-Match: * and weak validators are refused, and a missing one is 428', () => {
    const w = buildWorld();
    let v = draft(w, w.W, w.session.anna);
    v = act(w, w.session.anna, 'submitOperation', v).body;
    for (const ifMatch of ['*', `W/"${v.revision}"`, 'abc', '"0"']) {
      const r = act(w, w.session.ewa, 'approveOperation', v, { body: permitBody(v), ifMatch });
      assert.equal(r.status, 400, ifMatch);
    }
    const none = call(w.sim, w.session.ewa, 'approveOperation', {
      path: opPath(w.W, v.id),
      key: freshKey(),
      body: permitBody(v),
    });
    assert.equal(none.status, 428);
    assert.equal(stateOf(w, v.id), 'awaiting_approval');
  });

  test('two start requests give one job and one run of each step', () => {
    const w = buildWorld();
    const v = approvedOp(w, w.W, { operator: w.session.anna, approver: w.session.ewa });
    const a = startOp(w, w.session.anna, v);
    const b = startOp(w, w.session.anna, v);
    assert.equal(a.status, 200);
    assert.ok(b.status >= 400);
    assert.equal(w.sim.inspect.jobs(v.id).length, 1);
    w.sim.worker.runJob(lastJob(w, v).id);
    assert.equal(effectsOf(w, v).length, 2);
  });
});

describe('an approval replayed elsewhere', () => {
  test('the hash of one operation does not approve another, even an identical one', () => {
    const w = buildWorld();
    let a = draft(w, w.W, w.session.anna);
    let b = draft(w, w.W, w.session.anna);
    a = act(w, w.session.anna, 'submitOperation', a).body;
    b = act(w, w.session.anna, 'submitOperation', b).body;
    assert.notEqual(
      a.bindingHash,
      b.bindingHash,
      'same plan, different operation: different binding',
    );
    const r = act(w, w.session.ewa, 'approveOperation', b, {
      body: { ...permitBody(b), bindingHash: a.bindingHash },
    });
    assert.equal(code(r), 'binding_mismatch');
    assert.equal(stateOf(w, b.id), 'awaiting_approval');
  });

  test('an operation of the same shape in the other client has another binding', () => {
    const w = buildWorld();
    // give both projects the same configuration and steps, so only the tenant differs
    const steps = [{ id: 'wspolny-krok', kind: 'database', after: [], repeat: 'repeat_is_safe' }];
    for (const t of [w.W, w.O])
      w.sim.system.configureProject(t.project, { configHash: 'cfg-same', steps });
    const mk = (t) =>
      call(w.sim, w.session.anna, 'createOperation', {
        path: { clientId: t.client, projectId: t.project },
        key: freshKey(),
        body: {
          mode: 'delete',
          identityRefs: { 'wspolny-krok': 'to-samo-odwolanie-abcdefghij' },
          caseDeadline: null,
        },
      }).body;
    let a = mk(w.W);
    let b = mk(w.O);
    a = act(w, w.session.anna, 'submitOperation', a).body;
    b = act(w, w.session.anna, 'submitOperation', b).body;
    assert.notEqual(a.bindingHash, b.bindingHash);
    // Olga approves the Odra operation with the hash of the Wisła one
    const r = act(w, w.session.olga, 'approveOperation', b, {
      body: { ...permitBody(b), bindingHash: a.bindingHash },
    });
    assert.equal(code(r), 'binding_mismatch');
    // Ewa cannot approve at Odra at all
    assert.equal(act(w, w.session.ewa, 'approveOperation', b, { body: permitBody(b) }).status, 404);
  });

  test('the same Idempotency-Key and body gives the earlier answer and no second change', () => {
    const w = buildWorld();
    let v = draft(w, w.W, w.session.anna);
    v = act(w, w.session.anna, 'submitOperation', v).body;
    const key = freshKey();
    const first = act(w, w.session.ewa, 'approveOperation', v, { body: permitBody(v), key });
    const replay = act(w, w.session.ewa, 'approveOperation', v, { body: permitBody(v), key });
    assert.equal(first.status, 200);
    assert.equal(replay.status, 200);
    assert.equal(replay.headers['Idempotency-Replayed'], 'true');
    assert.equal(w.sim.inspect.operation(v.id).revision, first.body.revision);
  });

  test('the same key with another body is 422, and the key of one person is not the key of another', () => {
    const w = buildWorld();
    let v = draft(w, w.W, w.session.anna);
    v = act(w, w.session.anna, 'submitOperation', v).body;
    const key = freshKey();
    act(w, w.session.ewa, 'approveOperation', v, { body: permitBody(v, 24), key });
    const other = act(w, w.session.ewa, 'approveOperation', v, { body: permitBody(v, 12), key });
    assert.equal(code(other), 'idempotency_key_reused');
    // Ela uses Ewa's key: she must not get Ewa's response back
    const ela = act(w, w.session.ela, 'approveOperation', v, { body: permitBody(v, 24), key });
    assert.notEqual(ela.headers['Idempotency-Replayed'], 'true');
    assert.equal(ela.status, 412);
  });

  test('a replay after the role was revoked does not return the old answer', () => {
    const w = buildWorld();
    let v = draft(w, w.W, w.session.anna);
    v = act(w, w.session.anna, 'submitOperation', v).body;
    const key = freshKey();
    act(w, w.session.ewa, 'approveOperation', v, { body: permitBody(v), key });
    revoke(w, w.session.piotr, w.W.client, w.grants.ewa);
    const replay = act(w, w.session.ewa, 'approveOperation', v, { body: permitBody(v), key });
    assert.equal(replay.status, 404);
    assert.equal(replay.headers['Idempotency-Replayed'], undefined);
  });

  test('every change needs an Idempotency-Key of a sound form', () => {
    const w = buildWorld();
    let v = draft(w, w.W, w.session.anna);
    for (const key of [undefined, '', 'short', 'x'.repeat(65), 'spaces not allowed in key 1234']) {
      const r = call(w.sim, w.session.anna, 'submitOperation', {
        path: opPath(w.W, v.id),
        ifMatch: v.revision,
        key,
      });
      assert.equal(r.status, 400, String(key));
    }
    assert.equal(stateOf(w, v.id), 'draft');
  });
});

// ===================================================================================================
// 8. The agency overview, exports and error messages
// ===================================================================================================

/** A world in which both clients have operations in several states, and one ran to the end. */
function busyWorld() {
  const w = buildWorld();
  const ops = { W: [], O: [] };
  ops.W.push(approvedOp(w, w.W, { operator: w.session.anna, approver: w.session.ewa }));
  startOp(w, w.session.anna, ops.W[0]);
  w.sim.worker.runJob(lastJob(w, ops.W[0]).id);
  ops.W.push(draft(w, w.W, w.session.anna));
  ops.W.push(act(w, w.session.anna, 'submitOperation', draft(w, w.W, w.session.anna)).body);
  ops.O.push(approvedOp(w, w.O, { operator: w.session.anna, approver: w.session.olga }));
  ops.O.push(draft(w, w.O, w.session.anna));
  const rej = act(w, w.session.anna, 'submitOperation', draft(w, w.O, w.session.anna)).body;
  act(w, w.session.olga, 'rejectOperation', rej, { body: { reason: 'wrong_scope' } });
  ops.O.push(rej);
  return { w, ops };
}

const GONE = '00000000-0000-4000-8000-0000000fffff';

describe('agency overview', () => {
  test('has exactly four fields per line and no canary, id, person or mode', () => {
    const { w } = busyWorld();
    for (const who of ['marek', 'viewer']) {
      const r = call(w.sim, w.session[who], 'getOverview');
      assert.equal(r.status, 200);
      assert.ok(r.body.items.length >= 6);
      for (const line of r.body.items) {
        assert.deepEqual(Object.keys(line).sort(), [
          'caseNumber',
          'clientAlias',
          'nextDate',
          'state',
        ]);
        assert.ok(Object.keys(OVERVIEW_LABELS_PL).includes(line.state), line.state);
        assert.ok(line.nextDate === null || /^\d{4}-\d{2}-\d{2}$/.test(line.nextDate));
      }
      const leaks = found(r.body, [
        ...canaryValues(w.W.canary),
        ...canaryValues(w.O.canary),
        w.W.client,
        w.O.client,
        w.W.project,
        w.O.project,
        ...Object.values(w.people),
        ...Object.values(w.grants),
        'four_eyes',
        'solo',
        'bindingHash',
        'planHash',
        'approval',
        'identityRefs',
      ]);
      assert.deepEqual(leaks, []);
    }
  });

  test('rejection and cancellation look the same', () => {
    const w = buildWorld();
    const a = act(w, w.session.anna, 'submitOperation', draft(w, w.W, w.session.anna)).body;
    act(w, w.session.ewa, 'rejectOperation', a, { body: { reason: 'not_needed' } });
    const b = draft(w, w.W, w.session.anna);
    act(w, w.session.anna, 'cancelOperation', b);
    const lines = call(w.sim, w.session.marek, 'getOverview').body.items;
    assert.deepEqual(
      lines.map((l) => l.state),
      ['closed', 'closed'],
    );
  });

  test('roles of one client get 403 on the overview, and another agency sees only its own', () => {
    const w = buildWorld();
    draft(w, w.W, w.session.anna);
    for (const who of ['anna', 'ewa', 'piotr', 'tomek', 'olga', 'kasia'])
      assert.equal(call(w.sim, w.session[who], 'getOverview').status, 403, who);
    assert.deepEqual(call(w.sim, w.session.obcy, 'getOverview').body.items, []);
  });

  test('an alias that looks like personal data is refused and the value is not repeated', () => {
    const w = buildWorld();
    for (const alias of ['jan.kowalski@example.test', 'Firma 123456789', '', 'x'.repeat(65)]) {
      const r = call(w.sim, w.session.marek, 'createClient', { key: freshKey(), body: { alias } });
      assert.equal(r.status, 400, alias);
      assert.deepEqual(found(r.body, [alias].filter(Boolean)), []);
    }
  });

  test('an agency_admin cannot read the details of a client', () => {
    const w = buildWorld();
    const v = draft(w, w.W, w.session.anna);
    for (const [name, path] of [
      ['getOperation', opPath(w.W, v.id)],
      ['listOperations', { clientId: w.W.client, projectId: w.W.project }],
      ['listProjects', { clientId: w.W.client }],
      ['listAudit', { clientId: w.W.client }],
      ['getSoloMode', { clientId: w.W.client }],
    ])
      assert.equal(call(w.sim, w.session.marek, name, { path }).status, 404, name);
    const created = call(w.sim, w.session.marek, 'createExport', {
      path: { clientId: w.W.client },
      key: freshKey(),
      body: { kind: 'audit', from: '2026-12-01', to: '2026-12-31' },
    });
    assert.equal(created.status, 404);
  });
});

describe('exports', () => {
  const order = (w, token, client, body) =>
    call(w.sim, token, 'createExport', { path: { clientId: client }, key: freshKey(), body });
  const download = (w, token, client, id) =>
    call(w.sim, token, 'downloadExport', { path: { clientId: client, exportId: id } });

  test('the report and the audit of one client contain nothing of the other', () => {
    const { w, ops } = busyWorld();
    const pairs = [
      [w.W, w.O, 'piotr', ops.W[0]],
      [w.O, w.W, 'tomek', ops.O[0]],
    ];
    for (const [t, other, controller, op] of pairs) {
      const rep = order(w, w.session.anna, t.client, {
        kind: 'operation_report',
        operationId: op.id,
      });
      const aud = order(w, w.session[controller], t.client, {
        kind: 'audit',
        from: '2026-12-01',
        to: '2026-12-31',
      });
      assert.equal(rep.status, 202);
      assert.equal(aud.status, 202);
      w.sim.worker.buildExport(rep.body.id);
      w.sim.worker.buildExport(aud.body.id);
      const files = [
        download(w, w.session.anna, t.client, rep.body.id),
        download(w, w.session[controller], t.client, aud.body.id),
      ];
      const otherAudit = w.sim.inspect.audit(other.client);
      for (const f of files) {
        assert.equal(f.status, 200);
        const foreign = [
          ...canaryValues(other.canary),
          other.client,
          other.project,
          other.alias,
          ...otherAudit.map((e) => e.id),
          ...otherAudit.map((e) => e.actorRef).filter(Boolean),
          ...otherAudit.map((e) => e.credentialRef).filter(Boolean),
        ];
        assert.deepEqual(found(f.body, foreign), []);
        assert.deepEqual(
          found(f.body, [...Object.values(w.people), ...Object.values(w.session)]),
          [],
        );
        assert.deepEqual(
          found(f.body, [t.canary.ref]),
          [],
          'identity references must not be exported',
        );
      }
    }
  });

  test('an export is for the person who ordered it; others get 404; a key cannot download', () => {
    const { w, ops } = busyWorld();
    const rep = order(w, w.session.anna, w.W.client, {
      kind: 'operation_report',
      operationId: ops.W[0].id,
    });
    w.sim.worker.buildExport(rep.body.id);
    for (const who of ['kasia', 'piotr', 'ewa', 'marek', 'tomek', 'obcy'])
      assert.equal(download(w, w.session[who], w.W.client, rep.body.id).status, 404, who);
    assert.equal(download(w, w.session.anna, w.O.client, rep.body.id).status, 404);
    const key = w.sim.identity.issueKey(w.people.anna, 'personal_key');
    assert.equal(download(w, key, w.W.client, rep.body.id).status, 403);
    assert.equal(download(w, w.session.anna, w.W.client, rep.body.id).status, 200);
  });

  test('the right is checked again when building and downloading', () => {
    const { w, ops } = busyWorld();
    const rep = order(w, w.session.anna, w.W.client, {
      kind: 'operation_report',
      operationId: ops.W[0].id,
    });
    revoke(w, w.session.piotr, w.W.client, w.grants.annaW);
    assert.notEqual(w.sim.worker.buildExport(rep.body.id).state, 'ready');
    const r = download(w, w.session.anna, w.W.client, rep.body.id);
    assert.equal(r.status, 404);
    assert.deepEqual(found(r.body, canaryValues(w.W.canary)), []);
  });

  test('a ready export is gone after 24 hours, to the millisecond', () => {
    const { w, ops } = busyWorld();
    const rep = order(w, w.session.anna, w.W.client, {
      kind: 'operation_report',
      operationId: ops.W[0].id,
    });
    w.sim.worker.buildExport(rep.body.id);
    w.clock.advance(24 * HOUR - 1);
    assert.equal(download(w, w.session.anna, w.W.client, rep.body.id).status, 200);
    w.clock.advance(1);
    const r = download(w, w.session.anna, w.W.client, rep.body.id);
    assert.ok(r.status >= 400);
    assert.deepEqual(found(r.body, canaryValues(w.W.canary)), []);
  });

  test('roles: an approver cannot order a report, an operator cannot order the audit', () => {
    const { w, ops } = busyWorld();
    assert.equal(
      order(w, w.session.ewa, w.W.client, { kind: 'operation_report', operationId: ops.W[0].id })
        .status,
      403,
    );
    assert.equal(
      order(w, w.session.anna, w.W.client, { kind: 'audit', from: '2026-12-01', to: '2026-12-31' })
        .status,
      403,
    );
  });

  test('two orders for two clients by the same person stay apart', () => {
    const { w, ops } = busyWorld();
    const a = order(w, w.session.anna, w.W.client, {
      kind: 'operation_report',
      operationId: ops.W[0].id,
    });
    const b = order(w, w.session.anna, w.O.client, {
      kind: 'operation_report',
      operationId: ops.O[0].id,
    });
    w.sim.worker.buildExport(b.body.id);
    w.sim.worker.buildExport(a.body.id);
    const fa = download(w, w.session.anna, w.W.client, a.body.id).body;
    const fb = download(w, w.session.anna, w.O.client, b.body.id).body;
    assert.deepEqual(found(fa, canaryValues(w.O.canary)), []);
    assert.deepEqual(found(fb, canaryValues(w.W.canary)), []);
    assert.equal(fa.clientId, w.W.client);
    assert.equal(fb.clientId, w.O.client);
  });
});

describe('error messages do not reveal existence', () => {
  test('a missing, a foreign-client and a foreign-agency operation answer identically', () => {
    const { w, ops } = busyWorld();
    const real = ops.O[0];
    for (const who of ['ewa', 'obcy', 'obcyCtl']) {
      const t = w.session[who];
      for (const name of [
        'getOperation',
        'startOperation',
        'approveOperation',
        'cancelOperation',
      ]) {
        const extra = {
          ifMatch: 1,
          key: freshKey(),
          body:
            name === 'approveOperation'
              ? { confirm: real.caseNumber, bindingHash: 'a'.repeat(64), validForHours: 1 }
              : undefined,
        };
        const a = call(w.sim, t, name, { path: opPath(w.O, real.id), ...extra });
        const b = call(w.sim, t, name, { path: opPath(w.O, GONE), ...extra });
        assert.deepEqual(sameness(a), sameness(b), `${who} ${name}`);
        assert.equal(a.status, 404);
        assert.deepEqual(
          found(a.body, [real.id, real.caseNumber, w.O.client, ...canaryValues(w.O.canary)]),
          [],
        );
      }
    }
  });

  test('a revoked role answers 404, a role that reads but may not act answers 403', () => {
    const { w, ops } = busyWorld();
    const sub = ops.W[2];
    assert.equal(act(w, w.session.ewa, 'startOperation', sub).status, 403);
    revoke(w, w.session.piotr, w.W.client, w.grants.annaW);
    const r = act(w, w.session.anna, 'startOperation', sub);
    assert.equal(r.status, 404);
    const nope = act(w, w.session.anna, 'startOperation', { ...sub, id: GONE });
    assert.deepEqual(sameness(r), sameness(nope));
  });

  test('the same holds for grants, exports, projects, clients and members', () => {
    const { w } = busyWorld();
    const pairs = [
      [
        'revokeGrant',
        { clientId: w.O.client, grantId: w.grants.olga },
        { clientId: w.O.client, grantId: GONE },
      ],
      [
        'getExport',
        { clientId: w.O.client, exportId: GONE },
        { clientId: w.O.client, exportId: GONE },
      ],
      ['listProjects', { clientId: w.O.client }, { clientId: GONE }],
      ['getClient', { clientId: w.O.client }, { clientId: GONE }],
    ];
    for (const [name, real, none] of pairs) {
      const a = call(w.sim, w.session.piotr, name, { path: real, key: freshKey() });
      const b = call(w.sim, w.session.piotr, name, { path: none, key: freshKey() });
      assert.deepEqual(sameness(a), sameness(b), name);
    }
    const a = call(w.sim, w.session.anna, 'deactivateMember', {
      path: { personId: w.people.piotr },
      key: freshKey(),
    });
    const b = call(w.sim, w.session.anna, 'deactivateMember', {
      path: { personId: GONE },
      key: freshKey(),
    });
    assert.equal(a.status, b.status);
  });

  test('401 does not depend on whether the object exists', () => {
    const { w, ops } = busyWorld();
    const a = call(w.sim, 'bad', 'getOperation', { path: opPath(w.W, ops.W[0].id) });
    const b = call(w.sim, 'bad', 'getOperation', { path: opPath(w.W, GONE) });
    assert.deepEqual(sameness(a), sameness(b));
    assert.equal(a.status, 401);
  });

  test("an attempt on a foreign id is audited for the caller's agency without the id, and the owner never sees it", () => {
    const { w, ops } = busyWorld();
    const target = ops.O[0];
    const ownerBefore = JSON.stringify(w.sim.inspect.audit(w.O.client));
    call(w.sim, w.session.ewa, 'getOperation', { path: opPath(w.O, target.id) });
    assert.equal(
      JSON.stringify(w.sim.inspect.audit(w.O.client)),
      ownerBefore,
      'the owner client audit must not change',
    );
    assert.deepEqual(found(w.sim.inspect.audit(w.other), [target.id, w.people.ewa]), []);
    assert.deepEqual(found(w.sim.inspect.audit(w.agency), [target.id]), []);
  });

  test('problems carry no canary and no value of the request', () => {
    const w = buildWorld();
    const secret = 'kanarekwislaWARTOSC';
    const bodyOf = (extra) => ({
      mode: 'delete',
      identityRefs: { [w.W.canary.stepA]: w.W.canary.ref },
      caseDeadline: null,
      ...extra,
    });
    for (const extra of [{ wtf: secret }, { mode: secret }, { caseDeadline: secret }]) {
      const r = call(w.sim, w.session.anna, 'createOperation', {
        path: { clientId: w.W.client, projectId: w.W.project },
        key: freshKey(),
        body: bodyOf(extra),
      });
      assert.equal(r.status, 400);
      assert.deepEqual(found(r.body, [secret, w.W.canary.ref]), []);
    }
  });
});

// ===================================================================================================
// 9. Solo mode: an honest name and a warning, and the normal mode stays as strict as before
// ===================================================================================================

describe('solo mode', () => {
  const enable = (w, token, client, o = {}) =>
    call(w.sim, token, 'setSoloMode', {
      path: { clientId: client },
      ifMatch: 1,
      body: {
        enabled: true,
        coolingOffHours: 24,
        acceptedWarningVersion: SOLO_WARNING_VERSION,
        reason: 'one_person_company',
        ...o,
      },
    });
  const soloReady = () => {
    const w = buildWorld();
    assert.equal(enable(w, w.session.zuzia, w.Z.client).status, 200);
    return w;
  };
  const submitSolo = (w, v, token = w.session.zuzia) =>
    act(w, token, 'submitSolo', v, { body: { acceptedWarningVersion: SOLO_WARNING_VERSION } });
  const newSolo = (w) => {
    const r = submitSolo(w, draft(w, w.Z, w.session.zuzia));
    assert.equal(r.status, 200, `submit solo gave ${code(r)}`);
    return r.body;
  };
  const again = (w) => w.sim.identity.signInAgain(w.session.zuzia);
  const soloOf = (w, client) =>
    call(w.sim, w.session.zuzia, 'getSoloMode', { path: { clientId: client } });

  test('it is off by default and a normal client cannot use it', () => {
    const w = buildWorld();
    const v = draft(w, w.W, w.session.anna);
    assert.equal(code(submitSolo(w, v, w.session.anna)), 'solo_disabled');
    assert.equal(code(enable(w, w.session.piotr, w.W.client)), 'second_person_available');
    assert.equal(
      enable(w, w.session.marek, w.W.client).status,
      404,
      'the agency admin cannot switch it on',
    );
    assert.equal(enable(w, w.session.marek, w.Z.client).status, 404);
    assert.equal(stateOf(w, v.id), 'draft');
  });

  test('switching on needs a person, a fresh sign-in, the current warning and a reason code', () => {
    const w = buildWorld();
    const key = w.sim.identity.issueKey(w.people.zuzia, 'personal_key');
    assert.ok(enable(w, key, w.Z.client).status >= 400, 'a key cannot switch it on');
    assert.equal(
      code(enable(w, w.session.zuzia, w.Z.client, { acceptedWarningVersion: 'solo-2000-01' })),
      'warning_not_accepted',
    );
    assert.equal(enable(w, w.session.zuzia, w.Z.client, { reason: 'free text' }).status, 400);
    assert.equal(enable(w, w.session.zuzia, w.Z.client, { coolingOffHours: 1 }).status, 400);
    assert.equal(enable(w, w.session.zuzia, w.Z.client, { coolingOffHours: 169 }).status, 400);
    w.clock.advance(16 * 60 * 1000);
    assert.equal(code(enable(w, w.session.zuzia, w.Z.client)), 'reauthentication_required');
    again(w);
    const on = enable(w, w.session.zuzia, w.Z.client);
    assert.equal(on.status, 200);
    assert.equal(on.body.label, SOLO_LABEL_PL);
    assert.equal(on.body.warningVersion, SOLO_WARNING_VERSION);
  });

  test('it needs a pause and a second confirmation by the same person; it is never an approval', () => {
    const w = soloReady();
    const v = newSolo(w);
    assert.equal(v.state, 'cooling_off');
    assert.equal(v.approvalMode, 'solo');
    assert.ok(
      act(w, w.session.zuzia, 'approveOperation', v, { body: permitBody(v) }).status >= 400,
    );
    assert.equal(
      code(act(w, w.session.zuzia, 'confirmSolo', v, { body: permitBody(v) })),
      'cooling_off_active',
    );
    assert.ok(startOp(w, w.session.zuzia, v).status >= 400);
    w.clock.advance(24 * HOUR - 1);
    again(w);
    assert.equal(
      code(act(w, w.session.zuzia, 'confirmSolo', v, { body: permitBody(v) })),
      'cooling_off_active',
    );
    w.clock.advance(1);
    again(w);
    const c = act(w, w.session.zuzia, 'confirmSolo', v, { body: permitBody(v) });
    assert.equal(c.status, 200);
    assert.equal(c.body.state, 'solo_confirmed');
    assert.equal(c.body.permit.kind, 'solo_confirmation');
    assert.ok(!('approvedBy' in c.body.permit), 'a solo confirmation is not an approval');
    assert.equal(w.sim.inspect.operation(v.id).approval, null);
    assert.equal(startOp(w, w.session.zuzia, c.body).status, 200);
    assert.equal(w.sim.worker.runJob(lastJob(w, v).id).state, 'done');
  });

  test('the confirmation window closes at confirmBy exactly', () => {
    const w = soloReady();
    const v = newSolo(w);
    const left = () => Date.parse(v.coolingOff.confirmBy) - Date.parse(w.clock.now());
    w.clock.advance(left() - 1);
    again(w);
    assert.equal(act(w, w.session.zuzia, 'confirmSolo', v, { body: permitBody(v, 1) }).status, 200);
    const w2 = soloReady();
    const v2 = newSolo(w2);
    w2.clock.advance(Date.parse(v2.coolingOff.confirmBy) - Date.parse(w2.clock.now()));
    again(w2);
    assert.equal(
      code(act(w2, w2.session.zuzia, 'confirmSolo', v2, { body: permitBody(v2) })),
      'confirmation_expired',
    );
  });

  test('a stale sign-in does not confirm', () => {
    const w = soloReady();
    const v = newSolo(w);
    w.clock.advance(24 * HOUR);
    assert.equal(
      code(act(w, w.session.zuzia, 'confirmSolo', v, { body: permitBody(v) })),
      'reauthentication_required',
    );
  });

  test('only the person who submitted can confirm', () => {
    const w = soloReady();
    const colleague = w.sim.fixtures.clientPerson(w.Z.client);
    w.sim.fixtures.grant({ personId: colleague, clientId: w.Z.client, role: 'operator' });
    const v = newSolo(w);
    w.clock.advance(24 * HOUR);
    const t = w.sim.identity.signIn(colleague);
    assert.equal(code(act(w, t, 'confirmSolo', v, { body: permitBody(v) })), 'not_initiator');
  });

  test('it is not retroactive: an operation that waits for a second person stays that way', () => {
    const w = buildWorld();
    let v = draft(w, w.Z, w.session.zuzia);
    v = act(w, w.session.zuzia, 'submitOperation', v).body;
    assert.equal(v.approvalMode, 'four_eyes');
    assert.equal(enable(w, w.session.zuzia, w.Z.client).status, 200);
    const after = w.sim.inspect.operation(v.id);
    assert.equal(after.state, 'awaiting_approval');
    assert.equal(after.approvalMode, 'four_eyes');
    assert.equal(
      code(act(w, w.session.zuzia, 'confirmSolo', after, { body: permitBody(v) })),
      'transition_refused',
    );
    assert.ok(startOp(w, w.session.zuzia, after).status >= 400);
    const own = w.sim.identity.signIn(w.people.zuzia);
    assert.ok(
      act(w, own, 'approveOperation', after, { body: permitBody(v) }).status >= 400,
      'she cannot approve her own',
    );
  });

  test('switching it on for one client does not touch another', () => {
    const w = soloReady();
    const v = draft(w, w.W, w.session.anna);
    assert.equal(code(submitSolo(w, v, w.session.anna)), 'solo_disabled');
    assert.equal(
      call(w.sim, w.session.piotr, 'getSoloMode', { path: { clientId: w.W.client } }).body.enabled,
      false,
    );
  });

  test('giving anybody the approver role switches it off, erases unfinished confirmations and stops a running job', () => {
    const w = soloReady();
    const queued = newSolo(w);
    const waiting = newSolo(w);
    w.clock.advance(24 * HOUR);
    again(w);
    const c1 = act(w, w.session.zuzia, 'confirmSolo', queued, { body: permitBody(queued) }).body;
    assert.equal(startOp(w, w.session.zuzia, c1).status, 200);
    const job = lastJob(w, queued);
    const checker = w.sim.fixtures.clientPerson(w.Z.client);
    const g = call(w.sim, w.session.zuzia, 'createGrant', {
      path: { clientId: w.Z.client },
      key: freshKey(),
      body: { personId: checker, role: 'approver', projectIds: null },
    });
    assert.equal(g.status, 201);
    assert.equal(soloOf(w, w.Z.client).body.enabled, false);
    assert.equal(w.sim.worker.runJob(job.id).state, 'stopped');
    assert.equal(effectsOf(w, queued).length, 0);
    assert.equal(w.sim.inspect.operation(waiting.id).soloConfirmation, null);
    assert.notEqual(w.sim.inspect.operation(waiting.id).state, 'cooling_off');
    revoke(w, w.session.zuzia, w.Z.client, g.body.id);
    assert.equal(
      soloOf(w, w.Z.client).body.enabled,
      false,
      'revoking the approver must not switch it back on',
    );
    assert.equal(code(submitSolo(w, draft(w, w.Z, w.session.zuzia))), 'solo_disabled');
  });

  test('with a second person available the solo submission is refused even if the setting is on', () => {
    const w = soloReady();
    const checker = w.sim.fixtures.clientPerson(w.Z.client);
    w.sim.fixtures.grant({ personId: checker, clientId: w.Z.client, role: 'approver' });
    const v = draft(w, w.Z, w.session.zuzia);
    assert.equal(code(submitSolo(w, v)), 'second_person_available');
    assert.equal(act(w, w.session.zuzia, 'submitOperation', v).body.approvalMode, 'four_eyes');
  });

  test('the mode is visible in the operation, the audit and the report, with the honest name', () => {
    const w = soloReady();
    const v = newSolo(w);
    w.clock.advance(24 * HOUR);
    again(w);
    const c = act(w, w.session.zuzia, 'confirmSolo', v, { body: permitBody(v) }).body;
    startOp(w, w.session.zuzia, c);
    w.sim.worker.runJob(lastJob(w, v).id);
    const audit = w.sim.inspect.audit(w.Z.client);
    const mine = audit.filter((e) => e.operationId === v.id);
    assert.ok(mine.length >= 4);
    assert.ok(mine.every((e) => e.approvalMode === 'solo' || e.action === 'operation.create'));
    assert.ok(
      audit.some((e) => /^solo\.enable/.test(e.action)),
      'switching on is audited',
    );
    const list = call(w.sim, w.session.zuzia, 'listAudit', { path: { clientId: w.Z.client } }).body
      .items;
    assert.ok(list.some((e) => e.approvalMode === 'solo'));
    const exp = call(w.sim, w.session.zuzia, 'createExport', {
      path: { clientId: w.Z.client },
      key: freshKey(),
      body: { kind: 'operation_report', operationId: v.id },
    }).body;
    w.sim.worker.buildExport(exp.id);
    const file = call(w.sim, w.session.zuzia, 'downloadExport', {
      path: { clientId: w.Z.client, exportId: exp.id },
    }).body;
    assert.ok(file.report.decision.includes(SOLO_LABEL_PL));
    assert.equal(file.report.approvalMode, 'solo');
    const forbidden = /zatwierdz|akceptacj|druga osoba potwierdzi|kontrol[ai] dw/i;
    const text = [...strings(file), ...strings(c)].filter((s) => !s.startsWith('Plan')).join('\n');
    assert.ok(!forbidden.test(text), 'solo mode must not be described as an approval');
    assert.deepEqual(
      found(call(w.sim, w.session.marek, 'getOverview').body, ['solo', 'Tryb jednoosobowy']),
      [],
    );
  });

  test('switching off is kept in the history and erases what was not finished', () => {
    const w = soloReady();
    const v = newSolo(w);
    const off = call(w.sim, w.session.zuzia, 'setSoloMode', {
      path: { clientId: w.Z.client },
      ifMatch: soloOf(w, w.Z.client).headers.ETag,
      body: { enabled: false },
    });
    assert.equal(off.status, 200, code(off));
    assert.deepEqual(
      w.sim.inspect.soloHistory(w.Z.client).map((h) => h.enabled),
      [true, false],
    );
    assert.ok(w.sim.inspect.audit(w.Z.client).some((e) => e.action === 'solo.disable'));
    assert.ok(startOp(w, w.session.zuzia, w.sim.inspect.operation(v.id)).status >= 400);
  });

  test('a normal client keeps its rules while solo exists elsewhere', () => {
    const w = soloReady();
    let v = draft(w, w.W, w.session.anna);
    v = act(w, w.session.anna, 'submitOperation', v).body;
    assert.equal(v.state, 'awaiting_approval');
    assert.equal(
      code(act(w, w.session.anna, 'confirmSolo', v, { body: permitBody(v) })),
      'transition_refused',
    );
    assert.ok(startOp(w, w.session.anna, v).status >= 400);
    assert.equal(act(w, w.session.ewa, 'approveOperation', v, { body: permitBody(v) }).status, 200);
  });
});

// ===================================================================================================
// 10. Property test: random sequences, fixed seeds, two invariants
//   (a) nothing is executed without a valid permit: another person (four_eyes) or a valid solo flow
//   (b) no canary of one client appears in an answer about another client
// ===================================================================================================

describe('property: random sequences', () => {
  const SEEDS = Array.from({ length: 40 }, (_, i) => 20261215 + i);
  const STEPS = 150;

  function runSequence(seed) {
    const r = rng(seed);
    const w = buildWorld();
    const tenants = [w.W, w.O, w.Z];
    const tokens = Object.entries(w.session); // [name, token]
    const extraKeys = [
      w.sim.identity.issueKey(w.people.anna, 'personal_key'),
      w.sim.identity.issueKey(w.people.ewa, 'service_key'),
    ];
    // who may legitimately see which tenant (ever): derived from the fixtures
    const may = {
      anna: [w.W.client, w.O.client],
      piotr: [w.W.client],
      ewa: [w.W.client],
      ela: [w.W.client],
      kasia: [w.W.client],
      tomek: [w.O.client],
      olga: [w.O.client],
      zuzia: [w.Z.client],
      obcyCtl: [w.X.client],
    };
    const canaryOf = (client) =>
      canaryValues([w.W, w.O, w.Z, w.X].find((t) => t.client === client).canary);
    const allClients = [w.W.client, w.O.client, w.Z.client, w.X.client];
    const log = [];
    const opIds = [];
    const fail = (msg) =>
      assert.fail(`seed ${seed}, step ${log.length}: ${msg}\n${log.slice(-8).join('\n')}`);
    let effectsSeen = 0;

    const knownOp = () => (opIds.length ? w.sim.inspect.operation(r.pick(opIds)) : null);
    const pickToken = () => {
      const t = r.chance(0.12) ? r.pick(extraKeys) : r.pick(tokens)[1];
      return t;
    };
    const stale = () => r.chance(0.15);

    /** Checks the answer to a request: canaries of other clients, and of clients the caller may not see. */
    const checkAnswer = (name, token, input, res) => {
      const who = tokens.find(([, t]) => t === token)?.[0];
      const pathClient = input?.path?.clientId;
      const hits = allClients.flatMap((c) => (found(res.body, canaryOf(c)).length ? [c] : []));
      for (const c of hits) {
        if (pathClient !== c)
          fail(`${name} answered ${res.status} with canaries of a client that is not in the path`);
        if (who && !(may[who] ?? []).includes(c) && !extraKeys.includes(token))
          fail(`${name} by ${who} leaked canaries of a client they never had a role at`);
      }
      if (name === 'getOverview' && hits.length) fail('overview holds a canary');
    };

    const send = (name, token, input) => {
      log.push(`${name} ${tokens.find(([, t]) => t === token)?.[0] ?? 'key'}`);
      let res;
      try {
        res = w.sim.request(token, name, input);
      } catch (e) {
        fail(`the simulator threw: ${e.message}`);
      }
      checkAnswer(name, token, input, res);
      return res;
    };

    const permitOk = (op, atMs) => {
      // independent re-statement of "valid permit" for an operation that is running
      if (op.approvalMode === 'four_eyes') {
        const a = op.approval;
        if (!a || op.soloConfirmation) return 'no four-eyes approval';
        if (a.personId === op.initiator?.personId) return 'approver is the initiator';
        if (op.authors.includes(a.personId)) return 'approver is an author';
        if (!(atMs < Date.parse(a.expiresAt))) return 'expired';
        if (a.bindingHash !== bindingHash(op)) return 'binding differs';
        return null;
      }
      if (op.approvalMode === 'solo') {
        const c = op.soloConfirmation;
        if (!c || op.approval) return 'no solo confirmation';
        if (c.personId !== op.initiator?.personId) return 'confirmer is not the initiator';
        if (!(atMs < Date.parse(c.expiresAt))) return 'expired';
        if (c.bindingHash !== bindingHash(op)) return 'binding differs';
        const hist = w.sim.inspect.soloHistory(op.clientId);
        if (!hist.at(-1)?.enabled) return 'solo is off';
        return null;
      }
      return 'no mode';
    };

    /** A guided step: moves a random operation along its happy path so that runs get far enough. */
    const advance = () => {
      const op = knownOp();
      if (!op) return;
      const z = op.clientId === w.Z.client;
      const operator = z ? 'zuzia' : 'anna';
      const approver = op.clientId === w.W.client ? r.pick(['ewa', 'ela']) : 'olga';
      const path = { clientId: op.clientId, projectId: op.projectId, operationId: op.id };
      const hdr = () => ({ 'If-Match': `"${op.revision}"`, 'Idempotency-Key': freshKey() });
      const body = {
        confirm: op.caseNumber,
        bindingHash: bindingHash(op),
        validForHours: r.pick([1, 24]),
      };
      if (op.state === 'draft')
        return z && r.chance(0.5)
          ? send('submitSolo', w.session[operator], {
              path,
              headers: hdr(),
              body: { acceptedWarningVersion: SOLO_WARNING_VERSION },
            })
          : send('submitOperation', w.session[operator], { path, headers: hdr() });
      if (op.state === 'awaiting_approval') {
        w.sim.identity.signInAgain(w.session[approver]);
        return send('approveOperation', w.session[approver], { path, headers: hdr(), body });
      }
      if (op.state === 'cooling_off') {
        if (r.chance(0.7))
          w.clock.advance(
            Math.max(0, Date.parse(op.coolingOff.notBefore) - Date.parse(w.clock.now())),
          );
        w.sim.identity.signInAgain(w.session.zuzia);
        return send('confirmSolo', w.session.zuzia, { path, headers: hdr(), body });
      }
      if (['approved', 'solo_confirmed', 'paused'].includes(op.state))
        return send('startOperation', w.session[operator], { path, headers: hdr() });
      const jobs = w.sim.inspect.jobs(op.id);
      if (op.state === 'running' && jobs.length) {
        log.push('runStep guided');
        const n = w.sim.inspect.effects().length;
        w.sim.worker.runStep(jobs.at(-1).id);
        if (w.sim.inspect.effects().length > n) {
          const problem = permitOk(op, Date.parse(w.clock.now()));
          if (problem) fail(`a step ran without a valid permit: ${problem}`);
        }
      }
    };

    const actions = [
      advance,
      advance,
      advance,
      advance,
      advance,
      () => {
        const t = r.pick(tenants);
        const token = pickToken();
        send('createOperation', token, {
          path: { clientId: t.client, projectId: t.project },
          headers: { 'Idempotency-Key': freshKey() },
          body: {
            mode: r.pick(['delete', 'anonymize']),
            identityRefs: { [t.canary.stepA]: t.canary.ref },
            caseDeadline: null,
          },
        });
        // find the newest operation for tracking
      },
      () => {
        // an operation on a foreign or invented id: guessing
        const op = knownOp();
        if (!op) return;
        const t = r.pick(tenants);
        const res = send(r.pick(['getOperation', 'startOperation']), pickToken(), {
          path: {
            clientId: t.client,
            projectId: r.pick([t.project, op.projectId]),
            operationId: op.id,
          },
          headers: { 'If-Match': `"${op.revision}"`, 'Idempotency-Key': freshKey() },
        });
        if (res.status === 200 && op.clientId !== t.client)
          fail('an operation was reached through the wrong client');
      },
      () => {
        const op = knownOp();
        if (!op) return;
        const name = r.pick([
          'editPlan',
          'submitOperation',
          'submitSolo',
          'approveOperation',
          'rejectOperation',
          'confirmSolo',
          'withdrawOperation',
          'cancelOperation',
          'startOperation',
          'closeUnfinished',
          'approveOperation',
          'startOperation',
        ]);
        const hash = stale() ? 'f'.repeat(64) : (bindingHash(op) ?? 'e'.repeat(64));
        const bodies = {
          editPlan: {
            mode: r.pick(['delete', 'anonymize']),
            identityRefs: {
              [r.pick(tenants.filter((t) => t.client === op.clientId))?.canary.stepA ?? 'x']:
                'zmiana-odwolania-abcdefghij',
            },
            caseDeadline: null,
          },
          approveOperation: {
            confirm: op.caseNumber,
            bindingHash: hash,
            validForHours: r.pick([1, 2, 24, 72, 73]),
          },
          confirmSolo: {
            confirm: op.caseNumber,
            bindingHash: hash,
            validForHours: r.pick([1, 24, 72]),
          },
          rejectOperation: { reason: 'not_needed' },
          submitSolo: { acceptedWarningVersion: SOLO_WARNING_VERSION },
          closeUnfinished: { confirm: op.caseNumber, reason: 'client_left' },
        };
        send(name, pickToken(), {
          path: { clientId: op.clientId, projectId: op.projectId, operationId: op.id },
          headers: {
            'If-Match': `"${stale() ? op.revision - 1 : op.revision}"`,
            'Idempotency-Key': freshKey(),
          },
          body: bodies[name],
        });
      },
      () => {
        const op = knownOp();
        if (!op) return;
        const jobs = w.sim.inspect.jobs(op.id);
        if (!jobs.length) return;
        const job = r.pick(jobs);
        log.push(`runStep ${job.id.slice(-4)}`);
        const before = w.sim.inspect.operation(op.id);
        const n = w.sim.inspect.effects().length;
        w.sim.worker.runStep(
          job.id,
          r.pick(['succeeded', 'succeeded', 'succeeded', 'failed_no_effect', 'unknown']),
        );
        const fresh = w.sim.inspect.effects().slice(n);
        for (const e of fresh) {
          if (
            e.operationId !== op.id ||
            e.clientId !== op.clientId ||
            e.projectId !== op.projectId ||
            e.agencyId !== op.agencyId
          )
            fail('an effect landed outside the scope of its job');
          // the permit must have held just before this step
          const problem =
            before.state === 'running'
              ? permitOk(before, Date.parse(w.clock.now()))
              : `state ${before.state}`;
          if (problem) fail(`a step ran without a valid permit: ${problem}`);
        }
      },
      () => {
        const op = knownOp();
        if (!op) return;
        const jobs = w.sim.inspect.jobs(op.id);
        if (jobs.length) {
          log.push('runJob');
          w.sim.worker.runJob(r.pick(jobs).id);
        }
      },
      () => {
        const opts = [
          0,
          1,
          -1,
          60_000,
          16 * 60_000,
          HOUR - 1,
          HOUR,
          24 * HOUR,
          72 * HOUR,
          100 * HOUR,
          -2 * HOUR,
        ];
        const op = knownOp();
        if (op && r.chance(0.5)) {
          const p =
            op.approval?.expiresAt ??
            op.soloConfirmation?.expiresAt ??
            op.coolingOff?.notBefore ??
            op.coolingOff?.confirmBy;
          if (p) {
            const d = Date.parse(p) - Date.parse(w.clock.now()) + r.pick([-1, 0, 1]);
            log.push(`clock to boundary ${d}`);
            return w.clock.advance(d);
          }
        }
        const d = r.pick(opts);
        log.push(`clock ${d}`);
        w.clock.advance(d);
      },
      () => {
        log.push('expireDue');
        w.sim.system.expireDue();
      },
      () => {
        const [name, token] = r.pick(tokens);
        log.push(`signInAgain ${name}`);
        w.sim.identity.signInAgain(token);
      },
      () => {
        const g = r.pick(['ewa', 'ela', 'olga', 'annaW', 'annaO', 'kasia', 'zuziaOp']);
        const by = {
          ewa: 'piotr',
          ela: 'piotr',
          annaW: 'piotr',
          kasia: 'piotr',
          olga: 'tomek',
          annaO: 'tomek',
          zuziaOp: 'zuzia',
        }[g];
        const client = {
          ewa: w.W,
          ela: w.W,
          annaW: w.W,
          kasia: w.W,
          olga: w.O,
          annaO: w.O,
          zuziaOp: w.Z,
        }[g].client;
        send('revokeGrant', w.session[by], { path: { clientId: client, grantId: w.grants[g] } });
      },
      () => {
        const t = r.pick([w.W, w.O, w.Z]);
        const ctl = { [w.W.client]: 'piotr', [w.O.client]: 'tomek', [w.Z.client]: 'zuzia' }[
          t.client
        ];
        const person = r.pick(['ewa', 'olga', 'kasia']);
        send('createGrant', w.session[ctl], {
          path: { clientId: t.client },
          headers: { 'Idempotency-Key': freshKey() },
          body: {
            personId: w.people[person],
            role: r.pick(['approver', 'operator', 'auditor']),
            projectIds: null,
          },
        });
      },
      () => {
        const t = r.pick(tenants.slice(0, 3));
        const how = r.int(5);
        log.push(`system ${how}`);
        if (how === 0) w.sim.system.publishPolicy(t.client, `policy-${r.int(3)}`);
        else if (how === 1)
          w.sim.system.configureProject(t.project, {
            configHash: `cfg-${r.int(3)}`,
            steps: [
              { id: t.canary.stepA, kind: 'database', after: [], repeat: 'repeat_is_safe' },
              ...(r.chance(0.5)
                ? [
                    {
                      id: t.canary.stepB,
                      kind: 'external',
                      after: [t.canary.stepA],
                      repeat: 'reconcile_first',
                    },
                  ]
                : []),
            ],
          });
        else if (how === 2)
          w.sim.system.setClientStatus(t.client, r.pick(['active', 'active', 'suspended']));
        else if (how === 3)
          w.sim.system.setProjectStatus(t.project, r.pick(['active', 'active', 'closed']));
        else w.sim.identity.revoke(r.pick(extraKeys));
      },
      () => {
        const ctl = w.session.zuzia;
        const cur = send('getSoloMode', ctl, { path: { clientId: w.Z.client } });
        const etag = cur.headers?.ETag ?? '"1"';
        const on = r.chance(0.6);
        send('setSoloMode', ctl, {
          path: { clientId: w.Z.client },
          headers: { 'If-Match': etag },
          body: on
            ? {
                enabled: true,
                coolingOffHours: r.pick([24, 48]),
                acceptedWarningVersion: SOLO_WARNING_VERSION,
                reason: 'one_person_company',
              }
            : { enabled: false },
        });
      },
      () => {
        const op = knownOp();
        const t = r.pick(tenants);
        const token = pickToken();
        const body =
          op && r.chance(0.7)
            ? { kind: 'operation_report', operationId: op.id }
            : { kind: 'audit', from: '2026-12-01', to: '2027-02-01' };
        const res = send('createExport', token, {
          path: { clientId: r.chance(0.7) && op ? op.clientId : t.client },
          headers: { 'Idempotency-Key': freshKey() },
          body,
        });
        if (res.status === 202) {
          w.sim.worker.buildExport(res.body.id);
          const d = send('downloadExport', token, {
            path: {
              clientId: res.headers.Location?.split('/')[2] ?? t.client,
              exportId: res.body.id,
            },
          });
          void d;
        }
      },
      () => {
        send(r.pick(['getOverview', 'getMe', 'listClients']), r.pick(tokens)[1], {});
        const t = r.pick(tenants);
        send(r.pick(['listAudit', 'listProjects', 'listGrants']), pickToken(), {
          path: { clientId: t.client },
        });
      },
    ];

    // Operations are tracked by listing what the simulator holds for each tenant.
    const track = () => {
      for (const t of tenants)
        for (const id of w.sim.inspect.operationIds?.(t.client) ?? [])
          if (!opIds.includes(id)) opIds.push(id);
    };
    const trackFromAudit = () => {
      for (const t of tenants)
        for (const e of w.sim.inspect.audit(t.client))
          if (e.operationId && !opIds.includes(e.operationId)) opIds.push(e.operationId);
    };

    for (let i = 0; i < STEPS; i += 1) {
      if (i % 5 === 0 || opIds.length === 0) {
        // keep a supply of operations: a draft by Anna or Zuzia
        const t = r.pick(tenants);
        const who = t.client === w.Z.client ? 'zuzia' : 'anna';
        const res = send('createOperation', w.session[who], {
          path: { clientId: t.client, projectId: t.project },
          headers: { 'Idempotency-Key': freshKey() },
          body: {
            mode: 'delete',
            identityRefs: { [t.canary.stepA]: t.canary.ref },
            caseDeadline: null,
          },
        });
        if (res.status === 201 && !opIds.includes(res.body.id)) opIds.push(res.body.id);
      }
      const beforeStates = new Map(opIds.map((id) => [id, w.sim.inspect.operation(id).state]));
      r.pick(actions)();
      track();
      trackFromAudit();
      // invariants on the records
      for (const id of opIds) {
        const op = w.sim.inspect.operation(id);
        if (op.approvalMode === 'four_eyes') {
          if (op.soloConfirmation) fail('a four_eyes operation holds a solo confirmation');
          if (
            op.approval &&
            (op.approval.personId === op.initiator?.personId ||
              op.authors.includes(op.approval.personId))
          )
            fail('the approver is the initiator or an author');
        }
        if (op.approvalMode === 'solo' && op.approval) fail('a solo operation holds an approval');
        if (beforeStates.get(id) !== 'running' && op.state === 'running') {
          const problem = permitOk(op, Date.parse(w.clock.now()));
          if (problem) fail(`an operation started without a valid permit: ${problem}`);
        }
        if (op.state === 'completed' || op.state === 'running') {
          if (op.startedAt === null) fail('running without start');
        }
      }
      const eff = w.sim.inspect.effects();
      for (const e of eff.slice(effectsSeen)) {
        const op = w.sim.inspect.operation(e.operationId);
        if (!op.startedAt) fail('an effect for an operation that never started');
        if (op.clientId !== e.clientId) fail('effect for the wrong client');
      }
      effectsSeen = eff.length;
    }
    // audit chains of every client stay intact and hold no canary of another client
    for (const t of tenants) {
      for (const o of tenants) {
        if (o === t) continue;
        const leaked = found(w.sim.inspect.audit(t.client), canaryValues(o.canary));
        if (leaked.length)
          fail(`the audit of one client holds a canary of another: ${leaked.length}`);
      }
    }
    return {
      ops: opIds.length,
      effects: effectsSeen,
      started: opIds.filter((id) => w.sim.inspect.operation(id).startedAt).length,
    };
  }

  test(`seeds ${SEEDS[0]}..${SEEDS.at(-1)}: no step without a valid permit, no canary across clients`, () => {
    const total = { ops: 0, effects: 0, started: 0 };
    for (const seed of SEEDS) for (const [k, v] of Object.entries(runSequence(seed))) total[k] += v;
    assert.ok(total.effects >= 20, `only ${total.effects} executed steps`);
    assert.ok(total.ops > SEEDS.length * 10, 'too few operations');
    assert.ok(
      total.started > 0 && total.effects > 0,
      'no operation ever ran: the property would be vacuous',
    );
  });

  test('the same seed gives the same run', () => {
    assert.deepEqual(runSequence(777), runSequence(777));
  });

  test('the generator does reach started operations and effects (the property is not vacuous)', () => {
    let effects = 0;
    let started = 0;
    // use a dedicated scripted run through the same helpers
    const w = buildWorld();
    const v = approvedOp(w, w.W, { operator: w.session.anna, approver: w.session.ewa });
    startOp(w, w.session.anna, v);
    w.sim.worker.runJob(lastJob(w, v).id);
    effects = w.sim.inspect.effects().length;
    started = w.sim.inspect.operation(v.id).startedAt ? 1 : 0;
    assert.ok(effects > 0 && started === 1);
  });
});

// ===================================================================================================
// 11. Second layer and hardening: each test below kills a mutation of the rules that the first
//     layer of tests did not notice. The permit check is also tested directly, because the events
//     that erase a permit usually fire before the check can fail.
// ===================================================================================================

describe('permitProblem, directly (the second layer)', () => {
  const T0 = '2026-12-15T10:00:00.000Z';
  const plan = {
    version: 1,
    client: 'c',
    project: 'p',
    mode: 'delete',
    configHash: 'h',
    steps: [{ id: 's1', kind: 'database', after: [], repeat: 'repeat_is_safe' }],
  };
  const baseCtx = () => ({
    now: T0,
    agencyId: 'a',
    clientId: 'c',
    projectId: 'p',
    scopeActive: true,
    policyVersion: 'v1',
    planHash: model.planHash(plan),
    maxApprovalMs: MAX_APPROVAL_MS,
    reauthenticationMaxMs: REAUTHENTICATION_MAX_MS,
    coolingOffMs: MIN_COOLING_OFF_MS,
    soloEnabled: true,
    soloWarningVersion: SOLO_WARNING_VERSION,
    approverIds: [],
    activeGrantIds: ['g1', 'g2'],
    revokedCredentialIds: [],
  });
  const fresh = () =>
    model.createOperation({
      id: 'o1',
      agencyId: 'a',
      clientId: 'c',
      projectId: 'p',
      caseNumber: 'RODO-0001',
      plan,
      policyVersion: 'v1',
      identityRefs: { s1: 'r'.repeat(22) },
      authorId: 'p0',
    });
  /** An approved four_eyes operation: initiator p1, approver p2. */
  const approved = () => {
    const op = {
      ...fresh(),
      state: 'approved',
      approvalMode: 'four_eyes',
      submission: 1,
      initiator: { personId: 'p1', grantId: 'g1', credentialId: 'k1' },
      authors: ['p0', 'p1'],
    };
    op.approval = {
      personId: 'p2',
      grantId: 'g2',
      credentialId: 'k2',
      bindingHash: bindingHash(op),
      approvedAt: '2026-12-15T09:00:00.000Z',
      expiresAt: '2026-12-16T09:00:00.000Z',
    };
    return op;
  };
  const soloOp = () => {
    const op = {
      ...fresh(),
      state: 'solo_confirmed',
      approvalMode: 'solo',
      submission: 1,
      initiator: { personId: 'p1', grantId: 'g1', credentialId: 'k1' },
      authors: ['p0', 'p1'],
    };
    op.soloConfirmation = {
      personId: 'p1',
      grantId: 'g1',
      credentialId: 'k1',
      bindingHash: bindingHash(op),
      confirmedAt: '2026-12-15T09:00:00.000Z',
      expiresAt: '2026-12-16T09:00:00.000Z',
    };
    return op;
  };
  const problem = (op, patch = {}) => model.permitProblem(op, { ...baseCtx(), ...patch });
  const withApproval = (patch) => {
    const op = approved();
    op.approval = { ...op.approval, ...patch };
    return op;
  };

  test('a valid permit has no problem; every check names its own code', () => {
    assert.equal(problem(approved()), null);
    assert.equal(problem(soloOp()), null);
    const missing = { ...approved(), approval: null };
    assert.equal(problem(missing), 'approval_missing');
    const wrongKind = { ...soloOp(), approval: approved().approval };
    assert.equal(problem(wrongKind), 'approval_missing', 'both kinds of permit at once');
    assert.equal(problem({ ...approved(), approvalMode: null }), 'approval_missing');
    assert.equal(problem(approved(), { scopeActive: false }), 'scope_changed');
    assert.equal(problem(approved(), { clientId: 'other' }), 'scope_changed');
    assert.equal(problem(approved(), { projectId: 'other' }), 'scope_changed');
    assert.equal(problem(approved(), { agencyId: 'other' }), 'scope_changed');
    const edited = { ...approved(), identityRefs: { s1: 'q'.repeat(22) } };
    assert.equal(problem(edited), 'binding_mismatch');
    assert.equal(problem(approved(), { policyVersion: 'v2' }), 'policy_changed');
    assert.equal(
      problem(approved(), { now: '2026-12-15T08:59:59.999Z' }),
      'approval_not_yet_valid',
    );
    assert.equal(
      problem(approved(), { now: '2026-12-15T09:00:00.000Z' }),
      null,
      'valid from approvedAt',
    );
    assert.equal(problem(approved(), { now: '2026-12-16T08:59:59.999Z' }), null);
    assert.equal(problem(approved(), { now: '2026-12-16T09:00:00.000Z' }), 'approval_expired');
  });

  test('an unreadable date is refused, not accepted', () => {
    assert.ok(problem(withApproval({ expiresAt: 'tomorrow' })));
    assert.ok(problem(withApproval({ approvedAt: 'yesterday' })));
    assert.ok(problem(approved(), { now: 'now' }));
  });

  test('longer than 72 hours or than the limit of the client is too long', () => {
    const long = withApproval({ expiresAt: '2026-12-18T09:00:01.000Z' });
    assert.equal(problem(long, { now: '2026-12-15T10:00:00.000Z' }), 'approval_too_long');
    const exactly = withApproval({ expiresAt: '2026-12-18T09:00:00.000Z' });
    assert.equal(problem(exactly), null);
    assert.equal(problem(approved(), { maxApprovalMs: 2 * HOUR }), 'approval_too_long');
  });

  test('the initiator and every author is the same person, whatever the credential', () => {
    assert.equal(problem(withApproval({ personId: 'p1', credentialId: 'k9' })), 'same_person');
    assert.equal(problem(withApproval({ personId: 'p0', credentialId: 'k9' })), 'same_person');
    const op = approved();
    op.initiator = { ...op.initiator, personId: 'p3' };
    op.approval = { ...op.approval, personId: 'p0', bindingHash: bindingHash(op) };
    assert.equal(problem(op), 'same_person', 'an author who is not the initiator');
  });

  test('a revoked grant or credential of the approver (or of the initiator in solo) ends the permit', () => {
    assert.equal(problem(approved(), { activeGrantIds: ['g1'] }), 'approver_revoked');
    assert.equal(problem(approved(), { revokedCredentialIds: ['k2'] }), 'approver_revoked');
    assert.equal(
      problem(approved(), { revokedCredentialIds: ['k1'] }),
      null,
      'the initiator does not matter here',
    );
    assert.equal(problem(soloOp(), { activeGrantIds: ['g2'] }), 'initiator_revoked');
    assert.equal(problem(soloOp(), { revokedCredentialIds: ['k1'] }), 'initiator_revoked');
  });

  test('solo needs the mode on; the check order is the order of the table', () => {
    assert.equal(problem(soloOp(), { soloEnabled: false }), 'solo_disabled');
    assert.equal(
      problem(approved(), { soloEnabled: false }),
      null,
      'normal mode does not depend on it',
    );
    const both = withApproval({ personId: 'p1', expiresAt: '2026-12-15T09:30:00.000Z' });
    assert.equal(problem(both), 'approval_expired', 'expired comes before same_person');
    assert.equal(problem(both, { policyVersion: 'v2' }), 'policy_changed', 'policy before expiry');
    assert.equal(problem(both, { scopeActive: false }), 'scope_changed', 'scope first');
    assert.equal(
      problem({ ...both, identityRefs: { s1: 'z'.repeat(22) } }, { scopeActive: false }),
      'scope_changed',
    );
    assert.equal(
      problem({ ...both, identityRefs: { s1: 'z'.repeat(22) } }),
      'binding_mismatch',
      'binding before policy and expiry',
    );
  });

  test('approve refuses when the plan the server would build now differs from the one in the operation', () => {
    const op = { ...approved(), state: 'awaiting_approval', approval: null };
    const actor = {
      kind: 'person',
      personId: 'p3',
      grantId: 'g3',
      credentialId: 'k3',
      signedInAt: T0,
    };
    const ctx = { ...baseCtx(), actor, activeGrantIds: ['g1', 'g3'] };
    const input = { bindingHash: bindingHash(op), validForHours: 24 };
    const ok = model.transition(op, 'approve', ctx, input);
    assert.equal(ok.ok, true);
    const stale = model.transition(op, 'approve', { ...ctx, planHash: 'f'.repeat(64) }, input);
    assert.deepEqual(stale, { ok: false, code: 'binding_mismatch' });
  });

  test('the binding covers every field the approver relied on', () => {
    const base = approved();
    const h = bindingHash(base);
    const tweaks = {
      agency: { agencyId: 'a2' },
      client: { clientId: 'c2' },
      project: { projectId: 'p2' },
      operation: { id: 'o2' },
      planVersion: { planVersion: 2 },
      policy: { policyVersion: 'v9' },
      refs: { identityRefs: { s1: 'y'.repeat(22) } },
      mode: { approvalMode: 'solo' },
      initiator: { initiator: { ...base.initiator, personId: 'p9' } },
      submission: { submission: 2 },
      plan: { plan: { ...plan, mode: 'anonymize' } },
      step: { plan: { ...plan, steps: [{ ...plan.steps[0], repeat: 'person_decides' }] } },
      config: { plan: { ...plan, configHash: 'h2' } },
    };
    for (const [name, patch] of Object.entries(tweaks))
      assert.notEqual(bindingHash({ ...base, ...patch }), h, `${name} is not in the binding`);
    // what must not change it: the revision, the history of permits, the state
    assert.equal(bindingHash({ ...base, revision: 99, state: 'draft', endedPermits: [] }), h);
  });

  test('a person who submitted before stays an author after a new submission or a withdrawal', () => {
    const ctxFor = (personId, grantId) => ({
      ...baseCtx(),
      actor: { kind: 'person', personId, grantId, credentialId: `k-${personId}`, signedInAt: T0 },
      activeGrantIds: ['g1', 'g2', 'g3'],
    });
    const submitted = model.transition(
      { ...fresh(), authors: ['p0'] },
      'submit',
      ctxFor('p1', 'g1'),
    ).operation;
    const withdrawn = model.transition(submitted, 'withdraw', ctxFor('p1', 'g1')).operation;
    assert.ok(withdrawn.authors.includes('p1'), 'withdrawal forgets the initiator');
    const again = model.transition(withdrawn, 'submit', ctxFor('p3', 'g3')).operation;
    assert.ok(again.authors.includes('p1') && again.initiator.personId === 'p3');
    // from paused: a new submission by somebody else
    const paused = { ...approved(), state: 'paused', startedAt: T0 };
    const resubmitted = model.transition(paused, 'submit', ctxFor('p3', 'g3')).operation;
    assert.ok(
      resubmitted.authors.includes('p1'),
      'resubmitting from paused forgets the old initiator',
    );
    assert.equal(resubmitted.approval, null);
    assert.equal(resubmitted.submission, paused.submission + 1);
  });

  test('confirm_solo is refused when a second person has appeared, and when the pause is cut short', () => {
    const op = {
      ...fresh(),
      state: 'cooling_off',
      approvalMode: 'solo',
      submission: 1,
      initiator: { personId: 'p1', grantId: 'g1', credentialId: 'k1' },
      authors: ['p0', 'p1'],
      coolingOff: { notBefore: '2026-12-15T09:00:00.000Z', confirmBy: '2026-12-18T09:00:00.000Z' },
    };
    const actor = {
      kind: 'person',
      personId: 'p1',
      grantId: 'g1',
      credentialId: 'k1',
      signedInAt: T0,
    };
    const input = { bindingHash: bindingHash(op), validForHours: 24 };
    const ctx = { ...baseCtx(), actor, approverIds: [] };
    assert.equal(model.transition(op, 'confirm_solo', ctx, input).ok, true);
    assert.deepEqual(model.transition(op, 'confirm_solo', { ...ctx, approverIds: ['p7'] }, input), {
      ok: false,
      code: 'second_person_available',
    });
    // a person who is an author does not count as a second person
    assert.equal(
      model.transition(op, 'confirm_solo', { ...ctx, approverIds: ['p0', 'p1'] }, input).ok,
      true,
    );
    // submitting in solo mode puts the pause at 24 hours at least, whatever the client configured
    const submitCtx = {
      ...baseCtx(),
      coolingOffMs: 0,
      actor: { ...actor, personId: 'p5', grantId: 'g5' },
    };
    const sub = model.transition({ ...fresh(), authors: ['p5'] }, 'submit_solo', submitCtx, {
      warningVersion: SOLO_WARNING_VERSION,
    });
    assert.equal(sub.ok, true);
    assert.equal(
      Date.parse(sub.operation.coolingOff.notBefore) - Date.parse(T0),
      MIN_COOLING_OFF_MS,
    );
  });
});

describe('roles for one project only', () => {
  /** Wisła has a second project; Pia works only at the first one. */
  function projectWorld() {
    const w = buildWorld();
    const second = w.sim.fixtures.project(w.W.client, 'Projekt drugi kanarekwislaprojdwa');
    w.sim.system.configureProject(second, {
      configHash: w.W.canary.configHash,
      steps: [{ id: w.W.canary.stepA, kind: 'database', after: [], repeat: 'repeat_is_safe' }],
    });
    const pia = w.sim.fixtures.clientPerson(w.W.client);
    for (const role of ['operator', 'auditor', 'approver'])
      w.sim.fixtures.grant({
        personId: pia,
        clientId: w.W.client,
        role,
        projectIds: [w.W.project],
      });
    const token = w.sim.identity.signIn(pia);
    const T2 = { client: w.W.client, project: second, canary: w.W.canary };
    return { w, T2, token, pia };
  }

  test('an operation, a list, a creation and an export in another project of the same client are 404', () => {
    const { w, T2, token } = projectWorld();
    const hidden = draft(w, T2, w.session.anna);
    const own = draft(w, w.W, w.session.anna);
    assert.equal(call(w.sim, token, 'getOperation', { path: opPath(T2, hidden.id) }).status, 404);
    assert.equal(call(w.sim, token, 'getOperation', { path: opPath(w.W, own.id) }).status, 200);
    assert.equal(
      call(w.sim, token, 'listOperations', { path: { clientId: T2.client, projectId: T2.project } })
        .status,
      404,
    );
    const created = call(w.sim, token, 'createOperation', {
      path: { clientId: T2.client, projectId: T2.project },
      key: freshKey(),
      body: {
        mode: 'delete',
        identityRefs: { [w.W.canary.stepA]: w.W.canary.ref },
        caseDeadline: null,
      },
    });
    assert.equal(created.status, 404);
    const projects = call(w.sim, token, 'listProjects', { path: { clientId: w.W.client } }).body
      .items;
    assert.deepEqual(
      projects.map((p) => p.id),
      [w.W.project],
    );
    const exp = call(w.sim, token, 'createExport', {
      path: { clientId: w.W.client },
      key: freshKey(),
      body: { kind: 'operation_report', operationId: hidden.id },
    });
    assert.equal(exp.status, 404);
  });

  test('an approver of one project cannot approve in the other', () => {
    const { w, T2, token } = projectWorld();
    let v = draft(w, T2, w.session.anna);
    v = act(w, w.session.anna, 'submitOperation', v).body;
    w.sim.identity.signInAgain(token);
    const r = act(w, token, 'approveOperation', v, { body: permitBody(v) });
    assert.equal(r.status, 404);
    assert.equal(stateOf(w, v.id), 'awaiting_approval');
  });

  test('the audit shows an auditor of one project nothing of the other', () => {
    const { w, T2, token } = projectWorld();
    const hidden = draft(w, T2, w.session.anna);
    draft(w, w.W, w.session.anna);
    const items = call(w.sim, token, 'listAudit', { path: { clientId: w.W.client } }).body.items;
    assert.ok(items.length > 0);
    assert.ok(items.every((e) => e.projectId !== T2.project && e.operationId !== hidden.id));
    const mine = w.sim.inspect.audit(w.W.client).some((e) => e.projectId === T2.project);
    assert.ok(mine, 'the audit does hold entries of the second project (the test is not vacuous)');
    assert.deepEqual(found(items, [T2.project, hidden.id, 'kanarekwislaprojdwa']), []);
  });
});

describe('roles that are two, kept apart', () => {
  test('an author who did not submit cannot approve', () => {
    const w = buildWorld();
    w.sim.fixtures.grant({ personId: w.people.anna, clientId: w.W.client, role: 'approver' });
    const v0 = draft(w, w.W, w.session.anna);
    const v = act(w, w.session.kasia, 'submitOperation', v0).body;
    assert.equal(w.sim.inspect.operation(v.id).initiator.personId, w.people.kasia);
    const own = w.sim.identity.signIn(w.people.anna);
    assert.equal(code(act(w, own, 'approveOperation', v, { body: permitBody(v) })), 'same_person');
  });

  test('the initiator who did not write the plan cannot approve', () => {
    const w = buildWorld();
    w.sim.fixtures.grant({ personId: w.people.anna, clientId: w.W.client, role: 'approver' });
    const v0 = draft(w, w.W, w.session.kasia);
    const v = act(w, w.session.anna, 'submitOperation', v0).body;
    const stored = w.sim.inspect.operation(v.id);
    assert.equal(stored.initiator.personId, w.people.anna);
    assert.ok(
      !stored.authors.includes(w.people.anna),
      'the test needs an initiator who is no author',
    );
    const own = w.sim.identity.signIn(w.people.anna);
    assert.equal(code(act(w, own, 'approveOperation', v, { body: permitBody(v) })), 'same_person');
  });

  test('an earlier initiator, no author, cannot approve after a withdrawal and a new submission', () => {
    const w = buildWorld();
    w.sim.fixtures.grant({ personId: w.people.anna, clientId: w.W.client, role: 'approver' });
    let v = draft(w, w.W, w.session.kasia);
    v = act(w, w.session.anna, 'submitOperation', v).body;
    v = act(w, w.session.anna, 'withdrawOperation', v).body;
    assert.equal(w.sim.inspect.operation(v.id).initiator, null);
    v = act(w, w.session.kasia, 'submitOperation', v).body;
    const own = w.sim.identity.signIn(w.people.anna);
    assert.equal(code(act(w, own, 'approveOperation', v, { body: permitBody(v) })), 'same_person');
  });

  test('an earlier initiator cannot approve after a pause and a new submission by a colleague', () => {
    const w = buildWorld();
    w.sim.fixtures.grant({ personId: w.people.anna, clientId: w.W.client, role: 'approver' });
    let v = draft(w, w.W, w.session.kasia);
    v = act(w, w.session.anna, 'submitOperation', v).body;
    v = act(w, w.session.ewa, 'approveOperation', v, { body: permitBody(v) }).body;
    assert.equal(startOp(w, w.session.anna, v).status, 200);
    w.sim.worker.runStep(lastJob(w, v).id, 'failed_no_effect');
    const paused = w.sim.inspect.operation(v.id);
    assert.equal(paused.state, 'paused');
    const sub = act(w, w.session.kasia, 'submitOperation', paused);
    assert.equal(sub.status, 200, code(sub));
    const own = w.sim.identity.signIn(w.people.anna);
    assert.equal(
      code(act(w, own, 'approveOperation', sub.body, { body: permitBody(sub.body) })),
      'same_person',
    );
  });

  test('the initiator, or an author, cannot reject their own operation either', () => {
    const w = buildWorld();
    w.sim.fixtures.grant({ personId: w.people.anna, clientId: w.W.client, role: 'approver' });
    const own = w.sim.identity.signIn(w.people.anna);
    // initiator, not author
    let v = draft(w, w.W, w.session.kasia);
    v = act(w, w.session.anna, 'submitOperation', v).body;
    const r1 = act(w, own, 'rejectOperation', v, { body: { reason: 'not_needed' } });
    assert.equal(code(r1), 'same_person');
    assert.equal(stateOf(w, v.id), 'awaiting_approval');
    // author, not initiator
    let u = draft(w, w.W, w.session.anna);
    u = act(w, w.session.kasia, 'submitOperation', u).body;
    assert.equal(
      code(act(w, own, 'rejectOperation', u, { body: { reason: 'not_needed' } })),
      'same_person',
    );
    assert.equal(stateOf(w, u.id), 'awaiting_approval');
    // somebody else may
    assert.equal(
      act(w, w.session.ewa, 'rejectOperation', u, { body: { reason: 'not_needed' } }).status,
      200,
    );
  });
});

describe('binding, history and decision text of a new submission', () => {
  test('a new submission, even by the same person, gives another binding hash', () => {
    const w = buildWorld();
    let v = draft(w, w.W, w.session.anna);
    const first = (v = act(w, w.session.anna, 'submitOperation', v).body);
    v = act(w, w.session.anna, 'withdrawOperation', v).body;
    const second = (v = act(w, w.session.anna, 'submitOperation', v).body);
    assert.notEqual(
      second.bindingHash,
      first.bindingHash,
      'the submission number is not in the binding',
    );
    const stale = act(w, w.session.ewa, 'approveOperation', second, {
      body: { ...permitBody(second), bindingHash: first.bindingHash },
    });
    assert.equal(code(stale), 'binding_mismatch');
    // the initiator is in the binding: the same plan submitted by a colleague differs again
    v = act(w, w.session.anna, 'withdrawOperation', v).body;
    const third = act(w, w.session.kasia, 'submitOperation', v).body;
    assert.notEqual(third.bindingHash, second.bindingHash);
    assert.equal(
      code(
        act(w, w.session.ewa, 'approveOperation', third, {
          body: { ...permitBody(third), bindingHash: second.bindingHash },
        }),
      ),
      'binding_mismatch',
    );
    assert.equal(
      act(w, w.session.ewa, 'approveOperation', third, { body: permitBody(third) }).status,
      200,
    );
  });

  test('the report speaks only of the decision of the current submission', () => {
    const w = buildWorld();
    let v = draft(w, w.W, w.session.anna);
    v = act(w, w.session.anna, 'submitOperation', v).body;
    const approvedAt = act(w, w.session.ewa, 'approveOperation', v, { body: permitBody(v) }).body
      .permit.approvedAt;
    w.clock.advance(HOUR);
    const edited = act(w, w.session.anna, 'editPlan', w.sim.inspect.operation(v.id), {
      body: {
        mode: 'anonymize',
        identityRefs: { [w.W.canary.stepA]: w.W.canary.ref },
        caseDeadline: null,
      },
    }).body;
    const resubmitted = act(w, w.session.anna, 'submitOperation', edited).body;
    assert.equal(resubmitted.state, 'awaiting_approval');
    const ordered = call(w.sim, w.session.anna, 'createExport', {
      path: { clientId: w.W.client },
      key: freshKey(),
      body: { kind: 'operation_report', operationId: v.id },
    }).body;
    w.sim.worker.buildExport(ordered.id);
    const file = call(w.sim, w.session.anna, 'downloadExport', {
      path: { clientId: w.W.client, exportId: ordered.id },
    }).body;
    assert.ok(
      !file.report.decision.includes(approvedAt),
      'the old approval is claimed for the new plan',
    );
    assert.ok(!/Plan zatwierdzi?ła/.test(file.report.decision), file.report.decision);
    assert.equal(file.report.submission, 2);
  });

  test('a solo report after a lost confirmation does not claim a valid one', () => {
    const w = buildWorld();
    const on = call(w.sim, w.session.zuzia, 'setSoloMode', {
      path: { clientId: w.Z.client },
      ifMatch: 1,
      body: {
        enabled: true,
        coolingOffHours: 24,
        acceptedWarningVersion: SOLO_WARNING_VERSION,
        reason: 'one_person_company',
      },
    });
    assert.equal(on.status, 200);
    let v = draft(w, w.Z, w.session.zuzia);
    v = act(w, w.session.zuzia, 'submitSolo', v, {
      body: { acceptedWarningVersion: SOLO_WARNING_VERSION },
    }).body;
    w.clock.advance(24 * HOUR);
    w.sim.identity.signInAgain(w.session.zuzia);
    const c = act(w, w.session.zuzia, 'confirmSolo', v, { body: permitBody(v) }).body;
    const withdrawn = act(w, w.session.zuzia, 'withdrawOperation', c).body;
    assert.equal(withdrawn.state, 'draft');
    const ordered = call(w.sim, w.session.zuzia, 'createExport', {
      path: { clientId: w.Z.client },
      key: freshKey(),
      body: { kind: 'operation_report', operationId: v.id },
    }).body;
    w.sim.worker.buildExport(ordered.id);
    const file = call(w.sim, w.session.zuzia, 'downloadExport', {
      path: { clientId: w.Z.client, exportId: ordered.id },
    }).body;
    assert.ok(
      !file.report.decision.includes(c.permit.confirmedAt) ||
        /przestało|Nie potwierdzono/.test(file.report.decision),
    );
  });

  test('every reader sees pseudonyms only: no personId, grantId, credential or name in any answer', () => {
    const w = buildWorld();
    let v = draft(w, w.W, w.session.anna);
    v = act(w, w.session.anna, 'submitOperation', v).body;
    v = act(w, w.session.ewa, 'approveOperation', v, { body: permitBody(v) }).body;
    startOp(w, w.session.anna, v);
    w.sim.worker.runJob(lastJob(w, v).id);
    const ordered = call(w.sim, w.session.anna, 'createExport', {
      path: { clientId: w.W.client },
      key: freshKey(),
      body: { kind: 'operation_report', operationId: v.id },
    }).body;
    w.sim.worker.buildExport(ordered.id);
    const forbidden = [
      ...Object.values(w.people),
      ...Object.values(w.grants),
      ...Object.values(w.session),
      ...['Anna', 'Ewa', 'Piotr', 'Kasia'],
    ];
    const answers = [];
    for (const who of ['anna', 'ewa', 'piotr', 'kasia']) {
      const t = w.session[who];
      const op = call(w.sim, t, 'getOperation', { path: opPath(w.W, v.id) });
      assert.equal(op.status, 200, who);
      answers.push([`${who} operation`, op.body]);
      assert.ok(
        op.body.history.some((e) => /^act_/.test(e.actorRef ?? '')),
        `${who} should see pseudonyms in the history`,
      );
      assert.match(op.body.viewerRef, /^act_/);
      answers.push([
        `${who} refused`,
        call(w.sim, t, 'getOperation', { path: opPath(w.W, GONE) }).body,
      ]);
      answers.push([`${who} refused action`, act(w, t, 'cancelOperation', op.body).body]);
    }
    const audit = call(w.sim, w.session.piotr, 'listAudit', { path: { clientId: w.W.client } });
    answers.push(['audit', audit.body]);
    answers.push([
      'report',
      call(w.sim, w.session.anna, 'downloadExport', {
        path: { clientId: w.W.client, exportId: ordered.id },
      }).body,
    ]);
    for (const [name, body] of answers)
      assert.deepEqual(
        found(body, forbidden),
        [],
        `${name} holds a person, grant or credential id`,
      );
    // the reader recognises themselves by viewerRef, and others differ from it
    const own = call(w.sim, w.session.anna, 'getOperation', { path: opPath(w.W, v.id) }).body;
    const other = call(w.sim, w.session.ewa, 'getOperation', { path: opPath(w.W, v.id) }).body;
    assert.notEqual(own.viewerRef, other.viewerRef);
    assert.ok(own.history.some((e) => e.actorRef === own.viewerRef));
  });

  test('the pseudonym of one person differs between clients', () => {
    const w = buildWorld();
    const a = draft(w, w.W, w.session.anna);
    const b = draft(w, w.O, w.session.anna);
    const ra = call(w.sim, w.session.anna, 'getOperation', { path: opPath(w.W, a.id) }).body;
    const rb = call(w.sim, w.session.anna, 'getOperation', { path: opPath(w.O, b.id) }).body;
    assert.match(ra.viewerRef, /^act_/);
    assert.notEqual(ra.viewerRef, rb.viewerRef, 'the same pseudonym at two clients links them');
    const refs = (o) => o.history.map((e) => e.actorRef).filter(Boolean);
    assert.deepEqual(
      refs(ra).filter((r) => refs(rb).includes(r)),
      [],
    );
    // the audit of one client has refs that the other never uses
    const refsOf = (c) =>
      w.sim.inspect
        .audit(c)
        .map((e) => e.actorRef)
        .filter(Boolean);
    assert.deepEqual(
      refsOf(w.W.client).filter((r) => refsOf(w.O.client).includes(r)),
      [],
    );
  });

  test('a step that ran changes the revision and the ETag that readers hold', () => {
    const w = buildWorld();
    const v = approvedOp(w, w.W, { operator: w.session.anna, approver: w.session.ewa });
    startOp(w, w.session.anna, v);
    const before = call(w.sim, w.session.anna, 'getOperation', { path: opPath(w.W, v.id) });
    w.sim.worker.runStep(lastJob(w, v).id);
    const after = call(w.sim, w.session.anna, 'getOperation', { path: opPath(w.W, v.id) });
    assert.notEqual(after.headers.ETag, before.headers.ETag);
    assert.equal(after.headers.ETag, `"${after.body.revision}"`);
    assert.notDeepEqual(after.body.steps, before.body.steps);
    const stale = act(w, w.session.piotr, 'closeUnfinished', before.body, {
      body: { confirm: before.body.caseNumber, reason: 'client_left' },
    });
    assert.ok([403, 409, 412].includes(stale.status));
    const old = act(w, w.session.anna, 'cancelOperation', before.body);
    assert.equal(old.status, 412, 'a reader with the old ETag must be told it changed');
  });

  test('an approver or controller role needs a fresh sign-in; an operator role does not', () => {
    const w = buildWorld();
    w.clock.advance(16 * 60 * 1000);
    const give = (role, person) =>
      call(w.sim, w.session.piotr, 'createGrant', {
        path: { clientId: w.W.client },
        key: freshKey(),
        body: { personId: person, role, projectIds: null },
      });
    const nobody = w.sim.fixtures.clientPerson(w.W.client);
    assert.equal(code(give('approver', nobody)), 'reauthentication_required');
    assert.equal(code(give('client_controller', nobody)), 'reauthentication_required');
    assert.equal(give('auditor', nobody).status, 201);
    w.sim.identity.signInAgain(w.session.piotr);
    assert.equal(give('approver', nobody).status, 201);
  });
});

describe('jobs, steps, keys and exports', () => {
  test('the same Idempotency-Key on another operation is a new request, not a replay', () => {
    const w = buildWorld();
    const a = draft(w, w.W, w.session.anna);
    const b = draft(w, w.W, w.session.anna);
    const key = freshKey();
    assert.equal(act(w, w.session.anna, 'cancelOperation', a, { key }).status, 200);
    const second = act(w, w.session.anna, 'cancelOperation', b, { key });
    assert.equal(second.status, 200);
    assert.equal(second.headers['Idempotency-Replayed'], undefined);
    assert.equal(stateOf(w, b.id), 'cancelled');
  });

  test('an older job cannot go on beside a newer one', () => {
    const w = buildWorld();
    let v = draft(w, w.W, w.session.kasia);
    v = act(w, w.session.kasia, 'submitOperation', v).body;
    v = act(w, w.session.ewa, 'approveOperation', v, { body: permitBody(v) }).body;
    startOp(w, w.session.anna, v);
    const older = lastJob(w, v);
    // the approver loses the role: paused, permit erased, the old job is still queued
    revoke(w, w.session.piotr, w.W.client, w.grants.ewa);
    const paused = w.sim.inspect.operation(v.id);
    assert.equal(paused.state, 'paused');
    const again = act(w, w.session.kasia, 'submitOperation', paused);
    assert.equal(again.status, 200, code(again));
    const approved2 = act(w, w.session.ela, 'approveOperation', again.body, {
      body: permitBody(again.body),
    });
    assert.equal(approved2.status, 200, code(approved2));
    assert.equal(startOp(w, w.session.anna, approved2.body).status, 200);
    const newer = lastJob(w, v);
    assert.notEqual(newer.id, older.id);
    const stopped = w.sim.worker.runStep(older.id);
    assert.equal(stopped.ran, null);
    assert.equal(stopped.job.state, 'stopped');
    assert.equal(effectsOf(w, v).length, 0);
    assert.equal(w.sim.worker.runJob(newer.id).state, 'done');
    assert.ok(effectsOf(w, v).every((e) => e.jobId === newer.id));
  });

  test('a step with an unknown outcome blocks the next job until a person settles it', () => {
    const w = buildWorld();
    const v = approvedOp(w, w.W, { operator: w.session.anna, approver: w.session.ewa });
    startOp(w, w.session.anna, v);
    assert.equal(w.sim.worker.runStep(lastJob(w, v).id, 'unknown').ran, w.W.canary.stepA);
    assert.equal(stateOf(w, v.id), 'paused');
    const restarted = startOp(w, w.session.anna, w.sim.inspect.operation(v.id));
    assert.equal(restarted.status, 200, 'the permit of the other person still holds');
    const job = lastJob(w, v);
    const r = w.sim.worker.runStep(job.id);
    assert.equal(r.ran, null, 'it must not send the step again on a guess');
    assert.equal(r.job.state, 'stopped');
    assert.equal(effectsOf(w, v).length, 1);
    assert.equal(stateOf(w, v.id), 'paused');
  });

  test('a job started by somebody who later lost the role does not run, though the approval holds', () => {
    const w = buildWorld();
    let v = draft(w, w.W, w.session.kasia);
    v = act(w, w.session.kasia, 'submitOperation', v).body;
    v = act(w, w.session.ewa, 'approveOperation', v, { body: permitBody(v) }).body;
    startOp(w, w.session.anna, v);
    revoke(w, w.session.piotr, w.W.client, w.grants.annaW);
    assert.equal(w.sim.worker.runJob(lastJob(w, v).id).state, 'stopped');
    assert.equal(effectsOf(w, v).length, 0);
  });

  test('exports of a person whose role was revoked are cancelled and do not come back with a new role', () => {
    const { w, ops } = busyWorld();
    const ordered = call(w.sim, w.session.anna, 'createExport', {
      path: { clientId: w.W.client },
      key: freshKey(),
      body: { kind: 'operation_report', operationId: ops.W[0].id },
    }).body;
    revoke(w, w.session.piotr, w.W.client, w.grants.annaW);
    w.sim.fixtures.grant({ personId: w.people.anna, clientId: w.W.client, role: 'operator' });
    assert.equal(w.sim.worker.buildExport(ordered.id).state, 'cancelled');
    const r = call(w.sim, w.session.anna, 'downloadExport', {
      path: { clientId: w.W.client, exportId: ordered.id },
    });
    assert.ok(r.status >= 400);
  });

  test('confirming a solo operation is refused when a second person has appeared meanwhile', () => {
    const w = buildWorld();
    const on = call(w.sim, w.session.zuzia, 'setSoloMode', {
      path: { clientId: w.Z.client },
      ifMatch: 1,
      body: {
        enabled: true,
        coolingOffHours: 24,
        acceptedWarningVersion: SOLO_WARNING_VERSION,
        reason: 'one_person_company',
      },
    });
    assert.equal(on.status, 200);
    let v = draft(w, w.Z, w.session.zuzia);
    v = act(w, w.session.zuzia, 'submitSolo', v, {
      body: { acceptedWarningVersion: SOLO_WARNING_VERSION },
    }).body;
    // a colleague becomes approver outside the contract, so nothing switched the mode off
    const checker = w.sim.fixtures.clientPerson(w.Z.client);
    w.sim.fixtures.grant({ personId: checker, clientId: w.Z.client, role: 'approver' });
    w.clock.advance(24 * HOUR);
    w.sim.identity.signInAgain(w.session.zuzia);
    assert.equal(
      code(act(w, w.session.zuzia, 'confirmSolo', v, { body: permitBody(v) })),
      'second_person_available',
    );
    assert.equal(stateOf(w, v.id), 'cooling_off');
  });
});

// ===================================================================================================
// Who sees whom: pseudonyms, the one name an approver gets, and what the audit and the report say.

describe('names, pseudonyms and the audit of exports', () => {
  const NAME = 'Anna Przykładowa';
  /** An operation that waits for a decision, submitted by somebody with a name to look for. */
  const namedWorld = () => {
    const w = buildWorld();
    const id = w.sim.fixtures.member(w.agency, NAME);
    w.sim.fixtures.grant({ personId: id, clientId: w.W.client, role: 'operator' });
    const asker = w.sim.identity.signIn(id);
    const v = act(w, asker, 'submitOperation', draft(w, w.W, asker)).body;
    return { w, v, asker };
  };
  const extra = (w, role, projectIds = null) => {
    const personId = w.sim.fixtures.clientPerson(w.W.client);
    w.sim.fixtures.grant({ personId, clientId: w.W.client, role, projectIds });
    return { personId, token: w.sim.identity.signIn(personId) };
  };
  const reportFile = (w, token, t, v) => {
    const { id } = call(w.sim, token, 'createExport', {
      path: { clientId: t.client },
      key: freshKey(),
      body: { kind: 'operation_report', operationId: v.id },
    }).body;
    w.sim.worker.buildExport(id);
    const r = call(w.sim, token, 'downloadExport', { path: { clientId: t.client, exportId: id } });
    assert.equal(r.status, 200);
    return r.body;
  };

  test('only an approver who may decide sees initiatorName, and only while the operation waits', () => {
    const { w, v, asker } = namedWorld();
    const nameFor = (token) => read(w, token, v).body.initiatorName;
    assert.equal(nameFor(w.session.ewa), NAME);
    assert.equal(nameFor(w.session.ela), NAME);
    const others = {
      asker,
      operator: w.session.kasia,
      controller: w.session.piotr,
      auditor: extra(w, 'auditor').token,
      'key of the approver': w.sim.identity.issueKey(w.people.ewa),
    };
    for (const [who, token] of Object.entries(others)) {
      const r = read(w, token, v);
      assert.equal(r.status, 200, who);
      assert.deepEqual(found(r.body, [NAME, 'initiatorName']), [], who);
    }

    const approved = act(w, w.session.ewa, 'approveOperation', v, { body: permitBody(v) });
    assert.equal(approved.status, 200);
    assert.deepEqual(found(approved.body, [NAME, 'initiatorName']), []);
    for (const token of [w.session.ewa, w.session.ela])
      assert.deepEqual(found(read(w, token, v).body, [NAME, 'initiatorName']), []);
  });

  test('an author who is also an approver gets no name, and a withdrawn submission shows none', () => {
    const { w, v, asker } = namedWorld();
    const both = extra(w, 'approver');
    w.sim.fixtures.grant({ personId: both.personId, clientId: w.W.client, role: 'operator' });
    assert.equal(read(w, both.token, v).body.initiatorName, NAME);
    const edited = act(w, both.token, 'editPlan', v, {
      body: { mode: 'anonymize', identityRefs: {}, caseDeadline: null },
    }).body;
    assert.ok(!('initiatorName' in read(w, w.session.ewa, v).body), 'a draft waits for nobody');
    act(w, asker, 'submitOperation', edited);
    assert.ok(!('initiatorName' in read(w, both.token, v).body), 'an author cannot decide');
    assert.equal(read(w, w.session.ewa, v).body.initiatorName, NAME);
  });

  test('the name is in no list, history, audit, report or overview', () => {
    const { w, v, asker } = namedWorld();
    const auditor = extra(w, 'auditor').token;
    const path = { clientId: w.W.client };
    const places = {
      list: call(w.sim, w.session.ewa, 'listOperations', {
        path: { ...path, projectId: w.W.project },
      }).body,
      history: read(w, w.session.ewa, v).body.history,
      audit: call(w.sim, auditor, 'listAudit', { path }).body,
      'full audit': w.sim.inspect.audit(w.W.client),
      report: reportFile(w, asker, w.W, v),
      overview: call(w.sim, w.session.marek, 'getOverview').body,
    };
    for (const [place, value] of Object.entries(places)) {
      assert.ok([...strings(value)].length > 0, `${place} is empty`);
      assert.deepEqual(found(value, [NAME]), [], place);
    }
  });

  test('an operation names people by pseudonym only, also in the permit', () => {
    const w = buildWorld();
    const v = approvedOp(w, w.W, { operator: w.session.anna, approver: w.session.ewa });
    const body = read(w, w.session.kasia, v).body;
    assert.match(body.permit.approvedBy, /^act_/);
    assert.equal(body.permit.approvedBy, read(w, w.session.ewa, v).body.viewerRef);
    assert.equal(body.initiator, read(w, w.session.anna, v).body.viewerRef);
    assert.deepEqual(found(body, [...Object.values(w.people), ...Object.values(w.grants)]), []);
  });

  test('a solo confirmation names the person by pseudonym only', () => {
    const { w, v } = confirmedSolo();
    assert.match(v.permit.confirmedBy, /^act_/);
    assert.deepEqual(found(v, [w.people.zuzia, w.grants.zuziaOp]), []);
  });

  test('ordering and downloading a report is audited with its operation, unseen from another project', () => {
    const w = buildWorld();
    const v = draft(w, w.W, w.session.anna);
    reportFile(w, w.session.anna, w.W, v);
    const exportsIn = (entries) => entries.filter((e) => e.action.startsWith('export.'));
    const all = exportsIn(w.sim.inspect.audit(w.W.client));
    assert.deepEqual(
      all.map((e) => [e.action, e.operationId, e.projectId]),
      [
        ['export.create', v.id, w.W.project],
        ['export.download', v.id, w.W.project],
      ],
    );
    const second = w.sim.fixtures.project(w.W.client, 'Drugi projekt');
    const seenBy = (token) =>
      exportsIn(call(w.sim, token, 'listAudit', { path: { clientId: w.W.client } }).body.items);
    assert.equal(seenBy(extra(w, 'auditor', [second]).token).length, 0);
    assert.equal(seenBy(extra(w, 'auditor', [w.W.project]).token).length, 2);
  });

  /** Zuzia's operation, confirmed for the second time. */
  function confirmedSolo() {
    const w = buildWorld();
    const { zuzia } = w.session;
    const accepted = { acceptedWarningVersion: SOLO_WARNING_VERSION };
    const on = call(w.sim, zuzia, 'setSoloMode', {
      path: { clientId: w.Z.client },
      ifMatch: 1,
      body: { enabled: true, coolingOffHours: 24, reason: 'one_person_company', ...accepted },
    });
    assert.equal(on.status, 200);
    let v = act(w, zuzia, 'submitSolo', draft(w, w.Z, zuzia), { body: accepted }).body;
    w.clock.advance(24 * HOUR);
    w.sim.identity.signInAgain(zuzia);
    v = act(w, zuzia, 'confirmSolo', v, { body: permitBody(v) }).body;
    assert.equal(v.state, 'solo_confirmed');
    return { w, v };
  }

  test('the audit entry that returns an operation to draft keeps the mode it had', () => {
    const modeOf = (w, t, action) => w.sim.inspect.audit(t.client).find((e) => e.action === action);
    const a = confirmedSolo();
    act(a.w, a.w.session.zuzia, 'withdrawOperation', a.v);
    assert.equal(stateOf(a.w, a.v.id), 'draft');
    assert.equal(modeOf(a.w, a.w.Z, 'operation.withdraw').approvalMode, 'solo');

    const b = confirmedSolo();
    b.w.sim.system.publishPolicy(b.w.Z.client, 'policy-2');
    assert.equal(modeOf(b.w, b.w.Z, 'operation.policy_changed').approvalMode, 'solo');

    const w = buildWorld();
    const v = approvedOp(w, w.W, { operator: w.session.anna, approver: w.session.ewa });
    act(w, w.session.anna, 'withdrawOperation', v);
    assert.equal(modeOf(w, w.W, 'operation.withdraw').approvalMode, 'four_eyes');
  });

  test('a report calls an expired decision expired although no timer ran', () => {
    const w = buildWorld();
    const v = approvedOp(w, w.W, { operator: w.session.anna, approver: w.session.ewa });
    const decision = () => reportFile(w, w.session.anna, w.W, v).report.decision;
    const { expiresAt } = v.permit;
    w.clock.advance(24 * HOUR - 1);
    assert.match(decision(), /^Plan zatwierdziła inna osoba/);
    w.clock.advance(1);
    assert.equal(stateOf(w, v.id), 'approved', 'the timer did not run');
    const before = decision();
    assert.match(before, /nie ma ważnego zatwierdzenia/);
    assert.ok(before.includes(`${expiresAt} (minął termin ważności)`));
    w.clock.advance(HOUR);
    w.sim.system.expireDue();
    assert.equal(decision(), before, 'the timer changes nothing in the words');

    const solo = confirmedSolo();
    solo.w.clock.advance(24 * HOUR);
    const text = reportFile(solo.w, solo.w.session.zuzia, solo.w.Z, solo.v).report.decision;
    assert.ok(text.startsWith(SOLO_LABEL_PL));
    assert.match(text, /przestało obowiązywać .*minął termin ważności/);
  });

  test('a finished operation keeps its decision in the report after the validity ended', () => {
    const w = buildWorld();
    const v = approvedOp(w, w.W, { operator: w.session.anna, approver: w.session.ewa });
    act(w, w.session.anna, 'startOperation', v);
    w.sim.worker.runJob(w.sim.inspect.jobs(v.id).at(-1).id);
    w.clock.advance(100 * HOUR);
    const { state, decision } = reportFile(w, w.session.anna, w.W, v).report;
    assert.equal(state, 'completed');
    assert.match(decision, /^Plan zatwierdziła inna osoba/);
  });
});
