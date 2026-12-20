import { NextResponse } from 'next/server';
import { generateText } from 'ai';
import { openai as aiOpenAI } from '@ai-sdk/openai';

const SUPPORT_EMAIL = 'pomoc@sklep-przyklad.example';

export async function POST(request: Request) {
  const body = await request.json();
  const { telefon: phoneNo, pytanie, numer_zamowienia } = body;

  const answer = await generateText({ // EXPECT: contact -> ai
    model: aiOpenAI('gpt-4o-mini'),
    prompt: `Klient (${phoneNo}) pyta: ${pytanie}`,
  });

  const generic = await generateText({ // EXPECT-NONE
    model: aiOpenAI('gpt-4o-mini'),
    prompt: `Zamowienie ${numer_zamowienia}. Napisz maila z podpisem ${SUPPORT_EMAIL}`,
  });

  const raw = await fetch('https://api.openai.com/v1/chat/completions', { // EXPECT: contact -> ai
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${process.env.OPENAI_API_KEY}` },
    body: JSON.stringify({ model: 'gpt-4o-mini', messages: [{ role: 'user', content: `Zadzwon pod ${body.telefon}` }] }),
  });

  const rawNone = await fetch('https://api.openai.com/v1/chat/completions', { // EXPECT-NONE
    method: 'POST',
    body: JSON.stringify({ model: 'gpt-4o-mini', messages: [{ role: 'user', content: `Status ${numer_zamowienia}` }] }),
  });

  return NextResponse.json({ answer: answer.text, generic: generic.text, raw: raw.status, rawNone: rawNone.status });
}
