import Anthropic from '@anthropic-ai/sdk';
import type { Klient } from '@prisma/client';
import { promptAdres } from '../prompty';

const claude = new Anthropic();

export async function tlumacz(k: Klient, doJezyka: string) {
  const { email, phone, ...inne } = k;
  const wiadomosc = await claude.messages.create({ // EXPECT: identity -> ai; location -> ai
    model: 'claude-sonnet-4-5',
    max_tokens: 1000,
    messages: [{ role: 'user', content: [promptAdres(k), `Klient: ${inne.firstName}`, `Język: ${doJezyka}`].join('\n') }],
  });
  return wiadomosc.content;
}

export async function tlumaczRodzaj(rodzaj: string, doJezyka: string) {
  const w = await claude.messages.create({ model: 'claude-sonnet-4-5', max_tokens: 200, messages: [{ role: 'user', content: `Przetłumacz na ${doJezyka}: ${rodzaj}` }] }); // EXPECT-NONE
  return w.content;
}
