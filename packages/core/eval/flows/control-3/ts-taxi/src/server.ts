import Fastify from 'fastify';
import { prisma } from './db';
import { log, maskPhone } from './log';
import { Dispatcher } from './dispatch';
import { sledzPrzejazd, sledzStatus, sledzKlienta } from './telemetry';
import { geokoduj, opisTrasy } from './mapy';

const ARCHIWUM_URL = process.env.ARCHIWUM_URL as string;
const app = Fastify();
const dispatcher = new Dispatcher();

app.post('/przejazdy', async (request, reply) => {
  const body = request.body as { phone: string; fullName: string; pickupAddress: string; dropoffAddress: string; note?: string };
  const { phone, fullName, ...trasa } = body;
  const przejazd = await prisma.przejazd.create({ // EXPECT: contact -> storage; identity -> storage; location -> storage
    data: { status: 'OCZEKUJE', fare: 0, phone, fullName, pickupAddress: trasa.pickupAddress, dropoffAddress: trasa.dropoffAddress },
  });
  log(`nowy przejazd ${przejazd.id} od ${fullName}`);
  log('kontakt ' + maskPhone(phone));
  console.info('notatka kierowcy', trasa.note); // EXPECT-NONE
  console.info('przejazd', przejazd.id, przejazd.status); // EXPECT-NONE
  dispatcher.dodaj(przejazd);
  sledzPrzejazd(przejazd);
  sledzKlienta(przejazd);
  await geokoduj(przejazd);
  await opisTrasy(przejazd);
  return reply.code(201).send({ id: przejazd.id });
});

app.post('/przejazdy/:id/status', async (request) => {
  const { id } = request.params as { id: string };
  const { status } = request.body as { status: string };
  const p = await prisma.przejazd.update({ where: { id: Number(id) }, data: { status } }); // EXPECT-NONE
  sledzStatus(p);
  console.info('w kolejce:', dispatcher.ile()); // EXPECT-NONE
  const { fullName, phone, pickupAddress, dropoffAddress, ...bezDanych } = p;
  await fetch(ARCHIWUM_URL, { method: 'POST', body: JSON.stringify(bezDanych) }); // EXPECT-NONE
  const anonim = { ...p, phone: undefined, fullName: undefined, pickupAddress: undefined, dropoffAddress: undefined };
  console.info(anonim); // EXPECT-NONE
  return { ok: true };
});

app.get('/debug', async (request) => {
  const kolumna = (request.query as Record<string, string>).kolumna;
  const p = await prisma.przejazd.findFirst();
  console.log(p ? (p as any)[kolumna] : null); // EXPECT-GAP
  console.warn(request.query); // EXPECT-REVIEW: log
  return {};
});

app.listen({ port: 3000 });
