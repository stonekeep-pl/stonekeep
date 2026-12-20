import express from 'express';
import pino from 'pino';
import { createHash } from 'crypto';
import { PrismaClient } from '@prisma/client';
import { notifyCourier, pingCourier, labelRequest } from './courier';
import { buildSummary, buildPublicSummary } from './summary';
import { maskPhone, sha } from './util';

const prisma = new PrismaClient();
const logger = pino();
const app = express();
app.use(express.json());

app.get('/orders/:id', async (req, res) => {
  const order = await prisma.order.findUnique({ where: { id: Number(req.params.id) } });
  if (!order) {
    return res.status(404).end();
  }
  logger.info({ orderNumber: order.numerZamowienia, total: order.total }); // EXPECT-NONE
  logger.info({ phone: order.phone }, 'order fetched'); // EXPECT: contact -> log
  const alias = order;
  const contact = alias.email;
  logger.debug(`contact ${contact}`); // EXPECT: contact -> log
  let who = order.firstName;
  who = 'anonim';
  logger.debug({ who }); // EXPECT-NONE
  const { city, postcode: kod, ...rest } = order;
  logger.info(`delivery to ${city}`); // EXPECT: location -> log
  logger.info({ kod }); // EXPECT: location -> log
  logger.info({ status: rest.status }); // EXPECT-NONE
  const safe = { ...order, phone: undefined, email: undefined, firstName: undefined, lastName: undefined, city: undefined, postcode: undefined };
  logger.info(safe); // EXPECT-NONE
  logger.info(buildSummary(order)); // EXPECT: identity -> log
  logger.info(buildPublicSummary(order)); // EXPECT-NONE
  logger.info({ phone: maskPhone(order.phone) }); // EXPECT: contact -> log [mask]
  logger.info({ tail: order.phone.slice(-4) }); // EXPECT: contact -> log [mask]
  const emailKey = createHash('sha256').update(order.email).digest('hex');
  logger.info({ emailKey }); // EXPECT: contact -> log [hash]
  if (order.phone) {
    logger.info({ hasPhone: true, len: order.phone.length }); // EXPECT-NONE
  }
  logger.info({ hasEmail: Boolean(order.email) }); // EXPECT-NONE
  await pingCourier(order);
  await labelRequest(order);
  res.json({ ok: true, ref: sha(order.email) });
});

app.post('/orders', async (req, res) => {
  const { telefon, email, imie, nazwisko, kwota } = req.body;
  logger.info({ kwota }); // EXPECT-NONE
  logger.info({ telefon }); // EXPECT: contact -> log
  const created = await prisma.shipment.create({ data: { recipientPhone: telefon, recipientName: imie, kwota } }); // EXPECT: contact -> storage; identity -> storage
  await notifyCourier(created.id, telefon);
  const stats = await prisma.shipment.create({ data: { status: 'new', kwota } }); // EXPECT-NONE
  logger.info({ id: stats.id, nazwisko: nazwisko ? 'tak' : 'nie' }); // EXPECT-NONE
  res.status(201).json({ id: created.id, mail: email ? 1 : 0 });
});

async function nightly() {
  const open = await prisma.order.findMany({ where: { status: 'open' } });
  open.forEach((o) => logger.info(`open ${o.numerZamowienia}`)); // EXPECT-NONE
  open.forEach((o) => logger.warn(`call ${o.phone}`)); // EXPECT: contact -> log
  logger.info('nightly job finished'); // EXPECT-NONE
}

app.listen(3000, () => {
  logger.info('server started'); // EXPECT-NONE
  void nightly();
});
