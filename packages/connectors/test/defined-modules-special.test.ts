/** What is special to the services that came after the first five. */
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { idosellCase } from './defined-cases/idosell.js';
import { inpostCase } from './defined-cases/inpost.js';
import { livespaceCase } from './defined-cases/livespace.js';
import { smsapiCase } from './defined-cases/smsapi.js';
import { usercomCase } from './defined-cases/usercom.js';
import { definitionOf } from './defined-cases.js';
import { ALICE, person } from './defined-fakes.js';
import { connect, of, run, server, useServer, writes } from './defined-suite.js';

useServer();

describe('smsapi: found by the phone number', () => {
  it.each(['+48 600 100 200', '0048600100200', '600-100-200', '48 600 100 200'])(
    'the number written as %s is the same number, and goes out as digits with the country',
    async (phone) => {
      const asked: string[] = [];
      const fake = smsapiCase.make();
      const { c } = await connect(smsapiCase, fake);
      server.use(
        http.get(`${fake.host}/contacts`, ({ request }) => {
          asked.push(new URL(request.url).searchParams.get('phone_number') ?? '');
        }),
      );
      const copy = await c.export?.({ phone, name: 'Alice Liddell' });
      expect(copy?.records).toHaveLength(1);
      expect(new Set(asked)).toEqual(new Set(['48600100200']));
    },
  );

  it('the number alone never decides: without a name it is a question for a person', async () => {
    const { c, seen } = await connect(smsapiCase, smsapiCase.make(), { erase: 'stand_in' });
    const blocks = await c.precheck?.({ phone: '+48 600 100 200' });
    expect(blocks).toHaveLength(1);
    expect(blocks?.[0]?.messagePl).toContain('numerem telefonu');
    expect(blocks?.[0]?.messagePl).toContain('rodzina albo firma');
    expect(blocks?.[0]?.messagePl).not.toContain('600');
    const out = await run(c, { phone: '+48 600 100 200' });
    expect(of(out, 'contact')).toMatchObject([{ state: 'unknown', count: 1 }]);
    expect(writes(seen)).toEqual([]);
  });

  it('two people with one number: a question, and nobody’s record is written', async () => {
    const fake = smsapiCase.make();
    fake.people = [person('101'), person('103', 'henry@wonderland-mail.net', 'Henry', 'Liddell')];
    const { c, seen } = await connect(smsapiCase, fake, { erase: 'stand_in' });
    const out = await run(c, { phone: '600100200', name: 'Alice Liddell' });
    expect(of(out, 'contact')).toMatchObject([{ state: 'unknown' }]);
    expect(writes(seen)).toEqual([]);
    expect(fake.ids()).toEqual(['101', '103']);
  });

  it('a shop that has no phone of her: nothing is asked', async () => {
    const { c, seen } = await connect(smsapiCase, smsapiCase.make());
    const out = await run(c, { email: ALICE, name: 'Alice Liddell' });
    expect(of(out, 'contact')).toMatchObject([{ state: 'missing_identifier' }]);
    expect(seen.filter((s) => s.path === '/contacts')).toEqual([]);
  });
});

describe('idosell: a search by a JSON body', () => {
  it('sends the address and the page inside params, and stops on the documented code 2', async () => {
    const bodies: unknown[] = [];
    const fake = idosellCase.make();
    const { c } = await connect(idosellCase, fake);
    server.use(
      http.post(`${fake.host}/api/admin/v8/clients/crm/search`, async ({ request }) => {
        bodies.push(await request.clone().json());
      }),
    );
    const copy = await c.export?.({ email: ALICE, name: 'Alice Liddell' });
    expect(copy?.records).toHaveLength(1);
    expect(bodies[0]).toEqual({
      params: { clientEmail: ALICE, settingsExactSearch: true, resultsPage: 0, resultsLimit: 100 },
    });
    expect(bodies[1]).toMatchObject({ params: { resultsPage: 1 } });
  });

  it('another fault code is no "nothing found"', async () => {
    const fake = idosellCase.make();
    const { c } = await connect(idosellCase, fake);
    server.use(
      http.post(`${fake.host}/api/admin/v8/clients/crm/search`, () =>
        HttpResponse.json({ errors: { faultCode: 4, faultString: 'blocked' } }, { status: 207 }),
      ),
    );
    await expect(run(c, { email: ALICE, name: 'Alice Liddell' })).rejects.toThrow(
      /nie wiadomo, sprawdź ręcznie/,
    );
  });

  it('against the stand-in the removal sends the id in the query and is told as anonymising', async () => {
    const fake = idosellCase.make();
    const urls: string[] = [];
    const { c } = await connect(idosellCase, fake, { erase: 'stand_in' });
    server.use(
      http.delete(`${fake.host}/api/admin/v8/clients/remove`, ({ request }) => {
        urls.push(new URL(request.url).search);
      }),
    );
    await run(c, { email: ALICE, name: 'Alice Liddell' });
    expect(urls).toEqual(['?clientId=101']);
    expect(definitionOf(idosellCase).record.erase?.fate).toBe('anonymize');
  });
});

describe('inpost: shipments of a receiver, and no erasing at all', () => {
  it('a longer address that starts the same is not hers', async () => {
    const fake = inpostCase.make();
    fake.people = [person('101'), person('104', `${ALICE}.pl`, 'Alicja', 'Inna')];
    const { c } = await connect(inpostCase, fake);
    const copy = await c.export?.({ email: ALICE, name: 'Alice Liddell' });
    expect(copy?.records).toHaveLength(1);
    expect(JSON.stringify(copy?.records)).not.toContain('Alicja');
  });

  it('declares no erase, and no option makes it write', async () => {
    const fake = inpostCase.make();
    const { c, seen } = await connect(inpostCase, fake, { erase: 'stand_in' });
    const out = await run(c, { email: ALICE, name: 'Alice Liddell' });
    expect(of(out, 'shipment')).toEqual([
      { resource: 'shipment', state: 'manual_required', reason: 'no_erase_api', count: 1 },
    ]);
    expect(writes(seen)).toEqual([]);
  });

  it('several shipments of one person are a question before a copy', async () => {
    const fake = inpostCase.make();
    fake.people = [person('101'), person('105')];
    const { c } = await connect(inpostCase, fake);
    const blocks = await c.precheck?.({ email: ALICE, name: 'Alice Liddell' });
    expect(blocks?.[0]?.code).toBe('several_records');
  });
});

describe('user.com and livespace', () => {
  it('user.com is asked with the version in Accept and for every profile at once', async () => {
    const seenHeaders: string[] = [];
    const fake = usercomCase.make();
    const { c } = await connect(usercomCase, fake);
    server.use(
      http.get(`${fake.host}/api/public/users/search/`, ({ request }) => {
        seenHeaders.push(
          `${request.headers.get('accept') ?? ''}|${new URL(request.url).searchParams.get('many') ?? ''}`,
        );
      }),
    );
    await c.export?.({ email: ALICE, name: 'Alice Liddell' });
    expect(seenHeaders[0]).toBe('*/*; version=2|true');
  });

  it('livespace: the deleted person is in the trash, and the description says hiding', async () => {
    const fake = livespaceCase.make();
    const { c } = await connect(livespaceCase, fake, { erase: 'stand_in' });
    await run(c, { email: ALICE, name: 'Alice Liddell' });
    expect((fake as unknown as { trash: string[] }).trash).toEqual(['101']);
    const d = definitionOf(livespaceCase);
    expect(d.record.erase?.meansPl).toContain('ukrycie');
    expect(d.staying.map((s) => s.resource)).toContain('trash');
  });
});
