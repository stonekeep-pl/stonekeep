import axios from 'axios';
import { prisma } from './db.js';
import { logger } from './logger.js';

const ZAPROSZENIA_URL = process.env.ZAPROSZENIA_URL;

export async function wyslijZaproszenia() {
  const lista = await prisma.gosc.findMany({ where: { rsvp: 'brak' } });
  for (const gosc of lista) {
    const { email, firstName, ...reszta } = gosc;
    await axios.post(ZAPROSZENIA_URL, { adres: email, imie: firstName, stolik: reszta.stolik }); // EXPECT: contact -> http; identity -> http
    logger.info(`zaproszenie dla gościa nr ${reszta.id}`); // EXPECT-NONE
  }
  return lista.length;
}

export async function przypomnienia() {
  const goscie = await prisma.gosc.findMany();
  const bezOdpowiedzi = goscie.filter((g) => g.rsvp === 'brak');
  const telefony = bezOdpowiedzi.map((g) => g.phone);
  telefony.forEach((t) => logger.warn(`brak odpowiedzi: ${t}`)); // EXPECT: contact -> log
  logger.info(`bez odpowiedzi: ${bezOdpowiedzi.length}`); // EXPECT-NONE
  const zbior = new Set(goscie.map((g) => g.lastName));
  logger.info({ rodziny: zbior.size }); // EXPECT-NONE
  return telefony;
}

export async function statystyki() {
  const goscie = await prisma.gosc.findMany();
  const potwierdzeni = goscie.filter((g) => g.rsvp === 'tak');
  const zEmailem = goscie.filter((g) => g.email !== null).length;
  logger.info({ potwierdzeni: potwierdzeni.length, zEmailem }); // EXPECT-NONE
  const sumaStolikow = goscie.reduce((s, g) => s + (g.stolik ?? 0), 0);
  logger.info(`suma numerów stolików: ${sumaStolikow}`); // EXPECT-NONE
  const ids = potwierdzeni.map(({ id }) => id);
  logger.info({ ids }); // EXPECT-NONE
}
