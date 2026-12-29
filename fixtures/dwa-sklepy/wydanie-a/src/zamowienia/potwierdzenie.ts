import { prisma } from '../lib/db';
import { logger } from '../lib/logger';
import { anthropic } from '../lib/ai';

export async function potwierdzZamowienie(id: number): Promise<void> {
  const zamowienie = await prisma.zamowienie.findUnique({ where: { id } });
  if (!zamowienie) return;
  logger.info({ numer: zamowienie.numer }, 'potwierdzono zamowienie');
  await anthropic.messages.create({
    model: 'claude-test',
    max_tokens: 200,
    messages: [{ role: 'user', content: `Podziękuj za zamówienie ${zamowienie.numer}.` }],
  });
}
