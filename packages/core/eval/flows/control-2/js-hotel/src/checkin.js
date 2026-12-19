import { prisma } from './db.js';
import { logger } from './logger.js';
import { alertFrontDesk } from './mailer.js';
import { maskEmail } from './util.js';

export async function checkIn(code) {
  const booking = await prisma.booking.findFirst({ where: { code } });
  if (!booking) return null;
  const guest = await prisma.guest.findUnique({ where: { id: booking.guestId } });
  const { phone: tel = '', email: mail } = guest;

  logger.info(`checkin ${booking.code} ${guest.lastName}`); // EXPECT: identity -> log
  logger.debug({ tel }); // EXPECT: contact -> log
  logger.debug({ mail: maskEmail(mail), room: booking.roomNo }); // EXPECT: contact -> log [mask]
  await alertFrontDesk(`Gosc ${guest.firstName} jest w recepcji`);
  return booking.id;
}

export function byCity(city) {
  return prisma.guest.findMany({ where: { city } }).then((list) => {
    list.forEach((g) => logger.info(`local guest ${g.firstName} ${g.lastName}`)); // EXPECT: identity -> log
    logger.info(`found ${list.length} local guests`); // EXPECT-NONE
    return list.length;
  });
}

export async function peek(code) {
  const booking = await prisma.booking.findFirst({ where: { code } });
  const guest = await prisma.guest.findUnique({ where: { id: booking.guestId } });
  const key = process.env.PRIMARY_FIELD;
  logger.info(guest[key]); // EXPECT-GAP
}
