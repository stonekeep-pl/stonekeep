import { createCipheriv } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { getRepository } from 'typeorm';
import { PostHog } from 'posthog-node';
import pino from 'pino';
import { Klient, Odczyt } from './entities';
import { zaokraglij, anonimowyId } from './util';

const logger = pino();
const posthog = new PostHog(process.env.POSTHOG_KEY ?? 'phc_test');
const ENERGIA_URL = process.env.ENERGIA_URL as string;
const KLUCZ = Buffer.alloc(32, 1);
const IV = Buffer.alloc(16, 2);

export async function rozliczKlienta(id: number) {
  const klient = await getRepository(Klient).findOne({ where: { id } });
  if (!klient) return;
  const odczyty = await getRepository(Odczyt).find({ where: { meterNo: klient.meterNo } });
  const zuzycie = odczyty.reduce((s, o) => s + o.kwh, 0);
  logger.info({ meterNo: klient.meterNo, zuzycie }); // EXPECT-NONE
  posthog.capture({ distinctId: anonimowyId(klient.email), event: 'rozliczenie', properties: { zuzycie, miasto: klient.address } }); // EXPECT: contact -> analytics [hash]; location -> analytics
  posthog.capture({ distinctId: String(klient.id), event: 'rozliczenie_ok' }); // EXPECT-NONE
  const odp = await fetch(ENERGIA_URL + '/faktura', { // EXPECT: identity -> http; location -> http
    method: 'POST',
    body: JSON.stringify({ odbiorca: klient.fullName, adres: klient.address, zuzycie: zaokraglij(zuzycie) }),
  });
  logger.info({ status: odp.status, klient: klient.id }); // EXPECT-NONE
  return odp.ok;
}

export function przypomnijWszystkim() {
  return getRepository(Klient).find().then((lista) => {
    lista.forEach((k) => {
      logger.warn(`przypomnienie dla ${k.email}`); // EXPECT: contact -> log
    });
    return lista.length;
  });
}

export async function ostrzezenie(id: number) {
  const k = await getRepository(Klient).findOne({ where: { id } });
  if (!k) {
    logger.warn({ id }, 'brak klienta'); // EXPECT-NONE
    return;
  }
  const wiadomosc = k.email && k.phone ? 'kontakt dostępny' : 'brak kontaktu';
  logger.info({ wiadomosc }); // EXPECT-NONE
  const formula = process.env.FORMULA_OSTRZEZEN as string;
  const f = new Function('k', formula);
  logger.info(f(k)); // EXPECT-GAP
}

export function zapiszOdczyty(odczyty: Odczyt[]) {
  const strumien = createWriteStream('odczyty.csv', { flags: 'a' });
  for (const o of odczyty) strumien.write(`${o.meterNo};${o.kwh}\n`); // EXPECT-NONE
  strumien.end();
}

export function zapiszKlientow(lista: Klient[]) {
  const strumien = createWriteStream('klienci.csv', { flags: 'a' });
  for (const k of lista) {
    strumien.write(`${k.fullName};${k.phone}\n`); // EXPECT: identity -> export; contact -> export
  }
  strumien.end();
}

export async function kopiaBezpieczenstwa(id: number) {
  const k = await getRepository(Klient).findOne({ where: { id } });
  if (!k) return;
  const szyfr = createCipheriv('aes-256-cbc', KLUCZ, IV);
  const zaszyfrowany = Buffer.concat([szyfr.update(k.email), szyfr.final()]).toString('base64');
  await fetch(ENERGIA_URL + '/kopia', { method: 'POST', body: zaszyfrowany }); // EXPECT: contact -> http [encrypt]
  console.log('kopia klienta', k.id, 'bajtów', zaszyfrowany.length); // EXPECT-NONE
}
