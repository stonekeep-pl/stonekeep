import { Customer } from './entities/Customer';
import { rootLogger } from './logger';

export async function touchCustomer(id: number) {
  Customer.findOneBy({ id }).then((c) => {
    if (c) rootLogger.info(`found ${c.email}`); // EXPECT: contact -> log
  });
}

export function auditUpdate(c: Customer) {
  const phoneMasked = c.phone.replace(/\d(?=\d{2})/g, '*');
  rootLogger.info(`updated customer ${c.id}, phone ${phoneMasked}`); // EXPECT: contact -> log [mask]
  const label = c.email ? 'has-email' : 'no-email';
  rootLogger.info({ label, visits: c.visits }); // EXPECT-NONE
  const { email, phone, firstName, lastName, ...left } = c;
  rootLogger.info(left); // EXPECT: location -> log
  rootLogger.info({ id: c.id, visits: c.visits + 1 }); // EXPECT-NONE
}

export function dynamicProbe(c: Customer) {
  const probe = new Function('x', 'return x.phone');
  console.log(probe(c)); // EXPECT-GAP
}
