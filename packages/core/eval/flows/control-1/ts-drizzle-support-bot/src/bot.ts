import { ChatOpenAI } from '@langchain/openai';
import { GoogleGenerativeAI } from '@google/generative-ai';
import pino from 'pino';
import { eq } from 'drizzle-orm';
import { db } from './db';
import { zgloszenia, raporty } from './schema';

const botLog = pino();

export class SupportBot {
  private llm = new ChatOpenAI({ model: 'gpt-4o-mini' });
  private gemini = new GoogleGenerativeAI(process.env.GEMINI_KEY ?? '').getGenerativeModel({ model: 'gemini-2.0-flash' });

  async triage(id: number) {
    const [z] = await db.select().from(zgloszenia).where(eq(zgloszenia.id, id));
    if (!z) return null;

    botLog.info({ numer: z.numer_zamowienia, priorytet: z.priorytet }); // EXPECT-NONE
    botLog.info(`zgloszenie od ${z.email}`); // EXPECT: contact -> log

    const odp = await this.llm.invoke(`Odpowiedz klientowi ${z.imie} na: ${z.tresc}`); // EXPECT: identity -> ai
    const odp2 = await this.llm.invoke(`Sklasyfikuj zamowienie ${z.numer_zamowienia}, priorytet ${z.priorytet}`); // EXPECT-NONE
    const stream = await this.llm.stream([{ role: 'user', content: `Kontakt ${z.telefon}` }]); // EXPECT: contact -> ai
    const g = await this.gemini.generateContent(`Podsumuj dla ${z.email}: ${z.tresc}`); // EXPECT: contact -> ai
    const g2 = await this.gemini.generateContent(`Podsumuj w jednym zdaniu: ${z.tresc.length} znakow`); // EXPECT-NONE
    return { odp, odp2, stream, g, g2 };
  }

  async report() {
    const last = await db.query.zgloszenia.findFirst();
    if (!last) return;
    await db.insert(raporty).values({ kontakt: last.email, liczba: 1 }); // EXPECT: contact -> storage
    await db.insert(raporty).values({ kontakt: 'brak', liczba: last.priorytet ?? 0 }); // EXPECT-NONE
    await fetch(process.env.HELPDESK_HOOK as string, { method: 'POST', body: JSON.stringify({ phone: last.telefon }) }); // EXPECT: contact -> http
    await fetch(process.env.HELPDESK_HOOK as string, { method: 'POST', body: JSON.stringify({ n: last.numer_zamowienia }) }); // EXPECT-NONE
  }

  async dynamic(field: string) {
    const [z] = await db.select().from(zgloszenia).limit(1);
    const value = (z as Record<string, unknown>)[field];
    botLog.info({ value }); // EXPECT-GAP
    const key = 'tele' + 'fon';
    const bag = { [key]: z.telefon };
    botLog.info(bag); // EXPECT-GAP
    const cfg = JSON.parse(process.env.BOT_FIELDS ?? '{}');
    botLog.info(z[cfg.field as keyof typeof z]); // EXPECT-GAP
  }

  async echo(req: { body: unknown }) {
    botLog.info(req.body); // EXPECT-REVIEW: log
    await this.llm.invoke(JSON.stringify(req.body)); // EXPECT-REVIEW: ai
  }
}
