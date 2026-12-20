import fs from 'node:fs';
import { getRepository } from 'typeorm';
import { Customer } from './entities/Customer';
import { ServiceOrder } from './entities/ServiceOrder';

export async function exportDay(day: string) {
  const orders = await getRepository(ServiceOrder).find({ where: { day } });
  const out = fs.createWriteStream(`day-${day}.csv`);
  for (const o of orders) {
    out.write(`${o.orderNo};${o.status};${o.laborTotal}\n`); // EXPECT-NONE
  }
  out.end();

  const customers = await getRepository(Customer).find();
  const list = fs.createWriteStream('customers.csv');
  customers.forEach((c) => list.write(`${c.lastName};${c.email}\n`)); // EXPECT: identity -> export; contact -> export
  list.end();
}
