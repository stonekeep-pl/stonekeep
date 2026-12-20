const express = require('express');
const prisma = require('./lib/prisma');
const { createShipment } = require('./lib/carrier');

const app = express();
app.use(express.json());

app.post('/subscribe', async (req, res) => {
  const data = { ...req.body, status: 'active' };
  const sub = await prisma.subscriber.create({ data }); // EXPECT-REVIEW: storage
  res.status(201).json({ id: sub.id });
});

app.put('/subscribers/:id/profile', async (req, res) => {
  const { phone, address1, postcode, city, plan } = req.body;
  await prisma.subscriber.update({ // EXPECT: contact -> storage; location -> storage
    where: { id: Number(req.params.id) },
    data: { phone, address1, postcode, city },
  });
  await prisma.subscriber.update({ where: { id: Number(req.params.id) }, data: { plan } }); // EXPECT-NONE
  res.sendStatus(204);
});

app.post('/ship/:id', async (req, res) => {
  const subscriber = await prisma.subscriber.findUnique({ where: { id: Number(req.params.id) } });
  const box = await prisma.shipment.create({ data: { subscriberId: subscriber.id, boxCode: req.body.boxCode, weightKg: 1.2 } }); // EXPECT-NONE
  res.json({ ref: await createShipment(subscriber, box) });
});

module.exports = app;
