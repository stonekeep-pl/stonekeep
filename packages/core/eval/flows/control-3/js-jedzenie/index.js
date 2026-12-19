const express = require('express');
const { Klient, Zamowienie } = require('./models');
const logger = require('./logger');
const analityka = require('./analityka');
const { powiadomRestauracje } = require('./restauracja');

const app = express();
app.use(express.json());

function ileZTelefonem(lista) {
  return lista.filter((k) => k.phone).length;
}

app.post('/zamowienia', async (req, res) => {
  const { klientId, pozycje, notatka } = req.body;
  const klient = await Klient.findByPk(klientId);
  const suma = pozycje.reduce((s, p) => s + p.cena * p.ilosc, 0);
  const zam = await Zamowienie.create({ numer: 'ZM' + Date.now(), status: 'NOWE', suma, klientId, adres: klient.address }); // EXPECT: location -> storage
  analityka.zdarzenieZamowienia(klient, zam);
  analityka.zdarzenieOtwarcia(klient);
  analityka.profil(klient);
  logger.info(`zamówienie ${zam.numer} na kwotę ${suma}`); // EXPECT-NONE
  logger.info(`notatka: ${notatka}`); // EXPECT-NONE
  logger.debug('payload', req.body); // EXPECT-REVIEW: log
  await powiadomRestauracje(zam, klient);
  res.status(201).json({ numer: zam.numer });
});

app.post('/zamowienia/:id/status', async (req, res) => {
  const zam = await Zamowienie.findByPk(req.params.id);
  await zam.update({ status: req.body.status }); // EXPECT-NONE
  logger.info(`zmiana statusu ${zam.numer}`); // EXPECT-NONE
  res.json({ status: zam.status });
});

app.post('/klienci/:id/anonimizuj', async (req, res) => {
  const klient = await Klient.findByPk(req.params.id);
  const stary = klient.phone;
  let tel = stary;
  tel = null;
  await klient.update({ phone: tel, email: null }); // EXPECT-NONE
  res.sendStatus(204);
});

app.get('/raport', async (req, res) => {
  const klienci = await Klient.findAll();
  logger.info('klientów z telefonem: ' + ileZTelefonem(klienci)); // EXPECT-NONE
  const adresy = klienci.map((k) => k.address).filter(Boolean);
  logger.debug('adresy: ' + adresy.join(' | ')); // EXPECT: location -> log
  res.json({ ile: klienci.length });
});

app.get('/formula', async (req, res) => {
  const klient = await Klient.findOne();
  logger.info(eval('klient.' + req.query.pole)); // EXPECT-GAP
  res.end();
});

app.post('/zamowienia/:id/dostarczone', async (req, res) => {
  const zam = await Zamowienie.findByPk(req.params.id);
  const klient = await Klient.findByPk(zam.klientId);
  logger.info(`dostarczono ${zam.numer} klientowi nr ${klient.id}`); // EXPECT-NONE
  logger.info({ kontaktOk: Boolean(klient.phone) }); // EXPECT-NONE
  res.sendStatus(204);
});

app.listen(3000);
