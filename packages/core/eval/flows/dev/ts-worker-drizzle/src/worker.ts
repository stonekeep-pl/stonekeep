import { drizzle } from 'drizzle-orm/node-postgres';
import { eq } from 'drizzle-orm';
import got from 'got';
import { ChatAnthropic } from '@langchain/anthropic';
import bcrypt from 'bcrypt';
import omit from 'lodash/omit';
import { pick } from 'lodash';
import { drivers } from './schema';
import { journal } from './journal';

const db = drizzle(process.env.DATABASE_URL!);
const DISPATCH_URL = process.env.DISPATCH_URL!;

export async function nightly() {
  const rows = await db.select().from(drivers).where(eq(drivers.shift, 3));
  journal.write('nocna zmiana', rows.length); // EXPECT-NONE
  for (const driver of rows) {
    journal.info(driver.phone); // EXPECT: contact -> log
    journal.info({ shift: driver.shift }); // EXPECT-NONE
    await got.post(DISPATCH_URL, { json: { kierowca: driver.fullName } }); // EXPECT: identity -> http
    await got.post(DISPATCH_URL, { json: { zmiana: driver.shift } }); // EXPECT-NONE
  }
}

export async function one(id: number) {
  const [driver] = await db.select({ phone: drivers.phone, shift: drivers.shift }).from(drivers).where(eq(drivers.id, id));
  console.log(driver.shift); // EXPECT-NONE
  console.log(driver.phone); // EXPECT: contact -> log
  const hashed = await bcrypt.hash(driver.phone, 10);
  console.log(hashed); // EXPECT: contact -> log [hash]
  const all = await db.query.drivers.findFirst({ where: eq(drivers.id, id) });
  console.log(omit(all, ['phone', 'fullName', 'birthDate', 'licencePlate'])); // EXPECT-NONE
  console.log(pick(all, ['id', 'birthDate'])); // EXPECT: demographic -> log
  const model = new ChatAnthropic({ model: 'x' });
  await model.invoke(`Kierowca urodzony ${all!.birthDate}`); // EXPECT: demographic -> ai
  await model.invoke('Ilu kierowców potrzeba?'); // EXPECT-NONE
}

export async function add(input: { fullName: string; phone: string }) {
  await db.insert(drivers).values({ fullName: input.fullName, phone: input.phone }); // EXPECT: identity -> storage; contact -> storage
  await db.insert(drivers).values({ shift: 2 }); // EXPECT-NONE
}
