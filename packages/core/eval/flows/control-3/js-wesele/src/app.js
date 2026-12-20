import express from 'express';
import { prisma } from './db.js';
import { logger } from './logger.js';
import { wyslijZaproszenia, przypomnienia } from './zaproszenia.js';
import { PlanStolow } from './stoly.js';
import { zaliczka } from './platnosci.js';

const app = express();
app.use(express.json());

app.post('/goscie', async (req, res) => {
  const { firstName, lastName, email = null, phone = null, ...reszta } = req.body;
  const g = await prisma.gosc.create({ data: { firstName, lastName, email, phone, rsvp: reszta.rsvp ?? 'brak' } }); // EXPECT: identity -> storage; contact -> storage
  logger.info({ gosc: g.id, rsvp: g.rsvp }); // EXPECT-NONE
  res.status(201).json(g);
});

app.post('/rsvp/:id', async (req, res) => {
  const wynik = await prisma.gosc.update({ where: { id: Number(req.params.id) }, data: { rsvp: req.body.rsvp } }); // EXPECT-NONE
  const klucz = req.query.pole;
  logger.info(wynik[klucz]); // EXPECT-GAP
  logger.info(req.body); // EXPECT-REVIEW: log
  res.json({ ok: true });
});

app.get('/plan', async (req, res) => {
  const goscie = await prisma.gosc.findMany();
  const plan = new PlanStolow(goscie);
  plan.przydziel();
  plan.wydrukuj();
  res.json({ stolow: plan.stoly.size });
});

app.get('/ping', (req, res) => {
  prisma.gosc.findUnique({ where: { id: 1 } }).then((x) => {
    logger.debug({ email: x?.email }); // EXPECT: contact -> log
  });
  res.send('ok');
});

app.post('/akcje/zaproszenia', async (req, res) => {
  const ile = await wyslijZaproszenia();
  await przypomnienia();
  res.json({ ile });
});

app.post('/akcje/zaliczka/:id', async (req, res) => {
  await zaliczka(Number(req.params.id), req.body.kwota);
  res.sendStatus(202);
});

app.listen(3000);
