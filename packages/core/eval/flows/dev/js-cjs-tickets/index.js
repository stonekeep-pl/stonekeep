'use strict';
const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();
const bunyan = require('bunyan');
const log = bunyan.createLogger({ name: 'zgloszenia' });
const Anthropic = require('@anthropic-ai/sdk');
const claude = new Anthropic.default();
const got = require('got').default;
const HELPDESK_URL = process.env.HELPDESK_URL;

async function przypisz(id) {
  const zgloszenie = await prisma.zgloszenie.findUnique({ where: { id } });
  log.info({ priorytet: zgloszenie.priorytet }, 'zgłoszenie'); // EXPECT-NONE
  log.info({ osoba: zgloszenie.imie + ' ' + zgloszenie.nazwisko }); // EXPECT: identity -> log
  const { telefon, email, ...reszta } = zgloszenie;
  log.info({ telefon: telefon.replace(/.(?=.{3})/g, '*') }); // EXPECT: contact -> log [mask]
  const odpowiedz = await claude.messages.create({ model: 'c', max_tokens: 5, messages: [{ role: 'user', content: `Mail: ${email}` }] }); // EXPECT: contact -> ai
  await claude.messages.create({ model: 'c', max_tokens: 5, messages: [{ role: 'user', content: 'Jaki priorytet: ' + zgloszenie.priorytet }] }); // EXPECT-NONE
  await got.post(`${HELPDESK_URL}/v1`, { json: { telefon } }); // EXPECT: contact -> http
  await got.post(`${HELPDESK_URL}/v1`, { json: { priorytet: reszta.priorytet } }); // EXPECT-NONE
  let kontakt = telefon;
  if (zgloszenie.priorytet > 3) kontakt = 'dyżur';
  log.warn(kontakt); // EXPECT: contact -> log
  kontakt = null;
  log.warn(kontakt); // EXPECT-NONE
  return odpowiedz;
}

/**
 * @param {number} id
 * @param {{ telefon: string }} dane
 */
async function zamknij(id, dane) {
  await prisma.zgloszenie.update({ where: { id }, data: { priorytet: 0 } }); // EXPECT-NONE
  await prisma.zgloszenie.update({ where: { id }, data: { telefon: dane.telefon } }); // EXPECT: contact -> storage
  prisma.zgloszenie.findMany().then((lista) => {
    lista.forEach(({ nazwisko }) => log.debug(nazwisko)); // EXPECT: identity -> log
    log.debug(lista.length); // EXPECT-NONE
  });
}

const wybierz = (z) => (z.priorytet > 2 ? z.email : 'brak');
async function eksport() {
  const lista = await prisma.zgloszenie.findMany();
  const wiersze = [];
  for (const z of lista) wiersze.push(wybierz(z));
  require('fs').writeFileSync('zgloszenia.csv', wiersze.join('\n')); // EXPECT: contact -> export
  const licznik = lista.reduce((suma, z) => suma + z.priorytet, 0);
  require('fs').writeFileSync('suma.txt', `${licznik}`); // EXPECT-NONE
  const opis = lista.reduce((tekst, z) => tekst + z.nazwisko, '');
  console.log(opis); // EXPECT: identity -> log
}

przypisz(1).catch((e) => console.error('błąd', e.message)); // EXPECT-NONE
module.exports = { eksport, zamknij };
