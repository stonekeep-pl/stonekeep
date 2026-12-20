import got from 'got';
import { Owner } from './models';
import { logger } from './logger';

const REMINDER_URL = process.env.REMINDER_URL ?? '';

export async function remindCity(city: string) {
  const owners = await Owner.findAll({ where: { city } });
  const batch = owners.map((o) => ({ to: o.email, name: o.firstName }));
  await got.post(REMINDER_URL, { json: batch }); // EXPECT: contact -> http; identity -> http
  logger.info(`reminders for ${city}: ${batch.length}`); // EXPECT-NONE
  return batch.length;
}

export async function remindOne(ownerId: number, day: string) {
  const owner = await Owner.findByPk(ownerId);
  if (!owner || !owner.email) return false;
  const text = `Wizyta ${day}`;
  await got.post(REMINDER_URL, { json: { to: owner.email, text } }); // EXPECT: contact -> http
  logger.info('reminder queued', { ownerId: owner.id, day }); // EXPECT-NONE
  return true;
}

export async function morningDigest(day: string) {
  const owners = await Owner.findAll();
  const withPhone = owners.filter((o) => o.phone).length;
  const cities = Array.from(new Set(owners.map((o) => o.city)));
  await got.post(REMINDER_URL, { json: { to: 'recepcja@lecznica.example', text: `Dzien ${day}: ${owners.length} klientow, ${withPhone} z telefonem` } }); // EXPECT-NONE
  logger.info('digest ready', { cities: cities.length, withPhone }); // EXPECT-NONE
}
