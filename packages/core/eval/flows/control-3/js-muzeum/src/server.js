import Fastify from 'fastify';
import { eq } from 'drizzle-orm';
import { db } from './db.js';
import { grupy, wpisy } from './schema.js';
import { zdarzenieKiosku, zdarzenieOpiekuna } from './kiosk.js';
import { powitanie, powitanieOgolne } from './audio.js';
import { eksportGrup } from './export.js';

const REZERWACJE_URL = process.env.REZERWACJE_URL;
const app = Fastify({ logger: false });

async function synchronizuj(g) {
  await fetch(REZERWACJE_URL, { method: 'POST', body: JSON.stringify({ numer: g.id, opiekun: g.lastName, os: g.liczebnosc }) }); // EXPECT: identity -> http
}

app.post('/grupy', async (request, reply) => {
  const { email, phone, firstName, lastName, liczebnosc } = request.body;
  await db.insert(grupy).values({ email, phone, firstName, lastName, liczebnosc }); // EXPECT: contact -> storage; identity -> storage
  console.log('nowa grupa, osób:', liczebnosc); // EXPECT-NONE
  console.log('opiekun:', firstName, lastName); // EXPECT: identity -> log
  return reply.code(201).send();
});

app.get('/grupy/:id', async (request) => {
  const [g] = await db.select().from(grupy).where(eq(grupy.id, Number(request.params.id)));
  console.log(`grupa ${g.id}: ${g.liczebnosc} osób`); // EXPECT-NONE
  console.log(`kontakt: ${g.email}`); // EXPECT: contact -> log
  zdarzenieKiosku(g, 'odczyt');
  zdarzenieOpiekuna(g);
  await synchronizuj(g);
  console.log(g[request.query.pole]); // EXPECT-GAP
  return { powitanie: await powitanie(g), ogolne: await powitanieOgolne('pl') };
});

app.post('/ksiega', async (request, reply) => {
  const wpis = request.body;
  const czyste = { autor: `${wpis.firstName} ${wpis.lastName}`, tresc: wpis.tresc };
  await db.insert(wpisy).values(czyste); // EXPECT: identity -> storage
  console.log('wpis, długość:', czyste.tresc.length); // EXPECT-NONE
  console.warn('ksiega', request.body); // EXPECT-REVIEW: log
  return reply.code(201).send();
});

app.post('/eksport', async () => {
  await eksportGrup();
  return { ok: true };
});

app.listen({ port: 3000 });
