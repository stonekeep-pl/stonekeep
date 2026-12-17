import { prisma } from '../lib/db';
import { logger } from '../lib/logger';
import { anthropic } from '../lib/ai';

export async function potwierdzZamowienie(id: number): Promise<void> {
  const zamowienie = await prisma.zamowienie.findUnique({ where: { id } });
  if (!zamowienie) return;
  const { numer, telefon } = zamowienie;
  logger.info({ numer, telefon }, 'potwierdzono zamowienie');
  await anthropic.messages.create({
    model: 'claude-test',
    max_tokens: 200,
    messages: [{ role: 'user', content: daneDoPodziekowania(numer, telefon) }],
  });
}

function daneDoPodziekowania(numer: string, telefon: string): string {
  return `Podziękuj za zamówienie ${numer}. Kontakt: ${telefon}.`;
}
