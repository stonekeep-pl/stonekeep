// In-memory simulator of docs/stonekeep/agency/openapi.yaml: requests go in as plain objects and
// answers come out as plain objects. It opens no port, file or database, talks to no provider and
// deletes nothing. It exists to test the contract; it is not a console and not a base for one.

/* global structuredClone */

import { createHmac } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import {
  FINAL_STATES,
  MAX_APPROVAL_MS,
  MAX_COOLING_OFF_MS,
  MIN_COOLING_OFF_MS,
  OVERVIEW_LABELS_PL,
  PERMISSIONS,
  REAUTHENTICATION_MAX_MS,
  SOLO_LABEL_PL,
  SOLO_WARNING_VERSION,
  STATUS_OF_CODE,
  bindingHash,
  canonicalJson,
  createOperation,
  hasExactly,
  isInvolved,
  isPlan,
  nextDate,
  notPersonal,
  orderSteps,
  overviewLine,
  permitProblem,
  planHash,
  sha256Hex,
  transition,
} from './model.mjs';

/** @typedef {import('./model.mjs').Actor} Actor */
/** @typedef {import('./model.mjs').Context} Context */
/** @typedef {import('./model.mjs').EventInput} EventInput */
/** @typedef {import('./model.mjs').HumanEvent} HumanEvent */
/** @typedef {import('./model.mjs').Operation} Operation */
/** @typedef {import('./model.mjs').Plan} Plan */
/** @typedef {import('./model.mjs').PlanStep} PlanStep */
/** @typedef {import('./model.mjs').Role} Role */
/** @typedef {import('./model.mjs').Signature} Signature */
/** @typedef {import('./model.mjs').SystemEvent} SystemEvent */

/** @typedef {'session' | 'personal_key' | 'service_key'} CredentialKind */
/** @typedef {'invited' | 'active' | 'suspended' | 'closed'} ClientStatus */
/**
 * `clientId` is null for people of the agency and set for people of one client.
 * `name` is for `initiatorName` only.
 * @typedef {{ id: string, agencyId: string, clientId: string | null, name: string, active: boolean }} Person
 */
/**
 * Several per person. `ended` is an ordinary sign-out; `revoked` means that it is not trusted.
 * @typedef {{ id: string, token: string, personId: string, kind: CredentialKind, signedInAt: string | null, status: 'active' | 'ended' | 'revoked' }} Credential
 */
/** @typedef {{ at: string, enabled: boolean, reason: string, personId: string | null }} SoloChange */
/** @typedef {{ enabled: boolean, coolingOffHours: number, changedAt: string | null, revision: number, history: SoloChange[] }} SoloSetting */
/** @typedef {{ id: string, agencyId: string, alias: string, status: ClientStatus, policyVersion: string, maxApprovalMs: number, reauthenticationMaxMs: number, cases: number, solo: SoloSetting }} Client */
/** @typedef {{ id: string, clientId: string, alias: string, status: 'active' | 'closed', configHash: string, steps: PlanStep[] }} Project */
/**
 * A role of one person. `clientId` is null for agency roles, `projectIds` is null for all projects.
 * @typedef {{ id: string, clientId: string | null, personId: string, role: Role, projectIds: string[] | null, grantedAt: string, revokedAt: string | null }} Grant
 */
/** @typedef {{ at: string, event: string, from: string | null, to: string, revision: number, actorRef?: string, decision?: string, stopCode?: string }} HistoryEntry */
/**
 * The whole scope is written when the job is created; a worker accepts none from outside.
 * @typedef {{ id: string, agencyId: string, clientId: string, projectId: string, operationId: string, requestedBy: string, grantId: string, credentialId: string, state: 'queued' | 'running' | 'done' | 'stopped', code: string | null }} Job
 */
/** @typedef {{ id: string, agencyId: string, clientId: string, kind: 'operation_report' | 'audit', operationId: string | null, from: string | null, to: string | null, requestedBy: string, state: 'queued' | 'ready' | 'cancelled' | 'expired', expiresAt: string | null, content: Record<string, unknown> | null }} Export */
/** @typedef {{ id: string, at: string, action: string, outcome: 'accepted' | 'refused', requestId: string, prevHash: string, hash: string, code?: string, actorRef?: string, actorRole?: Role, credentialRef?: string, projectId?: string, operationId?: string, approvalMode?: string, planHash?: string, revision?: number }} AuditEntry */
/**
 * A simulated change in some system: which step ran for whom. Nothing is really changed.
 * @typedef {{ jobId: string, agencyId: string, clientId: string, projectId: string, operationId: string, step: string }} Effect
 */

/** @typedef {{ path?: Record<string, string>, query?: Record<string, string | number>, headers?: Record<string, string>, body?: unknown }} RequestInput */
/** @typedef {{ status: number, headers: Record<string, string>, body: any }} Response */

const HOUR_MS = 60 * 60 * 1000;
const EXPORT_TTL_MS = 24 * HOUR_MS;
const IDEMPOTENCY_TTL_MS = 24 * HOUR_MS;
const FIRST_HASH = '0'.repeat(64);

export const REJECT_REASONS = Object.freeze([
  'wrong_scope',
  'wrong_identity',
  'retention_applies',
  'plan_incomplete',
  'not_needed',
]);
export const CLOSE_REASONS = Object.freeze([
  'continued_in_new_operation',
  'done_outside_stonekeep',
  'client_left',
]);
/** Why a client works without a second person. A code and not free text: no names get typed here. */
export const SOLO_REASONS = Object.freeze(['one_person_company', 'no_authorized_second_person']);

/**
 * Why a decision stopped to count, in the words of a report.
 * @type {Readonly<Record<string, string>>}
 */
const ENDED_PL = {
  withdraw: 'wycofano zlecenie',
  cancel: 'anulowano operację',
  close_unfinished: 'zamknięto niedokończoną operację',
  submit: 'zlecono ponownie',
  submit_solo: 'zlecono ponownie',
  approval_expired: 'minął termin ważności',
  approver_revoked: 'odebrano rolę lub dostęp osoby, która zdecydowała',
  initiator_revoked: 'odebrano rolę lub dostęp osoby zlecającej',
  policy_changed: 'zmieniła się wersja polityki',
  config_changed: 'zmieniła się konfiguracja projektu',
  scope_changed: 'klient lub projekt został zamknięty, wstrzymany albo przeniesiony',
  solo_disabled: 'wyłączono tryb jednoosobowy',
};

/** Thrown inside a request and turned into a problem answer. It never carries a value. */
class Refusal extends Error {
  /**
   * @param {string} code
   * @param {string[]} [fields] names of wrong fields that the contract knows
   */
  constructor(code, fields) {
    super(code);
    this.code = code;
    this.fields = fields;
  }
}

/** @type {Readonly<Record<string, string>>} */
const TITLES_PL = {
  400: 'Nieprawidłowe dane',
  401: 'Zaloguj się ponownie',
  403: 'Brak uprawnień do tej czynności',
  404: 'Nie znaleziono',
  409: 'Obecny stan na to nie pozwala',
  412: 'Ktoś zmienił te dane wcześniej. Odśwież widok',
  422: 'Tych wartości nie można przyjąć',
  428: 'Brak wersji danych, na których pracujesz',
};

// --- request bodies ----------------------------------------------------------------------------

/** @typedef {(value: unknown) => boolean} Check */
/** @typedef {Readonly<Record<string, Check>>} Shape */

/** @type {(values: readonly string[]) => Check} */
const oneOf = (values) => (v) => typeof v === 'string' && values.includes(v);
/** @type {(min: number, max: number) => Check} */
const integer = (min, max) => (v) =>
  typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;
/** @type {(pattern: RegExp) => Check} */
const matching = (pattern) => (v) => typeof v === 'string' && pattern.test(v);

const isId = matching(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
const isHash = matching(/^[0-9a-f]{64}$/);
const isCaseNumber = matching(/^(?=.{1,32}$)[A-Z0-9]+(?:-[A-Z0-9]+)*$/);
const isWarningVersion = matching(/^solo-\d{4}-\d{2}$/);
/** @type {Check} */
const isDay = (v) =>
  typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));
/** @type {Check} */
const isAlias = (v) =>
  typeof v === 'string' && /^[\p{L}\p{N}][\p{L}\p{N} _.-]{0,63}$/u.test(v) && notPersonal(v);
/** @type {Check} */
const isIdentityRefs = (v) =>
  typeof v === 'object' &&
  v !== null &&
  !Array.isArray(v) &&
  Object.entries(v).every(
    ([step, ref]) =>
      /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$/.test(step) &&
      typeof ref === 'string' &&
      /^[A-Za-z0-9_-]{22,128}$/.test(ref) &&
      notPersonal(ref),
  );
/** @type {Check} */
const isProjectIds = (v) =>
  v === null ||
  (Array.isArray(v) &&
    v.length >= 1 &&
    v.length <= 100 &&
    new Set(v).size === v.length &&
    v.every(isId));

/** @type {Shape} */
const PLAN_INPUT = {
  mode: oneOf(['delete', 'anonymize']),
  identityRefs: isIdentityRefs,
  caseDeadline: (v) => v === null || isDay(v),
};
/** @type {Shape} */
const PERMIT_INPUT = {
  confirm: isCaseNumber,
  bindingHash: isHash,
  validForHours: integer(1, 72),
};

/**
 * Every field is required and no other is accepted, so a tenant sent in a body is an error and not
 * something that is silently ignored. Where a body has variants, one of them must match.
 * @type {Readonly<Record<string, readonly Shape[]>>}
 */
const BODIES = {
  createClient: [{ alias: isAlias }],
  createProject: [{ alias: isAlias }],
  createGrant: [
    {
      personId: isId,
      role: oneOf(['operator', 'approver', 'auditor', 'client_controller']),
      projectIds: isProjectIds,
    },
  ],
  setSoloMode: [
    {
      enabled: (v) => v === true,
      coolingOffHours: integer(MIN_COOLING_OFF_MS / HOUR_MS, MAX_COOLING_OFF_MS / HOUR_MS),
      acceptedWarningVersion: isWarningVersion,
      reason: oneOf(SOLO_REASONS),
    },
    { enabled: (v) => v === false },
  ],
  createOperation: [PLAN_INPUT],
  editPlan: [PLAN_INPUT],
  approveOperation: [PERMIT_INPUT],
  confirmSolo: [PERMIT_INPUT],
  rejectOperation: [{ reason: oneOf(REJECT_REASONS) }],
  submitSolo: [{ acceptedWarningVersion: isWarningVersion }],
  closeUnfinished: [{ confirm: isCaseNumber, reason: oneOf(CLOSE_REASONS) }],
  createExport: [
    { kind: oneOf(['operation_report']), operationId: isId },
    { kind: oneOf(['audit']), from: isDay, to: isDay },
  ],
};

/**
 * Names of fields the contract knows and that are wrong; null when the body fits. Values and
 * unknown names are never repeated.
 * @param {readonly Shape[] | undefined} shapes
 * @param {unknown} body
 * @returns {string[] | null}
 */
function wrongFields(shapes, body) {
  if (!shapes) return body === undefined ? null : [];
  const value = /** @type {Record<string, unknown>} */ (
    typeof body === 'object' && body !== null && !Array.isArray(body) ? body : {}
  );
  /** @type {string[] | null} */
  let closest = null;
  for (const shape of shapes) {
    const keys = Object.keys(shape);
    const wrong = keys.filter((k) => !Object.hasOwn(value, k) || !shape[k]?.(value[k]));
    if (wrong.length === 0 && hasExactly(body, keys)) return null;
    if (closest === null || wrong.length < closest.length) closest = wrong;
  }
  return closest ?? [];
}

// --- helpers for callers -----------------------------------------------------------------------

/**
 * A clock for tests and the scenario. Time moves only when told to.
 * @param {string} start ISO instant
 */
export function createClock(start) {
  let ms = Date.parse(start);
  return {
    now: () => new Date(ms).toISOString(),
    /** @param {number} by milliseconds; negative for a clock that was set back */
    advance: (by) => {
      ms += by;
    },
  };
}

/**
 * Ids that are the same in every run. They have the form of a random UUID, which a real server must
 * use; these are predictable on purpose.
 */
export function createIds() {
  let n = 0;
  return () => `00000000-0000-4000-8000-${(++n).toString(16).padStart(12, '0')}`;
}

/**
 * Does the chain of one audit hold? It shows that an entry was changed later; it cannot show that
 * the owner of the server rewrote the whole chain.
 * @param {readonly AuditEntry[]} entries all entries of one client, oldest first
 */
export function isAuditIntact(entries) {
  let prev = FIRST_HASH;
  for (const { hash, ...rest } of entries) {
    if (rest.prevHash !== prev || sha256Hex(canonicalJson(rest)) !== hash) return false;
    prev = hash;
  }
  return true;
}

// --- simulator ---------------------------------------------------------------------------------

/**
 * @param {{ now: () => string, newId?: () => string }} options the clock is required: the simulator
 *   never reads the real one
 */
export function createSimulator({ now, newId = createIds() }) {
  /** @type {Set<string>} */
  const agencies = new Set();
  /** @type {Map<string, Person>} */
  const people = new Map();
  /** @type {Map<string, Credential>} */
  const credentials = new Map();
  /** @type {Map<string, Client>} */
  const clients = new Map();
  /** @type {Map<string, Project>} */
  const projects = new Map();
  /** @type {Map<string, Grant>} */
  const grants = new Map();
  /** @type {Map<string, Operation>} */
  const operations = new Map();
  /** @type {Map<string, HistoryEntry[]>} */
  const histories = new Map();
  /** @type {Map<string, Job>} */
  const jobs = new Map();
  /** @type {Map<string, Export>} */
  const orderedExports = new Map();
  /**
   * One chain per client and one per agency.
   * @type {Map<string, AuditEntry[]>}
   */
  const audits = new Map();
  /** @type {Map<string, { bodyHash: string, until: number, response: Response }>} */
  const replays = new Map();
  /** @type {Map<string, string>} */
  const pseudonyms = new Map();
  /** @type {Effect[]} */
  const effects = [];

  const nowMs = () => Date.parse(now());

  /**
   * For fixtures and for links between our own records. A request must answer 404 instead.
   * @template T
   * @param {Map<string, T>} map
   * @param {string} id
   * @returns {T}
   */
  const need = (map, id) => {
    const found = map.get(id);
    if (!found) throw new Error(`Simulator: no object ${id}`);
    return found;
  };

  /**
   * @param {'act' | 'crd'} prefix
   * @param {string} scope client or agency: the same person looks different at two clients
   * @param {string} id
   */
  const pseudonym = (prefix, scope, id) => {
    const key = `${scope}/${id}`;
    const ref = pseudonyms.get(key) ?? `${prefix}_${String(pseudonyms.size + 1).padStart(22, '0')}`;
    pseudonyms.set(key, ref);
    return ref;
  };

  // --- roles -----------------------------------------------------------------------------------

  /** @param {Grant} g */
  const isActive = (g) => g.revokedAt === null && people.get(g.personId)?.active === true;

  /**
   * Read again on every call: a role is never cached.
   * @param {string} personId
   */
  const activeGrants = (personId) =>
    [...grants.values()].filter((g) => g.personId === personId && isActive(g));

  /**
   * @param {Grant} grant
   * @param {string | null} projectId
   */
  const covers = (grant, projectId) =>
    projectId === null || grant.projectIds === null || grant.projectIds.includes(projectId);

  /**
   * @param {string} personId
   * @param {string} clientId
   * @param {string | null} [projectId]
   */
  const clientGrants = (personId, clientId, projectId = null) =>
    activeGrants(personId).filter((g) => g.clientId === clientId && covers(g, projectId));

  /**
   * @param {string} permission
   * @param {readonly Grant[]} held
   */
  const grantsAllowing = (permission, held) => {
    const roles = PERMISSIONS[permission];
    if (!roles) throw new Error(`Simulator: unknown permission ${permission}`);
    return held.filter((g) => roles.includes(g.role));
  };

  /**
   * @param {string} clientId
   * @param {Role} role
   */
  const holders = (clientId, role) =>
    [...grants.values()].filter((g) => g.clientId === clientId && g.role === role && isActive(g));

  /** @param {Grant} grant */
  const isLastController = (grant) =>
    grant.role === 'client_controller' &&
    grant.clientId !== null &&
    holders(grant.clientId, 'client_controller').every((g) => g.id === grant.id);

  // --- audit -----------------------------------------------------------------------------------

  /** @typedef {{ personId: string, credentialId: string, role?: Role }} By */

  /**
   * @param {string} scope client id, or agency id for what belongs to no client
   * @param {{ action: string, requestId: string, code?: string, by?: By, operation?: Operation }} input
   */
  const record = (scope, { action, requestId, code, by, operation }) => {
    const chain = audits.get(scope) ?? [];
    audits.set(scope, chain);
    /** @type {Omit<AuditEntry, 'hash'>} */
    const entry = {
      id: newId(),
      at: now(),
      action,
      outcome: code === undefined ? 'accepted' : 'refused',
      requestId,
      prevHash: chain.at(-1)?.hash ?? FIRST_HASH,
      ...(code === undefined ? {} : { code }),
      ...(by && {
        actorRef: pseudonym('act', scope, by.personId),
        credentialRef: pseudonym('crd', scope, by.credentialId),
        ...(by.role && { actorRole: by.role }),
      }),
      ...(operation && {
        projectId: operation.projectId,
        operationId: operation.id,
        planHash: operation.planHash,
        revision: operation.revision,
        ...(operation.approvalMode && { approvalMode: operation.approvalMode }),
      }),
    };
    chain.push({ ...entry, hash: sha256Hex(canonicalJson(entry)) });
  };

  // --- operations ------------------------------------------------------------------------------

  /**
   * @param {Project} project
   * @param {Plan['mode']} mode
   * @returns {Plan}
   */
  const buildPlan = (project, mode) => ({
    version: 1,
    client: project.clientId,
    project: project.id,
    mode,
    configHash: project.configHash,
    steps: structuredClone(project.steps),
  });

  /**
   * @param {Operation} operation
   * @param {Actor} [actor]
   * @returns {Context}
   */
  const contextFor = (operation, actor) => {
    const project = need(projects, operation.projectId);
    const client = need(clients, project.clientId);
    return {
      now: now(),
      agencyId: client.agencyId,
      clientId: client.id,
      projectId: project.id,
      scopeActive: client.status === 'active' && project.status === 'active',
      policyVersion: client.policyVersion,
      planHash: planHash(buildPlan(project, operation.plan.mode)),
      maxApprovalMs: client.maxApprovalMs,
      reauthenticationMaxMs: client.reauthenticationMaxMs,
      coolingOffMs: client.solo.coolingOffHours * HOUR_MS,
      soloEnabled: client.solo.enabled,
      soloWarningVersion: SOLO_WARNING_VERSION,
      approverIds: holders(client.id, 'approver')
        .filter((g) => covers(g, project.id))
        .map((g) => g.personId),
      activeGrantIds: [...grants.values()].filter(isActive).map((g) => g.id),
      revokedCredentialIds: [...credentials.values()]
        .filter((c) => c.status === 'revoked')
        .map((c) => c.id),
      ...(actor && { actor }),
    };
  };

  /**
   * @param {Operation} before
   * @param {Operation} after
   * @param {string} event
   * @param {{ requestId: string, by?: By, decision?: string, stopCode?: string }} meta
   */
  const save = (before, after, event, { requestId, by, decision, stopCode }) => {
    operations.set(after.id, after);
    need(histories, after.id).push({
      at: now(),
      event,
      from: before.state,
      to: after.state,
      revision: after.revision,
      ...(by && { actorRef: pseudonym('act', after.clientId, by.personId) }),
      ...(decision && { decision }),
      ...(stopCode && { stopCode }),
    });
    record(after.clientId, {
      action: `operation.${event}`,
      requestId,
      ...(by && { by }),
      // Back in `draft` the operation has no mode, but this entry is still about the old one.
      operation: { ...after, approvalMode: after.approvalMode ?? before.approvalMode },
    });
  };

  /**
   * @param {Operation} before
   * @param {SystemEvent} event
   * @param {string} [stopCode] why the work stopped; for `step_blocked` only
   */
  const systemChange = (before, event, stopCode) => {
    const result = transition(before, event, contextFor(before));
    if (!result.ok) throw new Error(`Simulator: ${event} refused in ${before.state}`);
    if (result.changed)
      save(before, result.operation, event, {
        requestId: newId(),
        ...(stopCode && { stopCode }),
      });
  };

  /**
   * An event caused by something else that changed. Runs in the same call as the cause, so there is
   * no moment in which the old permit still works.
   * @param {SystemEvent} event
   * @param {(operation: Operation) => boolean} affects
   */
  const emit = (event, affects) => {
    for (const operation of [...operations.values()])
      if (!FINAL_STATES.includes(operation.state) && affects(operation))
        systemChange(operation, event);
  };

  /**
   * Whatever was signed under a matching role or credential stops to count.
   * @param {(signature: Signature) => boolean} matches
   */
  const voidSignatures = (matches) => {
    emit('approver_revoked', (o) => o.approval !== null && matches(o.approval));
    emit(
      'initiator_revoked',
      (o) =>
        (o.initiator !== null && matches(o.initiator)) ||
        (o.soloConfirmation !== null && matches(o.soloConfirmation)),
    );
  };

  /** @param {Export} e */
  const cancelExport = (e) => {
    if (e.state !== 'queued' && e.state !== 'ready') return;
    e.state = 'cancelled';
    e.content = null;
  };

  /** @param {Grant} grant */
  const endGrant = (grant) => {
    grant.revokedAt = now();
    voidSignatures((s) => s.grantId === grant.id);
    for (const e of orderedExports.values())
      if (e.clientId === grant.clientId && e.requestedBy === grant.personId) cancelExport(e);
  };

  /**
   * @param {Client} client
   * @param {boolean} enabled
   * @param {string} reason
   * @param {string | null} personId
   */
  const switchSolo = (client, enabled, reason, personId) => {
    client.solo.enabled = enabled;
    client.solo.changedAt = now();
    client.solo.revision += 1;
    client.solo.history.push({ at: now(), enabled, reason, personId });
    if (!enabled) emit('solo_disabled', (o) => o.clientId === client.id);
  };

  // --- views -----------------------------------------------------------------------------------

  /**
   * People appear to readers of an operation only under the pseudonym of this client, and without
   * the id of their grant: either would join the audit to a name.
   * @param {Operation} o
   */
  const viewPermit = (o) => {
    const ref = (/** @type {Signature} */ s) => pseudonym('act', o.clientId, s.personId);
    if (o.approval) {
      const { bindingHash: hash, approvedAt, expiresAt } = o.approval;
      return {
        kind: 'approval',
        approvedBy: ref(o.approval),
        bindingHash: hash,
        approvedAt,
        expiresAt,
      };
    }
    if (o.soloConfirmation) {
      const { bindingHash: hash, confirmedAt, expiresAt } = o.soloConfirmation;
      return {
        kind: 'solo_confirmation',
        label: SOLO_LABEL_PL,
        confirmedBy: ref(o.soloConfirmation),
        bindingHash: hash,
        confirmedAt,
        expiresAt,
      };
    }
    return null;
  };

  /**
   * @param {Operation} o
   * @param {string} viewerId so that people recognise themselves, e.g. as the initiator
   */
  const viewOperation = (o, viewerId) =>
    structuredClone({
      id: o.id,
      clientId: o.clientId,
      projectId: o.projectId,
      caseNumber: o.caseNumber,
      caseDeadline: o.caseDeadline,
      state: o.state,
      revision: o.revision,
      planVersion: o.planVersion,
      plan: o.plan,
      planHash: o.planHash,
      policyVersion: o.policyVersion,
      identityRefs: o.identityRefs,
      bindingHash: bindingHash(o),
      // Counting rows needs a database; the simulator has none and does not invent numbers.
      impact: null,
      steps: o.steps,
      viewerRef: pseudonym('act', o.clientId, viewerId),
      authors: o.authors.map((id) => pseudonym('act', o.clientId, id)),
      initiator: o.initiator && pseudonym('act', o.clientId, o.initiator.personId),
      approvalMode: o.approvalMode,
      permit: viewPermit(o),
      coolingOff: o.coolingOff,
      startedAt: o.startedAt,
      history: need(histories, o.id),
    });

  /**
   * The name of the person who asks, for the one who has to decide and only while the decision is
   * open. Everybody else sees the pseudonym.
   * @param {Operation} o
   * @param {Call} call
   */
  const initiatorNameFor = (o, call) => {
    const mayDecide =
      o.state === 'awaiting_approval' &&
      call.credential.kind === 'session' &&
      !isInvolved(o, call.person.id) &&
      grantsAllowing('operation.decide', clientGrants(call.person.id, o.clientId, o.projectId))
        .length > 0;
    return mayDecide && o.initiator
      ? { initiatorName: need(people, o.initiator.personId).name }
      : {};
  };

  /** @param {Client | Project} item */
  const viewNamed = ({ id, alias, status }) => ({ id, alias, status });
  /** @param {Grant} g */
  const viewGrant = ({ id, personId, role, projectIds, grantedAt }) => ({
    id,
    personId,
    role,
    projectIds,
    grantedAt,
  });
  /** @param {SoloSetting} s */
  const viewSolo = (s) => ({
    enabled: s.enabled,
    label: SOLO_LABEL_PL,
    coolingOffHours: s.coolingOffHours,
    warningVersion: SOLO_WARNING_VERSION,
    changedAt: s.changedAt,
  });
  /** @param {Export} e */
  const viewExport = ({ id, kind, state, expiresAt }) => ({ id, kind, state, expiresAt });

  // --- finding objects: 404 and 403 -------------------------------------------------------------

  /**
   * One request on its way. `grant` is the role that allows it.
   * @typedef {object} Call
   * @property {Credential} credential
   * @property {Person} person
   * @property {Record<string, string>} path
   * @property {Record<string, string | number>} query
   * @property {any} body checked against BODIES
   * @property {string} requestId
   * @property {Grant | null} grant
   * @property {Client | null} client
   * @property {Operation | null} operation
   */

  /**
   * @param {Call} call
   * @param {string} permission
   * @param {readonly Grant[]} held
   */
  const requireRole = (call, permission, held) => {
    call.grant = grantsAllowing(permission, held)[0] ?? null;
    if (!call.grant) throw new Refusal('forbidden');
  };

  /** @type {(permission: string) => (call: Call) => void} */
  const atAgency = (permission) => (call) => {
    const held = activeGrants(call.person.id).filter((g) => g.clientId === null);
    requireRole(call, permission, held);
  };

  /**
   * Finds the client by the agency of the session and the id together. A client of another agency,
   * one where the person has no role and one that does not exist leave by the same `throw`.
   * @param {Call} call
   * @param {boolean} [forAdmin] agency_admin sees the client and its grants, but nothing else inside
   * @returns {Grant[]} roles of the caller here
   */
  const findClient = (call, forAdmin = false) => {
    const held = activeGrants(call.person.id).filter(
      (g) =>
        g.clientId === call.path.clientId ||
        (forAdmin && g.clientId === null && g.role === 'agency_admin'),
    );
    const client = [...clients.values()].find(
      (c) => c.agencyId === call.person.agencyId && c.id === call.path.clientId && held.length > 0,
    );
    if (!client) throw new Refusal('not_found');
    call.client = client;
    return held;
  };

  /** @type {(permission: string, forAdmin?: boolean) => (call: Call) => void} */
  const atClient = (permission, forAdmin) => (call) => {
    requireRole(call, permission, findClient(call, forAdmin));
  };

  /** @type {(permission: string) => (call: Call) => void} */
  const atProject = (permission) => (call) => {
    const { projectId = '', clientId } = call.path;
    const held = findClient(call).filter((g) => covers(g, projectId));
    const known =
      projects.get(projectId)?.clientId === clientId ||
      // A project that moved to another client leaves its old operations behind for reading.
      [...operations.values()].some((o) => o.projectId === projectId && o.clientId === clientId);
    if (held.length === 0 || !known) throw new Refusal('not_found');
    requireRole(call, permission, held);
  };

  /**
   * @param {Call} call with the client already found
   * @param {string} permission
   * @param {readonly Grant[]} held
   * @param {{ id: string | undefined, projectId?: string | undefined }} where
   */
  const findOperation = (call, permission, held, where) => {
    const operation = [...operations.values()].find(
      (o) =>
        o.agencyId === call.person.agencyId &&
        o.clientId === call.client?.id &&
        o.id === where.id &&
        (!('projectId' in where) || o.projectId === where.projectId) &&
        held.some((g) => covers(g, o.projectId)),
    );
    if (!operation) throw new Refusal('not_found');
    call.operation = operation;
    requireRole(
      call,
      permission,
      held.filter((g) => covers(g, operation.projectId)),
    );
  };

  /** @type {(permission: string) => (call: Call) => void} */
  const atOperation = (permission) => (call) => {
    const { operationId: id, projectId } = call.path;
    findOperation(call, permission, findClient(call), { id, projectId });
  };

  /**
   * Checked when ordered (by role), when built and when downloaded.
   * @param {Export} e
   */
  const mayExport = (e) => {
    const projectId = e.operationId === null ? null : need(operations, e.operationId).projectId;
    const held = clientGrants(e.requestedBy, e.clientId, projectId);
    const permission = e.kind === 'audit' ? 'export.audit' : 'export.operation';
    return grantsAllowing(permission, held).length > 0;
  };

  /**
   * Only the person who ordered it finds it.
   * @param {Call} call
   */
  const findExport = (call) => {
    findClient(call);
    const found = [...orderedExports.values()].find(
      (e) =>
        e.agencyId === call.person.agencyId &&
        e.clientId === call.path.clientId &&
        e.id === call.path.exportId &&
        e.requestedBy === call.person.id,
    );
    if (!found) throw new Refusal('not_found');
    // The audit names the operation, so that a role for another project does not see the entry.
    if (found.operationId !== null) call.operation = need(operations, found.operationId);
    if (found.state === 'ready' && !(nowMs() < Date.parse(found.expiresAt ?? ''))) {
      found.state = 'expired';
      found.content = null;
    }
    return found;
  };

  /**
   * Entries about a project are shown only to a role that covers that project.
   * @param {string} personId
   * @param {string} clientId
   */
  const visibleAudit = (personId, clientId) => {
    const held = grantsAllowing('audit.read', clientGrants(personId, clientId));
    return (audits.get(clientId) ?? []).filter((e) =>
      held.some((g) => covers(g, e.projectId ?? null)),
    );
  };

  // --- answers ---------------------------------------------------------------------------------

  /**
   * @param {number} status
   * @param {unknown} [body]
   * @param {Record<string, string>} [headers]
   * @returns {Response}
   */
  const reply = (status, body, headers = {}) => ({
    status,
    headers: { 'Cache-Control': 'no-store', ...headers },
    body,
  });

  /** @param {number} revision */
  const etag = (revision) => `"${revision}"`;

  /**
   * One page. The cursor is signed and bound to the person and the address, so a cursor taken from
   * somebody else is refused.
   * @param {Call} call
   * @param {string} name
   * @param {readonly unknown[]} all only what this person may see
   */
  const page = (call, name, all) => {
    const limit = Number(call.query.limit ?? 50);
    const sign = (/** @type {number} */ offset) =>
      createHmac('sha256', 'simulated-cursor-key')
        .update(canonicalJson([call.person.id, name, call.path, offset]))
        .digest('base64url');
    let from = 0;
    if (call.query.cursor !== undefined) {
      const [, offset, mac] = /^(\d{1,9})-(.+)$/.exec(String(call.query.cursor)) ?? [];
      from = Number(offset);
      if (mac === undefined || mac !== sign(from)) throw new Refusal('invalid_input', ['cursor']);
    }
    const next = from + limit;
    return reply(200, {
      items: structuredClone(all.slice(from, next)),
      nextCursor: next < all.length ? `${next}-${sign(next)}` : null,
    });
  };

  /**
   * @param {string} code
   * @param {string} requestId
   * @param {string[]} [fields]
   */
  const problem = (code, requestId, fields = []) => {
    const status = STATUS_OF_CODE[code];
    if (!status) throw new Error(`Simulator: code without a status: ${code}`);
    return reply(status, {
      type: 'about:blank',
      title: TITLES_PL[status],
      status,
      code,
      requestId,
      ...(fields.length > 0 && { fields }),
    });
  };

  // --- changes ---------------------------------------------------------------------------------

  /** @param {Call} call */
  const byOf = (call) => ({
    personId: call.person.id,
    credentialId: call.credential.id,
    ...(call.grant && { role: call.grant.role }),
  });

  /**
   * @param {Call} call
   * @returns {Client}
   */
  const clientOf = (call) => {
    if (!call.client) throw new Error('Simulator: this route has no client');
    return call.client;
  };
  /**
   * @param {Call} call
   * @returns {Operation}
   */
  const operationOf = (call) => {
    if (!call.operation) throw new Error('Simulator: this route has no operation');
    return call.operation;
  };

  /**
   * Settings and people are changed by a person, not by a service key.
   * @param {Call} call
   */
  const requirePerson = (call) => {
    if (call.credential.kind === 'service_key') throw new Refusal('person_required');
  };

  /**
   * @param {Call} call
   * @param {Client} client
   */
  const requireFreshSignIn = (call, client) => {
    const age = nowMs() - Date.parse(call.credential.signedInAt ?? '');
    // Written so that a missing sign-in (NaN) is refused.
    if (!(age >= 0 && age <= client.reauthenticationMaxMs))
      throw new Refusal('reauthentication_required');
  };

  /**
   * An event that a person causes.
   * @param {Call} call
   * @param {HumanEvent} event
   * @param {EventInput} input
   * @param {string} [decision]
   */
  const change = (call, event, input, decision) => {
    const before = operationOf(call);
    if (!call.grant) throw new Error('Simulator: a change needs a role');
    // Typed by hand so that nobody confirms in the wrong window.
    if (call.body?.confirm !== undefined && call.body.confirm !== before.caseNumber)
      throw new Refusal('confirm_mismatch');
    const result = transition(
      before,
      event,
      contextFor(before, {
        kind: call.credential.kind === 'service_key' ? 'service' : 'person',
        personId: call.person.id,
        grantId: call.grant.id,
        credentialId: call.credential.id,
        signedInAt: call.credential.signedInAt,
      }),
      input,
    );
    if (!result.ok) throw new Refusal(result.code);
    save(before, result.operation, event, {
      requestId: call.requestId,
      by: byOf(call),
      ...(decision && { decision }),
    });
    if (event === 'start') queueJob(result.operation, call, call.grant);
    return reply(200, viewOperation(result.operation, call.person.id), {
      ETag: etag(result.operation.revision),
    });
  };

  /**
   * @param {Operation} operation
   * @param {Call} call
   * @param {Grant} grant
   */
  const queueJob = ({ agencyId, clientId, projectId, id: operationId }, call, grant) => {
    const id = newId();
    jobs.set(id, {
      id,
      agencyId,
      clientId,
      projectId,
      operationId,
      requestedBy: call.person.id,
      grantId: grant.id,
      credentialId: call.credential.id,
      state: 'queued',
      code: null,
    });
  };

  /**
   * @param {Project} project
   * @param {any} body
   */
  const planFrom = (project, body) => {
    const plan = buildPlan(project, body.mode);
    if (Object.keys(body.identityRefs).some((step) => !plan.steps.some((s) => s.id === step)))
      throw new Refusal('invalid_input', ['identityRefs']);
    return plan;
  };

  // --- routes ----------------------------------------------------------------------------------

  /**
   * @typedef {object} Route
   * @property {(call: Call) => void} locate answers 404 and 403
   * @property {(call: Call) => Response} run
   * @property {string} [audit] name of the action; `operation.*` writes its own accepted entry
   * @property {boolean} [idempotent] needs an Idempotency-Key
   * @property {(call: Call) => number} [revision] needs If-Match with this revision
   */

  /**
   * @param {HumanEvent} event
   * @param {string} permission
   * @param {(body: any) => EventInput} [read]
   * @returns {Route}
   */
  const changeRoute = (event, permission, read = () => ({})) => ({
    locate: atOperation(permission),
    // `reason` is the decision code of reject and close_unfinished.
    run: (call) => change(call, event, read(call.body), call.body?.reason),
    audit: `operation.${event}`,
    idempotent: true,
    revision: (call) => operationOf(call).revision,
  });

  /** @type {(body: any) => EventInput} */
  const permitInput = (body) => ({
    bindingHash: body.bindingHash,
    validForHours: body.validForHours,
  });

  /** @type {Readonly<Record<string, Route>>} */
  const routes = {
    getMe: {
      locate: () => {},
      run: ({ person, credential }) =>
        reply(200, {
          personId: person.id,
          credential: { kind: credential.kind, authenticatedAt: credential.signedInAt },
          grants: activeGrants(person.id).map(({ role, clientId }) => ({ role, clientId })),
        }),
    },

    getOverview: {
      locate: atAgency('overview.read'),
      run: (call) =>
        page(
          call,
          'getOverview',
          [...operations.values()]
            .filter((o) => o.agencyId === call.person.agencyId)
            .map((o) => overviewLine(o, need(clients, o.clientId).alias)),
        ),
    },

    deactivateMember: {
      locate: (call) => {
        atAgency('person.disable')(call);
        const target = people.get(call.path.personId ?? '');
        if (target?.agencyId !== call.person.agencyId || target.clientId !== null)
          throw new Refusal('not_found');
      },
      run: (call) => {
        requirePerson(call);
        const target = need(people, call.path.personId ?? '');
        if (target.id === call.person.id) throw new Refusal('forbidden');
        const held = activeGrants(target.id);
        if (held.some(isLastController)) throw new Refusal('last_controller');
        target.active = false;
        for (const c of credentials.values()) if (c.personId === target.id) c.status = 'revoked';
        for (const g of held) {
          endGrant(g);
          if (g.clientId !== null)
            record(g.clientId, {
              action: 'grant.revoke',
              requestId: call.requestId,
              by: byOf(call),
            });
        }
        return reply(204);
      },
      audit: 'member.deactivate',
      idempotent: true,
    },

    listClients: {
      locate: () => {},
      run: (call) => {
        const held = activeGrants(call.person.id);
        const all = held.some((g) => g.role === 'agency_admin');
        const visible = [...clients.values()].filter(
          (c) =>
            c.agencyId === call.person.agencyId && (all || held.some((g) => g.clientId === c.id)),
        );
        return page(call, 'listClients', visible.map(viewNamed));
      },
    },

    createClient: {
      locate: atAgency('client.create'),
      run: (call) => {
        requirePerson(call);
        const id = addClient(call.person.agencyId, call.body.alias, 'invited');
        // The client must be able to see later that the agency sent the invitation.
        record(id, { action: 'client.invite', requestId: call.requestId, by: byOf(call) });
        return reply(201, viewNamed(need(clients, id)), { Location: `/clients/${id}` });
      },
      audit: 'client.create',
      idempotent: true,
    },

    getClient: {
      locate: (call) => void findClient(call, true),
      run: (call) => reply(200, viewNamed(clientOf(call))),
    },

    listProjects: {
      locate: atClient('project.read'),
      run: (call) => {
        const held = clientGrants(call.person.id, clientOf(call).id);
        const visible = [...projects.values()].filter(
          (p) => p.clientId === clientOf(call).id && held.some((g) => covers(g, p.id)),
        );
        return page(call, 'listProjects', visible.map(viewNamed));
      },
    },

    createProject: {
      locate: atClient('project.create'),
      run: (call) => {
        requirePerson(call);
        const client = clientOf(call);
        if (client.status !== 'active') throw new Refusal('scope_changed');
        return reply(201, viewNamed(need(projects, addProject(client.id, call.body.alias))));
      },
      audit: 'project.create',
      idempotent: true,
    },

    listGrants: {
      locate: atClient('grant.read', true),
      run: (call) => {
        const here = [...grants.values()].filter(
          (g) => g.clientId === clientOf(call).id && isActive(g),
        );
        return page(call, 'listGrants', here.map(viewGrant));
      },
    },

    createGrant: {
      locate: (call) => {
        atClient(permissionForGrant(call.body.role), true)(call);
        const client = clientOf(call);
        const target = people.get(call.body.personId);
        // A person of another client of the same agency is as unknown as a wrong id.
        if (
          !target?.active ||
          target.agencyId !== client.agencyId ||
          (target.clientId !== null && target.clientId !== client.id)
        )
          throw new Refusal('not_found');
        for (const id of call.body.projectIds ?? [])
          if (projects.get(id)?.clientId !== client.id) throw new Refusal('not_found');
      },
      run: (call) => {
        requirePerson(call);
        const client = clientOf(call);
        /** @type {{ personId: string, role: Role, projectIds: string[] | null }} */
        const { personId, role, projectIds } = call.body;
        // Who appoints an approver can create a second person, so a key or an old session is not
        // enough; nor for a controller, who could appoint one next.
        if (permissionForGrant(role) === 'grant.decision') requireFreshSignIn(call, client);
        if (personId === call.person.id) throw new Refusal('self_grant');
        const same = clientGrants(personId, client.id).filter((g) => g.role === role);
        if (same.some((g) => projectIds === null || projectIds.some((p) => covers(g, p))))
          throw new Refusal('grant_exists');
        const id = addGrant({ clientId: client.id, personId, role, projectIds });
        // Now there is somebody who can check. It does not come back on when the role is revoked.
        if (role === 'approver' && client.solo.enabled) {
          switchSolo(client, false, 'approver_granted', null);
          record(client.id, { action: 'solo.disable', requestId: call.requestId });
        }
        return reply(201, viewGrant(need(grants, id)));
      },
      audit: 'grant.create',
      idempotent: true,
    },

    revokeGrant: {
      locate: (call) => {
        const held = findClient(call, true);
        // The role is checked before the id is looked up: 403 must not say that the grant exists.
        requireRole(call, 'grant.read', held);
        const grant = grants.get(call.path.grantId ?? '');
        if (!grant || grant.clientId !== call.path.clientId) throw new Refusal('not_found');
        requireRole(call, permissionForGrant(grant.role), held);
      },
      run: (call) => {
        requirePerson(call);
        const grant = need(grants, call.path.grantId ?? '');
        if (grant.revokedAt === null) {
          if (isLastController(grant)) throw new Refusal('last_controller');
          endGrant(grant);
        }
        return reply(204);
      },
      audit: 'grant.revoke',
    },

    getSoloMode: {
      locate: atClient('solo.read'),
      run: (call) => {
        const { solo } = clientOf(call);
        return reply(200, viewSolo(solo), { ETag: etag(solo.revision) });
      },
    },

    setSoloMode: {
      locate: atClient('solo.write'),
      run: (call) => {
        requirePerson(call);
        const client = clientOf(call);
        if (call.body.enabled) enableSolo(call, client);
        else if (client.solo.enabled) switchSolo(client, false, 'switched_off', call.person.id);
        return reply(200, viewSolo(client.solo), { ETag: etag(client.solo.revision) });
      },
      audit: 'solo.change',
      revision: (call) => clientOf(call).solo.revision,
    },

    listOperations: {
      locate: atProject('operation.read'),
      run: (call) => {
        const here = [...operations.values()].filter(
          (o) => o.clientId === clientOf(call).id && o.projectId === call.path.projectId,
        );
        return page(
          call,
          'listOperations',
          here.map((o) => ({
            id: o.id,
            caseNumber: o.caseNumber,
            state: o.state,
            approvalMode: o.approvalMode,
            planVersion: o.planVersion,
            nextDate: nextDate(o),
          })),
        );
      },
    },

    createOperation: {
      locate: atProject('operation.write'),
      run: (call) => {
        const client = clientOf(call);
        const project = need(projects, call.path.projectId ?? '');
        if (
          project.clientId !== client.id ||
          project.status !== 'active' ||
          client.status !== 'active'
        )
          throw new Refusal('scope_changed');
        const plan = planFrom(project, call.body);
        client.cases += 1;
        const operation = createOperation({
          id: newId(),
          agencyId: client.agencyId,
          clientId: client.id,
          projectId: project.id,
          caseNumber: `RODO-${String(client.cases).padStart(4, '0')}`,
          caseDeadline: call.body.caseDeadline,
          plan,
          policyVersion: client.policyVersion,
          identityRefs: call.body.identityRefs,
          authorId: call.person.id,
        });
        operations.set(operation.id, operation);
        histories.set(operation.id, [
          {
            at: now(),
            event: 'create',
            from: null,
            to: 'draft',
            revision: 1,
            actorRef: pseudonym('act', client.id, call.person.id),
          },
        ]);
        record(client.id, {
          action: 'operation.create',
          requestId: call.requestId,
          by: byOf(call),
          operation,
        });
        return reply(201, viewOperation(operation, call.person.id), {
          ETag: etag(1),
          Location: `/clients/${client.id}/projects/${project.id}/operations/${operation.id}`,
        });
      },
      audit: 'operation.create',
      idempotent: true,
    },

    getOperation: {
      locate: atOperation('operation.read'),
      run: (call) => {
        const operation = operationOf(call);
        const body = {
          ...viewOperation(operation, call.person.id),
          ...initiatorNameFor(operation, call),
        };
        return reply(200, body, { ETag: etag(operation.revision) });
      },
    },

    editPlan: {
      locate: atOperation('operation.write'),
      run: (call) =>
        change(call, 'edit_plan', {
          plan: planFrom(need(projects, operationOf(call).projectId), call.body),
          identityRefs: call.body.identityRefs,
          caseDeadline: call.body.caseDeadline,
        }),
      audit: 'operation.edit_plan',
      revision: (call) => operationOf(call).revision,
    },

    submitOperation: changeRoute('submit', 'operation.write'),
    approveOperation: changeRoute('approve', 'operation.decide', permitInput),
    rejectOperation: changeRoute('reject', 'operation.decide'),
    submitSolo: changeRoute('submit_solo', 'operation.write', (body) => ({
      warningVersion: body.acceptedWarningVersion,
    })),
    confirmSolo: changeRoute('confirm_solo', 'operation.write', permitInput),
    withdrawOperation: changeRoute('withdraw', 'operation.write'),
    cancelOperation: changeRoute('cancel', 'operation.write'),
    startOperation: changeRoute('start', 'operation.write'),
    closeUnfinished: changeRoute('close_unfinished', 'operation.close'),

    listAudit: {
      locate: atClient('audit.read'),
      run: (call) => page(call, 'listAudit', visibleAudit(call.person.id, clientOf(call).id)),
    },

    createExport: {
      locate: (call) => {
        const held = findClient(call);
        if (call.body.kind === 'audit') requireRole(call, 'export.audit', held);
        else findOperation(call, 'export.operation', held, { id: call.body.operationId });
      },
      run: (call) => {
        const { id: clientId, agencyId } = clientOf(call);
        const id = newId();
        orderedExports.set(id, {
          id,
          agencyId,
          clientId,
          kind: call.body.kind,
          operationId: call.body.operationId ?? null,
          from: call.body.from ?? null,
          to: call.body.to ?? null,
          requestedBy: call.person.id,
          state: 'queued',
          expiresAt: null,
          content: null,
        });
        return reply(202, viewExport(need(orderedExports, id)), {
          Location: `/clients/${clientId}/exports/${id}`,
        });
      },
      audit: 'export.create',
      idempotent: true,
    },

    getExport: {
      locate: (call) => void findExport(call),
      run: (call) => reply(200, viewExport(findExport(call))),
    },

    downloadExport: {
      locate: (call) => {
        if (!mayExport(findExport(call))) throw new Refusal('not_found');
        // A key of the same person may read the state, so 403 tells nothing new.
        if (call.credential.kind !== 'session') throw new Refusal('forbidden');
      },
      run: (call) => {
        const found = findExport(call);
        if (found.state !== 'ready' || found.content === null)
          throw new Refusal('export_not_available');
        // The contract sends a zip; here the content itself, which is what a test has to look at.
        return reply(200, structuredClone(found.content));
      },
      audit: 'export.download',
    },
  };

  /** @param {Role} role */
  const permissionForGrant = (role) =>
    role === 'approver' || role === 'client_controller' ? 'grant.decision' : 'grant.staff';

  /**
   * @param {Call} call
   * @param {Client} client
   */
  const enableSolo = (call, client) => {
    requireFreshSignIn(call, client);
    if (call.body.acceptedWarningVersion !== SOLO_WARNING_VERSION)
      throw new Refusal('warning_not_accepted');
    const approvers = holders(client.id, 'approver');
    if (
      holders(client.id, 'operator').some((o) => approvers.some((a) => a.personId !== o.personId))
    )
      throw new Refusal('second_person_available');
    client.solo.coolingOffHours = call.body.coolingOffHours;
    switchSolo(client, true, call.body.reason, call.person.id);
  };

  // --- one request -----------------------------------------------------------------------------

  /**
   * @param {string} name
   * @param {Route} route
   * @param {RequestInput} input
   */
  const checkForm = (name, route, { headers = {}, query = {}, body }) => {
    const wrong = wrongFields(BODIES[name], body);
    if (wrong) throw new Refusal('invalid_input', wrong);
    if (route.idempotent && !/^[A-Za-z0-9_-]{22,64}$/.test(headers['Idempotency-Key'] ?? ''))
      throw new Refusal('invalid_input', ['Idempotency-Key']);
    if (query.limit !== undefined && !integer(1, 100)(query.limit))
      throw new Refusal('invalid_input', ['limit']);
    if (!route.revision) return;
    const match = headers['If-Match'];
    if (match === undefined) throw new Refusal('precondition_required');
    if (!/^"[1-9][0-9]*"$/.test(match)) throw new Refusal('invalid_input', ['If-Match']);
  };

  /**
   * The reason of solo mode is part of the action, so that the chain of hashes covers it.
   * @param {Route} route
   * @param {Call} call
   */
  const actionOf = (route, call) => {
    if (route.audit !== 'solo.change') return route.audit ?? 'object.read';
    return call.body.enabled ? `solo.enable.${call.body.reason}` : 'solo.disable';
  };

  /**
   * @param {Route} route
   * @param {Call} call
   * @param {string} code
   */
  const auditRefusal = (route, call, code) => {
    const status = STATUS_OF_CODE[code];
    if (status === 400 || status === 428) return;
    const entry = {
      action: actionOf(route, call),
      requestId: call.requestId,
      code,
      by: byOf(call),
    };
    // 404: the caller's own agency learns of the attempt, without the id that was asked for. Nobody
    // else is told, because that alone would say that the object exists.
    if (status === 404) record(call.person.agencyId, entry);
    else
      record(call.client?.id ?? call.person.agencyId, {
        ...entry,
        ...(call.operation && { operation: call.operation }),
      });
  };

  /**
   * One request in the order of section 6.2: 401, 400/428, 404, 403, replay, 412, rules. It runs to
   * its end before the next one starts, as a serialised transaction would.
   * @param {string | null} token from `identity`; the only source of the agency and the person
   * @param {string} name `operationId` of openapi.yaml
   * @param {RequestInput} [input]
   * @returns {Response}
   */
  const request = (token, name, input = {}) => {
    const route = Object.hasOwn(routes, name) ? routes[name] : undefined;
    if (!route) throw new TypeError(`Simulator: the contract has no operation ${name}`);
    const requestId = newId();
    const credential = [...credentials.values()].find((c) => c.token === token);
    const person = credential && people.get(credential.personId);
    if (credential?.status !== 'active' || !person?.active)
      return problem('unauthenticated', requestId);

    /** @type {Call} */
    const call = {
      credential,
      person,
      path: { ...input.path },
      query: { ...input.query },
      body: structuredClone(input.body),
      requestId,
      grant: null,
      client: null,
      operation: null,
    };
    try {
      checkForm(name, route, input);
      route.locate(call);

      const replayKey = canonicalJson([
        person.agencyId,
        person.id,
        name,
        call.path,
        input.headers?.['Idempotency-Key'] ?? null,
      ]);
      const bodyHash = sha256Hex(canonicalJson(call.body ?? null));
      const earlier = route.idempotent ? replays.get(replayKey) : undefined;
      if (earlier && nowMs() < earlier.until) {
        if (earlier.bodyHash !== bodyHash) throw new Refusal('idempotency_key_reused');
        const { status, headers, body } = structuredClone(earlier.response);
        return { status, headers: { ...headers, 'Idempotency-Replayed': 'true' }, body };
      }

      if (route.revision && input.headers?.['If-Match'] !== etag(route.revision(call)))
        throw new Refusal('revision_mismatch');
      const response = route.run(call);
      if (route.audit && !route.audit.startsWith('operation.'))
        record(call.client?.id ?? person.agencyId, {
          action: actionOf(route, call),
          requestId,
          by: byOf(call),
          ...(call.operation && { operation: call.operation }),
        });
      // Only accepted changes are kept: a refusal changed nothing, so asking again is harmless.
      if (route.idempotent)
        replays.set(replayKey, {
          bodyHash,
          until: nowMs() + IDEMPOTENCY_TTL_MS,
          response: structuredClone(response),
        });
      return response;
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      auditRefusal(route, call, error.code);
      return problem(error.code, requestId, error.fields);
    }
  };

  // --- starting data ---------------------------------------------------------------------------

  /**
   * @param {string} agencyId
   * @param {string} alias
   * @param {ClientStatus} status
   */
  const addClient = (agencyId, alias, status) => {
    const id = newId();
    clients.set(id, {
      id,
      agencyId,
      alias,
      status,
      policyVersion: 'policy-1',
      maxApprovalMs: MAX_APPROVAL_MS,
      reauthenticationMaxMs: REAUTHENTICATION_MAX_MS,
      cases: 0,
      solo: {
        enabled: false,
        coolingOffHours: MIN_COOLING_OFF_MS / HOUR_MS,
        changedAt: null,
        revision: 1,
        history: [],
      },
    });
    return id;
  };

  /**
   * @param {string} clientId
   * @param {string} alias
   */
  const addProject = (clientId, alias) => {
    const id = newId();
    projects.set(id, {
      id,
      clientId: need(clients, clientId).id,
      alias,
      status: 'active',
      configHash: 'config-1',
      steps: [
        { id: 'postgres', kind: 'database', after: [], repeat: 'repeat_is_safe' },
        { id: 'mailchimp', kind: 'external', after: ['postgres'], repeat: 'reconcile_first' },
      ],
    });
    return id;
  };

  /** @param {{ personId: string, clientId: string | null, role: Role, projectIds?: string[] | null }} input */
  const addGrant = ({ personId, clientId, role, projectIds = null }) => {
    const id = newId();
    grants.set(id, {
      id,
      clientId,
      personId: need(people, personId).id,
      role,
      projectIds: projectIds === null ? null : [...projectIds],
      grantedAt: now(),
      revokedAt: null,
    });
    return id;
  };

  /**
   * @param {string} agencyId
   * @param {string | null} clientId
   * @param {string} [name] invented
   */
  const addPerson = (agencyId, clientId, name = `Osoba testowa ${people.size + 1}`) => {
    if (!agencies.has(agencyId)) throw new Error('Simulator: no such agency');
    const id = newId();
    people.set(id, { id, agencyId, clientId, name, active: true });
    return id;
  };

  /** Sets a scene. It skips the checks on purpose; tests of the rules must use `request`. */
  const fixtures = {
    agency: () => {
      const id = newId();
      agencies.add(id);
      return id;
    },
    /**
     * @param {string} agencyId
     * @param {string} [name]
     */
    member: (agencyId, name) => addPerson(agencyId, null, name),
    /**
     * @param {string} clientId
     * @param {string} [name]
     */
    clientPerson: (clientId, name) => addPerson(need(clients, clientId).agencyId, clientId, name),
    /**
     * @param {string} agencyId
     * @param {string} alias
     */
    client: (agencyId, alias) => addClient(agencyId, alias, 'active'),
    project: addProject,
    grant: addGrant,
    /**
     * Limits of one client. They can only be shortened.
     * @param {string} clientId
     * @param {{ maxApprovalMs?: number, reauthenticationMaxMs?: number }} limits
     */
    limits: (clientId, limits) => {
      const client = need(clients, clientId);
      const { maxApprovalMs, reauthenticationMaxMs } = { ...client, ...limits };
      if (
        !(maxApprovalMs > 0 && maxApprovalMs <= MAX_APPROVAL_MS) ||
        !(reauthenticationMaxMs > 0 && reauthenticationMaxMs <= REAUTHENTICATION_MAX_MS)
      )
        throw new RangeError('Simulator: a limit can only be shortened');
      client.maxApprovalMs = maxApprovalMs;
      client.reauthenticationMaxMs = reauthenticationMaxMs;
    },
  };

  // --- what a sign-in service would do ---------------------------------------------------------

  /**
   * @param {string} personId
   * @param {CredentialKind} kind
   */
  const addCredential = (personId, kind) => {
    const id = newId();
    // Not a secret: the simulator guards nothing real.
    const token = `simulated-${kind}-${id}`;
    const signedInAt = kind === 'session' ? now() : null;
    const owner = need(people, personId).id;
    credentials.set(id, { id, token, personId: owner, kind, signedInAt, status: 'active' });
    return token;
  };

  /** @param {string} token */
  const byToken = (token) => {
    const credential = [...credentials.values()].find((c) => c.token === token);
    if (!credential) throw new Error('Simulator: unknown token');
    return credential;
  };

  /** Every function that makes a credential returns its token, the first argument of `request`. */
  const identity = {
    /**
     * A new session; the sign-in is fresh from now on.
     * @param {string} personId
     */
    signIn: (personId) => addCredential(personId, 'session'),
    /**
     * A service key acts for a service account; `personId` is its owner.
     * @param {string} personId
     * @param {'personal_key' | 'service_key'} [kind]
     */
    issueKey: (personId, kind = 'personal_key') => addCredential(personId, kind),
    /**
     * The same session after the person proved again who they are.
     * @param {string} token
     */
    signInAgain: (token) => {
      const credential = byToken(token);
      if (credential.kind !== 'session' || credential.status !== 'active')
        throw new Error('Simulator: only an open session can be renewed');
      credential.signedInAt = now();
    },
    /**
     * An ordinary end of work. What was decided in this session stays valid.
     * @param {string} token
     */
    signOut: (token) => {
      const credential = byToken(token);
      if (credential.status === 'active') credential.status = 'ended';
    },
    /**
     * The credential is not trusted any more, e.g. it leaked. Nothing it signed counts from now on,
     * because nobody knows who held it.
     * @param {string} token
     */
    revoke: (token) => {
      const credential = byToken(token);
      credential.status = 'revoked';
      voidSignatures((s) => s.credentialId === credential.id);
      record(need(people, credential.personId).agencyId, {
        action: 'credential.revoke',
        requestId: newId(),
      });
    },
    /**
     * Somebody on the client's side accepts the invitation and becomes the first controller.
     * Without `personId` a new person of the client is created.
     * @param {string} clientId
     * @param {string} [personId]
     */
    acceptInvitation: (clientId, personId) => {
      const client = need(clients, clientId);
      if (client.status !== 'invited') throw new Error('Simulator: the invitation was used');
      if (personId !== undefined && need(people, personId).clientId !== clientId)
        throw new Error('Simulator: only a person of the client can accept');
      const id = personId ?? addPerson(client.agencyId, clientId);
      addGrant({ personId: id, clientId, role: 'client_controller' });
      client.status = 'active';
      record(clientId, { action: 'client.accept_invitation', requestId: newId() });
      return id;
    },
  };

  // --- changes outside a request ---------------------------------------------------------------

  const system = {
    /** Permits and waiting times that ran out. A real server runs this on a timer. */
    expireDue: () => {
      emit('approval_expired', (o) => {
        const until =
          o.approval?.expiresAt ?? o.soloConfirmation?.expiresAt ?? o.coolingOff?.confirmBy;
        return until !== undefined && !(nowMs() < Date.parse(until));
      });
    },
    /**
     * @param {string} clientId
     * @param {string} version
     */
    publishPolicy: (clientId, version) => {
      need(clients, clientId).policyVersion = version;
      emit('policy_changed', (o) => o.clientId === clientId && o.policyVersion !== version);
    },
    /**
     * Changes what the server builds the plan from. With `noticed: false` the server is not told, as
     * when a column appears in the client's database; the next check of the permit finds it.
     * @param {string} projectId
     * @param {{ configHash: string, steps?: PlanStep[] }} config
     * @param {{ noticed?: boolean }} [options]
     */
    configureProject: (projectId, { configHash, steps }, { noticed = true } = {}) => {
      const project = need(projects, projectId);
      const changed = { ...project, configHash, steps: structuredClone(steps ?? project.steps) };
      if (!isPlan(buildPlan(changed, 'delete')))
        throw new TypeError('Simulator: the steps do not make a valid plan');
      projects.set(projectId, changed);
      if (!noticed) return;
      emit(
        'config_changed',
        (o) =>
          o.projectId === projectId &&
          o.clientId === changed.clientId &&
          o.planHash !== planHash(buildPlan(changed, o.plan.mode)),
      );
    },
    /**
     * @param {string} clientId
     * @param {ClientStatus} status
     */
    setClientStatus: (clientId, status) => {
      need(clients, clientId).status = status;
      if (status !== 'active') emit('scope_changed', (o) => o.clientId === clientId);
    },
    /**
     * @param {string} projectId
     * @param {'active' | 'closed'} status
     */
    setProjectStatus: (projectId, status) => {
      need(projects, projectId).status = status;
      if (status !== 'active') emit('scope_changed', (o) => o.projectId === projectId);
    },
    /**
     * Moves a project to another client of the same agency. Its operations stay with the old one.
     * @param {string} projectId
     * @param {string} clientId
     */
    transferProject: (projectId, clientId) => {
      const project = need(projects, projectId);
      const target = need(clients, clientId);
      if (target.agencyId !== need(clients, project.clientId).agencyId)
        throw new Error('Simulator: a project cannot leave its agency');
      project.clientId = clientId;
      emit('scope_changed', (o) => o.projectId === projectId && o.clientId !== clientId);
    },
  };

  // --- worker ----------------------------------------------------------------------------------

  /**
   * The event for a code of `permitProblem`. Any other code only blocks the step.
   * @type {Readonly<Record<string, SystemEvent>>}
   */
  const EVENT_OF_PROBLEM = {
    approval_expired: 'approval_expired',
    scope_changed: 'scope_changed',
    policy_changed: 'policy_changed',
    binding_mismatch: 'config_changed',
    approver_revoked: 'approver_revoked',
    initiator_revoked: 'initiator_revoked',
    solo_disabled: 'solo_disabled',
  };

  /**
   * Everything is checked again before a step: the state, the permit, and the role and credential
   * of the person who started the job.
   * @param {Job} job
   * @returns {{ operation: Operation } | { code: string }}
   */
  const admit = (job) => {
    const operation = [...operations.values()].find(
      (o) =>
        o.agencyId === job.agencyId &&
        o.clientId === job.clientId &&
        o.projectId === job.projectId &&
        o.id === job.operationId,
    );
    // After a pause and a new start the older job must not go on beside the newer one.
    const latest = [...jobs.values()].filter((j) => j.operationId === job.operationId).at(-1);
    if (operation?.state !== 'running' || latest !== job)
      return { code: operation?.endedPermits.at(-1)?.reason ?? 'transition_refused' };
    const context = contextFor(operation);
    const code = permitProblem(operation, context);
    if (code) {
      const event = EVENT_OF_PROBLEM[code];
      if (event) systemChange(operation, event);
      else systemChange(operation, 'step_blocked', code);
      return { code };
    }
    if (
      !context.activeGrantIds.includes(job.grantId) ||
      context.revokedCredentialIds.includes(job.credentialId)
    ) {
      // The decision of the other person still holds, so somebody else may start again.
      systemChange(operation, 'step_blocked', 'requester_revoked');
      return { code: 'requester_revoked' };
    }
    if (operation.steps.some((s) => s.state === 'unknown')) {
      systemChange(operation, 'step_blocked', 'unknown');
      return { code: 'unknown' };
    }
    return { operation };
  };

  /**
   * Readers see the steps, so a change of one gives a new revision and ETag.
   * @param {Operation} operation
   * @param {string} step
   * @param {'pending' | 'succeeded' | 'failed_no_effect' | 'unknown'} state
   */
  const setStep = (operation, step, state) => {
    const steps = operation.steps.map((s) => (s.step === step ? { step, state } : s));
    const after = { ...operation, steps, revision: operation.revision + 1 };
    operations.set(after.id, after);
    return after;
  };

  const worker = {
    /**
     * Runs at most one step. `outcome` says how the simulated system answers; it proves nothing
     * about a real provider.
     * @param {string} jobId
     * @param {'succeeded' | 'failed_no_effect' | 'unknown'} [outcome]
     * @returns {{ ran: string | null, job: Job }} `ran` is the step that was sent, if any
     */
    runStep: (jobId, outcome = 'succeeded') => {
      const job = need(jobs, jobId);
      const end = (/** @type {string | null} */ ran) => ({ ran, job: structuredClone(job) });
      if (job.state !== 'queued' && job.state !== 'running') return end(null);

      const admitted = admit(job);
      if ('code' in admitted) {
        job.state = 'stopped';
        job.code = admitted.code;
        return end(null);
      }
      job.state = 'running';
      let { operation } = admitted;
      const pending = new Set(
        operation.steps.filter((s) => s.state !== 'succeeded').map((s) => s.step),
      );
      const next = orderSteps(operation.plan.steps)?.find((s) => pending.has(s.id));
      if (next) {
        // With an unknown outcome the effect may have happened, so it is listed.
        if (outcome !== 'failed_no_effect') {
          const { agencyId, clientId, projectId, operationId } = job;
          effects.push({ jobId, agencyId, clientId, projectId, operationId, step: next.id });
        }
        operation = setStep(operation, next.id, outcome);
        record(job.clientId, { action: `step.${outcome}`, requestId: jobId, operation });
        if (outcome !== 'succeeded') {
          systemChange(operation, 'step_blocked', outcome);
          job.state = 'stopped';
          job.code = outcome;
          return end(next.id);
        }
      }
      if (operation.steps.every((s) => s.state === 'succeeded')) {
        systemChange(operation, 'all_steps_done');
        job.state = 'done';
      }
      return end(next?.id ?? null);
    },

    /**
     * Runs a job until it is done or stopped.
     * @param {string} jobId
     */
    runJob: (jobId) => {
      let { job } = worker.runStep(jobId);
      while (job.state === 'running') ({ job } = worker.runStep(jobId));
      return job;
    },

    /**
     * What a read-only question to the provider said about a step with an unknown outcome: the data
     * is gone (`absent`) or still there (`present`).
     * @param {string} operationId
     * @param {string} step
     * @param {'absent' | 'present'} answer
     */
    settleStep: (operationId, step, answer) => {
      const operation = need(operations, operationId);
      const found = operation.steps.find((s) => s.step === step);
      if (operation.state !== 'paused' || found?.state !== 'unknown')
        throw new Error('Simulator: only an unknown step of a paused operation can be settled');
      setStep(operation, step, answer === 'absent' ? 'succeeded' : 'pending');
    },

    /**
     * Builds an ordered file, if the person may still have it. It reads only records of the client
     * named in the order.
     * @param {string} exportId
     */
    buildExport: (exportId) => {
      const e = need(orderedExports, exportId);
      if (e.state !== 'queued') return viewExport(e);
      if (!mayExport(e)) {
        cancelExport(e);
        return viewExport(e);
      }
      const { id: clientId, alias: clientAlias } = need(clients, e.clientId);
      const head = { simulation: true, clientId, clientAlias, builtAt: now() };
      if (e.kind === 'audit') {
        const entries = visibleAudit(e.requestedBy, clientId).filter(({ at }) => {
          const day = at.slice(0, 10);
          return day >= (e.from ?? '') && day <= (e.to ?? '');
        });
        e.content = { ...head, entries: structuredClone(entries) };
      } else {
        const operation = need(operations, e.operationId ?? '');
        if (operation.clientId !== clientId || operation.agencyId !== e.agencyId)
          throw new Error('Simulator: an export may hold one client only');
        e.content = { ...head, report: reportOf(operation) };
      }
      e.state = 'ready';
      e.expiresAt = new Date(nowMs() + EXPORT_TTL_MS).toISOString();
      return viewExport(e);
    },
  };

  /**
   * Who decided, in words for the customer. Only a decision about the plan and the submission that
   * the report shows counts, and one that was lost is not called valid. Solo mode is never
   * described as an approval.
   * @param {Operation} o
   */
  const describeDecision = (o) => {
    const ended = o.endedPermits.findLast(
      (p) => p.submission === o.submission && p.planVersion === o.planVersion,
    );
    const permit = o.approval ?? o.soloConfirmation ?? ended?.permit;
    const given = permit && ('approvedAt' in permit ? permit.approvedAt : permit.confirmedAt);
    // A finished operation used its permit; any other end took the permit away.
    const lost = ended && ended.permit === permit && ended.reason !== 'all_steps_done';
    // The timer may not have run yet. The limit itself is what counts, not when it was noticed.
    const isOver =
      permit &&
      (lost ? ended.reason === 'approval_expired' : !ended || ended.permit !== permit) &&
      !(nowMs() < Date.parse(permit.expiresAt));
    // Submitted again after a start: the first steps ran under a decision that is not this one.
    const earlier =
      o.startedAt && !(given && Date.parse(given) <= Date.parse(o.startedAt))
        ? ' Operację uruchomiono wcześniej na podstawie osobnej decyzji.'
        : '';
    const loss = isOver
      ? `${permit.expiresAt} (${ENDED_PL.approval_expired})`
      : lost
        ? `${ended.endedAt} (${ENDED_PL[ended.reason] ?? ended.reason})`
        : null;

    if (o.approvalMode === 'solo' || ended?.kind === 'solo_confirmation') {
      const unchecked = 'Planu nie sprawdziła druga osoba.';
      const submitted = o.submittedAt ? ` Operację zlecono ${o.submittedAt}` : '';
      if (loss)
        return `${SOLO_LABEL_PL}. Ponowne potwierdzenie z ${given} przestało obowiązywać ${loss}. ${unchecked}${earlier}`;
      return given
        ? `${SOLO_LABEL_PL}.${submitted} i ponownie potwierdziła ją ta sama osoba ${given}. ${unchecked}${earlier}`
        : `${SOLO_LABEL_PL}.${submitted}. Nie potwierdzono jej ponownie. ${unchecked}${earlier}`;
    }
    const last = need(histories, o.id).at(-1);
    if (last?.event === 'reject') return `Plan odrzuciła inna osoba ${last.at}.${earlier}`;
    if (loss)
      return `Plan nie ma ważnego zatwierdzenia. Decyzja z ${given} przestała obowiązywać ${loss}.${earlier}`;
    return given
      ? `Plan zatwierdziła inna osoba ${given}.${earlier}`
      : `Bieżąca wersja planu nie ma zatwierdzenia.${earlier}`;
  };

  /**
   * Has pseudonyms instead of people and no identity references.
   * @param {Operation} o
   */
  const reportOf = (o) => ({
    operationId: o.id,
    projectId: o.projectId,
    caseNumber: o.caseNumber,
    state: o.state,
    planVersion: o.planVersion,
    planHash: o.planHash,
    policyVersion: o.policyVersion,
    approvalMode: o.approvalMode,
    submission: o.submission,
    decision: describeDecision(o),
    permitsEnded: o.endedPermits.map(({ kind, planVersion, submission, endedAt, reason }) => ({
      kind,
      planVersion,
      submission,
      endedAt,
      reason,
    })),
    steps: structuredClone(o.steps),
    unfinishedSteps: o.steps.filter((s) => s.state !== 'succeeded').map((s) => s.step),
    history: structuredClone(need(histories, o.id)),
  });

  /** Copies for tests. They skip every check of rights, so a request must never use them. */
  const inspect = {
    /** @param {string} id */
    operation: (id) => structuredClone(need(operations, id)),
    /**
     * Oldest first.
     * @param {string} operationId
     */
    jobs: (operationId) =>
      structuredClone([...jobs.values()].filter((j) => j.operationId === operationId)),
    effects: () => structuredClone(effects),
    /**
     * The full chain, without the limits of `listAudit`.
     * @param {string} scope client or agency id
     */
    audit: (scope) => structuredClone(audits.get(scope) ?? []),
    /** @param {string} clientId */
    soloHistory: (clientId) => structuredClone(need(clients, clientId).solo.history),
  };

  return { request, fixtures, identity, system, worker, inspect };
}

/** @typedef {ReturnType<typeof createSimulator>} Simulator */

// --- scenario ----------------------------------------------------------------------------------

/**
 * A short story with invented companies, for `node tools/agency-simulator/simulator.mjs`.
 * @param {(line: string) => void} print
 */
export function runScenario(print) {
  const clock = createClock('2026-12-15T08:00:00.000Z');
  const sim = createSimulator({ now: clock.now });
  const say = (/** @type {string} */ text) => print(`[SYMULACJA] ${text}`);
  let keys = 0;
  const key = () => ({ 'Idempotency-Key': `scenario-key-${String(++keys).padStart(12, '0')}` });
  /**
   * @param {string} who
   * @param {Response} r
   */
  const show = (who, r) => {
    const detail = r.status < 400 ? `stan: ${r.body.state}` : `odmowa: ${r.body.code}`;
    say(`   ${who} -> ${r.status}, ${detail}`);
    return r.body;
  };

  const agency = sim.fixtures.agency();
  const shop = sim.fixtures.client(agency, 'Sklep Przykładowy');
  const studio = sim.fixtures.client(agency, 'Studio Przykładowe');
  const shopProject = sim.fixtures.project(shop, 'Sklep internetowy');
  const studioProject = sim.fixtures.project(studio, 'Strona');
  const anna = sim.fixtures.member(agency);
  const marek = sim.fixtures.member(agency);
  const ewa = sim.fixtures.clientPerson(shop);
  const piotr = sim.fixtures.clientPerson(shop);
  const olga = sim.fixtures.clientPerson(studio);
  sim.fixtures.grant({ personId: marek, clientId: null, role: 'agency_admin' });
  sim.fixtures.grant({ personId: anna, clientId: shop, role: 'operator' });
  sim.fixtures.grant({ personId: anna, clientId: shop, role: 'approver' });
  sim.fixtures.grant({ personId: piotr, clientId: shop, role: 'client_controller' });
  sim.fixtures.grant({ personId: olga, clientId: studio, role: 'client_controller' });
  sim.fixtures.grant({ personId: olga, clientId: studio, role: 'operator' });
  const ewaGrant = sim.fixtures.grant({ personId: ewa, clientId: shop, role: 'approver' });

  const annaSession = sim.identity.signIn(anna);
  const ewaSession = sim.identity.signIn(ewa);
  const piotrSession = sim.identity.signIn(piotr);
  const olgaSession = sim.identity.signIn(olga);

  /**
   * @param {string} token
   * @param {string} clientId
   * @param {string} projectId
   */
  const draft = (token, clientId, projectId) =>
    sim.request(token, 'createOperation', {
      path: { clientId, projectId },
      headers: key(),
      body: {
        mode: 'delete',
        identityRefs: { postgres: 'synthetic-reference-0001' },
        caseDeadline: '2027-01-10',
      },
    }).body;
  /**
   * @param {string} token
   * @param {string} name
   * @param {any} o the operation as this person saw it
   * @param {unknown} [body]
   */
  const act = (token, name, o, body) =>
    sim.request(token, name, {
      path: { clientId: o.clientId, projectId: o.projectId, operationId: o.id },
      headers: { ...key(), 'If-Match': `"${o.revision}"` },
      body,
    });
  /** @param {any} o */
  const permit = (o) => ({
    confirm: o.caseNumber,
    bindingHash: o.bindingHash,
    validForHours: 24,
  });
  /** @param {any} o */
  const runAll = (o) => {
    const before = sim.inspect.effects().length;
    const { state, code } = sim.worker.runJob(sim.inspect.jobs(o.id).at(-1)?.id ?? '');
    const steps = sim.inspect.effects().length - before;
    say(`   zadanie: ${state}${code ? ` (${code})` : ''}, wykonane kroki: ${steps}`);
    say(`   stan operacji: ${sim.inspect.operation(o.id).state}`);
  };

  say('Firmy i osoby są zmyślone. Nic nie jest usuwane i nic nie wychodzi do sieci.');

  say('1. Anna z agencji przygotowuje plan dla klienta „Sklep Przykładowy” i wysyła go.');
  let op = draft(annaSession, shop, shopProject);
  op = show('Anna wysyła', act(annaSession, 'submitOperation', op));

  say('2. Anna ma też rolę osoby zatwierdzającej i drugie logowanie. To nadal ta sama osoba.');
  show('Anna zatwierdza', act(sim.identity.signIn(anna), 'approveOperation', op, permit(op)));

  say('3. Plan zatwierdza Ewa, osoba po stronie klienta. W drugiej karcie ma jeszcze stary widok.');
  const seen = op;
  op = show('Ewa zatwierdza', act(ewaSession, 'approveOperation', seen, permit(seen)));
  show('Ewa odrzuca', act(ewaSession, 'rejectOperation', seen, { reason: 'not_needed' }));

  say('4. Anna uruchamia operację. Przed każdym krokiem zgoda jest sprawdzana ponownie.');
  op = show('Anna uruchamia', act(annaSession, 'startOperation', op));
  runAll(op);

  say('5. Druga operacja jest zatwierdzona i czeka w kolejce, a Ewa traci rolę.');
  op = draft(annaSession, shop, shopProject);
  op = act(annaSession, 'submitOperation', op).body;
  op = act(ewaSession, 'approveOperation', op, permit(op)).body;
  op = show('Anna uruchamia', act(annaSession, 'startOperation', op));
  const revoked = sim.request(piotrSession, 'revokeGrant', {
    path: { clientId: shop, grantId: ewaGrant },
  });
  say(`   Piotr, po stronie klienta, odbiera Ewie rolę -> ${revoked.status}`);
  runAll(op);

  say('6. Anna pyta o operację innego klienta, a potem o taką, której nie ma.');
  const foreign = draft(olgaSession, studio, studioProject);
  show('cudza', act(annaSession, 'getOperation', foreign));
  show('nieistniejąca', act(annaSession, 'getOperation', { ...foreign, id: agency }));

  say(`7. ${SOLO_LABEL_PL}. Olga prowadzi firmę sama i włącza ten tryb u siebie.`);
  const solo = sim.request(olgaSession, 'setSoloMode', {
    path: { clientId: studio },
    headers: { 'If-Match': '"1"' },
    body: {
      enabled: true,
      coolingOffHours: 24,
      acceptedWarningVersion: SOLO_WARNING_VERSION,
      reason: 'one_person_company',
    },
  });
  say(`   Olga włącza -> ${solo.status}, zapisany powód: one_person_company`);
  op = show(
    'Olga zleca',
    act(olgaSession, 'submitSolo', foreign, { acceptedWarningVersion: SOLO_WARNING_VERSION }),
  );
  show('Olga potwierdza od razu', act(olgaSession, 'confirmSolo', op, permit(op)));
  clock.advance(24 * HOUR_MS);
  say('   Mijają 24 godziny. Olga loguje się ponownie i jeszcze raz czyta plan.');
  sim.identity.signInAgain(olgaSession);
  op = show('Olga ponownie potwierdza', act(olgaSession, 'confirmSolo', op, permit(op)));
  op = show('Olga uruchamia', act(olgaSession, 'startOperation', op));
  runAll(op);
  const ordered = sim.request(olgaSession, 'createExport', {
    path: { clientId: studio },
    headers: key(),
    body: { kind: 'operation_report', operationId: op.id },
  }).body;
  sim.worker.buildExport(ordered.id);
  const file = sim.request(olgaSession, 'downloadExport', {
    path: { clientId: studio, exportId: ordered.id },
  }).body;
  say(`   raport: ${file.report.decision}`);

  say('8. Marek, administrator agencji, widzi tylko cztery pola każdej sprawy.');
  for (const row of sim.request(sim.identity.signIn(marek), 'getOverview').body.items)
    say(
      `   ${row.clientAlias} | ${row.caseNumber} | ${OVERVIEW_LABELS_PL[row.state]} | ${row.nextDate ?? 'brak terminu'}`,
    );

  const intact = [shop, studio].every((id) => isAuditIntact(sim.inspect.audit(id)));
  say(`Dzienniki obu klientów są ${intact ? 'spójne' : 'USZKODZONE'}.`);
  say('Koniec. To sprawdza reguły, a nie działanie konsoli ani żadnego dostawcy.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  runScenario((line) => void process.stdout.write(`${line}\n`));
