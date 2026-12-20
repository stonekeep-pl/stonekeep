import { NextResponse } from 'next/server';
import { openai, anthropic } from '../../../lib/clients';
import { buildPrompt, buildNeutralPrompt, CheckoutForm } from '../../../lib/prompts';

export async function POST(request: Request) {
  const form = (await request.json()) as CheckoutForm;

  const thanks = await openai.chat.completions.create({ // EXPECT: contact -> ai; identity -> ai
    model: 'gpt-4o-mini',
    messages: [{ role: 'user', content: buildPrompt(form) }],
  });

  const neutral = await openai.chat.completions.create({ // EXPECT-NONE
    model: 'gpt-4o-mini',
    messages: [{ role: 'user', content: buildNeutralPrompt(form) }],
  });

  const note = `Klient z kodem ${form.kod_pocztowy} zamowil za ${form.kwota}`;
  const classified = await anthropic.messages.create({ // EXPECT: location -> ai
    model: 'claude-sonnet-4-5',
    max_tokens: 200,
    messages: [{ role: 'user', content: note }],
  });

  const emb = await openai.embeddings.create({ model: 'text-embedding-3-small', input: form.email }); // EXPECT: contact -> ai

  const embOrder = await openai.embeddings.create({ model: 'text-embedding-3-small', input: form.numer_zamowienia }); // EXPECT-NONE

  const hashed = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(form.email));
  const tagged = await anthropic.messages.create({ // EXPECT: contact -> ai [hash]
    model: 'claude-sonnet-4-5',
    max_tokens: 50,
    messages: [{ role: 'user', content: `id ${Buffer.from(hashed).toString('hex')} ref ${form.email.length}` }],
  });

  return NextResponse.json({ thanks, neutral, classified, emb, embOrder, tagged });
}
