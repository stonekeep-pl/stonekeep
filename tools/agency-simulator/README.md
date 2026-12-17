# Agency simulator

An in-memory reference for the agency contract: [access-model.md](../../docs/stonekeep/agency/access-model.md) and [openapi.yaml](../../docs/stonekeep/agency/openapi.yaml). It lets tests check the rules: who may approve, what voids an approval, what another client can see.

It is not a console and not part of any npm package. It has no server, network, database or files, deletes nothing and uses invented data only. A passing test here says that the rules fit together. It says nothing about the commercial console or a real provider.

```bash
node tools/agency-simulator/simulator.mjs   # a short story in Polish, every line marked SYMULACJA
```

## Files

- `model.mjs`: pure functions. `transition(operation, event, context, input)` applies one event, `permitProblem(operation, context)` says why a permit does not hold now, `bindingHash` and `planHash` are what a decision is bound to. `context.now` is the only time they know.
- `simulator.mjs`: people, credentials, roles, clients, projects, operations, jobs, exports and audit, with the checks of the contract around the model.

## Use in a test

```js
import { createClock, createSimulator } from './simulator.mjs';

const clock = createClock('2026-12-15T08:00:00.000Z');
const sim = createSimulator({ now: clock.now }); // ids are the same in every run

const agency = sim.fixtures.agency();
const clientId = sim.fixtures.client(agency, 'Sklep Przykładowy');
const projectId = sim.fixtures.project(clientId, 'Sklep internetowy');
const anna = sim.fixtures.member(agency);
sim.fixtures.grant({ personId: anna, clientId, role: 'operator' });

const { status, headers, body } = sim.request(sim.identity.signIn(anna), 'createOperation', {
  path: { clientId, projectId },
  headers: { 'Idempotency-Key': 'a-key-with-22-or-more-chars' },
  body: { mode: 'delete', identityRefs: {}, caseDeadline: null },
});
```

`request(token, operationId, { path, query, headers, body })` takes every `operationId` of `openapi.yaml`. The token is the only source of the agency and the person. Changes of an operation also need `If-Match` with the `ETag` that the person saw.

| Part       | What it does                                                                                                              |
| ---------- | ------------------------------------------------------------------------------------------------------------------------- |
| `fixtures` | Starting data. Skips the checks on purpose                                                                                |
| `identity` | `signIn`, `issueKey`, `signInAgain`, `signOut`, `revoke`, `acceptInvitation`                                              |
| `system`   | `expireDue`, `publishPolicy`, `configureProject`, `setClientStatus`, `setProjectStatus`, `transferProject`                |
| `worker`   | `runStep(jobId, outcome)`, `runJob`, `settleStep`, `buildExport`. Everything is checked again before each step            |
| `inspect`  | Copies for assertions: `operation`, `jobs`, `effects`, `audit`, `soloHistory`. `effects()` lists the steps that were sent |

Expired permits are refused at once. Their state changes only when the test calls `system.expireDue()`, the timer of a real server.

Requests run one after another, so "at the same time" means two requests with the same `If-Match`: the first wins, the second gets 412.

## Details worth knowing

- `setSoloMode` requires `reason` (`one_person_company` or `no_authorized_second_person`) when switching on. It is written to the audit as `solo.enable.<reason>`.
- A job stops with `requester_revoked` when the person who started it loses the role or the credential. The approval stays, so somebody else may start again. The history keeps it as `stopCode`.
- `system.configureProject` voids permits of operations whose plan would now be different (`config_changed`). With `{ noticed: false }` the server is not told, and `start` or the worker finds it.
- Answers about an operation name people only by pseudonym; `viewerRef` is the caller's own. `inspect.operation` has the real `personId`.
- `initiatorName` is only in `getOperation`, only for an approver who may decide, only while the operation waits. Names are invented: `fixtures.member(agency, 'Anna Przykładowa')`.
- A step that changed state gives a new `ETag`, so read the operation again after `worker.runStep`.
- A report describes the decision about the current plan version and submission. One that was lost is called lost, with the reason.
- `identity.signOut` leaves decisions valid; `identity.revoke` voids what the credential signed.

## What it does not show

- Real concurrency: no transactions, no lease, never `idempotency_in_progress`.
- `rate_limited`, response times, cookies, signatures of real tokens. Simulated tokens, ids and pseudonyms are predictable.
- Row counts (`impact` is always null) and the zip file: `downloadExport` returns the content as an object.
- That two accounts are two different people.
