/**
 * The plugin contract for the services that are described by data, twice each: as the program ships
 * them (erasing refused, so no write may ever leave), and with the write path opened for the stand-in.
 */
import { definedPlugin } from '../src/defined/index.js';
import {
  LEAK_MARKER,
  describePluginContract,
  type ContractFake,
  type Evidence,
} from './contract.js';
import { CASES, definitionOf, entryOf, type Case } from './defined-cases.js';
import { ALICE, person } from './defined-fakes.js';

const fakeOf = (c: Case, people?: ReturnType<typeof person>[]): ContractFake => {
  const s = c.make();
  if (people) s.people = people;
  const d = definitionOf(c.id);
  return {
    handlers: s.handlers(),
    snapshot: () => s.snapshot(),
    held: () => ({ [d.record.resource]: s.ids() }),
  };
};

for (const c of CASES)
  for (const erase of ['refused', 'stand_in'] as const) {
    const d = definitionOf(c.id);
    const res = d.record.resource;
    const one = d.record.find.result === 'one';
    const search: Evidence = { request: { method: 'GET', path: c.search } };
    const writes = erase === 'stand_in';
    describePluginContract({
      plugin: definedPlugin(d, { origin: 'builtin', erase }),
      entry: entryOf(c),
      env: c.env,
      identity: { email: ALICE, name: 'Alice Liddell' },
      fake: () => fakeOf(c),
      writes: writes ? 'erase' : 'none',
      evidence: {
        [`${res}.search`]: search,
        [`${res}.export`]: { copy: res },
        [`${res}.erase`]: { request: c.write },
        ...(writes && d.record.erase?.readBack === true
          ? { [`${res}.confirm`]: { step: { action: /^confirm$/, resource: res } } }
          : {}),
        ...(writes
          ? {}
          : { [`${res}.manual`]: { coverage: { state: 'manual_required', resource: res } } }),
        [`other_${res}.search`]: search,
        ...Object.fromEntries(
          d.staying.map((s) => [
            `${s.resource}.manual`,
            { coverage: { state: 'unknown', resource: s.resource } },
          ]),
        ),
      },
      sharedEvidence: {
        [[`${res}.search`, `other_${res}.search`].sort().join('|')]:
          'one search brings every record with the address; which of them is hers is decided afterwards',
      },
      // Nobody knows how these services compare letters, so "not found" is no "not there".
      absent: { identity: { email: 'nobody@wonderland-mail.net' }, expect: 'not_executed' },
      ...(one
        ? {}
        : {
            ambiguous: {
              identity: { email: ALICE },
              fake: () => fakeOf(c, [person('101'), person('103', ALICE, 'Henry', 'Liddell')]),
            },
          }),
      ...(one || !writes
        ? {}
        : {
            partial: {
              identity: { email: ALICE, name: 'Alice Liddell', recordIds: 'wszystkie' },
              fake: () => fakeOf(c, [person('101'), person('103')]),
            },
          }),
      ...(c.samePage === undefined
        ? {}
        : {
            incomplete: [
              {
                name: 'search',
                rules: [
                  {
                    match: (r) => r.method === 'GET' && c.search.test(r.path),
                    respond: { status: 200, body: c.samePage() },
                  },
                ],
              },
            ],
          }),
      notFound: {
        wrongPath: {
          rules: [
            {
              match: (r) => r.method === 'GET',
              respond: { status: 404, body: { message: LEAK_MARKER } },
            },
          ],
        },
        // The search of some of these services documents a 404 without a body: it must still prove nothing.
        undocumented: {
          rules: [{ match: (r) => r.method === 'GET', respond: { status: 404, raw: '' } }],
        },
      },
      notApplicable: {
        ...(one
          ? {
              'ambiguity.several_matches':
                'the search by the address answers with one record or with none; the service keeps an address once',
              'pagination.incomplete': 'the search answers with one record, there is no list',
              ...(writes
                ? {
                    'write_lost.partial':
                      'one address leads to at most one record, so to one write',
                  }
                : {}),
            }
          : {}),
      },
    });
  }
