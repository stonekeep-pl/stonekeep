import type { Order } from '@prisma/client';

export function buildSummary(order: Order): string {
  return `Zamowienie ${order.numerZamowienia} dla ${order.lastName}: ${order.total} PLN`;
}

export function buildPublicSummary(order: Order): string {
  return `Zamowienie ${order.numerZamowienia}: ${order.total} PLN, status ${order.status}`;
}
