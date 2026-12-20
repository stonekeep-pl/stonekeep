import Fastify from 'fastify';
import { segment, posthog, mp, pseudonym, trackPurchase } from './tracking';

const app = Fastify();
const CRM_URL = process.env.HUBSPOT_LIKE_URL as string;

interface NewCustomer {
  email: string;
  telefon: string;
  imie: string;
  nazwisko: string;
  adres: { ulica: string; miasto: string; kod_pocztowy: string };
  numer_zamowienia: string;
  kwota: number;
}

app.post('/checkout', async (request, reply) => {
  const klient = request.body as NewCustomer;
  const { email, adres } = klient;

  segment.identify({ userId: klient.numer_zamowienia, traits: { email } }); // EXPECT: contact -> analytics
  segment.track({ userId: klient.numer_zamowienia, event: 'Checkout', properties: { kwota: klient.kwota } }); // EXPECT-NONE
  segment.track({ userId: pseudonym(klient.email), event: 'Checkout' }); // EXPECT: contact -> analytics [hash]
  posthog.capture({ distinctId: klient.numer_zamowienia, event: 'order', properties: { city: adres.miasto } }); // EXPECT: location -> analytics
  posthog.capture({ distinctId: klient.numer_zamowienia, event: 'order', properties: { amount: klient.kwota, items: 3 } }); // EXPECT-NONE
  mp.people.set(klient.numer_zamowienia, { $first_name: klient.imie, $last_name: klient.nazwisko }); // EXPECT: identity -> analytics
  mp.track('purchase', { distinct_id: klient.numer_zamowienia, total: klient.kwota }); // EXPECT-NONE
  trackPurchase(klient.numer_zamowienia, { kwota: klient.kwota });

  const payload = { ...klient, extra: 'web' };
  await fetch(CRM_URL, { method: 'POST', body: JSON.stringify(payload) }); // EXPECT: contact -> http; identity -> http; location -> http

  const minimal = { numer: klient.numer_zamowienia, kwota: klient.kwota };
  await fetch(process.env.INTERNAL_ERP as string, { method: 'POST', body: JSON.stringify(minimal) }); // EXPECT-NONE

  const ga = new URLSearchParams({ v: '2', tid: 'G-TEST', cid: klient.numer_zamowienia, em: klient.email });
  await fetch(`https://www.google-analytics.com/mp/collect?${ga.toString()}`, { method: 'POST' }); // EXPECT: contact -> analytics

  const gaClean = new URLSearchParams({ v: '2', tid: 'G-TEST', cid: klient.numer_zamowienia });
  await fetch(`https://www.google-analytics.com/mp/collect?${gaClean.toString()}`, { method: 'POST' }); // EXPECT-NONE

  return reply.send({ ok: true });
});

app.get('/ping', async (request) => {
  const q = request.query as { phone?: string; ref?: string };
  posthog.capture({ distinctId: q.ref ?? 'anon', event: 'ping', properties: { phone: q.phone } }); // EXPECT: contact -> analytics
  posthog.capture({ distinctId: q.ref ?? 'anon', event: 'ping' }); // EXPECT-NONE
  return { pong: true };
});

app.listen({ port: 3100 });
