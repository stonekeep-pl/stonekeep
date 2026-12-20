import express from 'express';
import { prisma } from './db';
import { logger } from './logger';
import { wyslijDoRzeczoznawcy, raportJakosci, anonimizuj } from './operat';

export const app = express();
app.use(express.json());

function nowyNumer(): string {
  return 'WY/' + Date.now();
}

app.post('/zlecenia', async (req, res) => {
  const { email, telefon: tel = '', firstName: imie, ...inne } = req.body;
  logger.info({ tel }); // EXPECT: contact -> log
  logger.info({ zrodlo: 'formularz', len: inne.uwagi?.length }); // EXPECT-NONE
  const z = await prisma.wycena.create({ // EXPECT: contact -> storage; identity -> storage; location -> storage
    data: { numer: nowyNumer(), status: 'NOWE', email, phone: tel, firstName: imie, lastName: inne.lastName, address: inne.address },
  });
  res.json({ numer: z.numer, status: z.status });
  logger.debug(req.body); // EXPECT-REVIEW: log
});

app.post('/zlecenia/:id/operat', async (req, res) => {
  const id = Number(req.params.id);
  await wyslijDoRzeczoznawcy(id);
  await raportJakosci(id);
  res.sendStatus(202);
});

app.delete('/zlecenia/:id/dane', async (req, res) => {
  await anonimizuj(Number(req.params.id));
  res.sendStatus(204);
});

app.get('/lista', async (req, res) => {
  const wiersze = await prisma.wycena.findMany({ where: { status: 'NOWE' } });
  const numery = wiersze.map((w) => w.numer);
  logger.info({ numery }); // EXPECT-NONE
  const kontakty = wiersze.filter((w) => w.pesel).map((w) => w.phone);
  logger.info({ kontakty }); // EXPECT: contact -> log
  const razem = wiersze.reduce((s, w) => s + Number(w.kwotaWyceny ?? 0), 0);
  logger.info({ razem }); // EXPECT-NONE
  logger.info({ pierwszy: wiersze[0]?.numer, liczba: wiersze.length }); // EXPECT-NONE
  const miasta = new Set<string>();
  for (const w of wiersze) miasta.add(w.address);
  logger.info({ ile: miasta.size }); // EXPECT-NONE
  logger.info(`adresy: ${[...miasta].join('; ')}`); // EXPECT: location -> log
  const pole = String(req.query.pole);
  logger.info({ wartosc: (wiersze[0] as any)[pole] }); // EXPECT-GAP
  res.json({ numery, razem });
});
