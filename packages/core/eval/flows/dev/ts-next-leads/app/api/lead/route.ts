import { NextResponse, type NextRequest } from 'next/server';
import Anthropic from '@anthropic-ai/sdk';
import { PostHog } from 'posthog-node';
import { generateText } from 'ai';
import { openai } from '@ai-sdk/openai';
import { maskEmail } from '@/lib/mask';
import { capture } from '@/lib/track';

const anthropic = new Anthropic();
const posthog = new PostHog('key', { host: 'https://eu.posthog.com' });

export async function POST(request: NextRequest) {
  const { email, phone, message, plan } = await request.json();
  console.log('lead', { plan }); // EXPECT-NONE
  console.log('lead', { email }); // EXPECT: contact -> log
  posthog.capture({ distinctId: 'anonim', event: 'lead', properties: { plan } }); // EXPECT-NONE
  posthog.identify({ distinctId: email, properties: { phone: maskEmail(phone) } }); // EXPECT: contact -> analytics; contact -> analytics [mask]
  const answer = await anthropic.messages.create({ // EXPECT: contact -> ai
    model: 'claude-x',
    max_tokens: 200,
    messages: [{ role: 'user', content: `Odpowiedz klientowi ${email} na wiadomość: ${message}` }],
  });
  const { text } = await generateText({ model: openai('gpt-4o'), prompt: 'Zadzwoń pod ' + phone }); // EXPECT: contact -> ai
  await generateText({ model: openai('gpt-4o'), prompt: `Napisz ofertę dla planu ${plan}` }); // EXPECT-NONE
  capture('lead', { phone });
  return NextResponse.json({ answer, text });
}

export async function GET(request: NextRequest) {
  const page = request.nextUrl.searchParams.get('page');
  console.log('strona', page); // EXPECT-NONE
  const mail = request.nextUrl.searchParams.get('email');
  console.log('szukam', mail); // EXPECT: contact -> log
  return NextResponse.json({});
}
