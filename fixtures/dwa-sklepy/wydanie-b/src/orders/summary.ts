import { prisma } from '../lib/db';
import { openai } from '../lib/ai';

export async function summarise(orderId: number): Promise<string> {
  const order = await prisma.order.findUnique({ where: { id: orderId } });
  if (!order) return '';
  const contact = order.phone;
  const completion = await openai.chat.completions.create({
    model: 'gpt-4o-mini',
    messages: [
      { role: 'system', content: 'Streszczasz zamówienia sklepu.' },
      {
        role: 'user',
        content: `Zamówienie ${order.number}, kwota ${order.total}, telefon klienta ${contact}`,
      },
    ],
  });
  return completion.choices[0]?.message.content ?? '';
}
