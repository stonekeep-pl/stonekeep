/** The copy of a person's data from the services: whose records get in, and what is said about the rest. */
import { describe, expect, it } from 'vitest';
import {
  copyFromProviders,
  isWholeCopy,
  createDefaultRegistry,
  type ProviderCopy,
  type SaasConnector,
  type SubjectIdentity,
} from '../src/index.js';

const asked: SubjectIdentity[] = [];
function connector(
  name: string,
  answer?: () => ProviderCopy | Error,
  identityColumns: Record<string, string> = { email: 'email' },
): SaasConnector {
  return {
    name,
    type: name,
    identityColumns,
    verifyCredentials: () => Promise.resolve(),
    erase: () => Promise.reject(new Error('a copy must never erase')),
    ...(answer
      ? {
          export: (identity) => {
            asked.push(identity);
            const a = answer();
            return a instanceof Error ? Promise.reject(a) : Promise.resolve(a);
          },
        }
      : {}),
  };
}
const found =
  (n: number, undecided = 0) =>
  (): ProviderCopy => ({
    records: Array.from({ length: n }, (_, i) => ({ resource: 'contact', data: i })),
    undecided,
    missingPl: ['historia'],
  });
const database = (row: Record<string, string | null> | null, shared: string[] = []) => ({
  lookupSubject: () => Promise.resolve(row),
  sharedWithOthers: () => Promise.resolve(shared),
});
const stateOf = async (c: SaasConnector, db = database({ email: 'a@x.pl' }), over = {}) => {
  asked.length = 0;
  const [r] = await copyFromProviders({ database: db, saas: [c], subject: '1', ...over });
  return r;
};

describe('copyFromProviders', () => {
  it.each([
    ['copied', connector('a', found(2))],
    ['nothing_found', connector('a', found(0))],
    ['several_records', connector('a', found(0, 2))],
    ['by_hand', connector('a')],
    ['failed', connector('a', () => new Error('text of the provider a@x.pl'))],
  ])('%s', async (state, c) => {
    const r = await stateOf(c);
    expect(r?.state).toBe(state);
    expect(JSON.stringify(r?.error ?? {})).not.toContain('a@x.pl');
  });

  it('only a service read in full and without a gap gives a whole copy', async () => {
    const answer = (records: number, missingPl: string[]) => () => ({
      records: found(records)().records,
      undecided: 0,
      missingPl,
    });
    const whole = async (c: SaasConnector) => {
      const r = await stateOf(c);
      return r !== undefined && isWholeCopy(r);
    };
    expect(await whole(connector('a', answer(1, [])))).toBe(true);
    expect(await whole(connector('a', answer(0, [])))).toBe(true);
    expect(await whole(connector('a', answer(1, ['pliki PDF'])))).toBe(false);
    expect(await whole(connector('a', found(0, 2)))).toBe(false);
    expect(await whole(connector('a', () => new Error('x')))).toBe(false);
    expect(await whole(connector('a'))).toBe(false);
  });

  it('does not ask without an identifier, or for a placeholder of an anonymised row', async () => {
    const c = connector('a', found(1));
    expect((await stateOf(c, database(null)))?.state).toBe('missing_identifier');
    expect((await stateOf(c, database({ email: 'anon_12ab@anonymized.invalid' })))?.state).toBe(
      'missing_identifier',
    );
    expect(asked).toEqual([]);
  });

  it('does not ask when another person has the same identifier', async () => {
    const r = await stateOf(connector('a', found(1)), database({ email: 'a@x.pl' }, ['email']));
    expect(r).toMatchObject({ state: 'shared_identifier', records: [] });
    expect(asked).toEqual([]);
  });

  it('an id a person named goes to its own connector', async () => {
    await stateOf(connector('a', found(1)), undefined, {
      identityOverrides: { a: { contactIds: 'k1' }, b: { contactIds: 'k2' } },
    });
    expect(asked).toEqual([{ email: 'a@x.pl', contactIds: 'k1' }]);
  });
});

describe('manual steps of the built-in connectors', () => {
  it('every step a person has to do comes with an instruction', () => {
    const manual = createDefaultRegistry()
      .listCapabilities()
      .flatMap(({ type, capabilities }) =>
        (capabilities?.resources ?? []).flatMap((r) =>
          r.operations.manual?.implemented
            ? [{ step: `${type}:${r.resource}`, steps: r.operations.manual.stepsPl?.length ?? 0 }]
            : [],
        ),
      );
    expect(manual.map((m) => m.step)).toContain('przelewy24:transaction');
    expect(manual.filter((m) => m.steps === 0)).toEqual([]);
  });
});

it('with stored answers the server is asked who it is before a mark is made', async () => {
  // Like the engine: its key depends on the server, so a mark before `identify` would fit nowhere.
  let place = '';
  const order: string[] = [];
  const db = {
    ...database({ email: 'a@x.pl' }),
    identify: () => {
      order.push('identify');
      place = 'server';
      return Promise.resolve();
    },
    finishCode: () => {
      if (place === '') throw new Error('identify() has to come before finishCode()');
      order.push('mark');
      return '0'.repeat(32);
    },
  };
  const marks = { person: '1'.repeat(32), record: '2'.repeat(32), key: '0'.repeat(32) };
  const known = [{ connector: 'mail', system: 'mail', answer: 'other' as const, ...marks }];
  const [r] = await copyFromProviders({
    ...{ database: db, saas: [connector('mail', found(1))], subject: '1', known },
  });
  expect(r?.error).toBeUndefined();
  expect(r?.state).toBe('copied');
  expect(order[0]).toBe('identify');
  expect(order).toContain('mark');
});
