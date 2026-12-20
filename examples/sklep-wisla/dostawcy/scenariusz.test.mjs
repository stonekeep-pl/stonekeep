// The scenario from the built CLI, and each documented failure of the stand-ins with the built connectors.
// Run: node --test examples/sklep-wisla/dostawcy/scenariusz.test.mjs   (needs pnpm install && pnpm build first)
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, beforeEach, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { createSaasConnectors, describeError } from '../../../packages/connectors/dist/index.js';
import { STUB_ENV, startStubs } from './atrapy.mjs';

const SCENARIUSZ = fileURLToPath(new URL('./scenariusz.mjs', import.meta.url));
const ANNA = 'teodozja.krzemieniecka@example.test';

describe('scenariusz.mjs', () => {
  const dir = mkdtempSync(join(tmpdir(), 'wisla-dostawcy-test-'));
  after(() => rmSync(dir, { recursive: true, force: true }));

  it('one command takes the case from a wrong key to the last confirmation', async () => {
    const out = join(dir, 'wynik');
    const { stdout } = await promisify(execFile)(process.execPath, [SCENARIUSZ, '--out', out]);
    assert.match(stdout, /Drugi klient sklepu: bez zmian/);
    const wynik = JSON.parse(readFileSync(join(out, 'wynik.json'), 'utf8'));
    assert.deepEqual(
      wynik.kroki.map((k) => k.kod),
      [2, 3, 5, 4, 3, 3, 0, 4, 4, 0],
    );
    const files = ['wynik.json', 'raport-1.json', 'raport-3.json', 'decyzje.yaml'];
    const text = files.map((f) => readFileSync(join(out, f), 'utf8')).join();
    assert.doesNotMatch(text, /example\.test|Teodozja|Wiktoria|not-real/);
  });

  it('does not write into a folder that holds something', async () => {
    const error = await promisify(execFile)(process.execPath, [
      SCENARIUSZ,
      '--out',
      join(dir, 'wynik'),
    ]).catch((e) => e);
    assert.equal(error.code, 1);
    assert.match(error.stderr, /nie jest pusty/);
    assert.equal(existsSync(join(dir, 'wynik', 'raport-2.json')), true);
  });
});

describe('each failure of a service', () => {
  let stubs;
  const http = { retry: { maxAttempts: 2, baseDelayMs: 1 }, timeoutMs: 5000 };
  const connect = async (type, env = STUB_ENV) => {
    const entry = {
      getresponse: {
        type,
        apiKey: 'env:GETRESPONSE_API_KEY',
        campaignIds: ['NEWS'],
        identity: { email: { column: 'email' } },
        apiBase: stubs.getresponseUrl,
      },
      fakturownia: {
        type,
        apiToken: 'env:FAKTUROWNIA_API_TOKEN',
        domain: 'sklep-wisla',
        identity: { externalId: { column: 'id' } },
        apiBase: stubs.fakturowniaUrl,
      },
    }[type];
    return (await createSaasConnectors([entry], env, { http }))[0];
  };
  const KTO = {
    getresponse: { email: ANNA, contactIds: 'kA1' },
    fakturownia: { externalId: '1', email: ANNA },
  };
  const zmiana = {
    getresponse: { method: 'DELETE', path: /kA1/ },
    fakturownia: { method: 'PUT', path: /501/ },
  };
  const erase = async (type) => (await connect(type)).erase(KTO[type], 'delete', { dryRun: false });
  before(async () => {
    stubs = await startStubs();
  });
  after(() => stubs.stop());
  // A refusal that is not repeated leaves the rest of its prepared answers behind.
  beforeEach(() => (stubs.faults.length = 0));

  for (const type of ['getresponse', 'fakturownia']) {
    it(`${type}: 401 fails the check of the key`, async () => {
      const bad = { GETRESPONSE_API_KEY: 'x', FAKTUROWNIA_API_TOKEN: 'x' };
      const error = await (await connect(type, bad)).verifyCredentials().catch(describeError);
      assert.equal(error.status, 401);
    });

    for (const [how, expected] of [
      [409, { status: 409, outcome: 'not_done' }],
      [429, { status: 429, outcome: 'not_done' }],
      [503, { status: 503, outcome: 'unknown' }],
    ])
      it(`${type}: a change refused with ${how} is not claimed and changes nothing`, async () => {
        const state = JSON.stringify([stubs.contacts, stubs.cards]);
        stubs.faults.push({ service: type, ...zmiana[type], times: 2, how });
        const error = await erase(type).catch(describeError);
        assert.deepEqual({ status: error.status, outcome: error.outcome }, expected);
        assert.equal(JSON.stringify([stubs.contacts, stubs.cards]), state);
      });

    it(`${type}: broken JSON stops before any change`, async () => {
      const writes = stubs.writes().length;
      stubs.faults.push({ service: type, method: 'GET', path: /./, times: 1, how: 'broken' });
      const error = await erase(type).catch(describeError);
      assert.equal(error.code, 'answer_not_understood');
      assert.equal(stubs.writes().length, writes);
    });

    it(`${type}: every answer lost after the change: unknown, and the next run repeats nothing`, async () => {
      stubs.faults.push({ service: type, ...zmiana[type], times: 2, how: 'silent_after_change' });
      const error = await erase(type).catch(describeError);
      assert.equal(error.outcome, 'unknown');
      const writes = stubs.writes().length;
      const again = await erase(type);
      assert.equal(stubs.writes().length, writes);
      assert.ok(again.coverage.every((c) => c.state !== 'executed'));
      assert.equal(
        stubs.contacts.some((c) => c.contactId === 'kB1'),
        true,
      );
      assert.equal(stubs.cards.find((c) => c.id === 502).email !== '', true);
      assert.equal(stubs.invoices.length, 3);
    });
  }

  it('listens on 127.0.0.1 only', () => {
    for (const url of [stubs.getresponseUrl, stubs.fakturowniaUrl])
      assert.equal(new URL(url).hostname, '127.0.0.1');
  });
});
