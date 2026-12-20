import { anonymise } from './privacy.mjs';
import { createInterface } from 'node:readline';

/** @param {{ lastName: string, street: string, weight: number }[]} parcels */
export function nightly(parcels) {
  let total = 0;
  for (const p of parcels) total += p.weight;
  console.log('razem', total); // EXPECT-NONE
}

async function load() {
  const r = await fetch(process.env.STORE_URL + '/parcels');
  return r.json();
}

const customer = { email: process.argv[2], city: process.argv[3], weight: 3 };
console.log(anonymise(customer).weight); // EXPECT-NONE
export async function go() {
  const parcels = await load();
  nightly(parcels);
}
