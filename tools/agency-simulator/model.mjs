// The rules of docs/stonekeep/agency/access-model.md as pure functions: states, transitions, the
// permit check, hashes, roles. Nothing here reads a clock, a random number, a file or the network.
// This is a reference for testing the contract, not a server.

/* global structuredClone */

import { createHash } from 'node:crypto';

/** @typedef {'draft' | 'awaiting_approval' | 'approved' | 'cooling_off' | 'solo_confirmed' | 'running' | 'paused' | 'completed' | 'rejected' | 'cancelled' | 'closed_unfinished'} State */
/** @typedef {'four_eyes' | 'solo'} ApprovalMode */
/** @typedef {'edit_plan' | 'submit' | 'submit_solo' | 'approve' | 'reject' | 'confirm_solo' | 'withdraw' | 'cancel' | 'close_unfinished' | 'start'} HumanEvent */
/** @typedef {'approval_expired' | 'approver_revoked' | 'initiator_revoked' | 'policy_changed' | 'config_changed' | 'scope_changed' | 'solo_disabled' | 'step_blocked' | 'all_steps_done'} SystemEvent */
/** @typedef {'agency_admin' | 'agency_viewer' | 'operator' | 'approver' | 'auditor' | 'client_controller'} Role */

/** @typedef {{ id: string, kind: 'database' | 'external', after: string[], repeat: 'repeat_is_safe' | 'reconcile_first' | 'person_decides' }} PlanStep */
/** @typedef {{ version: 1, client: string, project: string, mode: 'delete' | 'anonymize', configHash: string, steps: PlanStep[] }} Plan */
/** @typedef {'pending' | 'running' | 'succeeded' | 'failed_no_effect' | 'unknown' | 'needs_review'} StepState */

/**
 * Who used which role, and through which credential. People are compared by `personId` only.
 * @typedef {{ personId: string, grantId: string, credentialId: string }} Signature
 */

/**
 * Another person's decision. Exists only in the mode `four_eyes`.
 * @typedef {Signature & { bindingHash: string, approvedAt: string, expiresAt: string }} Approval
 */

/**
 * The same person, once more, after the waiting time. Exists only in the mode `solo`. On purpose it
 * has no field called "approved": it is not an approval.
 * @typedef {Signature & { bindingHash: string, confirmedAt: string, expiresAt: string }} SoloConfirmation
 */

/**
 * A permit that no longer counts, and the submission it was given for.
 * @typedef {{ kind: 'approval' | 'solo_confirmation', permit: Approval | SoloConfirmation, planVersion: number, submission: number, endedAt: string, reason: string }} EndedPermit
 */

/**
 * @typedef {object} Operation
 * @property {string} id
 * @property {string} agencyId
 * @property {string} clientId
 * @property {string} projectId
 * @property {string} caseNumber
 * @property {string | null} caseDeadline day (`YYYY-MM-DD`) or null
 * @property {State} state
 * @property {number} revision grows by 1 with every accepted change
 * @property {number} planVersion
 * @property {Plan} plan
 * @property {string} planHash
 * @property {string} policyVersion
 * @property {Record<string, string>} identityRefs random reference id per step, never an identifier
 * @property {ApprovalMode | null} approvalMode null until somebody submits
 * @property {string[]} authors everybody who wrote a version of the plan or submitted it before
 * @property {Signature | null} initiator
 * @property {number} submission how many times it was submitted; a decision is for one submission
 * @property {string | null} submittedAt
 * @property {Approval | null} approval
 * @property {SoloConfirmation | null} soloConfirmation
 * @property {{ notBefore: string, confirmBy: string } | null} coolingOff
 * @property {EndedPermit[]} endedPermits a permit moves here for good, with the reason
 * @property {string | null} startedAt set by the first `start`, never cleared
 * @property {{ step: string, state: StepState, code?: string }[]} steps
 */

/**
 * @typedef {object} Actor
 * @property {'person' | 'service'} kind
 * @property {string} personId the owner, when a service account acts
 * @property {string} grantId
 * @property {string} credentialId
 * @property {string | null} signedInAt null for an API key: it has no moment of signing in
 */

/**
 * What is true now, read in the same transaction as the operation. Plain data, so that the rules
 * cannot reach around it.
 * @typedef {object} Context
 * @property {string} now
 * @property {string} agencyId where the project belongs at this moment
 * @property {string} clientId
 * @property {string} projectId
 * @property {boolean} scopeActive both the client and the project are active
 * @property {string} policyVersion
 * @property {string} planHash hash of the plan the server would build now from the configuration
 * @property {number} maxApprovalMs
 * @property {number} reauthenticationMaxMs
 * @property {number} coolingOffMs
 * @property {boolean} soloEnabled
 * @property {string} soloWarningVersion
 * @property {string[]} approverIds active people with an active role `approver` for this project
 * @property {string[]} activeGrantIds grants that are not revoked and whose person is active
 * @property {string[]} revokedCredentialIds withdrawn credentials; signing out is not a withdrawal
 * @property {Actor} [actor] missing for system events
 */

/**
 * @typedef {object} EventInput
 * @property {Plan} [plan] edit_plan
 * @property {Record<string, string>} [identityRefs] edit_plan
 * @property {string | null} [caseDeadline] edit_plan
 * @property {string} [bindingHash] approve, confirm_solo: the hash this person was shown
 * @property {number} [validForHours] approve, confirm_solo
 * @property {string} [warningVersion] submit_solo
 */

/** @typedef {{ ok: true, changed: boolean, operation: Operation } | { ok: false, code: string }} TransitionResult */

const HOUR_MS = 60 * 60 * 1000;
/** Same value as `MAX_APPROVAL_MS` in packages/core/src/recovery/types.ts. A client can shorten it. */
export const MAX_APPROVAL_MS = 72 * HOUR_MS;
export const MIN_COOLING_OFF_MS = 24 * HOUR_MS;
export const MAX_COOLING_OFF_MS = 168 * HOUR_MS;
export const CONFIRM_WINDOW_MS = 72 * HOUR_MS;
export const REAUTHENTICATION_MAX_MS = 15 * 60 * 1000;
export const SOLO_WARNING_VERSION = 'solo-2026-12';
/** The only name of the mode in anything a customer reads. */
export const SOLO_LABEL_PL = 'Tryb jednoosobowy, bez drugiej osoby';

/** @type {readonly State[]} */
export const FINAL_STATES = Object.freeze([
  'completed',
  'rejected',
  'cancelled',
  'closed_unfinished',
]);

/** @type {readonly State[]} */
const BEFORE_START = ['draft', 'awaiting_approval', 'approved', 'cooling_off', 'solo_confirmed'];

/** @type {Readonly<Record<HumanEvent, { from: readonly State[], role: Role }>>} */
export const HUMAN_EVENTS = Object.freeze({
  edit_plan: { from: BEFORE_START, role: 'operator' },
  submit: { from: ['draft', 'paused'], role: 'operator' },
  submit_solo: { from: ['draft', 'paused'], role: 'operator' },
  approve: { from: ['awaiting_approval'], role: 'approver' },
  reject: { from: ['awaiting_approval'], role: 'approver' },
  confirm_solo: { from: ['cooling_off'], role: 'operator' },
  withdraw: {
    from: ['awaiting_approval', 'approved', 'cooling_off', 'solo_confirmed'],
    role: 'operator',
  },
  cancel: { from: BEFORE_START, role: 'operator' },
  close_unfinished: { from: ['paused'], role: 'client_controller' },
  start: { from: ['approved', 'solo_confirmed', 'paused'], role: 'operator' },
});

/** @type {readonly SystemEvent[]} */
export const SYSTEM_EVENTS = Object.freeze([
  'approval_expired',
  'approver_revoked',
  'initiator_revoked',
  'policy_changed',
  'config_changed',
  'scope_changed',
  'solo_disabled',
  'step_blocked',
  'all_steps_done',
]);

/**
 * What each role may do; the table in section 3 of the access model.
 * @type {Readonly<Record<string, readonly Role[]>>}
 */
export const PERMISSIONS = Object.freeze({
  'overview.read': ['agency_admin', 'agency_viewer'],
  'client.create': ['agency_admin'],
  'person.disable': ['agency_admin'],
  'project.read': ['operator', 'approver', 'auditor', 'client_controller'],
  'project.create': ['client_controller'],
  'grant.read': ['agency_admin', 'auditor', 'client_controller'],
  'grant.staff': ['agency_admin', 'client_controller'],
  'grant.decision': ['client_controller'],
  'operation.read': ['operator', 'approver', 'auditor', 'client_controller'],
  'operation.write': ['operator'],
  'operation.decide': ['approver'],
  'operation.close': ['client_controller'],
  'solo.read': ['operator', 'approver', 'auditor', 'client_controller'],
  'solo.write': ['client_controller'],
  'audit.read': ['auditor', 'client_controller'],
  'export.operation': ['operator', 'auditor', 'client_controller'],
  'export.audit': ['auditor', 'client_controller'],
});

/**
 * HTTP status of every refusal code, as the problem schemas of openapi.yaml list them.
 * @type {Readonly<Record<string, number>>}
 */
export const STATUS_OF_CODE = Object.freeze({
  invalid_input: 400,
  unauthenticated: 401,
  forbidden: 403,
  person_required: 403,
  reauthentication_required: 403,
  same_person: 403,
  not_initiator: 403,
  self_grant: 403,
  not_found: 404,
  transition_refused: 409,
  plan_locked: 409,
  already_started: 409,
  scope_changed: 409,
  policy_changed: 409,
  binding_mismatch: 409,
  solo_disabled: 409,
  second_person_available: 409,
  cooling_off_active: 409,
  confirmation_expired: 409,
  approval_missing: 409,
  approval_not_yet_valid: 409,
  approval_expired: 409,
  approver_revoked: 409,
  initiator_revoked: 409,
  last_controller: 409,
  grant_exists: 409,
  export_not_available: 409,
  idempotency_in_progress: 409,
  revision_mismatch: 412,
  approval_too_long: 422,
  warning_not_accepted: 422,
  confirm_mismatch: 422,
  idempotency_key_reused: 422,
  precondition_required: 428,
  rate_limited: 429,
});

/**
 * Canonical JSON with the same result as packages/core/src/consent/canonical.ts. Copied because
 * this tool runs from source without a build.
 * @param {unknown} value
 * @returns {string}
 */
export function canonicalJson(value) {
  if (value === null) return 'null';
  switch (typeof value) {
    case 'boolean':
      return value ? 'true' : 'false';
    case 'number':
      if (!Number.isFinite(value)) throw new TypeError('canonicalJson: non-finite number');
      return JSON.stringify(value);
    case 'string':
      return JSON.stringify(value);
    case 'object': {
      if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
      const entries = Object.entries(value)
        .filter(([, v]) => v !== undefined)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
      return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
    }
    default:
      throw new TypeError(`canonicalJson: unsupported type ${typeof value}`);
  }
}

/** @param {string} text */
export const sha256Hex = (text) => createHash('sha256').update(text, 'utf8').digest('hex');

const UUID = /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/g;
/**
 * The guard of packages/core/src/recovery/plan.ts: no `@`, no free-standing run of 9 or more
 * digits. It cannot recognise a name.
 * @param {string} text
 */
export const notPersonal = (text) =>
  !text.includes('@') &&
  !/(?:^|[^A-Za-z0-9])\d{9,}(?:$|[^A-Za-z0-9])/.test(text.replace(UUID, 'uuid'));

/**
 * @param {unknown} value
 * @param {RegExp} pattern
 */
const isToken = (value, pattern) =>
  typeof value === 'string' && pattern.test(value) && notPersonal(value);

/**
 * @param {unknown} value
 * @param {readonly string[]} keys
 * @returns {value is Record<string, unknown>}
 */
export function hasExactly(value, keys) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const own = Object.keys(value);
  return own.length === keys.length && own.every((k) => keys.includes(k));
}

/**
 * Same shape as `planSchema` in recovery/plan.ts: an unknown field is refused, because the approver
 * would not have seen it. Returns false and never quotes the value.
 * @param {unknown} plan
 * @returns {plan is Plan}
 */
export function isPlan(plan) {
  if (!hasExactly(plan, ['version', 'client', 'project', 'mode', 'configHash', 'steps']))
    return false;
  const name = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
  const stepId = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$/;
  if (plan.version !== 1 || !isToken(plan.client, name) || !isToken(plan.project, name))
    return false;
  if (plan.mode !== 'delete' && plan.mode !== 'anonymize') return false;
  if (!isToken(plan.configHash, /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/)) return false;
  if (!Array.isArray(plan.steps) || plan.steps.length === 0) return false;
  for (const step of plan.steps) {
    if (!hasExactly(step, ['id', 'kind', 'after', 'repeat'])) return false;
    if (!isToken(step.id, stepId) || !Array.isArray(step.after)) return false;
    if (step.kind !== 'database' && step.kind !== 'external') return false;
    if (!['repeat_is_safe', 'reconcile_first', 'person_decides'].includes(String(step.repeat)))
      return false;
  }
  return orderSteps(/** @type {PlanStep[]} */ (plan.steps)) !== null;
}

/**
 * Steps in an order that respects `after`, or null for repeated, unknown or circular steps.
 * @param {readonly PlanStep[]} steps
 * @returns {PlanStep[] | null}
 */
export function orderSteps(steps) {
  if (new Set(steps.map((s) => s.id)).size !== steps.length) return null;
  const done = new Set();
  /** @type {PlanStep[]} */
  const ordered = [];
  while (ordered.length < steps.length) {
    const next = steps.find((s) => !done.has(s.id) && s.after.every((a) => done.has(a)));
    if (!next) return null;
    done.add(next.id);
    ordered.push(next);
  }
  return ordered;
}

/**
 * Same value as `planHash` in recovery/plan.ts. Covers the client and the project: they are part of
 * the plan.
 * @param {Plan} plan
 */
export const planHash = (plan) =>
  sha256Hex(canonicalJson({ format: 'stonekeep-operation-plan', plan }));

/**
 * Everything a decision is bound to (section 5). Null while nobody has submitted the operation.
 * The plan hash is computed again and not read from the record.
 * @param {Operation} operation
 * @returns {string | null}
 */
export function bindingHash(operation) {
  if (operation.approvalMode === null) return null;
  return sha256Hex(
    canonicalJson({
      format: 'stonekeep-agency-binding',
      version: 1,
      agencyId: operation.agencyId,
      clientId: operation.clientId,
      projectId: operation.projectId,
      operationId: operation.id,
      planVersion: operation.planVersion,
      planHash: planHash(operation.plan),
      policyVersion: operation.policyVersion,
      identityRefs: operation.identityRefs,
      approvalMode: operation.approvalMode,
      initiatorId: operation.initiator?.personId ?? null,
      submission: operation.submission,
    }),
  );
}

/**
 * @param {{ id: string, agencyId: string, clientId: string, projectId: string, caseNumber: string, caseDeadline?: string | null, plan: Plan, policyVersion: string, identityRefs: Record<string, string>, authorId: string }} input
 * @returns {Operation}
 */
export function createOperation(input) {
  return {
    id: input.id,
    agencyId: input.agencyId,
    clientId: input.clientId,
    projectId: input.projectId,
    caseNumber: input.caseNumber,
    caseDeadline: input.caseDeadline ?? null,
    state: 'draft',
    revision: 1,
    planVersion: 1,
    plan: structuredClone(input.plan),
    planHash: planHash(input.plan),
    policyVersion: input.policyVersion,
    identityRefs: { ...input.identityRefs },
    approvalMode: null,
    authors: [input.authorId],
    initiator: null,
    submission: 0,
    submittedAt: null,
    approval: null,
    soloConfirmation: null,
    coolingOff: null,
    endedPermits: [],
    startedAt: null,
    steps: input.plan.steps.map((s) => ({ step: s.id, state: 'pending' })),
  };
}

/** @param {Operation} operation */
const sameScope = (operation, /** @type {Context} */ c) =>
  operation.agencyId === c.agencyId &&
  operation.clientId === c.clientId &&
  operation.projectId === c.projectId &&
  c.scopeActive;

/**
 * Initiator or author: these people cannot be the second person.
 * @param {Operation} operation
 * @param {string} personId
 */
export const isInvolved = (operation, personId) =>
  operation.initiator?.personId === personId || operation.authors.includes(personId);

/**
 * Does the permit hold at this moment? Null when it does, else the code of the first problem in the
 * order of section 1.4. Called by `start` and again before every step that changes data.
 * @param {Operation} operation
 * @param {Context} context
 * @returns {string | null}
 */
export function permitProblem(operation, context) {
  const solo = operation.approvalMode === 'solo';
  const permit = solo ? operation.soloConfirmation : operation.approval;
  const other = solo ? operation.approval : operation.soloConfirmation;
  if (operation.approvalMode === null || permit === null || other !== null)
    return 'approval_missing';
  if (!sameScope(operation, context)) return 'scope_changed';
  if (
    permit.bindingHash !== bindingHash(operation) ||
    planHash(operation.plan) !== context.planHash
  )
    return 'binding_mismatch';
  if (operation.policyVersion !== context.policyVersion) return 'policy_changed';
  const now = Date.parse(context.now);
  const from = Date.parse('approvedAt' in permit ? permit.approvedAt : permit.confirmedAt);
  const to = Date.parse(permit.expiresAt);
  // Written so that an unreadable date (NaN) is refused, not accepted.
  if (!(from <= now)) return 'approval_not_yet_valid';
  if (!(now < to)) return 'approval_expired';
  if (!(to - from <= Math.min(context.maxApprovalMs, MAX_APPROVAL_MS))) return 'approval_too_long';
  if (!solo && isInvolved(operation, permit.personId)) return 'same_person';
  if (!isSignatureActive(permit, context)) return solo ? 'initiator_revoked' : 'approver_revoked';
  if (solo && !context.soloEnabled) return 'solo_disabled';
  return null;
}

/**
 * @param {Signature} signature
 * @param {Context} context
 */
const isSignatureActive = (signature, context) =>
  context.activeGrantIds.includes(signature.grantId) &&
  !context.revokedCredentialIds.includes(signature.credentialId);

/**
 * A copy without a permit. It is kept in `endedPermits` with the reason and no event brings it back.
 * @param {Operation} operation
 * @param {string} reason
 * @param {string} now
 * @returns {Operation}
 */
function withoutPermit(operation, reason, now) {
  const ended = [...operation.endedPermits];
  const { planVersion, submission } = operation;
  const common = { planVersion, submission, endedAt: now, reason };
  if (operation.approval) ended.push({ kind: 'approval', permit: operation.approval, ...common });
  if (operation.soloConfirmation)
    ended.push({ kind: 'solo_confirmation', permit: operation.soloConfirmation, ...common });
  return {
    ...operation,
    approval: null,
    soloConfirmation: null,
    coolingOff: null,
    endedPermits: ended,
  };
}

/**
 * Who submitted so far stays in `authors`: otherwise one could submit, let a colleague submit again
 * and then approve one's own request.
 * @param {Operation} operation
 * @returns {string[]}
 */
const withInitiator = (operation) =>
  operation.initiator && !operation.authors.includes(operation.initiator.personId)
    ? [...operation.authors, operation.initiator.personId]
    : operation.authors;

/**
 * @param {Operation} operation
 * @param {string} reason
 * @param {string} now
 * @returns {Operation}
 */
function backToBase(operation, reason, now) {
  const bare = withoutPermit(operation, reason, now);
  if (bare.startedAt !== null) return { ...bare, state: 'paused' };
  return {
    ...bare,
    state: 'draft',
    authors: withInitiator(bare),
    initiator: null,
    submittedAt: null,
    approvalMode: null,
  };
}

/** @param {string} code @returns {TransitionResult} */
const refuse = (code) => ({ ok: false, code });

/**
 * @param {Operation} operation
 * @returns {TransitionResult}
 */
const accept = (operation) => ({
  ok: true,
  changed: true,
  operation: { ...operation, revision: operation.revision + 1 },
});

/** @param {string} now @param {number} ms */
const later = (now, ms) => new Date(Date.parse(now) + ms).toISOString();

/**
 * @param {Actor} actor
 * @param {Context} c
 */
function isFreshSignIn(actor, c) {
  if (actor.signedInAt === null) return false;
  const age = Date.parse(c.now) - Date.parse(actor.signedInAt);
  return age >= 0 && age <= Math.min(c.reauthenticationMaxMs, REAUTHENTICATION_MAX_MS);
}

/**
 * The end of validity for a requested number of hours, or a code.
 * @param {number | undefined} hours
 * @param {Context} c
 * @returns {{ expiresAt: string } | { code: string }}
 */
function validity(hours, c) {
  if (hours === undefined || !Number.isInteger(hours) || hours < 1)
    return { code: 'invalid_input' };
  if (hours * HOUR_MS > Math.min(c.maxApprovalMs, MAX_APPROVAL_MS))
    return { code: 'approval_too_long' };
  return { expiresAt: later(c.now, hours * HOUR_MS) };
}

/** The same person gets no second vote: excludes the one who acts, the initiator and authors. */
const hasSecondPerson = (
  /** @type {Operation} */ operation,
  /** @type {Context} */ c,
  /** @type {string} */ actingId,
) => c.approverIds.some((id) => id !== actingId && !isInvolved(operation, id));

/** @param {Actor} a @returns {Signature} */
const signature = (a) => ({
  personId: a.personId,
  grantId: a.grantId,
  credentialId: a.credentialId,
});

/**
 * Applies one event. The operation that comes in is never modified; a refusal changes nothing. The
 * caller checks first that the person may see the operation and has the role.
 * @param {Operation} operation
 * @param {HumanEvent | SystemEvent} event
 * @param {Context} context
 * @param {EventInput} [input]
 * @returns {TransitionResult}
 */
export function transition(operation, event, context, input = {}) {
  if (SYSTEM_EVENTS.includes(/** @type {SystemEvent} */ (event)))
    return systemTransition(operation, /** @type {SystemEvent} */ (event), context);
  if (!Object.hasOwn(HUMAN_EVENTS, event)) return refuse('transition_refused');
  return humanTransition(operation, /** @type {HumanEvent} */ (event), context, input);
}

/**
 * @param {Operation} op
 * @param {HumanEvent} event
 * @param {Context} c
 * @param {EventInput} input
 * @returns {TransitionResult}
 */
function humanTransition(op, event, c, input) {
  const actor = c.actor;
  if (!actor) throw new TypeError(`${event} needs an actor`);
  if (!HUMAN_EVENTS[event].from.includes(op.state)) return refuse('transition_refused');
  const isPerson = actor.kind === 'person';

  switch (event) {
    case 'edit_plan': {
      if (op.startedAt !== null) return refuse('plan_locked');
      const plan = structuredClone(input.plan ?? op.plan);
      if (!isPlan(plan)) return refuse('invalid_input');
      const bare = backToBase(op, 'edit_plan', c.now);
      return accept({
        ...bare,
        plan,
        planHash: planHash(plan),
        planVersion: op.planVersion + 1,
        // The server builds the plan from the current policy; the person does not choose a version.
        policyVersion: c.policyVersion,
        identityRefs: { ...(input.identityRefs ?? op.identityRefs) },
        caseDeadline: input.caseDeadline === undefined ? op.caseDeadline : input.caseDeadline,
        authors: bare.authors.includes(actor.personId)
          ? bare.authors
          : [...bare.authors, actor.personId],
        steps: plan.steps.map((s) => ({ step: s.id, state: 'pending' })),
      });
    }

    case 'submit':
    case 'submit_solo': {
      if (!isPerson) return refuse('person_required');
      if (!sameScope(op, c)) return refuse('scope_changed');
      if (op.policyVersion !== c.policyVersion) return refuse('policy_changed');
      const solo = event === 'submit_solo';
      if (solo) {
        if (!c.soloEnabled) return refuse('solo_disabled');
        if (hasSecondPerson(op, c, actor.personId)) return refuse('second_person_available');
        if (input.warningVersion !== c.soloWarningVersion) return refuse('warning_not_accepted');
      }
      const notBefore = later(c.now, Math.max(c.coolingOffMs, MIN_COOLING_OFF_MS));
      return accept({
        // A paused operation may still hold a permit; a new submission ends it.
        ...withoutPermit(op, event, c.now),
        state: solo ? 'cooling_off' : 'awaiting_approval',
        approvalMode: solo ? 'solo' : 'four_eyes',
        authors: withInitiator(op),
        initiator: signature(actor),
        submission: op.submission + 1,
        submittedAt: c.now,
        coolingOff: solo ? { notBefore, confirmBy: later(notBefore, CONFIRM_WINDOW_MS) } : null,
      });
    }

    case 'approve': {
      if (!isPerson) return refuse('person_required');
      if (!isFreshSignIn(actor, c)) return refuse('reauthentication_required');
      if (isInvolved(op, actor.personId)) return refuse('same_person');
      if (!sameScope(op, c)) return refuse('scope_changed');
      if (op.policyVersion !== c.policyVersion) return refuse('policy_changed');
      const binding = bindingHash(op);
      if (binding === null || input.bindingHash !== binding || op.planHash !== c.planHash)
        return refuse('binding_mismatch');
      const end = validity(input.validForHours, c);
      if ('code' in end) return refuse(end.code);
      return accept({
        ...op,
        state: 'approved',
        approval: {
          ...signature(actor),
          bindingHash: binding,
          approvedAt: c.now,
          expiresAt: end.expiresAt,
        },
      });
    }

    case 'reject':
      if (!isPerson) return refuse('person_required');
      if (isInvolved(op, actor.personId)) return refuse('same_person');
      return accept({ ...op, state: op.startedAt !== null ? 'paused' : 'rejected' });

    case 'confirm_solo': {
      if (!isPerson) return refuse('person_required');
      if (!isFreshSignIn(actor, c)) return refuse('reauthentication_required');
      if (op.initiator?.personId !== actor.personId) return refuse('not_initiator');
      if (!sameScope(op, c)) return refuse('scope_changed');
      if (op.policyVersion !== c.policyVersion) return refuse('policy_changed');
      if (!c.soloEnabled) return refuse('solo_disabled');
      if (hasSecondPerson(op, c, actor.personId)) return refuse('second_person_available');
      const binding = bindingHash(op);
      if (binding === null || input.bindingHash !== binding || op.planHash !== c.planHash)
        return refuse('binding_mismatch');
      if (op.coolingOff === null) throw new TypeError('cooling_off without its dates');
      const now = Date.parse(c.now);
      if (!(now >= Date.parse(op.coolingOff.notBefore))) return refuse('cooling_off_active');
      if (!(now < Date.parse(op.coolingOff.confirmBy))) return refuse('confirmation_expired');
      const end = validity(input.validForHours, c);
      if ('code' in end) return refuse(end.code);
      return accept({
        ...op,
        state: 'solo_confirmed',
        coolingOff: null,
        soloConfirmation: {
          ...signature(actor),
          bindingHash: binding,
          confirmedAt: c.now,
          expiresAt: end.expiresAt,
        },
      });
    }

    case 'withdraw':
      return accept(backToBase(op, 'withdraw', c.now));

    case 'cancel':
      if (op.startedAt !== null) return refuse('already_started');
      return accept({ ...withoutPermit(op, 'cancel', c.now), state: 'cancelled' });

    case 'close_unfinished':
      if (!isPerson) return refuse('person_required');
      return accept({
        ...withoutPermit(op, 'close_unfinished', c.now),
        state: 'closed_unfinished',
      });

    case 'start': {
      const problem = permitProblem(op, c);
      if (problem) return refuse(problem);
      return accept({ ...op, state: 'running', startedAt: op.startedAt ?? c.now });
    }
  }
}

/**
 * @param {Operation} op
 * @param {SystemEvent} event
 * @param {Context} c
 * @returns {TransitionResult}
 */
function systemTransition(op, event, c) {
  /** @type {TransitionResult} */
  const unchanged = { ok: true, changed: false, operation: op };

  if (event === 'step_blocked' || event === 'all_steps_done') {
    if (op.state !== 'running') return refuse('transition_refused');
    // A blocked step is the only way out of `running` that keeps the permit: the same plan may go
    // on while the permit holds.
    if (event === 'step_blocked') return accept({ ...op, state: 'paused' });
    return accept({ ...withoutPermit(op, event, c.now), state: 'completed' });
  }

  if (FINAL_STATES.includes(op.state)) return unchanged;
  const solo = op.approvalMode === 'solo';
  if (event === 'approver_revoked' && solo) return unchanged;
  if (event === 'solo_disabled' && !solo) return unchanged;

  if (op.state === 'draft')
    return event === 'scope_changed'
      ? accept({ ...withoutPermit(op, event, c.now), state: 'cancelled' })
      : unchanged;

  if (op.state === 'running' || op.state === 'paused') {
    // Another person approved and the work has begun: the initiator leaving changes nothing.
    if (event === 'initiator_revoked' && !solo) return unchanged;
    if (op.state === 'paused' && op.approval === null && op.soloConfirmation === null)
      return unchanged;
    return accept({ ...withoutPermit(op, event, c.now), state: 'paused' });
  }

  if (event === 'scope_changed')
    return accept({
      ...withoutPermit(op, event, c.now),
      state: op.startedAt !== null ? 'paused' : 'cancelled',
    });

  // Only the decision is lost, not the submission: somebody else can still decide.
  if (!solo && (event === 'approval_expired' || event === 'approver_revoked')) {
    if (op.state === 'awaiting_approval') return unchanged;
    return accept({ ...withoutPermit(op, event, c.now), state: 'awaiting_approval' });
  }
  return accept(backToBase(op, event, c.now));
}

/**
 * What the agency sees instead of the state. A refusal and a cancellation look the same.
 * @type {Readonly<Record<State, string>>}
 */
export const OVERVIEW_STATES = Object.freeze({
  draft: 'preparing',
  awaiting_approval: 'waiting',
  cooling_off: 'waiting',
  approved: 'ready',
  solo_confirmed: 'ready',
  running: 'in_progress',
  paused: 'needs_attention',
  completed: 'done',
  rejected: 'closed',
  cancelled: 'closed',
  closed_unfinished: 'closed',
});

/** @type {Readonly<Record<string, string>>} */
export const OVERVIEW_LABELS_PL = Object.freeze({
  preparing: 'W przygotowaniu',
  waiting: 'Czeka na decyzję',
  ready: 'Gotowe do uruchomienia',
  in_progress: 'W toku',
  needs_attention: 'Wymaga uwagi',
  done: 'Zakończone',
  closed: 'Zamknięte',
});

/**
 * One line of the agency overview: exactly four fields, no ids, no mode, no reason.
 * @param {Operation} operation
 * @param {string} clientAlias
 */
export function overviewLine(operation, clientAlias) {
  return {
    clientAlias,
    caseNumber: operation.caseNumber,
    state: OVERVIEW_STATES[operation.state],
    nextDate: nextDate(operation),
  };
}

/**
 * The nearest day on which something is due, or null. A day and not a moment: the agency needs no
 * more.
 * @param {Operation} operation
 * @returns {string | null}
 */
export function nextDate(operation) {
  const c = operation.coolingOff;
  const days = FINAL_STATES.includes(operation.state)
    ? []
    : [
        operation.caseDeadline,
        c?.notBefore,
        c?.confirmBy,
        operation.approval?.expiresAt,
        operation.soloConfirmation?.expiresAt,
      ]
        .flatMap((d) => (d ? [d.slice(0, 10)] : []))
        .sort();
  return days[0] ?? null;
}
