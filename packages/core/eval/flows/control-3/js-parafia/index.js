const crypto = require('crypto');
const express = require('express');
const prisma = require('./db');
const logger = require('./logger');
const { planTrasy } = require('./kolenda');
const { eksportKsiegi } = require('./ksiegi');
const { raportDlaKurii } = require('./kuria');

const KLUCZ = Buffer.alloc(32, 3);
const IV = Buffer.alloc(16, 4);

function encryptPesel(tekst) {
  const c = crypto.createCipheriv('aes-256-cbc', KLUCZ, IV);
  return Buffer.concat([c.update(tekst), c.final()]).toString('hex');
}

const app = express();
app.use(express.json());

app.post('/parafianie', async (req, res) => {
  const body = { ...req.body };
  delete body.pesel;
  const p = await prisma.parafianin.create({ data: body }); // EXPECT-REVIEW: storage
  logger.info({ id: p.id, nazwisko: p.lastName }); // EXPECT: identity -> log
  if (req.body.pesel) {
    await prisma.parafianin.update({ where: { id: p.id }, data: { pesel: encryptPesel(req.body.pesel) } }); // EXPECT: government_id -> storage [encrypt]
  }
  const klucz = crypto.createHash('md5').update(String(p.email)).digest('hex');
  logger.info({ klucz }); // EXPECT: contact -> log [hash]
  res.status(201).json({ id: p.id });
});

app.get('/parafianie/:id', async (req, res) => {
  const p = await prisma.parafianin.findUnique({ where: { id: Number(req.params.id) } });
  if (!p) {
    logger.warn({ id: req.params.id }, 'brak wpisu'); // EXPECT-NONE
    return res.sendStatus(404);
  }
  const pole = req.query.pole;
  logger.info(p[pole]); // EXPECT-GAP
  res.json({ id: p.id });
});

app.post('/akcje/:nazwa', async (req, res) => {
  if (req.params.nazwa === 'kolenda') await planTrasy(req.body.ulica);
  if (req.params.nazwa === 'ksiega') await eksportKsiegi(req.body.rok);
  if (req.params.nazwa === 'kuria') await raportDlaKurii(req.body.rok);
  res.sendStatus(202);
});

app.get('/parafianie', async (req, res) => {
  const ile = await prisma.parafianin.count();
  logger.info(`wpisów: ${ile}`); // EXPECT-NONE
  const wpisy = await prisma.parafianin.findMany({ take: 5 });
  logger.info({ ostatnie: wpisy.map((w) => w.id), zTelefonem: wpisy.filter((w) => w.phone).length }); // EXPECT-NONE
  res.json({ ile });
});

app.listen(3000);
