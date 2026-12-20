import got from 'got';
import { prisma } from './db.js';
import { logger } from './logger.js';

const BANK_URL = process.env.BANK_URL;

export async function zaliczka(paraId, kwota) {
  const para = await prisma.para.findUnique({ where: { id: paraId } });
  const tytul = `zaliczka ${para.lastName}`;
  await got.post(BANK_URL, { json: { rachunek: para.iban, tytul, kwota } }); // EXPECT: financial -> http; identity -> http
  const skrot = para.iban ? 'iban ...' + para.iban.slice(-4) : 'brak';
  logger.info(skrot); // EXPECT: financial -> log [mask]
  logger.info({ para: para.numer, kwota }); // EXPECT-NONE
  return true;
}
