import type { Order } from '@prisma/client';

export async function notifyCourier(id: number, phone: string) {
  await fetch(process.env.KURIER_URL!, { method: 'POST', body: JSON.stringify({ id, phone }) }); // EXPECT: contact -> http
}

export async function pingCourier(order: Order) {
  await fetch(process.env.KURIER_URL!, { method: 'POST', body: JSON.stringify({ id: order.id, ref: order.numerZamowienia }) }); // EXPECT-NONE
}

export async function labelRequest(order: Order) {
  const body = { ref: order.numerZamowienia, to: { name: `${order.firstName} ${order.lastName}`, postcode: order.postcode } };
  await fetch(process.env.KURIER_URL!, { method: 'PUT', body: JSON.stringify(body) }); // EXPECT: identity -> http; location -> http
}
