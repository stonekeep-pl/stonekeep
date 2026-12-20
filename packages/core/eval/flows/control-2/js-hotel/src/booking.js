import express from 'express';
import Mixpanel from 'mixpanel';
import { prisma } from './db.js';
import { logger } from './logger.js';
import { sendMail } from './mailer.js';
import { bookingCode } from './util.js';

const mixpanel = Mixpanel.init(process.env.MIXPANEL_TOKEN || 'dev');
export const router = express.Router();

router.post('/book', async (req, res) => {
  const { firstName, lastName, email, phone, nights, roomType = 'standard' } = req.body;
  const guest = await prisma.guest.create({ data: { firstName, lastName, email, phone } }); // EXPECT: identity -> storage; contact -> storage
  const code = bookingCode(roomType, nights);
  const booking = await prisma.booking.create({ // EXPECT-NONE
    data: { code, nights: Number(nights), total: Number(nights) * 320, guestId: guest.id, status: 'new' },
  });

  mixpanel.track('booking_created', { distinct_id: String(guest.id), nights: booking.nights, code }); // EXPECT-NONE
  mixpanel.people.set(String(guest.id), { $email: email, $name: `${firstName} ${lastName}` }); // EXPECT: contact -> analytics; identity -> analytics

  await sendMail(guest.email, `Rezerwacja ${code}`, `Szanowny ${guest.lastName}, dziekujemy za rezerwacje.`);
  logger.info('raw booking request', req.body); // EXPECT-REVIEW: log
  logger.info(`booking ${code} for ${nights} nights`); // EXPECT-NONE
  res.status(201).json({ code });
});

router.post('/cancel/:code', async (req, res) => {
  const booking = await prisma.booking.findFirst({ where: { code: req.params.code } });
  if (!booking) return res.sendStatus(404);
  const guest = await prisma.guest.findUnique({ where: { id: booking.guestId } });
  await prisma.booking.update({ where: { id: booking.id }, data: { status: 'cancelled' } }); // EXPECT-NONE
  if (guest) {
    logger.info(`cancelled ${booking.code}, guest has ${guest.email ? 'mail' : 'no mail'}`); // EXPECT-NONE
  }
  return res.json({ ok: true });
});
