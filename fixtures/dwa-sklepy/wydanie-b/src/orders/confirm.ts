import type { Order } from '@prisma/client';
import { prisma } from '../lib/db';
import { logger } from '../lib/logger';

export async function confirmOrder(orderId: number): Promise<void> {
  const order = await prisma.order.findUnique({ where: { id: orderId } });
  if (!order) return;
  logger.info(
    { orderId: order.id, number: order.number, total: order.total, phone: order.phone },
    'order confirmed',
  );
  await notifyWarehouse(order);
}

async function notifyWarehouse(order: Order): Promise<void> {
  logger.debug({ number: order.number }, 'warehouse notified');
}
