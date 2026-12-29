import { createHash } from 'node:crypto';
import { prisma } from './db';
import { logger } from './logger';
import { maskPhone, maTelefon, ileZnakow } from './maski';
import { KlientOperatu } from './klient';

const OPERAT_URL = process.env.OPERAT_URL as string;

export async function przygotujOperat(id: number) {
  const zlecenie = await prisma.wycena.findUnique({ where: { id } });
  if (!zlecenie) return null;
  const { email, phone, ...reszta } = zlecenie;
  logger.info({ numer: reszta.numer, status: reszta.status }, 'operat gotowy'); // EXPECT-NONE
  logger.info({ kontakt: email }, 'kontakt do właściciela'); // EXPECT: contact -> log
  logger.info({ tel: maskPhone(phone) }, 'telefon właściciela'); // EXPECT: contact -> log [mask]
  return reszta;
}

export async function wyslijDoRzeczoznawcy(id: number) {
  const reszta = await przygotujOperat(id);
  if (!reszta) return;
  await fetch(OPERAT_URL, { // EXPECT: identity -> http; location -> http
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      numer: reszta.numer,
      wlasciciel: `${reszta.firstName} ${reszta.lastName}`,
      adres: reszta.address,
      kwota: reszta.kwotaWyceny,
    }),
  });
}

export async function raportJakosci(id: number) {
  const z = await prisma.wycena.findUnique({ where: { id } });
  if (!z) return;
  const komplet = maTelefon(z.phone) && ileZnakow(z.pesel) === 11;
  logger.info({ id: z.id, komplet }); // EXPECT-NONE
  await fetch(OPERAT_URL + '/jakosc', { method: 'POST', body: JSON.stringify({ numer: z.numer, komplet }) }); // EXPECT-NONE
  const skrot = createHash('sha256').update(z.email).digest('hex');
  await fetch(OPERAT_URL + '/dedup', { method: 'POST', body: skrot }); // EXPECT: contact -> http [hash]
}

export async function powiadomWlasciciela(id: number) {
  const z = await prisma.wycena.findUnique({ where: { id } });
  if (!z) return;
  const klient = new KlientOperatu(z);
  await klient.powiadom();
}

export async function anonimizuj(id: number) {
  const z = await prisma.wycena.findUnique({ where: { id } });
  let nazwisko = z?.lastName ?? '';
  nazwisko = 'ANON';
  logger.warn({ nazwisko }); // EXPECT-NONE
  await prisma.wycena.update({ where: { id }, data: { lastName: nazwisko, phone: '000000000' } }); // EXPECT-NONE
}
