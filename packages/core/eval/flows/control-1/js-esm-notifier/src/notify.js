import { createHash } from 'node:crypto';
import { log, openai, analytics, prisma } from './clients.js';
import { greeting, shortInfo, maskTail } from './templates.js';

export async function notifyOrder(orderId) {
  const zamowienie = await prisma.zamowienie.findUnique({ where: { id: orderId }, include: { klient: true } });
  const klient = zamowienie.klient;

  log.info(shortInfo(zamowienie)); // EXPECT-NONE
  log.info({ telefon: maskTail(klient.telefon) }); // EXPECT: contact -> log [mask]
  log.info({ ip: klient.ip_zakupu }); // EXPECT: online_identifier -> log
  log.info(`kwota ${zamowienie.kwota} PLN`); // EXPECT-NONE

  await fetch(process.env.SMSAPI_URL, { method: 'POST', body: JSON.stringify({ to: klient.telefon, msg: greeting(klient) }) }); // EXPECT: contact -> http; identity -> http
  await fetch(process.env.SMSAPI_URL, { method: 'POST', body: JSON.stringify({ to: process.env.OPERATOR_PHONE, msg: shortInfo(zamowienie) }) }); // EXPECT-NONE

  await prisma.powiadomienie.create({ data: { adresat: klient.email, tresc: shortInfo(zamowienie) } }); // EXPECT: contact -> storage
  await prisma.powiadomienie.create({ data: { adresat: 'sklep', tresc: shortInfo(zamowienie) } }); // EXPECT-NONE

  analytics.track({ userId: createHash('sha256').update(klient.email).digest('hex'), event: 'Notified' }); // EXPECT: contact -> analytics [hash]
  analytics.track({ userId: String(zamowienie.id), event: 'Notified', properties: { kwota: zamowienie.kwota } }); // EXPECT-NONE
  analytics.identify({ userId: String(klient.id), traits: { miasto: klient.miasto } }); // EXPECT: location -> analytics

  const odp = await openai.chat.completions.create({ // EXPECT: identity -> ai
    model: 'gpt-4o-mini',
    messages: [{ role: 'user', content: `Przepisz uprzejmiej: ${greeting(klient)}` }],
  });
  const odp2 = await openai.chat.completions.create({ // EXPECT-NONE
    model: 'gpt-4o-mini',
    messages: [{ role: 'user', content: `Przepisz uprzejmiej: ${shortInfo(zamowienie)}` }],
  });
  return [odp, odp2];
}

export async function listCities() {
  const wszyscy = await prisma.klient.findMany();
  const miasta = wszyscy.map((k) => k.miasto);
  log.info({ liczba: miasta.length }); // EXPECT-NONE
  wszyscy.forEach((k) => log.debug(`klient ${k.id} z ${k.miasto}`)); // EXPECT: location -> log
}
