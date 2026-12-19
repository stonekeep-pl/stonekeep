import express from 'express';
import { prisma } from './db';
import { streszcz, streszczAnonimowo, indeksuj } from './ai/streszczenie';
import { tlumacz } from './ai/tlumacz';

const app = express();
app.use(express.json());

app.post('/klienci', async (req, res) => {
  const { firstName, lastName, pesel, email, phone, address } = req.body;
  const k = await prisma.klient.create({ data: { firstName, lastName, pesel, email, phone, address } }); // EXPECT: identity -> storage; government_id -> storage; contact -> storage; location -> storage
  console.log('nowy klient', { id: k.id, nazwisko: lastName }); // EXPECT: identity -> log
  console.log('zapisano pesel o długości', pesel.length); // EXPECT-NONE
  console.log('klient', k.id, 'adres ma', String(address).length, 'znaków'); // EXPECT-NONE
  console.log('dane z formularza', req.body); // EXPECT-REVIEW: log
  await indeksuj(k);
  res.status(201).json({ id: k.id });
});

app.post('/akty/:id/streszczenie', async (req, res) => {
  const klient = await prisma.klient.findUnique({ where: { id: Number(req.params.id) } });
  if (!klient) return res.status(404).end();
  const tekst = await streszcz(klient, String(req.body.tresc ?? ''));
  const ogolne = await streszczAnonimowo('umowa sprzedaży', String(req.body.tresc ?? ''));
  console.log('streszczenie gotowe', klient.id, tekst?.length); // EXPECT-NONE
  let pesel = klient.pesel;
  pesel = pesel.length === 11 ? 'poprawny' : 'niepoprawny';
  console.log('walidacja', pesel); // EXPECT-NONE
  console.log(Reflect.get(klient, String(req.query.pole))); // EXPECT-GAP
  await tlumacz(klient, 'en');
  return res.json({ tekst, ogolne });
});

app.listen(3000);
