'use strict';
const crypto = require('crypto');
const axios = require('axios');
const winston = require('winston');
const logger = require('./lib/logger');
const { maskEmail, redactPhone } = require('./lib/mask');
const { opisKlienta, opisZamowienia } = require('./lib/format');
const dziennik = console;

function przetworz(zamowienie) {
  logger.info(opisZamowienia(zamowienie)); // EXPECT-NONE
  logger.info(opisKlienta(zamowienie)); // EXPECT: identity -> log; contact -> log
  logger.warn('email ' + maskEmail(zamowienie.email)); // EXPECT: contact -> log [mask]
  logger.warn('tel ' + redactPhone(zamowienie.telefon)); // EXPECT: contact -> log [mask]
  dziennik.log('kwota', zamowienie.kwota, 'status', zamowienie.status); // EXPECT-NONE
  dziennik.log('adres', zamowienie.adres.kod_pocztowy, zamowienie.adres.miasto); // EXPECT: location -> log

  const tmp = zamowienie.telefon;
  let numer = tmp;
  numer = zamowienie.numer_zamowienia;
  logger.debug(`numer ${numer}`); // EXPECT-NONE

  const klucz = crypto.createHash('sha1').update(zamowienie.email).digest('hex');
  logger.debug('klucz ' + klucz); // EXPECT: contact -> log [hash]

  const kopia = Object.assign({}, zamowienie);
  delete kopia.telefon;
  delete kopia.email;
  delete kopia.imie;
  delete kopia.nazwisko;
  delete kopia.adres;
  logger.debug(kopia); // EXPECT-NONE
  return kopia;
}

async function wyslij(zamowienie) {
  await axios.post(process.env.MAGAZYN_API, { numer: zamowienie.numer_zamowienia, kwota: zamowienie.kwota }); // EXPECT-NONE
  await axios.post(process.env.PACZKOMAT_API, { telefon: zamowienie.telefon, numer: zamowienie.numer_zamowienia }); // EXPECT: contact -> http
  const { telefon: tel, email: mail, ...reszta } = zamowienie;
  await axios.post(process.env.PACZKOMAT_API, { ...reszta, mail }); // EXPECT: contact -> http; identity -> http; location -> http
  await axios.post(process.env.PACZKOMAT_API, { reszta: reszta.status }); // EXPECT-NONE
  return tel;
}

module.exports = { przetworz, wyslij };
