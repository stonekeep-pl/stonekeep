import OpenAI from 'openai';
import type { Klient } from '@prisma/client';
import { promptStreszczenia, promptBezDanych } from '../prompty';

const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

export async function streszcz(k: Klient, tresc: string) {
  const prompt = promptStreszczenia(k, tresc);
  const odp = await openai.chat.completions.create({ // EXPECT: identity -> ai; government_id -> ai
    model: 'gpt-4o-mini',
    messages: [
      { role: 'system', content: 'Jesteś asystentem notariusza.' },
      { role: 'user', content: prompt },
    ],
  });
  return odp.choices[0].message.content;
}

export async function streszczAnonimowo(rodzaj: string, tresc: string) {
  const odp = await openai.chat.completions.create({ // EXPECT-NONE
    model: 'gpt-4o-mini',
    messages: [{ role: 'user', content: promptBezDanych(rodzaj, tresc) }],
  });
  return odp.choices[0].message.content;
}

export async function ocenaZlozonosci(k: Klient, liczbaStron: number) {
  const odp = await openai.chat.completions.create({ model: 'gpt-4o-mini', messages: [{ role: 'user', content: `Oceń złożoność: ${liczbaStron} stron, klient nr ${k.id}` }] }); // EXPECT-NONE
  return odp.choices[0].message.content;
}

export async function indeksuj(k: Klient) {
  const maska = k.pesel.replace(/\d(?=\d{4})/g, '*');
  await openai.embeddings.create({ model: 'text-embedding-3-small', input: `klient ${maska}` }); // EXPECT: government_id -> ai [mask]
}
