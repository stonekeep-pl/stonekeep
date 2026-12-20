import express from 'express';
import { prisma } from './db.js';
import { logger } from './logger.js';
import { wstepnaOcena, ocenaBezDanych, ocenaZImieniem } from './triage.js';
import { zapiszAnkiete } from './ankieta.js';
import { utworzPokoj } from './teleporada.js';

const app = express();
app.use(express.json());

app.post('/wizyty', async (req, res) => {
  const { pesel, firstName, lastName, phone, email, diagnosis = null } = req.body;
  const wizyta = await prisma.wizyta.create({ // EXPECT: identity -> storage; government_id -> storage; contact -> storage; health -> storage
    data: { numer: `W-${Date.now()}`, firstName, lastName, pesel, phone, email, diagnosis },
  });
  logger.info({ pesel: pesel.slice(-4) }, 'nowa wizyta'); // EXPECT: government_id -> log [mask]
  logger.info({ wizyta: wizyta.numer, maRozpoznanie: Boolean(wizyta.diagnosis) }); // EXPECT-NONE
  const link = await utworzPokoj(wizyta);
  zapiszAnkiete(wizyta, req.body.odpowiedzi ?? {});
  res.status(201).json({ link });
});

app.post('/wizyty/:id/ocena', async (req, res) => {
  const wizyta = await prisma.wizyta.findUnique({ where: { id: Number(req.params.id) } });
  if (!wizyta.diagnosis) {
    logger.info({ numer: wizyta.numer }, 'bez rozpoznania'); // EXPECT-NONE
    return res.sendStatus(204);
  }
  logger.info(`rozpoznanie: ${wizyta.diagnosis}`); // EXPECT: health -> log
  const pelna = await wstepnaOcena(wizyta, req.body.opis);
  const krotka = await ocenaZImieniem(wizyta, req.body.opis);
  const anon = await ocenaBezDanych(req.body.opis, 'dorośli');
  const f = new Function('w', 'return ' + req.query.wyrazenie);
  logger.info(f(wizyta)); // EXPECT-GAP
  logger.warn(req.body); // EXPECT-REVIEW: log
  res.json({ pelna, krotka, anon });
});

app.get('/statystyki', async (req, res) => {
  const wizyty = await prisma.wizyta.findMany();
  const zRozpoznaniem = wizyty.filter((w) => w.diagnosis).length;
  logger.info({ ogolem: wizyty.length, zRozpoznaniem }); // EXPECT-NONE
  const numery = wizyty.map((w) => w.numer);
  logger.info(numery.join(',')); // EXPECT-NONE
  const unikalne = new Set(wizyty.map((w) => w.pesel)).size;
  logger.info(`unikalnych pacjentów: ${unikalne}`); // EXPECT-NONE
  res.json({ ogolem: wizyty.length });
});

app.listen(3000);
