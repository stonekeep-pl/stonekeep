import { prisma } from './prisma.mjs';
import { money } from './sanitize.mjs';

const PAYMENT_URL = process.env.PAYMENT_URL;

export default async function donateRoutes(app) {
  app.post('/donate', async (request, reply) => {
    const { firstName, lastName, email, kwota, campaign, iban, ...rest } = request.body;

    const donor = await prisma.donor.create({ data: { firstName, lastName, email, iban } }); // EXPECT: identity -> storage; contact -> storage; financial -> storage
    await prisma.donor.update({ where: { id: donor.id }, data: { consentMarketing: Boolean(rest.consent) } }); // EXPECT-NONE
    await prisma.donation.create({ data: { donorId: donor.id, kwota: Number(kwota), campaign, status: 'pending' } }); // EXPECT-NONE

    const pay = await fetch(PAYMENT_URL, { // EXPECT: identity -> http; contact -> http
      method: 'POST',
      body: JSON.stringify({ amount: money(kwota), campaign, payer: `${firstName} ${lastName}`, email }),
    });
    if (!pay.ok) {
      console.error(request.body); // EXPECT-REVIEW: log
      return reply.code(502).send({ error: 'payment' });
    }
    console.log(`donation ${money(kwota)} PLN for ${campaign}`); // EXPECT-NONE
    return { ok: true, id: donor.id };
  });
}
