import Fastify from 'fastify';
import ky from 'ky';
import { Labels } from './labels.mjs';
import { writeFile } from 'node:fs/promises';
import { redactAddress } from './privacy.mjs';

const LABEL_API_URL = process.env.LABEL_API_URL;
const app = Fastify({ logger: true });
const labels = new Labels(LABEL_API_URL);

app.post('/parcels', async (request, reply) => {
  const { recipient, weight } = request.body;
  request.log.info({ weight }); // EXPECT-NONE
  request.log.info({ street: recipient.street }); // EXPECT: location -> log
  app.log.info(recipient.lastName); // EXPECT: identity -> log
  const label = await labels.print({ lastName: recipient.lastName, street: recipient.street });
  await writeFile(`etykieta-${label.id}.txt`, recipient.street); // EXPECT: location -> export
  console.log(redactAddress(recipient.street)); // EXPECT: location -> log [mask]
  return reply.send({ ok: true });
});

app.route({
  method: 'GET',
  url: '/parcels/:id',
  handler: async (request) => {
    console.log(request.params.id); // EXPECT-NONE
    console.log(request.query.phone); // EXPECT: contact -> log
    return {};
  },
});

const hooks = new Map();
hooks.set('sms', (parcel) => console.log(parcel.weight)); // EXPECT-NONE
export async function run(name, parcel) {
  eval('1 + 1'); // EXPECT-GAP
  return hooks.get(name)(parcel);
}

export async function track(order) {
  await ky.post('https://api.mistral.ai/v1/chat/completions', { json: { q: 'Gdzie jest paczka?' } }); // EXPECT-NONE
}
