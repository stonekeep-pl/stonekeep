import fs from 'node:fs';
import { prisma } from './db.js';
import { logger } from './logger.js';

export async function monthlyReport(file) {
  const bookings = await prisma.booking.findMany();
  const lines = bookings.map((b) => [b.code, b.nights, b.total].join(','));
  fs.writeFileSync(file, lines.join('\n')); // EXPECT-NONE
  const revenue = bookings.reduce((sum, b) => sum + b.total, 0);
  logger.info(`monthly revenue ${revenue}`); // EXPECT-NONE
}

export async function policeRegister(file) {
  const guests = await prisma.guest.findMany({ where: { pesel: { not: null } } });
  const known = guests.length;
  const rows = guests.map((g) => [g.lastName, g.firstName, g.pesel].join(';'));
  fs.writeFile(file, rows.join('\n'), () => {}); // EXPECT: identity -> export; government_id -> export
  logger.info(`police register rows: ${known}`); // EXPECT-NONE
}
