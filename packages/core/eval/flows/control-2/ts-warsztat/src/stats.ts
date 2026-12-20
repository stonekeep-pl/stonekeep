import axios from 'axios';
import fs from 'node:fs';
import { getRepository } from 'typeorm';
import { Customer } from './entities/Customer';
import { ServiceOrder } from './entities/ServiceOrder';
import { rootLogger } from './logger';

const SMS_URL = process.env.SMS_URL ?? '';

export async function dailyDigest(day: string) {
  const customers = await getRepository(Customer).find();
  const orders = await getRepository(ServiceOrder).find({ where: { day } });
  const active = customers.filter((c) => c.visits > 2);
  const cities = new Set(customers.map((c) => c.city));
  const hasAnyMail = customers.map((c) => c.email).some(Boolean);
  rootLogger.info({ active: active.length, cities: cities.size, hasAnyMail }); // EXPECT-NONE

  const header = ['firstName', 'lastName', 'email'].join(';');
  fs.appendFileSync('header.csv', header); // EXPECT-NONE

  const labor = orders.reduce((sum, o) => sum + o.laborTotal, 0);
  await axios.post(SMS_URL, { to: 'recepcja', text: `Dzien ${day}: ${orders.length} zlecen, ${labor} PLN` }); // EXPECT-NONE
}
